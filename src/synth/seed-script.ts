// The scripted model's script for the seed loop synth-seed: for each storyline's public task, one goal, one free lookup on the task's
// seed route, and a product of one finding that says the lookup ran and judges nothing. It is made from the public tasks alone, never a
// ground truth, so nothing a seeded case publishes holds an answer (slice 14's Select copies a task's product into what Propose is told).
// A source-health task (slice 16) is seeded on the loop source-health, its agent stages set to this script: its researchers report what the
// accepted profile steps returned, and its analyst states no item and one finding that says the profile ran and judges nothing, citing the
// compare card.
import { COMPUTE_CARD_TITLE } from "../pipeline/stages/compute";
import { MATCH_CARD_TITLE } from "../pipeline/stages/match";
import type { PublicTask } from "pivot/synth/truth";
import { SECTIONS } from "../core/types";
import { COMPARE_CARD_TITLE } from "../pipeline/stages/compare";
import { expandTurns } from "../agents/providers/script-expand";
import { SCRIPT_PARTS_MAX } from "../agents/providers";
import { SynthRefused } from "./setup";

export const SEED_SCRIPT = "synth-seed";
export const SEED_FINDING = "The lookup the seeded plan named was run for the starting value; this product records what it returned and makes no judgment about it.";
export const SEED_NOTE = "Seeded synthetic task; the product judges nothing.";
export const HEALTH_FINDING = "The sources were profiled over the window and compared in code; this report records the items code made and makes no judgment about them.";
const HEALTH_SEEDED = "This is a seeded synthetic task: the free profile steps were run, code compared them and the declared notes, and no judgment was made";

/**
 * The context the script reports when it seeds a source-health task: a conformance report of up to 64 items does not fit the default a model
 * that reports none is given, so the publisher could not read it. A script with no source-health task reports none, as before.
 */
export const HEALTH_CONTEXT = 65536;

/**
 * What a source-health task's turns need of the setup's root, read from its registry when the script is written: how many sources the
 * profile stage profiles (one researcher sub-goal each, g1 to gN). The compare card is named by its title, which is the same in every case,
 * so the card is the case's own whatever its id (a root that gains a profile pivot after the build moves it).
 */
export interface HealthSeed { tasks: PublicTask[]; subgoals: number }
const SEEDED = "This is a seeded synthetic task: the lookup the plan named was run and no judgment was made";

export interface Turn { actor: string; when: string[]; reply: { content: string } | { tool_calls: { tool: string; args: Record<string, unknown> }[] } }

/** The turns of one task, each one of its actor's turns only for a request that holds the task's question. */
function taskTurns(t: PublicTask, pivotTitle: (id: string) => string | null, pivotTo: (id: string) => string | null): Turn[] {
  const start = t.starting[0];
  if (start === undefined) throw new Error(`the task of storyline ${t.storyline} has no starting value`);
  const route = t.seed_route;
  const first = route[0], last = route.at(-1);
  if (first === undefined || last === undefined) throw new Error(`the task of storyline ${t.storyline} has no seed route`);
  const title = pivotTitle(first);
  if (title === null) throw new Error(`the seed route of storyline ${t.storyline} names pivot ${first}, which is not loaded`);
  const to = pivotTo(last);
  if (to === null) throw new Error(`the seed route of storyline ${t.storyline} names pivot ${last}, which is not loaded`);
  const card = `{{card:${title}: ${start.value}}}`;
  const when = [t.question];
  const content = (x: unknown): Turn["reply"] => ({ content: JSON.stringify(x) });
  const narrative = (section: string, why: string, text: string) => ({ tool: "propose_narrative", args: { why, section, text, cites: [card] } });
  return [
    {
      actor: "orchestrator", when,
      reply: content({
        goals: [{ title: t.title, question: t.question, want: t.want }],
        window: { from: t.window.from, to: t.window.to },
        limits: { allow_unconfirmed: true, max_weight: null },
        notes: "A seeded synthetic task: one free lookup on the seed route, and no judgment.",
      }),
    },
    {
      actor: "planner", when,
      reply: content({
        goal: t.title,
        subgoals: [{ title: "The seeded lookup", question: `What does the seeded lookup return for ${start.value}?`, have: [{ type: start.type, value: start.value }], want: to, route: [...route] }],
      }),
    },
    { actor: "researcher-g1", when, reply: content({ outcome: "answered", found: [], note: "The seeded lookup ran; its card holds what it returned." }) },
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See what the seeded lookup collected." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          {
            tool: "propose_assessment",
            args: {
              why: "Record that the seeded lookup ran.",
              claim: SEED_FINDING,
              likelihood: "roughly even chance",
              confidence: "low",
              confidence_basis: `${SEEDED}.`,
              cites: [card],
              assumptions: [],
              reasoning: `${SEEDED}; the card holds what the lookup returned.`,
            },
          },
          narrative("summary", "Summarise the product.", `${SEEDED}.`),
          narrative("gaps_and_limits", "Say what the product does not show.", `${SEEDED}, so the product shows only what one lookup returned.`),
          narrative("alternatives", "Say what else could explain it.", `${SEEDED}, so no explanation was weighed.`),
          narrative("assessment", "Set out the reasoning.", `${SEEDED}; nothing was assessed.`),
        ],
      },
    },
    {
      actor: "analyst", when,
      reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The seeded task asks only that the lookup be run."], note: "A seeded synthetic task; no judgment was made." }),
    },
    { actor: "publisher", when, reply: content({ title: `[synthetic] ${t.title}`, note: SEED_NOTE }) },
  ];
}

