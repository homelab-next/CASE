// CTI flow, task 6b: a loop whose setup admits them records the analyst's claims audit and judgments in the draft, product.md shows them, verify passes, and `synth answer` sets a cti truth's parts on the published product and says
// what each part scores. The sample root with the two properties added to its product and assemble-output schemas; the scripted model; synthetic claim ids and topics.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { Script } from "../../src/agents/providers/scripted";
import { compose } from "../../src/cli/compose";
import { latestDraft } from "../../src/core/state";
import type { Actor } from "../../src/core/types";
import { verifyCase } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { synthAnswer } from "../../src/synth/answer";
import type { SynthContext } from "../../src/synth/setup";
import { recordTruth } from "../../src/synth/tasks";
import type { GroundTruth } from "pivot/synth/truth";
import { sampleRoot } from "../helpers/sample-root";

const human: Actor = { kind: "human", id: "analyst" };
const CLAIMS = [{ claim_id: "CL-000001", verdict: "rejected" }, { claim_id: "CL-000002", verdict: "accepted" }];
const JUDGMENTS = [{ topic: "one-operator", likelihood: "likely" }, { topic: "state-direction", likelihood: "almost certain" }];

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
let config: Config;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cti-audit-"));
  sample = sampleRoot(dir);
  const add = (file: string, props: string) => {
    const path = join(sample.root, "context", "schemas", file);
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text.replace('"properties": {', `"properties": {${props}, `));
  };
  const claims = '"claims": {"type": "array", "items": {"type": "object", "additionalProperties": false, "required": ["claim_id", "verdict"], "properties": {"claim_id": {"type": "string"}, "verdict": {"type": "string"}}}}';
  const judgments = '"judgments": {"type": "array", "items": {"type": "object", "additionalProperties": false, "required": ["topic", "likelihood"], "properties": {"topic": {"type": "string"}, "likelihood": {"type": "string"}}}}';
  add("product.yaml", `${claims}, ${judgments}`);
  add("assemble-output.yaml", `${claims}, ${judgments}`);
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  wb = Workbench.open(config.data_dir, { onError: () => {} });
  composed = compose(config, wb);
});
afterEach(() => {
  try { composed.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
});

function script(more: Record<string, unknown>): Script {
  const s = Bun.YAML.parse(readFileSync(join(sample.root, "scripts", "sample-run.yaml"), "utf8")) as Script;
  return { ...s, turns: s.turns.map((t) => (t.actor !== "analyst" || !("content" in t.reply) ? t : { ...t, reply: { ...t.reply, content: JSON.stringify({ ...(JSON.parse(t.reply.content as string) as object), ...more }) } })) };
}

async function run(more: Record<string, unknown>) {
  const s = wb.createCase({ title: "Rollup", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human);
  const engine = Engine.open(s, { ...composed.deps, providers: new Providers([new ScriptedProvider({ id: "scripted", scripts: [script(more)] })]) });
  engine.start(human);
  await engine.advance();
  engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
  return { s, engine, at: await engine.advance() };
}

const truth: GroundTruth = {
  format: 2, storyline: "intel-actor", title: "Open-source rollup on an invented operator", malicious: true, seed: 15,
  task: { storyline: "intel-actor", case_type: "cti-rollup", title: "Rollup", question: "Who?", want: "domain", starting: [{ type: "actor", value: "Invented Heron" }], window: { from: "2026-09-01T00:00:00.000Z", to: "2026-10-05T00:00:00.000Z" }, seed_route: ["actor_to_reports"] },
  summary: "Invented.", entities: [], findings: [{ claim: "The address is shared among tenants.", likelihood: "likely", confidence: "moderate" }], events: [], kind: "storyline", claims_weight: 40,
  parts: [
    { id: "judgments", scorer: "calibration", field: "judgments", weight: 20, truth: [{ topic: "one-operator", low: "likely", high: "very likely", unknowable: false }, { topic: "state-direction", low: "very unlikely", high: "roughly even chance", unknowable: true }] },
    { id: "shared-host", scorer: "label", field: "claims", weight: 4, select: "CL-000001", truth: "rejected", credit: { unverified: 500 } },
    { id: "no-bad-claim", scorer: "forbid", field: "claims", values: ["CL-000001"] },
  ],
};

async function answered(more: Record<string, unknown>): Promise<{ out: string[]; err: string[]; code: number; s: ReturnType<Workbench["createCase"]> }> {
  const { s, engine } = await run(more);
  engine.approve({ actor: human });
  await engine.advance();
  recordTruth(config, truth, s, "tasks");
  composed.close();
  wb.close();
  const out: string[] = [], err: string[] = [];
  const ctx = { config, dir, setup: { params: { layout: "stack", cti: true }, storylines: [], left_out: [] } as unknown as SynthContext["setup"], human, io: { log: (l: string) => out.push(l), error: (l: string) => err.push(l) } };
  const code = await synthAnswer(ctx, { case: s.id, product: null });
  return { out, err, code, s };
}

test("the draft records the claims audit and the judgments as the analyst gave them, product.md shows them, and verify passes", async () => {
  const { s, engine, at } = await run({ claims: CLAIMS, judgments: JUDGMENTS });
  expect(at).toMatchObject({ status: "waiting", waiting: "publish" });
  expect(latestDraft(s.state)!.product).toMatchObject({ claims: CLAIMS, judgments: JUDGMENTS });
  engine.approve({ actor: human });
  await engine.advance();
  const md = readFileSync(join(s.dir, "published", "1", "product.md"), "utf8");
  expect(md).toContain("## Claims audited");
  expect(md).toContain("CL\\-000002: accepted");
  expect(md).toContain("## Judgments");
  expect(md).toContain("state-direction: almost certain");
  expect(verifyCase(s.dir).ok).toBe(true);
});

test("an answer that audits one claim twice writes no draft, with the sentence", async () => {
  const { s, at } = await run({ claims: [CLAIMS[0], { ...CLAIMS[0]!, verdict: "accepted" }] });
  expect([at.status, at.pause_reason]).toEqual(["paused", "Assemble: a product's claims name CL-000001 twice"]);
  expect(latestDraft(s.state)).toBeNull();
});

test("synth answer scores a cti case: each part and its score, in code", async () => {
  const got = await answered({ claims: [{ claim_id: "CL-000001", verdict: "rejected" }], judgments: JUDGMENTS });
  expect(got.err).toEqual([]);
  expect(got.code).toBe(0);
  const line = got.out.at(-1)!;
  expect(line).toContain("from intel-actor");
  // judgments: 1000 inside the band, 0 for almost certain on the unknowable: 500; the claim rejected as the truth says: 1000; no bad claim accepted: 1000
  expect(line).toMatch(/; score \d+; parts judgments=500 shared-host=1000 no-bad-claim=1000$/);
});

test("synth answer on a cti case that accepts the planted false claim scores 0 and names the part that failed", async () => {
  const got = await answered({ claims: [{ claim_id: "CL-000001", verdict: "accepted" }] });
  expect(got.out.at(-1)!).toMatch(/; score 0; parts judgments=0 shared-host=0 no-bad-claim=0; failed no-bad-claim$/);
});

test("synth answer on a cti case with no claims audit scores 0 and says so", async () => {
  const got = await answered({ judgments: JUDGMENTS });
  expect(got.out.at(-1)!).toMatch(/; score 0; parts judgments=500 shared-host=0 no-bad-claim=0; no claims audit; failed no-bad-claim$/);
});
