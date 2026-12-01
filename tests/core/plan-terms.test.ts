// Slice 23, task 4a: a multi-signer plan gate's sign-offs each carry the hash of the terms they sign (the accepted steps, their budgets and the scope's hash); the acceptance must be the same terms.
import { expect, test } from "bun:test";
import { orgKinds } from "../../src/reference/roles";
import { effectiveRule } from "../../src/core/org";
import type { StageGate } from "../../src/core/org";
import { planTerms } from "../../src/core/plan-terms";

const H = "a".repeat(64);

test("the terms hash is a sha256 of the steps, the budgets and the scope hash, in the order the plan has them, and the order of the budgets' keys is no part of it", () => {
  const t = planTerms(["s1", "s3"], { s3: 5, s2: 1 }, H);
  expect(t).toMatch(/^[0-9a-f]{64}$/);
  expect(planTerms(["s1", "s3"], { s2: 1, s3: 5 }, H)).toBe(t);
  expect(planTerms(["s1"], { s3: 5, s2: 1 }, H)).not.toBe(t);
  expect(planTerms(["s1", "s3"], { s3: 6, s2: 1 }, H)).not.toBe(t);
  expect(planTerms(["s1", "s3"], { s3: 5, s2: 1 }, "b".repeat(64))).not.toBe(t);
  expect(planTerms(["s1", "s3"], { s3: 5, s2: 1 }, null)).not.toBe(t);
  expect(planTerms(["s3", "s1"], { s3: 5, s2: 1 }, H)).not.toBe(t);
});

const gate = (signers: StageGate["signers"], g: "plan" | "publish" = "plan"): StageGate => ({ gate: g, signers });

test("a plan gate may name a quorum above one (up to five); the same rule a publish gate follows", () => {
  const r = effectiveRule(gate({ seats: ["counsel", "hr-partner", "security-manager"], quorum: 3, sod: ["not-author"] }), null, "inquiry", "plan");
  expect(r).toMatchObject({ gate: "plan", stage: "plan", seats: ["counsel", "hr-partner", "security-manager"], quorum: 3, sod: ["not-author"] });
  expect(effectiveRule(gate({ seats: ["counsel", "hr-partner"], quorum: 6 }), null, "inquiry", "plan")).toMatchObject({ problem: expect.stringContaining("quorum") });
});

test("hr-partner is a seat kind that signs; requester still signs nothing", () => {
  expect(orgKinds().seatKinds.has("hr-partner")).toBe(true);
  expect(effectiveRule(gate({ seats: ["requester"], quorum: 1 }, "publish"), null, "inquiry", "publish")).toMatchObject({ problem: expect.stringContaining("requester") });
});
