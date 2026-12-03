// CTI flow, task 5: a workbench on the sample root with the stack layout's cti-lite files, whose scripted sample run reaches the publish gate; the person signs, and the validate stage runs after it.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect } from "bun:test";
import { SAMPLE_START, SAMPLE_WINDOW } from "../../scripts/make-sample-data";
import { compose } from "../../src/cli/compose";
import type { CaseSession } from "../../src/core/session";
import type { Actor, Entry } from "../../src/core/types";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import type { Script } from "../../src/agents/providers/scripted";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import { sampleRoot } from "./sample-root";

export const LAYOUT = join(import.meta.dir, "..", "..", "synth", "layouts", "stack");
export const LITE_FILES = ["loops/cti-lite.yaml", "context/cti-lite-profile.yaml", "context/schemas/lessons-structured-output.yaml", "context/cti-objective.yaml"];
export const human: Actor = { kind: "human", id: "analyst" };

export function layoutRoot(dir: string, files: readonly string[]): ReturnType<typeof sampleRoot> {
  const sample = sampleRoot(dir);
  for (const rel of files) if (existsSync(join(LAYOUT, rel))) { mkdirSync(dirname(join(sample.root, rel)), { recursive: true }); copyFileSync(join(LAYOUT, rel), join(sample.root, rel)); }
  return sample;
}

const CITED = ["Hosts that connected to the address: 198.51.100.77", "Asset with the address, by asset list: 192.0.2.17", "Accounts that signed in to the asset: ws-17.example.net"];
/** The sample script with one more analyst turn after each of its card listings: the analyst reads the three cards it cites (cti-lite checks read-before-cite, and its pack holds digest lines). */
function readingScript(file: string): Script {
  const script = Bun.YAML.parse(readFileSync(file, "utf8")) as Script;
  const turns = script.turns.flatMap((t) => (t.actor === "analyst" && "tool_calls" in t.reply && t.reply.tool_calls?.[0]?.tool === "list_cards"
    ? [t, { actor: "analyst", reply: { tool_calls: CITED.map((c) => ({ tool: "read_card", args: { why: "Read what is cited.", card: `{{card:${c}}}` } })) } }]
    : [t]));
  return { ...script, turns };
}

/** `loop`: more YAML appended to the cti-lite loop file of this rig only. */
export function liteRig(opts: { loop?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cti-lite-"));
  const sample = layoutRoot(dir, LITE_FILES);
  if (opts.loop !== undefined) appendFileSync(join(sample.root, "loops", "cti-lite.yaml"), opts.loop);
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], research: { parallel: 1 }, loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  const wb = Workbench.open(config.data_dir, { onError: () => {} });
  const composed = compose(config, wb);
  const close = (): void => {
    try { composed.close(); } catch { /* closed */ }
    try { wb.close(); } catch { /* closed */ }
    sample.close();
    rmSync(dir, { recursive: true, force: true });
  };
  const toPublishGate = async (): Promise<{ s: CaseSession; engine: Engine }> => {
    expect(composed.deps.loops!.problems("cti-lite")).toEqual([]);
    const s = wb.createCase({ title: "Rollup", asked: "Who is behind the traffic to 198.51.100.77?", why: "test", starting: [SAMPLE_START], window: SAMPLE_WINDOW, objective: "cti-objective", marking: "TLP:GREEN" }, human, { loop: "cti-lite" });
    const providers = new Providers([new ScriptedProvider({ id: "scripted", scripts: [readingScript(join(sample.root, "scripts", "sample-run.yaml"))] })]);
    const engine = Engine.open(s, { ...composed.deps, providers });
    engine.start(human);
    await engine.advance();
    engine.acceptPlan({ budgets: { s3: 1 }, actor: human });
    expect(await engine.advance()).toMatchObject({ status: "waiting", waiting: "publish" });
    return { s, engine };
  };
  return { dir, config, wb, composed, sample, toPublishGate, close };
}
export const ofType = <T extends Entry["type"]>(s: CaseSession, t: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === t);
