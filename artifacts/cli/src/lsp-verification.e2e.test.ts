import { spawnSync } from "node:child_process";
import { delimiter, resolve } from "node:path";
import { it, expect } from "vitest";
import { execa } from "execa";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname } from "node:path";

const fixtures: { server: string; files: Record<string, string> }[] = [
  {
    server: "typescript-language-server",
    files: {
      "package.json": '{"name":"x","type":"module"}',
      "tsconfig.json":
        '{"compilerOptions":{"module":"nodenext"},"include":["*.ts"]}',
      "x.ts":
        "export class T { run(){ return 1 } }\nexport class U { run(){ return 2 } }\nexport function make(){ return new T(); }",
      "m.ts":
        'import { make } from "./x.js";\nexport function main(){ const v = make(); v.run(); return v.run(); }',
    },
  },
  {
    server: "gopls",
    files: {
      "go.mod": "module example.com/test\n\ngo 1.21\n",
      "x.go": "package main\nfunc run() int { return 1 }\n",
      "m.go": "package main\nfunc main(){ run() }\nfunc other(){ _ = run }\n",
    },
  },
  {
    server: "rust-analyzer",
    files: {
      "Cargo.toml": '[package]\nname="test"\nversion="0.1.0"\nedition="2021"\n',
      "src/lib.rs": "mod x;\npub fn main(){ x::run(); }\n",
      "src/x.rs": "pub fn run() {}\n",
    },
  },
];

for (const { server, files } of fixtures) {
  const unavailable =
    server !== "typescript-language-server" &&
    spawnSync(server, [server === "gopls" ? "version" : "--version"]).status !==
      0;
  it.skipIf(unavailable)(
    `[happy] ${server} verifies main's call to run`,
    async () => {
      const cwd = await mkdtemp(resolve(tmpdir(), "docuvia-verified-"));
      const git = (...args: string[]) => execa("git", args, { cwd });
      const cli = (...args: string[]) =>
        execa(
          process.execPath,
          [resolve("artifacts/cli/dist/cli.js"), ...args],
          {
            cwd,
            env: {
              DOCUVIA_LSP_BINARY:
                server === "typescript-language-server"
                  ? resolve(
                      "node_modules/.bin",
                      server + (process.platform === "win32" ? ".cmd" : ""),
                    )
                  : undefined,
              PATH: [resolve("node_modules/.bin"), process.env.PATH].join(
                delimiter,
              ),
            },
          },
        );
      try {
        await git("init");
        for (const [name, content] of Object.entries(files)) {
          const file = resolve(cwd, name);
          await mkdir(dirname(file), { recursive: true });
          await writeFile(file, content);
        }
        await git("add", "-A");
        await git(
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.com",
          "commit",
          "-m",
          "fixture",
        );
        await cli("init", "--platform=");
        const batch = await cli(
          "analyze",
          "--escalate-to-lsp",
          "--full",
          "--fallback-ast",
          "--lsp-timeout=30000",
          "--format=json",
        );
        expect(JSON.parse(batch.stdout)).toMatchObject({
          complete: true,
          languages: [{ filesProcessed: 2 }],
        });
        const impact = await cli("impact", "run", "--format=json");
        const result = JSON.parse(impact.stdout);
        const main = result.blastRadius.find(
          (entry: { name: string }) => entry.name === "main",
        );
        expect(main?.callResolutions).toHaveLength(
          server === "typescript-language-server" ? 2 : 1,
        );
        expect(main.callResolutions[0]).toMatchObject({
          certainty: "verified by a language server",
          verificationStatus: "verified",
          callSiteKey: expect.stringMatching(/^call-site:v1:/),
        });
        expect(result.callResolutionBreakdown.verified).toBe(
          main.callResolutions.length,
        );
        if (server === "typescript-language-server") {
          // `const v = make()`: the caller is main, not v or the file.
          const make = await cli("impact", "make", "--format=json");
          const verified = JSON.parse(make.stdout).blastRadius.filter(
            (entry: { callResolutions?: { certainty: string }[] }) =>
              entry.callResolutions?.some(
                ({ certainty }) =>
                  certainty === "verified by a language server",
              ),
          );
          expect(verified.map(({ name }: { name: string }) => name)).toEqual([
            "main",
          ]);
        }
        if (server === "gopls") {
          const other = result.blastRadius.find(
            (entry: { name: string }) => entry.name === "other",
          );
          if (other)
            expect(other.callResolutions[0].certainty).toBe("possible");
        }
        await cli("analyze", "--force");
        const refreshed = await cli("impact", "run", "--format=json");
        expect(
          JSON.parse(refreshed.stdout).callResolutionBreakdown?.verified ?? 0,
        ).toBe(0);
      } finally {
        await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
      }
    },
    120000,
  );
}

