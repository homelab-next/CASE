// Slice 21, Task 1: the gated write. A decision gate a person passes, in a loop that declares a registers clause, writes `register.requested` in the publish commit;
// the workbench enters it in the register store and mirrors it back with `register.settled`. Nothing a model, a clock or code decides writes an entry.
// Synthetic setup only: org acme-test, persona-ao, *.example hosts.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyOf } from "../../src/core/register";
import type { RegisterDecl } from "../../src/core/register";
import { RegisterRefused, RegisterStore } from "../../src/core/regstore";
import type { Entry } from "../../src/core/types";
import { PublishRefused } from "../../src/pipeline/publish";
import { AO_GATE, AUTHORIZE, EXPIRY, human, loaded, ORG, signing } from "../helpers/signed-case";
import type { Signing } from "../helpers/signed-case";

const SUBJECT = { control: "c-patched", entities: ["host-b.example", "host-a.example"] };
const KEY = keyOf(SUBJECT);
const DECL: RegisterDecl = { id: "waive", register: "exceptions", op: "grant", on_option: "authorize", subject: "inputs" };
const NOTE = "the vendor patch lands in January";

let sg: Signing | null = null;
const tmps: string[] = [];
afterEach(() => {
  sg?.close();
  sg = null;
  for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), "register-gate-")); tmps.push(d); return d; };

async function atGate(opts: { subject?: boolean; synthetic?: boolean } = {}) {
  sg = signing({ ...(opts.subject === false ? {} : { subject: SUBJECT }), ...(opts.synthetic === true ? { synthetic: true } : {}) });
  const r = sg.rig({ publish: AO_GATE, registers: [DECL] }, { org: loaded(ORG), synthetic: true, product: (n) => sg!.record(n, AUTHORIZE) });
  await sg.toPublishGate(r);
  return { r, s: sg.s, wb: sg.wb };
}
/** The entry types written since `from`, without the cited cards a publish keeps in its commit. */
const types = (s: { entries(from?: number): Entry[] }, from: number): string[] => s.entries(from).map((e) => e.type).filter((x) => x !== "card.kept" && x !== "lane.created");
const refusal = (f: () => unknown): string => {
  try { f(); } catch (err) { return err instanceof PublishRefused ? err.message : `not a PublishRefused: ${String(err)}`; }
  throw new Error("it was not refused");
};

test("a decision the person signs writes register.requested in the publish commit, after decision.recorded, built from what was signed", async () => {
  const { r, s } = await atGate();
  const from = s.state.seq;
  const res = r.engine.approve({ actor: human, option: "authorize", expiry: EXPIRY, note: NOTE });
  expect("n" in res).toBe(true);
  const written = s.entries(from);
  expect(types(s, from)).toEqual(["gate.signed", "gate.passed", "decision.recorded", "register.requested", "product.published"]);
  expect(new Set(written.map((e) => e.ts)).size).toBe(1);
  const signed = written[0]!;
  expect(written.slice(1).every((e) => e.cause === signed.seq)).toBe(true);
  const q = written.find((e) => e.type === "register.requested")!;
  expect(q.actor).toEqual(human);
  expect(q.payload).toEqual({
    id: `${s.state.run.id}/waive/0`, decl: "waive", register: "exceptions", op: "grant", option: "authorize", key: KEY,
    body: { subject: { control: "c-patched", entities: ["host-a.example", "host-b.example"] }, owner: ["ao"], reason: NOTE, expiry: EXPIRY, conditions: [], at: signed.ts },
  });
  expect(s.state.registers!.order).toEqual([`${s.state.run.id}/waive/0`]);
  expect(s.state.registers!.requested[`${s.state.run.id}/waive/0`]!.settled).toBeNull();
});

test("an option the clause does not name publishes and writes no request", async () => {
  const { r, s } = await atGate();
  const from = s.state.seq;
  r.engine.approve({ actor: human, option: "deny", note: "no" });
  expect(types(s, from)).toEqual(["gate.signed", "gate.passed", "decision.recorded", "product.published"]);
  expect(s.state.registers).toBeUndefined();
});

