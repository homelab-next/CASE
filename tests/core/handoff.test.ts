// Slice 19, Task 2: the handoff declaration and the shapes of its six entries (browser-safe vocabulary).
import { expect, test } from "bun:test";
import { handoffId, handoffProblem, HANDOFF_EDGES, HANDOFF_LIMITS, isCapped, isDecided, isMade, isReceived, isSettled } from "../../src/core/handoff";

const seats = new Set(["incident-commander", "soc-analyst", "infrastructure-engineer"]);
const request = { id: "tp-hub", edge: "request", loop: "incident-response", signers: { seats: ["incident-commander"], sod: ["not-requester"] } };

test("the edges and limits are the slice's", () => {
  expect([...HANDOFF_EDGES]).toEqual(["spawn", "request", "notify", "escalate"]);
  expect(HANDOFF_LIMITS.fan_out_max).toBe(64);
  expect(handoffId("run-1", "tp-hub", 0)).toBe("run-1/tp-hub/0");
});

test("a well-formed spawn, request, notify and escalate are taken", () => {
  expect(handoffProblem({ id: "tp-spawn", edge: "spawn", loop: "investigation", on_product: { kind: "triage-note" }, when: { route: "investigation" } }, seats)).toBeNull();
  expect(handoffProblem(request, seats)).toBeNull();
  expect(handoffProblem({ id: "tell", edge: "notify" }, seats)).toBeNull();
  expect(handoffProblem({ id: "up", edge: "escalate", signers: { seats: ["incident-commander"] } }, seats)).toBeNull();
  expect(handoffProblem({ id: "each", edge: "request", loop: "action-request", signers: { seats_from: "owner" }, fan_out: { per: "to_change", cap: 8 }, owner_seat: "owner" }, seats)).toBeNull();
});

test("a declaration that cannot be used is refused with its sentence", () => {
  expect(handoffProblem({ ...request, signers: undefined }, seats)).toBe("handoff tp-hub: a request names the signers that accept it");
  expect(handoffProblem({ id: "s", edge: "spawn", loop: "x", signers: { seats: ["soc-analyst"] } }, seats)).toBe("handoff s: a spawn names no signers");
  expect(handoffProblem({ ...request, signers: { seats: ["incident-commander"], sod: ["not-author"] } }, seats)).toContain("the only separation-of-duties clause a handoff takes is not-requester");
  expect(handoffProblem({ ...request, signers: { seats: ["incident-commander"], quorum: 2 } }, seats)).toBe("handoff tp-hub: a handoff is accepted by one signer (quorum 1)");
  expect(handoffProblem({ ...request, signers: { seats: ["wizard"] } }, seats)).toContain("not a seat kind");
  expect(handoffProblem({ id: "e", edge: "escalate", loop: "x", signers: { seats: ["incident-commander"] } }, seats)).toBe("handoff e: an escalate stays in its case, so it names no loop");
  expect(handoffProblem({ id: "x", edge: "child", loop: "x" }, seats)).toContain("edge is one of spawn, request, notify, escalate");
  expect(handoffProblem({ id: "f", edge: "spawn", loop: "x", fan_out: { per: "entities", cap: 65 } }, seats)).toContain("over the most a fan-out may have (64)");
  expect(handoffProblem({ id: "f", edge: "spawn", loop: "x", fan_out: { per: "entities", cap: 17 } }, seats, 16)).toContain("(16)");
  expect(handoffProblem({ id: "f", edge: "spawn", loop: "x", fan_out: { per: "entities" } }, seats)).toBe("handoff f: a fan-out declares a cap of 1 or more");
  expect(handoffProblem({ id: "f", edge: "spawn", loop: "x", surprise: 1 }, seats)).toBe(`handoff f has an unknown key "surprise"`);
  expect(handoffProblem({ id: "Bad Id", edge: "spawn", loop: "x" }, seats)).toContain("a handoff's id matches");
});

test("the six entries' shape guards", () => {
  const ref = { blob: "a".repeat(64), bytes: 3 };
  const made = { id: "r/h/0", edge: "spawn", loop: "x", slot: 0, to: null, from: { run: "r", stage: "publish", draft_hash: "b".repeat(64), n: 1 }, input_hash: "c", inputs: ref, depth: 1, floor: "TLP:GREEN", receiver: { case: "CASE-2", origin: "d" } };
  expect(isMade(made)).toBe(true);
  expect(isMade({ ...made, edge: "child" })).toBe(false);
  expect(isMade({ ...made, floor: "TLP:PINK" })).toBe(false);
  const received = { id: "r/h/0", edge: "request", sender: { case: "CASE-1", run: "r", stage: "publish" }, product_hash: "b", input_hash: "c", floor: "TLP:GREEN", requested: true, requested_by: { person: "p" }, delivered: ref };
  expect(isReceived(received)).toBe(true);
  expect(isReceived({ ...received, requested_by: { person: "p", persona: "q" } })).toBe(false);
  expect(isDecided({ id: "r/h/0", seat: "ic", simulated: true, played_by: "p" })).toBe(true);
  expect(isDecided({ id: "r/h/0", seat: "ic", simulated: false })).toBe(false);
  expect(isSettled({ id: "r/h/0", outcome: "accepted", head: { seq: 3, hash: "h" } })).toBe(true);
  expect(isSettled({ id: "r/h/0", outcome: "maybe", head: { seq: 3, hash: "h" } })).toBe(false);
  expect(isCapped({ handoff: "h", run: "r", offered: 9, kept: 6 })).toBe(true);
  expect(isCapped({ handoff: "h", run: "r", offered: 3, kept: 6 })).toBe(false);
});

test("seats_from is owner (an item's owner) or unit (the unit the product names); anything else is refused", () => {
  const unit = { id: "unit-owner", edge: "request", loop: "access-action", signers: { seats_from: "unit", sod: ["not-requester"] }, on_product: { kind: "triage-note" } };
  expect(handoffProblem(unit, seats)).toBeNull();
  expect(handoffProblem({ ...unit, signers: { seats_from: "unit", seats: ["soc-analyst"] } }, seats)).toBe("handoff unit-owner: signers names seats or seats_from, not both");
  expect(handoffProblem({ ...unit, signers: { seats_from: "team" } }, seats)).toBe("handoff unit-owner: seats_from is owner or unit");
});

// ---------- slice 23: a handoff may be conditional on an assessment's inquiry label ----------
test("a handoff's when may be an equality on an assessment's inquiry, one of the closed list", () => {
  const seats = new Set(["soc-analyst"]);
  expect(handoffProblem({ id: "breach", edge: "spawn", loop: "breach-assessment", on_product: { kind: "assessment" }, when: { inquiry: "violation" } }, seats)).toBeNull();
  expect(handoffProblem({ id: "breach", edge: "spawn", loop: "breach-assessment", on_product: { kind: "assessment" }, when: { inquiry: "bogus" } }, seats)).toContain("when");
  expect(handoffProblem({ id: "breach", edge: "spawn", loop: "breach-assessment", on_product: { kind: "assessment" }, when: { verdict: "hostile" } }, seats)).toContain("when");
});
