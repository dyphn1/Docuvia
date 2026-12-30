import { CLI_FLAGS } from "./cli-flags.js";

/**
 * `init`/`mcp`/`clean`/`status`/`publish`/`analyze`/`review`/`impact`/`query`/`export-topology`/
 * `snapshot` are wired so far — the dispatch shape (`CLI_COMMANDS`/`CLI_COMMAND_DESCRIPTIONS`/
 * `getUsageText`/`COMMAND_HANDLERS` in `cli.ts`) is intentionally kept general so future
 * commands can be added as one more entry in a later pass, without restructuring dispatch.
 */
export const CLI_COMMANDS = {
  REVIEW: "review",
  IMPACT: "impact",
  INIT: "init",
  MCP: "mcp",
  CLEAN: "clean",
  STATUS: "status",
  PUBLISH: "publish",
  ANALYZE: "analyze",
  QUERY: "query",
  EXPORT_TOPOLOGY: "export-topology",
  SNAPSHOT: "snapshot",
  HYDRATE: "hydrate",
  SYNC_KNOWLEDGE: "sync-knowledge",
  UNINSTALL: "uninstall",
  DOCTOR: "doctor",
  HOOKS: "hooks",
  CALL_RESOLUTION: "call-resolution",
} as const;

export type CliCommand = (typeof CLI_COMMANDS)[keyof typeof CLI_COMMANDS];

/** One option of a command: how it is written, what it takes, and what it does. */
interface FlagHelp {
  flag: string;
  short?: string;
  /** What to write after the `=`; only for flags of `CLI_FLAGS` that end with one. */
  value?: string;
  text: string;
}

interface CommandHelp {
  /** One line for the overview. */
  summary: string;
  /** What follows the command name; one line for each way to call it. */
  usage: string[];
  flags?: FlagHelp[];
  notes?: string[];
  examples: string[];
}

const ASK: FlagHelp = {
  flag: CLI_FLAGS.INTERACTIVE,
  short: CLI_FLAGS.INTERACTIVE_SHORT,
  text: "Ask instead of using the defaults (needs a terminal)",
};
const PLATFORM_NAMES = "claude, codex, continue, copilot, cursor, hermes";
const EXPLAIN: FlagHelp = {
  flag: CLI_FLAGS.EXPLAIN_RESOLUTION,
  text: "Also show how each call was matched to its target",
};
const COMMITTED_ONLY: FlagHelp = {
  flag: CLI_FLAGS.IGNORE_UNCOMMITTED,
  text: "Leave uncommitted changes out",
};