/** The turns of one source-health task, each one of its actor's turns only for a request that holds the task's question. */
function healthTurns(t: PublicTask, h: HealthSeed): Turn[] {
  if (t.starting.length > 0 || t.seed_route.length > 0) throw new Error(`the task of ${t.storyline} is no source-health task: it has a starting value or a seed route`);
  const when = [t.question];
  const content = (x: unknown): Turn["reply"] => ({ content: JSON.stringify(x) });
  const cites = [`{{card:${COMPARE_CARD_TITLE}}}`];
  const narrative = (section: string, why: string, text: string) => ({ tool: "propose_narrative", args: { why, section, text, cites } });
  const researchers: Turn[] = Array.from({ length: h.subgoals }, (_, i) => ({
    actor: `researcher-g${i + 1}`, when, reply: content({ outcome: "answered", found: [], note: "The accepted profile steps ran; their cards hold what each returned." }),
  }));
  return [
    ...researchers,
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See what the profile steps and compare made." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          {
            tool: "propose_assessment",
            args: {
              why: "Record that the profile ran.",
              claim: HEALTH_FINDING,
              likelihood: "roughly even chance",
              confidence: "low",
              confidence_basis: `${HEALTH_SEEDED}.`,
              cites,
              assumptions: [],
              reasoning: `${HEALTH_SEEDED}; the compare card holds the items.`,
            },
          },
          narrative("summary", "Summarise the report.", `${HEALTH_SEEDED}.`),
          narrative("gaps_and_limits", "Say what the report does not show.", `${HEALTH_SEEDED}, so a costly source was not measured and its items are unknown.`),
          narrative("alternatives", "Say what else could explain it.", `${HEALTH_SEEDED}, so no explanation was weighed.`),
          narrative("assessment", "Set out the reasoning.", `${HEALTH_SEEDED}; nothing was assessed.`),
        ],
      },
    },
    {
      actor: "analyst", when,
      reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The seeded task asks only that the free profile steps be run."], note: "A seeded synthetic task; no judgment was made." }),
    },
    { actor: "publisher", when, reply: content({ title: `[synthetic] ${t.title}`, note: SEED_NOTE }) },
  ];
}

/** The pivots a triage task's free steps run: the host's CMDB entry and its changes; for an address, the agent list (its one free lookup). */
const HOST_ROUTES = [{ pivot: "host_to_ci", want: "account", ask: "How critical is the host, who owns it and what does it hold?" }, { pivot: "host_to_changes", want: "change", ask: "Which changes had planned work on the host in the window?" }];
const ADDRESS_ROUTES = [{ pivot: "address_to_agent", want: "agent", ask: "Does a company agent hold this address?" }];
const TRIAGE_FINDING = "The free lookups the plan named were run for the alert group's entity; this note records what they returned and states no view of what the alerts mean.";
const TRIAGE_SEEDED = "This is a seeded synthetic task: the free lookups the plan named were run and no judgment was made; the group is held for more information";

/**
 * The turns of one queue item, made from its public task alone (its question, its starting alerts and its entity): frame, a plan of the free
 * lookups on the entity, the researchers' notes, a finding that judges nothing, and a needs-info disposition held for more information. Nothing of
 * a truth enters: the same turns are made for every item, so the script says nothing of which is which.
 */
