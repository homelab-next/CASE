// Slice 20, Task 4: Assemble for a status report (numbers from the kept result cards, in code; the analyst writes only explanations) and for a sitrep
// (`as_of` is the draft entry's own time, set by code). On the source-health rig: two sql sources, an hourly profile pivot each.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../../src/core/canonical";
import type { Json } from "../../../src/core/canonical";
import { envelopeProblem } from "../../../src/core/envelope";
import { latestDraft } from "../../../src/core/state";
import type { Product } from "../../../src/core/types";
import { Providers } from "../../../src/agents/providers";
import { ScriptedProvider } from "../../../src/agents/providers/scripted";
import type { ScriptReply } from "../../../src/agents/providers/scripted";
import { parseManifestFile } from "../../../src/modules/manifests";
import { Engine } from "../../../src/pipeline/engine";
import { stageFrom } from "../../../src/pipeline/manifests";
import type { Pipeline, StageManifest } from "../../../src/pipeline/manifests";
import { ENGINE, healthPipeline, makeRoot, ofType, person, rig } from "./rig";
import type { Rig } from "./rig";

let root: ReturnType<typeof makeRoot>;
const open: Rig[] = [];
beforeAll(() => { root = makeRoot(); });
afterAll(() => root.close());
afterEach(() => {
  for (const r of open.splice(0)) {
    try { expect(r.s.state.skipped).toEqual([]); } finally { r.close(); }
  }
});

const H64 = "0".repeat(64);
const say = (x: unknown): ScriptReply => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, Json>): { tool: string; args: Record<string, Json> } => ({ tool, args: { why: "w", ...args } });
const calls = (...c: { tool: string; args: Record<string, Json> }[]): ScriptReply => ({ tool_calls: c });
const FILL = ["summary", "gaps_and_limits", "alternatives", "assessment"].map((x) => call("propose_narrative", { section: x, text: "stated", cites: [] }));
const finding = (cites: string[]) => call("propose_assessment", { claim: "the sources were profiled", likelihood: "likely", confidence: "high", confidence_basis: "the result cards", cites, assumptions: [], reasoning: "measured" });
const OUT = say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["the profile results are complete"], note: "n" });
const RESEARCH = ["g1", "g2"].map((g) => ({ actor: `researcher-${g}`, reply: say({ outcome: "answered", found: [], note: `profiled ${g}` }) }));

// proxy: 72 hourly buckets less a 6-hour hole = 66 buckets of 6 rows (396 rows); wifi: 72 buckets
const METRICS: Json[] = [
  { id: "proxy-hours", definition: "Hours the proxy logged", from: { pivot: "proxy_profile_hourly", agg: "count" } },
  { id: "proxy-rows", definition: "Rows the proxy logged", from: { pivot: "proxy_profile_hourly", agg: "sum", field: "row_count" } },
  { id: "wifi-hours", definition: "Hours the wireless logged", from: { pivot: "wifi_profile_hourly", agg: "count" }, members: "hour" },
];
const TOOLS = ["list_cards", "read_card", "propose_assessment", "propose_narrative"];

/** The health pipeline without Compare, then an Assemble stage `over` the sample's. */
function pipelineWith(over: Record<string, Json>): Pipeline {
  const base = healthPipeline(root.root);
  const path = join(root.root, "stages", "assemble.yaml");
  const sample = parseManifestFile(path, new Uint8Array(readFileSync(path))).body as Record<string, Json>;
  const made = stageFrom({ ...sample, order: 4, on_pass: null, on_fail: null, ...over }, H64, "Assemble", true);
  if (typeof made === "string") throw new Error(made);
  const stages = base.stages.filter((s) => s.role !== "compare").map((s) => (s.role === "research" ? { ...s, on_pass: "assemble" } : s));
  return { ...base, stages: [...stages, made as StageManifest] };
}
const status = (over: Record<string, Json> = {}): Pipeline => pipelineWith({ product: "status-report", variant: "posture", metrics: METRICS, tools: [...TOOLS, "propose_explanations"], ...over });
const sitrep = (): Pipeline => pipelineWith({ product: "sitrep", tools: [...TOOLS, "propose_warning"] });

