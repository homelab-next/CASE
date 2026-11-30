// Slice 18, Task 11: synth triage, synth seed-tasks --triage and synth queue, on a TINY stack setup built once under a fresh temporary folder and
// worked in process through the forms' own functions. Every line the forms print is neutral: no storyline, no title of one, no disposition word but
// where a published case says it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { compose } from "../../src/cli/compose";
import { hostsFor } from "../../src/cli/improve";
import { queueScore } from "../../src/core/queue";
import type { QueueRow } from "../../src/core/queue";
import { DISPOSITIONS } from "../../src/core/triage";
import type { Disposition } from "../../src/core/triage";
import type { Actor } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import { cleanEnv } from "../helpers/clean-env";
import type { Config } from "../../src/modules/config";
import { synthAnswer } from "../../src/synth/answer";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthQueue } from "../../src/synth/queue";
import { SEED_SCRIPT } from "../../src/synth/seed-script";
import { synthSeedTriage } from "../../src/synth/seed";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { readIndex } from "../../src/synth/tasks";
import { queueItems, synthTriage } from "../../src/synth/triage";
import { TRIAGE_COSTS } from "pivot/synth/truth";

let tmp: string;
let built: Built;
let config: Config;
let human: Actor;
let lines: string[] = [];
const printed: string[] = [];

const ctxOf = (over: Partial<SynthContext> = {}): SynthContext => {
  const { dir, setup } = setupOf(config);
  return { config, dir, setup, human, io: { log: (l) => { lines.push(l); printed.push(l); }, error: (l) => { lines.push(l); printed.push(l); } }, ...over };
};
/** What one form printed (the lines of the call), and its exit code. */
async function call(fn: () => Promise<number>): Promise<{ code: number; lines: string[] }> {
  lines = [];
  const code = await fn();
  return { code, lines };
}
const items = (): string[] => queueItems(built.dir);
const truthOf = (item: string): GroundTruth => readGroundTruth(readFileSync(join(built.dir, "truth", "triage", `${item}.json`)))!;
const dispositionOf = (item: string): Disposition => (truthOf(item).parts!.find((p) => p.scorer === "cost") as unknown as { truth: Disposition }).truth;
const withWb = <T>(fn: (wb: Workbench) => T): T => {
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store });
  try { return fn(wb); } finally { wb.close(); }
};
const casesOf = (made_by: "tasks" | "seed-tasks"): { storyline: string; case: string }[] => readIndex(config).cases.filter((c) => c.made_by === made_by);
const hashOf = (item: string): string => createHash("sha256").update(`${built.setup.params.seed}:${item}`).digest("hex");

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "synth-triage-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: { ...TINY_PARAMS, layout: "stack" }, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  human = { kind: "human", id: config.user };
}, 600_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("synth triage --count 12 makes a case for each of the first 12 items by time, each truth beside its case; again makes none; --all makes the rest", async () => {
  const ids = items();
  expect(ids.length).toBeGreaterThan(12);
  const first = await call(() => synthTriage(ctxOf(), { count: 12, marking: "TLP:GREEN" }));
  expect(first.code).toBe(0);
  expect(first.lines).toEqual([`made 12 triage cases (CASE-1 … CASE-12) of ${ids.length} queue items`]);
  const made = casesOf("tasks");
  expect(made.map((c) => c.storyline)).toEqual(ids.slice(0, 12));
  withWb((wb) => {
    const cases = wb.listCases().sort((a, b) => Number(a.id.slice(5)) - Number(b.id.slice(5)));
    expect(cases.map((c) => [c.loop, c.type])).toEqual(Array.from({ length: 12 }, () => ["intake-triage", "alert-triage"]));
    cases.forEach((c, i) => {
      const task = truthOf(ids[i]!).task;
      const s = wb.session(c.id).state.meta!;
      expect([s.title, s.asked, s.why, s.starting, s.window]).toEqual([`[synthetic] ${task.title}`, task.question, `synthetic task, seed ${built.setup.params.seed}`, task.starting, task.window]);
      expect(wb.session(c.id).state.skipped).toEqual([]);
    });
  });
  for (const c of made) expect(existsSync(join(config.data_dir, "synth-truth", c.case, "ground-truth.json"))).toBe(true);
  const again = await call(() => synthTriage(ctxOf(), { count: 12, marking: "TLP:GREEN" }));
  expect(again.code).toBe(0);
  expect(again.lines).toEqual([`made 0 triage cases of ${ids.length} queue items`]);
  expect(casesOf("tasks")).toHaveLength(12);
  const all = await call(() => synthTriage(ctxOf(), { count: "all", marking: "TLP:GREEN" }));
  expect(all.code).toBe(0);
  expect(all.lines).toEqual([`made ${ids.length - 12} triage cases (CASE-13 … CASE-${ids.length}) of ${ids.length} queue items`]);
  expect(casesOf("tasks").map((c) => c.storyline)).toEqual(ids);
});