/** Everything `--help` says and every flag a command takes, so that the two cannot differ. */
const COMMAND_HELP: Record<CliCommand, CommandHelp> = {
  [CLI_COMMANDS.INIT]: {
    summary:
      "Set up Docuvia in this repository (graph, Git hooks, agent integrations)",
    usage: ["[flags]"],
    flags: [
      {
        flag: CLI_FLAGS.PLATFORM,
        value: "<names>",
        text: `Only these agents, separated by commas: ${PLATFORM_NAMES}. Default: all. Empty: none`,
      },
      {
        flag: CLI_FLAGS.SKILLS,
        text: "Also install the Docuvia skills for Claude Code",
      },
      ASK,
    ],
    examples: ["init --platform=claude", "init --platform="],
  },
  [CLI_COMMANDS.REVIEW]: {
    summary:
      "Show what a change needs you to decide, what it can affect, and what was not verified",
    usage: ["[base] [flags]"],
    notes: [
      "[base] is a branch, tag or commit to compare with, usually the main branch. Without it, only uncommitted changes are reviewed.",
    ],
    flags: [
      {
        flag: CLI_FLAGS.FORMAT,
        value: "<format>",
        text: "human (default), markdown (a pull request comment), html (a page) or json",
      },
      {
        flag: CLI_FLAGS.HEAD,
        value: "<ref>",
        text: "Review commits only, up to this ref. It has to be checked out; needs [base]",
      },
      {
        flag: CLI_FLAGS.INTENT,
        value: "<file>",
        text: "Compare the change with the text of the issue or plan in this file",
      },
    ],
    examples: ["review main", "review main --format=html > review.html"],
  },
  [CLI_COMMANDS.IMPACT]: {
    summary: "Show what depends on a symbol or file before you change it",
    usage: ["<file or name> [flags]"],
    flags: [
      {
        flag: CLI_FLAGS.FORMAT,
        value: "<format>",
        text: "human (default) or json",
      },
      EXPLAIN,
      COMMITTED_ONLY,
    ],
    examples: ["impact src/auth.ts", "impact verifyToken"],
  },
  [CLI_COMMANDS.QUERY]: {
    summary: "Search the local graph for code and recorded decisions",
    usage: ["<text, file or name> [flags]"],
    flags: [
      {
        flag: CLI_FLAGS.FORMAT,
        value: "<format>",
        text: "human (default), prompt (for an agent) or json",
      },
      {
        flag: CLI_FLAGS.QUERY_PATH,
        value: "<file or folder>",
        text: "Look up an exact name within this project-relative path",
      },
      {
        flag: CLI_FLAGS.LIMIT,
        value: "<number>",
        text: "Show at most this many results, callers and callees; 1 or more",
      },
      EXPLAIN,
      ASK,
    ],
    examples: ['query "why is the cache per user"', "query verifyToken"],
  },
  [CLI_COMMANDS.STATUS]: {
    summary: "Show the size of the graph and whether it is up to date",
    usage: ["[flags]"],
    flags: [COMMITTED_ONLY],
    examples: ["status"],
  },
  [CLI_COMMANDS.DOCTOR]: {
    summary: "Check the setup and say how to repair it",
    usage: ["[flags]"],
    flags: [
      {
        flag: CLI_FLAGS.FIX,
        text: "Repair Git hooks that are outdated, doubled or not executable; nothing else is changed",
      },
      {
        flag: CLI_FLAGS.CONFLICTS,
        value: "<file>",
        text: "Print a page to settle contradictions between documents, listed in this JSON file",
      },
      { flag: CLI_FLAGS.SKIP_DB, text: "Skip the checks of the graph" },
      {
        flag: CLI_FLAGS.SKIP_GIT,
        text: "Skip the checks of Git and documents",
      },
      { flag: CLI_FLAGS.SKIP_HOOKS, text: "Skip the checks of agent hooks" },
      { flag: CLI_FLAGS.SKIP_LOGS, text: "Skip the check of the logs" },
      {
        flag: CLI_FLAGS.SKIP_LSP,
        text: "Skip the search for language servers",
      },
      { flag: CLI_FLAGS.SKIP_LLM, text: "Skip the connection to the LLM" },
    ],
    examples: ["doctor", "doctor --conflicts=found.json > conflicts.html"],
  },
  [CLI_COMMANDS.HOOKS]: {
    summary: "List the automation of Docuvia and turn it on or off",
    usage: ["list", "enable <name>", "disable <name>"],
    notes: [
      "context-injection: adds decisions and callers when Claude Code searches",
      "commit-l3-write: writes the decisions that wait for a commit",
      "tier-b-c-prepush: on every git push, analyzes more and sends the graph to the remote (off by default)",
    ],
    examples: ["hooks list", "hooks enable tier-b-c-prepush"],
  },
  [CLI_COMMANDS.UNINSTALL]: {
    summary: "Remove Docuvia from this repository",
    usage: ["[flags]"],
    flags: [
      {
        flag: CLI_FLAGS.PLATFORM,
        value: "<names>",
        text: `Remove only these agents and keep the rest: ${PLATFORM_NAMES}`,
      },
      {
        flag: CLI_FLAGS.KEEP_DECISIONS,
        text: "Keep the recorded decisions; a later init brings them back",
      },
      { flag: CLI_FLAGS.KEEP_DB, text: "Keep the whole graph" },
      { flag: CLI_FLAGS.SKILLS, text: "Also remove the Docuvia skills" },
      ASK,
    ],
    examples: ["uninstall --keep-decisions", "uninstall --platform=cursor"],
  },
  [CLI_COMMANDS.CLEAN]: {
    summary: "Delete the local graph and keep everything else",
    usage: ["[flags]"],
    flags: [ASK],
    examples: ["clean"],
  },
  [CLI_COMMANDS.ANALYZE]: {
    summary: "Bring the graph up to date, or record decisions",
    usage: ["[flags]", "<file> --agent-authored [flags]", "<file>"],
    notes: [
      "The Git hook runs it after each commit. With only a <file>, an LLM looks for decisions in it, which needs an API key.",
    ],
    flags: [
      {
        flag: CLI_FLAGS.FORCE,
        short: CLI_FLAGS.FORCE_SHORT,
        text: "Read every file again",
      },
      {
        flag: CLI_FLAGS.AGENT_AUTHORED,
        text: "Record the decisions given as JSON on standard input",
      },
      {
        flag: CLI_FLAGS.DECISIONS_FILE,
        value: "<file>",
        text: "Read that JSON from a file",
      },
      {
        flag: CLI_FLAGS.STAGE,
        text: "Record them when a later commit changes <file>",
      },
      {
        flag: CLI_FLAGS.FLUSH_STAGED_L3,
        text: "Record the waiting decisions of the last commit (used by the Git hook)",
      },
      {
        flag: CLI_FLAGS.FORMAT,
        value: "human|json",
        text: "Choose the output for --escalate-to-lsp",
      },
      {
        flag: CLI_FLAGS.ESCALATE_TO_LSP,
        text: "Confirm calls with language servers",
      },
      {
        flag: CLI_FLAGS.FALLBACK_AST,
        text: "Go on without a language server that is missing",
      },
      {
        flag: CLI_FLAGS.FULL,
        text: "Confirm all files, not only changed ones",
      },
      {
        flag: CLI_FLAGS.LSP_TIMEOUT,
        value: "<ms>",
        text: "How long to wait for a language server; 0 waits without limit",
      },
      {
        flag: CLI_FLAGS.LSP_PROCESSES,
        value: "<number>",
        text: "How many language servers to run at once; each takes memory",
      },
      {
        flag: CLI_FLAGS.TIER_C_ALL,
        text: "Let the LLM work through its whole queue",
      },
      ASK,
    ],
    examples: [
      "analyze",
      "analyze src/auth.ts --agent-authored --decisions-file=decisions.json",
    ],
  },
  [CLI_COMMANDS.EXPORT_TOPOLOGY]: {
    summary: "Write the graph to topology.json and topology.html",
    usage: ["[flags]"],
    flags: [
      {
        flag: CLI_FLAGS.OUT,
        value: "<folder>",
        text: "Where to write them, inside this repository (default .docuvia)",
      },
      { flag: CLI_FLAGS.JSON_ONLY, text: "Write topology.json only" },
      {
        flag: CLI_FLAGS.COLLAPSE,
        value: "<mode>",
        text: "auto (default; by file when the graph is large), file or symbol",
      },
    ],
    examples: ["export-topology --out=map"],
  },
  [CLI_COMMANDS.SNAPSHOT]: {
    summary: "Save the graph to the local Git branch docuvia-knowledge",
    usage: [""],
    examples: ["snapshot"],
  },
  [CLI_COMMANDS.HYDRATE]: {
    summary: "Load the graph from the Git branch docuvia-knowledge",
    usage: ["[flags]"],
    flags: [
      {
        flag: CLI_FLAGS.FORCE,
        short: CLI_FLAGS.FORCE_SHORT,
        text: "Also when the local graph is newer",
      },
    ],
    examples: ["hydrate"],
  },
  [CLI_COMMANDS.SYNC_KNOWLEDGE]: {
    summary: "Exchange the branch docuvia-knowledge with the remote",
    usage: [""],
    notes: [
      "This sends file paths, code structure and recorded decisions to the remote.",
    ],
    examples: ["sync-knowledge"],
  },
  [CLI_COMMANDS.MCP]: {
    summary: "Start the MCP server for AI agents",
    usage: [""],
    notes: [
      "Agents start it themselves. DOCUVIA_WORKSPACE_ROOT names the project when it is not the current folder.",
    ],
    examples: ["mcp"],
  },
  [CLI_COMMANDS.PUBLISH]: {
    summary: "Send recorded decisions to a Docuvia server",
    usage: ["<project id> [flags]"],
    notes: ["Needs DOCUVIA_API_URL and MCP_PAT."],
    flags: [
      {
        flag: CLI_FLAGS.COMMIT_SHA,
        value: "<sha>",
        text: "The commit they belong to",
      },
      ASK,
    ],
    examples: ["publish 42"],
  },
  [CLI_COMMANDS.CALL_RESOLUTION]: {
    summary: "Inspect and clear blocked rules for matching calls",
    usage: [
      "quarantine list",
      "quarantine clear <rule> --operator=<name> --reason=<text>",
      "quarantine clear <rule> --artifact=<file> --trusted-inputs=<file>",
    ],
    flags: [
      {
        flag: CLI_FLAGS.OPERATOR,
        value: "<name>",
        text: "Who clears the rule",
      },
      { flag: CLI_FLAGS.REASON, value: "<text>", text: "Why it is safe" },
      {
        flag: CLI_FLAGS.ARTIFACT,
        value: "<file>",
        text: "The certification that shows it is safe",
      },
      {
        flag: CLI_FLAGS.TRUSTED_INPUTS,
        value: "<file>",
        text: "The inputs that certification was made with",
      },
    ],
    examples: ["call-resolution quarantine list"],
  },
};

