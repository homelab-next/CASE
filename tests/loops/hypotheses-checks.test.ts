// A plan that states a hypothesis, a draft that compares it with a matrix, and the checks stage: the run reaches the publish gate on the loops of the stack layout whose flow adds those two fields.
import { afterEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { Script } from "../../src/agents/providers/scripted";
import { compose } from "../../src/cli/compose";
import { latestDraft } from "../../src/core/state";
import type { Actor } from "../../src/core/types";
import { verifyCase, verifyHypotheses, verifyReview } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { sampleRoot } from "../helpers/sample-root";

const LAYOUT = join(import.meta.dir, "..", "..", "synth", "layouts", "stack");
const human: Actor = { kind: "human", id: "analyst" };
const ACCOUNTS = "{{card:Accounts that signed in to the asset: ws-17.example.net}}";
const READ = ["Asset with the address, by asset list: 198.51.100.77", "Hosts that connected to the address: 198.51.100.77", "Asset with the address, by asset list: 192.0.2.17", "Accounts that signed in to the asset: ws-17.example.net"];
const LOOPS = {
  "cti-rollup": ["loops/cti-rollup.yaml", "context/cti-rollup-profile.yaml"],
  "cti-rollup-5": ["loops/cti-rollup-5.yaml", "context/cti-rollup-3-profile.yaml", "context/schemas/loose-ends-output.yaml", "stages/loose-ends.yaml"],
} as const;
const open: (() => void)[] = [];
afterEach(() => { while (open.length > 0) open.pop()!(); });

/** The sample script with one hypothesis in the plan, compared with a matrix in each of the analyst's answers (and a narrative where the loop declares sections); the analyst reads the cards it cites. */
function script(root: string, sections: boolean): Script {
  const made = Bun.YAML.parse(readFileSync(join(root, "scripts", "sample-run.yaml"), "utf8")) as Script;
  const turns = made.turns.flatMap((t) => (t.actor === "analyst" && "tool_calls" in t.reply && t.reply.tool_calls?.[0]?.tool === "list_cards"
    ? [t, { actor: "analyst", reply: { tool_calls: READ.map((c) => ({ tool: "read_card", args: { why: "Read what is cited.", card: `{{card:${c}}}` } })) } }]
    : [t])).map((t) => {
    if (!("content" in t.reply) || (t.actor !== "analyst" && t.actor !== "planner")) return t;
    const answer = JSON.parse(t.reply.content as string) as Record<string, unknown>;
    const extra = t.actor === "planner"
      ? { hypotheses: [{ id: "H1", statement: "A user of the workstation is behind the traffic.", assumptions: [], would_confirm: "a sign-in", would_refute: "no sign-in" }] }
      : {
        hypotheses: [{ id: "H1", verdict: "open", finding_ids: ["f1"], cites: [ACCOUNTS] }], matrix: { H1: { [ACCOUNTS]: "consistent" } },
        ...(sections ? { sections: [{ id: "narrative", text: "A workstation connects at regular intervals.", cites: [ACCOUNTS] }] } : {}),
      };
    return { ...t, reply: { ...t.reply, content: JSON.stringify({ ...answer, ...extra }) } };
  });
  return { ...made, turns };
}

for (const [loop, files] of Object.entries(LOOPS)) {
  test(`${loop}: a draft that compares the plan's hypothesis passes the schema check and reaches the publish gate`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "hyp-checks-"));
    const sample = sampleRoot(dir);
    for (const rel of files) { mkdirSync(dirname(join(sample.root, rel)), { recursive: true }); copyFileSync(join(LAYOUT, rel), join(sample.root, rel)); }
    const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
    const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
    const wb = Workbench.open(config.data_dir, { onError: () => {} });
    const composed = compose(config, wb);
    open.push(() => { composed.close(); wb.close(); sample.close(); rmSync(dir, { recursive: true, force: true }); });
    const s = wb.createCase({ title: "Rollup", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop });
    const providers = new Providers([new ScriptedProvider({ id: "scripted", scripts: [script(sample.root, loop === "cti-rollup-5")] })]);
    const engine = Engine.open(s, { ...composed.deps, providers });
    engine.start(human);
    await engine.advance();
    engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
    const at = await engine.advance();
    const schema = s.entries().flatMap((e) => (e.type === "check.run" && e.payload.check === "schema" ? [e.payload.findings.map((f) => f.message)] : []));
    expect(schema.length).toBeGreaterThan(0);
    expect(schema.flat()).toEqual([]);
    expect([at.status, at.waiting, at.pause_reason]).toEqual(["waiting", "publish", null]);
    const d = latestDraft(s.state)!;
    expect(d.product.hypotheses!.map((h) => h.id)).toEqual(["H1"]);
    expect(Object.keys(d.product.matrix!)).toEqual(["H1"]);
    expect(verifyCase(s.dir).ok).toBe(true);
    expect(verifyHypotheses(s.dir)).toEqual({ ok: true, checked: true, problems: [] });
    expect(verifyReview(s.dir).problems).toEqual([]);
  });
}
