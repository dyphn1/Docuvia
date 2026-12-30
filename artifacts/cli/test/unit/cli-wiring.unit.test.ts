import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ui } from "../../src/ui/wizard.js";
import { AnalyzeWorkflow } from "../../../../lib/ui-core/src/workflows/analyze/analyze-workflow.js";
import { CallResolutionQuarantineWorkflow } from "../../../../lib/ui-core/src/workflows/analyze/call-resolution-quarantine-workflow.js";
import { CleanWorkflow } from "../../../../lib/ui-core/src/workflows/clean/clean-workflow.js";
import { DoctorWorkflow } from "../../../../lib/ui-core/src/workflows/doctor/doctor-workflow.js";
import { ExportTopologyWorkflow } from "../../../../lib/ui-core/src/workflows/export-topology/export-topology-workflow.js";
import { HydrateWorkflow } from "../../../../lib/ui-core/src/workflows/hydrate/hydrate-workflow.js";
import { ImpactWorkflow } from "../../../../lib/ui-core/src/workflows/impact/impact-workflow.js";
import { QueryWorkflow } from "../../../../lib/ui-core/src/workflows/query/query-workflow.js";
import { ReviewWorkflow } from "../../../../lib/ui-core/src/workflows/review/review-workflow.js";
import { SnapshotWorkflow } from "../../../../lib/ui-core/src/workflows/snapshot/snapshot-workflow.js";
import { StatusWorkflow } from "../../../../lib/ui-core/src/workflows/status/status-workflow.js";
import { SyncKnowledgeWorkflow } from "../../../../lib/ui-core/src/workflows/sync-knowledge/sync-knowledge-workflow.js";
import { UninstallHooksWorkflow } from "../../../../lib/ui-core/src/workflows/uninstall/uninstall-hooks-workflow.js";
import { InitWorkflow } from "../../../../lib/ui-core/src/workflows/init/init-workflow.js";
import { SyncWorkflow } from "../../../../lib/ui-core/src/workflows/sync/sync-workflow.js";

/**
 * Every flag and environment variable, from the command line to the workflow that uses it. Nothing
 * in between is replaced, so a value that is dropped on the way fails here.
 */
const WORKFLOWS = {
  AnalyzeWorkflow,
  CleanWorkflow,
  DoctorWorkflow,
  ExportTopologyWorkflow,
  HydrateWorkflow,
  ImpactWorkflow,
  QueryWorkflow,
  ReviewWorkflow,
  SnapshotWorkflow,
  StatusWorkflow,
  SyncKnowledgeWorkflow,
  SyncWorkflow,
  UninstallHooksWorkflow,
};

interface Call {
  name: string;
  /** What the workflow was created with, except for the logger. */
  made: Record<string, unknown>;
  args: unknown[];
}

let dir: string;
let calls: Call[];

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-wiring-"));
  fs.writeFileSync(path.join(dir, "intent.md"), "the request");
  fs.writeFileSync(path.join(dir, "artifact.json"), "the artifact");
  fs.writeFileSync(path.join(dir, "trusted.json"), "the inputs");
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

