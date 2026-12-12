// The seam with pivot (pivot docs/design.md §4): the workbench plans with pivot and keeps its own custody of every query.
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { canonical as pivotCanonical } from "pivot/base/canonical";
import { sha256Hex as pivotSha } from "pivot/base/hash";
import { validate as pivotValidate } from "pivot/base/schema";
import { belongsPlaybook as pivotBelongs } from "pivot/catalogue/inventories";
import { rowsHash as pivotRowsHash } from "pivot/plan/render";
import type { Schema as PivotSchema } from "pivot/base/schema";
import type { PivotManifest } from "pivot/catalogue/manifests";
import { SOURCE_HEALTH_DAYS, SOURCE_HEALTH_TASKS_MAX, sourceHealthTruths } from "pivot/synth/health";
import { GROUND_TRUTH_FORMAT, readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth, TruthPart } from "pivot/synth/truth";
import { VERSION as PIVOT_VERSION } from "pivot/version";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import * as casePartsMod from "../../src/core/parts";
import * as caseTriage from "../../src/core/triage";
import { sha256Hex } from "../../src/core/hash";
import { validate } from "../../src/core/schema";
import type { Schema } from "../../src/core/schema";
import { belongsPlaybook } from "../../src/modules/belongs";
import { loadRegistry } from "../../src/modules/registry-record";
import { rowsHash } from "../../src/modules/runner";
import { copySample } from "../helpers/sample-root";


const REPO = join(import.meta.dir, "..", "..");
const SELF = "tests/repo/pivot-seam.test.ts";
const PIVOT = join(REPO, "node_modules", "pivot");

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx|js)$/.test(e.name) ? [join(dir, e.name)] : []));
}
const OURS = ["src", "tests", "scripts", "sample"].flatMap((d) => files(join(REPO, d))).filter((f) => relative(REPO, f) !== SELF);

/** Every line of the workbench's own code that matches, as "path:line". */
function where(re: RegExp): string[] {
  const out: string[] = [];
  for (const f of OURS) {
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (new RegExp(re.source, re.flags.replace("g", "")).test(line)) out.push(`${relative(REPO, f)}:${i + 1}`);
    });
  }
  return out;
}

/** The modules that moved to pivot; each is now a one-line re-export. */
/** Re-exports pivot and adds the bounded YAML read in front of parseManifestFile; becomes a plain shim again when the pin moves. */
const GUARDED_SHIM = "src/modules/manifests.ts";
const SHIMS = [
  ...["manifests", "registry", "observables", "playbooks", "inventories", "sqlguard", "secrets", "seeker", "observe"].map((m) => `src/modules/${m}.ts`),
  ...["files", "http", "index", "local-child", "local-host", "placeholders", "rows", "shared", "sqlite", "trino", "types"].map((m) => `src/modules/connectors/${m}.ts`),
  ...["graphlayout", "dom", "svg"].map((m) => `src/web/${m}.ts`),
];

