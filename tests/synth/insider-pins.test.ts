// Slice 23, Task 3: the pins. With `insider` off, an org setup is byte-identical: the org overlay, the built root of an org setup and the digest of its lake, its case-type list, and no
// `insider` key in the recorded params. The stack and generic pins are org-pins.test.ts's. They stay green to the end.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { TINY_PARAMS } from "pivot/synth/params";
import { buildSetup, CASE_TYPES_OF } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }).sort();
const hashDir = (d: string): string => {
  const h = createHash("sha256");
  for (const f of walk(d)) { h.update(relative(d, f)); h.update("\0"); h.update(readFileSync(f)); h.update("\0"); }
  return h.digest("hex");
};
let tmp: string;
let org: Built;
beforeAll(() => {
  tmp = scratchDir("insider-pins-");
  org = buildSetup(join(tmp, "org"), { params: { ...TINY_PARAMS, layout: "stack", org: true }, model: "scripted" }, null);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("the org overlay is byte-identical", () => {
  expect(hashDir(join(REPO, "synth", "layouts", "stack-org"))).toBe("9570cac2d915ab7509d9ebfc2e9a977f348727e6a6d52d8e9640d2614d5034f6"); // intake-triage v5 (triage text change): c7dfd7bf... -> 9570cac2..., the loop's version line and comment only
});

test("an org setup's built root and lake are byte-identical (the root since the one deliberate change of slice 23 task 5, ruling C10: its product schema admits `category`), and it records no insider key", () => {
  // the root hash was d260bc63... before C10 added the one property; org-category-schema.test.ts holds the reason.
  // Slice 24 task 3 (ruling C7): the org overlay hash moved cada0074... -> c7dfd7bf... because org-access.yaml now carries PATH v0.11.1's typed columns (entitlement.type: entitlement, team.type: team);
  // the built org root moved e61e02bf... -> da719f6b... because it holds PATH v0.11.1's org catalogue (new pivots and typed columns) and that overlay change. The lake digest is unchanged.
  // Triage text (intake-triage v5): the built org root moved da719f6b... -> abdca718... because it holds the stack's new triage procedures and profile and the org loop at version 5.
  // CTI flow task 1: the built org root moved abdca718... -> 06560c20... because it holds the stack's cti-rollup loop and profile and the sample's three new context files. The lake digest is unchanged.
  // CTI flow task 2: 06560c20... -> c1efdb14... because it also holds the stack's new loops/cti-rollup-2.yaml. The lake digest is unchanged.
  // moved by the building-loops skill text (flow block), 0.30.0
  // CTI flow task 3 (deliberate): the org root also holds the stack's new cti-rollup-3 loop, its loose-ends stage, profile and schema: 6f199be0... -> 8c963b6e...; the lake digest is unchanged.
  // moved by the building-loops skill text (loose-ends), 0.31.0
  // CTI flow task 4 (deliberate): new files only (cti-rollup-4 in the stack layout; the sample's opt-in checks 12-17, which a built root copies): 24b8ac6e... -> 86e0ad8b...; no lake digest moved.
  // moved by the building-loops skill text (checks), 0.32.0
  // CTI flow task 5 (deliberate): the stack layout gained new files only (loops cti-lite and intake-triage-flow, their profiles, the lessons-structured-output schema, cti-objective): c68bfae6... -> 16f69c57...; no lake digest moved.
  // moved by the building-loops skill text (validate), 0.33.0
  // moved by the new stack loop file cti-rollup-5 (flow.sections), 0.34.0: a new file only; no lake digest moved
  // the 42 NICE role skill files left the sample (their text is LOADOUT's now), and the built root copies the sample: 7f848496... -> 7d148694...; no lake digest moved
  // a README.md joined sample/context/personas (the source of those files is LOADOUT), and the built root copies the sample; no lake digest moved
  // READMEs joined sample/context/skills, procedures and standards (their text is LOADOUT's, as the personas'), and the built root copies the sample; no lake digest moved
  // lane sets joined sample/context/lanesets and the unknown-device loop names one, and the built root copies the sample; no lake digest moved
  expect(hashDir(join(org.dir, "root"))).toBe("f88b0e44e1982019eca2c1e0725526c117e25d973264d9a62f030e700d10b9c7");
  expect(org.setup.digest).toBe("5afdf0a827c2617bb04ac6a71a426b498292770ff527b0118c751c6dd12a7825");
  expect(Object.keys(org.setup.params)).not.toContain("insider");
});

test("the org case-type list is unchanged", () => {
  expect(CASE_TYPES_OF.org).toEqual(["access-review", "action-request", "after-action", "alert-triage", "authorization", "blocked-connection", "capability-test", "cloud-activity", "connectivity-issue", "control-assessment", "design-review", "incident", "large-transfer", "risk-exception", "source-gap", "status-report", "suspicious-process", "suspicious-signin", "unknown-device", "warning-watch", "web-attack"]);
});
