import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LinkTypes,
  type L2NodeRow,
  type L3NodeRow,
  type NodeLinkRow,
  type SnapshotCallResolutionRow,
} from "@workspace/contracts";
import { toDecisionCard, parseL3Card } from "./l3-card-renderer.js";
import { SnapshotRendererService } from "./snapshot-renderer.service.js";

function makeL3(overrides: Partial<L3NodeRow> = {}): L3NodeRow {
  return {
    id: 1,
    l2_node_id: 1,
    title: "Uses async/await throughout",
    content: "All I/O paths use async/await.",
    node_type: "decision",
    source_commits: JSON.stringify(["commit-1", "commit-2"]),
    commit_hash: "commit-2",
    ai_generated: 1,
    confidence: 0.9,
    noise_score: null,
    created_at: "2024-01-01T00:00:00.000Z",
    last_verified_at: null,
    occurrence_count: 2,
    introduced_in_commit: null,
    verified_until_commit: null,
    validity_status: "pending",
    source: "analyze",
    content_hash: "abc123hash",
    extraction_model: "gpt-4o-mini",
    source_files: JSON.stringify(["src/a.ts"]),
    initial_source_commits: JSON.stringify(["commit-1"]),
    anchor_ranges: null,
    ...overrides,
  };
}

function makeL2(overrides: Partial<L2NodeRow> = {}): L2NodeRow {
  return {
    id: 1,
    project_id: 1,
    name: "src/a.ts",
    type: "module",
    is_system: 0,
    description: null,
    ai_generated: 1,
    needs_review: 0,
    created_at: "2026-01-01T00:00:00.000Z",
    last_verified_at: null,
    path_patterns: JSON.stringify(["src/a.ts"]),
    reindex_required: 0,
    is_bootstrap_confirmed: 0,
    content_hash: null,
    updated_at: "2026-01-01T00:00:00.000Z",
    node_key: null,
    ...overrides,
  };
}

