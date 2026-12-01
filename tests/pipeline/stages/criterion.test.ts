// Slice 21, Task 2: the criterion stage over a small fixture lake (the profile/compare rig): each control's test run in code over the accepted steps' stored results,
// items `measured` with their `control`, a deviation waived (never hidden) by an active exception of the snapshot the run was bound to, a step left out unknown,
// and verify recomputing the card from its recorded inputs. Synthetic values only.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { sha256Hex } from "../../../src/core/hash";
import { canonical } from "../../../src/core/canonical";
import type { Json } from "../../../src/core/canonical";
import { criterionRows } from "../../../src/core/criterion";
import type { CriterionInputs } from "../../../src/core/criterion";
import { keyOf, versionOf } from "../../../src/core/register";
import type { Snapshot } from "../../../src/core/register";
import type { Card } from "../../../src/core/types";
import { verifyCriterion } from "../../../src/core/verify";
import { rootComponents } from "../../../src/pipeline/components";
import { stageFrom } from "../../../src/pipeline/manifests";
import type { StageManifest } from "../../../src/pipeline/manifests";
import { compareRowsOf } from "../../../src/pipeline/stages/compare";
import { CRITERION_COLUMNS } from "../../../src/pipeline/stages/criterion";
import { forgeCriterion } from "../../helpers/criterion-forge";
import { GAP, HOLE, healthPipeline, makeRoot, ofType, person, rig, WINDOW } from "./rig";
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
const key = keyOf({ control: "c-proxy-up", entities: ["proxy"] });
const exception = (expiry: string) => ({
  id: `exceptions/${key}/1`, register: "exceptions" as const, key, n: 1, op: "grant" as const,
  body: { subject: { control: "c-proxy-up", entities: ["proxy"] }, owner: ["ao"], reason: "a known outage", expiry, conditions: [], at: "2026-11-01T00:00:00.000Z" },
});
const snapshot = (...e: ReturnType<typeof exception>[]): Snapshot => ({ format: 1, entries: e as never });

function make(snap: Snapshot | null, steps?: string[]): Rig {
  const base = healthPipeline(root.root);
  const criterion = stageFrom({ kind: "stage", id: "criterion", title: "Criterion", order: 3, runs: "script", role: "criterion", on_pass: null, on_fail: null, criterion: { controls: "stack-controls" } }, H64, "Criterion", true) as StageManifest;
  const research = { ...base.stages[1]!, on_pass: "criterion" };
  const pipeline = { ...base, stages: [base.stages[0]!, research, criterion], ...(snap === null ? {} : { register_reads: ["exceptions" as const] }) };
  const r = rig(root.root, { pipeline });
  open.push(r);
  const comps = rootComponents(r.deps.registry);
  r.deps.components = { get: (s: string, kind: string, id: string) => (kind === "controls" && id === "stack-controls" ? (manifest as never) : comps.get(s, kind, id)), items: () => comps.items() };
  if (snap !== null) r.deps.registers = { version: () => ({ version: versionOf(snap), head: { seq: 2, hash: "b".repeat(64) }, snapshot: snap }) };
  void steps;
  return r;
}
async function run(r: Rig, accept: { steps?: string[]; budgets?: Record<string, number> } = { budgets: { s1: 1000 } }) {
  r.engine.start(person);
  await r.engine.advance();
  r.engine.acceptPlan({ actor: person, ...accept });
  return r.engine.advance();
}
const cardOf = (r: Rig): Card => ofType(r.s, "card.created").map((e) => e.payload.card).find((c) => c.derived?.by === "criterion")!;
const cell = (c: Card, row: Json[], col: string): Json => row[c.columns.indexOf(col)]!;
const inputsOf = (r: Rig, c: Card): CriterionInputs => JSON.parse(r.s.blobs.text(c.derived!.inputs.blob)) as CriterionInputs;

