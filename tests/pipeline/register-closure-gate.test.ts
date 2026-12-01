// Slice 21, Task 3 step 4: the publish gate of a closure case (#17) writes POA&M `close` and `reject` from a person's decision and the criterion's measured verdicts, in the
// publish commit; no option closes an unmeasured item by code. accept-verification closes the conform items and rejects the others (with the deviation's cites), defer writes
// nothing, close-by-attestation (a note, the items named as close:<key>) closes with basis attested, even against evidence. Synthetic only (org acme-test, *.example).
import { afterEach, expect, test } from "bun:test";
import { statusOf } from "../../src/core/register";
import type { RequestedPayload } from "../../src/core/register";
import type { Entry } from "../../src/core/types";
import { PublishRefused } from "../../src/pipeline/publish";
import { atGate as gate, DECLS, K1, K2, NOTE } from "../helpers/closure-gate";
import { human } from "../helpers/signed-case";
import type { Signing } from "../helpers/signed-case";

let sg: Signing | null = null;
afterEach(() => { sg?.close(); sg = null; });
const atGate = async (opts: Parameters<typeof gate>[0] = {}) => { const g = await gate(opts); sg = g.sg; return g; };

const types = (s: { entries(from?: number): Entry[] }, from: number): string[] => s.entries(from).map((e) => e.type).filter((x) => x !== "card.kept" && x !== "lane.created");
const refusal = (f: () => unknown): string => {
  try { f(); } catch (err) { return err instanceof PublishRefused ? err.message : `not a PublishRefused: ${String(err)}`; }
  throw new Error("it was not refused");
};
const requests = (s: { entries(from?: number): Entry[] }): Entry[] => s.entries().filter((e) => e.type === "register.requested");

test("accept-verification closes the conform item and rejects the deviate one, in the publish commit, with the deviation's cites; the item stays open with its history", async () => {
  const { r, s, wb } = await atGate();
  const from = s.state.seq;
  r.engine.approve({ actor: human, option: "accept-verification", note: NOTE });
  expect(types(s, from)).toEqual(["gate.signed", "gate.passed", "decision.recorded", "register.requested", "register.requested", "product.published"]);
  const written = s.entries(from);
  expect(new Set(written.map((e) => e.ts)).size).toBe(1);
  expect(written.slice(1).every((e) => e.cause === written[0]!.seq)).toBe(true);
  const [a, b] = requests(s).map((e) => e.payload as unknown as RequestedPayload);
  expect([a!.register, a!.op, a!.key, a!.decl, a!.body.basis]).toEqual(["poam", "close", K1, "close-it", "measured"]);
  expect([b!.register, b!.op, b!.key, b!.decl, b!.body.basis, b!.body.cites]).toEqual(["poam", "reject", K2, "reject-it", "measured", ["c-scan"]]);
  expect(a!.body).toMatchObject({ reason: NOTE, expiry: null, conditions: [], owner: ["ao"], subject: { control: "c-critical", entities: ["host-a.example"] } });
  expect("cites" in a!.body).toBe(false);
  expect(wb.reconcileRegisters()).toMatchObject({ entered: [`poam/${K1}/2`, `poam/${K2}/2`], refused: [] });
  const state = wb.registers.state;
  const at = "2027-01-01T00:00:00.000Z";
  expect(statusOf(state, state.byKey[`poam/${K1}`]!.at(-1)!, at)).toBe("closed");
  // a rejected claim leaves the item open (overdue by then) with its history: open, then reject
  expect(state.byKey[`poam/${K2}`]!.map((e) => e.op)).toEqual(["open", "reject"]);
  expect(statusOf(state, state.byKey[`poam/${K2}`]!.at(-1)!, at)).toBe("overdue");
  expect(wb.registerVersion(at, ["poam"]).entries.map((e) => e.key)).toEqual([K2]);
});

test("a stop between the two entries of one commit is completed once: the store holds one, the next reconcile enters the other, a third does nothing", async () => {
  const { r, s, wb } = await atGate();
  r.engine.approve({ actor: human, option: "accept-verification", note: NOTE });
  expect(requests(s)).toHaveLength(2);
  const first = requests(s)[0]!;
  wb.registers.enter({ case: s.id, seq: first.seq, hash: first.hash }, first.payload as never);
  expect(wb.registers.state.entries.filter((e) => e.op === "close")).toHaveLength(1);
  expect(wb.reconcileRegisters()).toMatchObject({ entered: [`poam/${K2}/2`], refused: [] });
  expect(s.state.registers!.order.every((id) => s.state.registers!.requested[id]!.settled !== null)).toBe(true);
  expect(wb.reconcileRegisters()).toEqual({ entered: [], settled: [], refused: [] });
});

test("defer writes nothing", async () => {
  const { r, s, wb } = await atGate();
  const from = s.state.seq;
  r.engine.approve({ actor: human, option: "defer", note: "not today" });
  expect(types(s, from)).toEqual(["gate.signed", "gate.passed", "decision.recorded", "product.published"]);
  expect(s.state.registers!.order).toEqual([]);
  expect(wb.reconcileRegisters()).toEqual({ entered: [], settled: [], refused: [] });
});

