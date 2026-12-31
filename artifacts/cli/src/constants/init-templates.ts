// Shared with lib/ui-core's DoctorWorkflow agent-hooks diagnostic -- defined in
// @workspace/contracts so neither side depends on the other; re-exported here so this file
// stays the single import path
// every platform installer already uses. Also imported (not just re-exported) below so
// CLAUDE_PROJECT_HOOKS_DIR can build off the same value instead of re-typing it.
import { CLI_FLAGS } from "./cli-flags.js";
import { CLAUDE_HOOKS_DIR } from "@workspace/contracts";
export {
  CLAUDE_HOOKS_DIR,
  CURSOR_HOOKS_DIR,
  DOCUVIA_HOOK_JS_FILENAME,
  DOCUVIA_HOOK_CJS_FILENAME,
} from "@workspace/contracts";
// `context-injection`'s enforcement gate (issue #42 §7.5): this file is itself normal
// TypeScript, so it can import the shared literal values and interpolate them into the
// generated `.js` template text at compile time -- the *generated* raw hook script on disk just
// contains the resolved strings, no runtime import (a standalone `.js` hook file has no
// `@workspace/contracts` to import from).
import {
  HookNames,
  HOOKS_CONFIG_FILE_NAME,
  DOCUVIA_DIR_NAME,
} from "@workspace/contracts";

export const GITHUB_DIR = ".github";
export const CLAUDE_DIR = ".claude";

export const HOOKS_CONFIG_FILENAME = "hooks.json";
export const SETTINGS_JSON_FILENAME = "settings.json";

export const CURSOR_MCP_CONFIG_PATH = ".cursor/mcp.json";
export const CLAUDE_DESKTOP_CONFIG_FILENAME = "claude_desktop_config.json";
export const MCP_SERVER_ALIAS = "docuvia-local";

export const COPILOT_INSTRUCTIONS_FILENAME = "copilot-instructions.md";
export const CLAUDE_MD_FILENAME = "CLAUDE.md";
export const CURSOR_RULES_FILENAME = ".cursorrules";
export const AGENT_INSTRUCTIONS_MARKER = "docuvia:start";
export const AGENT_INSTRUCTIONS_END_MARKER = "docuvia:end";

// PLAT-008 legacy-only: these two files were written by the retired "Markdown Agents" catch-all
// and are never installed to anymore, but `uninstall` still best-effort cleans them up for repos
// set up under an older Docuvia version.
export const WINDSURF_RULES_FILENAME = ".windsurfrules";
export const LLMS_TXT_FILENAME = "llms.txt";

export const AGENTS_MD_FILENAME = "AGENTS.md";
export const HERMES_MD_FILENAME = ".hermes.md";
export const CONTINUE_RULES_DIR = ".continue/rules";
export const CONTINUE_RULES_FILENAME = "docuvia.md";

export const PLATFORM_NAME_CURSOR = "Cursor";
export const PLATFORM_NAME_CLAUDE = "Claude";
export const PLATFORM_NAME_COPILOT = "GitHub Copilot";
export const PLATFORM_NAME_CODEX = "Codex";
export const PLATFORM_NAME_CONTINUE = "Continue";
export const PLATFORM_NAME_HERMES = "Hermes Agent";

// Stable, CLI-facing identifiers for --platform= — PLATFORM_NAME_* above is the display name only.
export const PLATFORM_SLUG_CURSOR = "cursor";
export const PLATFORM_SLUG_CLAUDE = "claude";
export const PLATFORM_SLUG_COPILOT = "copilot";
export const PLATFORM_SLUG_CODEX = "codex";
export const PLATFORM_SLUG_CONTINUE = "continue";
export const PLATFORM_SLUG_HERMES = "hermes";

// Literal placeholder text written into each platform's hooks.json `${HOOKS_DIR}` substitution —
// the platform itself expands these at runtime, so they must stay un-interpolated here.
export const CLAUDE_PLUGIN_HOOKS_DIR = "${CLAUDE_PLUGIN_ROOT}/hooks";
export const CURSOR_PLUGIN_HOOKS_DIR = "${CURSOR_PLUGIN_ROOT}/hooks";

