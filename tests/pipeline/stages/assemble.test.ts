// Assemble of both kinds (slice 16): a conformance-report stage after Compare copies the compare card's items into the draft in code, and
// the analyst adds stated items with propose_item; the analyst is told which items it may state only in such a stage.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Json } from "../../../src/core/canonical";
import { latestDraft } from "../../../src/core/state";
import { envelopeProblem } from "../../../src/core/envelope";
import { Providers } from "../../../src/agents/providers";
import { ScriptedProvider } from "../../../src/agents/providers/scripted";
import type { ScriptReply } from "../../../src/agents/providers/scripted";
import { parseManifestFile } from "../../../src/modules/manifests";
import { Engine } from "../../../src/pipeline/engine";
import { stageFrom } from "../../../src/pipeline/manifests";
import type { Pipeline, StageManifest } from "../../../src/pipeline/manifests";
import { GAP, healthPipeline, makeRoot, ofType, person, rig } from "./rig";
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
const finding = (cites: string[]) => call("propose_assessment", { claim: "the sources were profiled", likelihood: "likely", confidence: "high", confidence_basis: "the compare card", cites, assumptions: [], reasoning: "measured" });
const OUT = say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["the profile results are complete"], note: "n" });
const RESEARCH = ["g1", "g2"].map((g) => ({ actor: `researcher-${g}`, reply: say({ outcome: "answered", found: [], note: `profiled ${g}` }) }));

/** The health pipeline with an Assemble stage after Compare: the sample's, with `over` (its kind, its tools). */
function pipelineWith(over: Record<string, Json>, compare: Record<string, Json> = {}): Pipeline {
  const base = healthPipeline(root.root, { compare: { on_pass: "assemble", ...compare } });
  const path = join(root.root, "stages", "assemble.yaml");
  const sample = parseManifestFile(path, new Uint8Array(readFileSync(path))).body as Record<string, Json>;
  const made = stageFrom({ ...sample, order: 4, on_pass: null, on_fail: null, ...over }, H64, "Assemble", true);
  if (typeof made === "string") throw new Error(made);
  return { ...base, stages: [...base.stages, made as StageManifest] };
}

/** A rig on `pipeline` whose analyst answers `analyst`; the request texts the analyst was sent are kept. */
function make(pipeline: Pipeline, analyst: ScriptReply[]): Rig & { sent: string[] } {
  const r = rig(root.root, { pipeline });
  open.push(r);
  const scripted = new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns: [...RESEARCH, ...analyst.map((reply) => ({ actor: "analyst", reply }))] }] });
  const sent: string[] = [];
  const real = scripted.turn.bind(scripted);
  scripted.turn = async (req) => { if (req.key === "analyst") sent.push(JSON.stringify(req.messages)); return real(req); };
  const deps = { ...r.deps, providers: new Providers([scripted]) };
  return { ...r, deps, engine: new Engine(r.s, deps), sent };
}
async function run(r: Rig): Promise<unknown> {
  r.engine.start(person);
  await r.engine.advance();
  r.engine.acceptPlan({ actor: person, budgets: { s1: 1000 } });
  return r.engine.advance();
}

test("a conformance-report Assemble copies the compare card's items in code and adds the analyst's stated items; a clashing one is refused", async () => {
  const pipeline = pipelineWith({ product: "conformance-report", tools: ["list_cards", "read_card", "propose_assessment", "propose_narrative", "propose_item"] }, { compare: { rules: [GAP("proxy"), GAP("wifi")], declared: true, variant: "source-health" } });
  const r = make(pipeline, [
    calls(
      finding(["c3"]), ...FILL,
      call("propose_item", { entity: "wifi", cause: "gap", check: "rows each hour", observed: "a quiet hour", verdict: "deviate", cites: ["c2"] }),
      call("propose_item", { entity: "dhcp", cause: "random-mac", check: "one MAC per device", observed: "a new MAC each day", verdict: "deviate", cites: ["c2"] }),
    ),
    OUT,
  ]);
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  const compare = r.s.state.cards.c3!;
  expect(compare.derived?.by).toBe("compare");
  const p = latestDraft(r.s.state)!.product;
  expect(envelopeProblem(p)).toBeNull();
  expect(p).toMatchObject({ kind: "conformance-report", variant: "source-health", coverage: { checked: 2, in_scope: 2 }, method: "compare: gap" });
  // the measured items are the card's rows, cited by the card too; the analyst's item is stated; wifi's conform could not be turned into a deviate
  const col = (row: Json[], c: string): Json => row[compare.columns.indexOf(c)]!;
  const measured = p.items!.filter((i) => i.basis !== "stated");
  expect(measured.map((i): Json[] => [i.entity, i.cause, i.verdict, i.observed, i.interval?.from ?? null])).toEqual(compare.rows.map((row): Json[] => [col(row, "entity"), col(row, "cause"), col(row, "verdict"), col(row, "observed"), col(row, "from")]));
  for (const i of measured) expect(i.cites.at(-1)).toBe("c3");
  expect(p.items!.filter((i) => i.basis === "stated").map((i) => `${i.entity}|${i.cause}`)).toEqual(["dhcp|random-mac"]);
  const refused = ofType(r.s, "tool.returned").filter((e) => !e.payload.ok);
  expect(refused.map((e) => e.payload.summary)).toEqual([expect.stringContaining("a measured item holds wifi|gap with the verdict conform")]);
  // the analyst was told what it may state
  expect(r.sent[0]).toContain("propose_item");
  expect(r.sent[0]).toContain("c3");
  expect(p.marking).toBe("TLP:AMBER");
});

