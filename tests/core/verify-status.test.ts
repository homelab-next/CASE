// Slice 20, Task 4: verify recomputes every status report from its status card's recorded inputs and the stored result blobs, and every sitrep's as_of from
// its own entry. Each lie is a re-chained copy (every hash recomputed, the draft's own hash too), so the chain is intact and only the status check can name it.
// What no ledger alone proves: a rewrite that changes the stored result blobs, the status card and the draft together with a consistent story.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { StatusInputs } from "../../src/core/status";
import type { Card, Entry, Product } from "../../src/core/types";
import { statusLines, verifyLedger, verifyStatus } from "../../src/core/verify";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { ScriptReply } from "../../src/agents/providers/scripted";
import { parseManifestFile } from "../../src/modules/manifests";
import { Engine } from "../../src/pipeline/engine";
import { stageFrom } from "../../src/pipeline/manifests";
import type { Pipeline, StageManifest } from "../../src/pipeline/manifests";
import { readEntries, rewrite } from "../helpers/signed-case";
import { ENGINE, healthPipeline, makeRoot, person, rig } from "../pipeline/stages/rig";
import type { Rig } from "../pipeline/stages/rig";

const H64 = "0".repeat(64);
const say = (x: unknown): ScriptReply => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, Json>): { tool: string; args: Record<string, Json> } => ({ tool, args: { why: "w", ...args } });
const calls = (...c: { tool: string; args: Record<string, Json> }[]): ScriptReply => ({ tool_calls: c });
const FILL = ["summary", "gaps_and_limits", "alternatives", "assessment"].map((x) => call("propose_narrative", { section: x, text: "stated", cites: [] }));
const finding = call("propose_assessment", { claim: "the sources were profiled", likelihood: "likely", confidence: "high", confidence_basis: "the result cards", cites: ["c1"], assumptions: [], reasoning: "measured" });
const OUT = say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["a"], note: "n" });
const RESEARCH = ["g1", "g2"].map((g) => ({ actor: `researcher-${g}`, reply: say({ outcome: "answered", found: [], note: `profiled ${g}` }) }));
const METRICS: Json[] = [
  { id: "proxy-hours", definition: "Hours the proxy logged", from: { pivot: "proxy_profile_hourly", agg: "count" } },
  { id: "wifi-hours", definition: "Hours the wireless logged", from: { pivot: "wifi_profile_hourly", agg: "count" }, members: "hour" },
];

let root: ReturnType<typeof makeRoot>;
let tmp: string;
let honestSt: string;
let honestSr: string;

function pipelineWith(over: Record<string, Json>): Pipeline {
  const base = healthPipeline(root.root);
  const path = join(root.root, "stages", "assemble.yaml");
  const sample = parseManifestFile(path, new Uint8Array(readFileSync(path))).body as Record<string, Json>;
  const made = stageFrom({ ...sample, order: 4, on_pass: null, on_fail: null, ...over }, H64, "Assemble", true);
  if (typeof made === "string") throw new Error(made);
  return { ...base, stages: [...base.stages.filter((s) => s.role !== "compare").map((s) => (s.role === "research" ? { ...s, on_pass: "assemble" } : s)), made as StageManifest] };
}
/** Runs a case to its draft and copies the case folder out (the workbench closed), returning the copy. */
async function honest(pipeline: Pipeline, analyst: ScriptReply[], before: (r: Rig) => void, name: string): Promise<string> {
  const r = rig(root.root, { pipeline });
  try {
    before(r);
    const scripted = new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns: [...RESEARCH, ...analyst.map((reply) => ({ actor: "analyst", reply }))] }] });
    const deps = { ...r.deps, providers: new Providers([scripted]) };
    const engine = new Engine(r.s, deps);
    engine.start(person);
    await engine.advance();
    engine.acceptPlan({ actor: person, budgets: { s1: 1000 } });
    await engine.advance();
    expect(r.s.state.drafts).toHaveLength(1);
    const dir = r.s.dir;
    r.wb.close();
    const out = join(tmp, name);
    cpSync(dir, out, { recursive: true });
    return out;
  } finally {
    r.close();
  }
}
const earlier = { objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "",
  kind: "status-report", variant: "posture", period: { from: "2026-12-07T00:00:00.000Z", to: "2026-12-14T00:00:00.000Z" },
  metrics: [{ id: "proxy-hours", definition: "d", value: 60, previous: null, delta: null, explanation: "" }] };

