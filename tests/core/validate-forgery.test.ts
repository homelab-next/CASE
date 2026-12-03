// CTI flow, task 5: verify holds publish.validated to its own recomputation from the bytes. Each lie is a ledger the chain accepts (hashes recomputed), so only verifyValidation can name it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { checkPublication, validatedProblem, VALIDATE_PROBLEM_CHARS, VALIDATE_PROBLEMS_MAX } from "../../src/core/validate";
import { verifyCase, verifyValidation } from "../../src/core/verify";
import type { Entry } from "../../src/core/types";
import { human, liteRig } from "../helpers/lite-rig";
import { scratchDir } from "../helpers/scratch";
import { readEntries, rewrite } from "../helpers/signed-case";

let rig: ReturnType<typeof liteRig>;
let tmp: string;
let caseDir: string;
let n = 0;
beforeAll(async () => {
  rig = liteRig();
  tmp = scratchDir("validate-forgery-");
  const { s, engine } = await rig.toPublishGate();
  engine.approve({ actor: human });
  await engine.advance();
  caseDir = join(tmp, "base");
  cpSync(s.dir, caseDir, { recursive: true });
});
afterAll(() => { rig?.close(); rmSync(tmp, { recursive: true, force: true }); });

const copy = (): string => { n += 1; const d = join(tmp, `c${n}`); cpSync(caseDir, d, { recursive: true }); return d; };
const isV = (e: Entry): boolean => String(e.type) === "publish.validated";
const edit = (fn: (entries: Entry[]) => Entry[]): string => { const d = copy(); rewrite(d, fn); expect(verifyCase(d).ok).toBe(true); return d; };
const problems = (d: string): string[] => verifyValidation(d).problems;
const withPayload = (payload: unknown) => (es: Entry[]): Entry[] => es.map((e) => (isV(e) ? ({ ...e, payload } as Entry) : e));
const one = (es: Entry[]): Entry => es.find(isV)!;

test("the untouched case is ok", () => {
  expect(readEntries(caseDir).filter(isV)).toHaveLength(1);
  expect(verifyValidation(caseDir)).toEqual({ ok: true, checked: true, problems: [] });
});

test("ok true over a bundle changed on disk is refused from the bytes", () => {
  const d = copy();
  appendFileSync(join(d, "published", "1", "provenance.md"), "x");
  expect(problems(d).join("\n")).toContain("it says the publication is as recorded, and recomputed from the bytes it is not: published/1/provenance.md");
});

test("a recorded hash is never trusted: the folder's manifest and file rewritten together are still named", () => {
  const d = copy();
  appendFileSync(join(d, "published", "1", "product.md"), "x");
  const published = readEntries(d).find((e) => e.type === "product.published")!;
  const found = checkPublication(d, readEntries(d), published, one(readEntries(d)).seq - 1);
  expect(found[0]).toContain("published/1/product.md");
  expect(readFileSync(join(d, "published", "1", "manifest.json"), "utf8")).toContain("product.md");
});

test("two entries for one publication, one before the publication, one by an actor that is not the engine", () => {
  const twice = edit((es) => es.flatMap((e) => (isV(e) ? [e, e] : [e])));
  expect(problems(twice).join("\n")).toContain("publication 1 was already validated");
  const early = edit((es) => { const v = one(es); const rest = es.filter((e) => !isV(e)); const at = rest.findIndex((e) => e.type === "product.published"); return [...rest.slice(0, at), v, ...rest.slice(at)]; });
  expect(problems(early).join("\n")).toContain("publish.validated comes before any publication of its run");
  const human_ = edit((es) => es.map((e) => (isV(e) ? ({ ...e, actor: { kind: "human", id: "analyst" } } as Entry) : e)));
  expect(problems(human_).join("\n")).toContain("only the engine (system engine) writes one");
});

test("the payload's shape: 17 problems, a problem over 300 characters, an unknown key, ok against its list", () => {
  expect(VALIDATE_PROBLEMS_MAX).toBe(16);
  expect(VALIDATE_PROBLEM_CHARS).toBe(300);
  const list = (k: number): string[] => Array.from({ length: k }, (_, i) => `p${i}`);
  expect(validatedProblem({ ok: false, problems: list(16) })).toBeNull();
  expect(validatedProblem({ ok: false, problems: list(17) })).toBe("a publish.validated lists at most 16 problems, not 17");
  expect(validatedProblem({ ok: false, problems: ["x".repeat(300)] })).toBeNull();
  expect(validatedProblem({ ok: false, problems: ["x".repeat(301)] })).toBe("a publish.validated problem is text of 1 to 300 characters");
  expect(validatedProblem({ ok: true, problems: [], note: "n" })).toBe('a publish.validated payload has the unknown key "note"');
  expect(validatedProblem({ ok: "true", problems: [] })).toBe("a publish.validated says ok as true or false");
  expect(validatedProblem({ ok: true, problems: ["p"] })).toBe("a publish.validated is ok exactly when it lists no problem");
  expect(problems(edit(withPayload({ ok: false, problems: list(17) })))[0]).toContain("at most 16 problems");
  expect(problems(edit(withPayload({ ok: false, problems: ["x".repeat(301)] })))[0]).toContain("1 to 300 characters");
});

test("a stage that finished with no record, or passed a failure no person resumed, or a run that published and never validated", () => {
  expect(problems(edit((es) => es.filter((e) => !isV(e)))).join("\n")).toContain("finished without a publish.validated");
  expect(problems(edit(withPayload({ ok: false, problems: ["published/1/product.md differs"] }))).join("\n")).toContain("passed a failed validation that no person resumed");
  const skipped = edit((es) => es.filter((e) => !isV(e) && e.stage !== "validate"));
  expect(problems(skipped).join("\n")).toContain("the run finished as published, and publication 1 was never validated");
});

test("a record naming another stage, or written after the validate stage finished", () => {
  const other = edit((es) => es.map((e) => (isV(e) ? ({ ...e, stage: "publish" } as Entry) : e)));
  expect(problems(other).join("\n")).toContain("publish.validated names the stage publish, which is not the loop's validate stage (validate)");
  const late = edit((es) => { const v = one(es); const rest = es.filter((e) => !isV(e)); const at = rest.findIndex((e) => e.type === "stage.finished" && e.payload.stage === "validate"); return [...rest.slice(0, at + 1), v, ...rest.slice(at + 1)]; });
  expect(problems(late).join("\n")).toContain("publish.validated was written when the stage validate had no pass open");
});