function make(pipeline: Pipeline, analyst: ScriptReply[], before: (r: Rig) => void = () => {}): Rig {
  const r = rig(root.root, { pipeline });
  open.push(r);
  before(r);
  const scripted = new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns: [...RESEARCH, ...analyst.map((reply) => ({ actor: "analyst", reply }))] }] });
  const deps = { ...r.deps, providers: new Providers([scripted]) };
  return { ...r, deps, engine: new Engine(r.s, deps) };
}
async function run(r: Rig): Promise<unknown> {
  r.engine.start(person);
  await r.engine.advance();
  r.engine.acceptPlan({ actor: person, budgets: { s1: 1000 } });
  return r.engine.advance();
}
/** The earlier case's last published product, as the engine binds it into a firing's first commit (the baseline blob). */
function bindBaseline(r: Rig, previous: Product): void {
  const baseline = r.s.blobs.put(canonical(previous as unknown as Json));
  r.s.commit(() => [{ type: "trigger.fired", actor: ENGINE, payload: {
    id: "posture/weekly/2026-12-14T00:00:00.000Z", loop: "posture", trigger: "weekly", kind: "schedule", occurrence: "2026-12-14T00:00:00.000Z", at: "2026-12-14T00:00:00.000Z", mode: "wall",
    oncalendar: "weekly", previous: { case: "CASE-1", product_hash: "a".repeat(64) }, baseline, coalesced: 0,
  } }]);
}
const earlier = (hours: number, rows: number): Product => ({
  objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "",
  kind: "status-report", variant: "posture", period: { from: "2026-12-07T00:00:00.000Z", to: "2026-12-14T00:00:00.000Z" },
  metrics: [{ id: "proxy-hours", definition: "d", value: hours, previous: null, delta: null, explanation: "" }, { id: "proxy-rows", definition: "d", value: rows, previous: null, delta: null, explanation: "" }],
} as unknown as Product);
const explain = (id: string, text = "two more hours than the week before") => call("propose_explanations", { explanations: { [id]: text } });
const refusals = (r: Rig): string[] => ofType(r.s, "tool.returned").filter((e) => !e.payload.ok).map((e) => String(e.payload.summary));

test("a first-week status report: values from the kept cards in code, previous and delta null, no explanation needed, the status card and the draft in one commit", async () => {
  const r = make(status(), [calls(finding(["c1"]), ...FILL), OUT]);
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  const d = latestDraft(r.s.state)!;
  const p = d.product;
  expect(p).toMatchObject({ kind: "status-report", variant: "posture", period: { from: "2026-11-17T00:00:00.000Z", to: "2026-11-20T00:00:00.000Z" } });
  expect(p.metrics!.map((m) => [m.id, m.value, m.previous, m.delta, m.explanation])).toEqual([["proxy-hours", 66, null, null, ""], ["proxy-rows", 396, null, null, ""], ["wifi-hours", 72, null, null, ""]]);
  expect(p.metrics![2]!.members).toHaveLength(72);
  expect(p.metrics![2]!.members).toEqual([...p.metrics![2]!.members!].sort());
  expect(Object.hasOwn(p.metrics![0]!, "members")).toBe(false);
  expect(envelopeProblem(p)).toBeNull();
  // the status card names the draft it was computed for, and is written in the draft's own commit
  const card = Object.values(r.s.state.cards).find((c) => c.derived?.by === "status")!;
  expect(card.title).toBe("Status computed in code");
  const inputs = JSON.parse(r.s.blobs.text(card.derived!.inputs.blob)) as { draft: string; baseline: string | null; results: { pivot: string }[] };
  expect(inputs.draft).toBe(d.hash);
  expect(inputs.baseline).toBeNull();
  expect(inputs.results.map((x) => x.pivot).sort()).toEqual(["proxy_profile_hourly", "wifi_profile_hourly"]);
  const entries = r.s.entries();
  const made = entries.find((e) => e.type === "card.created" && e.payload.card.id === card.id)!;
  const drafted = entries.find((e) => e.type === "draft.revised")!;
  expect(drafted.seq).toBe(made.seq + 1);
  expect(drafted.ts).toBe(made.ts);
});

test("a second week: previous is the baseline's value, delta is computed in code, and the analyst explains each change", async () => {
  const r = make(status(), [calls(finding(["c1"]), ...FILL, explain("proxy-hours"), explain("proxy-rows", "more rows"), explain("wifi-hours", "steady")), OUT], (x) => bindBaseline(x, earlier(60, 400)));
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  const p = latestDraft(r.s.state)!.product;
  expect(p.metrics!.map((m) => [m.id, m.value, m.previous, m.delta])).toEqual([["proxy-hours", 66, 60, 6], ["proxy-rows", 396, 400, -4], ["wifi-hours", 72, null, null]]);
  expect(p.metrics![0]!.explanation).toBe("two more hours than the week before");
  expect(Object.values(r.s.state.cards).find((c) => c.derived?.by === "status")).toBeDefined();
  const inputs = JSON.parse(r.s.blobs.text(Object.values(r.s.state.cards).find((c) => c.derived?.by === "status")!.derived!.inputs.blob)) as { baseline: string };
  expect(inputs.baseline).toBe(r.s.state.trigger!.fired!.baseline!.blob);
});

