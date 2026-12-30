// Memory of every command, all of its processes together, for two or more versions in turns.
//
//   node scripts/version-baseline/memory.mjs <projects> [rounds] [version...]
//   node scripts/version-baseline/memory.mjs rust-analyzer,hugo
//   node scripts/version-baseline/memory.mjs D:\work\project 1 1.39.2 .
//
// A project is a name below or a folder with a repository; it works on copies in the temporary
// folder and changes nothing in the original. A version is one on npm, a .tgz, or the folder of a
// built Docuvia repository; without one it is this repository. ONLY=init measures init alone.
// On Windows it counts committed private memory, which is what runs out there.
// Only versions that were measured together are compared.
import { compareMemory, measureTree } from "./memory-samples.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [names, rounds = 2, ...given] = process.argv.slice(2);
if (!names) throw new Error("name a project, for example hugo");
const versions = given.length ? given : [path.resolve(here, "../..")];
const isPath = (version) => fs.existsSync(version);
const nameOf = (version) =>
  isPath(version) ? path.basename(path.resolve(version)) : version;
if (new Set(versions.map(nameOf)).size !== versions.length) {
  throw new Error("Give each version a distinct name");
}
const PROJECTS = {
  requests: ["psf/requests", "v2.32.3", "src/requests/sessions.py", "#", "get"],
  ripgrep: [
    "BurntSushi/ripgrep",
    "14.1.1",
    "crates/regex/src/lib.rs",
    "//",
    "RegexMatcher",
  ],
  hugo: [
    "gohugoio/hugo",
    "v0.140.0",
    "common/paths/path.go",
    "//",
    "AbsPathify",
  ],
  "rust-analyzer": [
    "rust-lang/rust-analyzer",
    "2025-01-08",
    "crates/syntax/src/lib.rs",
    "//",
    "SyntaxNode",
  ],
};
const windows = process.platform === "win32";
const work = fs.mkdtempSync(path.join(os.tmpdir(), "docuvia-memory-"));
function install(version, i) {
  const prefix = path.join(work, `v${i}`);
  fs.mkdirSync(prefix);
  const env = { ...process.env, npm_config_prefix: prefix };
  execFileSync(
    "npm",
    [
      "install",
      "-g",
      "--no-audit",
      "--no-fund",
      isPath(version)
        ? path.resolve(version, version.endsWith(".tgz") ? "" : "artifacts/cli")
        : `docuvia@${version}`,
    ],
    { env, shell: windows, stdio: "inherit" },
  );
  const bin = windows ? prefix : path.join(prefix, "bin");
  const root = windows ? prefix : path.join(prefix, "lib");
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH");
  env[key] = bin + path.delimiter + env[key];
  delete env.CI;
  const cli = path.join(root, "node_modules/docuvia/dist/cli.js");
  return { name: nameOf(version), env, cli };
}

const results = {};
async function measure(
  project,
  action,
  version,
  cwd,
  program,
  args,
  background = false,
) {
  const { status, stderr, row } = await measureTree(
    program,
    args,
    { cwd, env: version.env },
    background,
    path.basename(work),
  );
  console.log(
    `${project} ${action} ${version.name}: ${row.all} MB, ${row.seconds.toFixed(1)} s`,
  );
  if (status !== 0)
    throw new Error(
      `FAILED ${status} ${project} ${action} ${version.name}: ${stderr.slice(-400)}`,
    );
  ((results[`${project} | ${action}`] ??= {})[version.name] ??= []).push(row);
}

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  });
const installed = versions.map(install);
for (const name of names.split(",")) {
  const own = !PROJECTS[name];
  const label = own ? "project" : name;
  let [repository, tag, file, comment, symbol] = PROJECTS[name] ?? [];
  let source = path.resolve(name);
  if (own) {
    file = git(source, "ls-files", "*.go", "*.rs", "*.ts").split("\n")[0];
    if (!file) throw new Error(`no Go, Rust or TypeScript file in ${name}`);
    comment = "//";
    symbol = file;
  } else {
    source = path.join(work, name);
    const url = `https://github.com/${repository}`;
    git(work, "clone", "-q", "--depth=1", `--branch=${tag}`, url, source);
  }
  for (let round = 0; round < Number(rounds); round++) {
    // The first one after a pause can be slower or faster, so they change places.
    for (const version of round % 2 ? installed.toReversed() : installed) {
      const dir = path.join(work, "run");
      fs.rmSync(dir, {
        recursive: true,
        force: true,
        maxRetries: 20,
        retryDelay: 500,
      });
      git(
        work,
        ...["-c", "protocol.file.allow=always"],
        ...["clone", "-q", "--recurse-submodules", source, dir],
      );
      git(dir, "config", "user.name", "t");
      git(dir, "config", "user.email", "t@t");
      const cli = (action, ...args) =>
        measure(label, action, version, dir, process.execPath, [
          version.cli,
          ...args,
        ]);
      await cli("init", "init", "--platform=");
      if (process.env.ONLY === "init") continue;
      await cli("impact", "impact", symbol);
      await cli("query", "query", symbol);
      // The older version that this is compared with would otherwise call an LLM.
      await cli("doctor", "doctor", "--skip-llm");
      fs.appendFileSync(path.join(dir, file), `\n${comment} changed\n`);
      await measure(
        label,
        "commit with hook",
        version,
        dir,
        "git",
        ["commit", "-qam", "change"],
        true,
      );
      const behind = spawnSync(process.execPath, [version.cli, "status"], {
        cwd: dir,
        env: version.env,
        encoding: "utf8",
      });
      if (round === 0)
        console.log(
          `${label} ${version.name} after the hook:\n${fs.readFileSync(path.join(dir, ".docuvia/logs/post-commit-hook.log"), "utf8").slice(-300)}\n${behind.stdout.slice(0, 900)}`,
        );
      git(dir, "branch", "-q", "-D", "docuvia-knowledge");
      await cli("snapshot", "snapshot");
      await cli("hydrate", "hydrate", "--force");
      await cli("analyze --force", "analyze", "--force");
    }
  }
}

const median = (values) =>
  values.toSorted((a, b) => a - b)[(values.length - 1) >> 1];
const cell = (rows = []) =>
  rows.length
    ? `${median(rows.map((r) => r.all))} / ${median(rows.map((r) => r.one))} / ${median(rows.map((r) => r.seconds)).toFixed(1)}`
    : "";
const columns = versions.map(nameOf);
const table = [
  `${process.platform}, Node ${process.version}, ${Math.round(os.totalmem() / 2 ** 30)} GB. MB of all processes / MB of the largest / seconds`,
  "",
  `| | ${columns.join(" | ")} |`,
  `|---|${columns.map(() => "---|").join("")}`,
  ...Object.entries(results).map(
    ([action, by]) =>
      `| ${action.replace(" | ", ": ")} | ${columns.map((c) => cell(by[c])).join(" | ")} |`,
  ),
].join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY)
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);

if (windows || columns.length < 2)
  process.exitCode = compareMemory(results, columns, median);
