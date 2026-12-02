// Slice 24, Task 3 (legal hold, ruling R6; its own commit, droppable): hold.placed and hold.released, each signed by the authorizer and by counsel (two different signers), at most 4 holds a case, a hold on the
// case or on up to 16 exhibits for a reason code. isHeld says whether any hold stands. Nothing here reads a label or who is asking, and no refusal text names one.
import { expect, test } from "bun:test";
import { HOLD_LIMITS, HOLD_REASONS, HOLD_SEATS, holdPayloadProblem, heldRefusal, isHeld } from "../../src/core/hold";
import { fold } from "../../src/core/state";
import type { Entry } from "../../src/core/types";
import { EntryBuilder } from "../helpers/entries";

const PLACED = { hold: 1, scope: "case", ids: [] as string[], reason_code: "preservation-notice", seat: "authorizer" };
const RELEASED = { hold: 1, seat: "authorizer" };
const human = (id: string) => ({ kind: "human", id }) as const;

test("the limits and the seats are the ruling's: 4 holds a case, 16 exhibits a hold, authorizer and counsel", () => {
  expect(HOLD_LIMITS).toMatchObject({ holds: 4, ids: 16 });
  expect([...HOLD_SEATS]).toEqual(["authorizer", "counsel"]);
  expect([...HOLD_REASONS]).toEqual(["preservation-notice", "pending-referral", "counsel-direction"]);
});

test("each entry has exactly its keys; a hold names a case or up to 16 exhibits; every reason is one of the three codes", () => {
  expect(holdPayloadProblem("hold.placed", PLACED)).toBeNull();
  expect(holdPayloadProblem("hold.released", RELEASED)).toBeNull();
  expect(holdPayloadProblem("hold.placed", { ...PLACED, extra: 1 })).not.toBeNull();
  for (const k of Object.keys(PLACED)) { const { [k]: _g, ...rest } = PLACED as Record<string, unknown>; expect(holdPayloadProblem("hold.placed", rest), k).not.toBeNull(); }
  for (const k of Object.keys(RELEASED)) { const { [k]: _g, ...rest } = RELEASED as Record<string, unknown>; expect(holdPayloadProblem("hold.released", rest), k).not.toBeNull(); }
  const ex = (n: number) => Array.from({ length: n }, (_, i) => `EX-${4100 + i}`);
  expect(holdPayloadProblem("hold.placed", { ...PLACED, scope: "exhibit", ids: ex(16) })).toBeNull();
  expect(holdPayloadProblem("hold.placed", { ...PLACED, scope: "exhibit", ids: ex(17) })).toContain("16");
  expect(holdPayloadProblem("hold.placed", { ...PLACED, scope: "exhibit", ids: [] })).not.toBeNull();
  expect(holdPayloadProblem("hold.placed", { ...PLACED, scope: "case", ids: ["EX-4100"] })).not.toBeNull();
  expect(holdPayloadProblem("hold.placed", { ...PLACED, scope: "exhibit", ids: ["EX-4100", "EX-4100"] })).not.toBeNull();
  for (const bad of ["ex-4100", "EX-410", " EX-4100", 4100, null]) expect(holdPayloadProblem("hold.placed", { ...PLACED, scope: "exhibit", ids: [bad] }), String(bad)).not.toBeNull();
  for (const scope of ["Case", "exhibits", "", null, 1]) expect(holdPayloadProblem("hold.placed", { ...PLACED, scope }), String(scope)).not.toBeNull();
  for (const r of HOLD_REASONS) expect(holdPayloadProblem("hold.placed", { ...PLACED, reason_code: r })).toBeNull();
  for (const r of ["Preservation-Notice", "other", "", null, 3]) expect(holdPayloadProblem("hold.placed", { ...PLACED, reason_code: r }), String(r)).not.toBeNull();
  for (const n of [0, 5, 1.5, "1", null]) { expect(holdPayloadProblem("hold.placed", { ...PLACED, hold: n }), String(n)).not.toBeNull(); expect(holdPayloadProblem("hold.released", { ...RELEASED, hold: n }), String(n)).not.toBeNull(); }
  expect(holdPayloadProblem("hold.placed", { ...PLACED, hold: 4 })).toBeNull();
  for (const seat of ["examiner", "Authorizer", "", null]) { expect(holdPayloadProblem("hold.placed", { ...PLACED, seat }), String(seat)).not.toBeNull(); expect(holdPayloadProblem("hold.released", { ...RELEASED, seat }), String(seat)).not.toBeNull(); }
  expect(holdPayloadProblem("hold.placed", { ...PLACED, seat: "counsel" })).toBeNull();
  for (const type of ["hold.placed", "hold.released"] as const) {
    const ok = type === "hold.placed" ? PLACED : RELEASED;
    expect(holdPayloadProblem(type, { ...ok, simulated: true, played_by: "analyst" })).toBeNull();
    expect(holdPayloadProblem(type, { ...ok, simulated: true })).not.toBeNull();
    expect(holdPayloadProblem(type, { ...ok, played_by: "analyst" })).not.toBeNull();
    expect(holdPayloadProblem(type, { ...ok, simulated: false, played_by: "analyst" })).not.toBeNull();
  }
});