function triageTurns(t: PublicTask, pivotTitle: (id: string) => string | null): Turn[] {
  const entity = t.starting.find((o) => o.type !== "alert");
  if (entity === undefined) throw new Error(`the triage task ${t.storyline} has no entity among its starting values`);
  const routes = entity.type === "host" ? HOST_ROUTES : ADDRESS_ROUTES;
  const titles = routes.map((r) => pivotTitle(r.pivot));
  if (titles.some((x) => x === null)) throw new Error(`the triage task ${t.storyline} reads a pivot that is not loaded`);
  const when = [t.question];
  const content = (x: unknown): Turn["reply"] => ({ content: JSON.stringify(x) });
  const cards = routes.map((r, i) => `{{card:${titles[i]}: ${entity.value}}}`);
  const narrative = (section: string, why: string, text: string) => ({ tool: "propose_narrative", args: { why, section, text, cites: [cards[0]!] } });
  return [
    {
      actor: "orchestrator", when,
      reply: content({
        goals: [{ title: t.title, question: t.question, want: t.want }],
        window: { from: t.window.from, to: t.window.to },
        limits: { allow_unconfirmed: true, max_weight: null },
        notes: "A seeded synthetic task: the free lookups on the entity, and no judgment.",
      }),
    },
    {
      actor: "planner", when,
      reply: content({
        goal: t.title,
        subgoals: routes.map((r) => ({ title: titles[routes.indexOf(r)]!, question: `${r.ask} (${entity.value})`, have: [{ type: entity.type, value: entity.value }], want: r.want, route: [r.pivot] })),
      }),
    },
    ...routes.map((_, i): Turn => ({ actor: `researcher-g${i + 1}`, when, reply: content({ outcome: "answered", found: [], note: "The seeded lookup ran; its card holds what it returned." }) })),
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See what the free lookups collected." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          {
            tool: "propose_assessment",
            args: { why: "Record that the lookups ran.", claim: TRIAGE_FINDING, likelihood: "roughly even chance", confidence: "low", confidence_basis: `${TRIAGE_SEEDED}.`, cites: [cards[0]!], assumptions: [], reasoning: `${TRIAGE_SEEDED}; the card holds what the lookup returned.` },
          },
          narrative("summary", "Summarise the note.", `${TRIAGE_SEEDED}.`),
          narrative("gaps_and_limits", "Say what the note does not show.", `${TRIAGE_SEEDED}, so the note shows only what the lookups returned.`),
          narrative("alternatives", "Say what else could explain it.", `${TRIAGE_SEEDED}, so no explanation was weighed.`),
          narrative("assessment", "Set out the reasoning.", `${TRIAGE_SEEDED}; nothing was assessed.`),
          { tool: "propose_disposition", args: { why: "Nothing was judged, so more information is needed.", disposition: "needs-info", route: "hold" } },
        ],
      },
    },
    {
      actor: "analyst", when,
      reply: content({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The seeded task asks only that the free lookups be run."], note: "A seeded synthetic task; no judgment was made." }),
    },
    { actor: "publisher", when, reply: content({ title: `[synthetic] ${t.title}`, note: SEED_NOTE }) },
  ];
}

/**
 * The scripted model's script for the seed loop: for each task, the turns of its five agents, each a turn only for a request that holds the
 * task's question. Reads nothing but the tasks and the registry's pivots (a pivot's title names the card a finding cites; the route's last
 * pivot's type is what the sub-goal wants). Every turn is written as JSON, which YAML reads as it is, so any text parses back to itself.
 */
export function seedScript(tasks: PublicTask[], pivotTitle: (id: string) => string | null, pivotTo: (id: string) => string | null, health: HealthSeed | null = null, triage: PublicTask[] = []): string {
  const byStoryline = (a: PublicTask, b: PublicTask): number => (a.storyline < b.storyline ? -1 : a.storyline > b.storyline ? 1 : 0);
  const sorted = [...tasks].sort(byStoryline);
  const healthy = health === null ? [] : [...health.tasks].sort(byStoryline);
  const lines = [
    "kind: script",
    `id: ${SEED_SCRIPT}`,
    "title: Scripted seed runs of a synthetic setup's tasks",
    ...(healthy.length === 0 ? [] : [`context: ${HEALTH_CONTEXT}`]),
    "# Synthetic. Written by `bun run synth build` from each storyline's public task alone: one goal, one free lookup on the task's seed",
    "# route, and a product of one finding that says the lookup ran and judges nothing. A source-health task's turns report the free profile",
    "# steps and state one finding that judges nothing. Each turn carries its task's question in `when`.",
    ...(triage.length === 0 ? [] : ["# A queue item's turns (slice 18) run the free lookups on its entity and dispose of it as needs-info, held."]),
    "turns:",
    ...[...sorted.flatMap((t) => taskTurns(t, pivotTitle, pivotTo)), ...healthy.flatMap((t) => healthTurns(t, health!)), ...triage.flatMap((t) => triageTurns(t, pivotTitle))].map((turn) => `  - ${JSON.stringify(turn)}`),
    "",
  ];
  return lines.join("\n");
}

/**
 * The registry reads a manifest file of at most 1 MiB. A script's files are held to this, with margin: a script whose plain text is over it is written
 * compact (a queue item's turns from a shared template, only its values written), and when even that is over it, split into part files read together.
 */
export const SEED_FILE_MAX = 900_000;
/** The registry's own limit: a plain script up to it loads, and is written as it always was (so a setup that fitted before is byte-identical). */
const REGISTRY_FILE_MAX = 1_048_576;
/** The most bytes the files of the seed script may hold together; beyond it the build is refused. */
export const SEED_TOTAL_MAX = SCRIPT_PARTS_MAX;

const VALUE = (name: string): string => `\u27e6${name}\u27e7`;

