// CTI flow, task 5: the validate stage recomputes what landed from the bytes, records publish.validated as the engine, and pauses on a failure without publishing again.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pipelineProblem, stageFrom } from "../../src/pipeline/manifests";
import type { StageManifest } from "../../src/pipeline/manifests";
import { verifyCase, verifyValidation } from "../../src/core/verify";
import { human, liteRig, ofType } from "../helpers/lite-rig";

let rig: ReturnType<typeof liteRig>;
beforeEach(() => { rig = liteRig(); });
afterEach(() => { rig.close(); });

async function published() {
  const r = await rig.toPublishGate();
  r.engine.approve({ actor: human });
  return r;
}

test("after the publication the stage recomputes it from the bytes and records ok, by the engine", async () => {
  const { s, engine } = await published();
  expect(await engine.advance()).toMatchObject({ status: "finished", outcome: "published" });
  const v = s.entries().filter((e) => String(e.type) === "publish.validated");
  expect(v.map((e) => [e.actor, e.stage, e.payload])).toEqual([[{ kind: "system", id: "engine" }, "validate", { ok: true, problems: [] }]]);
  expect(v[0]!.seq).toBeGreaterThan(ofType(s, "product.published")[0]!.seq);
  expect(verifyCase(s.dir).ok).toBe(true);
  expect(verifyValidation(s.dir)).toEqual({ ok: true, checked: true, problems: [] });
});

test("a bundle file changed on disk after publication: ok false naming it, the run pauses, nothing is published again; a person's resume goes on with one record", async () => {
  const { s, engine } = await published();
  appendFileSync(join(s.dir, "published", "1", "product.md"), "changed\n");
  const paused = await engine.advance();
  expect(paused.status).toBe("paused");
  expect(paused.pause_reason).toContain("published/1/product.md");
  expect(paused.pause_reason).toContain("Nothing is published again");
  const v = s.entries().filter((e) => String(e.type) === "publish.validated");
  expect(v).toHaveLength(1);
  const payload = v[0]!.payload as unknown as { ok: boolean; problems: string[] };
  expect(payload.ok).toBe(false);
  expect(payload.problems.join(" ")).toContain("published/1/product.md");
  expect(await engine.resume(human)).toMatchObject({ status: "finished", outcome: "published" });
  expect(s.entries().filter((e) => String(e.type) === "publish.validated")).toHaveLength(1);
  expect(ofType(s, "product.published")).toHaveLength(1);
  expect(ofType(s, "stage.finished").find((e) => e.payload.stage === "validate")!.payload.reason).toContain("the person resumed");
  // the record holds, and says it was resumed past
  expect(verifyValidation(s.dir)).toMatchObject({ ok: true, checked: true, problems: [], marks: [expect.stringContaining("FAILED VALIDATION")] });
});

test("the missing delivery target (the case's published folder, the one place this configuration delivers to): ok false and a pause", async () => {
  const { s, engine } = await published();
  rmSync(join(s.dir, "published", "1"), { recursive: true, force: true });
  const paused = await engine.advance();
  expect(paused.status).toBe("paused");
  expect(paused.pause_reason).toContain("the delivery target published/1 is missing");
});

test("an extra file in the folder and a rewritten manifest are named", async () => {
  const { s, engine } = await published();
  writeFileSync(join(s.dir, "published", "1", "extra.txt"), "x");
  const m = join(s.dir, "published", "1", "manifest.json");
  writeFileSync(m, readFileSync(m, "utf8").replace('"n":1', '"n":2'));
  const paused = await engine.advance();
  expect(paused.pause_reason).toContain("published/1/");
  const payload = s.entries().filter((e) => String(e.type) === "publish.validated")[0]?.payload as unknown as { problems: string[] } | undefined;
  expect(payload?.problems).toEqual(["published/1/manifest.json is not the bundle's manifest", "published/1/extra.txt is not a file of the bundle"]);
});

const body = (over: Record<string, unknown>): Record<string, unknown> => ({ kind: "stage", id: "validate", title: "Validate", order: 9, runs: "script", role: "validate", gate: null, reviews: false, tools: [], schema: null, model: null, on_pass: null, on_fail: null, ...over });
const made = (over: Record<string, unknown> = {}): StageManifest | string => stageFrom(body(over) as never, "h".repeat(64), "Validate", true);

test("a validate stage is a script with no gate, tool, model or on_fail", () => {
  expect(typeof made()).toBe("object");
  expect(made({ runs: "agent", model: { provider: "scripted", model: "sample-run" } })).toBe("a stage of role validate runs a script: no model reads or judges what it checks");
  expect(made({ gate: "publish" })).toBe("a validate stage has no gate");
  expect(made({ tools: ["read_card"] })).toBe("a stage of role validate has no tools, model, schema or reviews");
  expect(made({ on_fail: "assemble" })).toBe("a validate stage has no on_fail: nothing is sent back, and nothing published again, after a publication");
});

test("a loop refuses a validate stage with no publish gate before it", () => {
  const checks = { id: "checks", role: "checks", reviews: true, gate: null, on_pass: "validate", on_fail: null } as unknown as StageManifest;
  const v = { id: "validate", role: "validate", reviews: false, gate: null, on_pass: null, on_fail: null } as unknown as StageManifest;
  expect(pipelineProblem([checks, v])).toBe('the validate stage "validate" needs a publish gate before it: with nothing published there is nothing to validate');
  const publish = { id: "publish", role: "publish", reviews: false, gate: "publish", on_pass: null, on_fail: null } as unknown as StageManifest;
  expect(pipelineProblem([checks, { ...v, on_pass: "publish" }, publish])).toBe('the validate stage "validate" needs a publish gate before it: with nothing published there is nothing to validate');
});
