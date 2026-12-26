# Docuvia — Claude Code Instructions

> **Project context, architecture, commands, and conventions**: See [AGENTS.md](AGENTS.md).
> All agent definitions (canonical source of truth): See [.github/agents/](.github/agents/).
> Platform adapters for Claude: See [.claude/agents/](.claude/agents/).

---

## 🤖 State Machine Orchestrator Instructions (Auto-Drive Loop)

Act as the Master Orchestrator for this workspace. When initiating a complex multi-step task, confirm the plan with the user once, then manage the State Machine Workflow without stopping between steps.

### Rules of Orchestration:

1. **DISPATCH BY JUDGMENT**: Decide per task whether to do it yourself or dispatch it to an agent in `.claude/agents/`. Small work does not need a subagent.
2. **NO INTERRUPTIONS**: When a subagent completes and outputs a `### 🤝 Handover Block`, `### 📋 Dispatch Plan`, or `### 🔁 Re-dispatch Request Block`, IMMEDIATELY parse the block and invoke the recommended next agent.
3. **CONFIRM ONCE**: Ask the user to confirm after planning, before implementation starts. After that, do not ask between steps; stop only when blocked or when verification keeps failing.
4. **STATE TRANSITIONS**:
   - Analysis required → invoke `requirement-analyzer`
   - Dispatch Plan present → confirm it with the user once, then invoke the recommended Execution Agent
   - Execution Agent finished → ALWAYS invoke `task-verifier`
   - `task-verifier` Fail → re-invoke the Execution Agent with error context
   - `task-verifier` Pass → stop loop and summarize for the user
5. **SILENT HANDOVER**: Keep inter-agent messages very brief and transition immediately.

---

## Claude-Specific: Available Agents

Each agent below is a thin adapter that loads the canonical spec from `.github/agents/`.

| Agent                  | Adapter file                                                                           | Canonical Source                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| requirement-analyzer   | [`.claude/agents/requirement-analyzer.md`](.claude/agents/requirement-analyzer.md)     | [`.github/agents/requirement-analyzer.agent.md`](.github/agents/requirement-analyzer.agent.md)     |
| backend-developer      | [`.claude/agents/backend-developer.md`](.claude/agents/backend-developer.md)           | [`.github/agents/backend-developer.agent.md`](.github/agents/backend-developer.agent.md)           |
| database-schema-expert | [`.claude/agents/database-schema-expert.md`](.claude/agents/database-schema-expert.md) | [`.github/agents/database-schema-expert.agent.md`](.github/agents/database-schema-expert.agent.md) |
| task-verifier          | [`.claude/agents/task-verifier.md`](.claude/agents/task-verifier.md)                   | [`.github/agents/task-verifier.agent.md`](.github/agents/task-verifier.agent.md)                   |
| document-writer-md     | [`.claude/agents/document-writer-md.md`](.claude/agents/document-writer-md.md)         | [`.github/agents/document-writer-md.agent.md`](.github/agents/document-writer-md.agent.md)         |
| memory-keeper          | [`.claude/agents/memory-keeper.md`](.claude/agents/memory-keeper.md)                   | [`.github/agents/memory-keeper.agent.md`](.github/agents/memory-keeper.agent.md)                   |
| shell-script-expert    | [`.claude/agents/shell-script-expert.md`](.claude/agents/shell-script-expert.md)       | [`.github/agents/shell-script-expert.agent.md`](.github/agents/shell-script-expert.agent.md)       |
| tool-maker             | [`.claude/agents/tool-maker.md`](.claude/agents/tool-maker.md)                         | [`.github/agents/tool-maker.agent.md`](.github/agents/tool-maker.agent.md)                         |

> `frontend-developer` and `api-architect` were removed from this table (2026-07-30): neither has an adapter file in `.claude/agents/` or a canonical spec in `.github/agents/`, and this project has no web frontend or separate API server for them to own (see AGENTS.md / `.github/memory/architecture.md`). Those two roles were leftover boilerplate from a generic template, never real for Docuvia2.

