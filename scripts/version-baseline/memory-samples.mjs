import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";

const windows = process.platform === "win32";
const MB = 1024 ** 2;
const IDLE_MS = 2000;
const HOOK_TIMEOUT_MS = 180000;

// Each snapshot is a set of pid, parent pid, current bytes, peak bytes and whether the command line
// names the folder of this measurement. A Git hook starts its analysis in the background and ends
// before anybody sees it, so parents alone lose the analysis; its command line has the folder.
// `tree` gets only processes that certainly descend from the command: those may be stopped. The folder
// is good enough to count a process, not to stop it, as any other command line can name it too.
export function sample(tree, rows) {
  const children = new Map();
  for (const [pid, parent] of rows) {
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(pid);
  }
  const withDescendants = (pids) => {
    for (const pid of pids)
      for (const child of children.get(pid) ?? []) pids.add(child);
    return pids;
  };
  const active = new Set(rows.map(([pid]) => pid));
  for (const pid of withDescendants(tree)) {
    if (!active.has(pid)) tree.delete(pid);
  }
  const marked = rows.filter(([, , , , isMarked]) => isMarked);
  const counted = withDescendants(
    new Set([...tree, ...marked.map(([pid]) => pid)]),
  );
  let all = 0;
  let one = 0;
  for (const [pid, , bytes, peak] of rows) {
    if (!counted.has(pid)) continue;
    all += bytes;
    one = Math.max(one, peak);
  }
  return {
    all: Math.round(all / MB),
    one: Math.round(one / MB),
    running: counted.size,
  };
}

const WINDOWS_WATCH = `
$ErrorActionPreference = 'Stop'
while ($true) {
  foreach ($p in Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,PageFileUsage,PeakPageFileUsage,CommandLine) {
    $marked = [int]($p.CommandLine -and $p.CommandLine.Contains($env:MEASURED_FOLDER))
    [Console]::WriteLine("$($p.ProcessId) $($p.ParentProcessId) $($p.PageFileUsage) $($p.PeakPageFileUsage) $marked")
  }
  [Console]::WriteLine("")
  Start-Sleep -Milliseconds 15
}`;
const UNIX_WATCH = `
$|=1;
while (1) {
  open(my $ps, "-|", "ps", "-axwwo", "pid=,ppid=,rss=,args=") or die "ps failed";
  while (<$ps>) {
    next unless /^\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)\\s(.*)/;
    print "$1 $2 $3 $3 ", (index($4, $ENV{MEASURED_FOLDER}) >= 0 ? 1 : 0), "\\n";
  }
  close($ps) or die "ps failed";
  print "\\n";
  sleep 0.03;
}`;

async function* snapshots(watcher) {
  let rows = [];
  for await (const line of createInterface({ input: watcher.stdout })) {
    if (!line.trim()) {
      yield rows;
      rows = [];
      continue;
    }
    const [pid, parent, kb, peak, marked] = line
      .trim()
      .split(/\s+/)
      .map(Number);
    rows.push([pid, parent, kb * 1024, peak * 1024, marked === 1]);
  }
  throw new Error("Memory watcher stopped");
}

function stop(pids) {
  for (const pid of pids) {
    try {
      process.kill(pid);
    } catch (error) {
      if (error.code !== "ESRCH") console.error(`still running: ${pid}`);
    }
  }
}

/** `folder`: a name that only the processes of this measurement have in their command line. */
export async function measureTree(program, args, options, background, folder) {
  // In the environment, or the watcher would find itself.
  const watch = {
    env: { ...process.env, MEASURED_FOLDER: folder },
    // A pipe that nobody reads would stop the watcher when it is full.
    stdio: ["ignore", "pipe", "inherit"],
  };
  const watcher = windows
    ? spawn("powershell", ["-NoProfile", "-Command", WINDOWS_WATCH], watch)
    : spawn("perl", ["-MTime::HiRes=sleep", "-e", UNIX_WATCH], watch);
  const stream = snapshots(watcher);
  const tree = new Set();
  let hasSucceeded = false;
  try {
    await once(watcher, "spawn");
    await stream.next();
    const from = Date.now();
    const child = spawn(program, args, {
      ...options,
      stdio: ["ignore", "ignore", "pipe"],
    });
    tree.add(child.pid);
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-400);
    });
    await once(child, "spawn");
    let to = from;
    let all = 0;
    let one = 0;
    while (true) {
      const { value } = await stream.next();
      const ended = child.exitCode !== null || child.signalCode !== null;
      // A snapshot from before it started does not have it yet.
      if (!ended) tree.add(child.pid);
      const current = sample(tree, value);
      all = Math.max(all, current.all);
      one = Math.max(one, current.one);
      if (current.running || !ended) to = Date.now();
      if (ended && (!background || Date.now() - to > IDLE_MS)) break;
      if (background && Date.now() - from > HOOK_TIMEOUT_MS)
        throw new Error("Hook measurement timed out");
    }
    if (!all && child.exitCode === 0)
      throw new Error("No memory sample for command");
    hasSucceeded = child.exitCode === 0;
    return {
      status: child.exitCode,
      stderr,
      // Windows remembers the peak of a process that the samples missed; together is never less.
      row: { all: Math.max(all, one), one, seconds: (to - from) / 1000 },
    };
  } finally {
    if (!hasSucceeded) stop(tree);
    watcher.kill();
    await stream.return();
  }
}

export function compareMemory(results, columns, median) {
  if (columns.length < 2) {
    console.log(
      "To compare on this computer, run memory.mjs <projects> 2 <baseline-version> <candidate-version> to measure both versions in turn.",
    );
    return 0;
  }
  const first = columns[0];
  const last = columns.at(-1);
  let worse = 0;
  for (const [key, by] of Object.entries(results)) {
    if (!by[first] || !by[last]) continue;
    const usual = median(by[first].map((run) => run.all));
    const limit = Math.round(usual + Math.max(30, usual * 0.2));
    const now = median(by[last].map((run) => run.all));
    if (now > limit) worse++;
    console.log(
      `${now > limit ? "WORSE" : "ok   "} ${key}: ${now} MB, ${first} needed ${usual}, limit ${limit}`,
    );
  }
  return worse ? 1 : 0;
}