beforeAll(async () => {
  root = makeRoot();
  tmp = mkdtempSync(join(tmpdir(), "verify-status-"));
  honestSt = await honest(
    pipelineWith({ product: "status-report", variant: "posture", metrics: METRICS, tools: ["list_cards", "read_card", "propose_assessment", "propose_narrative", "propose_explanations"] }),
    [calls(finding, ...FILL, call("propose_explanations", { explanations: { "proxy-hours": "six more hours" } })), OUT],
    (r) => {
      const baseline = r.s.blobs.put(canonical(earlier as unknown as Json));
      r.s.commit(() => [{ type: "trigger.fired", actor: ENGINE, payload: { id: "posture/weekly/2026-12-14T00:00:00.000Z", loop: "posture", trigger: "weekly", kind: "schedule", occurrence: "2026-12-14T00:00:00.000Z", at: "2026-12-14T00:00:00.000Z", mode: "wall", oncalendar: "weekly", previous: { case: "CASE-1", product_hash: "a".repeat(64) }, baseline, coalesced: 0 } }]);
    }, "st");
  honestSr = await honest(
    pipelineWith({ product: "sitrep", tools: ["list_cards", "read_card", "propose_assessment", "propose_narrative", "propose_warning"] }),
    [calls(finding, ...FILL, call("propose_warning", { variant: "warning", level: "warn", horizon_hours: 24, indicators: [{ id: "i1", hit: true, cites: ["c1"] }], scope: [{ role: "affected", type: "host", value: "ws-7.example", cites: ["c1"] }] })), OUT],
    () => {}, "sr");
});
afterAll(() => { root.close(); rmSync(tmp, { recursive: true, force: true }); });

let n = 0;
const copy = (from: string): string => { const d = join(tmp, `c${n++}`); cpSync(from, d, { recursive: true }); return d; };
const entries = (d: string): Entry[] => readEntries(d);
const edit = (d: string, f: (xs: Entry[]) => void): void => rewrite(d, (xs) => { f(xs); return xs; });
const broken = (d: string): string => {
  expect(verifyLedger(join(d, "ledger.sqlite"), join(d, "blobs")).ok).toBe(true); // the chain verifies: only the status check can see the lie
  const r = verifyStatus(d);
  expect(r.ok).toBe(false);
  return r.problems.join("\n");
};
const draftOf = (xs: Entry[]): Entry & { type: "draft.revised" } => xs.find((e) => e.type === "draft.revised") as never;
/** Sets the product of the draft and recomputes its hash (and the status card's recorded one, when `inputs` says so), as a forger who knows the format would. */
function setProduct(d: string, xs: Entry[], f: (p: Product) => void, rebind = false): void {
  const e = draftOf(xs);
  const draft = (e.payload as unknown as { draft: { hash: string; product: Product } }).draft;
  f(draft.product);
  draft.hash = sha256Hex(canonical(draft.product as unknown as Json));
  if (rebind) editInputs(d, xs, (i) => { i.draft = draft.hash; });
}
const statusCard = (xs: Entry[]): Entry => xs.find((e) => e.type === "card.created" && (e.payload as unknown as { card: Card }).card.derived?.by === "status")!;
function editInputs(d: string, xs: Entry[], f: (i: StatusInputs) => void): void {
  const card = (statusCard(xs).payload as unknown as { card: Card }).card;
  const store = new BlobStore(join(d, "blobs"));
  const inputs = JSON.parse(new TextDecoder().decode(store.get(card.derived!.inputs.blob))) as StatusInputs;
  f(inputs);
  card.derived!.inputs = store.put(canonical(inputs as unknown as Json));
}

test("an honest second-week status report is clean: one line, the numbers recomputed from the stored results and the baseline", () => {
  const r = verifyStatus(honestSt);
  expect(r).toEqual({ ok: true, drafts: 1, problems: [] });
  expect(statusLines(r)).toEqual(["status: ok, 1 draft recomputed"]);
  const p = (draftOf(entries(honestSt)).payload as unknown as { draft: { product: Product } }).draft.product;
  expect(p.metrics!.map((m) => [m.id, m.value, m.previous, m.delta])).toEqual([["proxy-hours", 66, 60, 6], ["wifi-hours", 72, null, null]]);
  expect(verifyStatus(honestSr)).toEqual({ ok: true, drafts: 1, problems: [] });
  expect(statusLines({ ok: true, drafts: 0, problems: [] })).toEqual([]);
});

test("FORGERY 1: a published status report whose value was edited (the draft's hash recomputed): no status card records the edited draft", () => {
  const d = copy(honestSt);
  edit(d, (xs) => setProduct(d, xs, (p) => { p.metrics![0]!.value = 99; p.metrics![0]!.delta = 39; }));
  expect(broken(d)).toContain("no status card records what its numbers were computed from");
  expect(statusLines(verifyStatus(d))[0]).toStartWith("status: BROKEN: draft 1: ");
});

test("FORGERY 1b: the same edit with the status card's recorded draft hash rebound too: the recomputation names the value", () => {
  const d = copy(honestSt);
  edit(d, (xs) => setProduct(d, xs, (p) => { p.metrics![0]!.value = 99; p.metrics![0]!.delta = 39; }, true));
  expect(broken(d)).toContain("metric proxy-hours's value is 99, the cards give 66");
});

