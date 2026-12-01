// Slice 19, Task 4: the handoffs a loop declares fire by themselves after the publish gate was signed, a request waits for its seat, a persona of a
// synthetic org may accept, and both sides' links read the same live and from the ledger. Synthetic setup only: org acme-test, persona-ao.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import type { Entity } from "../../src/core/envelope";
import { sha256Hex } from "../../src/core/hash";
import type { CaseSession } from "../../src/core/session";
import { fold, linksOf } from "../../src/core/state";
import type { Actor, Draft, Entry, Product } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { fireHandoffs } from "../../src/pipeline/fire";
import { CaseHub } from "../../src/server/hub";
import { loaded, ORG } from "../helpers/signed-case";
import { sampleRoot } from "../helpers/sample-root";

const human: Actor = { kind: "human", id: "analyst" };
const ENGINE: Actor = { kind: "system", id: "engine" };
const AO = "authorizing-official";
// the sample org's analyst holds soc-l2 and ao; sam holds only ao: so the analyst, who publishes, may not accept the request (not-requester), and sam or persona-ao may
const ORG2 = { ...ORG, persons: [{ id: "analyst", holds: [{ seat: "soc-l2" }, { seat: "ao" }] }, { id: "sam", holds: [{ seat: "ao" }] }] };

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let config: Config;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
let hub: CaseHub;
let errors: unknown[];
const sessions: CaseSession[] = [];