test("unknown never closes: an item the criterion could not measure is rejected, not closed, by accept-verification", async () => {
  const { r, s } = await atGate({ verdicts: ["unknown", "unknown"] });
  r.engine.approve({ actor: human, option: "accept-verification", note: NOTE });
  expect(requests(s).map((e) => (e.payload as unknown as RequestedPayload).op)).toEqual(["reject", "reject"]);
});

test("no closure evidence, no write: a case with no closure criterion card refuses accept-verification and writes nothing", async () => {
  const { r, s } = await atGate({ card: false });
  const before = s.state.seq;
  expect(refusal(() => r.engine.approve({ actor: human, option: "accept-verification", note: NOTE }))).toMatch(/holds no closure evidence/);
  expect(s.state.seq).toBe(before);
});

test("no note, no write: accept-verification refuses a decision with no signers' note, with a sentence", async () => {
  const { r, s } = await atGate();
  const before = s.state.seq;
  expect(refusal(() => r.engine.approve({ actor: human, option: "accept-verification" }))).toMatch(/needs the signers' note/);
  expect(s.state.seq).toBe(before);
});

test("close-by-attestation: no note is refused; with a note it writes close, basis attested, even against the deviate evidence, naming the items in the conditions", async () => {
  const { r, s, wb } = await atGate();
  const before = s.state.seq;
  expect(refusal(() => r.engine.approve({ actor: human, option: "close-by-attestation", conditions: [`close:${K2}`] }))).toMatch(/needs the signers' note/);
  expect(s.state.seq).toBe(before);
  r.engine.approve({ actor: human, option: "close-by-attestation", conditions: [`close:${K2}`], note: "the owner showed the host is gone" });
  const q = requests(s).map((e) => e.payload as unknown as RequestedPayload);
  expect(q).toHaveLength(1);
  expect(q[0]).toMatchObject({ decl: "attest-it", op: "close", key: K2, body: { basis: "attested", conditions: [`close:${K2}`], reason: "the owner showed the host is gone" } });
  expect("cites" in q[0]!.body).toBe(false);
  expect(wb.reconcileRegisters()).toMatchObject({ entered: [`poam/${K2}/2`], refused: [] });
});

test("close-by-attestation names a claimed item and nothing else: a condition that is not close:<key>, or an item no claim holds, is refused", async () => {
  const cases: [string[], RegExp][] = [
    [["monitor"], /names an item as close:<key>/],
    [[`close:poam-nothing`], /is not an item this case claimed/],
    [[`close:c-critical.000000000000`], /is not an item this case claimed/],
  ];
  for (const [conditions, why] of cases) {
    const { r, s } = await atGate();
    const before = s.state.seq;
    expect([conditions, refusal(() => r.engine.approve({ actor: human, option: "close-by-attestation", conditions, note: "n" }))]).toEqual([conditions, expect.stringMatching(why)]);
    expect(s.state.seq).toBe(before);
    sg!.close();
    sg = null;
  }
});

test("a persona passes this gate only in a synthetic workbench, and its entries are simulated; a workbench that is not synthetic refuses the persona", async () => {
  const synth = await atGate({ synthetic: true });
  synth.r.engine.simulateSign({ actor: human, persona: "persona-ao", option: "accept-verification", note: NOTE });
  const rows = requests(synth.s);
  expect(rows).toHaveLength(2);
  expect(rows.every((e) => e.actor.kind === "persona" && (e.payload as { simulated?: boolean }).simulated === true)).toBe(true);
  expect(synth.wb.reconcileRegisters().entered).toHaveLength(2);
  expect(synth.wb.registers.state.entries.filter((e) => e.op !== "open").every((e) => e.simulated)).toBe(true);
  sg!.close();
  sg = null;
  const real = await atGate();
  const before = real.s.state.seq;
  expect(() => real.r.engine.simulateSign({ actor: human, persona: "persona-ao", option: "accept-verification", note: NOTE })).toThrow();
  expect(real.s.state.seq).toBe(before);
  expect(requests(real.s)).toHaveLength(0);
});

test("a stop before the publish commit leaves neither the case nor the store with an entry, and the retry writes the whole commit once", async () => {
  const { r, s, wb } = await atGate();
  const commit = s.commit.bind(s);
  let armed = true;
  (s as { commit: unknown }).commit = (...args: unknown[]) => { if (armed) { armed = false; throw new Error("the host stopped"); } return (commit as (...a: unknown[]) => unknown)(...args); };
  const before = s.state.seq;
  expect(() => r.engine.approve({ actor: human, option: "accept-verification", note: NOTE })).toThrow(/the host stopped/);
  expect(s.state.seq).toBe(before);
  expect(requests(s)).toHaveLength(0);
  expect(wb.reconcileRegisters()).toEqual({ entered: [], settled: [], refused: [] });
  expect(wb.registers.entries().map((e) => e.type).filter((t) => t === "register.entered")).toHaveLength(2);
  r.engine.approve({ actor: human, option: "accept-verification", note: NOTE });
  expect(requests(s)).toHaveLength(2);
});

test("a loop may not write a close or a reject about the case's handed subject: the clause is about claims", () => {
  expect(DECLS.every((d) => d.subject === "claims")).toBe(true);
});