/** The turns of a queue item whose entity is of `type`, written once with the values an item gives left as `\u27e6name\u27e7`; the reply contents' JSON is written as JSON. */
function triageTemplate(type: string, pivotTitle: (id: string) => string | null): unknown[] {
  const sentinel: PublicTask = {
    storyline: "item", case_type: "alert-triage", title: VALUE("title"), question: VALUE("question"), want: VALUE("want"), seed_route: [],
    starting: [{ type, value: VALUE("value") }], window: { from: VALUE("from") as never, to: VALUE("to") as never },
  };
  return triageTurns(sentinel, pivotTitle).map((t) => ("content" in t.reply && typeof t.reply.content === "string" ? { ...t, reply: { content: { $json: JSON.parse(t.reply.content) } } } : t));
}

/**
 * The seed script as the files to write, each `{ name, text }` in the root's scripts folder. The plain script (seedScript) when it fits SEED_FILE_MAX, which
 * every setup of the sizes made before is; else the same turns compact; else that split over part files `synth-seed-2.yaml`, ... (`part_of: synth-seed`). The
 * compact turns are checked to expand to the plain ones. Refused (SynthRefused) beyond `total_max` bytes in all.
 */
export function seedScriptFiles(tasks: PublicTask[], pivotTitle: (id: string) => string | null, pivotTo: (id: string) => string | null, health: HealthSeed | null = null, triage: PublicTask[] = [], opts: { total_max?: number } = {}): { name: string; text: string }[] {
  const total = opts.total_max ?? SEED_TOTAL_MAX;
  const plain = seedScript(tasks, pivotTitle, pivotTo, health, triage);
  const refuse = (bytes: number): never => { throw new SynthRefused(`the seed script is ${bytes} bytes, over the total of ${total}; take fewer days, hosts, users or less volume`); };
  if (Buffer.byteLength(plain) <= REGISTRY_FILE_MAX) return [{ name: `${SEED_SCRIPT}.yaml`, text: plain }];
  // compact: the queue items' turns from templates, one per entity type
  const byStoryline = (a: PublicTask, b: PublicTask): number => (a.storyline < b.storyline ? -1 : a.storyline > b.storyline ? 1 : 0);
  const healthy = health === null ? [] : [...health.tasks].sort(byStoryline);
  const own = [...[...tasks].sort(byStoryline).flatMap((t) => taskTurns(t, pivotTitle, pivotTo)), ...healthy.flatMap((t) => healthTurns(t, health!))];
  const types = [...new Set(triage.map((t) => t.starting.find((o) => o.type !== "alert")?.type ?? ""))].sort();
  const templates = Object.fromEntries(types.map((ty) => [`triage-${ty}`, triageTemplate(ty, pivotTitle)]));
  const entries: unknown[] = [...own, ...triage.map((t) => {
    const e = t.starting.find((o) => o.type !== "alert")!;
    return { use: `triage-${e.type}`, with: { title: t.title, question: t.question, want: t.want, from: t.window.from, to: t.window.to, value: e.value } };
  })];
  const expected = [...own, ...[...triage].flatMap((t) => triageTurns(t, pivotTitle))];
  if (JSON.stringify(expandTurns(entries, templates)) !== JSON.stringify(expected)) throw new Error("the compact seed script does not expand to the plain one");
  const lines = (id: string, part: boolean): string[] => [
    "kind: script", `id: ${id}`, "title: Scripted seed runs of a synthetic setup's tasks",
    ...(part ? [`part_of: ${SEED_SCRIPT}`] : healthy.length === 0 ? [] : [`context: ${HEALTH_CONTEXT}`]),
    "# Synthetic. Written by `bun run synth build`, compact: a queue item's turns are a shared template (`templates`) and the values of the item (`use`, `with`).",
    `templates: ${JSON.stringify(templates)}`, "turns:",
  ];
  const files: string[][] = [];
  let size = Infinity;
  for (const e of entries) {
    const line = `  - ${JSON.stringify(e)}`;
    const add = Buffer.byteLength(line) + 1;
    if (size + add > SEED_FILE_MAX) {
      const head = lines(files.length === 0 ? SEED_SCRIPT : `${SEED_SCRIPT}-${files.length + 1}`, files.length > 0);
      files.push(head);
      size = Buffer.byteLength(head.join("\n")) + 1;
      if (size + add > SEED_FILE_MAX) throw new SynthRefused("one turn of the seed script does not fit in a file");
    }
    files.at(-1)!.push(line);
    size += add;
  }
  const out = files.map((f, i) => ({ name: i === 0 ? `${SEED_SCRIPT}.yaml` : `${SEED_SCRIPT}-${i + 1}.yaml`, text: [...f, ""].join("\n") }));
  const bytes = out.reduce((n, f) => n + Buffer.byteLength(f.text), 0);
  if (bytes > total) refuse(bytes);
  return out;
}

// ---------- slice 19: the turns of the incident hub, its scoped investigations, the after-action and the action requests ----------

/**
 * The words each new loop's profile puts at the start of its stage goals, which the model is sent: the turns of a loop's agents hold its mark in `when`, so
 * the hub's, the after-action's and an action request's turns are never taken for a triage note's, which carries the same question.
 */
