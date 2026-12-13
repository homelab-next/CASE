// Slice 19's acceptance on the stack (task 4): a TINY stack setup, the scripted model and the person. The waf-burst case's planner proposes a plan; the person
// reads the explorer's pre-fill, adds a start (the site's name) and a column goal, picks a route for it, and accepts the edited plan in one click with a budget for
// the costly step; the run executes it. A second case of the same question is accepted with no budget: its costly step does not run. Every lookup came through
// runQuery after plan.accepted; replay equals live; verify passes. The read routes write nothing; an agent actor, a stale basis and a refused edit write nothing.
// Synthetic only; every folder is removed by its exact path; nothing is left running.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import type { SynthParams } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { compose } from "../../src/cli/compose";
import type { ExplorerEdit, ExplorerPrefill } from "../../src/core/explorer";
import { fold } from "../../src/core/state";
import type { Actor, Entry } from "../../src/core/types";
import type { CommandResult } from "../../src/core/wire";
import { verifyCase } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { createApp } from "../../src/server/app";
import type { App } from "../../src/server/app";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { synthTasks } from "../../src/synth/tasks";
import type { SynthContext } from "../../src/synth/setup";
import { setupOf } from "../../src/synth/setup";
import { readIndex } from "../../src/synth/tasks";
import { README as README_AND_DOCS } from "../helpers/readme-docs";

const STACK: Partial<SynthParams> = { ...TINY_PARAMS, layout: "stack" };
const STORY = "waf-burst";
const COLUMN = "safeline.safeline_attack_events.ip";
const ORIGIN = "http://127.0.0.1:47479";

let tmp: string;
let built: Built;
let config: Config;
let human: Actor;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
let app: App;
const errors: string[] = [];

type Reply = { content: string } | { tool_calls: { tool: string; args: Record<string, unknown> }[] };
type Turn = { actor: string; reply: Reply };
const content = (x: unknown): Reply => ({ content: JSON.stringify(x) });
const call = (tool: string, args: Record<string, unknown>): Reply => ({ tool_calls: [{ tool, args }] });
const truthOf = (id: string): GroundTruth => readGroundTruth(readFileSync(join(built.dir, "truth", `${id}.json`)))!;
const registryOf = () => loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
const scriptOf = (turns: Turn[]): string => ["kind: script", `id: ${SYNTH_RUN}`, "title: Scripted explorer acceptance", "context: 65536",
  "# Synthetic. Written by a test from the setup's build; never shipped in a root.", "turns:", ...turns.map((t) => `  - ${JSON.stringify(t)}`), ""].join("\n");
const headers = { host: new URL(ORIGIN).host };
const get = (path: string): Promise<Response> => app.handle(new Request(`${ORIGIN}${path}`, { headers }));
const post = (path: string, body: unknown): Promise<Response> => app.handle(new Request(`${ORIGIN}${path}`, { method: "POST", body: JSON.stringify(body), headers: { ...headers, origin: ORIGIN, "content-type": "application/json" } }));
async function command(id: string, name: string, args: Record<string, unknown> = {}): Promise<{ status: number; body: CommandResult }> {
  const res = await post(`/api/cases/${id}/commands`, { command: name, args });
  return { status: res.status, body: (await res.json()) as CommandResult };
}
const entries = (id: string): Entry[] => app.hub.read(id).entries();
const stateOf = (id: string) => app.hub.read(id).state;
const prefillOf = async (id: string): Promise<ExplorerPrefill> => (await (await get(`/api/cases/${id}/explorer/prefill`)).json()) as ExplorerPrefill;

/** The scripted investigation of the waf-burst case (the stack acceptance's own), for one case: the plan the model proposes has three steps. */
function turnsFor(truth: GroundTruth, lanes: number): Turn[] {
  const role = (r: string): string => truth.entities.find((e) => e.role === r)!.value;
  const address = role("scanner"), event = role("attack-event"), passed = role("passed-url");
  const { window } = truth.task;
  const have = [{ type: "address", value: address }];
  const lane = (n: number, step: string, found: unknown[], note: string): Turn[] => [
    { actor: `researcher-g${n}`, reply: call("run_step", { why: `Run ${step}.`, step }) },
    { actor: `researcher-g${n}`, reply: content({ outcome: "answered", found, note }) },
  ];
  return [
    { actor: "orchestrator", reply: call("list_sources", { why: "See what may be asked before framing." }) },
    {
      actor: "orchestrator",
      reply: content({
        goals: [{ title: "What the WAF saw", question: `Which attack events did the WAF log from ${address}?`, want: "waf_event" }, { title: "What got through", question: `Did anything from ${address} reach the web front?`, want: "url" }],
        window: { from: window.from, to: window.to }, limits: { allow_unconfirmed: false, max_weight: null }, notes: "Use the task's window as given.",
      }),
    },
    {
      actor: "planner",
      reply: content({
        goal: `Find what ${address} tried against the web front`,
        subgoals: [
          { title: "The WAF's attack events", question: `Which attack events did the WAF log from ${address}?`, have, want: "waf_event", route: ["address_to_waf_events"] },
          { title: "The honeypot", question: `Did ${address} hit the honeypot?`, have, want: "signature", route: ["address_to_honeypot"] },
          { title: "The web front's answers", question: `What did the web front answer ${address}?`, have, want: "url", route: ["address_to_web_requests"] },
        ],
      }),
    },
    ...lane(1, "s1", [{ type: "waf_event", value: event }], `The WAF logged attack event ${event} from ${address}.`),
    ...lane(2, "s2", [], `${address} hit the honeypot.`),
    ...lane(3, "s3", [{ type: "url", value: passed }], "The requests that passed were answered with errors."),
    ...(lanes > 3 ? lane(4, "s4", [], "The site's own WAF events.") : []),
  ];
}

