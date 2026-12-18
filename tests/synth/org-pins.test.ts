// Slice 22, Task 4: the pins. With `org` off, every older setup is byte-identical: the overlays (synth/root and synth/layouts/stack), the case-type lists, the built
// root of a stack setup and of a generic one, the digest of their lakes. Captured on main before the org overlay existed; they stay green to the end.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { buildSetup, CASE_TYPES_OF } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { scratchDir } from "../helpers/scratch";

const REPO = join(import.meta.dir, "..", "..");
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }).sort();
export const hashDir = (d: string): string => {
  const h = createHash("sha256");
  for (const f of walk(d)) { h.update(relative(d, f)); h.update("\0"); h.update(readFileSync(f)); h.update("\0"); }
  return h.digest("hex");
};

let tmp: string;
let stack: Built, generic: Built;
beforeAll(() => {
  tmp = scratchDir("org-pins-");
  stack = buildSetup(join(tmp, "st"), { params: { ...TINY_PARAMS, layout: "stack" }, model: "scripted" }, null);
  generic = buildSetup(join(tmp, "ge"), { params: { ...TINY_PARAMS }, model: "scripted" }, null);
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

// Triage text (intake-triage v4): the stack overlay hash moved 7894f7ee... -> 300e5571... and a stack setup's built root fbde920c... -> c002fe4a...: the overlay gained the triage plan and assemble procedures, the profile names them and the loop is version 4. The lake digest is unchanged.
// CTI flow task 3 (deliberate): the stack overlay gained loops/cti-rollup-3.yaml, stages/loose-ends.yaml, context/cti-rollup-3-profile.yaml and context/schemas/loose-ends-output.yaml (85305026... -> bfb30d7f...), so the built stack root moved (5e75969a... -> 4865e876...); the generic root, the org root excepted (insider-pins), and every lake digest are unchanged.
// CTI flow task 2 (deliberate): the stack overlay gained loops/cti-rollup-2.yaml (48ea9ed9... -> 85305026...), so the built stack root moved (cc7145ee... -> 32a99680...) and the generic root with it; every lake digest is unchanged.
// CTI flow task 1 (deliberate): the stack overlay gained loops/cti-rollup.yaml and context/cti-rollup-profile.yaml (300e5571... -> 48ea9ed9...); the sample gained the osint-analyst persona and the writing-guide and sat-ach skills, so the built roots moved (stack c002fe4a... -> cc7145ee..., generic ed0e4485... -> 6964451a...). Every lake digest and the synth root are unchanged.
test("the generic overlay and the stack overlay are byte-identical", () => {
  expect(hashDir(join(REPO, "synth", "root"))).toBe("66caa07394b642e77650a15d75f503d645261b187ec27bc877e61c13ca383ff4");
  // CTI flow task 4 (deliberate): new files only (cti-rollup-4 in the stack layout; the sample's opt-in checks 12-17, which a built root copies): bfb30d7f... -> a751c69b...; no lake digest moved.
  // CTI flow task 5 (deliberate): the stack layout gained new files only (loops cti-lite and intake-triage-flow, their profiles, the lessons-structured-output schema, cti-objective): a751c69b... -> aeb2169e...; no lake digest moved.
  // moved by the new stack loop file cti-rollup-5 (flow.sections), 0.34.0: a new file only; no lake digest moved
  expect(hashDir(join(REPO, "synth", "layouts", "stack"))).toBe("0688b353ec6757c98ec824f19b0db1b9034f53fe3b9a7d56c66584a850fc73dd");
});

test("a stack setup's and a generic setup's built roots and lakes are byte-identical", () => {
  // moved by the building-loops skill text (flow block), 0.30.0
  // moved by the building-loops skill text (loose-ends), 0.31.0
  // CTI flow task 4 (deliberate): new files only (cti-rollup-4 in the stack layout; the sample's opt-in checks 12-17, which a built root copies): 78618f74... -> d6d0f97c...; no lake digest moved.
  // moved by the building-loops skill text (checks), 0.32.0
  // CTI flow task 5 (deliberate): the stack layout gained new files only (loops cti-lite and intake-triage-flow, their profiles, the lessons-structured-output schema, cti-objective): 8844dce4... -> 17239d61...; no lake digest moved.
  // moved by the building-loops skill text (validate), 0.33.0
  // moved by the new stack loop file cti-rollup-5 (flow.sections), 0.34.0: a new file only; no lake digest moved
  // the 42 NICE role skill files left the sample (their text is LOADOUT's now), and the built root copies the sample; no lake digest moved
  // a README.md joined sample/context/personas (the source of those files is LOADOUT), and the built root copies the sample; no lake digest moved
  // READMEs joined sample/context/skills, procedures and standards (their text is LOADOUT's, as the personas'), and the built root copies the sample; no lake digest moved
  // lane sets joined sample/context/lanesets and the unknown-device loop names one, and the built root copies the sample; no lake digest moved
  expect(hashDir(join(stack.dir, "root"))).toBe("6c6345d8350f10011d4a37e686a91f9c790c3a6fbb3d5e0e5c5e327eeac48b2f");
  expect(stack.setup.digest).toBe("67534651272c46b011b46b477236adcb402b9be66a7f3850ceef7f059da7c082");
  // moved by the building-loops skill text (flow block), 0.30.0
  // moved by the building-loops skill text (loose-ends), 0.31.0
  // CTI flow task 4 (deliberate): new files only (cti-rollup-4 in the stack layout; the sample's opt-in checks 12-17, which a built root copies): 5f259c72... -> 07710414...; no lake digest moved.
  // moved by the building-loops skill text (checks), 0.32.0
  // moved by the building-loops skill text (validate), 0.33.0
  // a README.md joined sample/context/personas, and the built root copies the sample; no lake digest moved
  // READMEs joined sample/context/skills, procedures and standards, and the built root copies the sample; no lake digest moved
  // lane sets joined sample/context/lanesets and the unknown-device loop names one, and the built root copies the sample; no lake digest moved
  expect(hashDir(join(generic.dir, "root"))).toBe("6066b77cdc26ec729af3adf7ceb65ae628c364e041c45533b59f672b22a20294");
  expect(generic.setup.digest).toBe("ed5ba20f7baf2b5e87d3ca6b32419addf090976547fa0a21293a948e5744d851");
});

test("an old setup records no org and no variants key", () => {
  expect(Object.keys(stack.setup.params)).not.toContain("org");
  expect(Object.keys(stack.setup.params)).not.toContain("variants");
});

test("the generic and stack case-type lists are unchanged", () => {
  expect(CASE_TYPES_OF.generic).toEqual(["authorization", "blocked-connection", "cloud-activity", "design-review", "large-transfer", "risk-exception", "source-gap", "suspicious-process", "suspicious-signin", "unknown-device", "web-attack"]);
  expect(CASE_TYPES_OF.stack).toEqual(["action-request", "after-action", "alert-triage", "authorization", "blocked-connection", "cloud-activity", "control-assessment", "design-review", "incident", "large-transfer", "risk-exception", "source-gap", "status-report", "suspicious-process", "suspicious-signin", "unknown-device", "warning-watch", "web-attack"]);
});
