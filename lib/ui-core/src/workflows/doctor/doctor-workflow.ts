import {
  docuviaFactory,
  TOKENS,
  DOCUVIA_DIR_NAME,
  DOCUVIA_LOGS_DIR_NAME,
  LOCAL_DB_FILE_NAME,
  ANALYZE_LOG_FILE_NAME,
  DocuviaError,
  ErrorCodes,
  UTF8_ENCODING,
  L3DecisionSources,
  type ILogger,
  type IGraphStore,
  type IGitProvider,
  type DiagnosticResult,
  DiagnosticStatus,
  callResolutionDenominator,
} from "@workspace/contracts";
import {
  GitConstants,
  hasCrlfHookBlock,
  hasHookBlock,
  hasDuplicatePostCommitBlock,
  hasDuplicatePrePushBlock,
  CLAUDE_HOOKS_DIR,
  CURSOR_HOOKS_DIR,
  DOCUVIA_HOOK_JS_FILENAME,
  DOCUVIA_HOOK_CJS_FILENAME,
} from "@workspace/contracts";
import type { DoctorResult } from "./doctor-result.js";
import {
  DOCTOR_AGENT_PLATFORM_NAMES,
  DOCTOR_DIAGNOSTIC_KEYS,
  DOCTOR_MESSAGES,
  LOG_FILE_EXTENSION,
} from "./doctor-messages.js";
import {
  isTierBCommitCapExceeded,
  readTierBChangedBytes,
} from "../analyze/tier-b-commit-cap.js";
import { resolveQueuedLanguages } from "../analyze/tier-b-gate.js";
import { readTierCQueue } from "../analyze/tier-c-queue.js";
import { readPendingDecisions } from "../analyze/pending-l3-decisions-store.js";
import { ANALYZE_EVENTS } from "../analyze/analyze-messages.js";
import { aggregateStoredCallResolution } from "../analyze/call-resolution-stats.js";
import { resolveDbPath } from "../../utils/resolve-db-path.js";
import { probeDocuviaResolvable } from "./git-hook-resolvability.js";
import {
  describeReferences,
  findBrokenReferences,
  saveFullList,
} from "./document-references.js";
import * as path from "path";
import * as fs from "fs/promises";

export interface DoctorOptions {
  skipDb?: boolean;
  skipGit?: boolean;
  skipLogs?: boolean;
  /** Skips the Claude/Cursor AI-agent hook presence check -- previously a CLI-only
   *  (`doctor.ts`-side) option; folded in here alongside the check itself so `DoctorOptions` isn't
   *  duplicated across layers. */
  skipHooks?: boolean;
  /** Skip the search for language servers. */
  skipLsp?: boolean;
  /** Skip the connection to the LLM, which takes a network call. */
  skipLlm?: boolean;
  /** Repair the Git hooks: a doubled block, an older version, missing execute permission.
   *  Nothing else changes a file. */
  fix?: boolean;
  /** URL and key of the LLM. Without them Tier C is not used, which is not an error. */
  llmBaseUrl?: string;
  llmApiKey?: string;
  /** The model; the connection cannot be tested without one. */
  llmModel?: string;
  /** `DOCUVIA_TIER_B_COMMIT_CAP`, read by the Presentation layer. */
  tierBCommitCap?: number;
}

/** Enough to start with, and still readable in a table cell. */
const MAX_LISTED_REFERENCES = 10;

/** Any line that a run of the language server or LLM step leaves in `analyze.log`. */
const OPTIONAL_STEP_EVENT = /"event":\s*"analyze\.tier[BC]\./;

