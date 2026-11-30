// Slice 19's acceptance on the stack: a TINY stack setup, the scripted model, and the person. A triage note of tp-escalate routed to incident-response (seven
// entities) is signed by the person as soc-l2; the hub case it requests exists, is linked on both sides and is not run. The person who signed is refused as
// the one who accepts it (not-requester, in an org that declares seats); a persona of the incident commander's seat accepts (simulated, recorded); the hub
// runs to its plan gate, the person accepts the plan, the scope stage starts six investigations (the cap) and records the seventh as capped, the collect stage
// holds on them until the person has carried each to its end, and the hub publishes an incident assessment signed by the person as ir-lead. The after-action
// it spawns lists three changes, and one request is made for each, to its owner's seat; the owners' personas accept (the person is refused as the requester
// of the one a seat of theirs owns), and each action request runs to its publish gate. Every case verifies, each link line matches, each ledger replays to
// the state it has live, and nothing a truth holds is in any of them. The scripted turns are the test's own, made from the queue's public tasks alone
// (src/synth/seed-script.ts). Every folder is temporary and removed by its exact path; every case is synthetic.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import type { PublicTask } from "pivot/synth/truth";
import { compose } from "../../src/cli/compose";
import { envelopeProblem } from "../../src/core/envelope";
import type { CaseSession } from "../../src/core/session";
import { fold, latestDraft } from "../../src/core/state";
import type { Actor, Entry } from "../../src/core/types";
import { Workbench } from "../../src/core/workbench";
import { loadConfig } from "../../src/modules/config";
import type { Config } from "../../src/modules/config";
import { loadRegistry } from "../../src/modules/registry-record";
import { CaseHub } from "../../src/server/hub";
import { buildSetup, SYNTH_RUN } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";
import { actionRequestTurns, afterActionTurns, incidentTurns, scopeTurns } from "../../src/synth/seed-script";
import type { IncidentEntity, Turn, WantedChange } from "../../src/synth/seed-script";
import { queueTasks } from "../../src/synth/triage";
import { cleanEnv } from "../helpers/clean-env";

const REPO = join(import.meta.dir, "..", "..");
const STACK = { ...TINY_PARAMS, layout: "stack" as const };
const AT = "2026-11-30T09:00:00.000Z";
const SCOPE_QUESTION = (value: string): string => `What did ${value} do in the window, and how does it bear on the incident?`;
const AR_QUESTION = (c: WantedChange): string => `Carry out: ${c.summary} (${c.type}; owner ${c.owner})`;
/** What the after-action lists to change, and the seat kind of each owner: a seat the person does not hold, one she does (and, as the requester, is refused), a third. */
const CHANGES: WantedChange[] = [
  { type: "detection", summary: "Alert on a second privileged sign-in from a new host", owner: "threat-analyst" },
  { type: "telemetry", summary: "Collect the file server's audit log", owner: "security-architect" },
  { type: "playbook", summary: "Write the containment steps for a database host", owner: "soc-analyst" },
];
const PERSONA_OF: Record<string, string> = { "threat-analyst": "persona-cti", "security-architect": "persona-architect", "soc-analyst": "persona-l3" };

let tmp: string;
let built: Built;
let config: Config;
let wb: Workbench;
let composed: ReturnType<typeof compose>;
let hub: CaseHub;
let me: Actor;
let tasks: PublicTask[];
let hosts: string[];
const errors: unknown[] = [];
const ids: { tn: string; hub: string; aa: string; children: string[]; ars: string[] } = { tn: "", hub: "", aa: "", children: [], ars: [] };

type Reply = Turn["reply"];
const content = (x: unknown): Reply => ({ content: JSON.stringify(x) });
const ofType = <T extends Entry["type"]>(s: CaseSession, type: T): Extract<Entry, { type: T }>[] => s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === type);
const caseOf = (id: string): CaseSession => wb.session(id);

