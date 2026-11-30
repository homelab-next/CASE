// Slice 20, Task 3 Part B: the deadline vocabulary a loop declares (the manifest key `deadlines`) and the handoff key `on_deadline`. Pure.
import { expect, test } from "bun:test";
import { deadlineProblem, DEADLINE_WITHIN, withinMs } from "../../src/core/deadline";
import { handoffProblem } from "../../src/core/handoff";

const ok = { id: "report-due", starts: "fired", within: "2d", product: { kind: "assessment" } };

test("within is a whole number of minutes, hours or days, from one minute to 400 days", () => {
  expect([withinMs("1m"), withinMs("90m"), withinMs("36h"), withinMs("2d"), withinMs("400d")]).toEqual([60_000, 5_400_000, 129_600_000, 172_800_000, 34_560_000_000]);
  for (const bad of ["0m", "401d", "9601h", "30s", "1.5h", "d", "", "2w", "-1d", "1 d"]) expect(withinMs(bad)).toBeNull();
  expect(DEADLINE_WITHIN).toMatch(/1 minute to 400 days/);
});

test("a deadline: an id, how it starts, within, the product that meets it", () => {
  expect(deadlineProblem(ok)).toBeNull();
  expect(deadlineProblem({ ...ok, starts: { signed: "publish" }, product: { kind: "assessment", variant: "weekly" }, on_lapse: "late" })).toBeNull();
  expect(deadlineProblem({ ...ok, id: "Bad Id" })).toMatch(/id matches/);
  expect(deadlineProblem({ ...ok, starts: "later" })).toMatch(/starts is "fired" or \{ signed: <stage> \}/);
  expect(deadlineProblem({ ...ok, starts: { signed: "" } })).toMatch(/starts is "fired" or/);
  expect(deadlineProblem({ ...ok, starts: { signed: "a", other: 1 } })).toMatch(/starts is "fired" or/);
  expect(deadlineProblem({ ...ok, within: "30s" })).toMatch(/1 minute to 400 days/);
  expect(deadlineProblem({ ...ok, within: "401d" })).toMatch(/1 minute to 400 days/);
  expect(deadlineProblem({ ...ok, product: {} })).toMatch(/product is a kind/);
  expect(deadlineProblem({ ...ok, product: { kind: "nonsense" } })).toMatch(/not a product kind/);
  expect(deadlineProblem({ ...ok, extra: 1 })).toMatch(/unknown key "extra"/);
  expect(deadlineProblem("x")).toMatch(/is a mapping/);
});

test("a handoff may be fired by a lapsed deadline: notify and escalate only, and not with on_product", () => {
  const notify = { id: "late", edge: "notify", owner_seat: "soc-lead", on_deadline: "report-due" };
  expect(handoffProblem(notify, null)).toBeNull();
  expect(handoffProblem({ id: "up", edge: "escalate", signers: { seats: ["soc-l2"] }, on_deadline: "report-due" }, null)).toBeNull();
  expect(handoffProblem({ id: "s", edge: "spawn", loop: "other", on_deadline: "report-due" }, null)).toMatch(/notify or an escalate/);
  expect(handoffProblem({ id: "r", edge: "request", loop: "other", signers: { seats: ["ao"] }, on_deadline: "report-due" }, null)).toMatch(/notify or an escalate/);
  expect(handoffProblem({ ...notify, on_product: { kind: "assessment" } }, null)).toMatch(/on_deadline or on_product, not both/);
  expect(handoffProblem({ ...notify, on_deadline: 5 }, null)).toMatch(/on_deadline names a deadline/);
  expect(handoffProblem({ ...notify, on_deadline: "" }, null)).toMatch(/on_deadline names a deadline/);
  expect(handoffProblem({ ...notify, fan_out: { per: "entities", cap: 2 } }, null)).toMatch(/a deadline-fired handoff has no fan-out/);
});
