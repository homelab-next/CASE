// Slice 25, task 4: the execute stage as a manifest and a rule. It is a role of a script stage with no model, tool, schema or gate; it names the seats whose approvals it waits for (each_seat, one signer from each, at least two
// kinds) and the run refuses to start when its rule cannot be used. The runner waits and signs nothing (tests/pipeline/actions.test.ts drives it); no GATES entry, StageDef.gate or org gate kind changed.
import { expect, test } from "bun:test";
import { executeRule } from "../../src/core/org";
import { GATES } from "../../src/core/types";
import { rulesProblem } from "../../src/pipeline/signoff";
import { stageFrom } from "../../src/pipeline/manifests";
import { loaded } from "../helpers/signed-case";
import { ACT_ORG } from "../helpers/action-case";

const BODY = { kind: "stage", order: 4, runs: "script", gate: null, tools: [], schema: null, model: null, on_pass: null, on_fail: null, id: "act", role: "execute" };
const SIGNERS = { seats: ["incident-commander", "system-administrator"], quorum: 2, each_seat: true as const };
const manifest = (over: Record<string, unknown> = {}) => stageFrom({ ...BODY, signers: SIGNERS, ...over } as never, "h".repeat(64), "act", true);

test("an execute stage is a script stage with no model, tool, schema or gate, naming each_seat signers", () => {
  expect(typeof manifest()).toBe("object");
  expect(manifest({ runs: "agent", model: { provider: "scripted", model: "m" } })).toMatch(/runs a script/);
  expect(manifest({ tools: ["list_cards"] })).toMatch(/runs a script/);
  expect(manifest({ schema: "frame-output" })).toMatch(/runs a script/);
  expect(manifest({ gate: "publish" })).toMatch(/no gate/);
  { const { signers: _s, ...none } = { ...BODY, signers: SIGNERS }; expect(stageFrom(none as never, "h".repeat(64), "act", true)).toMatch(/names the seats that approve/); }
  expect(manifest({ signers: { seats: ["incident-commander", "system-administrator"], quorum: 2 } })).toMatch(/names the seats that approve/);
  expect(manifest({ signers: { ...SIGNERS, extra: 1 } })).not.toBe("");
  // no other role takes signers without a gate
  expect(stageFrom({ ...BODY, role: "acquire", signers: SIGNERS } as never, "h".repeat(64), "x", true)).toMatch(/names no signers|signers/);
});

test("no gate kind was added: the gates are as they were", () => {
  expect([...GATES]).toEqual(["plan", "publish", "adopt"]);
});

test("the rule of an execute stage is each_seat, one signer from each seat kind, strengthened (never widened) by the org", () => {
  const org = loaded(ACT_ORG).org;
  const ok = executeRule({ signers: { ...SIGNERS, sod: [] } }, org, "act-loop", "act");
  expect(ok).toMatchObject({ seats: ["incident-commander", "system-administrator"], quorum: 2, each_seat: true });
  expect(executeRule({ signers: { seats: ["incident-commander", "system-administrator"], quorum: 1 } }, org, "act-loop", "act")).toHaveProperty("problem");
  expect(executeRule({ signers: { seats: ["incident-commander"], quorum: 1, each_seat: true } }, org, "act-loop", "act")).toHaveProperty("problem");
  expect(executeRule({}, org, "act-loop", "act")).toHaveProperty("problem");
});

test("a run does not start when an execute stage's rule cannot be used (an unknown seat kind)", () => {
  const good = manifest() as never;
  const bad = manifest({ signers: { seats: ["incident-commander", "not-a-seat-kind"], quorum: 2, each_seat: true } }) as never;
  expect(rulesProblem({ id: "act-loop", stages: [good] } as never, loaded(ACT_ORG).org, "act-loop")).toBeNull();
  expect(rulesProblem({ id: "act-loop", stages: [bad] } as never, loaded(ACT_ORG).org, "act-loop")).toContain("not a seat kind");
});