test("the workbench never imports pivot's run code or service", () => {
  expect(where(/from "pivot\/(run|service)\//g)).toEqual([]);
  expect(where(/\b(runLogged|RunLog|startService)\b/g)).toEqual([]);
  // nor names pivot's run or follow endpoints
  expect(where(/\/v1\/(run|follow|log)\b/g)).toEqual([]);
});

/** `.run(` on a SQLite handle or statement is not a connector call: db.run, insert.run, stmt.run, db.query(...).run. */
const SQLITE_RUN = /(?:\b(?:db|insert|stmt)|\.query\([^\n]*\))\s*$/;
function connectorCalls(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, "");
    for (const m of code.matchAll(/\.\s*(estimateRequest|estimate|run)\s*\(/g)) {
      if (m[1] === "run" && SQLITE_RUN.test(code.slice(0, m.index))) continue;
      out.push(`${i + 1}: ${line.trim()}`);
    }
    // the evasions the line scan above cannot see: c["run"](…), and a method taken off its connector, then called
    if (/\[\s*["'`](?:estimateRequest|estimate|run)["'`]\s*\]\s*\(/.test(code)) out.push(`${i + 1}: ${line.trim()}`);
    else if (/\b(?:estimateRequest|estimate|run)\s*\.\s*(?:call|apply|bind)\s*\(/.test(code)) out.push(`${i + 1}: ${line.trim()}`);
  });
  return out;
}

/** Every pivot module the workbench's src/ loads, followed through pivot's own imports. */
function pivotModulesLoaded(): string[] {
  const t = new Bun.Transpiler({ loader: "ts" });
  const seen = new Set<string>();
  const queue: string[] = [];
  const toFile = (spec: string, from: string | null): string | null => {
    let base: string;
    if (spec === "pivot") base = join(PIVOT, "src", "index");
    else if (spec === "pivot/web") base = join(PIVOT, "src", "web", "index");
    else if (spec.startsWith("pivot/")) base = join(PIVOT, "src", spec.slice("pivot/".length));
    else if (from !== null && spec.startsWith(".")) base = resolve(dirname(from), spec);
    else return null;
    for (const c of [base, `${base}.ts`, join(base, "index.ts")]) if (existsSync(c) && !c.endsWith("/") && /\.ts$/.test(c)) return c;
    return null;
  };
  for (const f of files(join(REPO, "src"))) {
    for (const imp of t.scanImports(readFileSync(f, "utf8"))) {
      const p = imp.path.startsWith("pivot") ? toFile(imp.path, null) : null;
      if (p !== null && !seen.has(p)) { seen.add(p); queue.push(p); }
    }
  }
  while (queue.length > 0) {
    const f = queue.pop()!;
    for (const imp of t.scanImports(readFileSync(f, "utf8"))) {
      const p = toFile(imp.path, f);
      if (p !== null && !seen.has(p)) { seen.add(p); queue.push(p); }
    }
  }
  return [...seen].map((f) => relative(join(PIVOT, "src"), f)).sort();
}

/** Each file of `src` (path relative to src/, text) other than the runner that calls a connector's run, estimate or estimateRequest, with the lines. */
function callsOutsideRunner(src: { file: string; text: string }[]): { file: string; calls: string[] }[] {
  return src
    .map(({ file, text }) => ({ file, calls: connectorCalls(text) }))
    .filter(({ file, calls }) => file !== "modules/runner.ts" && calls.length > 0);
}

test("a connector's run is still called only by the runner", () => {
  const SRC = join(REPO, "src");
  // no exception: the pool a query holds while it runs is leased by runQuery itself (final review I5), not by a view that forwards its call
  expect(callsOutsideRunner(files(SRC).map((f) => ({ file: relative(SRC, f), text: readFileSync(f, "utf8") })))).toEqual([]);
  expect(connectorCalls(readFileSync(join(SRC, "modules", "runner.ts"), "utf8")).length).toBeGreaterThanOrEqual(3);
  // and nothing the workbench loads from pivot is its run code or its service
  const loaded = pivotModulesLoaded();
  expect(loaded.length).toBeGreaterThan(0);
  expect(loaded.filter((f) => /^(run|service|cli)\//.test(f) || f === "index.ts")).toEqual([]);
  // the explorer (slice 19) reads PATH's pure plan modules, and still nothing of its run or service
  for (const f of ["plan/explore.ts", "plan/finalplan.ts", "plan/graph.ts"]) expect(loaded).toContain(f);
});

test("the seam test refuses a connector's run called outside the runner, compose's forwarding of it included", () => {
  const forwarding = [
    "      const forward = connector.run.bind(connector);",
    "      seen.run = async (req) => await forward(req);",
  ].join("\n");
  expect(callsOutsideRunner([{ file: "cli/compose.ts", text: forwarding }])).toEqual([
    { file: "cli/compose.ts", calls: ["1: const forward = connector.run.bind(connector);"] },
  ]);
  expect(callsOutsideRunner([{ file: "cli/compose.ts", text: "await connector.run(req);" }])).toHaveLength(1);
  expect(callsOutsideRunner([{ file: "modules/runner.ts", text: "await connector.run(req);" }])).toEqual([]);
});

test("each moved module is a re-export and nothing else", () => {
  for (const f of SHIMS) {
    const lines = readFileSync(join(REPO, f), "utf8").trim().split("\n").filter((l) => !l.startsWith("//"));
    if (f === GUARDED_SHIM) {
      // the one exception while the pin is at a pivot that walks an alias bomb: it still re-exports pivot's module whole, and adds only the guard
      expect(lines.filter((l) => l.startsWith("export * from "))).toEqual(['export * from "pivot/catalogue/manifests";']);
      expect(lines.filter((l) => /^export (?!\* from )/.test(l))).toEqual([expect.stringMatching(/^export function parseManifestFile\(/)]);
      expect(lines.join("\n")).toContain("parseYamlBounded(");
      continue;
    }
    expect(lines).toEqual([expect.stringMatching(/^export \* from "pivot\/[\w\/-]+";$/)]);
  }
});

const VECTORS: Json[] = [
  null, true, false, 0, 1, -1, 1.5, -0.25, 1e21, 1e-7, 123456789012, Number.MAX_SAFE_INTEGER,
  "", "plain", "quote \" and back\\slash", "control \u0001\u001f and tab\t", "unicode é ✓ 𝄞", "  ",
  [], [1, [2, [3]]], {}, { b: 1, a: 2 }, { "": null, z: [], é: { y: true, x: "x" } },
  { nested: [{ k: "v", n: 0 }, { n: -0.5, k: "w" }], at: "2026-11-20T00:00:00.000Z" },
];

test("the workbench's canonical, hash and schema agree with pivot's on the vectors", () => {
  for (const v of VECTORS) {
    expect(canonical(v)).toBe(pivotCanonical(v));
    expect(sha256Hex(canonical(v))).toBe(pivotSha(pivotCanonical(v)));
  }
  const bytes = new TextEncoder().encode("kind: source\nid: s\n");
  expect(sha256Hex(bytes)).toBe(pivotSha(bytes));
  // a value canonical refuses, both refuse
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, { u: undefined }] as unknown as Json[]) {
    expect(() => canonical(bad)).toThrow();
    expect(() => pivotCanonical(bad)).toThrow();
  }
  const PAIRS: [Schema, unknown][] = [
    [{ type: "string", maxLength: 3 }, "four"],
    [{ type: "integer", minimum: 0 }, -1.5],
    [{ type: "object", required: ["a"], additionalProperties: false, properties: { a: { type: "string" } } }, { b: 1 }],
    [{ type: "array", maxItems: 2, items: { type: "number" } }, [1, "x", 3]],
    [{ type: "string", enum: ["a", "b"] }, "c"],
    [{ type: "string", pattern: "^[a-z]+$" }, "ABC"],
    [{ anyOf: [{ type: "string" }, { type: "number" }] }, true],
    [{ type: ["string", "null"] }, 1],
    [{ type: "object", properties: { n: { type: "object", required: ["x"], properties: { x: { type: "boolean" } } } } }, { n: { x: "no" } }],
    [{ type: "object", additionalProperties: { type: "string" } }, { ok: "s", bad: 2 }],
  ];
  for (const [schema, value] of PAIRS) {
    const ours = validate(schema, value);
    expect(ours.length).toBeGreaterThan(0);
    expect(ours).toEqual(pivotValidate(schema as PivotSchema, value));
  }
});

test("the installed pivot is the tag the lock file pins (by the tag object's hash)", () => {
  const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  expect(pkg.dependencies).toEqual({ pivot: "github:homelab-next/PATH#v0.18.0" });
  const installed = JSON.parse(readFileSync(join(PIVOT, "package.json"), "utf8")) as { name: string; version: string };
  expect(installed).toMatchObject({ name: "pivot", version: "0.18.0" });
  const lock = readFileSync(join(REPO, "bun.lock"), "utf8");
  const pinned = lock.match(/"pivot": \["pivot@github:homelab-next\/PATH#([0-9a-f]{7,40})"/);
  expect(pinned).not.toBeNull();
  // what is in node_modules is what the lock file names, and nothing points at a local copy
  expect(readFileSync(join(PIVOT, ".bun-tag"), "utf8").trim()).toBe(`homelab-next-PATH-${pinned![1]}`);
  expect(lock).not.toMatch(/pivot@(file|link|workspace):/);
});

/** A truth as slice 15 wrote it (format 1): no kind, parts or claims_weight. */
const TRUTH_ONE = {
  format: 1, storyline: "s", title: "S", malicious: true, seed: 1,
  task: {
    storyline: "s", case_type: "investigation", title: "T", question: "Q?", starting: [{ type: "ip", value: "192.0.2.7" }],
    window: { from: "2026-01-01T00:00:00.000Z", to: "2026-01-02T00:00:00.000Z" }, want: "w", seed_route: ["p"],
  },
  summary: "x", entities: [{ role: "actor", type: "ip", value: "192.0.2.7" }],
  findings: [{ claim: "c", likelihood: "likely", confidence: "moderate" }],
  events: [{ table: "t", rows: 1, first: "2026-01-01T01:00:00.000Z", last: "2026-01-01T02:00:00.000Z" }],
};
const PARTS: TruthPart[] = [
  { id: "verdict", scorer: "label", field: "verdict", weight: 30, truth: "hostile" },
  { id: "not-benign", scorer: "forbid", field: "verdict", values: ["benign"] },
];

test("pivot v0.18.0: its version, GroundTruth format 2 read beside format 1, sourceHealthTruths and the profile pivot field", () => {
  expect(PIVOT_VERSION).toBe("0.18.0");
  expect(GROUND_TRUTH_FORMAT).toBe(2);
  const enc = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v));
  const one = readGroundTruth(enc(TRUTH_ONE));
  expect(one).toEqual(TRUTH_ONE as GroundTruth);
  expect(one).not.toHaveProperty("parts");
  const two = { ...TRUTH_ONE, format: 2, kind: "storyline", parts: PARTS, claims_weight: 50 };
  expect(readGroundTruth(enc(two))).toEqual(two as GroundTruth);
  // format 1 holding what format 2 adds is no truth
  expect(readGroundTruth(enc({ ...TRUTH_ONE, parts: PARTS, claims_weight: 50 }))).toBeNull();
  expect(typeof sourceHealthTruths).toBe("function");
  expect([SOURCE_HEALTH_DAYS, SOURCE_HEALTH_TASKS_MAX]).toEqual([7, 5]);
  const marked: Pick<PivotManifest, "profile"> = { profile: true };
  expect(marked.profile).toBe(true);
});

test("pivot v0.6.0 (the generic layout, as v0.4.1 made it): the synthetic dns duplicate profile gives hour buckets with a count, the columns the overlay's duplicate rule reads", () => {
  const doc = Bun.YAML.parse(readFileSync(join(PIVOT, "synth", "catalogue", "pivots.yaml"), "utf8")) as { pivots: { id: string; query: string; columns?: Record<string, unknown> }[] };
  const dup = doc.pivots.find((p) => p.id === "dns_duplicate_keys")!;
  expect(dup.query).toStartWith("select distinct substr(ts, 1, 13) as bucket, count(*) over (partition by substr(ts, 1, 13)) as dup_groups from dns ");
  expect(dup.query).toContain("having count(*) > 1");
  expect(Object.keys(dup.columns ?? {}).sort()).toEqual(["bucket", "dup_groups"]);
  const rules = (Bun.YAML.parse(readFileSync(join(REPO, "synth", "root", "stages", "compare.yaml"), "utf8")) as { compare: { rules: Record<string, unknown>[] } }).compare.rules;
  expect(rules.filter((r) => r.rule === "duplicate")).toEqual([{ rule: "duplicate", pivot: "dns_duplicate_keys", entity: "dns", bucket: "bucket", count: "dup_groups", bucket_ms: 3_600_000 }]);
});

/** What pivot computes that the workbench records or compares with a recorded value: these come from the workbench's own copies. */
const DIGESTS = ["canonical", "sha256Hex", "rowsHash", "entryHash", "GENESIS", "belongsPlaybook"];
/** The one file allowed to call pivot's belongsPlaybook: it takes the steps and hashes them itself. */
const BELONGS = "src/modules/belongs.ts";

/** Every value import or re-export, from pivot or from a shim of it, of a name in DIGESTS, as "path: name from spec". */
function digestImports(): string[] {
  const SRC = join(REPO, "src");
  const shims = new Set(SHIMS.map((f) => join(REPO, f)));
  const fromPivot = (spec: string, file: string): boolean => {
    if (spec === "pivot" || spec.startsWith("pivot/")) return true;
    if (!spec.startsWith(".")) return false;
    const base = resolve(dirname(file), spec);
    return [base, `${base}.ts`, join(base, "index.ts")].some((c) => shims.has(c));
  };
  const out: string[] = [];
  for (const f of files(SRC)) {
    const rel = relative(REPO, f);
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/\b(?:import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*"([^"]+)"/g)) {
      if (m[1] !== undefined || !fromPivot(m[3]!, f)) continue;
      for (const part of m[2]!.split(",")) {
        const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]!;
        if (part.trim().startsWith("type ") || !DIGESTS.includes(name)) continue;
        if (name === "belongsPlaybook" && rel === BELONGS) continue;
        out.push(`${rel}: ${name} from ${m[3]}`);
      }
    }
    for (const m of text.matchAll(/\bimport\s+\*\s+as\s+\w+\s+from\s*"([^"]+)"/g)) if (fromPivot(m[1]!, f)) out.push(`${rel}: * from ${m[1]}`);
  }
  return out;
}

test("every digest the ledger records or compares is the workbench's own, not pivot's", () => {
  expect(digestImports()).toEqual([]);
  // nor reached another way: pivot's base copies by any path, or a registry loaded without the workbench's own hash check
  expect(where(/["']pivot\/base\//g).filter((w) => w.startsWith("src/"))).toEqual([]);
  expect(where(/\bRegistry\.load\(/g).filter((w) => w.startsWith("src/"))).toEqual([expect.stringMatching(/^src\/modules\/registry-record\.ts:\d+$/)]);
});

const ROWS: [string[], Json[][]][] = [
  [[], []],
  [["a"], [[null]]],
  [["a", "b"], [[1, "x"], [2.5, "y"], [-0.25, null]]],
  [["n", "t", "o"], [[1e21, "unicode é ✓ 𝄞", { b: 1, a: [2, { d: null, c: true }] }], [Number.MAX_SAFE_INTEGER, "quote \" \\ \u0001", []]]],
  [["dup", "dup"], [["same", "same"]]],
  [["at"], [["2026-11-20T00:00:00.000Z"], ["2026-11-20T00:00:00.000Z"]]],
];

test("the workbench's rowsHash gives pivot's bytes on varied rows", () => {
  for (const [columns, rows] of ROWS) {
    expect(rowsHash(columns, rows)).toBe(pivotRowsHash(columns, rows));
    expect(rowsHash(columns, rows)).toBe(sha256Hex(canonical({ columns, rows })));
  }
  // and over every vector, as one column
  expect(rowsHash(["v"], VECTORS.map((v) => [v]))).toBe(pivotRowsHash(["v"], VECTORS.map((v) => [v])));
});

test("the workbench's does-it-belong playbook is pivot's, hashed by the workbench", () => {
  const dir = mkdtempSync(join(tmpdir(), "rw-seam-"));
  try {
    copySample(join(dir, "sample"));
    const registry = loadRegistry([{ path: join(dir, "sample"), trusted: true, credentials: [] }]);
    const types = [...new Set(registry.pivots().filter((p) => p.inventory !== null).map((p) => p.from))];
    expect(types.length).toBeGreaterThan(0);
    for (const type of [...types, "no-such-type"]) {
      const theirs = pivotBelongs(registry, type);
      const ours = belongsPlaybook(registry, type);
      expect(ours).toEqual(theirs);
      if (ours === null) continue;
      expect(ours.hash).toBe(sha256Hex(canonical(ours.steps.map((s) => {
        const p = registry.pivot(s.pivot)!;
        const inv = registry.inventory(p.inventory!)!;
        return [p.id, p.hash, inv.id, inv.hash];
      }))));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Each value a file of src/ imports by name from pivot, as "spec name". */
function pivotValueImports(): { spec: string; name: string; where: string }[] {
  const SRC = join(REPO, "src");
  const out: { spec: string; name: string; where: string }[] = [];
  for (const f of files(SRC)) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/\b(?:import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*"(pivot(?:\/[^"]*)?)"/g)) {
      if (m[1] !== undefined) continue;
      for (const part of m[2]!.split(",")) {
        const p = part.trim();
        if (p === "" || p.startsWith("type ")) continue;
        out.push({ spec: m[3]!, name: p.split(/\s+as\s+/)[0]!, where: relative(REPO, f) });
      }
    }
  }
  return out;
}

test("pivot v0.6.0: every value the workbench imports by name from pivot is still there, of the same kind; explore (v0.5.0) is exported; slice 19 uses it for the explorer", async () => {
  const imports = pivotValueImports();
  expect(imports.length).toBeGreaterThan(20);
  const missing: string[] = [];
  for (const { spec, name, where } of imports) {
    const mod = (await import(spec)) as Record<string, unknown>;
    if (!(name in mod) || mod[name] === undefined) missing.push(`${where}: ${name} from ${spec}`);
  }
  expect(missing).toEqual([]);
  // the planner the workbench uses keeps its functions and their arity
  const search = await import("pivot/plan/search");
  const seeker = await import("pivot/plan/seeker");
  const follow = await import("pivot/plan/follow");
  expect([typeof search.planRoutes, typeof seeker.cheapestSeeker, typeof follow.followRoute]).toEqual(["function", "function", "function"]);
  expect(search.DEFAULT_SEARCH).toEqual(expect.objectContaining({}));
  expect(typeof follow.MAX_PIVOT_RUNS).toBe("number");
  // the synthetic company's build, parameters and truth
  const params = await import("pivot/synth/params");
  expect(params.LAYOUTS).toEqual(["generic", "stack"]);
  expect(params.layoutOf(params.TINY_PARAMS)).toBe("generic");
  expect(params.checkParams({ ...params.TINY_PARAMS, layout: "generic" } as never)).toEqual(params.TINY_PARAMS);
  expect(params.checkParams({ ...params.TINY_PARAMS, layout: "stack" })).toEqual({ ...params.TINY_PARAMS, layout: "stack" });
  const build = await import("pivot/synth/build");
  expect(typeof build.buildSynth).toBe("function");
  const explore = await import("pivot/plan/explore");
  expect(typeof explore.explore).toBe("function");
  // the explorer imports PATH's pure plan modules by their deep paths (explore, finalplan, graph), never the package index
  expect(where(/\bexplore\b.*from "pivot"|from "pivot"/g)).toEqual([]);
});

// ---------- slice 18: PATH v0.8.0, the triage truth and the cost part ----------

test("PATH v0.18.0: its version and the shared constants equal CASE's (parts, fields, dispositions, routes, truth kinds)", async () => {
  const truth = (await import("pivot/synth/truth")) as Record<string, unknown>;
  const version = (await import("pivot/version")) as { VERSION: string };
  expect(version.VERSION).toBe("0.18.0");
  expect(truth.PART_SCORERS).toEqual([...casePartsMod.PART_SCORERS]);
  expect(truth.PART_FIELDS).toEqual([...casePartsMod.PART_FIELDS]);
  expect(truth.RESERVED_PART_FIELDS).toEqual([...casePartsMod.RESERVED_PART_FIELDS]);
  expect(truth.DISPOSITIONS).toEqual([...caseTriage.DISPOSITIONS]);
  expect(truth.ROUTES).toEqual([...caseTriage.ROUTES]);
  expect(truth.ROUTE_ALLOWED).toEqual(caseTriage.ROUTE_ALLOWED as never);
  expect(truth.TRUTH_KINDS).toEqual(["storyline", "source-health", "triage"]);
  expect(truth.GROUND_TRUTH_FORMAT).toBe(2);
});

test("every row of PATH's TRIAGE_COSTS, as a cost part, passes CASE's partsProblem; PATH's matrix is the one the tests of CASE state", async () => {
  const truth = (await import("pivot/synth/truth")) as { TRIAGE_COSTS?: Record<string, Record<string, number>> };
  expect(truth.TRIAGE_COSTS).toBeDefined();
  const rows = truth.TRIAGE_COSTS!;
  expect(Object.keys(rows).sort()).toEqual(["benign-tp", "fp", "tp-escalate"]);
  for (const [row, costs] of Object.entries(rows)) {
    const part = { id: "disposition", scorer: "cost", field: "disposition", truth: row, costs };
    expect(casePartsMod.partsProblem([part], 0)).toBeNull();
  }
  expect(rows["tp-escalate"]).toEqual({ "fp": 1000, "benign-tp": 1000, "duplicate": 1000, "needs-info": 500 });
  expect(rows["benign-tp"]).toEqual({ "fp": 100, "tp-escalate": 300, "duplicate": 300, "needs-info": 200 });
  expect(rows.fp).toEqual({ "benign-tp": 100, "tp-escalate": 300, "duplicate": 300, "needs-info": 200 });
});

test("a TINY stack build writes the queue and its triage truths, and the first ten truths' parts pass CASE's partsProblem and are read as triage truths", async () => {
  const params = await import("pivot/synth/params");
  const build = await import("pivot/synth/build");
  const truth = await import("pivot/synth/truth");
  const tmp = mkdtempSync(join(tmpdir(), "seam-queue-"));
  try {
    const dir = join(tmp, "synth");
    build.buildSynth(dir, { ...params.TINY_PARAMS, layout: "stack" });
    const queuePath = join(dir, "truth", "triage", "queue.json");
    expect(existsSync(queuePath)).toBe(true);
    const queue = JSON.parse(readFileSync(queuePath, "utf8")) as { format: number; items: { item: string; first: string; disposition: string }[] };
    expect(queue.format).toBe(1);
    expect(queue.items.length).toBeGreaterThanOrEqual(10);
    // by (first, item), so the queue's order is the time's
    expect(queue.items.map((x) => x.first)).toEqual([...queue.items.map((x) => x.first)].sort());
    for (const { item, disposition } of queue.items.slice(0, 10)) {
      const t = truth.readGroundTruth(new Uint8Array(readFileSync(join(dir, "truth", "triage", `${item}.json`))));
      expect(t).not.toBeNull();
      expect(t).toMatchObject({ format: 2, kind: "triage", storyline: item });
      expect(t!.task.storyline).toBe(item);
      expect(t!.task.case_type).toBe("alert-triage");
      expect(casePartsMod.partsProblem(t!.parts, t!.claims_weight)).toBeNull();
      expect(t!.parts!.some((p) => p.scorer === "cost" && p.truth === disposition)).toBe(true);
      expect(t!.task.starting.some((o) => o.type === caseTriage.ALERT_TYPE)).toBe(true);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
