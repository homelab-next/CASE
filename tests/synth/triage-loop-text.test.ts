// The stack triage loop's text (version bump in this slice): a triage analyst reads the alert's own detail first, then punts only when a lookup remains.
// Plan part: the plan stage's guidance and the refusal of a plan with no alert-detail step, for intake-triage only. Pure: no model, no lake.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { planFirstOf } from "../../src/pipeline/loops";
import { loopPlanProblem } from "../../src/pipeline/plans";

const REPO = join(import.meta.dir, "..", "..");
const text = (p: string): string => readFileSync(join(REPO, p), "utf8");
const yaml = (p: string): Record<string, unknown> => Bun.YAML.parse(text(p)) as Record<string, unknown>;

const registry = (ids: string[]) => ({ pivot: (id: string) => (ids.includes(id) ? ({ id, from: "alert", to: "alert" } as never) : null) });
const step = (pivot: string) => ({ pivot });
const TRIAGE_FIRST_PIVOT = "alert_to_details";
const HAS = registry([TRIAGE_FIRST_PIVOT, "host_to_ci"]);

test("the first pivot of a triage plan is alert_to_details", () => {
  expect(TRIAGE_FIRST_PIVOT).toBe("alert_to_details");
});

test("a triage plan with free steps only is refused with a sentence naming alert_to_details", () => {
  const why = loopPlanProblem(planFirstOf({ id: "intake-triage" }), { steps: [step("host_to_ci"), step("host_to_changes")] }, HAS);
  expect(why).not.toBeNull();
  expect(why).toContain("alert_to_details");
});

test("a triage plan with an alert_to_details step is accepted", () => {
  expect(loopPlanProblem(planFirstOf({ id: "intake-triage" }), { steps: [step("alert_to_details"), step("host_to_ci")] }, HAS)).toBeNull();
});

test("other loops, and a registry that has no such pivot, are not touched", () => {
  expect(loopPlanProblem(planFirstOf({ id: "investigation" }), { steps: [step("host_to_ci")] }, HAS)).toBeNull();
  expect(loopPlanProblem(planFirstOf({ id: "incident-response" }), { steps: [] }, HAS)).toBeNull();
  expect(loopPlanProblem(planFirstOf({ id: "intake-triage" }), { steps: [step("host_to_ci")] }, registry(["host_to_ci"]))).toBeNull();
});

test("the stack profile's plan stage carries the plan procedure, which says the first step reads the alert detail before any context lookup", () => {
  const profile = yaml("synth/layouts/stack/context/intake-triage-profile.yaml") as { stages: Record<string, { procedure?: string }> };
  expect(profile.stages.plan!.procedure).toBe("triage-plan-sop");
  const sop = text("synth/layouts/stack/context/procedures/triage-plan-sop.md");
  expect(sop).toContain("kind: procedure");
  expect(sop).toContain("id: triage-plan-sop");
  expect(sop).toContain("alert_to_details");
  expect(sop).toMatch(/first/i);
  expect(sop).toMatch(/before any (context|CMDB|free)/i);
});

// Assemble part: the stack triage assemble procedure's decision guide.
test("the stack profile's assemble stage uses its own procedure, and the generic assemble procedure is unchanged", () => {
  const profile = yaml("synth/layouts/stack/context/intake-triage-profile.yaml") as { stages: Record<string, { procedure?: string }> };
  expect(profile.stages["assemble-triage"]!.procedure).toBe("triage-assemble-sop");
  const generic = text("sample/context/procedures/assemble.md");
  expect(generic).not.toContain("needs-info");
});

test("the triage assemble procedure says when needs-info is acceptable, to pick a side once the alert detail and host context are read, and the cost asymmetry", () => {
  const sop = text("synth/layouts/stack/context/procedures/triage-assemble-sop.md");
  expect(sop).toContain("id: triage-assemble-sop");
  for (const d of ["tp-escalate", "benign-tp", "fp", "duplicate", "needs-info"]) expect(sop).toContain(d);
  expect(sop).toMatch(/needs-info[^.]*lookup[^.]*(could|can) still (run|make)/i);
  expect(sop).toMatch(/unreadable/i);
  expect(sop).toMatch(/pick a side/i);
  expect(sop).toMatch(/what would change your mind/i);
  expect(sop).toMatch(/missing a real threat is the most expensive/i);
});

test("the triage assemble procedure keeps the evidence rules: no silence as a reason, an empty result is a gap, reason from the positive evidence read", () => {
  const sop = text("synth/layouts/stack/context/procedures/triage-assemble-sop.md");
  expect(sop).toContain("Never give silence as a reason");
  expect(sop).toContain("is a gap");
  expect(sop).toMatch(/not proof of absence/i);
  expect(sop).toMatch(/positive evidence/i);
  // the generic procedure's own sentences are carried over as they were
  for (const line of text("sample/context/procedures/assemble.md").split("\n").slice(5)) expect(sop).toContain(line);
});

// Version part: the loop's text changed, so each layer's intake-triage moves up one (org is stack + 1, insider org + 1); no other loop moves.
test("intake-triage is version 4 in the stack layer, 5 in the org layer and 6 in the insider layer", () => {
  expect(yaml("synth/layouts/stack/loops/intake-triage.yaml").version).toBe(4);
  expect(yaml("synth/layouts/stack-org/loops/intake-triage.yaml").version).toBe(5);
  expect(yaml("synth/layouts/stack-insider/loops/intake-triage.yaml").version).toBe(6);
});
