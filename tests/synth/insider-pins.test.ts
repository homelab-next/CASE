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
  expect(hashDir(join(REPO, "synth", "layouts", "stack-org"))).toBe("cada0074051b2dbd4e96c704e6a2919e302be87899c174e3be5e200f7d1588fb");
});

test("an org setup's built root and lake are byte-identical (the root since the one deliberate change of slice 23 task 5, ruling C10: its product schema admits `category`), and it records no insider key", () => {
  // the root hash was d260bc63... before C10 added the one property; org-category-schema.test.ts holds the reason
  expect(hashDir(join(org.dir, "root"))).toBe("e61e02bf017042c36fc90398f27447369d0f7b57f2f015744433819ebaf9e466");
  expect(org.setup.digest).toBe("5afdf0a827c2617bb04ac6a71a426b498292770ff527b0118c751c6dd12a7825");
  expect(Object.keys(org.setup.params)).not.toContain("insider");
});

test("the org case-type list is unchanged", () => {
  expect(CASE_TYPES_OF.org).toEqual(["access-review", "action-request", "after-action", "alert-triage", "authorization", "blocked-connection", "capability-test", "cloud-activity", "connectivity-issue", "control-assessment", "design-review", "incident", "large-transfer", "risk-exception", "source-gap", "status-report", "suspicious-process", "suspicious-signin", "unknown-device", "warning-watch", "web-attack"]);
});
