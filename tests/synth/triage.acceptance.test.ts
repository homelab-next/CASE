// Slice 18's acceptance on the stack (Task 13): a TINY stack setup, the scripted model, and the person. The queue is made with `synth triage --all`; a
// test-only scripted analyst (written below from the truth files, inside the temporary setup only, never shipped) disposes of each case, right on all
// but two; the person accepts each plan and approves each publish, but one, which a persona signs (simulated, recorded, never counted); each case is
// answered, and `synth queue --score` prints the matrix, the cost and the class score the test computes from its own list and PATH's TRIAGE_COSTS;
// the queue read of the server gives the same; every case verifies. Then `seed-tasks --triage` seeds a stratified blind sample for an improve run on
// the loop. Every folder is temporary and removed by its exact path; every case is synthetic.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth, TRIAGE_COSTS } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { compose } from "../../src/cli/compose";
import { hostsFor } from "../../src/cli/improve";
import type { QueueRow } from "../../src/core/queue";
import { queueScore } from "../../src/core/queue";
import { DISPOSITIONS } from "../../src/core/triage";
import type { Disposition, Route } from "../../src/core/triage";
import type { Actor, Entry } from "../../src/core/types";
import { scoreLines, verifyCase, verifyScores } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import type { QueueView } from "../../src/core/wire";
import { loadConfig } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import type { Config } from "../../src/modules/config";
import { createApp } from "../../src/server/app";
import { synthAnswer } from "../../src/synth/answer";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthQueue } from "../../src/synth/queue";
import { synthSign } from "../../src/synth/reviews";
import { synthSeedTriage } from "../../src/synth/seed";
import { setupOf } from "../../src/synth/setup";
import type { SynthContext } from "../../src/synth/setup";
import { readIndex } from "../../src/synth/tasks";
import { queueItems, synthTriage } from "../../src/synth/triage";

const REPO = join(import.meta.dir, "..", "..");
const STACK = { ...TINY_PARAMS, layout: "stack" as const };
const me = (c: Config): Actor => ({ kind: "human", id: c.user });

let tmp: string;
let built: Built;
let config: Config;
let items: string[];
const out: string[] = [];
const err: string[] = [];

const ctxOf = (): SynthContext => {
  const { dir, setup } = setupOf(config);
  return { config, dir, setup, human: me(config), io: { log: (l) => out.push(l), error: (l) => err.push(l) } };
};
const truthOf = (item: string): GroundTruth => readGroundTruth(readFileSync(join(built.dir, "truth", "triage", `${item}.json`)))!;
const costPart = (t: GroundTruth): { truth: Disposition } => t.parts!.find((p) => p.scorer === "cost") as unknown as { truth: Disposition };
const truthDisposition = (item: string): Disposition => costPart(truthOf(item)).truth;
const routePart = (t: GroundTruth): { truth: Route } => t.parts!.find((p) => p.scorer === "label" && p.field === "route") as unknown as { truth: Route };

// ---------- the fixed list: what the test-only analyst answers for each item ----------

interface Answer { disposition: Disposition; route: Route }
/** Right on all but two: a true alert called fp, and a false alert called tp-escalate. */
function fixedList(): { answers: Map<string, Answer>; wrongTp: string; wrongFp: string; persona: string } {
  const wrongTp = items.find((i) => truthDisposition(i) === "tp-escalate")!;
  const wrongFp = items.find((i) => truthDisposition(i) === "fp")!;
  const answers = new Map<string, Answer>();
  for (const item of items) {
    const t = truthOf(item);
    answers.set(item, { disposition: truthDisposition(item), route: routePart(t).truth });
  }
  answers.set(wrongTp, { disposition: "fp", route: "detection-engineering" });
  answers.set(wrongFp, { disposition: "tp-escalate", route: "investigation" });
  // one publish is signed by a persona instead of the person
  const persona = items.find((i) => i !== wrongTp && i !== wrongFp && truthDisposition(i) === "benign-tp")!;
  return { answers, wrongTp, wrongFp, persona };
}

type Reply = { content: string } | { tool_calls: { tool: string; args: Record<string, unknown> }[] };
const content = (x: unknown): Reply => ({ content: JSON.stringify(x) });

