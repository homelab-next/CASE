// CTI flow, task 5 review: a person may resume past a failed validation, and then the record says so everywhere: run.finished, the state, the case list and verify's line. Derived from the ledger; a marker is never trusted.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, cpSync, readFileSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { checkPublication } from "../../src/core/validate";
import { fold } from "../../src/core/state";
import { validationLines, verifyCase, verifyPublished, verifyValidation } from "../../src/core/verify";
import type { Entry } from "../../src/core/types";
import { human, liteRig } from "../helpers/lite-rig";
import { scratchDir } from "../helpers/scratch";
import { readEntries, rewrite } from "../helpers/signed-case";

let rig: ReturnType<typeof liteRig>;
let stopRig: ReturnType<typeof liteRig>;
let tmp: string;
let failedDir: string, cleanDir: string;
let failedId: string;
let listed: unknown;
let live: unknown;
const outputs: { failed_validation?: unknown }[] = [];
let n = 0;
beforeAll(async () => {
  rig = liteRig();
  tmp = scratchDir("validate-mark-");
  (rig.composed.deps as { onOutputs?: unknown }).onOutputs = (o: { failed_validation?: unknown }) => { outputs.push(o); };
  const bad = await rig.toPublishGate();
  bad.engine.approve({ actor: human });
  appendFileSync(join(bad.s.dir, "published", "1", "product.md"), "changed\n");
  await bad.engine.advance();
  await bad.engine.resume(human);
  failedId = bad.s.id;
  live = (bad.s.state.run as { failed_validation?: unknown }).failed_validation;
  listed = (rig.wb.listCases().find((c) => c.id === failedId) as { failed_validation?: unknown }).failed_validation;
  failedDir = join(tmp, "failed");
  cpSync(bad.s.dir, failedDir, { recursive: true });
  stopRig = liteRig();
  const good = await stopRig.toPublishGate();
  good.engine.approve({ actor: human });
  await good.engine.advance();
  cleanDir = join(tmp, "clean");
  cpSync(good.s.dir, cleanDir, { recursive: true });
});
afterAll(() => { rig?.close(); stopRig?.close(); rmSync(tmp, { recursive: true, force: true }); });

const finished = (d: string): Record<string, unknown> => readEntries(d).findLast((e) => e.type === "run.finished")!.payload as unknown as Record<string, unknown>;
const validatedSeq = (d: string): number => readEntries(d).find((e) => e.type === "publish.validated")!.seq;
const copy = (from: string): string => { n += 1; const d = join(tmp, `c${n}`); cpSync(from, d, { recursive: true }); return d; };
const forged = (from: string, edit: (es: Entry[]) => Entry[]): string => { const d = copy(from); rewrite(d, edit); expect(verifyCase(d).ok || from === failedDir).toBe(true); return verifyValidation(d).problems.join("\n"); };
const onFinish = (change: (p: Record<string, unknown>) => Record<string, unknown>) => (es: Entry[]): Entry[] => es.map((e) => (e.type === "run.finished" ? ({ ...e, payload: change(e.payload as unknown as Record<string, unknown>) } as unknown as Entry) : e));

test("resumed past: the outcome word is unchanged, and the run.finished entry, the state and the case list say it failed and who resumed", () => {
  const mark = { publication: 1, entry: validatedSeq(failedDir), resumed_by: "analyst" };
  expect(finished(failedDir)).toEqual({ outcome: "published", failed_validation: mark });
  expect(live).toMatchObject(mark);
  expect(listed).toEqual(mark);
  // what other loops read of the run carries it too (loop.output)
  expect(outputs.map((o) => o.failed_validation)).toEqual([mark]);
  expect((fold(readEntries(failedDir)).run as { failed_validation?: unknown }).failed_validation).toMatchObject(mark);
});

test("a validated run says nothing of the kind anywhere", () => {
  expect(finished(cleanDir)).toEqual({ outcome: "published" });
  expect(Object.hasOwn(fold(readEntries(cleanDir)).run, "failed_validation")).toBe(false);
  expect(validationLines(verifyValidation(cleanDir))).toEqual(["validation: ok, every record of what landed holds (an ok one is reproduced from the bytes)"]);
});

