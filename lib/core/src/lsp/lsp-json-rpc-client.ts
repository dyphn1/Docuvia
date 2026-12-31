import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { UTF8_ENCODING } from "@workspace/contracts";
import {
  LspErrorCodes,
  LspRequestRetryConstants,
  LspWireConstants,
  LSP_MESSAGES,
  LspMethods,
} from "./lsp-constants.js";
import { buildMinimalLspEnv } from "./lsp-process-env.js";
import {
  needsWindowsShellWrapper,
  isWindowsShellOnlyBareCommand,
  resolveWindowsBareCommandPath,
  quoteForWindowsShell,
} from "./windows-shell-spawn.js";

export interface LspJsonRpcClientOptions {
  command: string;
  args: string[];
  cwd: string;
  /** Overrides the spawned process's environment. When omitted, a minimal
   *  allowlist (PATH/HOME/etc. -- see `buildMinimalLspEnv`) is used instead of
   *  inheriting the full `process.env`, so credentials/API keys never leak into
   *  LSP child processes (issue #165). Pass `env: { ...process.env }` explicitly
   *  to opt back into full inheritance. */
  env?: NodeJS.ProcessEnv;
}

/** Full stdio pipe wiring (stdin/stdout/stderr all piped) — shared by both `spawn()` branches
 *  below. Returns a fresh array each call: `child_process.spawn()`'s `stdio` option type isn't
 *  `readonly`, and a shared mutable array risks aliasing across concurrent spawns. */