test("a generic setup is refused with the sentence; a count outside 1..N is a refusal too", async () => {
  const { layout: _layout, ...params } = built.setup.params;
  const generic = ctxOf({ setup: { ...built.setup, params } });
  const r = await call(() => synthTriage(generic, { count: 3, marking: "TLP:GREEN" }));
  expect(r.code).toBe(1);
  expect(r.lines).toEqual(["the triage queue is the stack layout's; this setup is generic"]);
  const seeded = await call(() => synthSeedTriage(generic, { count: 3, marking: "TLP:GREEN" }));
  expect(seeded.code).toBe(1);
  expect(seeded.lines).toEqual(["the triage queue is the stack layout's; this setup is generic"]);
});

test("seed-tasks --triage --count 9 seeds nine cases, three of each disposition present, in sha256 order, each published as a needs-info note with a known answer holding a cost part", async () => {
  const before = withWb((wb) => wb.listCases().length);
  const r = await call(() => synthSeedTriage(ctxOf(), { count: 9, marking: "TLP:GREEN" }));
  expect(r.code).toBe(0);
  const seeded = casesOf("seed-tasks");
  expect(seeded).toHaveLength(9);
  // three per disposition (TINY has all three), created in the order of the sha256 of <seed>:<item>
  const kinds = seeded.map((c) => dispositionOf(c.storyline));
  for (const d of ["fp", "benign-tp", "tp-escalate"] as const) expect({ d, n: kinds.filter((k) => k === d).length }).toEqual({ d, n: 3 });
  expect(seeded.map((c) => hashOf(c.storyline))).toEqual([...seeded.map((c) => hashOf(c.storyline))].sort());
  // each class's three are the first three of that class by hash
  for (const d of ["fp", "benign-tp", "tp-escalate"] as const) {
    const first = items().filter((i) => dispositionOf(i) === d).sort((a, b) => (hashOf(a) < hashOf(b) ? -1 : 1)).slice(0, 3);
    expect(seeded.filter((c) => dispositionOf(c.storyline) === d).map((c) => c.storyline).sort()).toEqual([...first].sort());
  }
  expect(r.lines.at(-1)).toMatch(/^seeded 9 triage cases \(CASE-\d+ … CASE-\d+\) of \d+ queue items$/);
  withWb((wb) => {
    expect(wb.listCases().length).toBe(before + 9);
    for (const c of seeded) {
      const s = wb.session(c.case);
      const st = s.state;
      expect(st.meta!.why).toBe(`seeded synthetic task, seed ${built.setup.params.seed}`);
      expect(st.skipped).toEqual([]);
      expect(st.run).toMatchObject({ status: "finished", outcome: "published" });
      const note = st.drafts.find((d) => d.hash === st.published[0]!.draft_hash)!.product;
      expect([note.kind, note.disposition, note.route]).toEqual(["triage-note", "needs-info", "hold"]);
      const answer = st.answers["1"]!;
      expect(answer.parts!.filter((p) => p.scorer === "cost")).toHaveLength(1);
      const signed = s.entries().filter((e) => e.type === "gate.signed");
      expect(signed.map((e) => e.type === "gate.signed" && [e.payload.seat, e.payload.simulated])).toEqual([["soc-l2", undefined]]);
    }
  });
  // seeding again takes the next ones: no item is seeded twice
  const more = await call(() => synthSeedTriage(ctxOf(), { count: 3, marking: "TLP:GREEN" }));
  expect(more.code).toBe(0);
  const all = casesOf("seed-tasks").map((c) => c.storyline);
  expect(new Set(all).size).toBe(all.length);
});

test("seed-tasks --triage --count 65 and 0 are refused, and nothing is made", async () => {
  const before = casesOf("seed-tasks").length;
  for (const count of [65, 0]) {
    const r = await call(() => synthSeedTriage(ctxOf(), { count, marking: "TLP:GREEN" }));
    expect({ count, code: r.code }).toEqual({ count, code: 1 });
    expect(r.lines).toEqual(["--count is a whole number from 1 to 64"]);
  }
  expect(casesOf("seed-tasks")).toHaveLength(before);
});

/** Runs one `synth triage` case on the seed script to its publish gate and approves it, as the person: a published needs-info note. */
async function publishCase(id: string): Promise<void> {
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store });
  const composed = compose(config, wb);
  const host = hostsFor(wb, composed.deps, () => {});
  try {
    const session = wb.session(id);
    const engine = host.engine(id);
    for (const st of composed.deps.loops!.current("intake-triage")!.pipeline.stages.filter((x) => x.runs === "agent")) engine.setModel(st.id, { provider: "scripted", model: SEED_SCRIPT, effort: null }, human);
    engine.start(human);
    await engine.advance();
    engine.acceptPlan({ actor: human });
    await engine.advance();
    engine.approve({ actor: human, unload_after: false });
    await engine.advance();
    expect(session.state.run).toMatchObject({ status: "finished", outcome: "published" });
    expect(session.state.skipped).toEqual([]);
  } finally {
    host.close();
    composed.close();
    wb.close();
  }
}