export const INCIDENT_MARK = "(incident response)";
export const AFTER_ACTION_MARK = "(after-action)";
export const ACTION_REQUEST_MARK = "(action request)";
/** The card every handed-off case holds first: the first card of the case that was handed to it, kept under its own id. */
const FIRST_CARD = "c1";
const HANDOFF_SEEDED = "This is a synthetic run: what was handed over was read and no judgment was made beyond what the lookups show";

/** An entity a hub names: the role it has in the incident, and the host or address. */
export interface IncidentEntity { role: "affected" | "actor"; type: string; value: string }
/** One thing an after-action says to change, and the seat kind that owns it. */
export interface WantedChange { type: "lesson" | "detection" | "telemetry" | "playbook" | "process"; summary: string; owner: string }

const asContent = (x: unknown): Turn["reply"] => ({ content: JSON.stringify(x) });
const sectionCalls = (cites: string[], text: string): { tool: string; args: Record<string, unknown> }[] =>
  SECTIONS.filter((x) => x !== "key_findings").map((section) => ({ tool: "propose_narrative", args: { why: `Write the ${section}.`, section, text: `${text}.`, cites } }));
const findingCall = (claim: string, cites: string[]): { tool: string; args: Record<string, unknown> } => ({
  tool: "propose_assessment",
  args: { why: "Record what was read.", claim, likelihood: "roughly even chance", confidence: "low", confidence_basis: `${HANDOFF_SEEDED}.`, cites, assumptions: [], reasoning: `${HANDOFF_SEEDED}; the card holds what the lookup returned.` },
});
const doneTurn = (when: string[], note: string): Turn => ({ actor: "analyst", when, reply: asContent({ done: true, change_kind: "first judgment", change_detail: "on this question", assumptions: ["The handed-over cards are complete."], note }) });
const publisherTurn = (when: string[], title: string): Turn => ({ actor: "publisher", when, reply: asContent({ title: `[synthetic] ${title}`, note: "Synthetic run." }) });
const frameTurn = (when: string[], title: string, question: string, want: string, window: { from: string | null; to: string | null }): Turn => ({
  actor: "orchestrator", when,
  reply: asContent({ goals: [{ title, question, want }], window: { from: window.from, to: window.to }, limits: { allow_unconfirmed: true, max_weight: null }, notes: "A synthetic run: read what was handed over, and judge nothing." }),
});

/**
 * The turns of one investigation the hub scoped, for the entity it was asked about: its question is the hub's template filled with the entity, which is what
 * the turns hold in `when`. One free lookup (the host's CMDB entry), a finding that says it ran, the two reviewers' passes and a title. A host only; the
 * turns are made from the question and the entity, both public.
 */
export function scopeTurns(question: string, entity: { type: string; value: string }, window: { from: string | null; to: string | null }, pivotTitle: (id: string) => string | null): Turn[] {
  const when = [question];
  const title = pivotTitle("host_to_ci");
  if (entity.type !== "host" || title === null) throw new Error(`the scoped investigation of ${entity.type}:${entity.value} reads a pivot that is not loaded, or is no host`);
  const card = `{{card:${title}: ${entity.value}}}`;
  return [
    frameTurn(when, `Scope ${entity.value}`, question, "account", window),
    { actor: "planner", when, reply: asContent({ goal: `Scope ${entity.value}`, subgoals: [{ title, question: `How critical is ${entity.value} and who owns it?`, have: [{ type: entity.type, value: entity.value }], want: "account", route: ["host_to_ci"] }] }) },
    { actor: "researcher-g1", when, reply: asContent({ outcome: "answered", found: [], note: "The seeded lookup ran; its card holds what it returned." }) },
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See what the lookup collected." } }] } },
    { actor: "analyst", when, reply: { tool_calls: [findingCall(`The host's CMDB entry was read for ${entity.value}; this note records what it returned and states no view of what it means.`, [card]), ...sectionCalls([card], `${HANDOFF_SEEDED}, so the note shows only the entry`)] } },
    doneTurn(when, "A synthetic scope."),
    { actor: "evaluator", when, reply: asContent({ pass: true, findings: [] }) },
    { actor: "adversary", when, reply: asContent({ done: true, summary: "Nothing to challenge: the finding says only that the lookup ran." }) },
    publisherTurn(when, `Scope ${entity.value}`),
  ];
}

/**
 * The turns of the incident hub for one escalated queue item: frame, a plan of one free lookup (the plan only says what the scope is; the hub runs none), and
 * an assessment of the incident that names the entities it was handed, citing the first card the triage note left. Made from the item's public task and the
 * entities the triage note named; no truth.
 */