test("the criterion tests each control in code and writes one card of measured items, each with its control; a waived deviation stays deviate", async () => {
  const snap = snapshot(exception("2030-01-01T00:00:00.000Z"));
  const r = make(snap);
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  const c = cardOf(r);
  expect(c).toMatchObject({ kind: "result", made_by: "system", query: null, source: null });
  expect(c.columns).toEqual([...CRITERION_COLUMNS]);
  const rows = c.rows;
  const proxy = rows.filter((row) => cell(c, row, "control") === "c-proxy-up");
  expect(proxy.map((row) => [cell(c, row, "verdict"), cell(c, row, "basis"), cell(c, row, "from"), cell(c, row, "to"), cell(c, row, "waived_entry"), cell(c, row, "waived_expiry")]))
    .toEqual([["deviate", "measured", HOLE.from, HOLE.to, `exceptions/${key}/1`, "2030-01-01T00:00:00.000Z"]]);
  const wifi = rows.filter((row) => cell(c, row, "control") === "c-wifi-up");
  expect(wifi.map((row) => [cell(c, row, "verdict"), cell(c, row, "basis"), cell(c, row, "waived_entry")])).toEqual([["conform", "measured", null]]);
  // recorded first, then recomputed over what was recorded: the same rows
  const inputs = inputsOf(r, c);
  expect(inputs.controls).toMatchObject({ id: "stack-controls", hash: manifest.hash });
  expect(inputs.register).toEqual({ version: versionOf(snap), snapshot: snap });
  expect(inputs.window).toEqual({ from: WINDOW.from!, to: WINDOW.to! });
  const again = criterionRows(inputs, compareRowsOf(r.s, r.deps.registry));
  expect(again.waived).toBe(1);
  expect(c.body).toMatch(/1 deviate \(1 waived\), 0 unknown, 1 conform\. 2 of 2 controls measured/);
  const fin = ofType(r.s, "stage.finished").find((e) => e.payload.stage === "criterion")!;
  expect(JSON.parse(r.s.blobs.text(fin.payload.output!.blob))).toEqual({ items: again.items, coverage: { checked: 2, in_scope: 2 }, waived: 1 } as unknown as Json);
  // the controls file is kept in the case under its hash
  expect(r.s.blobs.text(manifest.hash)).toBe(TEXT);
});

test("an exception that has expired at the item's instant, or is for another control, waives nothing; the verdict is deviate either way", async () => {
  const expired = make(snapshot(exception("2026-11-19T08:00:00.000Z")));
  await run(expired);
  const a = cardOf(expired);
  const rowA = a.rows.find((row) => cell(a, row, "control") === "c-proxy-up")!;
  expect([cell(a, rowA, "verdict"), cell(a, rowA, "waived_entry")]).toEqual(["deviate", null]);
  const other = make(snapshot({ ...exception("2030-01-01T00:00:00.000Z"), body: { ...exception("2030-01-01T00:00:00.000Z").body, subject: { control: "c-wifi-up", entities: ["proxy"] } } }));
  await run(other);
  const b = cardOf(other);
  expect(b.rows.every((row) => cell(b, row, "waived_entry") === null)).toBe(true);
});

test("a step left out gives unknown, never conform; a run that reads no register records none", async () => {
  const r = make(null);
  await run(r, { steps: ["s2"] });
  const c = cardOf(r);
  const proxy = c.rows.filter((row) => cell(c, row, "control") === "c-proxy-up");
  expect(proxy.map((row) => [cell(c, row, "verdict"), cell(c, row, "observed")])).toEqual([["unknown", "not measured"]]);
  expect(inputsOf(r, c).register).toBeNull();
  expect(r.s.state.registers).toBeUndefined();
});

test("a controls file read from a YAML manifest (its text null, as the registry gives it) is read from the content store by its hash, and kept in the case", async () => {
  const r = make(null);
  const comps = rootComponents(r.deps.registry);
  const yamlManifest = { ...manifest, text: null };
  r.deps.components = { get: (s: string, kind: string, id: string) => (kind === "controls" && id === "stack-controls" ? (yamlManifest as never) : comps.get(s, kind, id)), items: () => comps.items() };
  const bytes = new TextEncoder().encode(TEXT);
  r.deps.content = { has: (h: string) => h === manifest.hash, get: (h: string) => (h === manifest.hash ? bytes : new Uint8Array()) } as never;
  expect(await run(r)).toMatchObject({ status: "finished", outcome: "completed" });
  expect(cardOf(r).rows.length).toBe(2);
  expect(r.s.blobs.text(manifest.hash)).toBe(TEXT);
  expect(verifyCriterion(r.s.dir)).toEqual({ ok: true, cards: 1, problem: null });
  // a content store that holds other bytes under the hash is refused: the run never reads what it did not lock
  const other = make(null);
  other.deps.components = { get: (s: string, kind: string, id: string) => (kind === "controls" && id === "stack-controls" ? (yamlManifest as never) : comps.get(s, kind, id)), items: () => comps.items() };
  other.deps.content = { has: () => true, get: () => new TextEncoder().encode("kind: controls\n") } as never;
  other.engine.start(person);
  await other.engine.advance();
  other.engine.acceptPlan({ actor: person, budgets: { s1: 1000 } });
  expect(JSON.stringify(await other.engine.advance())).toContain("are not the bytes the run locked");
});