/** The triage note's turns (the test's own): the free lookups, and a tp-escalate note routed to the hub that names every host as an entity. */
function triageTurns(task: PublicTask, titles: { ci: string; changes: string }, entities: IncidentEntity[]): Turn[] {
  const entity = task.starting.find((o) => o.type !== "alert")!;
  const when = [task.question];
  const card = `{{card:${titles.ci}: ${entity.value}}}`;
  const narrative = (section: string, text: string) => ({ tool: "propose_narrative", args: { why: `Write the ${section}.`, section, text, cites: [card] } });
  return [
    { actor: "orchestrator", when, reply: content({ goals: [{ title: task.title, question: task.question, want: task.want }], window: { from: task.window.from, to: task.window.to }, limits: { allow_unconfirmed: true, max_weight: null }, notes: "Test run." }) },
    {
      actor: "planner", when,
      reply: content({
        goal: task.title,
        subgoals: [
          { title: titles.ci, question: `What does host_to_ci say of ${entity.value}?`, have: [{ type: entity.type, value: entity.value }], want: "account", route: ["host_to_ci"] },
          { title: titles.changes, question: `What does host_to_changes say of ${entity.value}?`, have: [{ type: entity.type, value: entity.value }], want: "change", route: ["host_to_changes"] },
        ],
      }),
    },
    { actor: "researcher-g1", when, reply: content({ outcome: "answered", found: [], note: "The lookup ran." }) },
    { actor: "researcher-g2", when, reply: content({ outcome: "answered", found: [], note: "The lookup ran." }) },
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See the cards." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          { tool: "propose_assessment", args: { why: "State what the alerts show.", claim: "The alerts on the host read as one intrusion reaching the hosts named.", likelihood: "likely", confidence: "moderate", confidence_basis: "The lookups and the alerts agree.", cites: [card], assumptions: [], reasoning: "The group is read from the lookups the plan ran." } },
          narrative("summary", "The group is escalated."), narrative("gaps_and_limits", "Only the free lookups were run."), narrative("alternatives", "Another reading was weighed."), narrative("assessment", "The note follows the lookups."),
          { tool: "propose_disposition", args: { why: "Escalate the group.", disposition: "tp-escalate", route: "incident-response", entities: entities.map((e) => ({ role: e.role, type: e.type, value: e.value, cites: [card] })) } },
        ],
      },
    },
    { actor: "analyst", when, reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The lookups are complete."], note: "First note." }) },
    { actor: "publisher", when, reply: content({ title: `[synthetic] ${task.title}`, note: "Synthetic run." }) },
  ];
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "handoffs-acceptance-"));
  mkdirSync(join(tmp, "home"));
  built = buildSetup(join(tmp, "setup"), { params: STACK, model: "scripted" }, null);
  config = loadConfig({ path: built.config, env: {}, home: join(tmp, "home") });
  me = { kind: "human", id: config.user };
  // the queue's public tasks, and seven distinct hosts of them: the first is the triage note's own
  tasks = queueTasks(built.dir);
  const hostOf = (t: PublicTask): string => t.starting.find((o) => o.type === "host")!.value;
  hosts = [...new Set(tasks.map(hostOf))].slice(0, 7);
  expect(hosts).toHaveLength(7);
  const task = tasks.find((t) => hostOf(t) === hosts[0])!;
  const registry = loadRegistry([{ path: join(built.dir, "root"), trusted: true, credentials: [] }]);
  const title = (id: string): string | null => registry.pivot(id)?.title ?? null;
  const entities: IncidentEntity[] = hosts.map((value, i) => ({ role: i % 2 === 0 ? "affected" : "actor", type: "host", value }));
  const turns: Turn[] = [
    // the new loops' turns first: their requests hold the triage question too, and each takes its own turns before the triage note's
    ...incidentTurns(task, entities, title),
    ...afterActionTurns(task, CHANGES),
    ...CHANGES.flatMap((c) => actionRequestTurns(AR_QUESTION(c), c, { type: "host", value: hosts[0]! }, task.window)),
    ...hosts.flatMap((h) => scopeTurns(SCOPE_QUESTION(h), { type: "host", value: h }, task.window, title)),
    ...triageTurns(task, { ci: title("host_to_ci")!, changes: title("host_to_changes")! }, entities),
  ];
  writeFileSync(join(built.dir, "root", "scripts", `${SYNTH_RUN}.yaml`), ["kind: script", `id: ${SYNTH_RUN}`, "title: Test-only scripted handoff runs", "context: 65536", "turns:", ...turns.map((x) => `  - ${JSON.stringify(x)}`), ""].join("\n"));
  wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, onError: (e) => void errors.push(e) });
  composed = compose(config, wb);
  hub = new CaseHub(wb, composed.deps, (e) => void errors.push(e));
}, 120_000);
afterAll(async () => {
  await hub?.idle();
  try { composed?.close(); } catch { /* closed */ }
  try { wb?.close(); } catch { /* closed */ }
  rmSync(tmp, { recursive: true, force: true });
});