const [typescript] = fixtures;

/** A committed project with a graph, and the JSON result of a batch over all files. */
async function runBatch(
  files: Record<string, string>,
  env: Record<string, string | undefined>,
  check: (
    batch: { complete: boolean; languages: { reason?: string }[] },
    impact: (
      symbol: string,
    ) => Promise<{ verified: number; foundInCode: number; possible: number }>,
    /** Commits this change and updates the graph. */
    change: (files: Record<string, string>) => Promise<void>,
  ) => Promise<void>,
  config: string[] = [],
) {
  const cwd = await mkdtemp(resolve(tmpdir(), "docuvia-verified-"));
  const cli = async (...args: string[]) =>
    JSON.parse(
      (
        await execa(
          process.execPath,
          [resolve("artifacts/cli/dist/cli.js"), ...args, "--format=json"],
          { cwd, env },
        )
      ).stdout,
    );
  try {
    const git = (...args: string[]) => execa("git", args, { cwd });
    const commit = async (changed: Record<string, string>) => {
      for (const [name, content] of Object.entries(changed)) {
        await mkdir(dirname(resolve(cwd, name)), { recursive: true });
        await writeFile(resolve(cwd, name), content);
      }
      await git("add", "-A");
      const user = ["-c", "user.name=Test", "-c", "user.email=t@example.com"];
      const noHooks = ["-c", "core.hooksPath=no-hooks"];
      await git(...user, ...noHooks, "commit", "-m", "fixture");
    };
    await git("init");
    for (const setting of config) await git("config", ...setting.split("="));
    await commit(files);
    await execa(
      process.execPath,
      [resolve("artifacts/cli/dist/cli.js"), "init", "--platform="],
      { cwd },
    );
    const batch = await cli(
      "analyze",
      "--escalate-to-lsp",
      "--full",
      "--fallback-ast",
      "--lsp-timeout=30000",
    );
    await check(
      batch,
      async (symbol) => (await cli("impact", symbol)).callResolutionBreakdown,
      async (changed) => {
        await commit(changed);
        await execa(
          process.execPath,
          [resolve("artifacts/cli/dist/cli.js"), "analyze"],
          { cwd },
        );
      },
    );
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}

const typescriptServer = resolve(
  "node_modules/.bin",
  "typescript-language-server" + (process.platform === "win32" ? ".cmd" : ""),
);

it("[error-handling] says incomplete and verifies nothing without a server", async () => {
  await runBatch(
    typescript.files,
    { DOCUVIA_LSP_BINARY: resolve("no-such-language-server") },
    async (batch, impact) => {
      expect(batch.complete).toBe(false);
      expect(batch.languages).toMatchObject([
        { languageId: "typescript", filesProcessed: 0 },
      ]);
      expect(batch.languages[0].reason).toBeTruthy();
      expect((await impact("make")).verified).toBe(0);
    },
  );
}, 120000);

it("[invalid-input] a file that does not parse leaves the other calls verified", async () => {
  await runBatch(
    { ...typescript.files, "broken.ts": "export function (((\n" },
    { DOCUVIA_LSP_BINARY: typescriptServer },
    async (_batch, impact) => {
      expect((await impact("make")).verified).toBe(1);
    },
  );
}, 120000);

it("[boundary] verifies calls in files with CRLF that Git stores with LF", async () => {
  const files = Object.fromEntries(
    Object.entries(typescript.files).map(([name, text]) => [
      name,
      text.replaceAll("\n", "\r\n"),
    ]),
  );
  await runBatch(
    files,
    { DOCUVIA_LSP_BINARY: typescriptServer },
    async (_batch, impact) => {
      expect((await impact("make")).verified).toBe(1);
      expect((await impact("run")).verified).toBe(2);
    },
    ["core.autocrlf=true"],
  );
}, 120000);

// TDD-SOURCE: #826, the import of a function was stored as one more call of it
it("[state-diff] confirms a call without making the import of the function a caller", async () => {
  await runBatch(
    {
      ...typescript.files,
      "x.ts": "export function alpha(){ return 1; }",
      "m.ts":
        'import { alpha } from "./x.js";\nexport function main(){ return alpha(); }',
      "top.ts": 'import { alpha } from "./x.js";\n\nalpha();\n',
      "value.ts": 'import { alpha } from "./x.js";\nexport const v = alpha;',
    },
    { DOCUVIA_LSP_BINARY: typescriptServer },
    async (batch, impact) => {
      expect(batch).toMatchObject({ complete: true, edgesApplied: 0 });
      // `main`, and the call outside any function in top.ts.
      expect(await impact("alpha")).toEqual({
        verified: 2,
        foundInCode: 0,
        possible: 0,
      });
    },
  );
}, 120000);

// TDD-SOURCE: #823, gopls without a build cache answers every question with nothing
it.skipIf(spawnSync("gopls", ["version"]).status !== 0)(
  "[error-handling] does not count files as checked when the server could not load the project",
  async () => {
    const go = fixtures.find(({ server }) => server === "gopls")!;
    const noCache = Object.fromEntries(
      ["HOME", "XDG_CACHE_HOME", "LOCALAPPDATA", "GOCACHE"].map((name) => [
        name,
        undefined,
      ]),
    );
    await runBatch(go.files, noCache, async (batch, impact) => {
      expect(batch.complete).toBe(false);
      expect(batch.languages).toMatchObject([
        { languageId: "go", filesProcessed: 0 },
      ]);
      expect(batch.languages[0].reason).toMatch(/GOCACHE/);
      expect((await impact("run")).verified).toBe(0);
    });
  },
  120000,
);

const inBetween: {
  name: string;
  isMissing: boolean;
  target: string;
  files: Record<string, string>;
  change: Record<string, string>;
}[] = [
  {
    name: "a TypeScript function",
    isMissing: false,
    target: "run",
    files: {
      ...typescript.files,
      "x.ts": "export class T { run(){ return 1 } }",
      "make.ts":
        'import { T } from "./x.js";\nexport function make(){ return new T(); }',
      "m.ts":
        'import { make } from "./make.js";\nexport function main(){ const v = make(); return v.run(); }',
    },
    change: {
      "make.ts": "export function make(){ return { run: () => 2 }; }",
    },
  },
  {
    name: "a TypeScript value",
    isMissing: false,
    target: "run",
    files: {
      ...typescript.files,
      "x.ts": "export class T { run(){ return 1 } }",
      "make.ts": 'import { T } from "./x.js";\nexport const v = new T();',
      "m.ts":
        'import { v } from "./make.js";\nexport function main(){ return v.run(); }',
    },
    change: { "make.ts": "export const v = JSON.parse('{}');" },
  },
  {
    name: "a function of another Go package",
    isMissing: spawnSync("gopls", ["version"]).status !== 0,
    target: "Run",
    files: {
      "go.mod": "module example.com/test\n\ngo 1.21\n",
      "x/x.go":
        "package x\n\ntype T struct{}\n\nfunc (T) Run() {}\n\ntype U struct{}\n\nfunc (U) Run() {}\n",
      "pkg/make.go":
        'package pkg\n\nimport "example.com/test/x"\n\nfunc Make() x.T { return x.T{} }\n',
      "main.go":
        'package main\n\nimport "example.com/test/pkg"\n\nfunc main() {\n\tv := pkg.Make()\n\tv.Run()\n}\n',
    },
    change: {
      "pkg/make.go":
        'package pkg\n\nimport "example.com/test/x"\n\nfunc Make() x.U { return x.U{} }\n',
    },
  },
];

for (const { name, isMissing, target, files, change: changed } of inBetween) {
  it.skipIf(isMissing)(
    `[state-diff] a change of ${name} between caller and target ends the evidence`,
    async () => {
      await runBatch(
        files,
        name.includes("TypeScript")
          ? { DOCUVIA_LSP_BINARY: typescriptServer }
          : {},
        async (_batch, impact, change) => {
          expect((await impact(target)).verified).toBe(1);
          await change(changed);
          const { verified, foundInCode } = await impact(target);
          expect({ verified, foundInCode }).toEqual({
            verified: 0,
            foundInCode: 0,
          });
        },
      );
    },
    120000,
  );
}

it.skipIf(spawnSync("gopls", ["version"]).status !== 0)(
  "[boundary] a call through an interface is not verified, even with one implementation",
  async () => {
    await runBatch(
      {
        "go.mod": "module example.com/test\n\ngo 1.21\n",
        "a.go":
          'package main\n\ntype A struct{}\n\nfunc (A) String() string { return "a" }\n',
        "m.go":
          'package main\n\nimport "fmt"\n\nfunc through(s fmt.Stringer) string { return s.String() }\n\nfunc direct() string { return A{}.String() }\n\nfunc main() { through(A{}); direct() }\n',
      },
      {},
      async (_batch, impact) => {
        const { verified, possible } = await impact("String");
        expect({ verified, possible }).toEqual({ verified: 1, possible: 1 });
      },
    );
  },
  120000,
);