test("a change with no explanation is not a draft: the analyst is asked for it; an explanation naming no metric, and a number of the analyst's, are refused", async () => {
  const r = make(status(), [
    calls(finding(["c1"]), ...FILL, explain("proxy-hours")),
    OUT,
    calls(call("propose_explanations", { explanations: { nope: "x" } }), call("propose_explanations", { explanations: { "proxy-rows": "x" }, values: { "proxy-rows": 5 } }), explain("proxy-rows"), explain("wifi-hours")),
    OUT,
  ], (x) => bindBaseline(x, earlier(60, 400)));
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  expect(refusals(r).some((x) => x.includes("nope is not a metric of this report"))).toBe(true);
  expect(refusals(r).some((x) => x.includes("invalid arguments"))).toBe(true);
  expect(latestDraft(r.s.state)!.product.metrics!.map((m) => m.value)).toEqual([66, 396, 72]);
});

test("a sitrep: as_of is the draft entry's own time, set by code; an as_of of the analyst's is refused", async () => {
  const warn = call("propose_warning", {
    variant: "warning", level: "warn", horizon_hours: 24, indicators: [{ id: "rule-family-a", hit: true, cites: ["c1"] }],
    scope: [{ role: "affected", type: "host", value: "ws-7.example", cites: ["c1"] }],
  });
  const r = make(sitrep(), [calls(finding(["c1"]), ...FILL, { ...warn, args: { ...warn.args, as_of: "2026-01-01T00:00:00.000Z" } }, warn), OUT]);
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  expect(refusals(r).some((x) => x.includes("invalid arguments"))).toBe(true);
  const d = latestDraft(r.s.state)!;
  const entry = r.s.entries().find((e) => e.type === "draft.revised" && e.payload.draft.hash === d.hash)!;
  expect(d.product).toMatchObject({ kind: "sitrep", variant: "warning", horizon: { hours: 24 }, state: { level: "warn" } });
  expect(d.product.as_of).toBe(entry.ts);
  expect(envelopeProblem(d.product, null, null, { as_of: entry.ts })).toBeNull();
});

test("a sitrep warning at level clear, with no hit, or with no scope is refused by the tool with the sentence", async () => {
  const ok = { variant: "warning", level: "warn", horizon_hours: 24, indicators: [{ id: "i", hit: true, cites: ["c1"] }], scope: [{ role: "affected", type: "host", value: "ws-7.example", cites: ["c1"] }] };
  const r = make(sitrep(), [calls(finding(["c1"]), ...FILL,
    call("propose_warning", { ...ok, level: "clear" } as never), call("propose_warning", { ...ok, indicators: [{ id: "i", hit: false, cites: ["c1"] }] } as never), call("propose_warning", { ...ok, scope: [] } as never), call("propose_warning", ok as never)), OUT]);
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  const said = refusals(r).join("\n");
  expect(said).toContain("a warning's level is warn");
  expect(said).toContain("at least one indicator that hit");
  expect(said).toContain("at least one entity in its scope");
});

test("a result at its row limit is never counted: a pivot that returned the most rows it may stalls the draft with the sentence", async () => {
  const small = makeRoot({ limit: 5 });
  try {
    const base = healthPipeline(small.root);
    const path = join(small.root, "stages", "assemble.yaml");
    const sample = parseManifestFile(path, new Uint8Array(readFileSync(path))).body as Record<string, Json>;
    const made = stageFrom({ ...sample, order: 4, on_pass: null, on_fail: null, product: "status-report", variant: "posture", metrics: METRICS, tools: [...TOOLS, "propose_explanations"] }, H64, "Assemble", true);
    if (typeof made === "string") throw new Error(made);
    const pipeline = { ...base, stages: [...base.stages.filter((s) => s.role !== "compare").map((s) => (s.role === "research" ? { ...s, on_pass: "assemble" } : s)), made as StageManifest] };
    const r = rig(small.root, { pipeline });
    open.push(r);
    const scripted = new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns: [...RESEARCH, ...[calls(finding(["c1"]), ...FILL), OUT].map((reply) => ({ actor: "analyst", reply }))] }] });
    const deps = { ...r.deps, providers: new Providers([scripted]) };
    const engine = new Engine(r.s, deps);
    engine.start(person);
    await engine.advance();
    engine.acceptPlan({ actor: person, budgets: { s1: 1000 } });
    await engine.advance();
    expect(r.s.state.drafts).toHaveLength(0);
    expect(ofType(r.s, "run.paused").map((e) => e.payload.reason)).toEqual([expect.stringMatching(/holds 5 rows, its row limit, so a count over it would be short/)]);
  } finally {
    small.close();
  }
});
