// Slice 25, task 5: an effects setup carries loops #50 change-request (with the execute stage, each_seat) and #51 effect-verify (an action.followup trigger, each_seat plan gate), the seats of the change gates and
// their personas, and the product schema admits the verification's label. A stack setup without effects carries none of it. Built small in a scratch folder.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { TINY_PARAMS } from "pivot/synth/params";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { scratchDir } from "../helpers/scratch";

const SMALL = { ...TINY_PARAMS, users: 10, hosts: 12, volume: 0.02 };
let tmp: string;
let eff: Built;
let plain: Built;
beforeAll(() => {
  tmp = scratchDir("effects-loops-");
  eff = buildSetup(join(tmp, "eff"), { params: { ...SMALL, layout: "stack", effects: true }, model: "scripted" }, null);
  plain = buildSetup(join(tmp, "plain"), { params: { ...SMALL, layout: "stack" }, model: "scripted" }, null);
}, 600_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });
const read = (b: Built, f: string): string => readFileSync(join(b.dir, "root", f), "utf8");

test("an effects setup holds the two loops, their profiles, the verification stage and the two case types; a plain stack setup holds none", () => {
  for (const f of ["loops/change-request.yaml", "loops/effect-verify.yaml", "context/change-request-profile.yaml", "context/effect-verify-profile.yaml", "stages/assemble-verification.yaml"]) {
    expect(existsSync(join(eff.dir, "root", f)), f).toBe(true);
    expect(existsSync(join(plain.dir, "root", f)), f).toBe(false);
  }
  expect(read(eff, "case-types.yaml")).toContain("id: effect-check");
  expect(read(plain, "case-types.yaml")).not.toContain("id: change\n");
});

test("the execute stage is a script stage of each_seat signers (the incident commander and the system administrator); the follow-up loop's plan gate is each_seat", () => {
  const change = read(eff, "loops/change-request.yaml");
  expect(change).toContain("role: execute");
  expect(change).toContain("signers: { seats: [incident-commander, system-administrator], quorum: 2, each_seat: true }");
  const verify = read(eff, "loops/effect-verify.yaml");
  expect(verify).toContain("event: action.followup");
  expect(verify).toContain("signers: { seats: [soc-analyst, incident-commander], quorum: 2, each_seat: true }");
});

test("the org has the seats and a persona of each, and the product schema admits effect", () => {
  const org = read(eff, "orgs/acme.yaml");
  expect(org).toContain("acts_as: [system-administrator]");
  expect(org).toContain("persona-sysadmin");
  expect(read(plain, "orgs/acme.yaml")).not.toContain("system-administrator");
  expect(read(eff, "context/schemas/product.yaml")).toContain('"effect"');
  expect(read(plain, "context/schemas/product.yaml")).not.toContain('"effect"');
});

test("effects does not combine with org in this slice: refused with a sentence before anything is made", () => {
  expect(() => buildSetup(join(tmp, "both"), { params: { ...SMALL, layout: "stack", org: true, effects: true }, model: "scripted" }, null)).toThrow(/effects/);
  expect(existsSync(join(tmp, "both"))).toBe(false);
});