function ctxOf(): SynthContext {
  const { dir, setup } = setupOf(config);
  return { config, dir, setup, human, io: { log: () => {}, error: (l) => errors.push(l) } };
}
const caseOf = (storyline: string): string => readIndex(config).cases.find((c) => c.storyline === storyline && c.made_by === "tasks")!.case;

/** A second case of the same question, made as the first was: a person's request over the same starting point and window. */
async function twin(id: string): Promise<string> {
  const meta = app.hub.read(id).state.meta!;
  const res = await post("/api/cases", { title: `${meta.title} again`, asked: meta.asked, why: meta.why, starting: meta.starting, window: meta.window, objective: meta.objective, marking: meta.marking });
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: string }).id;
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "explorer-acceptance-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: STACK, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  human = { kind: "human", id: config.user };
  expect(await synthTasks(ctxOf(), { only: null, marking: "TLP:GREEN" })).toBe(0);
  const truth = truthOf(STORY);
  // the first case's turns, then the twin's (the scripted model hands each actor its turns in order)
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), scriptOf([...turnsFor(truth, 4), ...turnsFor(truth, 3)]));
  wb = Workbench.open(config.data_dir, { store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => errors.push(String(e)) });
  composed = compose(config, wb);
  app = createApp({ config, wb, deps: composed.deps, problems: composed.problems, assets: { html: "", js: "", css: "" }, onError: (e) => errors.push(String(e)), reload: () => composed.reload(), secrets: () => composed.secrets(), origin: ORIGIN });
}, 600_000);
afterAll(async () => {
  try {
    await app?.close();
    composed?.close();
    wb?.close();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

let id = "";
let prefill: ExplorerPrefill;
let agentPlan = "";
const site = (): string => truthOf(STORY).entities.find((e) => e.role === "site")!.value;
/** The agent's picks and, from the site's name, a route to a column goal. */
const edited = (p: ExplorerPrefill): ExplorerEdit => ({
  ...p.edit,
  starts: [...p.edit.starts, { type: "domain", column: null, value: site() }],
  goals: [...p.edit.goals, { kind: "column", column: COLUMN }],
  picks: [...p.edit.picks, { goal: `column:${COLUMN}`, hops: ["domain_to_waf_events"] }],
});

test("the planner's plan waits at the gate, and its explorer pre-fill is derived from it", async () => {
  id = caseOf(STORY);
  expect((await command(id, "start_run")).status).toBe(200);
  await app.hub.idle();
  expect(stateOf(id).run.waiting).toBe("plan");
  const plan = stateOf(id).plan.current!;
  agentPlan = plan.id;
  expect(plan.steps.map((s) => [s.pivot, s.free])).toEqual([["address_to_waf_events", true], ["address_to_honeypot", true], ["address_to_web_requests", false]]);
  expect(plan.explorer).toBeUndefined();
  prefill = await prefillOf(id);
  expect(prefill.plan).toBe(agentPlan);
  expect(prefill.edit.starts).toEqual([{ type: "address", column: null, value: truthOf(STORY).entities.find((e) => e.role === "scanner")!.value }]);
  expect(prefill.edit.picks.map((p) => p.hops)).toEqual([["address_to_waf_events"], ["address_to_honeypot"], ["address_to_web_requests"]]);
});

test("boundary: the read routes write nothing, an agent actor cannot propose or accept, a stale basis and a refused edit write nothing", async () => {
  const before = entries(id).length;
  expect((await get(`/api/cases/${id}/explorer/graph`)).status).toBe(200);
  expect((await post(`/api/cases/${id}/explorer/explore`, { starts: prefill.edit.starts.map((s) => ({ type: s.type!, value: s.value })), goals: [{ kind: "column", column: COLUMN }] })).status).toBe(200);
  await prefillOf(id);
  expect(entries(id).length).toBe(before);
  const agent: Actor = { kind: "agent", id: "planner", stage: "plan", profile: "investigation", model: "scripted", effort: null, where: "machine" };
  const engine = app.hub.engine(id);
  expect(() => engine.proposeExplorerPlan({ edit: edited(prefill), actor: agent })).toThrow(/only a person/);
  expect(() => engine.acceptExplorerPlan({ edit: edited(prefill), actor: agent })).toThrow(/only a person/);
  expect((await command(id, "accept_explorer_plan", { edit: { ...edited(prefill), basis: "plan-9" } })).status).toBe(409);
  expect((await command(id, "propose_explorer_plan", { edit: { ...edited(prefill), basis: "plan-9" } })).status).toBe(409);
  // an edit the explorer would not offer: a route that does not reach its goal, and a start that is not what its type says
  const bad = { ...edited(prefill), picks: [...prefill.edit.picks, { goal: `column:${COLUMN}`, hops: ["address_to_honeypot"] }] };
  expect((await command(id, "accept_explorer_plan", { edit: bad })).status).toBe(409);
  const notDomain = { ...edited(prefill), starts: [...prefill.edit.starts, { type: "domain", column: null, value: "not a domain" }] };
  expect((await command(id, "accept_explorer_plan", { edit: notDomain })).status).toBe(409);
  expect(entries(id).length).toBe(before);
  expect(stateOf(id).run.waiting).toBe("plan");
});

test("the person's edited plan is accepted in one click with a budget for the costly step, and the run executes it through runQuery after plan.accepted", async () => {
  const before = entries(id).length;
  const r = await command(id, "accept_explorer_plan", { edit: edited(prefill), budgets: { address_to_web_requests: 1 } });
  expect(r).toMatchObject({ status: 200 });
  await app.hub.idle();
  const all = entries(id);
  const added = all.slice(before);
  // one human plan.proposed after the agent's, one plan.accepted by a person, in one commit
  const proposed = all.filter((e) => e.type === "plan.proposed");
  expect(proposed.map((e) => e.actor.kind)).toEqual(["agent", "human"]);
  const accepted = all.filter((e) => e.type === "plan.accepted");
  expect(accepted).toHaveLength(1);
  expect(accepted[0]!.actor).toEqual(human);
  expect(added.slice(0, 2).map((e) => e.type)).toEqual(["plan.proposed", "plan.accepted"]);
  expect(added[0]!.ts).toBe(added[1]!.ts);
  const plan = stateOf(id).plan.current!;
  expect(plan.explorer).toMatchObject({ format: "path-plan", basis: agentPlan, goals: expect.arrayContaining([`column:${COLUMN}`]) });
  expect(plan.steps.map((s) => s.pivot)).toEqual(["address_to_waf_events", "address_to_honeypot", "address_to_web_requests", "domain_to_waf_events"]);
  expect(plan.steps.every((s) => s.via !== undefined)).toBe(true);
  const costly = plan.steps.find((s) => !s.free)!;
  expect(stateOf(id).plan.budgets).toEqual({ [costly.id]: 1 });
  // every lookup that ran was issued after the acceptance, and each of the plan's four steps ran
  const issued = all.filter((e) => e.type === "query.issued");
  expect(issued.length).toBeGreaterThan(0);
  for (const q of issued) expect(q.seq).toBeGreaterThan(accepted[0]!.seq);
  const steps = new Set(issued.map((q) => (q.type === "query.issued" ? q.payload.step : null)));
  for (const s of plan.steps) expect({ step: s.id, ran: steps.has(s.id) }).toEqual({ step: s.id, ran: true });
  expect(stateOf(id).run.stages.find((s) => s.id === "research")!.status).toBe("passed");
  // replay equals live; verify passes
  expect(fold(all)).toEqual(stateOf(id));
  expect(stateOf(id).skipped).toEqual([]);
  expect(verifyCase(app.hub.read(id).dir).ok).toBe(true);
});

test("a costly step of the person's plan accepted with no budget does not run", async () => {
  const other = await twin(id);
  expect((await command(other, "start_run")).status).toBe(200);
  await app.hub.idle();
  expect(stateOf(other).run.waiting).toBe("plan");
  const p = await prefillOf(other);
  expect((await command(other, "accept_explorer_plan", { edit: edited(p) })).status).toBe(200);
  await app.hub.idle();
  const plan = stateOf(other).plan.current!;
  const costly = plan.steps.find((s) => !s.free)!;
  expect(stateOf(other).plan.budgets).toEqual({});
  const ran = entries(other).filter((e) => e.type === "query.issued" && e.payload.step === costly.id && e.payload.purpose !== "estimate");
  expect(ran).toEqual([]);
  expect(stateOf(other).skipped).toEqual([]);
  expect(verifyCase(app.hub.read(other).dir).ok).toBe(true);
  expect(errors).toEqual([]);
});

test("the README and the GUI guide describe the explorer at the plan gate: its two buttons, the rules it keeps and what it cannot do", () => {
  const repo = join(import.meta.dir, "..", "..");
  const readme = README_AND_DOCS;
  const guide = readFileSync(join(repo, "docs", "gui-guide.md"), "utf8");
  for (const text of [readme, guide]) for (const w of ["Edit in explorer", "Accept edited plan", "Propose only", "probe child"]) expect({ w, named: text.includes(w) }).toEqual({ w, named: true });
  for (const w of ["/api/cases/:id/explorer/", "separation of duties", "`via`", "pinned"]) expect({ w, named: readme.includes(w) }).toEqual({ w, named: true });
  expect(JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version).toBe("0.41.0");
});
