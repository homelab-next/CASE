// Slice 19 hardening: what verify can check of a handoff decision's org binding (who wrote it, in which commit, against which setup), and what it says it cannot.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { Org } from "../../src/core/org";
import { handoffRule } from "../../src/core/org";
import type { Actor, Product } from "../../src/core/types";
import { handoffLines, verifyHandoffs } from "../../src/core/verify";
import type { SetupCheck } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import type { NewCase } from "../../src/core/workbench";
import { makeHandoff } from "../../src/pipeline/handoffs";
import { setupCheckOf } from "../../src/modules/org";

const person: Actor = { kind: "human", id: "alex" };
const sample: NewCase = { title: "Beaconing", asked: "Is it beaconing?", why: "alert", starting: [{ type: "alert", value: "1700000000.000001" }], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" };
const product = { objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "" } as unknown as Product;
const hash = sha256Hex(canonical(product as unknown as Json));
const org = (): Org => ({
  id: "acme", title: "Acme", version: 1, synthetic: true, units: [], teams: [{ id: "t", unit: null, title: "T" }],
  seats: [{ id: "ic", team: "t", title: "IC", work_roles: [], acts_as: ["incident-commander"], views: ["analyst"] }, { id: "l1", team: "t", title: "L1", work_roles: [], acts_as: ["soc-analyst"], views: ["analyst"] }],
  persons: [{ id: "alex", holds: [{ seat: "l1", from: null, to: null }] }, { id: "sam", holds: [{ seat: "ic", from: null, to: null }] }], personas: [{ id: "persona-ic", seat: "ic", plays: null }],
  gates: [], policy: { single_signer_sod: false },
});
const orgBytes = new TextEncoder().encode(canonical(org() as unknown as Json));
const orgHash = sha256Hex(orgBytes);
const bot: Actor = { kind: "persona", id: "persona-ic", seat: "ic" };

let dir: string;
let wb: Workbench;
let tick: number;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "wb-binding-")); tick = 0; wb = Workbench.open(join(dir, "wb"), { store: join(dir, "store"), now: () => new Date(Date.UTC(2026, 10, 30, 9, 0, tick++)).toISOString(), synthetic: true }); });
afterEach(() => { try { wb.close(); } catch { /* closed */ } rmSync(dir, { recursive: true, force: true }); });
const caseDir = (id: string): string => join(dir, "wb", "cases", id);
const casesDir = (): string => join(dir, "wb", "cases");

const request = (): { id: string } => {
  const s = wb.createCase(sample, person, { loop: "intake-triage" });
  const r = handoffRule({ seats: ["incident-commander"], sod: ["not-requester"] }, null, "intake-triage", "tp-hub");
  if (r === null || "problem" in r) throw new Error("rule");
  wb.handOff(s.id, makeHandoff({ sender: s.id, state: wb.session(s.id).state, run: "run-1", stage: "publish", product, draft: { hash, n: 1 }, slot: 0, item: null, inputs: { question: "q" }, requested_by: { person: "alex" }, to: null, decl: { id: "tp-hub", edge: "request", loop: "incident-response" }, rule: r }), { input: { ...sample, marking: "TLP:AMBER" }, loop: "incident-response" });
  return { id: wb.session("CASE-2").state.handoffs!.received!.id };
};
/** The forgery: a canonical synthetic org listing the persona, an org.bound for it, then the persona's simulated acceptance; the writer's chain hashes are its own. */
const forge = (o: { bindActor?: Actor; sameCommit?: boolean } = {}): void => {
  const { id } = request();
  const s = wb.session("CASE-2");
  const blob = s.blobs.put(orgBytes);
  const bound = { type: "org.bound" as const, actor: o.bindActor ?? { kind: "system" as const, id: "engine" }, payload: { org: "acme", version: 1, hash: orgHash, blob, synthetic: true as const } };
  const decided = { type: "handoff.accepted" as const, actor: bot, payload: { id, seat: "ic", simulated: true as const, played_by: "sam" } };
  if (o.sameCommit === false) { s.commit(() => [bound]); s.commit(() => [decided]); } else s.commit(() => [bound, decided]);
  wb.close();
};
const syn = (hashes: string[], synthetic = true): SetupCheck => ({ synthetic, orgHashes: new Set(hashes) });
const statusesOf = (setup?: SetupCheck | null): string[] => verifyHandoffs(caseDir("CASE-2"), casesDir(), setup).links.map((l) => `${l.direction}:${l.status}`);

test("the synth acceptance (the engine binds in the decision's commit; the org is the setup's own) verifies clean", () => {
  forge();
  expect(statusesOf(syn([orgHash]))).toEqual(["in:matches", "in:matches"]);
  expect(verifyHandoffs(caseDir("CASE-2"), casesDir(), syn([orgHash])).ok).toBe(true);
});

test("the Codex forgery (a canonical synthetic org the setup does not hold) is flagged when the setup is available", () => {
  forge();
  expect(statusesOf(syn(["0".repeat(64)]))).toContain("in:org_not_the_setups");
  expect(statusesOf(syn([orgHash], false))).toContain("in:org_not_the_setups");
  expect(verifyHandoffs(caseDir("CASE-2"), casesDir(), syn(["0".repeat(64)])).ok).toBe(false);
});

test("with no setup, verify says plainly the org was not checked, as a warning and not as ok-by-silence", () => {
  forge();
  const r = verifyHandoffs(caseDir("CASE-2"), casesDir(), null);
  expect(r.ok).toBe(true);
  expect(handoffLines(r).join("\n")).toContain("org not checked against the setup: setup not available");
});

test("an org.bound by a forged actor is flagged", () => {
  forge({ bindActor: { kind: "human", id: "alex" } });
  expect(statusesOf(syn([orgHash]))).toContain("in:org_binding_forged");
  expect(statusesOf(null)).toContain("in:org_binding_forged");
});

test("an org.bound in a different commit than the decision it precedes is flagged", () => {
  forge({ sameCommit: false });
  expect(statusesOf(syn([orgHash]))).toContain("in:org_binding_forged");
});

test("a person's decision with no org bound is a note, not a failure", () => {
  const { id } = request();
  wb.decideHandoff("CASE-2", { kind: "human", id: "sam" }, { id, seat: "incident-commander" }, true);
  wb.close();
  const r = verifyHandoffs(caseDir("CASE-2"), casesDir(), null);
  expect(r.ok).toBe(true);
  expect(handoffLines(r).join("\n")).toContain("seat not checkable: no org bound");
});

test("the setup is found from its config: synth.json beside it makes it synthetic, and its root's org files give the hashes", () => {
  const setup = join(dir, "setup");
  mkdirSync(join(setup, "root", "orgs"), { recursive: true });
  copyFileSync(join(import.meta.dir, "../../synth/root/orgs/acme.yaml"), join(setup, "root", "orgs", "acme.yaml"));
  writeFileSync(join(setup, "config.yaml"), `data_dir: ${join(setup, "data")}\nuser: synth-person\nrole: analyst\norg: acme\nroots:\n  - { path: ${join(setup, "root")}, trusted: true }\n`);
  expect(setupCheckOf(join(setup, "config.yaml"))).toMatchObject({ synthetic: false });
  writeFileSync(join(setup, "synth.json"), "{}");
  const got = setupCheckOf(join(setup, "config.yaml"));
  expect(got).not.toBeNull();
  expect(got!.synthetic).toBe(true);
  expect(got!.orgHashes.size).toBe(1);
  expect(setupCheckOf(join(setup, "nope.yaml"))).toBeNull();
});
