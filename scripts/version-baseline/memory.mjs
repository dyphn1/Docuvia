// Memory of every command, all of its processes together, for two or more versions in turns.
//
//   node scripts/version-baseline/memory.mjs <projects> [rounds] [version...]
//   node scripts/version-baseline/memory.mjs rust-analyzer,hugo
//   node scripts/version-baseline/memory.mjs D:\work\project 1 1.39.2 .
//
// A project is a name below or a folder with a repository; it works on copies in the temporary
// folder and changes nothing in the original. A version is one on npm, a .tgz, or the folder of a
// built Docuvia repository; without one it is this repository. ONLY=init measures init alone.
// On Windows it counts committed private memory, which is what runs out there, and compares with
// windows-memory.json.
import { execFileSync, spawn, spawnSync } from "node:child_process";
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
const samples = path.join(work, "samples.txt");
const sleep = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Each line: time, number of processes, MB of all of them, highest MB one of them ever had.
const WATCH = windows
  ? [
      "powershell",
      "-NoProfile",
      "-Command",
      `$n='node','git','sh','bash','cmd','docuvia'
$old=@{}; Get-Process -Name $n -ErrorAction SilentlyContinue | % { $old[$_.Id]=1 }
$w=New-Object IO.StreamWriter('${samples}'); $w.AutoFlush=$true
while($true){ $c=0;$t=0;$m=0
 foreach($p in Get-Process -Name $n -ErrorAction SilentlyContinue){ if(!$old[$p.Id]){ $c++;$t+=$p.PagedMemorySize64;if($p.PeakPagedMemorySize64 -gt $m){$m=$p.PeakPagedMemorySize64} } }
 $w.WriteLine("$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) $c $([math]::Round($t/1MB)) $([math]::Round($m/1MB))"); Start-Sleep -Milliseconds 15 }`,
    ]
  : [
      "perl",
      "-MTime::HiRes=time,sleep",
      "-e",
      `$|=1; open(O,">",$ARGV[0]); select(O); $|=1; my %old; my $first=1;
while(1){ my($c,$t,$m)=(0,0,0); for(\`ps -axo pid=,rss=,comm=\`){ /^\\s*(\\d+)\\s+(\\d+)\\s+(.*)/ or next; my($p,$r,$n)=($1,$2/1024,$3); next unless $n=~m{(^|/)(node|git|sh|bash)$}; if($first){$old{$p}=1;next} next if $old{$p}; $c++;$t+=$r;$m=$r if $r>$m } $first=0; printf "%d %d %d %d\\n",time*1000,$c,$t,$m; sleep 0.03 }`,
      samples,
    ];
const watcher = spawn(WATCH[0], WATCH.slice(1), { stdio: "inherit" });
const lines = () =>
  fs.existsSync(samples)
    ? fs
        .readFileSync(samples, "utf8")
        .trim()
        .split("\n")
        .slice(0, -1)
        .map((l) => l.split(" ").map(Number))
    : [];
for (let i = 0; lines().length < 5; i++) {
  if (i > 200) throw new Error("the watcher does not start");
  sleep(100);
}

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
function measure(
  project,
  action,
  version,
  cwd,
  program,
  args,
  background = false,
) {
  const from = Date.now();
  const { status, stderr } = spawnSync(program, args, {
    cwd,
    env: version.env,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  let to = Date.now();
  if (background) {
    // Until nothing has been running for two seconds.
    for (const end = from + 180_000; Date.now() < end; sleep(300)) {
      const busy = lines().filter(([at, count]) => at > from && count > 0);
      to = Math.max(to, busy.at(-1)?.[0] ?? 0);
      if (Date.now() - to > 2000) break;
    }
  } else sleep(150);
  const during = lines().filter(([at]) => at >= from && at <= to + 60);
  const row = {
    all: Math.max(0, ...during.map((l) => l[2])),
    one: Math.max(0, ...during.map((l) => l[3])),
    seconds: (to - from) / 1000,
  };
  console.log(
    `${project} ${action} ${version.name}: ${row.all} MB, ${row.seconds.toFixed(1)} s`,
  );
  if (status !== 0)
    console.log(
      `FAILED ${status} ${project} ${action} ${version.name}: ${stderr.slice(-400)}`,
    );
  ((results[`${project} | ${action}`] ??= {})[version.name] ??= []).push(row);
}

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  });
try {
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
        cli("init", "init", "--platform=");
        if (process.env.ONLY === "init") continue;
        cli("impact", "impact", symbol);
        cli("query", "query", symbol);
        cli("doctor", "doctor", "--skip-llm");
        fs.appendFileSync(path.join(dir, file), `\n${comment} changed\n`);
        measure(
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
        cli("snapshot", "snapshot");
        cli("hydrate", "hydrate", "--force");
        cli("analyze --force", "analyze", "--force");
      }
    }
  }
} finally {
  watcher.kill();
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

if (windows) {
  // Runs differ: the same rule as in compare.mjs.
  const known = JSON.parse(
    fs.readFileSync(path.join(here, "windows-memory.json"), "utf8"),
  );
  const last = columns.at(-1);
  let worse = 0;
  for (const [key, by] of Object.entries(results)) {
    const [project, action] = key.split(" | ");
    const usual = known.projects[project]?.[action];
    if (!usual || !by[last]) continue;
    const limit = Math.round(usual + Math.max(30, usual * 0.2));
    const now = median(by[last].map((run) => run.all));
    if (now > limit) worse++;
    console.log(
      `${now > limit ? "WORSE" : "ok   "} ${key}: ${now} MB, ${known.version} needed ${usual}, limit ${limit}`,
    );
  }
  process.exitCode = worse ? 1 : 0;
}