/** A hostile answer's entities: the keys of the truth's entities part (type:value, at most 32), the first as affected and the rest as context; with none, the queue's entity as affected. */
function entitiesOf(t: GroundTruth, entity: { type: string; value: string }, card: string): { role: string; type: string; value: string; cites: string[] }[] {
  const part = t.parts!.find((p) => p.scorer === "set" && p.field === "entities") as { truth: { key: string }[] } | undefined;
  const own = (part?.truth ?? []).slice(0, 32).map((k, i) => {
    const at = k.key.indexOf(":");
    return { role: i === 0 ? "affected" : "context", type: k.key.slice(0, at), value: k.key.slice(at + 1), cites: [card] };
  });
  return own.length > 0 ? own : [{ role: "affected", type: entity.type, value: entity.value, cites: [card] }];
}

/** The test-only script synth-run: for each item, the turns of its five agents, the analyst's from the fixed list and the item's truth (its claims as findings, its entities). Written inside the temporary setup only. */
function runScript(answers: Map<string, Answer>): string {
  const registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
  const turns: { actor: string; when: string[]; reply: Reply }[] = [];
  for (const item of items) {
    const t = truthOf(item);
    const task = t.task;
    const when = [task.question];
    const entity = task.starting.find((o) => o.type !== "alert")!;
    const routes = entity.type === "host" ? [["host_to_ci", "account"], ["host_to_changes", "change"]] : [["address_to_agent", "agent"]];
    const card = `{{card:${registry.pivot(routes[0]![0]!)!.title}: ${entity.value}}}`;
    const said = answers.get(item)!;
    const narrative = (section: string, text: string) => ({ tool: "propose_narrative", args: { why: `Write the ${section}.`, section, text, cites: [card] } });
    const findings = t.findings.map((f) => ({
      tool: "propose_assessment",
      args: { why: "State what the alerts show.", claim: f.claim, likelihood: f.likelihood, confidence: f.confidence, confidence_basis: "The lookups and the alerts agree.", cites: [card], assumptions: [], reasoning: "The group is read from the lookups the plan ran." },
    }));
    const hostile = said.disposition === "tp-escalate";
    const disposition = {
      tool: "propose_disposition",
      args: {
        why: "Dispose of the group.", disposition: said.disposition, route: said.route,
        ...(hostile
          ? { entities: entitiesOf(t, entity, card) }
          : { cause: { text: "Routine activity the lookups explain.", cites: [card] } }),
      },
    };
    turns.push(
      { actor: "orchestrator", when, reply: content({ goals: [{ title: task.title, question: task.question, want: task.want }], window: { from: task.window.from, to: task.window.to }, limits: { allow_unconfirmed: true, max_weight: null }, notes: "Test run." }) },
      { actor: "planner", when, reply: content({ goal: task.title, subgoals: routes.map(([pivot, want]) => ({ title: registry.pivot(pivot!)!.title, question: `What does ${pivot} say of ${entity.value}?`, have: [{ type: entity.type, value: entity.value }], want, route: [pivot] })) }) },
      ...routes.map((_, i) => ({ actor: `researcher-g${i + 1}`, when, reply: content({ outcome: "answered", found: [], note: "The lookup ran." }) })),
      { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See the cards." } }] } },
      { actor: "analyst", when, reply: { tool_calls: [...findings, narrative("summary", "The group is disposed."), narrative("gaps_and_limits", "Only the free lookups were run."), narrative("alternatives", "Another reading was weighed."), narrative("assessment", "The note follows the lookups."), disposition] } },
      { actor: "analyst", when, reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The lookups are complete."], note: "First note." }) },
      { actor: "publisher", when, reply: content({ title: `[synthetic] ${task.title}`, note: "Synthetic run." }) },
    );
  }
  return ["kind: script", `id: ${SYNTH_RUN}`, "title: Test-only scripted triage runs", "context: 65536", "turns:", ...turns.map((x) => `  - ${JSON.stringify(x)}`), ""].join("\n");
}

let list: ReturnType<typeof fixedList>;
let cases: Map<string, string>;   // item -> case id

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "triage-acceptance-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: STACK, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  items = queueItems(built.dir);
  list = fixedList();
  // the test-only scripted analyst, inside the temporary setup only
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), runScript(list.answers));
  expect(await synthTriage(ctxOf(), { count: "all", marking: "TLP:GREEN" })).toBe(0);
  cases = new Map(readIndex(config).cases.filter((c) => c.made_by === "tasks").map((c) => [c.storyline, c.case]));
  expect(cases.size).toBe(items.length);
}, 900_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

