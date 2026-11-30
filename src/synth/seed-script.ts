// The scripted model's script for the seed loop synth-seed: for each storyline's public task, one goal, one free lookup on the task's
// seed route, and a product of one finding that says the lookup ran and judges nothing. It is made from the public tasks alone, never a
// ground truth, so nothing a seeded case publishes holds an answer (slice 14's Select copies a task's product into what Propose is told).
// A source-health task (slice 16) is seeded on the loop source-health, its agent stages set to this script: its researchers report what the
// accepted profile steps returned, and its analyst states no item and one finding that says the profile ran and judges nothing, citing the
// compare card.
import type { PublicTask } from "pivot/synth/truth";
import { COMPARE_CARD_TITLE } from "../pipeline/stages/compare";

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

interface Turn { actor: string; when: string[]; reply: { content: string } | { tool_calls: { tool: string; args: Record<string, unknown> }[] } }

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