export function incidentTurns(t: PublicTask, entities: IncidentEntity[], pivotTitle: (id: string) => string | null): Turn[] {
  const when = [t.question, INCIDENT_MARK];
  const first = entities[0];
  const title = pivotTitle("host_to_ci");
  if (first === undefined || title === null) throw new Error(`the incident of ${t.storyline} has no entity, or reads a pivot that is not loaded`);
  const cites = [FIRST_CARD];
  return [
    frameTurn(when, t.title, t.question, t.want, t.window),
    { actor: "planner", when, reply: asContent({ goal: t.title, subgoals: [{ title, question: `Which entities does the incident reach, starting from ${first.value}?`, have: [{ type: first.type, value: first.value }], want: "account", route: ["host_to_ci"] }] }) },
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See what the triage note and the scoped investigations left." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          findingCall("The escalated alert group was scoped by one investigation for each entity the triage note named; this assessment records that and states no view of how far it reaches.", cites),
          ...sectionCalls(cites, `${HANDOFF_SEEDED}; the entities are those the triage note named`),
          { tool: "propose_facts", args: { why: "State the entities the incident was scoped over.", verdict: "undetermined", entities: entities.map((e) => ({ role: e.role, type: e.type, value: e.value, cites })), window: { from: t.window.from, to: t.window.to, cites }, cites } },
        ],
      },
    },
    doneTurn(when, "A synthetic incident assessment."),
    publisherTurn(when, `Incident: ${t.title}`),
  ];
}

/** The turns of the after-action the hub spawned: frame, and an after-action that lists each wanted change, owned by a seat kind and citing the first card. */
export function afterActionTurns(t: PublicTask, changes: WantedChange[]): Turn[] {
  const when = [t.question, AFTER_ACTION_MARK];
  const cites = [FIRST_CARD];
  return [
    frameTurn(when, t.title, t.question, t.want, t.window),
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See what the incident left." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          findingCall("The incident was assessed and scoped; this after-action lists what is to change and who owns each change, and judges nothing of how it went.", cites),
          ...sectionCalls(cites, `${HANDOFF_SEEDED}; the changes are those a synthetic run lists`),
          { tool: "propose_after_action", args: { why: "List what is to change, and who owns it.", variant: "incident", objectives: ["Find the incident sooner and scope it with fewer steps."], went_well: ["The alert group was escalated and scoped."], to_change: changes.map((c) => ({ ...c, cites })) } },
        ],
      },
    },
    doneTurn(when, "A synthetic after-action."),
    publisherTurn(when, `After-action: ${t.title}`),
  ];
}

/** The turns of one action request: its question is the after-action's template filled with the change, which is what the turns hold in `when`. */
export function actionRequestTurns(question: string, change: WantedChange, entity: { type: string; value: string }, window: { from: string | null; to: string | null }): Turn[] {
  const when = [question, ACTION_REQUEST_MARK];
  const cites = [FIRST_CARD];
  return [
    frameTurn(when, change.summary, question, "account", window),
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See what the after-action left." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          findingCall(`The change to make is the one the after-action lists: ${change.summary}.`, cites),
          ...sectionCalls(cites, `${HANDOFF_SEEDED}; the request is prose a person carries out`),
          {
            tool: "propose_action",
            args: {
              why: "Say exactly what is to be changed and how it is checked.", variant: "config",
              changes: [{ target: entity.value, action: change.summary, reason: "The after-action lists it as a change to make." }], fix_by: "2026-12-31",
              rollback: "Put back the setting that was there; the change is recorded beside the request.", verify_plan: "A person looks at the setting on the host and compares it with the request.",
              affected: [{ role: "affected", type: entity.type, value: entity.value, cites }],
            },
          },
        ],
      },
    },
    doneTurn(when, "A synthetic action request."),
    publisherTurn(when, `Action request: ${change.summary}`),
  ];
}

/** The mark every turn of an insider inquiry holds in `when`: the question the test asks begins with it. */
export const INSIDER_MARK = "(insider inquiry)";
/**
 * The turns of one insider inquiry (slice 23), for an account and a window: frame, a plan of two aggregate lookups (the account's file actions in numbers and its badge days), two researchers,
 * a finding and an assessment that states an inquiry label, the reviewers' passes and a title. Made from the question, the account and the pivots' titles, all public; no truth. The label is the
 * test's own choice: the turns state what the inquiry was told to say, never what the lake holds.
 */
