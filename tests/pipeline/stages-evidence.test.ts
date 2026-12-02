// Slice 24, task 4 (step 2): the three code stages of a matter. `acquire` waits, without signing anything, until the custodian and the authorizer (two signers) have frozen the set, then passes with the set's hash,
// its count and the custody it found (a break is a line the Judge reads, not a refusal here: the publish check refuses). `intake` registers and verifies, in code, the copies of the register's rows the case read, then waits for
// each verified copy to be moved to an examiner by a two-person transfer. Manifests: each is a script, no model, no
// tools, no schema, and acquire and intake take no gate (the gate is the two seats' own sign-off entries). Synthetic only.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { CaseSession } from "../../src/core/session";
import { stageFrom } from "../../src/pipeline/manifests";
import { acquireRunner } from "../../src/pipeline/stages/acquire";
import { intakeRunner } from "../../src/pipeline/stages/intake";
import { freezeEvidence, transferExhibit } from "../../src/pipeline/evidence";
import type { StageEnv } from "../../src/pipeline/engine";
import { evidenceCase, human } from "../helpers/evidence-case";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("stages-evidence-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

function session(): { s: CaseSession; done: () => void } {
  n += 1;
  const b = evidenceCase(tmp, `o${n}`);
  const s = new CaseSession({ id: "CASE-1", dir: b.dir, ledger: b.ledger, blobs: new BlobStore(join(b.dir, "blobs")), onError: () => {} });
  return { s, done: () => b.done() };
}
const env = (s: CaseSession, id: string): StageEnv => ({ session: s, deps: {} as never, stage: { id, title: id } as never, attempt: 1, onNeedsBudget: async () => null });
const BODY = { kind: "stage", order: 4, runs: "script", gate: null, tools: [], schema: null, model: null, on_pass: null, on_fail: null };
const manifest = (role: string, over: Record<string, unknown> = {}) => stageFrom({ ...BODY, id: role, role, ...over } as never, "h".repeat(64), role, true);

test("acquire and intake are roles of a script stage with no model, tool, schema or gate; each refuses what it is not", () => {
  for (const role of ["acquire", "intake"]) {
    expect(typeof manifest(role), role).toBe("object");
    expect(manifest(role, { runs: "agent", model: { provider: "scripted", model: "m" } }), role).toMatch(/runs a script/);
    expect(manifest(role, { tools: ["list_cards"] }), role).toMatch(/runs a script/);
    expect(manifest(role, { schema: "frame-output" }), role).toMatch(/runs a script/);
    expect(manifest(role, { gate: "publish" }), role).toMatch(/no gate/);
  }
});

test("acquire waits with no freeze and with one seat's sign-off, and passes with both: the set, its count and the custody it found", async () => {
  const { s, done } = session();
  const none = await acquireRunner(env(s, "acquire"));
  expect(none).toMatchObject({ kind: "stalled" });
  expect((none as { reason: string }).reason).toContain("custodian");
  freezeEvidence(s, { actor: human("analyst"), seat: "custodian" });
  const one = await acquireRunner(env(s, "acquire"));
  expect(one).toMatchObject({ kind: "stalled" });
  expect((one as { reason: string }).reason).toContain("authorizer");
  freezeEvidence(s, { actor: human("colleague"), seat: "authorizer" });
  const both = await acquireRunner(env(s, "acquire"));
  expect(both).toMatchObject({ kind: "finished", outcome: "pass", reason: null });
  const out = (both as unknown as { output: { set_hash: string; count: number; custody: string[] } }).output;
  expect(out.set_hash).toBe(s.state.evidence!.frozen!.set_hash);
  expect(out).toMatchObject({ count: 4, custody: [] });
  done();
});

test("acquire writes nothing and signs nothing: the ledger is as it was", async () => {
  const { s, done } = session();
  const before = s.state.seq;
  await acquireRunner(env(s, "acquire"));
  expect(s.state.seq).toBe(before);
  done();
});

test("intake registers every copy of the register's rows in code, verifies each from its own rows, and waits for the verified copies to reach an examiner", async () => {
  const { s, done } = session();
  const first = await intakeRunner(env(s, "intake"));
  expect(first).toMatchObject({ kind: "stalled" });
  expect((first as { reason: string }).reason).toContain("EX-4100 copy 1");
  const x = s.state.evidence!.exhibits;
  expect(Object.keys(x).sort()).toEqual(["EX-4100#1", "EX-4100#2"]);
  expect(x["EX-4100#1"]!.verified).toMatchObject({ match: true, card: "c2" });
  expect(x["EX-4100#2"]!.verified).toMatchObject({ match: false, card: "c4" });
  expect(s.entries().filter((e) => e.type === "exhibit.registered").every((e) => e.actor.kind === "system")).toBe(true);
  // the tampered copy is not waited for; the good copy is moved by two seats
  transferExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, to: "examiner", seat: "custodian", terms: "for examination" });
  const half = await intakeRunner(env(s, "intake"));
  expect(half).toMatchObject({ kind: "stalled" });
  transferExhibit(s, { actor: human("colleague"), exhibit: "EX-4100", copy: 1, to: "examiner", seat: "examiner", terms: "for examination" });
  const end = await intakeRunner(env(s, "intake"));
  expect(end).toMatchObject({ kind: "finished", outcome: "pass" });
  expect((end as unknown as { output: { exhibits: { key: string; match: boolean; holder: string }[] } }).output.exhibits).toEqual([
    { key: "EX-4100#1", match: true, holder: "examiner" }, { key: "EX-4100#2", match: false, holder: "custodian" },
  ]);
  done();
});

test("intake run again changes nothing: the exhibits are registered and verified once", async () => {
  const { s, done } = session();
  await intakeRunner(env(s, "intake"));
  const seq = s.state.seq;
  await intakeRunner(env(s, "intake"));
  expect(s.state.seq).toBe(seq);
  done();
});

test("intake with no register's rows card stalls and says so", async () => {
  n += 1;
  const b = evidenceCase(tmp, `o${n}`, undefined, "plan");
  const s = new CaseSession({ id: "CASE-1", dir: b.dir, ledger: b.ledger, blobs: new BlobStore(join(b.dir, "blobs")), onError: () => {} });
  const r = await intakeRunner(env(s, "intake"));
  expect(r).toMatchObject({ kind: "stalled" });
  expect((r as { reason: string }).reason).toContain("host_to_exhibits");
  b.done();
});