/** The state every step ends in: nothing skipped, nothing failed. */
const sound = (id: string): void => {
  expect({ id, skipped: caseOf(id).state.skipped }).toEqual({ id, skipped: [] });
  expect(errors).toEqual([]);
};

test("the person signs a tp-escalate triage note; the hub case it requests exists, is linked on both sides, and is not run", async () => {
  const task = tasks.find((t) => t.starting.some((o) => o.type === "host" && o.value === hosts[0]))!;
  const s = wb.createCase({
    title: task.title, asked: task.question, why: "synthetic task", starting: task.starting.map((o) => ({ type: o.type, value: o.value })),
    window: { from: task.window.from, to: task.window.to }, objective: "synth-objective", marking: "TLP:GREEN",
  }, me, { loop: "intake-triage", type: "alert-triage" });
  ids.tn = s.id;
  const engine = hub.engine(ids.tn);
  engine.start(me);
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  engine.acceptPlan({ actor: me, steps: s.state.plan.current!.steps.map((x) => x.id) });
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  expect(latestDraft(s.state)!.product).toMatchObject({ kind: "triage-note", disposition: "tp-escalate", route: "incident-response" });
  engine.approve({ actor: me, unload_after: false });
  await engine.advance();
  expect(s.state.run).toMatchObject({ status: "finished", outcome: "published" });
  await hub.completeHandoffs();
  const made = Object.values(s.state.handoffs!.made);
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ edge: "request", loop: "incident-response", status: "made", to: null });
  ids.hub = made[0]!.receiver!.case;
  const h = caseOf(ids.hub);
  expect(h.state.loop.id).toBe("incident-response");
  expect(h.state.memory.type).toBe("incident");
  expect(h.state.run.status).toBe("none");
  expect(h.state.handoffs!.received).toMatchObject({ edge: "request", requested: true, status: "requested", requested_by: { person: config.user }, rule: { seats: ["incident-commander"], sod: ["not-requester"] } });
  expect(h.entries().some((e) => e.type === "query.issued" || e.type === "run.started")).toBe(false);
  // the cards the note left crossed as notes: no query, no source, a name of the sender
  expect(Object.values(h.state.cards).length).toBeGreaterThan(0);
  expect(Object.values(h.state.cards).every((c) => c.kind === "note" && c.query === null && c.source === null)).toBe(true);
  sound(ids.tn); sound(ids.hub);
});

