// Compares two versions of Docuvia on the same public projects: time, memory and links.
//
//   node scripts/version-baseline/compare.mjs <candidate> [--only=requests,hugo] [--work=<folder>]
//
// <candidate> is a version on npm or the path of a built cli.js. The version to beat is in
// baseline.json. Runs on Windows, macOS and Linux, and needs Node, Git and npm only.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RUNS = 3;
/** Short runs vary more. */
const RUNS_WHEN_SHORT = 5;
const SHORT_SECONDS = 5;
/** How much the same version differs between runs: at least `least`, or this share. */
const NOISE = {
  seconds: { least: 0.2, share: 0.1 },
  megabytes: { least: 30, share: 0.2 },
};
const LINK_TYPES = ["calls", "imports", "extends", "implements", "depends_on"];
const PROJECTS = {
  requests: ["psf/requests", "v2.32.3", "src/requests/sessions.py", "#"],
  hiredis: ["redis/hiredis", "v1.2.0", "net.c", "//"],
  fmt: ["fmtlib/fmt", "11.0.2", "include/fmt/format.h", "//"],
  ripgrep: ["BurntSushi/ripgrep", "14.1.1", "crates/regex/src/lib.rs", "//"],
  hugo: ["gohugoio/hugo", "v0.140.0", "common/paths/path.go", "//"],
  docuvia: [
    "dyphn1/Docuvia",
    "v1.34.7",
    "lib/ui-core/src/workflows/init/init-workflow.ts",
    "//",
  ],
};

const here = path.dirname(fileURLToPath(import.meta.url));
const { version: baseline } = JSON.parse(
  fs.readFileSync(path.join(here, "baseline.json"), "utf8"),
);
const args = process.argv.slice(2);
const option = (name) =>
  args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const candidate = args.find((a) => !a.startsWith("--"));
const names = option("only")?.split(",") ?? Object.keys(PROJECTS);
if (!candidate || names.some((name) => !PROJECTS[name])) {
  console.error(
    `Usage: compare.mjs <version or cli.js> [--only=${Object.keys(PROJECTS).join(",")}] [--work=<folder>]`,
  );
  process.exit(2);
}
// Not the shared temporary folder: code in here is run, and others could put theirs there first.
const work = path.resolve(
  option("work") ??
    path.join(os.homedir(), ".cache", "docuvia-version-baseline"),
);
const noHooks = path.join(work, "no-hooks");
fs.mkdirSync(noHooks, { recursive: true });

const preload = path.join(work, "memory.cjs");
fs.writeFileSync(
  preload,
  `if (require("node:worker_threads").isMainThread && process.env.BASELINE_MEMORY)
  process.on("exit", () => require("node:fs").appendFileSync(process.env.BASELINE_MEMORY,
    process.resourceUsage().maxRSS + "\\n"));`,
);

function install(version) {
  if (version.endsWith(".js")) return path.resolve(version);
  if (!/^\d[\w.-]*$/.test(version)) throw new Error(`No version: ${version}`);
  const dir = path.join(work, "versions", version);
  const cli = path.join(dir, "node_modules/docuvia/dist/cli.js");
  if (!fs.existsSync(cli)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), '{"private":true}');
    // npm is a script on Windows, which needs a shell. The version is checked above.
    const { status } = spawnSync(`npm install docuvia@${version}`, {
      cwd: dir,
      shell: true,
      stdio: ["ignore", "ignore", "inherit"],
    });
    if (status !== 0) throw new Error(`npm could not install ${version}`);
  }
  return cli;
}

const git = (cwd, ...rest) =>
  execFileSync(
    "git",
    [
      ...["user.name=baseline", "user.email=baseline@localhost"],
      ...["commit.gpgsign=false", `core.hooksPath=${noHooks}`],
    ]
      .flatMap((setting) => ["-c", setting])
      .concat(rest),
    { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
  );

function checkout(name) {
  const [repository, tag] = PROJECTS[name];
  const dir = path.join(work, "projects", name);
  if (!fs.existsSync(path.join(dir, ".git"))) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    git(
      work,
      ...["clone", "--quiet", "--depth=1", `--branch=${tag}`],
      ...[`https://github.com/${repository}`, dir],
    );
  }
  git(dir, "reset", "--quiet", "--hard", tag);
  return dir;
}

function run(cli, cwd, ...command) {
  const memory = path.join(work, "memory.txt");
  fs.rmSync(memory, { force: true });
  const start = performance.now();
  const { status, stderr } = spawnSync(process.execPath, [cli, ...command], {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    env: {
      ...process.env,
      BASELINE_MEMORY: memory,
      NODE_OPTIONS: `--require=${JSON.stringify(preload)}`,
    },
  });
  const seconds = (performance.now() - start) / 1000;
  if (status !== 0) {
    throw new Error(`${command.join(" ")} failed (${status}): ${stderr}`);
  }
  const peaks = fs.readFileSync(memory, "utf8").trim().split("\n").map(Number);
  return { seconds, megabytes: Math.max(...peaks) / 1024 };
}

