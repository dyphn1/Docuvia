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