function lspBinaryResult(
  name: string,
  { available, reason = "" }: { available: boolean; reason?: string },
  used: boolean,
): DiagnosticResult {
  if (available) {
    return {
      status: DiagnosticStatus.PASS,
      message: DOCTOR_MESSAGES.LSP_BINARY_AVAILABLE(name),
    };
  }
  if (!used) {
    return {
      status: DiagnosticStatus.PASS,
      message: DOCTOR_MESSAGES.LSP_BINARY_NOT_ENABLED(reason),
    };
  }
  return {
    status: DiagnosticStatus.FAIL,
    message: DOCTOR_MESSAGES.LSP_BINARY_UNAVAILABLE(reason),
    suggestion: DOCTOR_MESSAGES.LSP_BINARY_UNAVAILABLE_SUGGESTION,
  };
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

/** One folder can have several names: `c:` and `C:`, a short Windows name, a symbolic link. */
async function realFolder(folder: string): Promise<string> {
  try {
    return await fs.realpath(folder);
  } catch {
    return path.resolve(folder);
  }
}

function isHealthyMergeHook(hook: string): boolean {
  return (
    hook.includes(GitConstants.POST_COMMIT_HOOK_MARKER) &&
    !hasDuplicatePostCommitBlock(hook) &&
    !hasCrlfHookBlock(hook)
  );
}

const MISSING_WORKTREE_HOOK: DiagnosticResult = {
  status: DiagnosticStatus.FAIL,
  message: DOCTOR_MESSAGES.WORKTREE_HOOK_MISSING,
  suggestion: DOCTOR_MESSAGES.WORKTREE_HOOK_SUGGESTION,
};

const CRLF_HOOK_RESULT: DiagnosticResult = {
  status: DiagnosticStatus.FAIL,
  message: DOCTOR_MESSAGES.HOOK_CRLF,
  suggestion: DOCTOR_MESSAGES.GIT_HOOK_LEGACY_ONLY_SUGGESTION,
};

export class DoctorWorkflow {
  constructor(
    private readonly workspaceRoot: string,
    private readonly logger: ILogger,
  ) {}

  async execute(options: DoctorOptions = {}): Promise<DoctorResult> {
    const {
      skipDb = false,
      skipGit = false,
      skipLogs = false,
      skipHooks = false,
      skipLsp = false,
      skipLlm = false,
      fix = false,
      llmBaseUrl,
      llmApiKey,
      llmModel,
      tierBCommitCap,
    } = options;
    const diagnostics: Record<string, DiagnosticResult> = {};

    const results: boolean[] = [
      await this.runOrSkip(skipDb, () => this.runDbDiagnostics(diagnostics)),
      await this.runOrSkip(skipGit, () => this.runGitDiagnostics(diagnostics)),
      await this.runOrSkip(skipLogs, () =>
        this.runLogsDiagnostics(diagnostics),
      ),
      await this.runOrSkip(skipGit, () =>
        this.runGitHookDiagnostic(diagnostics, fix),
      ),
      await this.runOrSkip(skipGit, () =>
        this.runPrePushHookDiagnostic(diagnostics, fix),
      ),
      await this.runOrSkip(skipLlm, () =>
        this.runLlmReachabilityDiagnostic(
          diagnostics,
          llmBaseUrl,
          llmApiKey,
          llmModel,
        ),
      ),
      await this.runOrSkip(skipLsp, () =>
        this.runLspBinaryDiagnostic(diagnostics),
      ),
      await this.runOrSkip(skipDb, () =>
        this.runTierBCoverageDiagnostic(diagnostics),
      ),
      // Issue #57: the never-ingested state (`db_found` passes on the file's existence alone).
      await this.runOrSkip(skipDb, () =>
        this.runGraphEmptyDiagnostic(diagnostics),
      ),
      // Needs the graph and Git: it compares the two (#58).
      await this.runOrSkip(skipDb || skipGit, () =>
        this.runPostCommitIngestionDiagnostic(diagnostics),
      ),
      // Issues #134/#135/#137/#139: the graph-health cohort -- pulled into a separate method so
      // their `skipX || skipY` gates don't push `execute()`'s own cyclomatic complexity over the
      // ESLint budget (same reason `runOrSkip` exists).
      ...(await this.runGraphHealthDiagnostics(diagnostics, skipDb, skipGit, [
        llmBaseUrl,
        llmModel,
      ])),
    ];

    // §10c's doctor-half backup (T4) only needs the db as of §9m item 1 (the commit-cap's metric
    // moved to a store-persisted counter, no git call) -- gated behind skipDb alone now, not a new
    // dedicated flag. Always PASS (decision 1d) -- never affects allPassed.
    await this.runOrSkip(skipDb, () =>
      this.runTierBCommitCapDiagnostic(diagnostics, tierBCommitCap),
    );
    // Folded in from doctor.ts's plain fs.stat logic (workflows/doctor-execution-flow.md's
    // Presentation-layer asymmetry cleanup) -- always PASS, same as above; a platform never
    // selected at init is a legitimate state, not a defect, so this must never affect allPassed.
    await this.runOrSkip(skipHooks, () =>
      this.runAgentHooksDiagnostic(diagnostics),
    );
    // Issue #598: a wrong document is worth a look, but says nothing about this installation.
    await this.runOrSkip(skipGit, () =>
      this.runDocumentReferencesDiagnostic(diagnostics),
    );

    return {
      allPassed: results.every(Boolean),
      diagnostics,
    };
  }

  /** `skip ? true (no-op) : run()` -- pulled out of `execute()` so each of its five checks is a
   *  single, ternary-free statement there, keeping `execute()` itself well under the ESLint
   *  complexity budget as the checks this slice adds accumulate. */
  private async runOrSkip(
    skip: boolean,
    run: () => Promise<unknown>,
  ): Promise<boolean> {
    if (skip) return true;
    const result = await run();
    return result === undefined ? true : Boolean(result);
  }

  /** The issues #134/#135/#137/#139 graph-health cohort, registered as one spread so `execute()`
   *  stays under the complexity budget (the `skipDb || skipGit` gate here would otherwise count
   *  against `execute()`'s own cyclomatic complexity). */
  private async runGraphHealthDiagnostics(
    diagnostics: Record<string, DiagnosticResult>,
    skipDb: boolean,
    skipGit: boolean,
    llmSettings: readonly (string | undefined)[],
  ): Promise<boolean[]> {
    // `analyze` needs the URL and the model, so one alone enables nothing.
    const isLlmConfigured = llmSettings.every(Boolean);
    return [
      // Issue #134: the permanently-stuck Tier C queue (non-empty + a last drain that processed
      // nothing) -- db-only, gated on skipDb.
      await this.runOrSkip(skipDb, () =>
        this.runTierCQueueDiagnostic(diagnostics, isLlmConfigured),
      ),
      // Issue #135: L2 semantic coverage -- db-only, gated on skipDb. FAILs only when Tier C is
      // configured (URL and model): an AST-only graph with no LLM enrichment is structural-only by
      // design, and doctor must not permanently red a setup that can't write descriptions.
      await this.runOrSkip(skipDb, () =>
        this.runL2SemanticCoverageDiagnostic(diagnostics, isLlmConfigured),
      ),
      // Issue #134/#42: agent-authored decisions stranded in the staging file. Reads one JSON
      // file -- no db, no git, no LLM -- so it is gated on nothing and still reports when the
      // graph is unopenable, which is exactly when a stranded write matters most.
      await this.runStagedL3Diagnostic(diagnostics),
      await this.runOrSkip(skipDb, () =>
        this.runDetachedDecisionsDiagnostic(diagnostics),
      ),
      // Issue #137: per-worktree knowledge-graph fragmentation -- git-only, gated on skipGit.
      await this.runOrSkip(skipGit, () =>
        this.runWorktreeDivergenceDiagnostic(diagnostics),
      ),
      // Issue #139: docuvia-first workflow adoption -- needs both the db (agent-authored L3
      // counts) and git (recently-changed files), gated on either being skipped.
      await this.runOrSkip(skipDb || skipGit, () =>
        this.runAgentAuthoredAdoptionDiagnostic(diagnostics),
      ),
      // Issue #221: Tier A call-graph resolution health -- db-only (the counters live under
      // META_KEY_CALL_RESOLUTION_STATS), gated on skipDb. Informational-only (always true).
      await this.runOrSkip(skipDb, () =>
        this.runCallGraphResolutionDiagnostic(diagnostics),
      ),
      // Issue #221 P3: the canary self-test -- db-only, gated on skipDb. Unlike the two
      // informational checks above, a lookup/FTS desync is a real integrity defect -> FAILs.
      await this.runOrSkip(skipDb, () =>
        this.runCanarySelfTestDiagnostic(diagnostics),
      ),
    ];
  }

  /** Looks up names that are in the graph, by name and by search (#221). The search index is not
   *  updated during a bulk load; when it falls behind, searches come back empty while all counts
   *  look right. */
  private async runCanarySelfTestDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) return true;

    let store: IGraphStore | undefined;
    try {
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });

      const sample = store.graph.getCanarySample(
        GitConstants.DEFAULT_CANARY_SAMPLE_SIZE,
      );
      if (sample.length === 0) return true;

      // Check 1: every sampled name must resolve through query/impact's own entry point.
      const missed = sample.filter(
        ({ name }) => !store?.graph.findNodeByName(name),
      );
      if (missed.length > 0) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.CANARY_SELF_TEST] = {
          status: DiagnosticStatus.FAIL,
          message: DOCTOR_MESSAGES.CANARY_SELF_TEST_LOOKUP_FAIL(
            missed.length,
            sample.length,
          ),
          suggestion: DOCTOR_MESSAGES.CANARY_SELF_TEST_FAIL_SUGGESTION,
        };
        return false;
      }

      // Check 2: FTS must answer for a token derived from a real node's name. Tokens shorter
      // than three alphanumeric chars are noise-prone (single letters, version suffixes), so a
      // name without one skips the check rather than failing on an unsuitable probe.
      let ftsToken: string | undefined;
      for (const { name } of sample) {
        const segments = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
        ftsToken = segments.reduce(
          (best, s) => (s.length >= 3 && s.length > best.length ? s : best),
          "",
        );
        if (ftsToken) break;
      }
      if (ftsToken) {
        const hits = store.fts.searchL2Nodes([ftsToken], 10);
        if (hits.length === 0) {
          diagnostics[DOCTOR_DIAGNOSTIC_KEYS.CANARY_SELF_TEST] = {
            status: DiagnosticStatus.FAIL,
            message: DOCTOR_MESSAGES.CANARY_SELF_TEST_FTS_FAIL(ftsToken),
            suggestion: DOCTOR_MESSAGES.CANARY_SELF_TEST_FAIL_SUGGESTION,
          };
          return false;
        }
      }

      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.CANARY_SELF_TEST] = {
        status: DiagnosticStatus.PASS,
        message: DOCTOR_MESSAGES.CANARY_SELF_TEST_OK(sample.length),
      };
      return true;
    } catch {
      // db not found/unopenable (already covered by db_found's own FAIL) -- degrades to
      // silently skipped, never a doctor crash.
      return true;
    } finally {
      await store?.close();
    }
  }

  /** A doubled post-commit hook, an outdated one, or one that cannot find `docuvia`. Never
   *  throws. */
  private async runGitHookDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
    fix: boolean,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GitProvider)) return true;

    try {
      const git = docuviaFactory.resolve(TOKENS.GitProvider);
      const dispatch = await git.resolveHooksDir(this.workspaceRoot, true);
      const dir =
        path.basename(dispatch) === GitConstants.HUSKY_SHIM_DIR
          ? path.dirname(dispatch)
          : dispatch;
      const hook =
        (await git.readHookFile(
          this.workspaceRoot,
          GitConstants.POST_COMMIT_HOOK_NAME,
          dir,
        )) ?? "";
      const hasCurrent = hook.includes(GitConstants.POST_COMMIT_HOOK_MARKER);
      const hasLegacy = hook.includes(
        GitConstants.LEGACY_POST_COMMIT_HOOK_MARKER,
      );
      // Issue #48: a hook that already runs `docuvia analyze` but predates the `--flush-staged-l3`
      // step (#42's commit-l3-write) would silently never flush staged agent-authored L3 decisions.
      const hasFlushMarker = hook.includes(
        GitConstants.POST_COMMIT_FLUSH_L3_MARKER,
      );

      let result = await this.classifyGitHookState(
        git,
        hook,
        hasCurrent,
        hasLegacy,
        hasFlushMarker,
      );
      result = await this.repairGitHookIfRequested(
        fix,
        result,
        hook,
        hasFlushMarker,
      );

      result = await this.requireExecutable(
        git,
        GitConstants.POST_COMMIT_HOOK_NAME,
        hasCurrent,
        fix,
        result,
        dir,
      );
      if (
        result.status === DiagnosticStatus.PASS ||
        result.message === DOCTOR_MESSAGES.GIT_HOOK_NOT_RESOLVABLE
      ) {
        result = await this.checkMergeAndDispatch(
          git,
          dispatch,
          dir,
          hasCurrent,
          fix,
          result,
        );
      }
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.GIT_HOOK] = result;
      return result.status === DiagnosticStatus.PASS;
    } catch {
      return true;
    }
  }

  private async checkMergeAndDispatch(
    git: IGitProvider,
    dispatch: string,
    dir: string,
    installed: boolean,
    fix: boolean,
    result: DiagnosticResult,
  ): Promise<DiagnosticResult> {
    const root = this.workspaceRoot;
    const husky = dispatch !== dir;
    if (!installed)
      return (await this.hasSiblingHook(git, dir))
        ? MISSING_WORKTREE_HOOK
        : result;
    const name = GitConstants.POST_MERGE_HOOK_NAME;
    const hook = (await git.readHookFile(root, name, dir)) ?? "";
    if (
      husky &&
      !(await this.hasDispatch(dispatch, GitConstants.POST_COMMIT_HOOK_NAME))
    )
      return MISSING_WORKTREE_HOOK;
    if (!isHealthyMergeHook(hook)) {
      return this.repairGitHookIfRequested(
        fix,
        {
          status: DiagnosticStatus.FAIL,
          message: DOCTOR_MESSAGES.MERGE_HOOK_MISSING,
          suggestion: DOCTOR_MESSAGES.GIT_HOOK_DUPLICATE_SUGGESTION,
        },
        hook,
        false,
        name,
      );
    }
    if (husky && !(await this.hasDispatch(dispatch, name))) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.MERGE_HOOK_MISSING,
        suggestion: DOCTOR_MESSAGES.WORKTREE_HOOK_SUGGESTION,
      };
    }
    return this.requireExecutable(git, name, true, fix, result, dir);
  }

  private async hasSiblingHook(
    git: IGitProvider,
    dir: string,
  ): Promise<boolean> {
    const root = this.workspaceRoot;
    const relative = path.relative(root, dir);
    if (
      !path.isAbsolute(relative) &&
      !relative.split(path.sep).includes("..") &&
      !relative.split(path.sep).includes(".git")
    ) {
      const worktrees = await git.listWorktrees(root);
      for (const tree of worktrees) {
        const file = path.join(
          tree.path,
          relative,
          GitConstants.POST_COMMIT_HOOK_NAME,
        );
        const text = await fs.readFile(file, UTF8_ENCODING).catch(() => "");
        if (hasHookBlock(text)) return true;
      }
    }
    return false;
  }

  private async hasDispatch(dir: string, name: string): Promise<boolean> {
    const file = path.join(dir, name);
    const stat = await fs.stat(file).catch(() => undefined);
    return (
      !!stat?.isFile() &&
      (process.platform === "win32" || (stat.mode & 0o111) !== 0)
    );
  }

  /** Git ignores a hook that is not executable. Windows has no such permission. */
  private async requireExecutable(
    git: IGitProvider,
    hookName: string,
    isInstalled: boolean,
    fix: boolean,
    result: DiagnosticResult,
    dir?: string,
  ): Promise<DiagnosticResult> {
    const mayRun = isInstalled && result.status === DiagnosticStatus.PASS;
    if (!mayRun || process.platform === "win32") return result;
    const file = path.join(
      dir ?? (await git.resolveHooksDir(this.workspaceRoot)),
      hookName,
    );
    const mode = await fs.stat(file).then(
      (stats) => stats.mode,
      () => undefined,
    );
    if (mode === undefined || (mode & 0o111) !== 0) return result;
    // husky 9 starts it with `sh`; Git itself runs only the file in husky's own folder.
    const dispatch = await git.resolveHooksDir(this.workspaceRoot, true);
    if (path.basename(dispatch) === GitConstants.HUSKY_SHIM_DIR) return result;
    if (fix) {
      await git.makeHookExecutable(
        this.workspaceRoot,
        hookName,
        path.dirname(file),
      );
      return result;
    }
    return {
      status: DiagnosticStatus.FAIL,
      message: DOCTOR_MESSAGES.HOOK_NOT_EXECUTABLE(file),
      suggestion: DOCTOR_MESSAGES.HOOK_NOT_EXECUTABLE_SUGGESTION,
    };
  }

  /** A doubled block is cut out; an older version is replaced. A healthy hook, or one that only
   *  cannot find `docuvia`, stays as it is. */
  private async repairGitHookIfRequested(
    fix: boolean,
    result: DiagnosticResult,
    hook: string,
    hasFlushMarker: boolean,
    name?: string,
  ): Promise<DiagnosticResult> {
    if (!fix) return result;
    if (hasDuplicatePostCommitBlock(hook)) {
      return this.repairDuplicateGitHookIfRequested(result, name);
    }
    const isStale = !hasFlushMarker || hasCrlfHookBlock(hook);
    if (result.status === DiagnosticStatus.FAIL && isStale) {
      return this.repairStaleGitHookIfRequested(result, name);
    }
    return result;
  }

  /** The result stays a failure with a note, because it was one when it was checked. */
  private async repairStaleGitHookIfRequested(
    result: DiagnosticResult,
    name?: string,
  ): Promise<DiagnosticResult> {
    if (!docuviaFactory.has(TOKENS.KnowledgeGitService)) return result;

    const knowledgeGit = docuviaFactory.resolve(TOKENS.KnowledgeGitService, {
      logger: this.logger,
    });
    const { installed } =
      name === GitConstants.POST_MERGE_HOOK_NAME
        ? await knowledgeGit.installPostMergeHook(this.workspaceRoot)
        : await knowledgeGit.installPostCommitHook(this.workspaceRoot);
    if (!installed) return result;

    return {
      ...result,
      message: result.message + DOCTOR_MESSAGES.GIT_HOOK_REPAIRED_NOTE,
    };
  }

  /** The marker-based branches of `runGitHookDiagnostic`, plus (only for the healthy-shaped
   *  case) the live resolvability probe -- split out to keep `runGitHookDiagnostic` itself under
   *  the ESLint complexity budget. */
  private async classifyGitHookState(
    git: IGitProvider,
    hook: string,
    hasCurrent: boolean,
    hasLegacy: boolean,
    hasFlushMarker: boolean,
  ): Promise<DiagnosticResult> {
    if (!hasCurrent && !hasLegacy) {
      return {
        status: DiagnosticStatus.PASS,
        message: DOCTOR_MESSAGES.GIT_HOOK_NOT_INSTALLED,
      };
    }
    if (hasDuplicatePostCommitBlock(hook)) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.GIT_HOOK_DUPLICATE,
        suggestion: DOCTOR_MESSAGES.GIT_HOOK_DUPLICATE_SUGGESTION,
      };
    }
    if (hasLegacy) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.GIT_HOOK_LEGACY_ONLY,
        suggestion: DOCTOR_MESSAGES.GIT_HOOK_LEGACY_ONLY_SUGGESTION,
      };
    }
    // Issue #48: a current-shaped hook that still predates the commit-l3-write flush step is
    // stale in a way `POST_COMMIT_HOOK_MARKER` alone can't see -- `doctor` must not report it OK.
    if (!hasFlushMarker) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.GIT_HOOK_FLUSH_STALE,
        suggestion: DOCTOR_MESSAGES.GIT_HOOK_FLUSH_STALE_SUGGESTION,
      };
    }

    if (hasCrlfHookBlock(hook)) return CRLF_HOOK_RESULT;

    if (!(await this.canHookFindDocuvia(hook))) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.GIT_HOOK_NOT_RESOLVABLE,
        suggestion: DOCTOR_MESSAGES.GIT_HOOK_NOT_RESOLVABLE_SUGGESTION,
      };
    }

    const hooksDir = await git.resolveHooksDir(this.workspaceRoot);
    return {
      status: DiagnosticStatus.PASS,
      message: DOCTOR_MESSAGES.GIT_HOOK_RESOLVABLE(
        path.join(hooksDir, GitConstants.POST_COMMIT_HOOK_NAME),
      ),
    };
  }

  /** Hooks of earlier versions only look where `npx` does. */
  private canHookFindDocuvia(hook: string): Promise<boolean> {
    return probeDocuviaResolvable(this.workspaceRoot, {
      onPath: hook.includes(GitConstants.HOOK_LOOKS_ON_PATH_MARKER),
    });
  }

  /** The result stays a failure with a note, because it was one when it was checked. */
  private async repairDuplicateGitHookIfRequested(
    result: DiagnosticResult,
    name?: string,
  ): Promise<DiagnosticResult> {
    if (!docuviaFactory.has(TOKENS.KnowledgeGitService)) return result;

    const knowledgeGit = docuviaFactory.resolve(TOKENS.KnowledgeGitService, {
      logger: this.logger,
    });
    const { repaired } = await knowledgeGit.repairDuplicatePostCommitHook(
      this.workspaceRoot,
      ...(name ? [name] : []),
    );
    if (!repaired) return result;

    return {
      ...result,
      message: result.message + DOCTOR_MESSAGES.GIT_HOOK_REPAIRED_NOTE,
    };
  }

  /** The same for the pre-push hook, which has no doubled case. Never throws. */
  private async runPrePushHookDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
    fix: boolean,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GitProvider)) return true;

    try {
      const git = docuviaFactory.resolve(TOKENS.GitProvider);
      const hook =
        (await git.readHookFile(
          this.workspaceRoot,
          GitConstants.PRE_PUSH_HOOK_NAME,
        )) ?? "";
      const hasCurrent = hook.includes(GitConstants.PRE_PUSH_HOOK_MARKER);
      const hasSyncKnowledge = hook.includes(
        GitConstants.PRE_PUSH_SYNC_KNOWLEDGE_MARKER,
      );
      const hasEnvGate = hook.includes(GitConstants.PRE_PUSH_ENV_GATE_MARKER);
      // Issue #48: a hook that already has the sync-knowledge + env-gate steps but predates the
      // `hooks check` gate (#42's tier-b-c-prepush toggle) would run the whole Tier B/snapshot/
      // sync-knowledge chain even when the user disabled it via `docuvia hooks disable`.
      const hasHooksCheck = hook.includes(
        GitConstants.PRE_PUSH_HOOKS_CHECK_MARKER,
      );
      // Issue #196: a hook with the `hooks check` gate but without the failure
      // hint swallows Tier B/C failures with zero push-time visibility.
      const hasFailureHint = hook.includes(
        GitConstants.PRE_PUSH_FAILURE_HINT_MARKER,
      );

      let result = await this.classifyPrePushHookState(
        git,
        hook,
        hasCurrent,
        hasSyncKnowledge,
        hasEnvGate,
        hasHooksCheck,
        hasFailureHint,
      );
      result = await this.repairPrePushHookIfRequested(
        fix,
        result,
        hasCurrent,
        hasSyncKnowledge,
        hasEnvGate,
        hasHooksCheck,
        hasFailureHint &&
          !hasCrlfHookBlock(hook) &&
          !hasDuplicatePrePushBlock(hook),
      );

      result = await this.requireExecutable(
        git,
        GitConstants.PRE_PUSH_HOOK_NAME,
        hasCurrent,
        fix,
        result,
      );
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.PRE_PUSH_HOOK] = result;
      return result.status === DiagnosticStatus.PASS;
    } catch {
      return true;
    }
  }

  /** Replaces an older version; everything else stays as it is. */
  private async repairPrePushHookIfRequested(
    fix: boolean,
    result: DiagnosticResult,
    hasCurrent: boolean,
    hasSyncKnowledge: boolean,
    hasEnvGate: boolean,
    hasHooksCheck: boolean,
    hasLatestSteps: boolean,
  ): Promise<DiagnosticResult> {
    if (!fix || !hasCurrent) return result;
    if (hasSyncKnowledge && hasEnvGate && hasHooksCheck && hasLatestSteps)
      return result;
    return this.repairStalePrePushHookIfRequested(result);
  }

  /** Issue #133: upgrades a stale pre-push hook via `installPrePushHook` (exact-content-match
   *  replace) and notes the repair -- same never-silently-mutate / never-silently-claim-fixed
   *  shape as the post-commit repairs (§10d). */
  private async repairStalePrePushHookIfRequested(
    result: DiagnosticResult,
  ): Promise<DiagnosticResult> {
    if (!docuviaFactory.has(TOKENS.KnowledgeGitService)) return result;

    const knowledgeGit = docuviaFactory.resolve(TOKENS.KnowledgeGitService, {
      logger: this.logger,
    });
    const { installed } = await knowledgeGit.installPrePushHook(
      this.workspaceRoot,
    );
    if (!installed) return result;

    return {
      ...result,
      message: result.message + DOCTOR_MESSAGES.PRE_PUSH_HOOK_REPAIRED_NOTE,
    };
  }

  /** The marker-based branches of `runPrePushHookDiagnostic`, plus (only for the healthy-shaped
   *  case) the live resolvability probe -- split out to keep `runPrePushHookDiagnostic` itself
   *  under the ESLint complexity budget, mirroring `classifyGitHookState` for post-commit. */
  private async classifyPrePushHookState(
    git: IGitProvider,
    hook: string,
    hasCurrent: boolean,
    hasSyncKnowledge: boolean,
    hasEnvGate: boolean,
    hasHooksCheck: boolean,
    hasFailureHint: boolean,
  ): Promise<DiagnosticResult> {
    if (!hasCurrent) {
      return {
        status: DiagnosticStatus.PASS,
        message: DOCTOR_MESSAGES.PRE_PUSH_HOOK_NOT_INSTALLED,
      };
    }
    if (hasDuplicatePrePushBlock(hook)) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.PRE_PUSH_HOOK_DUPLICATE,
        suggestion: DOCTOR_MESSAGES.PRE_PUSH_HOOK_STALE_SUGGESTION,
      };
    }
    if (!hasSyncKnowledge) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.PRE_PUSH_HOOK_STALE,
        suggestion: DOCTOR_MESSAGES.PRE_PUSH_HOOK_STALE_SUGGESTION,
      };
    }
    if (!hasEnvGate) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.PRE_PUSH_HOOK_ENV_GATE_STALE,
        suggestion: DOCTOR_MESSAGES.PRE_PUSH_HOOK_STALE_SUGGESTION,
      };
    }
    // Issue #48: a hook that already has the sync-knowledge + env-gate steps but predates the
    // `hooks check` gate would run the chain even when `tier-b-c-prepush` is disabled.
    if (!hasHooksCheck) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.PRE_PUSH_HOOK_HOOKS_CHECK_STALE,
        suggestion: DOCTOR_MESSAGES.PRE_PUSH_HOOK_STALE_SUGGESTION,
      };
    }
    // Issue #196: a hook with the `hooks check` gate but without the failure hint
    // swallows Tier B/C failures with zero push-time visibility.
    if (!hasFailureHint) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.PRE_PUSH_HOOK_FAILURE_HINT_STALE,
        suggestion: DOCTOR_MESSAGES.PRE_PUSH_HOOK_STALE_SUGGESTION,
      };
    }

    if (hasCrlfHookBlock(hook)) return CRLF_HOOK_RESULT;

    if (!(await this.canHookFindDocuvia(hook))) {
      return {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.PRE_PUSH_HOOK_NOT_RESOLVABLE,
        suggestion: DOCTOR_MESSAGES.GIT_HOOK_NOT_RESOLVABLE_SUGGESTION,
      };
    }

    const hooksDir = await git.resolveHooksDir(this.workspaceRoot);
    return {
      status: DiagnosticStatus.PASS,
      message: DOCTOR_MESSAGES.PRE_PUSH_HOOK_OK(
        path.join(hooksDir, GitConstants.PRE_PUSH_HOOK_NAME),
      ),
    };
  }

  /** Not configured is fine; configured but not reachable is a failure. Never throws. */
  private async runLlmReachabilityDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
    llmBaseUrl: string | undefined,
    llmApiKey: string | undefined,
    llmModel: string | undefined,
  ): Promise<boolean> {
    if (!llmBaseUrl || !llmModel) {
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.LLM_REACHABILITY] = {
        status: DiagnosticStatus.PASS,
        message: DOCTOR_MESSAGES.LLM_NOT_CONFIGURED,
      };
      return true;
    }
    if (!docuviaFactory.has(TOKENS.LlmClient)) return true;

    try {
      const buildLlmClient = docuviaFactory.resolve(TOKENS.LlmClient);
      const llmClient = buildLlmClient();
      llmClient.initialize({ baseUrl: llmBaseUrl, apiKey: llmApiKey });
      const availability = await llmClient.checkBridgeReachability(llmModel);

      if (availability.available) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.LLM_REACHABILITY] = {
          status: DiagnosticStatus.PASS,
          message: DOCTOR_MESSAGES.LLM_REACHABLE,
        };
        return true;
      }

      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.LLM_REACHABILITY] = {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.LLM_UNREACHABLE(availability.reason ?? ""),
        suggestion: DOCTOR_MESSAGES.LLM_UNREACHABLE_SUGGESTION,
      };
      return false;
    } catch {
      return true;
    }
  }

  /** Whether the language servers of the waiting files are there; other languages are not looked
   *  for. A failure, because a batch without one wastes its time and finds nothing. Never
   *  throws. */
  private async runLspBinaryDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.EdgeResolutionProviders)) return true;

    try {
      const registry = docuviaFactory.resolve(TOKENS.EdgeResolutionProviders, {
        logger: this.logger,
      });
      const languagesToCheck = await resolveQueuedLanguages(
        this.workspaceRoot,
        registry,
      );

      const used = !(await this.lspNeverUsed());
      let allAvailable = true;
      for (const languageId of languagesToCheck) {
        const buildProvider = registry[languageId];
        if (!buildProvider) continue;
        const provider = buildProvider();
        const availability = await provider.checkAvailability(
          this.workspaceRoot,
        );

        const row = lspBinaryResult(provider.name, availability, used);
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.LSP_BINARY(languageId)] = row;
        if (row.status === DiagnosticStatus.FAIL) allAvailable = false;
      }
      return allAvailable;
    } catch {
      // Never crash doctor over this check.
      return true;
    }
  }

  /** What documents name and the repository does not have (#598). Never affects the result. */
  private async runDocumentReferencesDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<void> {
    if (!docuviaFactory.has(TOKENS.GitProvider)) return;
    try {
      const { documents, broken } = await findBrokenReferences(
        this.workspaceRoot,
        docuviaFactory.resolve(TOKENS.GitProvider),
      );
      if (documents === 0) return;
      const described = describeReferences(broken);
      const fullList =
        described.length > MAX_LISTED_REFERENCES
          ? await saveFullList(this.workspaceRoot, described)
          : undefined;
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.DOCUMENT_REFERENCES] =
        broken.length === 0
          ? {
              status: DiagnosticStatus.PASS,
              message: DOCTOR_MESSAGES.DOCUMENT_REFERENCES_FOUND(documents),
            }
          : {
              status: DiagnosticStatus.FAIL,
              message: DOCTOR_MESSAGES.DOCUMENT_REFERENCES_BROKEN(
                described.length,
                described.slice(0, MAX_LISTED_REFERENCES),
                fullList,
              ),
              suggestion: DOCTOR_MESSAGES.DOCUMENT_REFERENCES_SUGGESTION,
            };
    } catch (error: unknown) {
      this.logger.debug(String(error));
    }
  }

  private async runAgentHooksDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<void> {
    const checks: {
      key: string;
      dir: string;
      filename: string;
      platformName: string;
    }[] = [
      {
        key: DOCTOR_DIAGNOSTIC_KEYS.AGENT_HOOKS_CLAUDE,
        dir: CLAUDE_HOOKS_DIR,
        filename: DOCUVIA_HOOK_JS_FILENAME,
        platformName: DOCTOR_AGENT_PLATFORM_NAMES.CLAUDE,
      },
      {
        key: DOCTOR_DIAGNOSTIC_KEYS.AGENT_HOOKS_CURSOR,
        dir: CURSOR_HOOKS_DIR,
        filename: DOCUVIA_HOOK_CJS_FILENAME,
        platformName: DOCTOR_AGENT_PLATFORM_NAMES.CURSOR,
      },
    ];

    for (const { key, dir, filename, platformName } of checks) {
      const hookPath = path.join(this.workspaceRoot, dir, filename);
      let found: boolean;
      try {
        await fs.stat(hookPath);
        found = true;
      } catch {
        found = false;
      }

      diagnostics[key] = {
        status: DiagnosticStatus.PASS,
        message: found
          ? DOCTOR_MESSAGES.AGENT_HOOKS_FOUND(platformName)
          : DOCTOR_MESSAGES.AGENT_HOOKS_NOT_FOUND(platformName),
      };
    }
  }

  /** Never a failure, exceeded or not. Without a database it says nothing; `db_found` does.
   *  Never throws. */
  private async runTierBCommitCapDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
    commitCap: number | undefined,
  ): Promise<void> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) {
      return;
    }

    let store: IGraphStore | undefined;
    try {
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });

      const cap = commitCap ?? GitConstants.DEFAULT_TIER_B_COMMIT_CAP_BYTES;
      const changed = readTierBChangedBytes(store);
      const exceeded = isTierBCommitCapExceeded(store, cap);

      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.TIER_B_COMMIT_CAP] = {
        status: DiagnosticStatus.PASS,
        message: exceeded
          ? DOCTOR_MESSAGES.TIER_B_CAP_EXCEEDED(changed, cap)
          : DOCTOR_MESSAGES.TIER_B_CAP_OK(changed, cap),
      };
    } catch {
      // db not found/unopenable (already covered by db_found's own FAIL) or a git-command
      // failure -- either way this check degrades to silently skipped, never a doctor crash.
    } finally {
      await store?.close();
    }
  }

  /** Few files checked is a failure: an empty answer for an unchecked file looks like "nothing
   *  depends on it". Without a database it says nothing. */
  private async runTierBCoverageDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) {
      return true;
    }

    let store: IGraphStore | undefined;
    try {
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });

      const { totalFiles, processedFiles } = store.files.getTierBCoverage();
      if (await this.hasNeverEnriched(store)) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.TIER_B_COVERAGE] = {
          status: DiagnosticStatus.PASS,
          message: DOCTOR_MESSAGES.TIER_B_NOT_ENABLED(totalFiles),
          suggestion: DOCTOR_MESSAGES.TIER_B_NOT_ENABLED_SUGGESTION,
        };
        return true;
      }
      const coverage = totalFiles > 0 ? processedFiles / totalFiles : 1;
      const belowThreshold =
        coverage < GitConstants.DEFAULT_TIER_B_COVERAGE_FAIL_THRESHOLD;

      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.TIER_B_COVERAGE] = belowThreshold
        ? {
            status: DiagnosticStatus.FAIL,
            message: DOCTOR_MESSAGES.TIER_B_COVERAGE_LOW(
              processedFiles,
              totalFiles,
              coverage * 100,
            ),
            suggestion: DOCTOR_MESSAGES.TIER_B_COVERAGE_LOW_SUGGESTION,
          }
        : {
            status: DiagnosticStatus.PASS,
            message: DOCTOR_MESSAGES.TIER_B_COVERAGE_OK(
              processedFiles,
              totalFiles,
            ),
          };
      return !belowThreshold;
    } catch {
      // db not found/unopenable (already covered by db_found's own FAIL) -- degrades to silently
      // skipped, never a doctor crash.
      return true;
    } finally {
      await store?.close();
    }
  }

  /** The database exists but has no code in it, so decisions cannot be attached to anything
   *  (#57). */
  private async runGraphEmptyDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) return true;

    let store: IGraphStore | undefined;
    try {
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });

      const project = store.projects.getFirst();
      const { l2Nodes } = store.graph.count();
      const isEmpty = !project || l2Nodes === 0;

      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.GRAPH_EMPTY] = isEmpty
        ? {
            status: DiagnosticStatus.FAIL,
            message: DOCTOR_MESSAGES.GRAPH_EMPTY,
            // `init` reached its end and found nothing, so running it again does not help.
            suggestion: store.meta.get(
              GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
            )
              ? DOCTOR_MESSAGES.GRAPH_EMPTY_NO_SOURCE_SUGGESTION
              : DOCTOR_MESSAGES.GRAPH_EMPTY_SUGGESTION,
          }
        : {
            status: DiagnosticStatus.PASS,
            message: DOCTOR_MESSAGES.GRAPH_EMPTY_OK(l2Nodes),
          };
      return !isEmpty;
    } catch {
      // db not found/unopenable (already covered by db_found's own FAIL) -- silently skipped,
      // never a doctor crash.
      return true;
    } finally {
      await store?.close();
    }
  }

  /** An installed hook that never runs leaves the graph behind `HEAD` (#58). Fine when they
   *  match, or when `analyze.log` has a recent entry; otherwise a failure. Says nothing without
   *  a database or a commit. */
  private async runPostCommitIngestionDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) return true;
    if (!docuviaFactory.has(TOKENS.GitProvider)) return true;

    let store: IGraphStore | undefined;
    try {
      const git = docuviaFactory.resolve(TOKENS.GitProvider);
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });

      const headSha = await git.getHeadSha(this.workspaceRoot);
      if (!headSha) return true; // unborn/headless HEAD -- nothing to compare against

      const lastIngestedSha = store.meta.get(
        GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
      );
      const tierCQueued = readTierCQueue(store, this.logger).length;

      if (lastIngestedSha === headSha) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.POST_COMMIT_INGESTION] = {
          status: DiagnosticStatus.PASS,
          message: DOCTOR_MESSAGES.POST_COMMIT_INGESTION_OK(tierCQueued),
        };
        return true;
      }

      const recent = await this.hasRecentAnalyzeActivity();
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.POST_COMMIT_INGESTION] = recent
        ? {
            status: DiagnosticStatus.PASS,
            message: DOCTOR_MESSAGES.POST_COMMIT_INGESTION_RECENT(
              lastIngestedSha,
              tierCQueued,
            ),
          }
        : {
            status: DiagnosticStatus.FAIL,
            message: DOCTOR_MESSAGES.POST_COMMIT_INGESTION_STALE(tierCQueued),
            suggestion: DOCTOR_MESSAGES.POST_COMMIT_INGESTION_STALE_SUGGESTION,
          };
      return recent;
    } catch {
      // db not found/unopenable (already covered by db_found's own FAIL) or a git-command
      // failure -- degrades to silently skipped, never a doctor crash.
      return true;
    } finally {
      await store?.close();
    }
  }

  /** Whether `analyze.log` has an entry of the last minutes. */
  private async hasRecentAnalyzeActivity(): Promise<boolean> {
    const logPath = path.join(
      this.workspaceRoot,
      DOCUVIA_DIR_NAME,
      DOCUVIA_LOGS_DIR_NAME,
      ANALYZE_LOG_FILE_NAME,
    );

    let content: string;
    try {
      content = await fs.readFile(logPath, UTF8_ENCODING);
    } catch {
      return false;
    }

    const graceMs = GitConstants.DEFAULT_POST_COMMIT_INGESTION_GRACE_MS;
    const now = Date.now();
    const lines = content.split("\n").filter((l) => l.trim().length > 0);
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (typeof entry.ts === "string") {
          const ts = Date.parse(entry.ts);
          if (!Number.isNaN(ts) && now - ts <= graceMs) return true;
        }
      } catch {
        // Ignore malformed lines
      }
    }
    return false;
  }

  /** Without a model the queue cannot be drained, which is no defect. */
  private async isTierCUnused(
    isLlmConfigured: boolean,
    wasDrained: boolean,
    store: IGraphStore,
  ): Promise<boolean> {
    if (!isLlmConfigured) return true;
    return !wasDrained && (await this.hasNeverEnriched(store));
  }

  /** The URL can answer while the service behind it does not work (#134). A failure when entries
   *  wait and the last run finished none, or there never was one. */
  private async runTierCQueueDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
    isLlmConfigured: boolean,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) return true;

    let store: IGraphStore | undefined;
    try {
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });

      const queued = readTierCQueue(store, this.logger).length;
      if (queued === 0) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.TIER_C_QUEUE] = {
          status: DiagnosticStatus.PASS,
          message: DOCTOR_MESSAGES.TIER_C_QUEUE_OK(0, 0),
        };
        return true;
      }

      const lastDrain = await this.readLastTierCDrainOutcome();
      if (
        await this.isTierCUnused(isLlmConfigured, Boolean(lastDrain), store)
      ) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.TIER_C_QUEUE] = {
          status: DiagnosticStatus.PASS,
          message: DOCTOR_MESSAGES.TIER_C_QUEUE_NOT_ENABLED(queued),
        };
        return true;
      }
      if (!lastDrain) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.TIER_C_QUEUE] = {
          status: DiagnosticStatus.FAIL,
          message: DOCTOR_MESSAGES.TIER_C_QUEUE_NEVER_DRAINED(queued),
          suggestion: DOCTOR_MESSAGES.TIER_C_QUEUE_NEVER_DRAINED_SUGGESTION,
        };
        return false;
      }
      if (lastDrain.processed === 0) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.TIER_C_QUEUE] = {
          status: DiagnosticStatus.FAIL,
          message: DOCTOR_MESSAGES.TIER_C_QUEUE_STUCK(
            queued,
            lastDrain.reason ?? "unknown",
          ),
          suggestion: DOCTOR_MESSAGES.TIER_C_QUEUE_STUCK_SUGGESTION,
        };
        return false;
      }
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.TIER_C_QUEUE] = {
        status: DiagnosticStatus.PASS,
        message: DOCTOR_MESSAGES.TIER_C_QUEUE_OK(queued, lastDrain.processed),
      };
      return true;
    } catch {
      // db not found/unopenable (already covered by db_found's own FAIL) -- silently skipped,
      // never a doctor crash.
      return true;
    } finally {
      await store?.close();
    }
  }

  /** Decisions that wait for a commit of a file that nobody changes any more (#134). Age
   *  decides, not number: a new one is just waiting. */
  private async runStagedL3Diagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    let pending: { filePath: string; stagedAt: string }[];
    try {
      pending = await readPendingDecisions(this.workspaceRoot, this.logger);
    } catch {
      // Unreadable/corrupt staging file -- `analyze --flush-staged-l3` owns that error path; a
      // diagnostic must never crash the whole doctor run over it.
      return true;
    }

    const now = Date.now();
    const stranded = pending.filter((entry) => {
      const stagedAt = Date.parse(entry.stagedAt);
      // A malformed/absent timestamp can't be aged, so it is never counted as stranded --
      // reporting an unknown age as "waited 0 days" would be a fabricated number.
      return (
        Number.isFinite(stagedAt) &&
        now - stagedAt >= GitConstants.DEFAULT_STAGED_L3_STRANDED_AFTER_MS
      );
    });

    if (stranded.length === 0) {
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.STAGED_L3_DECISIONS] = {
        status: DiagnosticStatus.PASS,
        message: DOCTOR_MESSAGES.STAGED_L3_OK(pending.length),
      };
      return true;
    }

    const oldest = stranded.reduce((a, b) =>
      Date.parse(a.stagedAt) <= Date.parse(b.stagedAt) ? a : b,
    );
    const ageDays = Math.floor(
      (now - Date.parse(oldest.stagedAt)) /
        GitConstants.DEFAULT_STAGED_L3_STRANDED_AFTER_MS,
    );

    diagnostics[DOCTOR_DIAGNOSTIC_KEYS.STAGED_L3_DECISIONS] = {
      status: DiagnosticStatus.FAIL,
      message: DOCTOR_MESSAGES.STAGED_L3_STRANDED(
        stranded.length,
        ageDays,
        oldest.filePath,
      ),
      suggestion: DOCTOR_MESSAGES.STAGED_L3_STRANDED_SUGGESTION,
    };
    return false;
  }

  /** `.docuvia/logs/analyze.log`, without content when no run has written one. */
  private async readAnalyzeLog(): Promise<
    { content?: string } | { unreadable: true }
  > {
    try {
      const file = path.join(
        this.workspaceRoot,
        DOCUVIA_DIR_NAME,
        DOCUVIA_LOGS_DIR_NAME,
        ANALYZE_LOG_FILE_NAME,
      );
      return { content: await fs.readFile(file, UTF8_ENCODING) };
    } catch (err) {
      const isMissing = (err as NodeJS.ErrnoException).code === "ENOENT";
      return isMissing ? {} : { unreadable: true };
    }
  }

  /** Nobody has used the optional steps yet (#641). A run that failed for every file leaves
   *  nothing behind either, so the log decides. */
  private async lspNeverUsed(): Promise<boolean> {
    let store: IGraphStore | undefined;
    try {
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });
      return await this.hasNeverEnriched(store);
    } catch {
      return false;
    } finally {
      await store?.close();
    }
  }

  private async hasNeverEnriched(store: IGraphStore): Promise<boolean> {
    const { totalFiles, processedFiles } = store.files.getTierBCoverage();
    if (totalFiles === 0 || processedFiles > 0) return false;
    const log = await this.readAnalyzeLog();
    // What cannot be read is unknown, not "never".
    return (
      !("unreadable" in log) && !OPTIONAL_STEP_EVENT.test(log.content ?? "")
    );
  }

  /** How many entries the last run of Tier C finished, and why the last one failed. `undefined`
   *  when there was none. */
  private async readLastTierCDrainOutcome(): Promise<
    { processed: number; reason?: string } | undefined
  > {
    const log = await this.readAnalyzeLog();
    if (!("content" in log) || log.content === undefined) return undefined;
    const { content } = log;

    let lastSummary: { processed: number } | undefined;
    let lastFailureReason: string | undefined;
    for (const line of content.split("\n")) {
      try {
        const entry = JSON.parse(line);
        if (entry.event === ANALYZE_EVENTS.TIER_C_SUMMARY) {
          lastSummary = { processed: Number(entry.processed ?? 0) };
        } else if (
          entry.event === ANALYZE_EVENTS.TIER_C_ITEM_FAILED &&
          typeof entry.reason === "string"
        ) {
          lastFailureReason = entry.reason;
        }
      } catch {
        // Ignore malformed lines
      }
    }
    if (!lastSummary) return undefined;
    return { processed: lastSummary.processed, reason: lastFailureReason };
  }

  /** The graph is complete, but nothing is described (#135). A failure only when an LLM is
   *  configured. */
  private async runL2SemanticCoverageDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
    isLlmConfigured: boolean,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) return true;

    let store: IGraphStore | undefined;
    try {
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });

      const { totalNodes, describedNodes } = store.graph.getSemanticCoverage();
      if (isLlmConfigured && (await this.hasNeverEnriched(store))) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.L2_SEMANTIC_COVERAGE] = {
          status: DiagnosticStatus.PASS,
          message: DOCTOR_MESSAGES.L2_SEMANTIC_COVERAGE_NOT_ENABLED(
            describedNodes,
            totalNodes,
          ),
        };
        return true;
      }
      const coverage = totalNodes > 0 ? describedNodes / totalNodes : 1;
      const belowThreshold =
        coverage < GitConstants.DEFAULT_L2_SEMANTIC_COVERAGE_FAIL_THRESHOLD;
      // A structural-only graph (Tier C not configured) is a legitimate state, not a
      // defect -- FAIL only when the LLM enrichment pass is configured yet descriptions never
      // materialized.
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.L2_SEMANTIC_COVERAGE] = belowThreshold
        ? isLlmConfigured
          ? {
              status: DiagnosticStatus.FAIL,
              message: DOCTOR_MESSAGES.L2_SEMANTIC_COVERAGE_LOW(
                describedNodes,
                totalNodes,
                coverage * 100,
              ),
              suggestion: DOCTOR_MESSAGES.L2_SEMANTIC_COVERAGE_LOW_SUGGESTION,
            }
          : {
              status: DiagnosticStatus.PASS,
              message: DOCTOR_MESSAGES.L2_SEMANTIC_COVERAGE_STRUCTURAL_ONLY(
                describedNodes,
                totalNodes,
              ),
            }
        : {
            status: DiagnosticStatus.PASS,
            message: DOCTOR_MESSAGES.L2_SEMANTIC_COVERAGE_OK(
              describedNodes,
              totalNodes,
            ),
          };
      return !(belowThreshold && isLlmConfigured);
    } catch {
      // db not found/unopenable (already covered by db_found's own FAIL) -- silently skipped,
      // never a doctor crash.
      return true;
    } finally {
      await store?.close();
    }
  }

  /** Issue #620: decisions that no longer point at a node although their file is in the graph. A
   *  store that cannot be opened is `db_found`'s failure, so it is skipped here. */
  private async runDetachedDecisionsDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) return true;
    let store: IGraphStore | undefined;
    try {
      store = await docuviaFactory.resolve(TOKENS.GraphStoreOpener)({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });
      const count = store.l3.countReattachable?.();
      if (count === undefined) return true;
      const titles = (store.l3.listWithoutFile?.() ?? []).map(
        ({ title }) => title,
      );
      // Listed, but no failure: deleting a file is normal work (#767).
      const withoutFile = DOCTOR_MESSAGES.DECISIONS_WITHOUT_FILE(titles);
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.DETACHED_DECISIONS] =
        count === 0
          ? {
              status: DiagnosticStatus.PASS,
              message: DOCTOR_MESSAGES.DETACHED_DECISIONS_OK + withoutFile,
            }
          : {
              status: DiagnosticStatus.FAIL,
              message:
                DOCTOR_MESSAGES.DETACHED_DECISIONS_FOUND(count) + withoutFile,
              suggestion: DOCTOR_MESSAGES.DETACHED_DECISIONS_SUGGESTION,
            };
      return count === 0;
    } catch {
      return true;
    } finally {
      await store?.close();
    }
  }

  /** Another worktree has a graph of its own, and the two never meet (#137). */
  private async runWorktreeDivergenceDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GitProvider)) return true;

    try {
      const git = docuviaFactory.resolve(TOKENS.GitProvider);
      const worktrees = await git.listWorktrees(this.workspaceRoot);
      const thisRoot = await realFolder(this.workspaceRoot);

      const divergent: string[] = [];
      for (const worktree of worktrees) {
        if ((await realFolder(worktree.path)) === thisRoot) continue;
        const dbPath = path.join(
          worktree.path,
          DOCUVIA_DIR_NAME,
          LOCAL_DB_FILE_NAME,
        );
        const stat = await fs.stat(dbPath).catch(() => null);
        if (stat) divergent.push(worktree.path);
      }

      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.WORKTREE_DIVERGENCE] =
        divergent.length > 0
          ? {
              status: DiagnosticStatus.FAIL,
              message: DOCTOR_MESSAGES.WORKTREE_DIVERGENCE_FAIL(
                divergent.length,
                divergent,
              ),
              suggestion: DOCTOR_MESSAGES.WORKTREE_DIVERGENCE_SUGGESTION,
            }
          : {
              status: DiagnosticStatus.PASS,
              message: DOCTOR_MESSAGES.WORKTREE_DIVERGENCE_OK(worktrees.length),
            };
      return divergent.length === 0;
    } catch {
      return true;
    }
  }

  /** How many decisions agents recorded, and how many changed files have none (#139). Never a
   *  failure. */
  private async runAgentAuthoredAdoptionDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) return true;
    if (!docuviaFactory.has(TOKENS.GitProvider)) return true;

    let store: IGraphStore | undefined;
    try {
      const git = docuviaFactory.resolve(TOKENS.GitProvider);
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });

      const headSha = await git.getHeadSha(this.workspaceRoot);
      const lastIngestedSha = store.meta.get(
        GitConstants.META_KEY_LAST_INGESTED_SOURCE_SHA,
      );
      const changedFiles =
        lastIngestedSha && lastIngestedSha !== headSha
          ? await git.getChangedFilesSince(this.workspaceRoot, lastIngestedSha)
          : [];

      if (changedFiles.length === 0) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.AGENT_AUTHED_ADOPTION] = {
          status: DiagnosticStatus.PASS,
          message: DOCTOR_MESSAGES.AGENT_AUTHED_ADOPTION_SKIPPED,
        };
        return true;
      }

      const pending = await readPendingDecisions(
        this.workspaceRoot,
        this.logger,
      );
      const stagedKeys = new Set(pending.map((d) => d.filePath));
      const agentAuthoredL3 = store.l3
        .getAllExportable()
        .filter(
          (row) => row.source === L3DecisionSources.AGENT_AUTHORED,
        ).length;
      const filesWithoutDecision = changedFiles.filter(
        (c) => !stagedKeys.has(c.file),
      ).length;

      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.AGENT_AUTHED_ADOPTION] = {
        status: DiagnosticStatus.PASS,
        message: DOCTOR_MESSAGES.AGENT_AUTHED_ADOPTION_OK(
          pending.length,
          changedFiles.length,
          filesWithoutDecision,
          agentAuthoredL3,
        ),
      };
      return true;
    } catch {
      return true;
    } finally {
      await store?.close();
    }
  }

  /** How many calls were matched (#221). Never a failure, because the right share is not known. */
  private async runCallGraphResolutionDiagnostic(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.GraphStoreOpener)) return true;

    let store: IGraphStore | undefined;
    try {
      const openStore = docuviaFactory.resolve(TOKENS.GraphStoreOpener);
      store = await openStore({
        dbPath: resolveDbPath(this.workspaceRoot),
        readonly: true,
      });

      const { byFile, total } = aggregateStoredCallResolution(store);
      const files = Object.keys(byFile).length;

      if (files === 0 || total.total === 0) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.CALL_GRAPH_RESOLUTION] = {
          status: DiagnosticStatus.PASS,
          message: DOCTOR_MESSAGES.CALL_GRAPH_RESOLUTION_NO_DATA,
        };
        return true;
      }

      // Every structural exclusion (self-calls, #192's unnameable shapes, #230's provably
      // external and unknown-receiver sites) lives in one shared helper so this diagnostic and
      // the persister's own rollup can never disagree about what the rate means.
      const applicable = callResolutionDenominator(total);
      const rate = applicable > 0 ? total.resolved / applicable : 1;
      const belowThreshold =
        rate < GitConstants.DEFAULT_CALL_RESOLUTION_NOTE_THRESHOLD;

      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.CALL_GRAPH_RESOLUTION] = belowThreshold
        ? {
            status: DiagnosticStatus.PASS,
            message: DOCTOR_MESSAGES.CALL_GRAPH_RESOLUTION_LOW(
              total.resolved,
              applicable,
              rate * 100,
              files,
            ),
            suggestion: DOCTOR_MESSAGES.CALL_GRAPH_RESOLUTION_LOW_SUGGESTION,
          }
        : {
            status: DiagnosticStatus.PASS,
            message: DOCTOR_MESSAGES.CALL_GRAPH_RESOLUTION_OK(
              total.resolved,
              applicable,
              files,
            ),
          };
      return true;
    } catch {
      // db not found/unopenable (already covered by db_found's own FAIL) -- degrades to
      // silently skipped, never a doctor crash.
      return true;
    } finally {
      await store?.close();
    }
  }

  /** `!skipDb` branch of `execute` — checks the local db exists and (if so) delegates to the
   *  registered `DiagnosticRunnerDb`. Returns whether every db diagnostic passed. */
  private async runDbDiagnostics(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    const dbPath = path.join(
      this.workspaceRoot,
      DOCUVIA_DIR_NAME,
      LOCAL_DB_FILE_NAME,
    );
    const hasDb = await fs.stat(dbPath).catch(() => null);

    if (!hasDb) {
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.DB_FOUND] = {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.DB_NOT_FOUND_AT(dbPath),
        suggestion: DOCTOR_MESSAGES.DB_NOT_FOUND_SUGGESTION,
      };
      return false;
    }

    if (!docuviaFactory.has(TOKENS.DiagnosticRunnerDb)) {
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.DB_RUNNER] = {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.DB_RUNNER_NOT_REGISTERED,
      };
      return false;
    }

    const dbRunner = docuviaFactory.resolve(TOKENS.DiagnosticRunnerDb);
    const dbResults = await dbRunner.checkHealth(dbPath);
    return this.mergeDiagnosticResults(diagnostics, dbResults);
  }

  /** `!skipGit` branch of `execute` — delegates to the registered `DiagnosticRunnerGit`,
   *  translating a thrown error into a single FAIL diagnostic. Returns whether every git
   *  diagnostic passed. */
  private async runGitDiagnostics(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    if (!docuviaFactory.has(TOKENS.DiagnosticRunnerGit)) {
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.GIT_RUNNER] = {
        status: DiagnosticStatus.FAIL,
        message: DOCTOR_MESSAGES.GIT_RUNNER_NOT_REGISTERED,
      };
      return false;
    }

    try {
      const gitRunner = docuviaFactory.resolve(TOKENS.DiagnosticRunnerGit, {
        logger: this.logger,
      });
      const gitResults = await gitRunner.checkHealth(this.workspaceRoot);
      return this.mergeDiagnosticResults(diagnostics, gitResults);
    } catch (error: unknown) {
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.GIT_REACHABILITY] =
        this.buildGitReachabilityFailure(error);
      return false;
    }
  }

  /** Merges runner results into `diagnostics` and reports whether all of them passed — shared
   *  by `runDbDiagnostics` and `runGitDiagnostics`. */
  private mergeDiagnosticResults(
    diagnostics: Record<string, DiagnosticResult>,
    results: Record<string, DiagnosticResult>,
  ): boolean {
    let passed = true;
    for (const [key, res] of Object.entries(results)) {
      diagnostics[key] = res;
      if (res.status === DiagnosticStatus.FAIL) passed = false;
    }
    return passed;
  }

  /** Builds the FAIL `DiagnosticResult` for a `DiagnosticRunnerGit.checkHealth` rejection,
   *  attaching a targeted suggestion for known `DocuviaError` codes/messages. */
  private buildGitReachabilityFailure(error: unknown): DiagnosticResult {
    const message =
      error instanceof DocuviaError || error instanceof Error
        ? error.message
        : String(error);

    let suggestion = undefined;
    if (error instanceof DocuviaError) {
      if (error.code === ErrorCodes.GIT_NETWORK_TIMEOUT) {
        suggestion = DOCTOR_MESSAGES.GIT_NETWORK_TIMEOUT_SUGGESTION;
      } else if (
        error.code === ErrorCodes.GIT_COMMAND_FAILED &&
        message.includes(DOCTOR_MESSAGES.GIT_NOT_A_REPO_TEXT)
      ) {
        suggestion = DOCTOR_MESSAGES.GIT_NOT_A_REPO_SUGGESTION;
      } else if (
        error.code === ErrorCodes.GIT_COMMAND_FAILED &&
        message.includes(DOCTOR_MESSAGES.GIT_REMOTE_UNREADABLE_TEXT)
      ) {
        suggestion = DOCTOR_MESSAGES.GIT_REMOTE_UNREADABLE_SUGGESTION;
      }
    }

    return {
      status: DiagnosticStatus.FAIL,
      message: DOCTOR_MESSAGES.GIT_REACHABILITY_FAILED(message),
      suggestion,
    };
  }

  /** `!skipLogs` branch of `execute` — scans `.docuvia/logs/*.log` for error-level entries.
   *  A missing log directory is treated as PASS (nothing to check), matching prior behavior. */
  private async runLogsDiagnostics(
    diagnostics: Record<string, DiagnosticResult>,
  ): Promise<boolean> {
    const logPath = path.join(
      this.workspaceRoot,
      DOCUVIA_DIR_NAME,
      DOCUVIA_LOGS_DIR_NAME,
    );

    try {
      const { errorsFound, logsChecked } = await this.scanLogFiles(logPath);
      if (errorsFound > 0) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.LOGS] = {
          status: DiagnosticStatus.FAIL,
          message: DOCTOR_MESSAGES.LOGS_ERRORS_FOUND(errorsFound),
          suggestion: DOCTOR_MESSAGES.LOGS_ERRORS_FOUND_SUGGESTION,
        };
        return false;
      }
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.LOGS] = {
        status: DiagnosticStatus.PASS,
        message: DOCTOR_MESSAGES.LOGS_CHECKED_CLEAN(logsChecked),
      };
      return true;
    } catch (error: unknown) {
      // Only a missing folder is normal; a file that was listed has to be readable.
      if (
        !isMissing(error) ||
        (error as NodeJS.ErrnoException).path !== logPath
      ) {
        diagnostics[DOCTOR_DIAGNOSTIC_KEYS.LOGS] = {
          status: DiagnosticStatus.FAIL,
          message: DOCTOR_MESSAGES.LOGS_UNREADABLE((error as Error).message),
          suggestion: DOCTOR_MESSAGES.LOGS_UNREADABLE_SUGGESTION,
        };
        return false;
      }
      diagnostics[DOCTOR_DIAGNOSTIC_KEYS.LOGS] = {
        status: DiagnosticStatus.PASS,
        message: DOCTOR_MESSAGES.LOGS_NOT_FOUND_AT(logPath),
      };
      return true;
    }
  }

  /** Reads every `LOG_FILE_EXTENSION` file under `logPath` and counts newline-delimited JSON
   *  entries with `level >= 50`, ignoring malformed lines — the counting core of
   *  `runLogsDiagnostics`. */
  private async scanLogFiles(
    logPath: string,
  ): Promise<{ errorsFound: number; logsChecked: number }> {
    let errorsFound = 0;
    let logsChecked = 0;
    const logs = await fs.readdir(logPath);
    for (const log of logs) {
      if (!log.endsWith(LOG_FILE_EXTENSION)) continue;
      logsChecked++;
      const content = await fs.readFile(path.join(logPath, log), UTF8_ENCODING);
      const lines = content.split("\n").filter((l) => l.trim().length > 0);
      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          if (entry.level && entry.level >= 50) {
            errorsFound++;
          }
        } catch {
          // Ignore malformed JSON
        }
      }
    }
    return { errorsFound, logsChecked };
  }
}