/** Runs every case to its publish gate, accepting each plan as the person; every publish but the persona's is approved by the person. */
async function runAll(): Promise<void> {
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: () => {} });
  const composed = compose(config, wb);
  const host = hostsFor(wb, composed.deps, () => {});
  try {
    for (const item of items) {
      const id = cases.get(item)!;
      const session = wb.session(id);
      const engine = host.engine(id);
      engine.start(me(config));
      await engine.advance();
      expect({ id, run: session.state.run.status, waiting: session.state.run.waiting }).toEqual({ id, run: "waiting", waiting: "plan" });
      engine.acceptPlan({ actor: me(config) });
      await engine.advance();
      expect({ id, run: session.state.run.status, waiting: session.state.run.waiting, why: session.state.run.pause_reason }).toEqual({ id, run: "waiting", waiting: "publish", why: null });
      if (item !== list.persona) {
        engine.approve({ actor: me(config), unload_after: false });
        await engine.advance();
        expect({ id, outcome: session.state.run.outcome }).toEqual({ id, outcome: "published" });
      }
      expect(session.state.skipped).toEqual([]);
    }
  } finally {
    host.close();
    composed.close();
    wb.close();
  }
}

test("the queue is triaged: each case run to its gates, signed by the person but one by a persona (simulated), each answered; the matrix, the cost and the class score are the test's own", async () => {
  await runAll();
  // the persona's publish: simulated, recorded, never counted
  const personaCase = cases.get(list.persona)!;
  out.length = 0; err.length = 0;
  expect(await synthSign(ctxOf(), { case: personaCase, persona: "persona-l1", conditions: [], expiry: null, note: null })).toBe(0);
  expect(out.join("\n")).toContain("persona-l1 signed as soc-l1");
  for (const item of items) {
    out.length = 0; err.length = 0;
    expect({ item, code: await synthAnswer(ctxOf(), { case: cases.get(item)!, product: null }), err: [...err] }).toEqual({ item, code: 0, err: [] });
  }
  // what the test expects, from its own list and PATH's matrix: right answers keep their whole base (their claims, route and entities are the truth's), the true alert
  // called fp scores 0, and the false alert called tp-escalate keeps its claims and loses its route and 300 of 1000
  const rows: QueueRow[] = items.map((item) => {
    const truth = truthDisposition(item);
    const said = list.answers.get(item)!.disposition;
    const cost = said === truth ? 0 : (TRIAGE_COSTS as Record<string, Record<string, number>>)[truth]![said]!;
    const base = item === list.wrongFp ? 500 : 1000;
    return { case: cases.get(item)!, item, seeded: false, truth, answered: said, cost, score: item === list.wrongTp ? 0 : Math.round((base * (1000 - cost)) / 1000) };
  });
  const expected = queueScore(rows);
  expect(expected.scored).toBe(items.length);
  expect(expected.cost).toBe(1000 + 300);
  out.length = 0; err.length = 0;
  expect(await synthQueue(ctxOf(), { score: true })).toBe(0);
  const text = out.join("\n");
  expect(text).toContain(`scored: ${expected.scored}`);
  expect(text).toContain(`cost: ${expected.cost}`);
  expect(text).toContain(`score: ${expected.score}`);
  for (const t of ["fp", "benign-tp", "tp-escalate"] as const) {
    const row = expected.matrix[t];
    expect(text).toContain(`  ${t}: ${[...DISPOSITIONS, "none"].map((d) => `${d} ${row[d as keyof typeof row]}`).join(", ")}`);
  }
  expect(expected.matrix["tp-escalate"].fp).toBe(1);
  expect(expected.matrix.fp["tp-escalate"]).toBe(1);
}, 900_000);

