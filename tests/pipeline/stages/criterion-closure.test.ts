// Slice 21, Task 3 step 4: the closure variant of the criterion stage (`criterion: { controls, closure: true }`) in a case a claim fired: it takes the claimed item from
// trigger.fired.register, reads its control and entities from the bound poam snapshot, re-tests the control over the case's own fresh window, in code, and writes one measured
// item `poam/<key>` per claim: conform (verified), deviate (a false closure) or unknown (never closes). verify recomputes the card and holds its claims to the firing and
// the snapshot. Synthetic values only (the fixture lake of the profile and compare tests).
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { sha256Hex } from "../../../src/core/hash";
import type { Json } from "../../../src/core/canonical";
import type { ClaimInput, CriterionInputs } from "../../../src/core/criterion";
import { keyOf, versionOf } from "../../../src/core/register";
import type { Snapshot } from "../../../src/core/register";
import type { FiredRegister } from "../../../src/core/trigger";
import type { Card } from "../../../src/core/types";
import { verifyCriterion } from "../../../src/core/verify";
import { rootComponents } from "../../../src/pipeline/components";
import { stageFrom } from "../../../src/pipeline/manifests";
import type { StageManifest } from "../../../src/pipeline/manifests";
import { forgeCriterion } from "../../helpers/criterion-forge";
import { GAP, healthPipeline, makeRoot, ofType, rig } from "./rig";
import type { Rig } from "./rig";

let root: ReturnType<typeof makeRoot>;
const open: Rig[] = [];
beforeAll(() => { root = makeRoot(); });
afterAll(() => root.close());
afterEach(() => { for (const r of open.splice(0)) { try { expect(r.s.state.skipped).toEqual([]); } finally { r.close(); } } });

const H64 = "0".repeat(64);
const CONTROLS = {
  kind: "controls", id: "stack-controls", title: "Stack controls", version: 1,
  controls: [
    { id: "c-proxy-up", title: "Proxy logs flow", owner_seat: "security-manager", severity: "high", test: GAP("proxy") },
    { id: "c-wifi-up", title: "Wireless logs flow", owner_seat: "security-manager", severity: "medium", test: GAP("wifi") },
  ],
};
const TEXT = JSON.stringify(CONTROLS);
const manifest = { kind: "controls", id: "stack-controls", title: "Stack controls", hash: sha256Hex(new TextEncoder().encode(TEXT)), root: "", path: "controls.yaml", dir: "", body: CONTROLS, text: TEXT };
const PROXY = { control: "c-proxy-up", entities: ["proxy"] };
const WIFI = { control: "c-wifi-up", entities: ["wifi"] };
const item = (s: { control: string; entities: string[] }, op: "open" | "reject" = "open") => {
  const key = keyOf(s);
  return { id: `poam/${key}/${op === "open" ? 1 : 2}`, register: "poam" as const, key, n: op === "open" ? 1 : 2, op, body: { subject: s, owner: ["security-manager"], reason: "r", expiry: "2026-12-20T00:00:00.000Z", conditions: [], at: "2026-11-01T00:00:00.000Z" } };
};
const snapshot = (...e: ReturnType<typeof item>[]): Snapshot => ({ format: 1, entries: e as never });
const fired = (s: { control: string; entities: string[] }, over: Partial<FiredRegister> = {}): FiredRegister => {
  const made = { register: "poam", key: keyOf(s), n: 1, reason: "claim", source_case: "CASE-9", subject: s, claimed_by: { person: "analyst" }, ...over } as FiredRegister;
  if (made.claimed_by === undefined) delete (made as { claimed_by?: unknown }).claimed_by;
  return made;
};