function stdioAllPiped(): ["pipe", "pipe", "pipe"] {
  return ["pipe", "pipe", "pipe"];
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

interface JsonRpcResponse {
  id?: number;
  method?: string;
  params?: { type?: number; message?: string };
  result?: unknown;
  error?: { code?: number; message?: string };
}

/** Error returned by an LSP server in a rejected JSON-RPC response. The code is optional because
 * malformed error objects must still reject safely without becoming eligible for a retry. */
export class LspJsonRpcError extends Error {
  constructor(
    public readonly code: number | undefined,
    message: string,
  ) {
    super(message);
    this.name = "LspJsonRpcError";
  }
}

const RETRIABLE_LSP_ERROR_CODES = new Set<number>([
  LspErrorCodes.CONTENT_MODIFIED,
  LspErrorCodes.SERVER_CANCELLED,
]);

function isRetriableLspError(error: Error): error is LspJsonRpcError {
  return (
    error instanceof LspJsonRpcError &&
    error.code !== undefined &&
    RETRIABLE_LSP_ERROR_CODES.has(error.code)
  );
}

/** Cap on how much of the child process's stderr `onStderr` keeps around -- a bounded tail, not
 *  the full stream, so a chatty/looping server crashing mid-batch can't grow this unboundedly. */
const STDERR_TAIL_MAX_CHARS = 4000;
const LSP_MESSAGE_TYPE_ERROR = 1;
const REPORTED_ERROR_MAX_CHARS = 500;

/**
 * A minimal LSP transport client: `Content-Length`-framed JSON-RPC 2.0 over a spawned process's
 * stdio (Language Server Protocol base spec) — request/response correlation by numeric id, plus
 * fire-and-forget notifications. Deliberately does not implement the full LSP capability
 * negotiation surface; only what `TypescriptLspEdgeProvider` needs
 * (`initialize`/`textDocument/didOpen`/`textDocument/documentSymbol`/`textDocument/references`/
 * `shutdown`/`exit`). No third-party JSON-RPC/LSP client dependency — hand-rolled so
 * `typescript-language-server` (or a test fixture speaking the same wire format) never becomes a
 * bundled dependency of docuvia itself (phase1-decision-integration.md §8b: "never bundled").
 */
export class LspJsonRpcClient {
  private child: ChildProcessWithoutNullStreams | undefined;
  private buffer: Buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private stopped = false;
  private stderrTail = "";
  private errorSaid: string | undefined;

  /** The first error that the server reported by itself, for example that it could not load the
   *  project. It goes on answering then, with nothing. */
  get reportedError(): string | undefined {
    return this.errorSaid;
  }

  /** Spawns the server and resolves once the process has actually started (or rejects on a
   *  synchronous spawn failure, e.g. `ENOENT` for an unresolvable binary). */
  async start(options: LspJsonRpcClientOptions): Promise<void> {
    // `resolveNpmNpxBinary()` prefers a Windows `.cmd` shim (that's how `npm`/`pnpm` install a
    // pure-JS bin like `typescript-language-server` on Windows), and `node:child_process.spawn`
    // cannot exec a `.cmd`/`.bat`/`.ps1` file directly there -- it throws `EINVAL` synchronously.
    // We considered pulling in `cross-spawn` (the usual fix), but on Windows it unconditionally
    // routes *any* command it can't prove is a bare `.exe`/`.com` through a `cmd.exe` wrapper --
    // including a genuinely nonexistent binary name, which then reports `ENOENT` asynchronously
    // via a later `exit`-code-1` re-interpretation instead of the immediate, synchronous-ish
    // `error` event plain `spawn()` gives today (verified by direct comparison; this would have
    // silently changed `start()`'s spawn-failure contract for every caller). So: a narrow,
    // hand-rolled branch that *only* engages `shell: true` for the exact `.cmd`/`.bat`/`.ps1` case
    // that needs it, leaving every other command (including unresolvable ones) spawned exactly as
    // before. A blanket `shell: true` with the `args` array as-is would reintroduce
    // shell-metacharacter injection (and trigger Node's `DEP0190` deprecation, which exists
    // precisely because array args get concatenated into the shell string unescaped) -- so each
    // token is quoted individually into a single command string instead.
    const useShellWrapper = needsWindowsShellWrapper(options.command);
    // Issue #165: default to the minimal allowlist env, not full `process.env`
    // inheritance -- an explicit `options.env` (e.g. TS's heap-size override,
    // which spreads `process.env` itself) still wins untouched.
    const spawnedEnv = options.env ?? buildMinimalLspEnv();
    // Bare commands (only `"npx"` today) need their own extra resolution step -
    // see
    // `resolveWindowsBareCommandPath()`'s doc comment for the separate real bug
    // this sidesteps.
    const shellCommand =
      useShellWrapper && isWindowsShellOnlyBareCommand(options.command)
        ? await resolveWindowsBareCommandPath(options.command, options.env)
        : options.command;
    const child = (
      useShellWrapper
        ? spawn(
            [shellCommand, ...options.args].map(quoteForWindowsShell).join(" "),
            {
              cwd: options.cwd,
              stdio: stdioAllPiped(),
              shell: true,
              env: spawnedEnv,
            },
          )
        : spawn(options.command, options.args, {
            cwd: options.cwd,
            stdio: stdioAllPiped(),
            env: spawnedEnv,
          })
    ) as ChildProcessWithoutNullStreams;
    this.child = child;

    child.stdout.on("data", (chunk: Buffer) => this.onData(chunk));
    child.stderr.on("data", (chunk: Buffer) => this.onStderr(chunk));
    child.on("exit", (code) => this.onExit(code));
    child.on("error", (err) => this.onError(err));

    try {
      await new Promise<void>((resolve, reject) => {
        const onSpawn = () => {
          child.removeListener("error", onStartupError);
          resolve();
        };
        const onStartupError = (err: Error) => {
          child.removeListener("spawn", onSpawn);
          reject(err);
        };
        child.once("spawn", onSpawn);
        child.once("error", onStartupError);
      });
    } catch (err) {
      // The persistent runtime error handler is registered before the startup listener and may
      // already have marked the client stopped. Cleanup is based on child ownership, not that
      // state flag, so a failed spawn still releases listeners and stdio handles (#388).
      await this.stop();
      throw err;
    }
  }

  /** Sends a request and resolves/rejects with the server's response, or rejects on `timeoutMs`.
   *  `timeoutMs === 0` means "never time out" -- no timer is set at all, so the request only ever
   *  settles via a real response or the process exiting/erroring (`rejectAllPending`). */
  request<T = unknown>(
    method: string,
    params: unknown,
    timeoutMs: number,
  ): Promise<T> {
    if (!this.child || this.stopped) {
      return Promise.reject(new Error(LSP_MESSAGES.clientNotRunning(method)));
    }
    return new Promise<T>((resolve, reject) => {
      const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : undefined;
      let attemptCount = 0;
      let activeId: number | undefined;
      let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
      let retryTimer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;

      const clearTimers = (): void => {
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (retryTimer) clearTimeout(retryTimer);
        timeoutTimer = undefined;
        retryTimer = undefined;
      };

      const settle = (settler: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimers();
        if (activeId !== undefined) this.pending.delete(activeId);
        activeId = undefined;
        settler();
      };

      const rejectOnTimeout = (): void => {
        settle(() =>
          reject(new Error(LSP_MESSAGES.requestTimedOut(method, timeoutMs))),
        );
      };

      const sendAttempt = (): void => {
        if (settled) return;
        if (!this.child || this.stopped) {
          settle(() =>
            reject(new Error(LSP_MESSAGES.clientNotRunning(method))),
          );
          return;
        }
        if (deadline !== undefined && Date.now() >= deadline) {
          rejectOnTimeout();
          return;
        }

        attemptCount += 1;
        const id = this.nextId++;
        activeId = id;
        this.pending.set(id, {
          resolve: (value) => settle(() => resolve(value as T)),
          reject: (err) => {
            if (
              !isRetriableLspError(err) ||
              attemptCount >= LspRequestRetryConstants.MAX_ATTEMPTS
            ) {
              settle(() => reject(err));
              return;
            }

            const remainingMs =
              deadline === undefined ? Infinity : deadline - Date.now();
            if (remainingMs <= 0) {
              rejectOnTimeout();
              return;
            }

            retryTimer = setTimeout(
              () => {
                retryTimer = undefined;
                if (settled) return;
                if (deadline !== undefined && Date.now() >= deadline) {
                  rejectOnTimeout();
                  return;
                }
                this.pending.delete(id);
                activeId = undefined;
                sendAttempt();
              },
              Math.min(LspRequestRetryConstants.BACKOFF_MS, remainingMs),
            );
          },
        });
        this.write({
          jsonrpc: LspWireConstants.JSON_RPC_VERSION,
          id,
          method,
          params,
        });
      };

      timeoutTimer =
        timeoutMs > 0 ? setTimeout(rejectOnTimeout, timeoutMs) : undefined;
      sendAttempt();
    });
  }

  /** Sends a notification (no response expected). Silently a no-op once the client has stopped —
   *  notifications (e.g. `textDocument/didOpen`) are best-effort during teardown. */
  notify(method: string, params: unknown): void {
    if (!this.child || this.stopped) return;
    this.write({ jsonrpc: LspWireConstants.JSON_RPC_VERSION, method, params });
  }

  /** Settles pending requests and releases the child-process transport (best-effort; never throws).
   *  Idempotent. A server that ignores SIGTERM must not keep request timers, stdio listeners, or
   *  this client instance reachable indefinitely (issue #324). */
  async stop(): Promise<void> {
    // A child can emit error/exit (setting `stopped`) while this client still owns its transport.
    // Idempotence is therefore keyed on ownership of `child`, not on the running-state flag.
    if (!this.child) return;
    this.stopped = true;
    const child = this.child;
    this.child = undefined;

    // PendingRequest.reject() owns each request timeout and clears it before rejecting, so routing
    // stop through the same settlement path releases both the promise and its timer immediately.
    this.rejectAllPending(new Error(LSP_MESSAGES.clientStoppedBeforeResponse));
    this.buffer = Buffer.alloc(0);
    this.stderrTail = "";

    // Break the stream -> listener -> client reference chain before killing the process. The
    // child-level error listener is replaced with a no-op sink so a late asynchronous kill/spawn
    // error cannot become an unhandled EventEmitter 'error' after teardown detached this client.
    child.stdout.removeAllListeners("data");
    child.stderr.removeAllListeners("data");
    child.removeAllListeners("exit");
    child.removeAllListeners("error");
    child.removeAllListeners("spawn");
    child.on("error", () => undefined);

    try {
      child.stdin.end();
    } catch {
      // best-effort
    }
    try {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    } catch {
      // best-effort
    }
    try {
      child.kill();
    } catch {
      // best-effort
    }
    try {
      child.unref();
    } catch {
      // best-effort
    }
  }

  private write(message: Record<string, unknown>): void {
    const payload = JSON.stringify(message);
    const header =
      `${LspWireConstants.CONTENT_LENGTH_HEADER_PREFIX}${Buffer.byteLength(payload, UTF8_ENCODING)}` +
      LspWireConstants.HEADER_BODY_SEPARATOR;
    this.child!.stdin.write(header + payload, UTF8_ENCODING);
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const consumed = this.tryConsumeOneMessage();
      if (!consumed) return;
    }
  }

  /** Consumes exactly one framed message from `this.buffer` if a complete one is available.
   *  Returns `false` when the buffer holds an incomplete header or body (wait for more data). */
  private tryConsumeOneMessage(): boolean {
    const sepIndex = this.buffer.indexOf(
      LspWireConstants.HEADER_BODY_SEPARATOR,
    );
    if (sepIndex === -1) return false;

    const header = this.buffer.subarray(0, sepIndex).toString(UTF8_ENCODING);
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    const bodyStart = sepIndex + LspWireConstants.HEADER_BODY_SEPARATOR.length;
    if (!match) {
      // Malformed header we don't recognize -- drop up to the separator and keep scanning
      // rather than getting stuck forever on a byte we can't frame.
      this.buffer = this.buffer.subarray(bodyStart);
      return this.buffer.length > 0;
    }

    const length = Number(match[1]);
    if (this.buffer.length < bodyStart + length) return false;

    const body = this.buffer
      .subarray(bodyStart, bodyStart + length)
      .toString(UTF8_ENCODING);
    this.buffer = this.buffer.subarray(bodyStart + length);
    this.handleMessage(body);
    return true;
  }

  private handleMessage(body: string): void {
    let msg: JsonRpcResponse;
    try {
      msg = JSON.parse(body) as JsonRpcResponse;
    } catch {
      return;
    }
    if (msg.id === undefined) {
      this.noteReportedError(msg);
      return;
    }
    const pending = this.pending.get(msg.id);
    if (!pending) return;
    if (msg.error) {
      pending.reject(
        new LspJsonRpcError(
          typeof msg.error.code === "number" ? msg.error.code : undefined,
          msg.error.message ?? "",
        ),
      );
    } else pending.resolve(msg.result);
  }

  private noteReportedError({ method, params }: JsonRpcResponse): void {
    const isMessage =
      method === LspMethods.SHOW_MESSAGE || method === LspMethods.LOG_MESSAGE;
    if (!isMessage || params?.type !== LSP_MESSAGE_TYPE_ERROR) return;
    this.errorSaid ??= params.message
      ?.trim()
      .slice(0, REPORTED_ERROR_MAX_CHARS);
  }

  /** Keeps only the last `STDERR_TAIL_MAX_CHARS` characters seen so far -- see that constant's
   *  doc comment for why this doesn't just keep everything. */
  private onStderr(chunk: Buffer): void {
    this.stderrTail = (this.stderrTail + chunk.toString(UTF8_ENCODING)).slice(
      -STDERR_TAIL_MAX_CHARS,
    );
  }

  private onExit(code: number | null): void {
    this.stopped = true;
    this.rejectAllPending(
      new Error(LSP_MESSAGES.serverExited(code, this.stderrTail || undefined)),
    );
  }

  private onError(err: Error): void {
    this.stopped = true;
    this.rejectAllPending(err);
  }

  private rejectAllPending(err: Error): void {
    for (const pending of this.pending.values()) pending.reject(err);
    this.pending.clear();
  }
}