const input = { title: "Sample", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" as const };
const FRAME = { id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: null, on_fail: null };
const SELECT = { question: "case.question", observables: "case.observables", window: "case.window" };
function writeLoop(id: string, handoffs: Json[] | undefined, stages: Json[] = [FRAME as unknown as Json]): void {
  mkdirSync(join(sample.root, "loops"), { recursive: true });
  writeFileSync(join(sample.root, "loops", `${id}.yaml`), JSON.stringify({
    kind: "loop", id, title: id, version: 1, profile: "investigation", entry: "frame", stages, outputs: { findings: { from: "findings" } }, ...(handoffs === undefined ? {} : { handoffs }),
  }));
}
const ent = (role: Entity["role"], value: string): Entity => ({ role, type: "address", value, cites: ["c1"] });
const BASE = { objective: "o", question: "q", marking: "TLP:AMBER" as const, summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "" };
const assessment = (): Product => ({ ...BASE, entities: [ent("affected", "192.0.2.1")] });
const afterAction = (n: number): Product => ({
  ...BASE, kind: "after-action", variant: "incident", objectives: ["contain within an hour"], went_well: ["the alert fired"],
  to_change: Array.from({ length: n }, (_, i) => ({ type: "detection", summary: `alert earlier ${i + 1}`, owner: AO, cites: ["c1"] })),
}) as unknown as Product;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fire-handoffs-"));
  sample = sampleRoot(dir);
  errors = [];
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  config = {
    ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, synthetic: true,
    loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") },
  };
  wb = Workbench.open(config.data_dir, { onError: (e) => void errors.push(e), synthetic: true });
  sessions.length = 0;
});
afterEach(async () => {
  await hub?.idle();
  for (const s of sessions) if (s.open) expect(s.state.skipped).toEqual([]);
  try { composed?.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
  expect(errors).toEqual([]);
});
function up(): void {
  composed = compose(config, wb);
  composed.deps.org = loaded(ORG2, true);
  composed.deps.synthetic = true;
  hub = new CaseHub(wb, composed.deps, (e) => void errors.push(e));
}
/** A sender case of `loop`, its run started (binding its loop and the org), not yet published. */
function sender(loop = "sender"): CaseSession {
  const s = wb.createCase(input, human, { loop });
  sessions.push(s);
  hub.engine(s.id).start(human);
  return s;
}
/** What a signed publish leaves in the ledger: the draft and `product.published`, by the person who signed the gate. */
function publish(s: CaseSession, product: Product, by: Actor = human): void {
  const run = s.state.run.id!;
  const draft: Draft = { n: 1, hash: sha256Hex(canonical(product as unknown as Json)), author: ENGINE, product, reason: "r" };
  s.commit(() => [
    { type: "draft.revised", actor: ENGINE, payload: { draft }, run, stage: "frame" },
    { type: "product.published", actor: by, payload: { n: 1, draft_hash: draft.hash, head_hash: "h", dir: "published/1", bundle: s.blobs.put("{}") }, run, stage: "frame" },
  ]);
}
const ofType = <T extends Entry["type"]>(s: CaseSession, type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);
const SPAWN = { id: "tp-spawn", edge: "spawn", loop: "investigation", inputs: SELECT, on_product: { kind: "assessment" } } as unknown as Json;
const REQUEST = { id: "tp-hub", edge: "request", loop: "investigation", inputs: SELECT, on_product: { kind: "assessment" }, signers: { seats: [AO], sod: ["not-requester"] } } as unknown as Json;

test("a declared spawn makes one linked case after the publish is signed and not before, and a second call makes nothing more", () => {
  writeLoop("sender", [SPAWN]);
  up();
  const s = sender();
  expect(fireHandoffs(wb, composed.deps, s.id).made).toEqual([]);
  expect(wb.listCases()).toHaveLength(1);
  publish(s, assessment());
  const run = s.state.run.id!;
  const r = fireHandoffs(wb, composed.deps, s.id);
  expect(r.made).toEqual([`${run}/tp-spawn/0`]);
  expect(wb.listCases()).toHaveLength(2);
  const got = wb.session("CASE-2");
  sessions.push(got);
  expect(got.state.handoffs!.received).toMatchObject({ edge: "spawn", requested: false, sender: { case: s.id, run } });
  expect(s.state.handoffs!.made[`${run}/tp-spawn/0`]).toMatchObject({ edge: "spawn", receiver: { case: "CASE-2" }, loop: "investigation" });
  expect(got.state.run.status).toBe("none");
  const n = s.entries().length;
  expect(fireHandoffs(wb, composed.deps, s.id)).toEqual({ made: [], capped: [], refused: [] });
  expect(s.entries()).toHaveLength(n);
  expect(wb.listCases()).toHaveLength(2);
});

test("the host starts a spawn's receiver by code up to its first gate, passing none", async () => {
  writeLoop("sender", [SPAWN]);
  up();
  const s = sender();
  publish(s, assessment());
  await hub.completeHandoffs();
  const got = wb.session("CASE-2");
  sessions.push(got);
  expect(got.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(got.entries().some((e) => e.type === "gate.passed" || e.type === "plan.accepted")).toBe(false);
  // doing it again starts nothing twice
  const n = got.entries().length;
  await hub.completeHandoffs();
  expect(got.entries()).toHaveLength(n);
});

test("a request leaves the receiver with no run until the seat accepts; the publish signer is refused, a persona of the seat accepts, simulated", async () => {
  writeLoop("sender", [REQUEST]);
  up();
  const s = sender();
  publish(s, assessment());
  await hub.completeHandoffs();
  const got = wb.session("CASE-2");
  sessions.push(got);
  expect(got.state.run.status).toBe("none");
  expect(got.state.handoffs!.received).toMatchObject({ requested: true, status: "requested", requested_by: { person: "analyst" } });
  expect(got.entries().some((e) => e.type === "query.issued")).toBe(false);
  const id = got.state.handoffs!.received!.id;
  await expect(hub.decideHandoff("CASE-2", human, {}, true, "2026-11-30T09:00:00.000Z")).rejects.toThrow(/requester/);
  expect(got.state.run.status).toBe("none");
  const bot: Actor = { kind: "persona", id: "persona-ao", seat: "ao" };
  await hub.decideHandoff("CASE-2", bot, { note: "taken" }, true, "2026-11-30T09:00:00.000Z", "analyst");
  await hub.idle();
  expect(got.state.handoffs!.received!.decided).toMatchObject({ outcome: "accepted", seat: "ao", simulated: true, played_by: "analyst" });
  expect(got.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(s.state.handoffs!.made[id]!.status).toBe("accepted");
});

test("a persona is refused in a workbench that is not synthetic, and a person who holds the seat may accept", async () => {
  writeLoop("sender", [REQUEST]);
  up();
  const s = sender();
  publish(s, assessment());
  await hub.completeHandoffs();
  composed.deps.synthetic = false;
  await expect(hub.decideHandoff("CASE-2", { kind: "persona", id: "persona-ao", seat: "ao" }, {}, true, "2026-11-30T09:00:00.000Z", "analyst")).rejects.toThrow(/synthetic/);
  composed.deps.synthetic = true;
  // sam holds the ao seat and is not the requester
  await hub.decideHandoff("CASE-2", { kind: "human", id: "sam" }, {}, true, "2026-11-30T09:00:00.000Z");
  await hub.idle();
  expect(wb.session("CASE-2").state.handoffs!.received!.decided).toMatchObject({ outcome: "accepted", signer: { person: "sam" }, simulated: false });
});

test("a declined request is recorded with its note, leaves the receiver without a run, and the sender sees it settled", async () => {
  writeLoop("sender", [REQUEST]);
  up();
  const s = sender();
  publish(s, assessment());
  await hub.completeHandoffs();
  const sam: Actor = { kind: "human", id: "sam" };
  await hub.decideHandoff("CASE-2", sam, { note: "not ours" }, false, "2026-11-30T09:00:00.000Z");
  const got = wb.session("CASE-2");
  sessions.push(got);
  expect(got.state.handoffs!.received).toMatchObject({ status: "declined", decided: { outcome: "declined", note: "not ours" } });
  expect(got.state.run.status).toBe("none");
  expect(s.state.handoffs!.made[`${s.state.run.id}/tp-hub/0`]!.status).toBe("declined");
});

test("a fan-out of three to_change items makes three requests, cap 2 makes two and records the third as capped, each to its owner's seat", async () => {
  const fan = (cap: number): Json => ({
    id: "aa-ar", edge: "request", loop: "investigation", inputs: SELECT, on_product: { kind: "after-action" }, signers: { seats_from: "owner", sod: ["not-requester"] },
    fan_out: { per: "to_change", cap }, question: "Carry out: {value}",
  }) as unknown as Json;
  writeLoop("sender", [fan(3)]);
  up();
  const a = sender();
  publish(a, afterAction(3));
  expect(fireHandoffs(wb, composed.deps, a.id)).toMatchObject({ capped: [] });
  expect(ofType(a, "handoff.made")).toHaveLength(3);
  expect(wb.session("CASE-2").state.meta!.asked).toBe("Carry out: alert earlier 1");
  expect(wb.session("CASE-2").state.handoffs!.received!.rule).toEqual({ seats: [AO], sod: ["not-requester"] });
  wb.close();
  composed.close();
  // the same declaration at cap 2, in a fresh workbench
  rmSync(join(dir, "wb"), { recursive: true, force: true });
  wb = Workbench.open(config.data_dir, { onError: (e) => void errors.push(e), synthetic: true });
  writeLoop("sender", [fan(2)]);
  up();
  const b = sender();
  publish(b, afterAction(3));
  const r = fireHandoffs(wb, composed.deps, b.id);
  expect(r.capped).toEqual(["aa-ar"]);
  expect(ofType(b, "handoff.made")).toHaveLength(2);
  expect(b.state.handoffs!.capped).toEqual([expect.objectContaining({ handoff: "aa-ar", offered: 3, kept: 2 })]);
  expect(wb.listCases()).toHaveLength(3);
});

test("a stop between the receiver and the sender's record completes on the next call with no duplicate receiver", () => {
  writeLoop("sender", [SPAWN]);
  up();
  const s = sender();
  publish(s, assessment());
  const commit = s.commit.bind(s);
  let armed = true;
  s.commit = ((fn: Parameters<CaseSession["commit"]>[0]) => commit((state, ids) => {
    const out = fn(state, ids);
    if (armed && out.some((x) => x.type === "handoff.made")) { armed = false; throw new Error("the process stopped"); }
    return out;
  })) as CaseSession["commit"];
  expect(() => fireHandoffs(wb, composed.deps, s.id)).toThrow(/the process stopped/);
  expect(wb.listCases()).toHaveLength(2);
  expect(ofType(s, "handoff.made")).toHaveLength(0);
  const r = fireHandoffs(wb, composed.deps, s.id);
  expect(r.made).toHaveLength(1);
  expect(wb.listCases()).toHaveLength(2);
  expect(s.state.handoffs!.made[`${s.state.run.id}/tp-spawn/0`]!.receiver).toMatchObject({ case: "CASE-2" });
});

test("replaying the sender's and the receiver's ledgers gives the links the live state gives, on both sides, with no content", async () => {
  writeLoop("sender", [REQUEST]);
  up();
  const s = sender();
  publish(s, assessment());
  await hub.completeHandoffs();
  const r = wb.session("CASE-2");
  sessions.push(r);
  for (const x of [s, r]) {
    const again = fold(x.entries());
    expect(again.skipped).toEqual([]);
    expect(linksOf(again)).toEqual(linksOf(x.state));
  }
  expect(linksOf(s.state).filter((l) => l.edge === "request")).toEqual([{ id: `${s.state.run.id}/tp-hub/0`, edge: "request", direction: "out", case: "CASE-2", loop: "investigation", status: "made" }]);
  expect(linksOf(r.state).filter((l) => l.edge === "request")).toEqual([{ id: `${s.state.run.id}/tp-hub/0`, edge: "request", direction: "in", case: s.id, loop: "investigation", status: "requested" }]);
});

test("a notify is recorded in the sender only; an escalate waits for the named seat in the same case and is decided there", async () => {
  writeLoop("sender", [
    { id: "tell", edge: "notify", owner_seat: AO, on_product: { kind: "assessment" } },
    { id: "up", edge: "escalate", on_product: { kind: "assessment" }, signers: { seats: [AO] } },
  ] as unknown as Json[]);
  up();
  const s = sender();
  publish(s, assessment());
  const r = fireHandoffs(wb, composed.deps, s.id);
  expect(r.made).toHaveLength(2);
  expect(wb.listCases()).toHaveLength(1);
  const run = s.state.run.id!;
  expect(s.state.handoffs!.made[`${run}/tell/0`]).toMatchObject({ edge: "notify", to: { seat: AO }, receiver: null });
  expect(s.state.handoffs!.made[`${run}/up/0`]).toMatchObject({ edge: "escalate", status: "requested", to: { queue: "up", seat: AO } });
  await hub.decideHandoff(s.id, { kind: "human", id: "sam" }, {}, true, "2026-11-30T09:00:00.000Z");
  expect(s.state.handoffs!.made[`${run}/up/0`]!.status).toBe("accepted");
});

test("a handoff whose receiver loop cannot be used is refused in the report, writes nothing, and leaves the publish standing", () => {
  writeLoop("sender", [SPAWN]);
  up();
  const s = sender();
  publish(s, assessment());
  composed.deps.loops!.current = () => null;
  const r = fireHandoffs(wb, composed.deps, s.id);
  expect(r.made).toEqual([]);
  expect(r.refused).toHaveLength(1);
  expect(r.refused[0]!.reason).toMatch(/not usable/);
  expect(ofType(s, "handoff.made")).toHaveLength(0);
  expect(wb.listCases()).toHaveLength(1);
  expect(s.state.published).toHaveLength(1);
});

test("a handoff to an unknown loop, to itself, or in a cycle makes its loop unusable at load, each named", () => {
  writeLoop("sender", [{ ...(SPAWN as Record<string, Json>), loop: "nowhere" }]);
  writeLoop("self", [{ ...(SPAWN as Record<string, Json>), loop: "self" }]);
  writeLoop("a-loop", [{ ...(SPAWN as Record<string, Json>), id: "to-b", loop: "b-loop" }]);
  writeLoop("b-loop", [{ ...(SPAWN as Record<string, Json>), id: "to-a", loop: "a-loop" }]);
  writeLoop("big", [{ ...(SPAWN as Record<string, Json>), id: "wide", fan_out: { per: "entities", cap: 17 } }]);
  composed = compose(config, wb);
  const problems = (id: string): string => composed.deps.loops!.problems(id).join(" | ");
  expect(composed.deps.loops!.current("sender")).toBeNull();
  expect(problems("sender")).toMatch(/handoff "tp-spawn".*"nowhere"/);
  expect(problems("self")).toMatch(/hand off to itself/);
  expect(problems("a-loop")).toMatch(/cycle.*a-loop.*b-loop/);
  expect(problems("big")).toMatch(/cap 17.*max_fan_out/);
});

// ---- slice 21: a fan-out per controls

const CONTROLS_FILE = JSON.stringify({
  kind: "controls", id: "stack-controls", title: "Stack controls", version: 1,
  controls: [{ id: "c-01", title: "No critical findings", owner_seat: "security-manager", severity: "high", test: { rule: "no-rows", pivot: "crit", entity: "findings", key: "host" } }],
});
const CRITERION = { id: "criterion", title: "Criterion", order: 2, phase: "processing", runs: "script", role: "criterion", gate: null, on_pass: null, on_fail: null, criterion: { controls: "stack-controls" } };
const FAN_CONTROLS = (cap: number): Json => ({ id: "ctl", edge: "spawn", loop: "investigation", inputs: SELECT, on_product: { kind: "conformance-report" }, fan_out: { per: "controls", cap } }) as unknown as Json;
const controlsReport = (n: number): Product => ({
  ...BASE, kind: "conformance-report", coverage: { checked: n, in_scope: n }, method: "the controls tested in code",
  items: Array.from({ length: n }, (_, i) => ({ entity: `host-${i}.example`, cause: "other", check: "no-rows on crit", expected: "no row", observed: "a row", verdict: "deviate", basis: "measured", interval: null, amount: null, cites: ["c1"], control: `c-0${i + 1}` })),
}) as unknown as Product;

test("a fan-out per controls needs a criterion stage in the loop that declares it", () => {
  writeFileSync(join(sample.root, "controls.yaml"), CONTROLS_FILE);
  writeLoop("sender", [FAN_CONTROLS(6)]);
  writeLoop("with", [FAN_CONTROLS(6)], [{ ...FRAME, on_pass: "criterion" } as unknown as Json, CRITERION as unknown as Json]);
  composed = compose(config, wb);
  expect(composed.deps.loops!.current("sender")).toBeNull();
  expect(composed.deps.loops!.problems("sender").join(" | ")).toMatch(/handoff "ctl": a fan-out per controls needs a criterion stage in this loop/);
  expect(composed.deps.loops!.problems("with").filter((p) => /fan-out per controls/.test(p))).toEqual([]);
});

test("7 deviating controls with cap 6 start 6 spawns, in control order, and record handoff.capped with offered 7 and kept 6", () => {
  writeFileSync(join(sample.root, "controls.yaml"), CONTROLS_FILE);
  writeLoop("sender", [FAN_CONTROLS(6)], [{ ...FRAME, on_pass: "criterion" } as unknown as Json, CRITERION as unknown as Json]);
  up();
  const s = sender();
  publish(s, controlsReport(7));
  const r = fireHandoffs(wb, composed.deps, s.id);
  expect(r.capped).toEqual(["ctl"]);
  expect(r.made).toHaveLength(6);
  expect(s.state.handoffs!.capped).toEqual([expect.objectContaining({ handoff: "ctl", offered: 7, kept: 6 })]);
  expect(ofType(s, "handoff.made").map((e) => e.payload.slot)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(new Set(ofType(s, "handoff.made").map((e) => e.payload.input_hash)).size).toBe(6);
  expect(wb.listCases()).toHaveLength(7);
  // a second call makes nothing more
  expect(fireHandoffs(wb, composed.deps, s.id)).toEqual({ made: [], capped: [], refused: [] });
});

const triageNote = (over: Record<string, unknown> = {}): Product => ({
  ...BASE, kind: "triage-note", variant: "alert", disposition: "tp-escalate", route: "investigation", route_seats: ["soc-analyst"], alerts: ["1700000000.000001"], entities: [ent("affected", "192.0.2.1")], ...over,
}) as unknown as Product;
const UNIT_OWNER = { id: "unit-owner", edge: "request", loop: "investigation", inputs: SELECT, on_product: { kind: "triage-note" }, when: { disposition: "tp-escalate" }, signers: { seats_from: "unit", sod: ["not-requester"] } } as unknown as Json;
const unitOrg = (): void => {
  const seat = (u: string, kind: string, role: string) => ({ id: `owner-${u}`, team: "grc", title: `Unit ${u} owner`, work_roles: [role], acts_as: [kind, "requester"], views: ["requester"] });
  composed.deps.org = loaded({ ...ORG, persons: ORG2.persons, seats: [...(ORG.seats as object[]), seat("unit-a", "programme-manager", "OG-WRL-010"), seat("unit-b", "portfolio-manager", "OG-WRL-015")], personas: [...((ORG.personas ?? []) as object[]), { id: "persona-owner-unit-a", seat: "owner-unit-a" }] }, true);
};

test("a handoff that says seats_from: unit asks the owner seat of the unit the triage note names, and only then (0.25.0)", () => {
  writeLoop("sender", [UNIT_OWNER]);
  up();
  unitOrg();
  const s = sender();
  publish(s, triageNote({ unit: "unit-b" }));
  const run = s.state.run.id!;
  expect(fireHandoffs(wb, composed.deps, s.id).made).toEqual([`${run}/unit-owner/0`]);
  expect(s.state.handoffs!.made[`${run}/unit-owner/0`]!.rule).toEqual({ seats: ["portfolio-manager"], sod: ["not-requester"] });
  expect(wb.session("CASE-2").state.handoffs!.received).toMatchObject({ edge: "request", status: "requested" });
});

test("seats_from: unit makes no handoff for a note that names no unit, and refuses a unit the org has no owner seat for", () => {
  writeLoop("sender", [UNIT_OWNER]);
  up();
  unitOrg();
  const a = sender();
  publish(a, triageNote());
  expect(fireHandoffs(wb, composed.deps, a.id)).toEqual({ made: [], capped: [], refused: [] });
  expect(wb.listCases()).toHaveLength(1);
  wb.close();
  composed.close();
  rmSync(join(dir, "wb"), { recursive: true, force: true });
  wb = Workbench.open(config.data_dir, { onError: (e) => void errors.push(e), synthetic: true });
  writeLoop("sender", [UNIT_OWNER]);
  up();
  unitOrg();
  const b = sender();
  publish(b, triageNote({ unit: "unit-z" }));
  const r = fireHandoffs(wb, composed.deps, b.id);
  expect(r.made).toEqual([]);
  expect(r.refused[0]!.reason).toContain("no owner seat for the unit unit-z");
  expect(wb.listCases()).toHaveLength(1);
});