test("the person who signed the note is refused as the one who accepts it; the incident commander's persona accepts, simulated; the hub runs to its plan gate", async () => {
  await expect(hub.decideHandoff(ids.hub, me, {}, true, AT)).rejects.toThrow(/requester/);
  expect(caseOf(ids.hub).state.run.status).toBe("none");
  expect(caseOf(ids.hub).state.handoffs!.received!.status).toBe("requested");
  await hub.decideHandoff(ids.hub, { kind: "persona", id: "persona-ir", seat: "ir-lead" }, { note: "taken" }, true, AT, config.user);
  await hub.idle();
  const h = caseOf(ids.hub);
  expect(h.state.handoffs!.received).toMatchObject({ status: "accepted", decided: { outcome: "accepted", seat: "ir-lead", simulated: true, played_by: config.user, signer: { persona: "persona-ir" } } });
  expect(h.state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(caseOf(ids.tn).state.handoffs!.made[h.state.handoffs!.received!.id]!.status).toBe("accepted");
  sound(ids.hub);
});

test("the person accepts the plan; scope starts six investigations and records the seventh as capped; collect holds on them", async () => {
  const h = caseOf(ids.hub);
  const engine = hub.engine(ids.hub);
  engine.acceptPlan({ actor: me, steps: h.state.plan.current!.steps.map((x) => x.id) });
  await engine.advance();
  const slots = Object.values(h.state.loop.children).filter((c) => c.slot !== undefined).sort((a, b) => a.slot! - b.slot!);
  expect(slots.map((c) => c.slot)).toEqual([0, 1, 2, 3, 4, 5]);
  ids.children = slots.map((c) => c.child);
  const scope = ofType(h, "stage.finished").find((e) => e.payload.stage === "scope")!;
  expect(JSON.parse(new TextDecoder().decode(h.blobs.get(scope.payload.output!.blob)))).toMatchObject({ edge: "async", offered: 7, started: 6, capped: 1 });
  // each child is the root's investigation, asked about one entity, in product order, up to the cap
  expect(ids.children.map((c) => caseOf(c).state.meta!.asked)).toEqual(hosts.slice(0, 6).map(SCOPE_QUESTION));
  expect(ids.children.every((c) => caseOf(c).state.loop.id === "investigation" && caseOf(c).state.loop.parent!.case === ids.hub)).toBe(true);
  expect(hosts.slice(6).some((v) => ids.children.some((c) => caseOf(c).state.meta!.asked.includes(v)))).toBe(false);
  // the hub holds: it is waiting on the first child, which has not finished
  expect(h.state.run).toMatchObject({ status: "paused", current: "collect", pause_reason: `waiting on child ${ids.children[0]}: it waits for a person at its plan gate` });
  expect(caseOf(ids.children[0]!).state.run).toMatchObject({ status: "waiting", waiting: "plan" });
  expect(ofType(h, "subloop.finished")).toHaveLength(0);
  sound(ids.hub);
});

test("the person carries each investigation to its end; collect finishes them in slot order, and the hub publishes an incident assessment signed as ir-lead", async () => {
  const parent = hub.engine(ids.hub);
  for (const id of ids.children) {
    const c = caseOf(id);
    const engine = hub.engine(id);
    engine.acceptPlan({ actor: me, steps: c.state.plan.current!.steps.map((x) => x.id) });
    await engine.advance();
    expect(c.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
    await parent.childSettled(id);
    engine.approve({ actor: me, unload_after: false });
    await engine.advance();
    await parent.childSettled(id);
    expect({ id, run: c.state.run.status, outcome: c.state.run.outcome }).toEqual({ id, run: "finished", outcome: "published" });
    sound(id);
  }
  const h = caseOf(ids.hub);
  const engine = parent;
  expect({ status: h.state.run.status, waiting: h.state.run.waiting, why: h.state.run.pause_reason }).toEqual({ status: "waiting", waiting: "publish", why: null });
  expect(ofType(h, "subloop.finished").map((e) => e.payload.slot)).toEqual([0, 1, 2, 3, 4, 5]);
  const draft = latestDraft(h.state)!;
  expect(envelopeProblem(draft.product)).toBeNull();
  expect(draft.product.entities!.map((e) => e.value)).toEqual(hosts);
  engine.approve({ actor: me, unload_after: false });
  await engine.advance();
  expect(h.state.run).toMatchObject({ status: "finished", outcome: "published" });
  expect(ofType(h, "gate.signed").map((e) => [e.payload.gate, e.payload.seat, e.payload.simulated ?? false])).toEqual([["publish", "ir-lead", false]]);
  sound(ids.hub);
});

test("the signed assessment spawns the after-action to its publish gate; the person signs it, and one request is made for each change, to its owner's seat", async () => {
  await hub.completeHandoffs();
  const h = caseOf(ids.hub);
  const spawned = Object.values(h.state.handoffs!.made);
  expect(spawned).toHaveLength(1);
  expect(spawned[0]).toMatchObject({ edge: "spawn", loop: "after-action", status: "made" });
  ids.aa = spawned[0]!.receiver!.case;
  const aa = caseOf(ids.aa);
  expect(aa.state.memory.type).toBe("after-action");
  expect(aa.state.handoffs!.received).toMatchObject({ edge: "spawn", requested: false, status: "received" });
  expect(aa.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
  expect(Object.values(aa.state.cards).length).toBeGreaterThan(0);
  const draft = latestDraft(aa.state)!;
  expect(draft.product).toMatchObject({ kind: "after-action", variant: "incident" });
  expect(envelopeProblem(draft.product)).toBeNull();
  const engine = hub.engine(ids.aa);
  engine.approve({ actor: me, unload_after: false });
  await engine.advance();
  expect(aa.state.run).toMatchObject({ status: "finished", outcome: "published" });
  await hub.completeHandoffs();
  const made = Object.values(aa.state.handoffs!.made).sort((a, b) => a.slot - b.slot);
  expect(made.map((m) => [m.edge, m.loop, m.slot, m.status, m.rule!.seats[0]])).toEqual(CHANGES.map((c, i) => ["request", "action-request", i, "made", c.owner]));
  expect(aa.state.handoffs!.capped).toEqual([]);
  ids.ars = made.map((m) => m.receiver!.case);
  for (const [i, id] of ids.ars.entries()) {
    const ar = caseOf(id);
    expect(ar.state.memory.type).toBe("action-request");
    expect(ar.state.meta!.asked).toBe(AR_QUESTION(CHANGES[i]!));
    expect(ar.state.run.status).toBe("none");
    expect(ar.state.handoffs!.received).toMatchObject({ requested: true, status: "requested", rule: { seats: [CHANGES[i]!.owner], sod: ["not-requester"] } });
  }
  sound(ids.aa);
});

test("each owner's seat accepts its request (the person is refused as the requester of the one she holds), and each action request runs to its publish gate", async () => {
  for (const [i, id] of ids.ars.entries()) {
    const change = CHANGES[i]!;
    if (change.owner === "soc-analyst") {
      // the person holds soc-l2, a seat that acts as soc-analyst, and signed the after-action: she is refused
      await expect(hub.decideHandoff(id, me, {}, true, AT)).rejects.toThrow(/requester/);
      expect(caseOf(id).state.run.status).toBe("none");
    }
    const persona = PERSONA_OF[change.owner]!;
    const seat = (Bun.YAML.parse(readFileSync(join(built.dir, "root", "orgs", "acme.yaml"), "utf8")) as { personas: { id: string; seat: string }[] }).personas.find((p) => p.id === persona)!.seat;
    await hub.decideHandoff(id, { kind: "persona", id: persona, seat }, { note: "ours" }, true, AT, config.user);
    await hub.idle();
    const ar = caseOf(id);
    expect(ar.state.handoffs!.received).toMatchObject({ status: "accepted", decided: { outcome: "accepted", simulated: true, signer: { persona } } });
    expect(ar.state.run).toMatchObject({ status: "waiting", waiting: "publish" });
    const product = latestDraft(ar.state)!.product;
    expect(product).toMatchObject({ kind: "action-request", variant: "config" });
    expect(product.changes).toHaveLength(1);
    expect(envelopeProblem(product)).toBeNull();
    sound(id);
  }
  // each accepted request is settled in the after-action's ledger
  await hub.completeHandoffs();
  expect(Object.values(caseOf(ids.aa).state.handoffs!.made).map((m) => m.status)).toEqual(["accepted", "accepted", "accepted"]);
});

test("every case verifies, each link line says it matches, each ledger replays to the state it has live, and no truth is in any of them", () => {
  const all = [ids.tn, ids.hub, ...ids.children, ids.aa, ...ids.ars];
  expect(all).toHaveLength(1 + 1 + 6 + 1 + 3);
  const edges = new Set<string>();
  for (const id of all) {
    const s = caseOf(id);
    const run = Bun.spawnSync([process.execPath, "run", "src/cli/verify.ts", s.dir], { cwd: REPO, env: cleanEnv(join(tmp, "home")), stdout: "pipe", stderr: "pipe", timeout: 120_000 });
    const out = run.stdout.toString();
    expect({ id, code: run.exitCode, out: out.split("\n").filter((l) => /BROKEN|UNREADABLE/.test(l)) }).toEqual({ id, code: 0, out: [] });
    const lines = out.split("\n").filter((l) => l.startsWith("link ") || l.startsWith("handoff "));
    for (const l of lines) edges.add(`${id}: ${l}`);
    for (const l of lines) expect({ id, l, matches: l.endsWith("matches") }).toEqual({ id, l, matches: true });
    // replay == live
    const again = fold(s.entries());
    expect({ id, skipped: again.skipped }).toEqual({ id, skipped: [] });
    expect(again).toEqual(s.state);
  }
  // the six scopes (each read in the hub), and the request to the hub, the spawn of the after-action and the three requests, each read at both its ends
  expect(edges.size).toBe(6 + 2 * (1 + 1 + 3));
  // nothing of a truth is in what a case recorded: its path, its words, its answer
  const secrets = tasks.flatMap((t) => {
    const truth = readGroundTruth(readFileSync(join(built.dir, "truth", "triage", `${t.storyline}.json`)));
    return truth === null ? [] : [truth.summary, ...truth.findings.map((f) => f.claim)];
  }).filter((x) => x.length > 12);
  for (const id of all) {
    const text = JSON.stringify(caseOf(id).entries());
    expect({ id, path: text.includes("/truth/") || text.includes("synth-truth") }).toEqual({ id, path: false });
    for (const secret of secrets) expect({ id, leaked: text.includes(secret) }).toEqual({ id, leaked: false });
  }
  expect(existsSync(join(built.dir, "truth"))).toBe(true);
  for (const id of all) sound(id);
});
