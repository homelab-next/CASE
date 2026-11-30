// Slice 19, Task 4: `synth sign` accepts a requested handoff as a persona of the setup's synthetic org (simulated, played by the person) and the receiver's run
// starts; a persona that is not the org's, or not of the request's seat, is refused and nothing is written. Synthetic only: the tiny scripted setup, acme.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { compose } from "../../src/cli/compose";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import type { Actor, Draft, Product } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { fireHandoffs } from "../../src/pipeline/fire";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthSign } from "../../src/synth/reviews";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";

const ENGINE: Actor = { kind: "system", id: "engine" };
let tmp: string;
let built: Built;
const configOf = (): Config => loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
function ctxOf(): { ctx: SynthContext; out: string[]; err: string[] } {
  const config = configOf();
  const { dir, setup } = setupOf(config);
  const out: string[] = [], err: string[] = [];
  return { ctx: { config, dir, setup, human: { kind: "human", id: config.user }, io: { log: (l) => out.push(l), error: (l) => err.push(l) } }, out, err };
}
const open = (): Workbench => { const c = configOf(); return Workbench.open(c.data_dir, { synthetic: c.synthetic, store: c.cases.store, memory: c.memory.store, onError: () => {} }); };

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "synth-handoff-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: TINY_PARAMS, model: "scripted" }, null);
  const config = configOf();
  const root = config.roots[0]!.path;
  mkdirSync(join(root, "loops"), { recursive: true });
  writeFileSync(join(root, "loops", "hand-sender.yaml"), JSON.stringify({
    kind: "loop", id: "hand-sender", title: "Hand sender", version: 1, profile: "investigation", entry: "frame", outputs: { findings: { from: "findings" } },
    stages: [{ id: "frame", title: "Frame", order: 1, runs: "agent", role: "frame", tools: [], schema: "frame-output", model: { provider: "scripted", model: "sample-run", effort: null }, on_pass: null, on_fail: null }],
    handoffs: [{
      id: "to-ao", edge: "request", loop: "investigation", on_product: { kind: "assessment" }, signers: { seats: ["authorizing-official"], sod: ["not-requester"] },
      inputs: { question: "case.question", observables: "case.observables", window: "case.window" },
    }],
  }));
  // a sender whose publish the person signed, and the request its loop declares
  const wb = open();
  const composed = compose(config, wb);
  try {
    const s = wb.createCase({ title: "[synthetic] hand", asked: "Who?", why: "test", starting: [{ type: "address", value: "198.51.100.7" }], window: { from: "2026-11-01T00:00:00.000Z", to: "2026-11-02T00:00:00.000Z" }, objective: null, marking: "TLP:GREEN" }, { kind: "human", id: config.user }, { loop: "hand-sender" });
    const { Engine } = require("../../src/pipeline/engine") as typeof import("../../src/pipeline/engine");
    const e = Engine.open(s, composed.deps);
    e.start({ kind: "human", id: config.user });
    const product = { objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "" } as unknown as Product;
    const run = s.state.run.id!;
    const draft: Draft = { n: 1, hash: sha256Hex(canonical(product as unknown as Json)), author: ENGINE, product, reason: "r" };
    s.commit(() => [
      { type: "draft.revised", actor: ENGINE, payload: { draft }, run, stage: "frame" },
      { type: "product.published", actor: { kind: "human", id: config.user }, payload: { n: 1, draft_hash: draft.hash, head_hash: "h", dir: "published/1", bundle: s.blobs.put("{}") }, run, stage: "frame" },
    ]);
    expect(fireHandoffs(wb, composed.deps, s.id).made).toHaveLength(1);
    e.close();
  } finally {
    composed.close();
    wb.close();
  }
}, 120_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("a persona that is not of the setup's org, or not of the request's seat, is refused and nothing is written", async () => {
  for (const persona of ["persona-nobody", "persona-l1"]) {
    const c = ctxOf();
    expect(await synthSign(c.ctx, { case: "CASE-2", persona, conditions: [], expiry: null, note: null })).toBe(1);
    expect(c.err.join(" ")).toMatch(/may not accept|not a persona/);
  }
  const wb = open();
  try {
    expect(wb.session("CASE-2").state.handoffs!.received!.status).toBe("requested");
    expect(wb.session("CASE-2").state.run.status).toBe("none");
  } finally { wb.close(); }
});

test("an option, conditions or an expiry are refused for a handoff; the seat's persona accepts it, recorded simulated and played by the person, and the receiver's run starts", async () => {
  const bad = ctxOf();
  expect(await synthSign(bad.ctx, { case: "CASE-2", persona: "persona-ao", option: "authorize", conditions: [], expiry: null, note: null })).toBe(1);
  const c = ctxOf();
  expect(await synthSign(c.ctx, { case: "CASE-2", persona: "persona-ao", conditions: [], expiry: null, note: "Synthetic." })).toBe(0);
  expect(c.out.join("\n")).toMatch(/persona-ao accepted the request .* \(simulated, played by synth-person\)/);
  const wb = open();
  try {
    const r = wb.session("CASE-2");
    expect(r.state.handoffs!.received!.decided).toMatchObject({ outcome: "accepted", simulated: true, played_by: "synth-person", note: "Synthetic.", signer: { persona: "persona-ao" } });
    expect(r.state.run.status).not.toBe("none");
    expect(r.state.skipped).toEqual([]);
    expect(wb.session("CASE-1").state.handoffs!.made["run-1/to-ao/0"]!.status).toBe("accepted");
  } finally { wb.close(); }
});