test("a stage whose controls the run did not bind stalls with a sentence", async () => {
  const r = make(null);
  const base = rootComponents(r.deps.registry);
  r.deps.components = { get: (s: string, kind: string, id: string) => (kind === "controls" ? null : base.get(s, kind, id)), items: () => base.items() };
  r.engine.start(person);
  await r.engine.advance();
  r.engine.acceptPlan({ actor: person, budgets: { s1: 1000 } });
  const s = await r.engine.advance();
  expect(JSON.stringify(s)).toContain("are not among the components this run bound");
});

test("verify recomputes the criterion card; a clean one verifies", async () => {
  const r = make(snapshot(exception("2030-01-01T00:00:00.000Z")));
  await run(r);
  expect(verifyCriterion(r.s.dir)).toEqual({ ok: true, cards: 1, problem: null });
});

const FORGERIES: [string, (i: CriterionInputs) => CriterionInputs, ((c: Card) => Card) | undefined, RegExp][] = [
  ["a snapshot blob with an extra waiver", (i) => ({ ...i, register: { ...i.register!, snapshot: snapshot(exception("2030-01-01T00:00:00.000Z"), { ...exception("2030-01-01T00:00:00.000Z"), id: `exceptions/${keyOf({ control: "c-wifi-up", entities: ["wifi"] })}/1`, key: keyOf({ control: "c-wifi-up", entities: ["wifi"] }), body: { ...exception("2030-01-01T00:00:00.000Z").body, subject: { control: "c-wifi-up", entities: ["wifi"] } } }) } }), undefined, /register snapshot it records is not the one its run was bound to/],
  ["an exception that expired, moved later in the recorded snapshot", (i) => ({ ...i, register: { ...i.register!, snapshot: snapshot(exception("2031-01-01T00:00:00.000Z")) } }), undefined, /register snapshot it records is not the one its run was bound to/],
  ["a register version that is not the run's", (i) => ({ ...i, register: { ...i.register!, version: "c".repeat(64) } }), undefined, /register version it records is not the one its run was bound to/],
  ["no register recorded for a bound run", (i) => ({ ...i, register: null }), undefined, /bound to a register version and it records none/],
  ["an item flipped from conform to deviate", (i) => i, (c) => ({ ...c, rows: c.rows.map((row) => (cell(c, row, "control") === "c-wifi-up" ? row.map((v, k) => (c.columns[k] === "verdict" ? "deviate" : v)) : row)) }), /row \d+ is recorded as/],
  ["an item marked waived with no entry", (i) => i, (c) => ({ ...c, rows: c.rows.map((row) => (cell(c, row, "control") === "c-wifi-up" ? row.map((v, k) => (c.columns[k] === "waived_entry" ? "exceptions/x.0123456789ab/1" : c.columns[k] === "waived_expiry" ? "2030-01-01T00:00:00.000Z" : v)) : row)) }), /row \d+ is recorded as/],
  ["a waiver removed from a covered item", (i) => i, (c) => ({ ...c, rows: c.rows.map((row) => row.map((v, k) => (c.columns[k] === "waived_entry" || c.columns[k] === "waived_expiry" ? null : v))) }), /row \d+ is recorded as/],
  ["a controls hash of another version", (i) => ({ ...i, controls: { ...i.controls, hash: "d".repeat(64) } }), undefined, /controls file it records is not recorded in the case under its hash/],
  ["a control changed in the recorded controls", (i) => ({ ...i, controls: { ...i.controls, controls: i.controls.controls.map((c) => (c.id === "c-proxy-up" ? { ...c, test: { ...c.test, min: 2 } } : c)) as never } }), undefined, /controls it records are not the controls of the file recorded under their hash/],
];
for (const [name, edit, card, why] of FORGERIES) {
  test(`criterion forgery, hashes and rows recomputed: ${name}`, async () => {
    const r = make(snapshot(exception("2030-01-01T00:00:00.000Z")));
    await run(r);
    forgeCriterion(r.s.dir, edit, card);
    const v = verifyCriterion(r.s.dir);
    expect(v.ok).toBe(false);
    expect(v.problem ?? "").toMatch(why);
  });
}
void canonical;