test("GET /api/queue, the server built in process (no socket), gives the same summary and one row per case; its JSON holds no truth, storyline or answer", async () => {
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: () => {} });
  const composed = compose(config, wb);
  const origin = "http://127.0.0.1:47477";
  const app = createApp({ config, wb, deps: composed.deps, problems: composed.problems, assets: { html: "", js: "", css: "" }, onError: () => {}, reload: () => composed.reload(), secrets: () => composed.secrets(), origin });
  try {
    const res = await app.handle(new Request(`${origin}/api/queue`, { headers: { host: new URL(origin).host } }));
    expect(res.status).toBe(200);
    const text = await res.text();
    const view = JSON.parse(text) as QueueView;
    expect(view.rows).toHaveLength(items.length);
    expect(view.rows.every((r) => r.status === "published" && r.disposition !== null && r.score !== null && !r.seeded)).toBe(true);
    // the same summary the form printed: scored, cost, class score
    const rows: QueueRow[] = view.rows.map((r) => ({ case: r.case, item: r.item, seeded: false, truth: truthDisposition(r.item!), answered: r.disposition, score: r.score, cost: null }));
    expect(view.summary!.scored).toBe(items.length);
    expect(view.summary!.score).toBe(queueScore(rows.map((r) => ({ ...r, cost: 0 }))).score);
    expect(view.summary!.matrix["tp-escalate"].fp).toBe(1);
    expect(view.summary!.matrix.fp["tp-escalate"]).toBe(1);
    // the seats a route reaches, from the org the run bound: the incident-response items reach ir-lead
    const ir = view.rows.filter((r) => r.route === "incident-response");
    expect(ir.length).toBeGreaterThan(0);
    for (const r of ir) expect(r.seats).toEqual([{ kind: "incident-commander", seats: ["ir-lead"] }]);
    for (const secret of ["synth-truth", "ground-truth", "truth/triage", "queue.json", "claims_weight", "\"parts\"", "\"costs\""]) expect(text).not.toContain(secret);
    for (const t of items.map(truthOf)) for (const x of [t.summary, ...t.findings.map((f) => f.claim)]) expect(text).not.toContain(x);
    for (const s of built.setup.storylines) expect(text).not.toContain(s.id);
  } finally {
    await app.close();
    composed.close();
    wb.close();
  }
}, 300_000);

test("every case verifies; the persona's publication is simulated and no other is", () => {
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: () => {} });
  try {
    for (const item of items) {
      const s = wb.session(cases.get(item)!);
      expect({ case: s.id, ok: verifyCase(s.dir).ok }).toEqual({ case: s.id, ok: true });
      const published = s.entries().filter((e): e is Extract<Entry, { type: "product.published" }> => e.type === "product.published");
      expect({ case: s.id, simulated: published.map((p) => p.payload.simulated === true) }).toEqual({ case: s.id, simulated: [item === list.persona] });
      expect(s.state.skipped).toEqual([]);
    }
  } finally {
    wb.close();
  }
}, 300_000);

/** Every blob an entry's payload names, at any depth. */
function blobsOf(x: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(x)) for (const v of x) blobsOf(v, out);
  else if (x !== null && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.blob === "string" && /^[0-9a-f]{64}$/.test(o.blob)) out.add(o.blob);
    for (const v of Object.values(o)) blobsOf(v, out);
  }
  return out;
}

test("the judge stays blind: no request a model was sent before the analyst's first, no lookup result, holds a truth's summary, a claim, a storyline id, a disposition word beside the item id or a cost row", () => {
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: () => {} });
  try {
    const secrets = items.flatMap((i) => { const t = truthOf(i); return [t.summary, ...t.findings.map((f) => f.claim)]; }).flatMap((x) => [x, JSON.stringify(x).slice(1, -1)]);
    let requests = 0, results = 0;
    for (const item of items) {
      const s = wb.session(cases.get(item)!);
      const entries = s.entries();
      const tools = new Map(entries.filter((e): e is Extract<Entry, { type: "tool.called" }> => e.type === "tool.called").map((e) => [e.payload.call, e.payload.tool]));
      let analyst = false;
      const texts: string[] = [];
      for (const e of entries) {
        if (e.type === "model.request") {
          // the analyst's own later requests hold what it said (the test-only script says the truth's claims); the others, and its first, never
          const first = e.stage === "assemble-triage" && !analyst;
          if (e.stage === "assemble-triage") analyst = true;
          if (e.stage === "frame" || e.stage === "plan" || e.stage === "research" || first) { requests++; texts.push(...[...blobsOf(e.payload)].map((b) => new TextDecoder().decode(s.blobs.get(b)))); }
        } else if (e.type === "tool.returned" && e.payload.result !== null && !(tools.get(e.payload.call) ?? "propose_").startsWith("propose_")) {
          results++;
          texts.push(new TextDecoder().decode(s.blobs.get(e.payload.result.blob)));
        }
      }
      for (const t of texts) {
        for (const secret of secrets) expect({ item, leaked: t.includes(secret) }).toEqual({ item, leaked: false });
        for (const st of built.setup.storylines) expect({ item, id: st.id, leaked: t.includes(st.id) }).toEqual({ item, id: st.id, leaked: false });
        expect({ item, beside: new RegExp(`${item}[^\\n]{0,80}(?<![\\w-])(fp|benign-tp|tp-escalate)(?![\\w-])`).test(t) }).toEqual({ item, beside: false });
        for (const cost of ["\"costs\"", "scorer\":\"cost", "TRIAGE_COSTS"]) expect({ item, cost, leaked: t.includes(cost) }).toEqual({ item, cost, leaked: false });
      }
    }
    expect(requests).toBeGreaterThan(items.length * 3);
    expect(results).toBeGreaterThanOrEqual(items.length);
  } finally {
    wb.close();
  }
}, 300_000);