export function insiderInquiryTurns(question: string, account: string, window: { from: string | null; to: string | null }, inquiry: "violation" | "authorised" | "compromised", pivotTitle: (id: string) => string | null): Turn[] {
  const when = [question];
  const summary = pivotTitle("account_file_summary"), badge = pivotTitle("account_to_badge_days");
  if (summary === null || badge === null) throw new Error("the insider inquiry reads pivots that are not loaded");
  const cites = [`{{card:${summary}: ${account}}}`];
  return [
    frameTurn(when, `Inquiry ${account}`, question, "account", window),
    {
      actor: "planner", when,
      reply: asContent({
        goal: `Inquiry ${account}`,
        subgoals: [
          { title: summary, question: `What did ${account} do with files in the window, in numbers?`, have: [{ type: "account", value: account }], want: "account", route: ["account_file_summary"] },
          { title: badge, question: `Was ${account} on site on the days it acted?`, have: [{ type: "account", value: account }], want: "account", route: ["account_to_badge_days"] },
        ],
      }),
    },
    { actor: "researcher-g1", when, reply: asContent({ outcome: "answered", found: [], note: "The accepted lookup ran; its card holds what it returned." }) },
    { actor: "researcher-g2", when, reply: asContent({ outcome: "answered", found: [], note: "The accepted lookup ran; its card holds what it returned." }) },
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See what the lookups collected." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          findingCall(`The account's file actions and badge days were read over the signed scope; this assessment records that and states the inquiry label the test asked for.`, cites),
          ...sectionCalls(cites, `${HANDOFF_SEEDED}; the facts about the person are HR's to say and were not inferred`),
          { tool: "propose_facts", args: { why: "State the inquiry's label and the account it concerns.", inquiry, entities: [{ role: "actor", type: "account", value: account, cites }], window: { from: window.from, to: window.to, cites }, cites } },
        ],
      },
    },
    doneTurn(when, "A synthetic inquiry."),
    { actor: "evaluator", when, reply: asContent({ pass: true, findings: [] }) },
    { actor: "adversary", when, reply: asContent({ done: true, summary: "Nothing to challenge: the finding says only that the lookups ran." }) },
    publisherTurn(when, `Inquiry ${account}`),
  ];
}

/** The mark every turn of a deconfliction check holds in `when`: the question the test asks begins with it. */
export const DECONFLICTION_MARK = "(deconfliction check)";
/**
 * The turns of one deconfliction check (slice 23): the analyst lists the cards, states a finding that cites the match card, the four sections, and analyses the three options the white cell decides between; the
 * publisher gives a title. Made from the question and the title of the white cell's statement alone: the analyst is never told a registry row, and no turn names one. The recommendation is the test's own choice.
 */
export function deconflictionTurns(question: string, statementTitle: string, recommendation: "proceed" | "hold" | "coordinate"): Turn[] {
  const when = [question];
  const cites = [`{{card:${MATCH_CARD_TITLE}}}`, `{{card:${statementTitle}}}`];
  const titles: Record<string, string> = { proceed: "Proceed", hold: "Hold the activity", coordinate: "Coordinate with the exercise director" };
  const analysis: Record<string, string> = {
    proceed: "Proceeding treats the activity as covered by an exercise, which the match card's verdict and its count of extras bear on.",
    hold: "Holding stops the activity until the white cell has said whether it is an exercise's.",
    coordinate: "Coordinating asks the exercise director to say which of the activity's values are the exercise's and which are not.",
  };
  return [
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See the match card and the white cell's statement." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          findingCall("The match card gives a verdict and a count of extras for the activity this case was handed; the registry itself is not shown and is not guessed.", cites),
          ...sectionCalls(cites, `${HANDOFF_SEEDED}; the registry is not shown to the analyst`),
          { tool: "propose_options", args: { why: "Analyse each option the gate offers and recommend one.", options: ["proceed", "hold", "coordinate"].map((id) => ({ id, title: titles[id]!, analysis: analysis[id]!, cites })), recommendation, cites } },
        ],
      },
    },
    doneTurn(when, "A synthetic deconfliction."),
    publisherTurn(when, "Deconfliction check"),
  ];
}

/** The mark every turn of a breach assessment holds in `when`: the question the test asks begins with it. */
export const BREACH_MARK = "(breach assessment)";
/**
 * The turns of one breach assessment (slice 23): frame, a plan of one aggregate lookup (the stores the account touched, with what the data inventory says of them), the researcher, and a decision record that analyses the two options the
 * privacy officer and counsel decide between (notify and no-notify), citing the counts card code made and the statement the person added. The counts are code's: no turn states a number. The recommendation is the test's own choice.
 */
export function breachTurns(question: string, account: string, window: { from: string | null; to: string | null }, statementTitle: string, recommendation: "notify" | "no-notify", pivotTitle: (id: string) => string | null): Turn[] {
  const when = [question];
  const stores = pivotTitle("account_touched_stores");
  if (stores === null) throw new Error("the breach assessment reads a pivot that is not loaded");
  const cites = [`{{card:${COMPUTE_CARD_TITLE}}}`, `{{card:${statementTitle}}}`];
  const titles: Record<string, string> = { "notify": "Notify", "no-notify": "Do not notify" };
  const analysis: Record<string, string> = {
    "notify": "Notifying is what the counts card's records and categories bear on, in the regime the company has declared.",
    "no-notify": "Not notifying rests on the counts card showing too little, or nothing, and on the person's statement.",
  };
  return [
    frameTurn(when, `Breach ${account}`, question, "account", window),
    { actor: "planner", when, reply: asContent({ goal: `Breach ${account}`, subgoals: [{ title: stores, question: `Which stores of personal data did ${account} touch, and how much?`, have: [{ type: "account", value: account }], want: "host", route: ["account_touched_stores"] }] }) },
    { actor: "researcher-g1", when, reply: asContent({ outcome: "answered", found: [], note: "The accepted lookup ran; its card holds what it returned." }) },
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See the counts card and the statement." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          findingCall("The counts card gives, in code, the records and categories of personal data the account's actions touched; this record states no number of its own.", cites),
          ...sectionCalls(cites, `${HANDOFF_SEEDED}; the counts are code's`),
          { tool: "propose_options", args: { why: "Analyse each option the gate offers and recommend one.", options: ["notify", "no-notify"].map((id) => ({ id, title: titles[id]!, analysis: analysis[id]!, cites })), recommendation, cites } },
        ],
      },
    },
    doneTurn(when, "A synthetic breach assessment."),
    publisherTurn(when, "Breach assessment"),
  ];
}

