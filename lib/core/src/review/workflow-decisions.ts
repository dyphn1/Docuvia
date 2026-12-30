import {
  DecisionKinds,
  type FileSides,
  type DecisionEvidence,
} from "@workspace/contracts";
import type { NamedDecision } from "./request.js";

const HEADER = /^permissions:\s*(?:#.*)?$/;
const GRANT = /^( +)([a-z-]+):\s+(read|write|none)\s*(?:#.*)?$/;
const UNSUPPORTED = "Could not compare workflow permissions in";
const QUESTION = "Accept the change to workflow permissions in";
const AFFECTED = "Jobs using the workflow's default token permissions.";

/** The permissions as they are written, to tell a change of them from another change. */
function block(text: string | undefined): string {
  const lines = (text ?? "").split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith("permissions:"));
  if (start < 0) return "";
  const written = [
    lines[start],
    ...entriesAfter(lines, start).map((e) => e.line),
  ];
  return written
    .map((line) => line.replace(/\s+#.*$/, "").trimEnd())
    .join("\n");
}

/** The indented lines that follow, without comments. */
function entriesAfter(lines: string[], start: number) {
  const entries = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (!line.startsWith(" ")) break;
    entries.push({ line, number: i + 1 });
  }
  return entries;
}

function permissionLines(lines: string[]) {
  const start = lines.findIndex((line) => line.startsWith("permissions:"));
  if (start < 0) return [];
  if (!HEADER.test(lines[start])) return undefined;
  const entries = entriesAfter(lines, start);
  return entries.length ? entries : undefined;
}

function grants(file: FileSides, side: DecisionEvidence["side"]) {
  const lines = (file[side] ?? "").split(/\r?\n/);
  const result = new Map<string, DecisionEvidence>();
  const entries = permissionLines(lines);
  if (!entries) return undefined;
  let indent = "";
  for (const { line, number } of entries) {
    const match = GRANT.exec(line);
    if (!match || result.has(match[2]) || (indent && indent !== match[1]))
      return undefined;
    indent = match[1];
    result.set(match[2], {
      file: file.file,
      side,
      line: number,
      text: line.trim(),
    });
  }
  return result;
}

export function workflowDecisions(
  files: FileSides[],
  unverified: string[],
): NamedDecision[] {
  return files.flatMap((file) => {
    // A workflow that is gone grants nothing.
    if (file.head === undefined || block(file.base) === block(file.head))
      return [];
    const base = grants(file, "base");
    const head = grants(file, "head");
    if (!base || !head) {
      unverified.push(`${UNSUPPORTED} ${file.file}.`);
      return [];
    }
    const names = [...new Set([...base.keys(), ...head.keys()])].filter(
      (key) =>
        base.get(key)?.text.split(":")[1].split("#")[0].trim() !==
        head.get(key)?.text.split(":")[1].split("#")[0].trim(),
    );
    if (!names.length) return [];
    return [
      {
        kind: DecisionKinds.WORKFLOW_PERMISSIONS,
        names,
        question: `${QUESTION} ${file.file}?`,
        affected: AFFECTED,
        evidence: names.flatMap((key) =>
          [base.get(key), head.get(key)].filter((e) => e !== undefined),
        ),
        outdated: [],
      },
    ];
  });
}
