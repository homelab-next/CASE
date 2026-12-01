// Slice 21, Task 4 (C7): a conformance-report Assemble is made from a criterion card as well as a compare card. Code copies the card's items into the report, measured, each with
// its control and (a waived deviation) the entry; the analyst states no item and the report's variant is `controls`; coverage counts controls. Synthetic values only.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Json } from "../../../src/core/canonical";
import { sha256Hex } from "../../../src/core/hash";
import { envelopeProblem } from "../../../src/core/envelope";
import { keyOf, versionOf } from "../../../src/core/register";
import type { Snapshot } from "../../../src/core/register";
import { latestDraft } from "../../../src/core/state";
import { Providers } from "../../../src/agents/providers";
import { ScriptedProvider } from "../../../src/agents/providers/scripted";
import type { ScriptReply } from "../../../src/agents/providers/scripted";
import { parseManifestFile } from "../../../src/modules/manifests";
import { rootComponents } from "../../../src/pipeline/components";
import { Engine } from "../../../src/pipeline/engine";
import { stageFrom } from "../../../src/pipeline/manifests";
import type { Pipeline, StageManifest } from "../../../src/pipeline/manifests";
import { GAP, HOLE, healthPipeline, makeRoot, person, rig } from "./rig";
import type { Rig } from "./rig";

let root: ReturnType<typeof makeRoot>;
const open: Rig[] = [];
beforeAll(() => { root = makeRoot(); });
afterAll(() => root.close());
afterEach(() => { for (const r of open.splice(0)) { try { expect(r.s.state.skipped).toEqual([]); } finally { r.close(); } } });

const H64 = "0".repeat(64);
const say = (x: unknown): ScriptReply => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, Json>): { tool: string; args: Record<string, Json> } => ({ tool, args: { why: "w", ...args } });
const FILL = ["summary", "gaps_and_limits", "alternatives", "assessment"].map((x) => call("propose_narrative", { section: x, text: "explained", cites: [] }));
const OUT = say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["the profile results are complete"], note: "n" });
const RESEARCH = ["g1", "g2"].map((g) => ({ actor: `researcher-${g}`, reply: say({ outcome: "answered", found: [], note: `profiled ${g}` }) }));
const CONTROLS = {
  kind: "controls", id: "stack-controls", title: "Stack controls", version: 1,
  controls: [
    { id: "c-proxy-up", title: "Proxy logs flow", owner_seat: "security-manager", severity: "high", test: GAP("proxy") },
    { id: "c-wifi-up", title: "Wireless logs flow", owner_seat: "security-manager", severity: "medium", test: GAP("wifi") },
  ],
};
const TEXT = JSON.stringify(CONTROLS);
const manifest = { kind: "controls", id: "stack-controls", title: "Stack controls", hash: sha256Hex(new TextEncoder().encode(TEXT)), root: "", path: "controls.yaml", dir: "", body: CONTROLS, text: TEXT };
const key = keyOf({ control: "c-proxy-up", entities: ["proxy"] });
const snap: Snapshot = { format: 1, entries: [{
  id: `exceptions/${key}/1`, register: "exceptions", key, n: 1, op: "grant",
  body: { subject: { control: "c-proxy-up", entities: ["proxy"] }, owner: ["ao"], reason: "a known outage", expiry: "2030-01-01T00:00:00.000Z", conditions: [], at: "2026-11-01T00:00:00.000Z" },
}] };

function make(tools: string[] = ["list_cards", "read_card", "propose_assessment", "propose_narrative"]): Rig & { sent: string[] } {
  const base = healthPipeline(root.root);
  const criterion = stageFrom({ kind: "stage", id: "criterion", title: "Criterion", order: 3, runs: "script", role: "criterion", on_pass: "assemble", on_fail: null, criterion: { controls: "stack-controls" } }, H64, "Criterion", true) as StageManifest;
  const path = join(root.root, "stages", "assemble.yaml");
  const sample = parseManifestFile(path, new Uint8Array(readFileSync(path))).body as Record<string, Json>;
  const assemble = stageFrom({ ...sample, order: 4, on_pass: null, on_fail: null, product: "conformance-report", tools }, H64, "Assemble", true) as StageManifest;
  const pipeline: Pipeline = { ...base, stages: [base.stages[0]!, { ...base.stages[1]!, on_pass: "criterion" }, criterion, assemble], register_reads: ["exceptions"] };
  const r = rig(root.root, { pipeline });
  open.push(r);
  const comps = rootComponents(r.deps.registry);
  r.deps.components = { get: (s: string, kind: string, id: string) => (kind === "controls" && id === "stack-controls" ? (manifest as never) : comps.get(s, kind, id)), items: () => comps.items() };
  r.deps.registers = { version: () => ({ version: versionOf(snap), head: { seq: 2, hash: "b".repeat(64) }, snapshot: snap }) };
  const card = "{{card:Controls tested in code}}";
  const analyst: ScriptReply[] = [
    { tool_calls: [call("list_cards", {})] },
    { tool_calls: [call("propose_assessment", { claim: "the proxy control deviates and is waived", likelihood: "likely", confidence: "high", confidence_basis: "the criterion card", cites: [card], assumptions: [], reasoning: "measured" }), ...FILL.map((c) => ({ ...c, args: { ...c.args, cites: [card] } }))] },
    OUT,
  ];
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

test("a conformance-report Assemble after a criterion stage copies its items in code: measured, each with its control, a waived deviation still deviate with its entry", async () => {
  const r = make();
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  const p = latestDraft(r.s.state)!.product;
  expect(envelopeProblem(p)).toBeNull();
  expect(p).toMatchObject({ kind: "conformance-report", variant: "controls", coverage: { checked: 2, in_scope: 2 }, method: "criterion: gap" });
  const proxy = p.items!.filter((i) => i.control === "c-proxy-up");
  expect(proxy.map((i) => [i.entity, i.verdict, i.basis, i.interval?.from, i.interval?.to, i.waived])).toEqual([["proxy", "deviate", "measured", HOLE.from, HOLE.to, { entry: `exceptions/${key}/1`, expiry: "2030-01-01T00:00:00.000Z" }]]);
  expect(p.items!.filter((i) => i.control === "c-wifi-up").map((i) => [i.verdict, i.basis, i.waived])).toEqual([["conform", "measured", undefined]]);
  expect(p.items!.every((i) => i.basis === "measured" && i.control !== undefined)).toBe(true);
  const card = Object.values(r.s.state.cards).find((c) => c.derived?.by === "criterion")!;
  for (const i of p.items!) expect(i.cites.at(-1)).toBe(card.id);
  // the analyst is told it states no item and no verdict
  expect(r.sent[0]).toContain("controls");
  expect(r.sent[0]).toContain(card.id);
  expect(r.sent[0]).not.toContain("propose_item");
});