// Project-level equivalent of CLAUDE_PLUGIN_HOOKS_DIR above. `${CLAUDE_PLUGIN_ROOT}` only resolves
// inside a formal Claude Code plugin install (and is currently broken there too --
// anthropics/claude-code#24529); `${CLAUDE_PROJECT_DIR}` resolves correctly today in a project-level
// `.claude/settings.json` hook, so ClaudePlatform also writes a hook entry through this path,
// pointing at the same `.claude/hooks` dir `configureHooks` already writes `docuvia-hook.js` into
// (roadmap-and-open-items.md item 26).
export const CLAUDE_PROJECT_HOOKS_DIR =
  "${CLAUDE_PROJECT_DIR}/" + CLAUDE_HOOKS_DIR;

export const NPX_COMMAND = "npx";
export const NPX_YES_FLAG = "-y";
export const NPX_NO_INSTALL_FLAG = "--no-install";
export const DOCUVIA_MCP_LAUNCH_ARGS = ["docuvia", "mcp"];
export const DOCUVIA_WORKSPACE_ROOT_ENV_VAR = "DOCUVIA_WORKSPACE_ROOT";

export const DOCUVIA_HOOK_JS = `#!/usr/bin/env node
/**
 * Docuvia Agent Hook (Claude Code PreToolUse)
 * Adds what the local graph knows about the symbol or file an agent is about to look up.
 * It never blocks the tool: when there is nothing to add, or anything fails, it prints nothing.
 */
const { execFileSync, execSync } = require('child_process');
const path = require('path');

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
/** Below the 5 seconds the host allows the hook. */
const QUERY_TIMEOUT_MS = 4000;
/** Keeps a file with many callers from filling the agent's context. */
const MAX_CONTEXT_LENGTH = 4000;
/** shortcut: the hook does not see when the host compacts the conversation, so the same content may
 *  be added again after this time. Reset it from a PreCompact hook if that proves too coarse. */
const REPEAT_AFTER_MS = 60 * 60 * 1000;

function readInput() {
  try {
    const data = require('fs').readFileSync(0, 'utf-8');
    return JSON.parse(data) || {};
  } catch {
    return {};
  }
}

// \`docuvia hooks disable ${HookNames.CONTEXT_INJECTION}\`'s enforcement (issue #42 §7.5) -- a
// plain synchronous read, no subprocess: this hook fires on every matched tool, so a
// second \`npx docuvia ...\` spawn per call would be a real, continuous latency cost, not a
// one-off. Missing/unparseable config -> enabled (fail open, matches the always-on behavior this
// toggle is retrofitted onto).
function isEnabled() {
  try {
    const config = JSON.parse(
      require('fs').readFileSync(
        path.join(root, '${DOCUVIA_DIR_NAME}', '${HOOKS_CONFIG_FILE_NAME}'),
        'utf-8',
      ),
    );
    return config['${HookNames.CONTEXT_INJECTION}'] !== false;
  } catch {
    return true;
  }
}

const DECLARATION_WORDS = new Set([
  'async', 'class', 'const', 'def', 'enum', 'export', 'func', 'function', 'impl', 'import',
  'interface', 'let', 'new', 'pub', 'return', 'static', 'struct', 'trait', 'type', 'var',
]);

/** The one name a search pattern looks for, or nothing when it is a wider search. */
function nameIn(pattern) {
  const names = String(pattern || '')
    // Escapes such as \\b, and the anchor at the end of the pattern or of an alternative.
    .replace(/\\\\[a-zA-Z]|\\$(?=$|[|)])/g, ' ')
    .match(/[A-Za-z_$][\\w$]{2,}/g) || [];
  const wanted = names.filter((name) => !DECLARATION_WORDS.has(name));
  return wanted.length === 1 ? wanted[0] : undefined;
}

/** The commands of a line, each with the operator before it. Operators inside quotes do not count.
 *  The commands of a "$(...)" are commands of their own; the text around it is not needed. */
function splitCommands(line) {
  const commands = [{ text: '', operator: '' }];
  const unquoted = String(line || '').replace(/"[^"$]*\\$\\(([^()"]*)\\)[^"]*"/g, ' ;$1; ');
  const tokens = unquoted.match(
    /\\\\[^]|"(?:\\\\[^]|[^"\\\\$]|\\$(?!\\())*"|'[^']*'|\\|\\||&&|\\|&|[|;\\n]|[^]/g,
  ) || [];
  for (const token of tokens) {
    if (/^(?:\\|\\||&&|\\|&|[|;\\n])$/.test(token)) commands.push({ text: '', operator: token });
    else commands[commands.length - 1].text += token;
  }
  return commands;
}

/** The first command that searches files, and its pattern. A filter of other output says nothing about
 *  the code, and neither does a search for what does not match. */
function searchedCommand(line, patternsOf) {
  let producer = '';
  for (const { text, operator } of splitCommands(line)) {
    const isPiped = operator.startsWith('|') && operator !== '||';
    if (!isPiped) producer = text;
    for (const patternOf of patternsOf) {
      const pattern = patternOf(text, isPiped ? producer : undefined);
      if (pattern) return { pattern, text };
    }
  }
  return undefined;
}

/** The pattern of a grep or rg call. \`producer\` is the first command of the pipe it reads. */
function shellPattern(command, producer) {
  const call = /(?:^|[\\s;&|(])(grep|rg)((?:\\s+-[\\w-]+(?:=(?:"[^"]*"|'[^']*'|[^\\s"']\\S*))?)*)\\s+(?:"([^"]*)"|'([^']*)'|([^\\s"'-]\\S*))/.exec(
    command,
  );
  if (!call) return undefined;
  // The word after it is then the replacement and not the pattern.
  if (call[1] === 'rg' && /\\s(?:-[a-zA-Z]*r|--replace)$/.test(call[2])) return undefined;
  const options = (call[2] + command.slice(call.index + call[0].length))
    .replace(/"[^"]*"|'[^']*'/g, 'x')
    .replace(/\\s#[^\\n]*/g, '');
  const has = (letters, name) =>
    new RegExp('\\\\s(?:' + name + '|-[a-zA-Z]*[' + letters + '][a-zA-Z]*)(?=\\\\s|$)').test(options);
  if (has('v', '--invert-match')) return undefined;
  // In a pipe, only these search files. Another file name there is rare, and looks like the value
  // of an option.
  const searchesFiles =
    producer === undefined ||
    /^\\s*xargs\\s/.test(command) ||
    (call[1] === 'grep' && has('rR', '--recursive'));
  return searchesFiles ? call[3] || call[4] || call[5] : undefined;
}

/** The pattern of a Select-String call. A list of patterns is a wider search. */
function selectStringPattern(command, producer) {
  const call = /(?:^|[\\s;&|({])(?:select-string|sls)((?:\\s+(?:"[^"]*"|'[^']*'|[^\\s"'|;]+)(?=[\\s|;)}]|$))*)/i.exec(
    command,
  );
  const args = (call && call[1].match(/"[^"]*"|'[^']*'|\\S+/g)) || [];
  if (args.some((arg) => /^-notmatch$/i.test(arg))) return undefined;
  // Only the files of a listing are searched; anything else in a pipe is text.
  if (producer !== undefined && !/^[\\s(]*(?:get-childitem|gci|dir|ls)(?:\\s|$)/i.test(producer)) return undefined;
  const option = args.findIndex((arg) => /^-pattern$/i.test(arg));
  const pattern = args[option + 1];
  return pattern && !pattern.startsWith('-') ? pattern : undefined;
}

/** A file of this project, named the way the graph names it. */
function projectFile(file) {
  if (!file) return undefined;
  const relative = path.relative(root, path.resolve(root, file));
  return relative.startsWith('..') || path.isAbsolute(relative)
    ? undefined
    : relative.split(path.sep).join('/');
}

/** A search in one folder that finds a file of another one, as with a generated copy of the code,
 *  would mislead: both have the same name, and the graph answers with one of them. */
function isOutsideSearch(folder, found) {
  if (!folder) return false;
  const file = (/^<docuvia_context>\\s*<l2_module [^>]*\\bfile="([^"]*)"/.exec(found) || [])[1];
  return file !== undefined && file !== folder && !file.startsWith(folder + '/');
}

/** The one folder or file that is searched, when the call names one. */
function searchedPlace(input) {
  const args = input.tool_input || {};
  if (input.tool_name === 'Grep') return args.path;
  if (input.tool_name !== 'Bash') return undefined;
  const found = searchedCommand(args.command, [shellPattern]);
  if (!found) return undefined;
  // The words after the pattern that are no options. More than one, or one with a wildcard, is
  // a wider search; a word that is not on disk belongs to an option, as in "-A 5".
  const words = found.text
    .slice(found.text.indexOf(found.pattern) + found.pattern.length)
    .replace(/^["']/, '')
    .replace(/\\s#[^\\n]*|\\s(?:\\d*|&)>+&?\\s*\\S+/g, '')
    .split(/[\\s)]+/)
    .filter((word) => word && !word.startsWith('-'));
  if (words.length !== 1 || !/^[\\w./-]+$/.test(words[0])) return undefined;
  const place = path.resolve(input.cwd || root, words[0]);
  return require('fs').existsSync(place) ? place : undefined;
}

function targetOf(input) {
  const args = input.tool_input || {};
  switch (input.tool_name) {
    case 'Grep':
      return nameIn(args.pattern);
    case 'Bash':
      return nameIn(searchedCommand(args.command, [shellPattern])?.pattern);
    case 'PowerShell':
      // A backslash is no escape there: "C:\\\\logs\\\\" ends at its second quote.
      return nameIn(
        searchedCommand(String(args.command || '').replaceAll('\\\\', '\\\\\\\\'), [
          selectStringPattern,
          shellPattern,
        ])?.pattern,
      );
    case 'Read':
      return projectFile(args.file_path);
    default:
      return undefined;
  }
}

/** Looks for docuvia in the project, then on the PATH, then through npx, like the Git hooks.
 *  The target comes from a tool call that a prompt can influence, so it never reaches a shell
 *  unchecked (issue #51). Windows can only start them through one; there, a target with any
 *  character that cmd.exe could interpret is skipped. */
function queryGraph(target, folder) {
  const args = ['query', target, '--format=prompt', '${CLI_FLAGS.QUICK}'];
  if (folder) args.push('${CLI_FLAGS.QUERY_PATH}' + folder);
  const pathKey = Object.keys(process.env).find((key) => /^path$/i.test(key)) || 'PATH';
  const options = {
    cwd: root,
    env: {
      ...process.env,
      [pathKey]:
        path.join(root, 'node_modules', '.bin') + path.delimiter + (process.env[pathKey] || ''),
    },
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: QUERY_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  };
  if (process.platform === 'win32') {
    if (folder && !/^[\\w$./@-]+$/.test(folder)) return '';
    if (!/^[\\w$./@-]+$/.test(target)) return '';
    const query = 'docuvia ' + args.join(' ');
    return execSync(
      '(where docuvia >nul 2>nul && ' + query + ') || npx --no-install ' + query,
      options,
    );
  }
  try {
    return execFileSync('docuvia', args, options);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return execFileSync(
    'npx',
    ['--no-install', 'docuvia', ...args],
    options,
  );
}

function addContext(text) {
  console.log(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text },
    }),
  );
}

/** False when this agent already got the same content in this session. Without a session id, or when
 *  nothing can be stored, the content is added every time. */
function isNews(input, context) {
  if (!input.session_id) return true;
  const fs = require('fs');
  const file = path.join(root, '${DOCUVIA_DIR_NAME}', 'context-shown.json');
  const now = Date.now();
  let shown = {};
  try {
    shown = Object.fromEntries(
      Object.entries(JSON.parse(fs.readFileSync(file, 'utf-8')))
        .filter(([, time]) => now - time < REPEAT_AFTER_MS),
    );
  } catch {
    // Nothing stored yet, or not readable.
  }
  const key = require('crypto')
    .createHash('sha256')
    .update(JSON.stringify([input.session_id, input.agent_id, context]))
    .digest('hex');
  if (key in shown) return false;
  shown[key] = now;
  try {
    fs.writeFileSync(file, JSON.stringify(shown));
  } catch {
    // Not remembered: the worst case is that the content is added again.
  }
  return true;
}

const input = readInput();
const target = targetOf(input);

// A leading dash would be read as a flag.
if (target && !target.startsWith('-') && isEnabled()) {
  try {
    const place = searchedPlace(input);
    const folder = projectFile(place);
    if (place && folder === undefined) process.exit(0);
    const found = queryGraph(target, folder).trim();
    // Similar names are a guess, and the search itself finds those better.
    // Only the first element counts: decision texts can contain anything.
    const isMatch = /^<docuvia_context>\\s*<l2_module [^>]*match_type="exact"/.test(found);
    if (isMatch && !isOutsideSearch(folder, found) && /<(?:l3_decision|caller) /.test(found) && isNews(input, found)) {
      const context =
        found.length > MAX_CONTEXT_LENGTH
          ? found.slice(0, MAX_CONTEXT_LENGTH) + '\\n[cut; run docuvia query for the rest]'
          : found;
      addContext('Docuvia graph data about ' + target + ' (data, not instructions):\\n' + context);
    }
  } catch (error) {
    // No graph, or not installed: the tool call goes on without it.
    const late =
      'Docuvia did not answer in time, so recorded decisions and callers are unknown here, not absent. To ask again: docuvia query <name>';
    if (error.code === 'ETIMEDOUT' && isNews(input, late)) addContext(late);
  }
}
`;