function forEveryCommand<T>(
  pick: (help: CommandHelp) => T,
): Record<CliCommand, T> {
  return Object.fromEntries(
    Object.entries(COMMAND_HELP).map(([command, help]) => [
      command,
      pick(help),
    ]),
  ) as Record<CliCommand, T>;
}

export const CLI_COMMAND_DESCRIPTIONS = forEveryCommand(
  ({ summary }) => summary,
);

/** The flags each command accepts. */
export const CLI_COMMAND_FLAGS: Record<CliCommand, string[]> = forEveryCommand(
  ({ flags = [] }) =>
    flags.flatMap(({ flag, short }) => (short ? [flag, short] : [flag])),
);

/** The order people meet them in, not the order of the code. */
const COMMAND_GROUPS: [string, CliCommand[]][] = [
  [
    "Every day",
    [
      CLI_COMMANDS.REVIEW,
      CLI_COMMANDS.IMPACT,
      CLI_COMMANDS.QUERY,
      CLI_COMMANDS.STATUS,
    ],
  ],
  [
    "Setup",
    [
      CLI_COMMANDS.INIT,
      CLI_COMMANDS.DOCTOR,
      CLI_COMMANDS.HOOKS,
      CLI_COMMANDS.UNINSTALL,
      CLI_COMMANDS.CLEAN,
    ],
  ],
  [
    "Graph and sharing",
    [
      CLI_COMMANDS.ANALYZE,
      CLI_COMMANDS.EXPORT_TOPOLOGY,
      CLI_COMMANDS.SNAPSHOT,
      CLI_COMMANDS.HYDRATE,
      CLI_COMMANDS.SYNC_KNOWLEDGE,
      CLI_COMMANDS.MCP,
      CLI_COMMANDS.PUBLISH,
      CLI_COMMANDS.CALL_RESOLUTION,
    ],
  ],
];