function make(over: { fire?: FiredRegister; snap?: Snapshot | null; closure?: boolean }): Rig {
  const base = healthPipeline(root.root);
  const spec: Record<string, Json> = over.closure === false ? { controls: "stack-controls" } : { controls: "stack-controls", closure: true };
  const criterion = stageFrom({ kind: "stage", id: "criterion", title: "Criterion", order: 3, runs: "script", role: "criterion", on_pass: null, on_fail: null, criterion: spec }, H64, "Criterion", true) as StageManifest;
  const research = { ...base.stages[1]!, on_pass: "criterion" };
  const snap = over.snap === undefined ? null : over.snap;
  const pipeline = { ...base, stages: [base.stages[0]!, research, criterion], ...(snap === null ? {} : { register_reads: ["poam" as const] }) };
  const r = rig(root.root, { pipeline, ...(over.fire === undefined ? {} : { fired: over.fire }) });
  open.push(r);
  const comps = rootComponents(r.deps.registry);
  r.deps.components = { get: (s: string, kind: string, id: string) => (kind === "controls" && id === "stack-controls" ? (manifest as never) : comps.get(s, kind, id)), items: () => comps.items() };
  if (snap !== null) r.deps.registers = { version: () => ({ version: versionOf(snap), head: { seq: 2, hash: "b".repeat(64) }, snapshot: snap }) };
  return r;
}
async function run(r: Rig) {
  r.engine.start({ kind: "system", id: "engine" });
  await r.engine.advance();
  r.engine.acceptPlan({ actor: { kind: "human", id: "analyst" }, budgets: { s1: 1000 } });
  return r.engine.advance();
}
const cardOf = (r: Rig): Card => ofType(r.s, "card.created").map((e) => e.payload.card).find((c) => c.derived?.by === "criterion")!;
const cell = (c: Card, row: Json[], col: string): Json => row[c.columns.indexOf(col)]!;
const inputsOf = (r: Rig, c: Card): CriterionInputs => JSON.parse(r.s.blobs.text(c.derived!.inputs.blob)) as CriterionInputs;

test("a claim whose control now conforms is a verified closure: one measured conform item poam/<key>, the claim recorded in the inputs", async () => {
  const r = make({ fire: fired(WIFI), snap: snapshot(item(WIFI)) });
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  const c = cardOf(r);
  expect(c.rows).toHaveLength(1);
  expect([cell(c, c.rows[0]!, "entity"), cell(c, c.rows[0]!, "verdict"), cell(c, c.rows[0]!, "basis"), cell(c, c.rows[0]!, "control"), cell(c, c.rows[0]!, "waived_entry")]).toEqual([`poam/${keyOf(WIFI)}`, "conform", "measured", "c-wifi-up", null]);
  const claim: ClaimInput = { key: keyOf(WIFI), entry: `poam/${keyOf(WIFI)}/1`, control: "c-wifi-up", entities: ["wifi"] };
  expect(inputsOf(r, c).claims).toEqual([claim]);
  expect(c.body).toMatch(/1 verified closed, 0 false closures, 0 unknown/);
  expect(verifyCriterion(r.s.dir)).toEqual({ ok: true, cards: 1, problem: null });
});

test("a claim whose control still deviates is a false closure: a measured deviate item that cites the evidence; an open item that was rejected before is read from the snapshot too", async () => {
  const r = make({ fire: fired(PROXY, { n: 2 }), snap: snapshot(item(PROXY, "reject")) });
  await run(r);
  const c = cardOf(r);
  expect([cell(c, c.rows[0]!, "verdict"), cell(c, c.rows[0]!, "basis")]).toEqual(["deviate", "measured"]);
  expect(String(cell(c, c.rows[0]!, "cites"))).not.toBe("");
  expect(c.body).toMatch(/0 verified closed, 1 false closures, 0 unknown/);
  expect(inputsOf(r, c).claims![0]!.entry).toBe(`poam/${keyOf(PROXY)}/2`);
  expect(verifyCriterion(r.s.dir)).toMatchObject({ ok: true });
});

test("a step left out is unknown and never closes", async () => {
  const r = make({ fire: fired(WIFI), snap: snapshot(item(WIFI)) });
  r.engine.start({ kind: "system", id: "engine" });
  await r.engine.advance();
  r.engine.acceptPlan({ actor: { kind: "human", id: "analyst" }, steps: ["s1"], budgets: { s1: 1000 } });
  const end = await r.engine.advance();
  void end;
  const c = cardOf(r);
  expect(cell(c, c.rows[0]!, "verdict")).toBe("unknown");
  expect(c.body).toMatch(/0 verified closed, 0 false closures, 1 unknown/);
});