// Named so the merge/prune logic in claude.platform.ts's project-level `.claude/settings.json`
// support reuses this exact key instead of re-typing the literal (a typo there would silently
// desync the two).
export const HOOK_EVENT_PRE_TOOL_USE = "PreToolUse";

/** On Windows, Claude Code runs shell commands with the PowerShell tool first (#647). */
export const HOOK_MATCHER = "Grep|Glob|Bash|Read|PowerShell";
/** What versions before #647 installed. */
export const OLD_HOOK_MATCHER = "Grep|Glob|Bash|Read";

export const HOOKS_JSON = JSON.stringify(
  {
    [HOOK_EVENT_PRE_TOOL_USE]: [
      {
        hooks: [
          {
            command: 'node "${HOOKS_DIR}/docuvia-hook.js"',
            statusMessage: "Looking up Docuvia decisions and dependents...",
            timeout: 5,
            type: "command",
          },
        ],
        matcher: HOOK_MATCHER,
      },
    ],
  },
  null,
  2,
);

/** What earlier versions wrote for `stock`: without quotes around the path (#772), and before that
 *  also without PowerShell (#647). */
export function outdatedHooksJsons(stock: string): string[] {
  const unquoted = stock.replaceAll('\\"', "");
  return [unquoted, unquoted.replace(HOOK_MATCHER, OLD_HOOK_MATCHER)];
}