function state(steps: [string, unknown, Entry["actor"]][]) {
  const b = new EntryBuilder();
  b.add("case.created", { id: "case-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" });
  for (const [type, payload, actor] of steps) b.add(type as never, payload as never, { actor });
  return fold(b.entries);
}
const place = (n = 1, who = "analyst", seat = "authorizer", over: Record<string, unknown> = {}): [string, unknown, Entry["actor"]] => ["hold.placed", { ...PLACED, hold: n, seat, ...over }, human(who)];
const release = (n = 1, who = "analyst", seat = "authorizer"): [string, unknown, Entry["actor"]] => ["hold.released", { hold: n, seat }, human(who)];

test("a case with no hold has no holds key and is not held", () => {
  const s = state([]);
  expect(Object.keys(s)).not.toContain("holds");
  expect(isHeld(s)).toBe(false);
  expect(heldRefusal(s)).toBeNull();
});

test("a hold stands once the authorizer and counsel, two different signers, have signed it; one signature alone is not a hold; releasing takes both again", () => {
  expect(isHeld(state([place()]))).toBe(false);
  const both = state([place(), place(1, "colleague", "counsel")]);
  expect(both.skipped).toEqual([]);
  expect(isHeld(both)).toBe(true);
  expect(heldRefusal(both)).toContain("hold 1");
  expect(heldRefusal(both)).toContain("preservation-notice");
  expect(isHeld(state([place(), place(1, "colleague", "counsel"), release()]))).toBe(true);
  const freed = state([place(), place(1, "colleague", "counsel"), release(), release(1, "colleague", "counsel")]);
  expect(freed.skipped).toEqual([]);
  expect(isHeld(freed)).toBe(false);
});

test("a hold on exhibits stands the same; the refusal names the exhibits, not a label", () => {
  const s = state([place(1, "analyst", "authorizer", { scope: "exhibit", ids: ["EX-4100"] }), place(1, "colleague", "counsel", { scope: "exhibit", ids: ["EX-4100"] })]);
  expect(isHeld(s)).toBe(true);
  expect(heldRefusal(s)).toContain("EX-4100");
  expect(heldRefusal(s)).not.toMatch(/TLP|compartment|clearance|label|insider|privileged/i);
});

test("an entry is skipped: one signer on both seats, a seat twice, another reason or scope, a hold out of order, an agent or a system, a release of nothing, a release before the hold stands", () => {
  const skipped = (steps: [string, unknown, Entry["actor"]][]) => state(steps).skipped.length;
  expect(skipped([place(), place(1, "analyst", "counsel")])).toBe(1);
  expect(skipped([place(), place(1, "colleague", "authorizer")])).toBe(1);
  expect(skipped([place(), place(1, "colleague", "counsel", { reason_code: "pending-referral" })])).toBe(1);
  expect(skipped([place(), place(1, "colleague", "counsel", { scope: "exhibit", ids: ["EX-4100"] })])).toBe(1);
  expect(skipped([place(2)])).toBe(1);
  expect(skipped([["hold.placed", PLACED, { kind: "system", id: "x" }]])).toBe(1);
  expect(skipped([["hold.placed", PLACED, { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" }]])).toBe(1);
  expect(skipped([release()])).toBe(1);
  expect(skipped([place(), release()])).toBe(1);
  expect(skipped([place(), place(1, "colleague", "counsel"), release(1, "analyst", "counsel"), release(1, "analyst", "authorizer")])).toBe(1);
});

test("four holds in a case: the fourth is held, the fifth is skipped, and a released hold still counts toward the four", () => {
  const stand = (n: number): [string, unknown, Entry["actor"]][] => [place(n), place(n, "colleague", "counsel")];
  const four = state([...stand(1), ...stand(2), ...stand(3), ...stand(4)]);
  expect(four.skipped).toEqual([]);
  expect(four.holds!.holds).toHaveLength(4);
  const five = state([...stand(1), ...stand(2), ...stand(3), ...stand(4), place(5)]);
  expect(five.skipped).toHaveLength(1);
  const released = state([...stand(1), release(1), release(1, "colleague", "counsel"), ...stand(2), ...stand(3), ...stand(4), place(5)]);
  expect(isHeld(released)).toBe(true);
  expect(released.skipped).toHaveLength(1);
});
