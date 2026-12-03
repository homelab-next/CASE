// `cti-rollup-5`: version 4 with the named product sections and the validate stage, as data. The earlier files are not touched. A scripted run publishes; product.md renders the sections in the declared order and names the omitted ones.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { Script } from "../../src/agents/providers/scripted";
import { compose } from "../../src/cli/compose";
import { sha256Hex } from "../../src/core/hash";
import { latestDraft } from "../../src/core/state";
import type { Actor } from "../../src/core/types";
import { verifyCase, verifySections, verifyValidation } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { sampleRoot } from "../helpers/sample-root";

const LAYOUT = join(import.meta.dir, "..", "..", "synth", "layouts", "stack");
const V5 = "cti-rollup-5";
const FILES = ["loops/cti-rollup-4.yaml", `loops/${V5}.yaml`, "context/cti-rollup-3-profile.yaml", "context/schemas/loose-ends-output.yaml", "stages/loose-ends.yaml"];
const human: Actor = { kind: "human", id: "analyst" };
const OPTIONAL = ["executive_summary", "active_exploitation", "vulnerabilities", "ransomware", "supply_chain", "outlook"];

test("the v4 file keeps its bytes; the v5 file declares narrative and sources required, six optional, and a validate stage after publish", () => {
  expect(sha256Hex(readFileSync(join(LAYOUT, "loops", "cti-rollup-4.yaml"), "utf8"))).toBe("0faefc779107f26c303899317f55dfe185a4dc9def2c995443569aee70223659");
  const body = Bun.YAML.parse(readFileSync(join(LAYOUT, "loops", `${V5}.yaml`), "utf8")) as { flow: unknown; stages: (string | { id: string })[] };
  expect(body).toMatchObject({ kind: "loop", id: V5, version: 5, profile: "cti-rollup-3", entry: "frame" });
  expect(body.flow).toMatchObject({ sections: { required: ["narrative", "sources"], optional: OPTIONAL } });
  expect(body.stages.map((s) => (typeof s === "string" ? s : s.id))).toEqual(["frame", "plan", "research", "loose-ends", "assemble", "checks", "evaluate", "challenge", "publish", "validate", "feedback"]);
});

let dir: string;
let sample: ReturnType<typeof sampleRoot>;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cti-v5-"));
  sample = sampleRoot(dir);
  for (const rel of FILES) if (existsSync(join(LAYOUT, rel))) { mkdirSync(dirname(join(sample.root, rel)), { recursive: true }); copyFileSync(join(LAYOUT, rel), join(sample.root, rel)); }
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  wb = Workbench.open(config.data_dir, { onError: () => {} });
  composed = compose(config, wb);
});
afterEach(() => {
  try { composed.close(); } catch { /* closed */ }
  try { wb.close(); } catch { /* closed */ }
  sample.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The sample script with a narrative and an outlook section added to each of the analyst's answers. */
function sectionedScript(ids: readonly string[] = ["outlook", "narrative"]): Script {
  const script = Bun.YAML.parse(readFileSync(join(sample.root, "scripts", "sample-run.yaml"), "utf8")) as Script;
  // the analyst reads the three cards it cites after each card listing: the loop's read-before-cite check asks it, and its pack holds digest lines
  const read = ["Hosts that connected to the address: 198.51.100.77", "Asset with the address, by asset list: 192.0.2.17", "Accounts that signed in to the asset: ws-17.example.net"];
  const turns = script.turns.flatMap((t) => (t.actor === "analyst" && "tool_calls" in t.reply && t.reply.tool_calls?.[0]?.tool === "list_cards"
    ? [t, { actor: "analyst", reply: { tool_calls: read.map((c) => ({ tool: "read_card", args: { why: "Read what is cited.", card: `{{card:${c}}}` } })) } }]
    : [t])).map((t) => {
    if (t.actor !== "analyst" || !("content" in t.reply)) return t;
    const answer = JSON.parse(t.reply.content as string) as Record<string, unknown>;
    const cites = ["{{card:Accounts that signed in to the asset: ws-17.example.net}}"];
    return { ...t, reply: { ...t.reply, content: JSON.stringify({ ...answer, sections: [{ id: "outlook", text: "The connections may go on.", cites: [] }, { id: "narrative", text: "A workstation connects at regular intervals.", cites }].filter((x) => ids.includes(x.id)) }) } };
  });
  return { ...script, turns };
}

test("a scripted run of v5 publishes the sections in the declared order, names the omitted ones in product.md, the case list and verify, and validates", async () => {
  expect(composed.deps.loops!.problems(V5)).toEqual([]);
  expect(composed.deps.loops!.current(V5)!.lock.flow).toMatchObject({ sections: { required: ["narrative", "sources"], optional: OPTIONAL } });
  expect(composed.deps.loops!.current(V5)!.lock.validate).toBe("validate");
  const s = wb.createCase({ title: "Rollup", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop: V5 });
  const providers = new Providers([new ScriptedProvider({ id: "scripted", scripts: [sectionedScript()] })]);
  const engine = Engine.open(s, { ...composed.deps, providers });
  engine.start(human);
  await engine.advance();
  engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
  expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
  const omitted = OPTIONAL.slice(0, -1);
  expect(latestDraft(s.state)!.product.sections_omitted).toEqual(omitted);
  expect(wb.listCases()[0]!.sections_omitted).toEqual(omitted);
  engine.approve({ actor: human });
  await engine.advance();
  const md = readFileSync(join(s.dir, "published", "1", "product.md"), "utf8");
  const at = ["## Narrative", "## Sources\n", "## Outlook"].map((h) => md.indexOf(h));
  expect(at.every((n) => n > 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  expect(md).toContain(`sections omitted: ${omitted.join(", ")}`);
  expect(verifyCase(s.dir).ok).toBe(true);
  expect(verifySections(s.dir)).toMatchObject({ ok: true, checked: true, omitted });
  expect(verifyValidation(s.dir)).toEqual({ ok: true, checked: true, problems: [] });
});

test("a scripted run of v5 whose analyst leaves the narrative out is refused and writes no draft", async () => {
  const s = wb.createCase({ title: "Rollup", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "sample-objective", marking: "TLP:GREEN" }, human, { loop: V5 });
  const providers = new Providers([new ScriptedProvider({ id: "scripted", scripts: [sectionedScript(["outlook"])] })]);
  const engine = Engine.open(s, { ...composed.deps, providers });
  engine.start(human);
  await engine.advance();
  engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
  const at = await engine.advance();
  expect([at.status, at.pause_reason]).toEqual(["paused", "Assemble: the loop requires the sections narrative, sources, and this draft lacks narrative"]);
  expect(latestDraft(s.state)).toBeNull();
});