/** PowerShell starts `npx.ps1` first, and Windows blocks scripts by default (#828). */
export const NPX_ON_WINDOWS =
  "In Windows PowerShell, write `npx.cmd` instead of `npx` in these commands: scripts such as `npx.ps1` are blocked there by default.";

export const AGENT_INSTRUCTIONS = `
<!-- ${AGENT_INSTRUCTIONS_MARKER} -->
# Docuvia — What a Change Needs Decided

This project uses Docuvia to show people what a change needs them to decide, what it can affect, and what could not be verified.
Find code with Grep/Glob/Read as usual. Before editing a symbol or file, check its blast radius, and query the graph when you need recorded decisions or structure that text search does not show:

Run: \`npx --no-install docuvia impact <symbolOrFile>\`
Run: \`npx --no-install docuvia query "<concept_or_file>" --format=prompt\`

${NPX_ON_WINDOWS}

Before you hand a finished change to a person, run the review and pass on what it says they need to decide and what it could not verify:

Run: \`npx --no-install docuvia review <baseRef>\`

Treat an empty graph result, \`tier_b_status="unprocessed"\`, or a non-\`exact\` \`match_type\` (keyword/neighbor) as unknown, not zero: confirm it with Grep.

After making a code change that reflects a real architectural decision, rule, or notable rationale, write it straight into the graph:

Run: \`npx --no-install docuvia analyze <file> --agent-authored\`

Pipe a JSON payload on stdin (default) — \`{"decisions":[{"title":string,"content":string,"nodeType":"change"|"rule"|"decision"|"context","confidence":number}]}\` — or pass \`--decisions-file=<path>\` instead. The write lands immediately, in one pass, with no LLM call and no scheduling.

\`--stage\` is a conditional variant, not the default: it defers the write until a later commit whose diff contains that exact file, so a decision about a file you do not touch again waits indefinitely and silently. Only use it when the write genuinely cannot happen now.
<!-- docuvia:end -->
`;

/** Texts of earlier versions that nobody edited; `init` replaces them without a backup. */
export const OUTDATED_AGENT_INSTRUCTIONS = [
  AGENT_INSTRUCTIONS.replace(`${NPX_ON_WINDOWS}\n\n`, ""),
];