/** The mark every turn of a matter (loop #7) holds in `when`: the question the test asks begins with it. */
export const MATTER_MARK = "(cybercrime matter)";
/**
 * The turns of one matter's investigation (slice 24, loop #7), for a host and a window whose end is an image's acquisition: frame, a plan of two free lookups (the host's exhibits in the register, and the raw rows an image of it
 * holds), two researchers, then, once the set of cards read is frozen, an analyst who states an investigative assessment from the FROZEN cards alone: a timeline, one element of the offence and the actor, citing both cards. Made
 * from the question, the host, the window and the pivots' titles, all public, and a timeline the caller gives (events the person read from the host's own rows); no truth. The element's verdict is the test's own choice.
 */
export interface MatterOptions {
  /** The verdict the assessment states (propose_facts), when given. */
  verdict?: "hostile" | "benign" | "undetermined";
  /** The actors the assessment names, each `{type, value}` (default: the one account `actor`). */
  actors?: { type: string; value: string }[];
  /** The elements of the offence it states, each `{entity, verdict}` (default: one, "access without authority" of `actor`). */
  elements?: { entity: string; verdict: "deviate" | "conform" | "unknown" }[];
  /** Cite the raw rows' card too (default true). A copy that does not match its claim may not be cited; the product then cites the register's card alone and states the weak link as an element. */
  cite_rows?: boolean;
}
export function matterTurns(question: string, host: string, actor: string, window: { from: string | null; to: string | null }, timeline: { key: string; at: string }[], element: "deviate" | "conform" | "unknown", pivotTitle: (id: string) => string | null, opts: MatterOptions = {}): Turn[] {
  const when = [question];
  const register = pivotTitle("host_to_exhibits"), rows = pivotTitle("exhibit_rows");
  if (register === null || rows === null) throw new Error("the matter reads pivots that are not loaded");
  const cites = opts.cite_rows === false ? [`{{card:${register}: ${host}}}`] : [`{{card:${register}: ${host}}}`, `{{card:${rows}: ${host}}}`];
  return [
    frameTurn(when, `Matter ${host}`, question, "host", window),
    {
      actor: "planner", when,
      reply: asContent({
        goal: `Matter ${host}`,
        subgoals: [
          { title: register, question: `Which exhibits does ${host} have in the register?`, have: [{ type: "host", value: host }], want: "exhibit", route: ["host_to_exhibits"] },
          { title: rows, question: `Which artifact rows did an image of ${host} hold?`, have: [{ type: "host", value: host }], want: "account", route: ["exhibit_rows"] },
        ],
      }),
    },
    { actor: "researcher-g1", when, reply: asContent({ outcome: "answered", found: [], note: "The accepted lookup ran; its card holds what it returned." }) },
    { actor: "researcher-g2", when, reply: asContent({ outcome: "answered", found: [], note: "The accepted lookup ran; its card holds what it returned." }) },
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See the frozen cards." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          findingCall("The register's rows and the image's artifact rows were read over the signed scope and frozen; this investigation records the order of events and the element the test asked for.", cites),
          ...sectionCalls(cites, `${HANDOFF_SEEDED}; only the frozen cards were read`),
          {
            tool: "propose_facts",
            args: {
              why: "State the matter's variant, its timeline, the elements of the offence and the actor.", variant: "investigative", timeline,
              ...(opts.verdict === undefined ? {} : { verdict: opts.verdict }),
              elements: (opts.elements ?? [{ entity: actor, verdict: element }]).map((el) => ({ entity: el.entity, check: opts.elements === undefined ? "access without authority" : "an element of the offence", expected: "an authorised session", observed: "the frozen cards' rows", verdict: el.verdict, cites })),
              entities: (opts.actors ?? [{ type: "account", value: actor }]).map((a) => ({ role: "actor", type: a.type, value: a.value, cites })), cites,
            },
          },
        ],
      },
    },
    doneTurn(when, "A synthetic matter."),
    { actor: "evaluator", when, reply: asContent({ pass: true, findings: [] }) },
    { actor: "adversary", when, reply: asContent({ done: true, summary: "Nothing to challenge: the finding says only that the frozen cards were read." }) },
    publisherTurn(when, `Matter ${host}`),
  ];
}