---

## Claude-Specific Notes

- Tool names use Claude Code syntax: `Read`, `Edit`, `Glob`, `Grep`, `Bash`
- Note: `AskUserQuestion` is **not available** to subagents (Claude Code platform restriction)
- Subagents cannot spawn further subagents — output a Handover Block instead
- Save AI implementation plans at `docs/ai_plans/implement_<feature-name>.md`

---

## 🧭 Working with Docuvia (Claude Code)

Full workflow and rationale: [AGENTS.md § Working with Docuvia](AGENTS.md#-working-with-docuvia). The short version, in Claude Code's own tool names:

- **To find code**: use `Grep`, `Glob` and `Read`. Run `npx --no-install docuvia query "<concept_or_file>" --format=prompt` via `Bash` when you need recorded decisions or structure that text search does not show.
- **Before editing a symbol or file** (main agent or any subagent): run `npx --no-install docuvia impact <symbolOrFile>` via `Bash` to see who depends on it.
- **After making a code change that reflects a real architectural decision, rule, or notable rationale**: write it via `npx --no-install docuvia analyze <file> --agent-authored` (through `Bash`) — pipe a JSON payload on stdin (default) or pass `--decisions-file=<path>`, shape `{"decisions":[{"title":string,"content":string,"nodeType":"change"|"rule"|"decision"|"context","confidence":number}]}`. Put `--agent-authored` **after** the positional `<file>`, not before — a flag preceding the path silently swallows it as the flag's own value. It lands in the graph immediately, in one pass: no LLM call, no scheduling, nothing further to run. Do **not** add `--stage` as a matter of course — that defers the write until a later commit touching that same file, so a decision about a file you don't revisit waits indefinitely and silently.
- **This applies to dispatched subagents too**: they call `docuvia` through `Bash`. Brief them to run `impact` before they edit.
- Treat graph results as unknown, not zero, in the cases listed in AGENTS.md, and confirm with `Grep`.
- If `npx --no-install docuvia <command>` 404s instead of running, that means the local `node_modules/.bin/docuvia` shim is stale, not that the CLI is broken — run `pnpm install --force` once, then retry (see [AGENTS.md § Installation](AGENTS.md#installation)).

<!-- docuvia:start -->

# Docuvia — What a Change Needs Decided

This project uses Docuvia to show people what a change needs them to decide, what it can affect, and what could not be verified.
Find code with Grep/Glob/Read as usual. Before editing a symbol or file, check its blast radius, and query the graph when you need recorded decisions or structure that text search does not show:

Run: `npx --no-install docuvia impact <symbolOrFile>`
Run: `npx --no-install docuvia query "<concept_or_file>" --format=prompt`

Before you hand a finished change to a person, run the review and pass on what it says they need to decide and what it could not verify:

Run: `npx --no-install docuvia review <baseRef>`

Treat an empty graph result, `tier_b_status="unprocessed"`, or a non-`exact` `match_type` (keyword/neighbor) as unknown, not zero: confirm it with Grep.

After making a code change that reflects a real architectural decision, rule, or notable rationale, write it straight into the graph:

Run: `npx --no-install docuvia analyze <file> --agent-authored`

Pipe a JSON payload on stdin (default) — `{"decisions":[{"title":string,"content":string,"nodeType":"change"|"rule"|"decision"|"context","confidence":number}]}` — or pass `--decisions-file=<path>` instead. Put `--agent-authored` after the positional `<file>`, not before — a flag preceding the path silently swallows it as the flag's own value. The write lands immediately, in one pass, with no LLM call and no scheduling.

`--stage` is a conditional variant, not the default: it defers the write until a later commit whose diff contains that exact file, so a decision about a file you do not touch again waits indefinitely and silently. Only use it when the write genuinely cannot happen now.
<!-- docuvia:end -->