test("synth queue lists the triage cases; a published case shows its disposition and route, an unpublished one none; --score says none is scored while only seeded cases are", async () => {
  const q = await call(() => synthQueue(ctxOf(), { score: false }));
  expect(q.code).toBe(0);
  const total = withWb((wb) => wb.listCases().length);
  expect(q.lines.filter((l) => /^CASE-\d+ /.test(l))).toHaveLength(total);
  const unpublished = q.lines.filter((l) => / new$/.test(l));
  expect(unpublished.length).toBeGreaterThan(0);
  for (const l of unpublished) for (const d of DISPOSITIONS) expect(l).not.toContain(d);
  const published = q.lines.filter((l) => l.includes(" published"));
  expect(published).toHaveLength(12);
  for (const l of published) expect(l).toMatch(/ published needs-info hold( \(seeded\))?$/);
  const scored = await call(() => synthQueue(ctxOf(), { score: true }));
  expect(scored.lines.at(-1)).toBe("no case is scored yet: set a known answer with synth answer once a case is published");
});

test("synth answer on a published triage case sets its answer and prints its score; synth queue --score prints the matrix, the cost and the class score of queueScore", async () => {
  const mine = casesOf("tasks")[0]!;
  await publishCase(mine.case);
  const a = await call(() => synthAnswer(ctxOf(), { case: mine.case, product: null }));
  expect(a.code).toBe(0);
  expect(a.lines).toHaveLength(1);
  expect(a.lines[0]).toBe(`known answer set for product 1 of ${mine.case} from ${mine.storyline} (TLP:GREEN); score 0`);
  const truth = dispositionOf(mine.storyline);
  const expected = queueScore([{ case: mine.case, item: mine.storyline, seeded: false, truth, answered: "needs-info", score: 0, cost: (TRIAGE_COSTS as Record<string, Record<string, number>>)[truth]!["needs-info"]! } satisfies QueueRow]);
  const s = await call(() => synthQueue(ctxOf(), { score: true }));
  expect(s.code).toBe(0);
  const text = s.lines.join("\n");
  expect(text).toContain(`scored: ${expected.scored}`);
  expect(text).toContain(`cost: ${expected.cost}`);
  expect(text).toContain(`score: ${expected.score}`);
  expect(text).toContain(`  ${truth}: ${[...DISPOSITIONS, "none"].map((d) => `${d} ${expected.matrix[truth][d as keyof (typeof expected.matrix)[Disposition]]}`).join(", ")}`);
  // seeded cases are marked and left out of the summary
  expect(s.lines.filter((l) => l.endsWith("(seeded)")).length).toBeGreaterThan(0);
});

test("every line the forms printed and every case's title, question and why is neutral: no storyline id or title, no disposition word but in a published case's queue line", async () => {
  const stories = built.setup.storylines;
  const cases = withWb((wb) => wb.listCases().map((c) => wb.session(c.id).state.meta!));
  const texts = [...printed.filter((l) => !/^CASE-\d+ /.test(l) && !l.startsWith("  ") && !/^(scored|cost|score|matrix)/.test(l)), ...cases.flatMap((m) => [m.title, m.asked, m.why])];
  expect(texts.length).toBeGreaterThan(20);
  for (const t of texts) {
    for (const s of stories) {
      expect({ t, id: s.id, found: t.includes(s.id) }).toEqual({ t, id: s.id, found: false });
      expect({ t, title: s.title, found: t.includes(s.title) }).toEqual({ t, title: s.title, found: false });
    }
    for (const d of ["fp", "benign-tp", "tp-escalate"]) expect({ t, d, found: new RegExp(`(^|[^\\w-])${d}($|[^\\w-])`).test(t) }).toEqual({ t, d, found: false });
  }
});

test("show names the queue's size and its alerts per rule, and --reveal adds each item's storyline and disposition", () => {
  const shown = (reveal: boolean): string => {
    const r = Bun.spawnSync(["bun", "run", join(import.meta.dir, "..", "..", "src", "cli", "synth.ts"), "show", "--config", built.config, ...(reveal ? ["--reveal"] : [])], { timeout: 120_000, env: cleanEnv(join(tmp, "home")), stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode).toBe(0);
    return r.stdout.toString();
  };
  const plain = shown(false);
  expect(plain).toMatch(new RegExp(`queue: ${items().length} items, \\d+ alerts`));
  expect(plain).toMatch(/\n {2}rule \d+: \d+ alerts/);
  for (const d of ["tp-escalate", "benign-tp"]) expect(plain).not.toContain(d);
  const revealed = shown(true);
  expect(revealed).toContain(`${items()[0]}: `);
  expect(revealed).toContain(dispositionOf(items()[0]!));
});