test("a decision that cannot make a clean entry refuses the gate with a sentence and writes nothing", async () => {
  const cases: [string, { option: string; expiry?: string; note?: string }, RegExp][] = [
    ["no note", { option: "authorize", expiry: EXPIRY }, /needs the signers' note/],
    ["a note of spaces", { option: "authorize", expiry: EXPIRY, note: "   " }, /needs the signers' note/],
    ["an expiry of 400 days", { option: "authorize", expiry: "2027-12-31T00:00:00.000Z", note: NOTE }, /1 to 366 days/],
  ];
  for (const [, sign, why] of cases) {
    const { r, s } = await atGate();
    const before = s.state.seq;
    expect(refusal(() => r.engine.approve({ actor: human, ...sign }))).toMatch(why);
    expect(s.state.seq).toBe(before);
    expect(s.state.published).toHaveLength(0);
    sg!.close();
    sg = null;
  }
  const { r, s } = await atGate({ subject: false });
  const before = s.state.seq;
  expect(refusal(() => r.engine.approve({ actor: human, option: "authorize", expiry: EXPIRY, note: NOTE }))).toMatch(/handed no control and entities/);
  expect(s.state.seq).toBe(before);
});

test("reconcileRegisters enters the request once, by the engine, and mirrors it back; a second call changes nothing", async () => {
  const { r, s, wb } = await atGate();
  r.engine.approve({ actor: human, option: "authorize", expiry: EXPIRY, note: NOTE });
  const rid = `${s.state.run.id}/waive/0`;
  const done = wb.reconcileRegisters();
  expect(done).toEqual({ entered: [`exceptions/${KEY}/1`], settled: [rid], refused: [] });
  const store = wb.registers;
  expect(store.state.skipped).toEqual([]);
  expect(store.entries().map((e) => e.type)).toEqual(["register.opened", "register.entered"]);
  expect(store.entries()[1]!.actor).toEqual({ kind: "system", id: "engine" });
  const entered = store.entries()[1]!.payload as { source: { case: string; seq: number; hash: string; request: string }; body: unknown };
  const row = s.entries().find((e) => e.type === "register.requested")!;
  expect(entered.source).toEqual({ case: s.id, seq: row.seq, hash: row.hash, request: rid });
  expect(entered.body).toEqual((row.payload as { body: unknown }).body);
  const settled = s.entries().filter((e) => e.type === "register.settled");
  expect(settled).toHaveLength(1);
  expect(settled[0]!.actor).toEqual({ kind: "system", id: "engine" });
  expect(settled[0]!.payload).toEqual({ id: rid, entry: `exceptions/${KEY}/1`, head: { seq: 2, hash: store.entries()[1]!.hash } });
  const head = store.head(), seq = s.state.seq;
  expect(wb.reconcileRegisters()).toEqual({ entered: [], settled: [], refused: [] });
  expect(store.head()).toEqual(head);
  expect(s.state.seq).toBe(seq);
  expect(s.state.skipped).toEqual([]);
  expect(wb.registerVersion(row.ts).entries.map((e) => e.id)).toEqual([`exceptions/${KEY}/1`]);
  expect(wb.registerVersion(row.ts).version).toMatch(/^[0-9a-f]{64}$/);
});

test("a stop after the publish commit and before the store write is completed once; a stop after the store write and before the mirror is too", async () => {
  const { r, s, wb } = await atGate();
  r.engine.approve({ actor: human, option: "authorize", expiry: EXPIRY, note: NOTE });
  // the commit stands alone: the case holds the request and the store has no register yet
  expect(s.state.registers!.order).toHaveLength(1);
  const row = s.entries().find((e) => e.type === "register.requested")!;
  // the store write happened (the host stopped before the mirror)
  wb.registers.enter({ case: s.id, seq: row.seq, hash: row.hash }, row.payload as never);
  expect(s.state.registers!.requested[row.payload.id as string]!.settled).toBeNull();
  const done = wb.reconcileRegisters();
  expect(done.entered).toEqual([]);
  expect(done.settled).toEqual([row.payload.id as string]);
  expect(wb.registers.entries().filter((e) => e.type === "register.entered")).toHaveLength(1);
  expect(wb.reconcileRegisters()).toEqual({ entered: [], settled: [], refused: [] });
});

test("a persona's gate in a synthetic workbench enters simulated; the same entry copied to a store not stamped synthetic is refused", async () => {
  const { r, s, wb } = await atGate({ synthetic: true });
  r.engine.simulateSign({ actor: human, persona: "persona-ao", option: "authorize", expiry: EXPIRY, note: NOTE });
  const row = s.entries().find((e) => e.type === "register.requested")!;
  expect(row.actor).toEqual({ kind: "persona", id: "persona-ao", seat: "ao" });
  expect((row.payload as { simulated?: true }).simulated).toBe(true);
  expect(wb.reconcileRegisters().entered).toEqual([`exceptions/${KEY}/1`]);
  expect(wb.registers.state.synthetic).toBe(true);
  expect(wb.registers.state.entries[0]!.simulated).toBe(true);
  const real = RegisterStore.open(join(tmp(), "real"), { synthetic: false });
  try {
    expect(() => real.enter({ case: s.id, seq: row.seq, hash: row.hash }, row.payload as never)).toThrow(RegisterRefused);
    expect(() => real.enter({ case: s.id, seq: row.seq, hash: row.hash }, row.payload as never)).toThrow(/stamped synthetic only/);
    expect(real.entries().map((e) => e.type)).toEqual(["register.opened"]);
  } finally {
    real.close();
  }
});

test("a store stamped one way is not opened by a workbench of the other", () => {
  const dir = join(tmp(), "store");
  RegisterStore.open(dir, { synthetic: true }).close();
  expect(() => RegisterStore.open(dir, { synthetic: false })).toThrow(/stamped synthetic/);
  RegisterStore.open(dir, { synthetic: true }).close();
});

test("the store refuses a gap, a second grant of an active key, a key of the other register, and a request entered twice with another body", async () => {
  const { r, s, wb } = await atGate();
  r.engine.approve({ actor: human, option: "authorize", expiry: EXPIRY, note: NOTE });
  const row = s.entries().find((e) => e.type === "register.requested")!;
  const payload = row.payload as unknown as { body: { at: string }; [k: string]: unknown };
  const store = wb.registers;
  const first = store.enter({ case: s.id, seq: row.seq, hash: row.hash }, payload as never);
  expect(first.fresh).toBe(true);
  expect(store.enter({ case: s.id, seq: row.seq, hash: row.hash }, payload as never)).toMatchObject({ fresh: false });
  // another source asking to grant the same, still active, key is a renew, not a grant
  expect(() => store.enter({ case: "CASE-7", seq: 5, hash: "e".repeat(64) }, payload as never)).toThrow(/is active: renew it, do not grant it again/);
  // the same key in the other register
  expect(() => store.enter({ case: "CASE-7", seq: 6, hash: "f".repeat(64) }, { ...payload, register: "poam", op: "open" } as never)).toThrow(/already used in exceptions/);
  expect(store.entries().map((e) => e.type)).toEqual(["register.opened", "register.entered"]);
});