test("verify's line says FAILED VALIDATION and by whom, while the record itself holds", () => {
  const r = verifyValidation(failedDir);
  expect(r.ok).toBe(true);
  expect(validationLines(r)).toEqual([`validation: publication 1 FAILED VALIDATION (entry ${validatedSeq(failedDir)}) and analyst resumed past it`]);
});

test("a missing, changed or invented marker", () => {
  expect(forged(failedDir, onFinish(({ failed_validation: _gone, ...p }) => p))).toContain("the run.finished does not say that publication 1 failed validation");
  expect(forged(failedDir, onFinish((p) => ({ ...p, failed_validation: { ...(p.failed_validation as object), resumed_by: "someone-else" } })))).toContain("the run.finished's failed_validation is not what the ledger makes");
  expect(forged(failedDir, onFinish((p) => ({ ...p, failed_validation: { ...(p.failed_validation as object), note: "fine" } })))).toContain("the run.finished's failed_validation is not what the ledger makes");
  expect(forged(cleanDir, onFinish((p) => ({ ...p, failed_validation: { publication: 1, entry: 1, resumed_by: null } })))).toContain("the run.finished says a validation failed, and none did");
});

test("a resume by one who is no person, and a finish with no person's resume", () => {
  const byEngine = forged(failedDir, (es) => es.map((e) => (e.type === "run.resumed" && e.seq > validatedSeq(failedDir) ? ({ ...e, actor: { kind: "system", id: "engine" } } as Entry) : e)));
  expect(byEngine).toContain("only a person may resume past a failed validation");
  const none = forged(failedDir, (es) => onFinish((p) => ({ ...p, failed_validation: { ...(p.failed_validation as object), resumed_by: null } }))(es.filter((e) => !(e.type === "run.resumed" && e.seq > validatedSeq(failedDir)))));
  expect(none).toContain("the run finished as published after publication 1 failed validation, with no person's resume between them");
});

test("a published run with no publish.validated at all: refused however it says it ended, but for a person's own stop, which is marked", () => {
  const strip = (es: Entry[]): Entry[] => es.filter((e) => String(e.type) !== "publish.validated" && e.stage !== "validate");
  const asStopped = (actor: Entry["actor"]) => (es: Entry[]): Entry[] => strip(es).map((e) => (e.type === "run.finished" ? ({ ...e, actor, payload: { outcome: "stopped", reason: "r" } } as Entry) : e));
  expect(forged(cleanDir, asStopped({ kind: "system", id: "engine" }))).toContain("publication 1 was never validated");
  const d = copy(cleanDir);
  rewrite(d, asStopped({ kind: "human", id: "analyst" }));
  const r = verifyValidation(d);
  expect(r.ok).toBe(true);
  expect(validationLines(r)).toEqual(["validation: publication 1 was NEVER VALIDATED: analyst stopped the run first"]);
});

test("a linked folder or a linked file is refused by the published check and by validation alike", () => {
  const link = (d: string, rel: string): void => { renameSync(join(d, rel), join(d, "moved")); symlinkSync(join(d, "moved"), join(d, rel)); };
  const file = copy(cleanDir);
  link(file, "published/1/product.md");
  expect(verifyPublished(file).bundles[0]).toMatchObject({ state: "differs", detail: "product.md is a link or not a regular file" });
  const folder = copy(cleanDir);
  link(folder, "published/1");
  expect(verifyPublished(folder).bundles[0]).toMatchObject({ state: "missing", detail: "published/1 is a link or not a folder" });
  const parent = copy(cleanDir);
  link(parent, "published");
  expect(verifyPublished(parent).bundles[0]).toMatchObject({ state: "missing", detail: "published is a link or not a folder" });
  const es = readEntries(folder);
  expect(checkPublication(folder, es, es.find((e) => e.type === "product.published")!, validatedSeq(folder) - 1)).toEqual(["the delivery target published/1 is a link or not a folder"]);
  expect(readFileSync(join(file, "moved"), "utf8").length).toBeGreaterThan(0);
});