test("an assessment Assemble that lists propose_facts is told so and states them; one that does not is sent today's task", async () => {
  const tools = ["list_cards", "read_card", "propose_assessment", "propose_narrative"];
  const withFacts = make(pipelineWith({ tools: [...tools, "propose_facts"] }), [
    calls(finding(["c3"]), ...FILL, call("propose_facts", { verdict: "undetermined", entities: [{ role: "context", type: "source", value: "proxy", cites: ["c1"] }], cites: ["c3"] })), OUT,
  ]);
  expect(await run(withFacts)).toMatchObject({ status: "finished", outcome: "completed" });
  const p = latestDraft(withFacts.s.state)!.product;
  expect(p.verdict).toBe("undetermined");
  expect(p.entities).toEqual([{ role: "context", type: "source", value: "proxy", cites: ["c1"] }]);
  expect(Object.hasOwn(p, "kind")).toBe(false);
  expect(withFacts.sent[0]).toContain("propose_facts");

  const plain = make(pipelineWith({ tools }), [calls(finding(["c3"]), ...FILL), OUT]);
  expect(await run(plain)).toMatchObject({ status: "finished", outcome: "completed" });
  const q = latestDraft(plain.s.state)!.product;
  for (const k of ["verdict", "entities", "window", "kind", "items"]) expect(Object.hasOwn(q, k)).toBe(false);
  expect(plain.sent[0]).not.toContain("propose_facts");
  expect(plain.sent[0]).not.toContain("propose_item");
});

test("a conformance-report Assemble with no compare card stalls with the sentence", async () => {
  const base = pipelineWith({ product: "conformance-report", tools: ["propose_assessment", "propose_narrative", "propose_item"] });
  // no Compare stage: Research goes straight to Assemble
  const stages = base.stages.filter((s) => s.role !== "compare").map((s) => (s.role === "research" ? { ...s, on_pass: "assemble" } : s));
  const r = make({ ...base, stages }, []);
  await run(r);
  expect(ofType(r.s, "run.paused").map((e) => e.payload.reason)).toEqual([expect.stringContaining("there is no compare card")]);
});

// ---------- slice 19: an action request and an after-action ----------
const AR_TOOLS = ["list_cards", "read_card", "propose_assessment", "propose_narrative", "propose_action"];
const AA_TOOLS = ["list_cards", "read_card", "propose_assessment", "propose_narrative", "propose_after_action"];
const arCall = call("propose_action", {
  variant: "block", changes: [{ target: "198.51.100.7", action: "block egress", reason: "beacon" }], fix_by: "2026-12-15", rollback: "remove the rule", verify_plan: "check the log",
  affected: [{ role: "affected", type: "host", value: "ws-0001", cites: ["c1"] }],
});
const aaCall = (owner: string) => call("propose_after_action", {
  objectives: ["contain it"], went_well: ["the alert fired"], to_change: [{ type: "detection", summary: "alert earlier", owner, cites: ["c1"] }],
});

test("an action-request Assemble drafts an action request with propose_action and tells the analyst so", async () => {
  const r = make(pipelineWith({ product: "action-request", tools: AR_TOOLS }), [calls(finding(["c1"]), ...FILL, arCall), OUT]);
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  const p = latestDraft(r.s.state)!.product;
  expect(p).toMatchObject({ kind: "action-request", variant: "block", fix_by: "2026-12-15" });
  expect(envelopeProblem(p)).toBeNull();
  expect(r.sent[0]).toContain("propose_action");
  expect(r.sent[0]).toContain("no script");
});

test("an after-action Assemble drafts an after-action; an owner that is not a seat kind of the roles index is refused, and the draft stalls for want of one", async () => {
  const ok = make(pipelineWith({ product: "after-action", tools: AA_TOOLS }), [calls(finding(["c1"]), ...FILL, aaCall("infrastructure-engineer")), OUT]);
  expect(await run(ok)).toMatchObject({ status: "finished", outcome: "completed" });
  expect(latestDraft(ok.s.state)!.product).toMatchObject({ kind: "after-action", variant: "incident", to_change: [{ owner: "infrastructure-engineer" }] });
  expect(ok.sent[0]).toContain("propose_after_action");
  const bad = make(pipelineWith({ product: "after-action", tools: AA_TOOLS }), [calls(finding(["c1"]), ...FILL, aaCall("wizard")), OUT, calls(aaCall("wizard")), OUT, calls(aaCall("wizard")), OUT]);
  await run(bad);
  expect(latestDraft(bad.s.state)).toBeNull();
});
