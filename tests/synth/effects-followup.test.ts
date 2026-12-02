// Slice 25, task 5: the `action.followup` event source. One due item for each action of the store at its instant plus 24 hours, public facts only (the action's id, kind and target), once per occurrence
// `<action id>/24h`. It writes nothing and signs nothing; the case a trigger makes from it waits at its first gate.
import { expect, test } from "bun:test";
import type { ActionEntry } from "../../src/core/actstore";
import { actionFollowupSource, FOLLOWUP_SUBJECT } from "../../src/synth/events";

const H = 3_600_000;
const T0 = Date.parse("2026-10-03T10:00:00.000Z");
const iso = (ms: number): string => new Date(ms).toISOString();
const entry = (n: number, kind: ActionEntry["kind"], target: string, at: number): ActionEntry => ({
  id: `A-${String(n).padStart(4, "0")}`, kind, target, at: iso(at), seq: n + 1, n, actor: "person-1", source: { case: `CASE-${n}`, seq: 9, hash: "a".repeat(64) }, storeSeq: n + 1, ts: iso(at),
});
const ENTRIES = [entry(1, "isolate_host", "relay.example", T0), entry(2, "disable_account", "g.user.example", T0 + 5 * H)];

test("the subject is action.followup; any other subject has nothing due", () => {
  expect(FOLLOWUP_SUBJECT).toBe("action.followup");
  const s = actionFollowupSource(() => ENTRIES);
  expect(s.due("alert.item", iso(T0), iso(T0 + 48 * H))).toEqual([]);
  expect(s.due("action.followup ", iso(T0), iso(T0 + 48 * H))).toEqual([]);
});

test("one second before 24 hours nothing is due; at 24 hours exactly one is; the window's start is exclusive", () => {
  const s = actionFollowupSource(() => ENTRIES);
  expect(s.due(FOLLOWUP_SUBJECT, iso(T0), iso(T0 + 24 * H - 1000))).toEqual([]);
  const due = s.due(FOLLOWUP_SUBJECT, iso(T0), iso(T0 + 24 * H));
  expect(due.length).toBe(1);
  expect(due[0]).toMatchObject({ key: "A-0001/24h", at: iso(T0 + 24 * H), observables: [{ type: "host", value: "relay.example" }], window: { from: iso(T0), to: iso(T0 + 24 * H) } });
  expect(s.due(FOLLOWUP_SUBJECT, iso(T0 + 24 * H), iso(T0 + 24 * H + 1000))).toEqual([]);
  // the account's is a day after its own instant, typed as an account
  const both = s.due(FOLLOWUP_SUBJECT, iso(T0), iso(T0 + 48 * H));
  expect(both.map((d) => d.key)).toEqual(["A-0001/24h", "A-0002/24h"]);
  expect(both[1]!.observables).toEqual([{ type: "account", value: "g.user.example" }]);
});

test("a due item holds public facts only: no beat, stop, outcome or label", () => {
  const due = actionFollowupSource(() => ENTRIES).due(FOLLOWUP_SUBJECT, iso(T0), iso(T0 + 24 * H))[0]!;
  const text = JSON.stringify(due).toLowerCase();
  for (const word of ["beat", "stop", "took", "take", "harm", "contain", "verified", "partial", "failed", "residual", "world"]) expect(text, word).not.toContain(word);
  expect(due.question).toContain("A-0001");
});

test("it reads the store each time it is asked: a later action is offered when it is entered, an earlier call changed nothing", () => {
  const live: ActionEntry[] = [ENTRIES[0]!];
  const s = actionFollowupSource(() => live);
  expect(s.due(FOLLOWUP_SUBJECT, iso(T0), iso(T0 + 48 * H)).length).toBe(1);
  live.push(ENTRIES[1]!);
  expect(s.due(FOLLOWUP_SUBJECT, iso(T0), iso(T0 + 48 * H)).length).toBe(2);
  expect(s.due(FOLLOWUP_SUBJECT, iso(T0), iso(T0 + 48 * H)).length).toBe(2);
});