beforeEach(() => {
  calls = [];
  const record = (name: string) =>
    async function (this: object, ...args: unknown[]) {
      const { logger: _logger, ...made } = this as Record<string, unknown>;
      calls.push({ name, made, args });
      throw new Error("stopped by the test");
    } as never;
  for (const [name, workflow] of Object.entries(WORKFLOWS)) {
    vi.spyOn(workflow.prototype, "execute").mockImplementation(record(name));
  }
  vi.spyOn(
    CallResolutionQuarantineWorkflow.prototype,
    "clear",
  ).mockImplementation(record("clear"));
  vi.spyOn(
    CallResolutionQuarantineWorkflow.prototype,
    "list",
  ).mockImplementation(async (...args) => {
    calls.push({ name: "list", made: {}, args });
    return {
      active: [],
      clearAudits: [],
      currentRuleConfigurationSha256: "hash",
    } as never;
  });
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  // The first call ends the command, like the real one; the entry point then reports it and exits.
  vi.spyOn(process, "exit")
    .mockImplementation((() => undefined) as never)
    .mockImplementationOnce((code) => {
      throw new Error(`exit ${code}`);
    });
  for (const method of ["log", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation(() => undefined);
  }
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  vi.stubEnv("CI", "");
  // `init` and `analyze --force` would start a second process, which has no spies.
  vi.stubEnv("DOCUVIA_MEMORY_LIMITED", "1");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
});

const CLI_PATH = path.resolve(__dirname, "../../src/cli.ts");
let runs = 0;
/** Runs the real entry point; `cli.ts` starts when it is loaded, so each run loads it again. */
async function run(
  argv: string[],
  done: () => void,
  env: Record<string, string> = {},
) {
  // What the developer has set must not change the result.
  for (const name of [...Object.keys(LLM), "AI_DOCUVIA_FAST_MODEL"]) {
    vi.stubEnv(name, "");
    delete process.env[name];
  }
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const before = process.argv;
  process.argv = ["node", "docuvia", ...argv];
  try {
    const entry = `${CLI_PATH}?run=${++runs}`;
    await import(/* @vite-ignore */ entry);
    await vi.waitFor(done, 10_000);
  } finally {
    process.argv = before;
  }
}

const called = (name: string) => () =>
  expect(calls.map((call) => call.name)).toContain(name);

type Row = [
  argv: string,
  workflow: string,
  expected: { made?: object; args?: unknown[] },
  env?: Record<string, string>,
];

const LLM = {
  AI_DOCUVIA_INTEGRATIONS_OPENAI_BASE_URL: "http://llm",
  AI_DOCUVIA_INTEGRATIONS_OPENAI_API_KEY: "key",
  AI_DOCUVIA_MODEL: "model",
};
const lsp = "analyze --escalate-to-lsp --fallback-ast";
const has = expect.objectContaining;

const ROWS: Row[] = [
  ["status", "StatusWorkflow", { args: [{ ignoreUncommitted: false }] }],
  [
    "status --ignore-uncommitted",
    "StatusWorkflow",
    { args: [{ ignoreUncommitted: true }] },
  ],
  ["clean", "CleanWorkflow", { args: [] }],
  ["snapshot", "SnapshotWorkflow", { args: [undefined] }],
  ["hydrate", "HydrateWorkflow", { args: [{ force: false }] }],
  ["hydrate --force", "HydrateWorkflow", { args: [{ force: true }] }],
  ["hydrate -f", "HydrateWorkflow", { args: [{ force: true }] }],
  ["sync-knowledge", "SyncKnowledgeWorkflow", { made: {} }],
  [
    "sync-knowledge",
    "SyncKnowledgeWorkflow",
    { made: { gitNetworkTimeoutMs: 9 } },
    { DOCUVIA_PUSH_TIMEOUT_MS: "9" },
  ],
  [
    "publish 42 --commitSha=abc",
    "SyncWorkflow",
    {
      made: { apiUrl: "http://api", pat: "secret" },
      args: [{ projectId: "42", commitSha: "abc" }],
    },
    { DOCUVIA_API_URL: "http://api", MCP_PAT: "secret" },
  ],
  [
    "impact login",
    "ImpactWorkflow",
    { args: ["login", { ignoreUncommitted: false }] },
  ],
  [
    "impact --ignore-uncommitted login",
    "ImpactWorkflow",
    { args: ["login", has({ ignoreUncommitted: true })] },
  ],
  [
    "impact login --explain-resolution",
    "ImpactWorkflow",
    { args: ["login", has({ explainResolution: true })] },
  ],
  [
    "query login --path=skills",
    "QueryWorkflow",
    { args: ["login", undefined, { path: "skills" }] },
  ],
  ["query login", "QueryWorkflow", { args: ["login", undefined, {}] }],
  [
    "query login --limit=3 --explain-resolution",
    "QueryWorkflow",
    { args: ["login", 3, { explainResolution: true }] },
  ],
  ["review", "ReviewWorkflow", { args: [undefined, undefined, undefined] }],
  [
    "review main --head=topic --intent={dir}/intent.md",
    "ReviewWorkflow",
    { args: ["main", "topic", "the request"] },
  ],
  ["export-topology", "ExportTopologyWorkflow", { args: [{}] }],
  [
    "export-topology --collapse=file",
    "ExportTopologyWorkflow",
    { args: [{ collapse: "file" }] },
  ],
  ["analyze", "AnalyzeWorkflow", { made: { options: {} } }],
  [
    "analyze",
    "AnalyzeWorkflow",
    { made: { options: { tierBCommitCap: 5 } } },
    { DOCUVIA_TIER_B_COMMIT_CAP: "5" },
  ],
  [
    "analyze --force",
    "AnalyzeWorkflow",
    { made: { options: { force: true } } },
  ],
  ["analyze -f", "AnalyzeWorkflow", { made: { options: { force: true } } }],
  [
    "analyze --flush-staged-l3",
    "AnalyzeWorkflow",
    { made: { options: { flushStagedL3: true } } },
  ],
  [
    "analyze intent.md",
    "AnalyzeWorkflow",
    {
      made: {
        options: {
          targetPath: "intent.md",
          llmBaseUrl: "http://llm",
          llmApiKey: "key",
          llmModel: "model",
        },
      },
    },
    LLM,
  ],
  [
    "analyze intent.md",
    "AnalyzeWorkflow",
    { made: { options: has({ llmModel: "fast" }) } },
    { ...LLM, AI_DOCUVIA_MODEL: "", AI_DOCUVIA_FAST_MODEL: "fast" },
  ],
  [
    lsp,
    "AnalyzeWorkflow",
    { made: { options: { escalateToLsp: true, fallbackAst: true } } },
  ],
  [
    `${lsp} --full --force --tier-c-all`,
    "AnalyzeWorkflow",
    {
      made: {
        options: {
          escalateToLsp: true,
          fallbackAst: true,
          full: true,
          force: true,
          tierCDrainAll: true,
        },
      },
    },
  ],
  [
    lsp,
    "AnalyzeWorkflow",
    {
      made: {
        options: {
          escalateToLsp: true,
          fallbackAst: true,
          lspProviderConfig: {
            binaryOverride: "/lsp",
            argsOverride: ["--stdio", "a b"],
            timeoutMs: 1,
            maxProcesses: 2,
          },
          tierBCommitCap: 3,
          llmBaseUrl: "http://llm",
          llmApiKey: "key",
          llmModel: "model",
          tierCDailyCallCap: 4,
          tierCDailyTokenCap: 5,
          tierCWallClockMs: 6,
          tierCItemCap: 7,
          tierCLoadThreshold: 0.8,
        },
      },
    },
    {
      ...LLM,
      DOCUVIA_LSP_BINARY: "/lsp",
      DOCUVIA_LSP_ARGS: "--stdio 'a b'",
      DOCUVIA_LSP_TIMEOUT_MS: "1",
      DOCUVIA_LSP_MAX_PROCESSES: "2",
      DOCUVIA_TIER_B_COMMIT_CAP: "3",
      DOCUVIA_TIER_C_DAILY_CALL_CAP: "4",
      DOCUVIA_TIER_C_DAILY_TOKEN_CAP: "5",
      DOCUVIA_TIER_C_WALL_CLOCK_MS: "6",
      DOCUVIA_TIER_C_ITEM_CAP: "7",
      DOCUVIA_TIER_C_LOAD_THRESHOLD: "0.8",
    },
  ],
  [
    `${lsp} --lsp-timeout=8 --lsp-processes=9`,
    "AnalyzeWorkflow",
    {
      made: {
        options: has({ lspProviderConfig: { timeoutMs: 8, maxProcesses: 9 } }),
      },
    },
    { DOCUVIA_LSP_TIMEOUT_MS: "1", DOCUVIA_LSP_MAX_PROCESSES: "2" },
  ],
  [
    // Zero waits without limit, so it is a value too.
    `${lsp} --lsp-timeout=0`,
    "AnalyzeWorkflow",
    { made: { options: has({ lspProviderConfig: { timeoutMs: 0 } }) } },
    { DOCUVIA_LSP_TIMEOUT_MS: "1" },
  ],
  ...(
    [
      ["", {}],
      ["--skip-db", { skipDb: true }],
      ["--skip-git", { skipGit: true }],
      ["--skip-hooks", { skipHooks: true }],
      ["--skip-logs", { skipLogs: true }],
      ["--skip-lsp", { skipLsp: true }],
      ["--skip-llm", { skipLlm: true }],
      ["--fix", { fix: true }],
    ] as const
  ).map(([flag, wanted]): Row => [
    `doctor ${flag}`.trim(),
    "DoctorWorkflow",
    {
      args: [
        {
          skipDb: false,
          skipGit: false,
          skipHooks: false,
          skipLogs: false,
          skipLsp: false,
          skipLlm: false,
          fix: false,
          ...wanted,
        },
      ],
    },
  ]),
  [
    "doctor",
    "DoctorWorkflow",
    {
      args: [
        has({
          llmBaseUrl: "http://llm",
          llmApiKey: "key",
          llmModel: "model",
          tierBCommitCap: 3,
        }),
      ],
    },
    { ...LLM, DOCUVIA_TIER_B_COMMIT_CAP: "3" },
  ],
  ["call-resolution quarantine list", "list", {}],
  [
    "call-resolution quarantine clear rule --operator=me --reason=safe",
    "clear",
    {
      args: [
        "{dir}",
        expect.anything(),
        "rule",
        { kind: "operator", operator: "me", reason: "safe" },
      ],
    },
  ],
  [
    "call-resolution quarantine clear rule --artifact={dir}/artifact.json --trusted-inputs={dir}/trusted.json",
    "clear",
    {
      args: [
        "{dir}",
        expect.anything(),
        "rule",
        {
          kind: "certification",
          artifact: "the artifact",
          trustedInputsJson: "the inputs",
        },
      ],
    },
  ],
];

const inDir = (value: string) => value.replaceAll("{dir}", dir);
const defined = (value: object) =>
  Object.fromEntries(
    Object.entries(value).filter(([, each]) => each !== undefined),
  );

describe("from the command line to the workflow", () => {
  it.each(ROWS)("[happy] %s -> %s", async (argv, workflow, expected, env) => {
    await run(argv.split(" ").map(inDir), called(workflow), env);

    const call = calls.find(({ name }) => name === workflow)!;
    if (expected.args) {
      expect(call.args).toEqual(
        expected.args.map((each) =>
          typeof each === "string" ? inDir(each) : each,
        ),
      );
    }
    if (expected.made) {
      expect(defined(call.made)).toEqual({
        workspaceRoot: dir,
        ...expected.made,
      });
    }
  });
});

/** Answers the questions of `-i` on a terminal. */
function answer(
  answers: Partial<
    Record<"askConfirm" | "askInput" | "askSelect" | "askCheckbox", unknown>
  >,
) {
  vi.spyOn(process.stdin, "isTTY", "get").mockReturnValue(true);
  for (const method of [
    "askConfirm",
    "askInput",
    "askSelect",
    "askCheckbox",
  ] as const) {
    vi.spyOn(ui, method).mockImplementation((async () => {
      if (!(method in answers)) throw new Error(`${method} was not expected`);
      return answers[method];
    }) as never);
  }
}

const said = () =>
  [console.log, console.warn, console.error]
    .flatMap((each) => vi.mocked(each).mock.calls.flat())
    .join("\n");

it.each([
  ["", ".docuvia", ["topology.html", "topology.json"]],
  ["--out=map", "map", ["topology.html", "topology.json"]],
  ["--out=json --json-only", "json", ["topology.json"]],
])("export-topology %s writes to %s", async (flags, folder, files) => {
  vi.mocked(ExportTopologyWorkflow.prototype.execute).mockResolvedValue({
    generatedAt: "2026-01-01T00:00:00.000Z",
    workspaceRoot: dir,
    collapsed: false,
    nodes: [],
    links: [],
    groups: [],
    stats: { nodeCount: 0, linkCount: 0, groupCount: 0, foldedLinkCount: 0 },
  } as never);
  await run(["export-topology", ...flags.split(" ").filter(Boolean)], () =>
    expect(said()).toContain("Nodes: 0"),
  );
  expect(fs.readdirSync(path.join(dir, folder)).sort()).toEqual(files);
});

it("[invalid-input] a limit that is not a number leaves the default", async () => {
  await run(lsp.split(" "), called("AnalyzeWorkflow"), {
    DOCUVIA_TIER_C_DAILY_CALL_CAP: "ten",
    DOCUVIA_TIER_C_LOAD_THRESHOLD: "high",
  });
  expect(defined(calls[0].made.options as object)).toEqual({
    escalateToLsp: true,
    fallbackAst: true,
  });
});

it.each(["status", "snapshot", "review", "impact x", "query x", "doctor"])(
  "[error-handling] %s ends with exit code 1 when its workflow fails",
  async (argv) => {
    await run(argv.split(" "), () => expect(process.exitCode).toBe(1));
    expect(calls).toHaveLength(1);
  },
);

describe("the questions of --interactive", () => {
  beforeAll(() => {
    // Without a terminal the property does not exist, and only an own one can be replaced.
    Object.defineProperty(process.stdin, "isTTY", {
      configurable: true,
      get: () => false,
    });
  });

  it("query asks for the text", async () => {
    answer({ askInput: "login" });
    await run(["query", "-i"], called("QueryWorkflow"));
    expect(calls[0].args[0]).toBe("login");
  });

  it("publish asks for the project", async () => {
    answer({ askInput: "42" });
    await run(["publish", "--commitSha=abc", "-i"], called("SyncWorkflow"), {
      DOCUVIA_API_URL: "http://api",
      MCP_PAT: "secret",
    });
    expect(calls[0].args).toEqual([{ projectId: "42", commitSha: "abc" }]);
  });

  it("the menu runs the chosen command", async () => {
    answer({ askSelect: "status" });
    await run(["-i"], called("StatusWorkflow"));
    const choices = vi.mocked(ui.askSelect).mock.calls[0][1];
    expect(choices.map(({ value }) => value)).toContain("uninstall");
  });

  it.each([true, false])("clean deletes only after a yes (%s)", async (yes) => {
    answer({ askConfirm: yes });
    await run(["clean", "-i"], () => {
      if (yes) called("CleanWorkflow")();
      else expect(said()).toContain("exit 0");
    });
    expect(calls).toHaveLength(yes ? 1 : 0);
  });
});

it.each([
  ["status", "StatusWorkflow", true],
  ["snapshot", "SnapshotWorkflow", true],
  ["analyze", "AnalyzeWorkflow", true],
  ["analyze --force", "AnalyzeWorkflow", false],
])(
  "%s keeps the space for short-lived data small, unless it reads the whole project",
  async (argv, workflow, small) => {
    const flags = vi.spyOn(v8, "setFlagsFromString").mockReturnValue(undefined);
    await run(argv.split(" "), called(workflow));
    expect(
      flags.mock.calls.flat().includes("--semi-space-growth-factor=1"),
    ).toBe(small);
  },
);

describe("init and uninstall", () => {
  const FILES = {
    codex: "AGENTS.md",
    copilot: ".github/copilot-instructions.md",
    hermes: ".hermes.md",
    continue: ".continue/rules/docuvia.md",
    cursor: ".cursor/hooks/docuvia-hook.cjs",
    claude: ".claude/hooks/docuvia-hook.js",
  };
  const installed = () =>
    Object.entries(FILES)
      .filter(([, file]) => {
        // What is left of a shared file after its block was removed does not count.
        const full = path.join(root, file);
        return (
          fs.existsSync(full) &&
          fs.readFileSync(full, "utf8").includes("docuvia")
        );
      })
      .map(([slug]) => slug)
      .sort();
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(dir, "project-"));
    // Otherwise `init` starts a real `npx` to look for it, which can take over 10 s on Windows.
    const bin = path.join(root, "node_modules/.bin");
    fs.mkdirSync(bin, { recursive: true });
    for (const name of ["docuvia", "docuvia.cmd"]) {
      fs.writeFileSync(path.join(bin, name), "");
    }
    vi.mocked(process.cwd).mockReturnValue(root);
    vi.spyOn(InitWorkflow.prototype, "execute").mockImplementation(async () => {
      calls.push({ name: "InitWorkflow", made: {}, args: [] });
      return { message: "ok" } as never;
    });
  });

  const init = (...argv: string[]) =>
    run(["init", ...argv], () => expect(said()).toContain("Next:"));

  it.each([
    ["--platform=", []],
    ["--platform=codex", ["codex"]],
    ["--platform=Hermes,cursor", ["cursor", "hermes"]],
    ["--skills", Object.keys(FILES).sort()],
  ])("init %s installs %s", async (flag, platforms) => {
    await init(flag);
    expect(installed()).toEqual(platforms);
    expect(
      fs.existsSync(path.join(root, ".claude/skills/docuvia-exploring")),
    ).toBe(flag === "--skills");
  });

  it("init -i installs what was chosen", async () => {
    answer({ askConfirm: true, askCheckbox: ["Codex"] });
    await init("-i");
    expect(installed()).toEqual(["codex"]);
  });

  const uninstalled = () => expect(said()).toMatch(/Partially|ninstall/);

  it("uninstall --platform= removes only that one", async () => {
    await init();
    await run(["uninstall", "--platform=codex"], () =>
      expect(said()).toContain("without --platform"),
    );
    expect(installed()).toEqual(
      Object.keys(FILES)
        .filter((slug) => slug !== "codex")
        .sort(),
    );
    expect(calls.map(({ name }) => name)).toEqual(["InitWorkflow"]);
  });

  it.each([
    [["uninstall"], undefined, "nothing"],
    [["uninstall", "--keep-db"], undefined, "graph"],
    [["uninstall", "--keep-decisions"], undefined, "decisions"],
    [["uninstall", "-i"], "Nothing", "nothing"],
    [
      ["uninstall", "-i"],
      "The recorded decisions (init rebuilds the rest)",
      "decisions",
    ],
    [["uninstall", "-i"], "The whole graph with the decisions", "graph"],
  ])("%s with the answer %s keeps %s", async (argv, askSelect, kept) => {
    if (askSelect) {
      answer({
        askSelect,
        askCheckbox: [
          "Claude",
          "Codex",
          "Continue",
          "Cursor",
          "GitHub Copilot",
          "Hermes Agent",
        ],
      });
    }
    vi.mocked(SnapshotWorkflow.prototype.execute).mockImplementation(
      async (options) => {
        calls.push({ name: "SnapshotWorkflow", made: {}, args: [options] });
        return {} as never;
      },
    );
    await run(argv, called("UninstallHooksWorkflow"));
    await vi.waitFor(uninstalled);
    if (kept !== "graph") await vi.waitFor(called("CleanWorkflow"));

    expect(calls.map(({ name, args }) => [name, ...args])).toEqual([
      ...(kept === "decisions" ? [["SnapshotWorkflow", { force: true }]] : []),
      ["UninstallHooksWorkflow", kept !== "nothing"],
      ...(kept === "graph" ? [] : [["CleanWorkflow"]]),
    ]);
  });

  it("uninstall --skills removes the skills", async () => {
    await init("--skills");
    const skills = path.join(root, ".claude/skills");
    expect(fs.readdirSync(skills)).toHaveLength(4);
    await run(["uninstall", "--skills"], () =>
      expect(said()).toContain("Removed 4 skill(s)"),
    );
    expect(fs.readdirSync(skills)).toEqual([]);
  });
});