test("FORGERY 2: a previous that is not the baseline's (delta made consistent)", () => {
  const d = copy(honestSt);
  edit(d, (xs) => setProduct(d, xs, (p) => { p.metrics![0]!.previous = 30; p.metrics![0]!.delta = 36; }, true));
  expect(broken(d)).toContain("metric proxy-hours's previous is 30, the baseline's is 60");
});

test("FORGERY 3: the status card's rows edited to match a lie", () => {
  const d = copy(honestSt);
  edit(d, (xs) => { const c = (statusCard(xs).payload as unknown as { card: Card }).card; c.rows[0]![1] = 99; });
  expect(broken(d)).toContain("its status card's rows are not the recomputed metrics");
});

test("FORGERY 4: a kept result card left out of the inputs (the metric would count fewer)", () => {
  const d = copy(honestSt);
  edit(d, (xs) => editInputs(d, xs, (i) => { i.results = i.results.filter((r) => r.pivot !== "wifi_profile_hourly"); }));
  expect(broken(d)).toMatch(/was kept, but is not among the results its numbers were computed from/);
});

test("FORGERY 5: the metric spec changed in the inputs (a count made a sum: the recomputation gives another number than the draft states)", () => {
  const d = copy(honestSt);
  edit(d, (xs) => editInputs(d, xs, (i) => { i.metrics[0] = { ...i.metrics[0]!, from: { pivot: "proxy_profile_hourly", agg: "sum", field: "row_count" } }; }));
  expect(broken(d)).toContain("metric proxy-hours's value is 66, the cards give 396");
});

test("FORGERY 6: the baseline the status card records is not the one the firing bound", () => {
  const d = copy(honestSt);
  edit(d, (xs) => editInputs(d, xs, (i) => { i.baseline = null; }));
  expect(broken(d)).toContain("its status card records the baseline none, the case's firing bound");
});

test("FORGERY 7: the status card removed (the draft keeps the numbers)", () => {
  const d = copy(honestSt);
  rewrite(d, (xs) => xs.filter((e) => e !== undefined && !(e.type === "card.created" && (e.payload as unknown as { card: Card }).card.derived?.by === "status")));
  expect(broken(d)).toContain("no status card records what its numbers were computed from");
});

test("FORGERY 8: a published sitrep whose as_of was moved earlier than its own draft entry (inflating its lead)", () => {
  const d = copy(honestSr);
  const entry = draftOf(entries(d));
  expect(entry.payload.draft.product.as_of).toBe(entry.ts);
  edit(d, (xs) => setProduct(d, xs, (p) => { p.as_of = new Date(Date.parse(p.as_of!) - 36 * 3_600_000).toISOString(); }));
  expect(broken(d)).toContain(`its as_of ${new Date(Date.parse(entry.ts) - 36 * 3_600_000).toISOString()} is not the time of its own entry, ${entry.ts}`);
});

test("FORGERY 9: a sitrep's as_of moved later than its own entry", () => {
  const d = copy(honestSr);
  edit(d, (xs) => setProduct(d, xs, (p) => { p.as_of = new Date(Date.parse(p.as_of!) + 3_600_000).toISOString(); }));
  expect(broken(d)).toContain("is not the time of its own entry");
});

test("a person's edit of a status report that only changes an explanation verifies; one that changes a number is named", () => {
  const edited = (f: (p: Product) => void): string => {
    const d = copy(honestSt);
    // the person's edit is a later draft entry by a human, holding the agent's product with their change
    rewrite(d, (xs) => {
      const e = xs.find((x) => x.type === "draft.revised") as Entry & { type: "draft.revised" };
      const draft = structuredClone((e.payload as unknown as { draft: { n: number; hash: string; author: unknown; product: Product; reason: string } }).draft);
      f(draft.product);
      draft.n = 2;
      draft.author = { kind: "human", id: "analyst" };
      draft.reason = "edited by a person";
      draft.hash = sha256Hex(canonical(draft.product as unknown as Json));
      xs.push({ ...structuredClone(e), type: "draft.revised", actor: { kind: "human", id: "analyst" }, payload: { draft } } as Entry);
      return xs;
    });
    return d;
  };
  const fine = edited((p) => { p.metrics![0]!.explanation = "six more hours: the proxy was back"; });
  expect(verifyStatus(fine)).toMatchObject({ ok: true, drafts: 2 });
  const lie = edited((p) => { p.metrics![0]!.value = 99; p.metrics![0]!.delta = 39; });
  expect(verifyStatus(lie).problems.join("\n")).toContain("it is a person's edit whose numbers are not those of an earlier draft of an agent");
});
