// The action store (slice 25, R5): its entries' exact shapes, the fold with its skip rules (caps at and one over, an order that never goes back, a source entered once), and the class that writes it
// (stamped synthetic, only the engine, idempotent by source, refusals write nothing). Synthetic values only.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { ACTION_ID, actionIdOf, isEntered, isOpened } from "../../src/core/actguards";
import { ActionRefused, ActionStore, actionRefs, foldActions } from "../../src/core/actstore";
import { ACTION_LIMITS } from "../../src/core/effects";
import type { Entry } from "../../src/core/types";
import { NO_CHECK } from "../helpers/no-check";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), "actstore-")); dirs.push(d); return d; };

const AT = "2026-10-02T09:00:00.000Z";
const at = (s: number): string => new Date(Date.parse(AT) + s * 1000).toISOString();
const ENGINE = { kind: "system", id: "engine" };
const PERSON = { kind: "human", id: "analyst" };
const hash = (n: number): string => String(n).padStart(64, "b");
const ENTERED = (n: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({ id: actionIdOf(n), case: "case-1", seq: 10 + n, hash: hash(n), kind: "isolate_host", target: `host-${n}.example`, at: at(n), n, actor: "synth-person", ...over });
let seq = 0;
const E = (type: string, payload: unknown, actor: unknown = ENGINE): Entry => ({ seq: ++seq, ts: AT, case: "actions", actor, type, payload, cause: null, run: null, stage: null, job: null, prev_hash: "", hash: "" }) as unknown as Entry;
const fold = (synthetic: boolean, ...es: Entry[]) => { seq = 0; return foldActions([E("action.opened", { synthetic }), ...es].map((e, i) => ({ ...e, seq: i + 1 }))); };

test("action ids are A- and four digits, nothing else", () => {
  expect(actionIdOf(1)).toBe("A-0001");
  expect(actionIdOf(64)).toBe("A-0064");
  for (const ok of ["A-0001", "A-9999"]) expect(ACTION_ID.test(ok), ok).toBe(true);
  for (const bad of ["a-0001", "A-001", "A-00001", "A-0001 ", " A-0001", "A0001", "A-0001\n", "A-１２３４", "A-0O01"]) expect(ACTION_ID.test(bad), JSON.stringify(bad)).toBe(false);
});

test("the shape of action.opened and action.entered is exact: no unknown key, no alias, no coerced value", () => {
  expect(isOpened({ synthetic: true })).toBe(true);
  for (const bad of [{}, { synthetic: "true" }, { synthetic: 1 }, { synthetic: true, extra: 1 }, null, []]) expect(isOpened(bad), JSON.stringify(bad)).toBe(false);
  expect(isEntered(ENTERED(1))).toBe(true);
  expect(isEntered(ENTERED(2, { kind: "disable_account", target: "alice" }))).toBe(true);
  const bad: [string, Record<string, unknown>][] = [
    ["extra key", { ...ENTERED(1), reason: "x" }], ["id", { id: "A-1" }], ["id mismatch", { id: "A-0002" }], ["kind case", { kind: "Isolate_host" }], ["kind padded", { kind: "isolate_host " }], ["kind other", { kind: "restart_host" }],
    ["target empty", { target: "" }], ["target space", { target: "host 1.example" }], ["target 65 chars", { target: "h".repeat(65) }], ["target number", { target: 1 }], ["target non-ascii", { target: "hóst" }],
    ["at no ms", { at: "2026-10-02T09:00:00Z" }], ["at date only", { at: "2026-10-02" }], ["n string", { n: "1" }], ["n zero", { n: 0 }], ["seq zero", { seq: 0 }], ["seq string", { seq: "11" }], ["hash short", { hash: "b".repeat(63) }], ["hash upper", { hash: "B".repeat(64) }],
    ["case padded", { case: "case-1 " }], ["case empty", { case: "" }], ["actor upper", { actor: "Synth-Person" }], ["actor empty", { actor: "" }],
  ];
  for (const [name, over] of bad) expect(isEntered({ ...ENTERED(1), ...over }), name).toBe(false);
  for (const k of Object.keys(ENTERED(1))) { const { [k]: _gone, ...rest } = ENTERED(1); expect(isEntered(rest), `missing ${k}`).toBe(false); }
  // the target is held to a canonical 64-character spelling: 64 characters is fine
  expect(isEntered(ENTERED(1, { target: "h".repeat(64) }))).toBe(true);
});

test("the fold takes what the store writes and skips, with a reason, what it must not", () => {
  const s = fold(true, E("action.entered", ENTERED(1)), E("action.entered", ENTERED(2, { kind: "disable_account", target: "alice" })));
  expect(s.synthetic).toBe(true);
  expect(s.entries.map((e) => [e.id, e.kind, e.target, e.n, e.source.case])).toEqual([["A-0001", "isolate_host", "host-1.example", 1, "case-1"], ["A-0002", "disable_account", "alice", 2, "case-1"]]);
  expect(actionRefs(s)).toEqual([{ id: "A-0001", kind: "isolate_host", target: "host-1.example", at: at(1), seq: 2 }, { id: "A-0002", kind: "disable_account", target: "alice", at: at(2), seq: 3 }]);
  expect(s.skipped).toEqual([]);
  const skipped = (...es: Entry[]): string[] => fold(true, ...es).skipped.map((k) => k.reason);
  expect(skipped(E("action.entered", ENTERED(1), PERSON))).toEqual(["an action entry is written by the workbench"]);
  expect(skipped(E("action.entered", ENTERED(1), { kind: "system", id: "someone" }))).toEqual(["an action entry is written by the workbench"]);
  expect(skipped(E("action.entered", { ...ENTERED(1), extra: 1 }))).toEqual(["malformed action.entered"]);
  expect(skipped(E("action.entered", ENTERED(2)))).toEqual(["an action follows the one before it, counted from 1 with no gap"]);
  expect(skipped(E("action.entered", ENTERED(1)), E("action.entered", ENTERED(2, { seq: 11, hash: hash(1) })))).toEqual(["an action is entered once"]);
  expect(skipped(E("action.entered", ENTERED(1)), E("action.entered", ENTERED(2, { at: at(0) })))).toEqual(["an action's instant does not go back"]);
  expect(skipped(E("action.opened", { synthetic: true }))).toEqual(["the store is opened once, by its first entry"]);
  expect(fold(false, E("action.entered", ENTERED(1))).skipped.map((k) => k.reason)).toEqual(["an action is entered in a store stamped synthetic only"]);
  seq = 0;
  expect(foldActions([E("action.entered", ENTERED(1))]).skipped.map((k) => k.reason)).toEqual(["a store's first entry is action.opened"]);
  seq = 0;
  expect(foldActions([E("action.opened", { synthetic: true, extra: 1 })]).skipped.map((k) => k.reason)).toEqual(["malformed action.opened"]);
  seq = 0;
  expect(foldActions([E("action.opened", { synthetic: true }, PERSON)]).skipped.map((k) => k.reason)).toEqual(["an action entry is written by the workbench"]);
  // an entry of another type is passed over without a mark
  expect(fold(true, E("register.entered", {})).skipped).toEqual([]);
});

test("the caps hold at and one over: eight actions a case, sixty-four a setup", () => {
  const case8 = Array.from({ length: ACTION_LIMITS.per_case }, (_, i) => E("action.entered", ENTERED(i + 1)));
  expect(fold(true, ...case8).entries).toHaveLength(8);
  const over = fold(true, ...case8, E("action.entered", ENTERED(9)));
  expect(over.entries).toHaveLength(8);
  expect(over.skipped.map((k) => k.reason)).toEqual(["a case has at most 8 actions"]);
  // sixty-four over eight cases
  const all = (n: number): Entry[] => Array.from({ length: n }, (_, i) => E("action.entered", ENTERED(i + 1, { case: `case-${Math.floor(i / 8) + 1}` })));
  expect(fold(true, ...all(64)).entries).toHaveLength(64);
  const seventh = fold(true, ...all(64), E("action.entered", ENTERED(65, { case: "case-9" })));
  expect(seventh.entries).toHaveLength(64);
  expect(seventh.skipped.map((k) => k.reason)).toEqual(["a setup has at most 64 actions"]);
});

test("the store: stamped at open, one stamp only, entered by the engine alone, idempotent by source, refusals write nothing", () => {
  const dir = join(tmp(), "actions");
  const s = ActionStore.open(dir, { synthetic: true, now: () => AT });
  expect(s.state.synthetic).toBe(true);
  expect(s.head().seq).toBe(1);
  const a = s.enter({ case: "case-1", seq: 7, hash: hash(1) }, { kind: "isolate_host", target: "host-1.example", at: at(1), actor: "synth-person" }, NO_CHECK);
  expect(a).toMatchObject({ fresh: true, entry: { id: "A-0001", n: 1, kind: "isolate_host", target: "host-1.example", at: at(1), actor: "synth-person", source: { case: "case-1", seq: 7, hash: hash(1) } } });
  const again = s.enter({ case: "case-1", seq: 7, hash: hash(1) }, { kind: "isolate_host", target: "host-1.example", at: at(1), actor: "synth-person" }, NO_CHECK);
  expect(again.fresh).toBe(false);
  expect(again.entry.id).toBe("A-0001");
  expect(s.head().seq).toBe(2);
  // refusals: a bad shape, an instant that goes back, a ninth in a case; none writes
  const head = s.head();
  expect(() => s.enter({ case: "case-1", seq: 8, hash: hash(2) }, { kind: "isolate_host", target: "Host 2", at: at(2), actor: "synth-person" }, NO_CHECK)).toThrow(ActionRefused);
  expect(() => s.enter({ case: "case-1", seq: 8, hash: hash(2) }, { kind: "isolate_host", target: "host-2.example", at: at(0), actor: "synth-person" }, NO_CHECK)).toThrow("does not go back");
  expect(s.head()).toEqual(head);
  for (let i = 2; i <= 8; i++) s.enter({ case: "case-1", seq: 10 + i, hash: hash(i) }, { kind: "disable_account", target: `user-${i}`, at: at(i), actor: "synth-person" }, NO_CHECK);
  expect(() => s.enter({ case: "case-1", seq: 30, hash: hash(9) }, { kind: "disable_account", target: "user-9", at: at(9), actor: "synth-person" }, NO_CHECK)).toThrow("at most 8");
  expect(s.state.entries).toHaveLength(8);
  s.close();
  // reopened: the same state; a store stamped synthetic is not opened by a real workbench
  const t = ActionStore.open(dir, { synthetic: true, now: () => AT });
  expect(t.state.entries).toHaveLength(8);
  t.close();
  expect(() => ActionStore.open(dir, { synthetic: false, now: () => AT })).toThrow("stamped synthetic");
});

test("a real workbench's store takes no action: the stamp is real and an entry is refused", () => {
  const dir = join(tmp(), "actions");
  const s = ActionStore.open(dir, { synthetic: false, now: () => AT });
  expect(s.state.synthetic).toBe(false);
  expect(() => s.enter({ case: "case-1", seq: 7, hash: hash(1) }, { kind: "isolate_host", target: "host-1.example", at: at(1), actor: "synth-person" }, NO_CHECK)).toThrow("synthetic");
  expect(s.state.entries).toHaveLength(0);
  s.close();
  expect(() => ActionStore.open(dir, { synthetic: true, now: () => AT })).toThrow("stamped real");
});