function freshInit(cli, dir) {
  fs.rmSync(path.join(dir, ".docuvia"), { recursive: true, force: true });
  if (git(dir, "branch", "--list", "docuvia-knowledge")) {
    git(dir, "branch", "--quiet", "-D", "docuvia-knowledge");
  }
  return run(cli, dir, "init", "--platform=");
}

function readLinks(Database, dir) {
  const db = new Database(path.join(dir, ".docuvia/local.db"), {
    readonly: true,
  });
  const rows = db
    .prepare(
      `SELECT l.link_type type, a.node_key source, b.node_key target FROM node_links l
       JOIN l2_nodes a ON a.id = l.source_node_id JOIN l2_nodes b ON b.id = l.target_node_id`,
    )
    .all();
  db.close();
  return new Set(
    rows
      .filter(({ type }) => LINK_TYPES.includes(type))
      .map(({ type, source, target }) => `${type} ${source} -> ${target}`),
  );
}

const median = (values) => values.toSorted((a, b) => a - b)[values.length >> 1];
const medians = (runs) => ({
  seconds: Number(median(runs.map((r) => r.seconds)).toFixed(2)),
  megabytes: Math.round(median(runs.map((r) => r.megabytes))),
});
const minus = (a, b) => [...a].filter((link) => !b.has(link));

/** The versions take turns, so that something else on the machine slows down both. */
function measureInits(clis, name) {
  const dir = checkout(name);
  const inits = clis.map((cli) => [freshInit(cli, dir)]);
  const runs = inits[0][0].seconds < SHORT_SECONDS ? RUNS_WHEN_SHORT : RUNS;
  for (let done = 1; done < runs; done++) {
    clis.forEach((cli, index) => inits[index].push(freshInit(cli, dir)));
  }
  return inits;
}

function measure(cli, inits, Database, name) {
  const dir = checkout(name);
  const [, , file, comment] = PROJECTS[name];
  freshInit(cli, dir);
  const links = readLinks(Database, dir);

  const updates = Array.from({ length: RUNS }, (_, index) => {
    fs.appendFileSync(path.join(dir, file), `${comment} change ${index}\n`);
    git(dir, "commit", "--quiet", "--all", "--message=change");
    return run(cli, dir, "analyze");
  });
  const updated = readLinks(Database, dir);
  freshInit(cli, dir);
  const expected = readLinks(Database, dir);
  return {
    links,
    result: {
      init: medians(inits),
      update: medians(updates),
      links: links.size,
      updateLost: minus(expected, updated).length,
      updateWrong: minus(updated, expected).length,
    },
  };
}

const versions = { baseline: install(baseline), candidate: install(candidate) };
// Both databases are read with the same library, as a built cli.js may have none next to it.
const Database = createRequire(versions.baseline)("better-sqlite3");
const report = {
  baseline,
  candidate,
  system: `${os.platform()} ${os.arch()}, Node ${process.versions.node}, ${Math.round(os.totalmem() / 2 ** 30)} GB`,
  projects: {},
};
const worse = [];
for (const name of names) {
  const clis = [versions.baseline, versions.candidate];
  const [old, next] = measureInits(clis, name).map((inits, index) =>
    measure(clis[index], inits, Database, name),
  );
  const lost = minus(old.links, next.links);
  const added = minus(next.links, old.links);
  for (const [kind, links] of Object.entries({ gone: lost, new: added })) {
    const list = path.join(work, `links-${name}-${kind}.txt`);
    fs.writeFileSync(list, `${links.toSorted().join("\n")}\n`);
  }
  report.projects[name] = {
    baseline: old.result,
    candidate: next.result,
    linksLost: lost.length,
    linksAdded: added.length,
  };
  const check = (label, before, after, unit) => {
    const { least, share } = NOISE[unit] ?? { least: 0, share: 0 };
    const noise = Math.max(before * share, least);
    const mark = after > before + noise ? "  WORSE" : "";
    if (mark) worse.push(`${name}: ${label}`);
    console.log(
      `  ${label.padEnd(34)}${String(before).padStart(8)} -> ${after}${mark}`,
    );
  };
  console.log(`${name} (${baseline} -> ${candidate})`);
  for (const step of ["init", "update"]) {
    const [a, b] = [old.result[step], next.result[step]];
    check(`${step}, seconds`, a.seconds, b.seconds, "seconds");
    check(
      `${step}, MB of the largest process`,
      a.megabytes,
      b.megabytes,
      "megabytes",
    );
  }
  check("update: links lost", old.result.updateLost, next.result.updateLost);
  check("update: links wrong", old.result.updateWrong, next.result.updateWrong);
  console.log(
    `  links ${old.result.links} -> ${next.result.links}: ${lost.length} gone, ${added.length} new`,
  );
  for (const link of lost.slice(0, 3)) console.log(`    gone: ${link}`);
}
const file = path.join(work, "report.json");
fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  worse.length === 0
    ? "Nothing measured got worse."
    : `Worse:\n${worse.map((line) => `  ${line}`).join("\n")}`,
);
console.log(
  `Look at links that are gone or new yourself: links-*.txt in ${work}. Report: ${file}`,
);
process.exitCode = worse.length === 0 ? 0 : 1;
