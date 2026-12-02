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
test("the generic overlay and the stack overlay are byte-identical", () => {
  expect(hashDir(join(REPO, "synth", "root"))).toBe("66caa07394b642e77650a15d75f503d645261b187ec27bc877e61c13ca383ff4");
  expect(hashDir(join(REPO, "synth", "layouts", "stack"))).toBe("300e55715f77f232974a73bf46293ebc4d94af6096f4ef6ce131deb3f94aab07");
});

test("a stack setup's and a generic setup's built roots and lakes are byte-identical", () => {
  expect(hashDir(join(stack.dir, "root"))).toBe("c002fe4a4325f6ca8e2c5079152f3cc0dd50101dfeb8ebd5c001ace8949c321d");
  expect(stack.setup.digest).toBe("67534651272c46b011b46b477236adcb402b9be66a7f3850ceef7f059da7c082");
  expect(hashDir(join(generic.dir, "root"))).toBe("ed0e4485fe9da2180dfe9ec4e2ec11d10dde46a1f2a95794d8356559221ecae3");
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