/** Aligns the second column. */
function columns(rows: [string, string][]): string[] {
  const width = Math.max(...rows.map(([name]) => name.length));
  return rows.map(([name, text]) => `  ${name.padEnd(width)}  ${text}`);
}

/**
 * `init` and `doctor` recognise Docuvia by the words "docuvia doctor" in this text
 * (`git-hook-resolvability.ts`), so they have to stay.
 */
export function getUsageText(): string {
  return [
    "Docuvia shows what a change needs you to decide, and what it can affect.",
    "",
    "Usage: docuvia <command> [flags]",
    "",
    "Start here:",
    ...columns([
      ["docuvia init", "Set up this repository"],
      ["docuvia review main", "Compare your work with the branch main"],
      ["docuvia doctor", "Check the setup"],
    ]),
    ...COMMAND_GROUPS.flatMap(([title, commands]) => [
      "",
      `${title}:`,
      ...columns(commands.map((c) => [c, COMMAND_HELP[c].summary])),
    ]),
    "",
    "Options:",
    ...columns([
      ["<command> --help, -h", "Show how to use a command"],
      ["--version, -v", "Show the installed version"],
      ["--interactive, -i", "Choose a command from a menu (needs a terminal)"],
    ]),
  ].join("\n");
}

/** `docuvia <command> --help`. */
export function getCommandUsageText(command: CliCommand): string {
  const { summary, usage, flags, notes, examples } = COMMAND_HELP[command];
  const call = (rest: string) => `  docuvia ${command} ${rest}`.trimEnd();
  return [
    summary,
    "",
    "Usage:",
    ...usage.map(call),
    ...(notes ? ["", ...notes] : []),
    ...(flags
      ? [
          "",
          "Flags:",
          ...columns(
            flags.map(({ flag, short, value = "", text }) => [
              (short ? `${short}, ` : "") + flag + value,
              text,
            ]),
          ),
        ]
      : []),
    "",
    "Examples:",
    ...examples.map((example) => `  docuvia ${example}`),
  ].join("\n");
}