test("the stage stalls with a sentence when it has no claim, the claim is not an open item of the bound snapshot, or the snapshot names another subject", async () => {
  const says = async (r: Rig, what: RegExp): Promise<void> => { expect(JSON.stringify(await run(r))).toMatch(what); expect(ofType(r.s, "card.created").some((e) => e.payload.card.derived?.by === "criterion")).toBe(false); };
  await says(make({ snap: snapshot(item(WIFI)) }), /was not fired by a claim/);
  await says(make({ fire: fired(WIFI, { reason: "expiry", claimed_by: undefined }), snap: snapshot(item(WIFI)) }), /was not fired by a claim/);
  await says(make({ fire: fired(WIFI) }), /reads no poam register/);
  await says(make({ fire: fired(WIFI), snap: snapshot(item(PROXY)) }), /is not an open item of the poam register this run was bound to/);
  const other = { ...item(WIFI), body: { ...item(WIFI).body, subject: { control: "c-wifi-up", entities: ["wifi", "extra"] } } };
  await says(make({ fire: fired(WIFI), snap: snapshot(other) }), /is about another subject/);
});

test("a closure stage in a case that was not fired by a claim is refused; a criterion stage without closure ignores a claim and tests every control as before", async () => {
  const r = make({ fire: fired(WIFI), snap: snapshot(item(WIFI)), closure: false });
  await run(r);
  const c = cardOf(r);
  expect(c.rows).toHaveLength(2);
  expect(inputsOf(r, c).claims).toBeUndefined();
  // a case fired by a claim with a card that re-tests none: verify names it
  expect(verifyCriterion(r.s.dir)).toMatchObject({ ok: false, problem: expect.stringMatching(/was fired by a claim and its criterion card re-tests none/) });
});

const FORGERIES: [string, (i: CriterionInputs) => CriterionInputs, RegExp][] = [
  ["the claim swapped for another item's", (i) => ({ ...i, claims: [{ key: keyOf(PROXY), entry: `poam/${keyOf(PROXY)}/1`, control: "c-proxy-up", entities: ["proxy"] }] }), /claims are not the item this case was fired for/],
  ["a second claim added", (i) => ({ ...i, claims: [...i.claims!, { key: keyOf(PROXY), entry: `poam/${keyOf(PROXY)}/1`, control: "c-proxy-up", entities: ["proxy"] }] }), /claims are not the item this case was fired for/],
  ["the claim's entry not in the bound snapshot", (i) => ({ ...i, claims: [{ ...i.claims![0]!, entry: `poam/${keyOf(WIFI)}/7` }] }), /is not an open item of the snapshot its run was bound to/],
  ["the claims dropped", (i) => { const { claims: _c, ...rest } = i; return rest as CriterionInputs; }, /was fired by a claim and its criterion card re-tests none/],
];
for (const [name, edit, why] of FORGERIES) {
  test(`closure forgery, hashes and rows recomputed: ${name}`, async () => {
    const r = make({ fire: fired(WIFI), snap: snapshot(item(WIFI)) });
    await run(r);
    forgeCriterion(r.s.dir, edit);
    const v = verifyCriterion(r.s.dir);
    expect(v.ok).toBe(false);
    expect(v.problem ?? "").toMatch(why);
  });
}

test("claims in a criterion card of a case no claim fired are named", async () => {
  const r = make({ snap: snapshot(item(WIFI)), closure: false });
  await run(r);
  expect(verifyCriterion(r.s.dir)).toMatchObject({ ok: true });
  forgeCriterion(r.s.dir, (i) => ({ ...i, claims: [{ key: keyOf(WIFI), entry: `poam/${keyOf(WIFI)}/1`, control: "c-wifi-up", entities: ["wifi"] }] }));
  expect(verifyCriterion(r.s.dir)).toMatchObject({ ok: false, problem: expect.stringMatching(/carries claims and this case was not fired by a claim/) });
});

test("the first-gate stop: a case a claim fired runs to its plan gate and stops there; nothing is accepted, passed, signed or written to a register, and its requester is the claimant", async () => {
  const r = make({ fire: fired(WIFI), snap: snapshot(item(WIFI)) });
  r.engine.start({ kind: "system", id: "engine" });
  expect(await r.engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(r.s.state.plan.status).not.toBe("accepted");
  expect(ofType(r.s, "gate.passed")).toEqual([]);
  expect(ofType(r.s, "gate.signed")).toEqual([]);
  expect(ofType(r.s, "plan.accepted")).toEqual([]);
  expect(ofType(r.s, "register.requested")).toEqual([]);
  expect((ofType(r.s, "case.created")[0]!.payload as { requested_by?: unknown }).requested_by).toEqual({ person: "analyst" });
  // a second advance changes nothing: it waits for a person
  const seq = r.s.state.seq;
  expect(await r.engine.advance()).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(r.s.state.seq).toBe(seq);
});