/** The improve loop's three agents in the test-only script: one change to a procedure the loop's stages read, K1 chosen, one lesson. Appended to the script inside the temporary setup. */
function improveTurns(): string {
  const file = "context/procedures/research.md";
  const text = readFileSync(join(built.dir, "root", file), "utf8");
  const changed = `${text.trimEnd()}\n\nFor an alert group, run the host's configuration-item lookup before its changes.\n`;
  const turns = [
    { actor: "proposer", reply: { tool_calls: [{ tool: "propose_change", args: { why: "A group is read better from the asset first.", title: "Read the asset before its changes", files: [{ path: file, text: changed }] } }] } },
    { actor: "proposer", reply: content({ proposed: 1, note: "One change: the asset is read before its changes." }) },
    { actor: "composer", reply: content({ choice: "K1", why: "K1 asks for the asset first; the outputs are alike." }) },
    { actor: "reflector", reply: content({ lessons: [{ title: "Read the asset first", text: "Read the asset's criticality before its changes, so the route is chosen with it in view.", triggers: [{ observable: "host" }] }] }) },
  ];
  return turns.map((t) => `  - ${JSON.stringify(t)}\n`).join("");
}

test("seed-tasks --triage --count 8 seeds a stratified blind sample; an improve run on intake-triage selects those eight alert-triage tasks only, each disposition among them, scores them with cost parts, and verify reports the score lines ok", async () => {
  const before = new Set(readIndex(config).cases.filter((c) => c.made_by === "seed-tasks").map((c) => c.case));
  out.length = 0; err.length = 0;
  expect(await synthSeedTriage(ctxOf(), { count: 8, marking: "TLP:GREEN" })).toBe(0);
  expect(err).toEqual([]);
  const seeded = readIndex(config).cases.filter((c) => c.made_by === "seed-tasks" && !before.has(c.case));
  expect(seeded).toHaveLength(8);
  const kinds = new Set(seeded.map((c) => truthDisposition(c.storyline)));
  expect([...kinds].sort()).toEqual(["benign-tp", "fp", "tp-escalate"]);
  // the improve loop's three agents join the test-only script (inside the temporary setup only)
  const scriptFile = join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`);
  writeFileSync(scriptFile, `${readFileSync(scriptFile, "utf8").trimEnd()}\n${improveTurns()}`);
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: () => {} });
  const composed = compose(config, wb);
  const host = hostsFor(wb, composed.deps, () => {});
  try {
    const s = wb.createCase(
      { title: "Improve intake-triage for alert-triage", asked: "Which change to loop intake-triage makes alert-triage cases more correct?", why: "a synthetic improve run", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:GREEN" },
      me(config), { loop: "improve", type: "alert-triage", improve: { target: "intake-triage", case_type: "alert-triage", tasks: 8, candidates: 1, repeats: 1 } },
    );
    const engine = host.engine(s.id);
    engine.start(me(config));
    await engine.advance();
    const picked = s.entries().filter((e): e is Extract<Entry, { type: "improve.task" }> => e.type === "improve.task").map((e) => e.payload.case).sort();
    expect(picked).toEqual(seeded.map((c) => c.case).sort());
    // the sheet: every row holds the cost part's score, and the score lines verify
    const judged = s.entries().find((e): e is Extract<Entry, { type: "judge.scored" }> => e.type === "judge.scored");
    expect(judged).toBeDefined();
    const sheet = JSON.parse(new TextDecoder().decode(s.blobs.get(judged!.payload.scores.blob))) as { outputs: { parts?: { id: string }[] }[] };
    expect(sheet.outputs.length).toBe(16);
    for (const o of sheet.outputs) expect(o.parts!.some((p) => p.id === "disposition")).toBe(true);
    expect(verifyScores(s.dir)).toEqual({ ok: true, scored: true, problem: null });
    expect(scoreLines(verifyScores(s.dir)).join("\n")).toContain("ok");
    expect(verifyCase(s.dir).ok).toBe(true);
    expect(s.state.skipped).toEqual([]);
  } finally {
    host.close();
    composed.close();
    wb.close();
  }
}, 900_000);