function makeLink(overrides: Partial<NodeLinkRow> = {}): NodeLinkRow {
  return {
    id: 1,
    source_node_id: 1,
    target_node_id: 2,
    link_type: "contains",
    commit_sha: null,
    diff_summary: null,
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function readJsonl(filePath: string): unknown[] {
  return fs
    .readFileSync(filePath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

describe("SnapshotRendererService.render()", () => {
  let outDir: string;
  const renderer = new SnapshotRendererService();

  beforeEach(() => {
    outDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "docuvia-snapshot-renderer-test-"),
    );
  });

  afterEach(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it("[boundary] keeps case and truncation collisions distinct and links their cards (#748)", async () => {
    const names = [
      "Lock",
      "lock",
      "x".repeat(100) + "A",
      "x".repeat(100) + "B",
      "unique",
    ];
    const symbols = names.map((name, i) =>
      makeL2({ id: i + 2, name, node_key: "src/a.ts#" + name }),
    );
    const input = {
      outDir,
      l2Rows: [makeL2({ node_key: "src/a.ts" }), ...symbols],
      linkRows: symbols.map(({ id }) => makeLink({ id, target_node_id: id })),
      l3Rows: symbols.map(({ id }) =>
        makeL3({ id, l2_node_id: id, content_hash: "card" + id }),
      ),
    };
    const paths = async () => {
      const result = await renderer.render(input);
      expect(result.markdownFilesWritten).toBe(6);
      return symbols.map(({ id, node_key }) => {
        const card = fs.readFileSync(
          path.join(outDir, "knowledge", "_l3", "card" + id + ".md"),
          "utf8",
        );
        const { l2_path } = JSON.parse(card.split("---")[1]);
        expect(fs.readFileSync(path.join(outDir, l2_path), "utf8")).toContain(
          node_key,
        );
        return l2_path as string;
      });
    };
    const first = await paths();
    expect(new Set(first.map((p) => p.toLowerCase())).size).toBe(5);
    expect(first[4]).toBe("knowledge/src/a/unique.md");
    const card = toDecisionCard(
      { row: input.l3Rows[0], nodeKey: symbols[0].node_key! },
      first,
    );
    expect(parseL3Card(card!.content)?.l2_path).toBe(first[0]);
    input.l2Rows.reverse();
    expect(await paths()).toEqual(first);
  });

  it("[boundary] folders that differ only in case become one, with every card pointing to a file (#748)", async () => {
    const files = ["src/foo.ts", "src/Foo.js"];
    const l2Rows = files.flatMap((file, i) => [
      makeL2({
        id: i * 2 + 1,
        name: file,
        path_patterns: JSON.stringify([file]),
        node_key: file,
      }),
      makeL2({
        id: i * 2 + 2,
        name: "bar",
        path_patterns: JSON.stringify([file]),
        node_key: `${file}#bar`,
      }),
    ]);
    const input = {
      outDir,
      l2Rows,
      linkRows: [1, 3].map((id) =>
        makeLink({ id, source_node_id: id, target_node_id: id + 1 }),
      ),
      l3Rows: [2, 4].map((id) =>
        makeL3({ id, l2_node_id: id, content_hash: `card${id}` }),
      ),
    };
    await renderer.render(input);
    const written = fs
      .readdirSync(path.join(outDir, "knowledge"), { recursive: true })
      .map((file) => `knowledge/${String(file).split(path.sep).join("/")}`);
    for (const { id } of input.l3Rows) {
      const card = parseL3Card(
        fs.readFileSync(
          path.join(outDir, "knowledge", "_l3", `card${id}.md`),
          "utf8",
        ),
      );
      expect(card?.l2_path).toMatch(/^knowledge\/src\/Foo\/bar-/);
      expect(written).toContain(card?.l2_path);
    }
  });

  it("writes graph/nodes.jsonl and graph/edges.jsonl reflecting every l2/link row", async () => {
    const fileNode = makeL2({
      id: 1,
      name: "src/a.ts",
      path_patterns: JSON.stringify(["src/a.ts"]),
    });
    const fnNode = makeL2({
      id: 2,
      name: "doThing",
      path_patterns: JSON.stringify(["src/a.ts"]),
    });
    const containsLink = makeLink({
      source_node_id: 1,
      target_node_id: 2,
      link_type: "contains",
    });
    const callsLink = makeLink({
      id: 2,
      source_node_id: 2,
      target_node_id: 2,
      link_type: "calls",
    });

    const result = await renderer.render({
      outDir,
      l2Rows: [fileNode, fnNode],
      linkRows: [containsLink, callsLink],
    });

    expect(result.nodesWritten).toBe(2);
    expect(result.edgesWritten).toBe(2);

    const nodes = readJsonl(path.join(outDir, "graph", "nodes.jsonl"));
    expect(nodes).toEqual([
      { id: "l2:1", type: "file", name: "src/a.ts", filePath: "src/a.ts" },
      { id: "l2:2", type: "symbol", name: "doThing", filePath: "src/a.ts" },
    ]);

    const edges = readJsonl(path.join(outDir, "graph", "edges.jsonl"));
    expect(edges).toEqual([
      { source: "l2:1", target: "l2:2", type: "contains" },
      { source: "l2:2", target: "l2:2", type: "calls" },
    ]);
  });

  it("[regression][exact-v2] preserves lexical link types while resolving snapshot ownership from contains", async () => {
    const l2Rows = [
      makeL2({
        id: 1,
        name: "src/owner.ts",
        path_patterns: '["src/owner.ts"]',
      }),
      makeL2({ id: 2, name: "Owner", path_patterns: '["src/owner.ts"]' }),
      makeL2({
        id: 3,
        name: "fieldCallback",
        path_patterns: '["src/owner.ts"]',
      }),
      makeL2({ id: 4, name: "method", path_patterns: '["src/owner.ts"]' }),
      makeL2({
        id: 5,
        name: "methodCallback",
        path_patterns: '["src/owner.ts"]',
      }),
    ];
    const linkRows = [
      makeLink({
        id: 1,
        source_node_id: 1,
        target_node_id: 2,
        link_type: LinkTypes.CONTAINS,
      }),
      makeLink({
        id: 2,
        source_node_id: 1,
        target_node_id: 3,
        link_type: LinkTypes.CONTAINS,
      }),
      makeLink({
        id: 3,
        source_node_id: 1,
        target_node_id: 4,
        link_type: LinkTypes.CONTAINS,
      }),
      makeLink({
        id: 4,
        source_node_id: 1,
        target_node_id: 5,
        link_type: LinkTypes.CONTAINS,
      }),
      makeLink({
        id: 5,
        source_node_id: 2,
        target_node_id: 3,
        link_type: LinkTypes.LEXICAL_OWNER,
      }),
      makeLink({
        id: 6,
        source_node_id: 2,
        target_node_id: 4,
        link_type: LinkTypes.LEXICAL_OWNER,
      }),
      makeLink({
        id: 7,
        source_node_id: 4,
        target_node_id: 5,
        link_type: LinkTypes.LEXICAL_PARENT,
      }),
    ];

    await renderer.render({ outDir, l2Rows, linkRows });

    const nodes = readJsonl(
      path.join(outDir, "graph", "nodes.jsonl"),
    ) as Array<{
      id: string;
      filePath: string;
    }>;
    const edges = readJsonl(path.join(outDir, "graph", "edges.jsonl"));
    expect(nodes.find((node) => node.id === "l2:3")?.filePath).toBe(
      "src/owner.ts",
    );
    expect(edges).toEqual(
      expect.arrayContaining([
        { source: "l2:2", target: "l2:3", type: LinkTypes.LEXICAL_OWNER },
        { source: "l2:2", target: "l2:4", type: LinkTypes.LEXICAL_OWNER },
        { source: "l2:4", target: "l2:5", type: LinkTypes.LEXICAL_PARENT },
      ]),
    );
  });

  it("uses node_key (STOR-005) as the exported id instead of the rowid when present", async () => {
    const fileNode = makeL2({
      id: 1,
      name: "src/a.ts",
      path_patterns: JSON.stringify(["src/a.ts"]),
      node_key: "src/a.ts",
    });
    const fnNode = makeL2({
      id: 2,
      name: "doThing",
      path_patterns: JSON.stringify(["src/a.ts"]),
      node_key: "src/a.ts#doThing",
    });
    const containsLink = makeLink({
      source_node_id: 1,
      target_node_id: 2,
      link_type: "contains",
    });

    await renderer.render({
      outDir,
      l2Rows: [fileNode, fnNode],
      linkRows: [containsLink],
    });

    const nodes = readJsonl(path.join(outDir, "graph", "nodes.jsonl"));
    expect(nodes).toEqual([
      { id: "src/a.ts", type: "file", name: "src/a.ts", filePath: "src/a.ts" },
      {
        id: "src/a.ts#doThing",
        type: "symbol",
        name: "doThing",
        filePath: "src/a.ts",
      },
    ]);

    const edges = readJsonl(path.join(outDir, "graph", "edges.jsonl"));
    expect(edges).toEqual([
      { source: "src/a.ts", target: "src/a.ts#doThing", type: "contains" },
    ]);
  });

  it("sorts nodes/edges by id regardless of input row order (deterministic across ingestion runs)", async () => {
    // `l2Rows`/`linkRows` reflect `SELECT * FROM l2_nodes`/`node_links` in raw rowid (insertion)
    // order, which itself depends on AST-parse/worker-pool completion timing -- two ingestion
    // runs of the identical source commit can hand this same content in a different row order.
    // Sorting here is what makes the rendered nodes.jsonl/edges.jsonl (and therefore the packed
    // git tree) a pure function of graph content, independent of that persistence-order race.
    const nodeC = makeL2({
      id: 1,
      name: "src/c.ts",
      node_key: "src/c.ts",
      path_patterns: JSON.stringify(["src/c.ts"]),
    });
    const nodeA = makeL2({
      id: 2,
      name: "src/a.ts",
      node_key: "src/a.ts",
      path_patterns: JSON.stringify(["src/a.ts"]),
    });
    const nodeB = makeL2({
      id: 3,
      name: "src/b.ts",
      node_key: "src/b.ts",
      path_patterns: JSON.stringify(["src/b.ts"]),
    });
    const linkCA = makeLink({
      id: 1,
      source_node_id: 1,
      target_node_id: 2,
      link_type: "calls",
    });
    const linkAB = makeLink({
      id: 2,
      source_node_id: 2,
      target_node_id: 3,
      link_type: "calls",
    });

    // Rows deliberately handed in insertion (rowid) order, not sorted-by-id order.
    await renderer.render({
      outDir,
      l2Rows: [nodeC, nodeA, nodeB],
      linkRows: [linkCA, linkAB],
    });

    const nodes = readJsonl(path.join(outDir, "graph", "nodes.jsonl"));
    expect(nodes.map((n) => (n as { id: string }).id)).toEqual([
      "src/a.ts",
      "src/b.ts",
      "src/c.ts",
    ]);

    const edges = readJsonl(path.join(outDir, "graph", "edges.jsonl"));
    expect(edges).toEqual([
      { source: "src/a.ts", target: "src/b.ts", type: "calls" },
      { source: "src/c.ts", target: "src/a.ts", type: "calls" },
    ]);
  });

  it("writes one markdown file per file node at knowledge/<filePath>.md", async () => {
    const fileNode = makeL2({
      id: 1,
      name: "src/a.ts",
      path_patterns: JSON.stringify(["src/a.ts"]),
    });

    const result = await renderer.render({
      outDir,
      l2Rows: [fileNode],
      linkRows: [],
    });

    expect(result.markdownFilesWritten).toBe(1);
    const mdPath = path.join(outDir, "knowledge", "src", "a.ts.md");
    expect(fs.existsSync(mdPath)).toBe(true);
    const content = fs.readFileSync(mdPath, "utf8");
    expect(content).toContain("type: file");
    expect(content).toContain("# File: src/a.ts");
  });

  it("writes one markdown file per symbol node at knowledge/<dir>/<basename>/<symbol>.md", async () => {
    const fileNode = makeL2({
      id: 1,
      name: "src/a.ts",
      path_patterns: JSON.stringify(["src/a.ts"]),
    });
    const fnNode = makeL2({
      id: 2,
      name: "doThing",
      path_patterns: JSON.stringify(["src/a.ts"]),
    });
    const containsLink = makeLink({
      source_node_id: 1,
      target_node_id: 2,
      link_type: "contains",
    });

    const result = await renderer.render({
      outDir,
      l2Rows: [fileNode, fnNode],
      linkRows: [containsLink],
    });

    expect(result.markdownFilesWritten).toBe(2);
    const mdPath = path.join(outDir, "knowledge", "src", "a", "doThing.md");
    expect(fs.existsSync(mdPath)).toBe(true);
    const content = fs.readFileSync(mdPath, "utf8");
    expect(content).toContain("type: symbol");
    expect(content).toContain("# Symbol: doThing");
  });

  it("writes deterministic graph/metadata.json for project and Tier-B file restore state", async () => {
    await renderer.render({
      outDir,
      l2Rows: [],
      linkRows: [],
      metadata: {
        project: { name: "demo", repoUrl: "file:///demo" },
        lastIngestedSourceSha: "source-head",
        files: [
          {
            filePath: "src/b.ts",
            contentHash: "hash-b",
            lastTierBProcessedAt: null,
            lastTierBCommitSha: null,
          },
          {
            filePath: "src/a.ts",
            contentHash: "hash-a",
            lastTierBProcessedAt: "2026-09-23 12:00:00",
            lastTierBCommitSha: "source-a",
          },
        ],
      },
    });

    const metadata = JSON.parse(
      fs.readFileSync(path.join(outDir, "graph", "metadata.json"), "utf8"),
    );
    expect(metadata).toEqual({
      project: { name: "demo", repoUrl: "file:///demo" },
      files: [
        {
          filePath: "src/a.ts",
          contentHash: "hash-a",
          lastTierBProcessedAt: "2026-09-23 12:00:00",
          lastTierBCommitSha: "source-a",
        },
        {
          filePath: "src/b.ts",
          contentHash: "hash-b",
          lastTierBProcessedAt: null,
          lastTierBCommitSha: null,
        },
      ],
      lastIngestedSourceSha: "source-head",
      snapshotVersion: 1,
      counts: { nodes: 0, edges: 0 },
    });
  });

  it("[happy] writes portable call sites and versioned capabilities deterministically", async () => {
    const evidenceJson = JSON.stringify([
      {
        sourceFile: "src/loader.ts",
        kind: "dynamic-import",
        expression: "`./plugins/${name}.js`",
        startLine: 4,
        startColumn: 7,
        literalPrefix: "./plugins/",
        literalSuffix: ".js",
        status: "bounded",
        candidatePaths: ["src/plugins/alpha.ts"],
        reason: "template-literal",
      },
    ]);
    const metadata = {
      project: { name: "demo", repoUrl: "file:///demo" },
      files: [],
      snapshotVersion: 1,
      capabilities: {
        dynamicDependencyEvidence: { version: 1, payload: evidenceJson },
        callSites: { version: 1 },
      },
    };
    const callSites = [
      {
        filePath: "src/z.ts",
        targetFunction: "loadPlugin",
        startLine: 10,
        startColumn: 2,
        calleeName: "loadPlugin",
        receiverText: null,
        calleeKind: "bare",
      },
      {
        filePath: "src/a.ts",
        targetFunction: "service.run",
        startLine: 4,
        startColumn: 8,
        calleeName: "run",
        receiverText: "service",
        calleeKind: "member",
      },
    ];

    await renderer.render({
      outDir,
      l2Rows: [],
      linkRows: [],
      callSites,
      metadata,
    });

    const callSitesPath = path.join(outDir, "graph", "call-sites.jsonl");
    const callSitesBytes = fs.readFileSync(callSitesPath, "utf8");
    expect(readJsonl(callSitesPath)).toEqual([callSites[1], callSites[0]]);
    expect(callSitesBytes).not.toContain("projectId");
    expect(callSitesBytes).not.toContain('"id"');
    expect(
      JSON.parse(
        fs.readFileSync(path.join(outDir, "graph", "metadata.json"), "utf8"),
      ),
    ).toEqual({
      project: { name: "demo", repoUrl: "file:///demo" },
      files: [],
      snapshotVersion: 1,
      counts: { nodes: 0, edges: 0 },
      capabilities: metadata.capabilities,
    });

    const secondDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "docuvia-snapshot-renderer-repeat-"),
    );
    try {
      await renderer.render({
        outDir: secondDir,
        l2Rows: [],
        linkRows: [],
        callSites: [...callSites].reverse(),
        metadata,
      });
      expect(
        fs.readFileSync(
          path.join(secondDir, "graph", "call-sites.jsonl"),
          "utf8",
        ),
      ).toBe(callSitesBytes);
      expect(
        fs.readFileSync(path.join(secondDir, "graph", "metadata.json"), "utf8"),
      ).toBe(
        fs.readFileSync(path.join(outDir, "graph", "metadata.json"), "utf8"),
      );
    } finally {
      fs.rmSync(secondDir, { recursive: true, force: true });
    }
  });

  it("[state-diff] writes versioned call resolutions in stable bytes beside raw call sites", async () => {
    const callSites = [
      {
        filePath: "src/caller.ts",
        targetFunction: "run",
        startLine: 4,
        startColumn: 8,
        calleeName: "open",
        receiverText: "service",
        calleeKind: "member",
      },
    ];
    const callResolutions: SnapshotCallResolutionRow[] = [
      {
        callSiteKey: "site-z",
        identityVersion: 1,
        filePath: "src/caller.ts",
        sourceContentHash: "caller-hash",
        startLine: 4,
        startColumn: 8,
        calleeKind: "member",
        calleeName: "open",
        callerNodeKey: "src/caller.ts#run",
        projectionCallerNodeKey: "src/caller.ts#run",
        resolutionClass: "likely",
        selectedTargetNodeKey: "src/target.ts#open",
        confidence: 0.91,
        resolver: "system-one",
        ruleSignature: "declared-member-hypothesis-v6",
        dependencyFingerprint: "fingerprint-1",
        dependencies: [
          { filePath: "src/target.ts", contentHash: "target-hash" },
        ],
        verificationStatus: "corrected",
        verifiedTargetNodeKey: "src/target.ts#open",
        isStale: false,
        candidates: [
          {
            targetNodeKey: "src/other.ts#open",
            ordinal: 1,
            evidenceJson: '{"signal":"name"}',
          },
          {
            targetNodeKey: "src/target.ts#open",
            ordinal: 0,
            evidenceJson: '{"signal":"type"}',
          },
        ],
      },
    ];
    const metadata = {
      files: [],
      snapshotVersion: 1,
      capabilities: {
        callSites: { version: 1 },
        callResolutions: { version: 2 },
      },
    };

    await renderer.render({
      outDir,
      l2Rows: [],
      linkRows: [],
      callSites,
      callResolutions,
      metadata,
    });

    const resolutionsPath = path.join(
      outDir,
      "graph",
      "call-resolutions.jsonl",
    );
    const resolutionBytes = fs.readFileSync(resolutionsPath, "utf8");
    const expectedResolution = {
      ...callResolutions[0],
      verificationStatus: "corrected",
      candidates: [
        {
          targetNodeKey: "src/target.ts#open",
          ordinal: 0,
          evidenceJson: '{"signal":"type"}',
        },
        {
          targetNodeKey: "src/other.ts#open",
          ordinal: 1,
          evidenceJson: '{"signal":"name"}',
        },
      ],
    };
    expect(readJsonl(resolutionsPath)).toStrictEqual([expectedResolution]);
    expect(
      fs.readFileSync(path.join(outDir, "graph", "call-sites.jsonl"), "utf8"),
    ).toBe(
      '{"filePath":"src/caller.ts","targetFunction":"run","startLine":4,"startColumn":8,"calleeName":"open","receiverText":"service","calleeKind":"member"}\n',
    );

    const secondDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "docuvia-call-resolution-repeat-"),
    );
    try {
      await renderer.render({
        outDir: secondDir,
        l2Rows: [],
        linkRows: [],
        callSites,
        callResolutions: [...callResolutions].reverse(),
        metadata,
      });
      expect(
        fs.readFileSync(
          path.join(secondDir, "graph", "call-resolutions.jsonl"),
          "utf8",
        ),
      ).toBe(resolutionBytes);
    } finally {
      fs.rmSync(secondDir, { recursive: true, force: true });
    }
  });

  it("skips graph files and reports zero counts for an empty graph", async () => {
    const result = await renderer.render({ outDir, l2Rows: [], linkRows: [] });

    expect(result).toEqual({
      nodesWritten: 0,
      edgesWritten: 0,
      markdownFilesWritten: 0,
      errors: [],
    });
    expect(fs.existsSync(path.join(outDir, "graph", "nodes.jsonl"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(outDir, "graph", "edges.jsonl"))).toBe(
      false,
    );
  });

  it("sanitizes a path-traversal filePath instead of writing outside knowledgeDir", async () => {
    const fileNode = makeL2({
      id: 1,
      name: "evil.ts",
      path_patterns: JSON.stringify(["../../evil.ts"]),
    });

    const result = await renderer.render({
      outDir,
      l2Rows: [fileNode],
      linkRows: [],
    });

    expect(result.errors).toEqual([]);
    expect(result.markdownFilesWritten).toBe(1);

    // Sanitized to a relative path contained within knowledgeDir/outDir — no traversal outside.
    const knowledgeDir = path.join(outDir, "knowledge");
    const written = fs.readdirSync(knowledgeDir, {
      recursive: true,
    }) as string[];
    expect(written.some((f) => f.toString().endsWith("evil.ts.md"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "..", "evil.ts.md"))).toBe(false);
  });

  it("sanitizes illegal filename characters in a symbol's name instead of crashing", async () => {
    const fileNode = makeL2({
      id: 1,
      name: "src/a.ts",
      path_patterns: JSON.stringify(["src/a.ts"]),
    });
    const fnNode = makeL2({
      id: 2,
      name: 'do:this<>"|?*',
      path_patterns: JSON.stringify(["src/a.ts"]),
    });
    const containsLink = makeLink({
      source_node_id: 1,
      target_node_id: 2,
      link_type: "contains",
    });

    const result = await renderer.render({
      outDir,
      l2Rows: [fileNode, fnNode],
      linkRows: [containsLink],
    });

    expect(result.errors).toEqual([]);
    expect(result.markdownFilesWritten).toBe(2);

    // The illegal characters are replaced (not left as-is, which would crash/misbehave on
    // Windows filesystems), but the exact substitution isn't the contract under test here.
    const symbolDir = path.join(outDir, "knowledge", "src", "a");
    const written = fs.readdirSync(symbolDir);
    expect(written).toHaveLength(1);
    expect(written[0]).not.toMatch(/[<>:"|?*]/);
    const content = fs.readFileSync(path.join(symbolDir, written[0]), "utf8");
    expect(content).toContain('do:this<>"|?*');
  });

  it("mangles a symbol name that collides with a Windows-reserved device name instead of letting git reject the whole commit", async () => {
    // Real repro: moby's `pkg/progress.Aux` (Docker's `JSONMessage.Aux` field) rendered to
    // `knowledge/.../Aux.md`, and `git fast-import` aborted the entire ~136K-node commit with
    // `fatal: invalid path` (core.protectNTFS) -- go-cli-benchmark.md §1.1.
    const fileNode = makeL2({
      id: 1,
      name: "pkg/progress/progress.go",
      path_patterns: JSON.stringify(["pkg/progress/progress.go"]),
    });
    const fnNode = makeL2({
      id: 2,
      name: "Aux",
      path_patterns: JSON.stringify(["pkg/progress/progress.go"]),
    });
    const containsLink = makeLink({
      source_node_id: 1,
      target_node_id: 2,
      link_type: "contains",
    });

    const result = await renderer.render({
      outDir,
      l2Rows: [fileNode, fnNode],
      linkRows: [containsLink],
    });

    expect(result.errors).toEqual([]);
    expect(result.markdownFilesWritten).toBe(2);

    const symbolDir = path.join(
      outDir,
      "knowledge",
      "pkg",
      "progress",
      "progress",
    );
    const written = fs.readdirSync(symbolDir);
    expect(written).toContain("Aux_.md");
    expect(written).not.toContain("Aux.md");
  });

  it("writes one knowledge/_l3/<content_hash>.md card per resolvable l3Row when l3Rows are passed (issue #206)", async () => {
    const fileNode = makeL2({
      id: 1,
      name: "src/a.ts",
      path_patterns: JSON.stringify(["src/a.ts"]),
    });
    const l3Row = makeL3({ content_hash: "abc123hash" });

    await renderer.render({
      outDir,
      l2Rows: [fileNode],
      linkRows: [],
      l3Rows: [l3Row],
    });

    const cardPath = path.join(outDir, "knowledge", "_l3", "abc123hash.md");
    expect(fs.existsSync(cardPath)).toBe(true);
    const card = fs.readFileSync(cardPath, "utf8");
    expect(card).toContain("Uses async/await throughout");
    expect(card).toContain("knowledge/src/a.ts.md");
  });

  it("skips l3Rows without a content hash or without any known file", async () => {
    const fileNode = makeL2({
      id: 1,
      name: "src/a.ts",
      path_patterns: JSON.stringify(["src/a.ts"]),
    });

    await renderer.render({
      outDir,
      l2Rows: [fileNode],
      linkRows: [],
      l3Rows: [
        makeL3({ id: 2, content_hash: null }),
        makeL3({
          id: 3,
          l2_node_id: 999,
          content_hash: "def456hash",
          source_files: null,
        }),
        // Its file is gone from the graph, and the decision says which one it was.
        makeL3({
          id: 4,
          l2_node_id: 999,
          content_hash: "gone456hash",
          source_files: JSON.stringify(["src/gone.ts"]),
        }),
        makeL3({ content_hash: "abc123hash" }),
      ],
    });

    const l3Dir = path.join(outDir, "knowledge", "_l3");
    expect(fs.readdirSync(l3Dir).sort()).toEqual([
      "abc123hash.md",
      "gone456hash.md",
    ]);
  });
});
