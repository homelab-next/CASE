// Lane sets: a named starting list of lanes that a loop (a case style) points at. The set is where a plan STARTS, never a fixed list: the planner proposes one sub-goal
// per set lane that applies, may add its own, and says in one line why it leaves a set lane out. ONE shared module: the loop's resolver, the planner's answer schema and re-ask
// sentences, buildPlan and the pages judge a set and a plan's use of it by these functions. Pure: no clock, no model, no random draw.
//
// The open decisions of the lane-set brief each live in ONE place, here, so a different answer is a small change:
//   1. who applies a set at case start: only the loop (SET_APPLIED_BY). A set reaches a case only through the loop that names it.
//   2. what becomes of a set lane the plan left out: it stays as a dimmed slot in Orbit for the life of the case (LEFT_OUT_STAYS).
//   5. which sets ship: the four starter sets, in sample/context/lanesets/.
import { isPlainObject } from "./canonical";
import type { Schema } from "./schema";
import { validate } from "./schema";

/** Decision 1. "loop": only a loop's `laneset` applies a set. (A person picking a set when opening any case would be a second value here and a second reader of it.) */
export const SET_APPLIED_BY: "loop" = "loop";
/** Decision 2. true: a set lane the plan left out stays a dimmed slot in Orbit for the life of the case; false: it is dropped once the plan is accepted. */
export const LEFT_OUT_STAYS = true;

/** Orbit draws at most nine lanes, and the keep keys are 1 to 9. */
export const LANESET_LANES_MAX = 9;
export const LANESET_TITLE_MAX = 60;
export const LANESET_GOAL_MAX = 300;
export const LANESET_WHY_MAX = 200;
const ID = "^[a-z0-9][a-z0-9_-]{0,63}$";
export const LANESET_ID = new RegExp(ID);

export interface SetLane { id: string; title: string; goal: string }
export interface LaneSet { id: string; title: string; version: number; about: string; lanes: SetLane[] }
/** What a plan records of the set it started from: the set's id and title (for the mark "from <title> set") and each set lane it left out, with the one line why. Written only for a loop with a set. */
export interface PlanSet { id: string; title: string; left_out: { lane: string; title: string; why: string }[] }

/** The JSON schema of a `laneset` file, as the loop schema and the others are kept: a bad file fails with the field named. */
export const LANESET_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "id", "title", "version", "lanes"],
  properties: {
    kind: { type: "string", enum: ["laneset"] },
    id: { type: "string", pattern: ID },
    title: { type: "string", minLength: 1, maxLength: LANESET_TITLE_MAX },
    version: { type: "integer", minimum: 1 },
    about: { type: "string" },
    lanes: {
      type: "array", minItems: 1, maxItems: LANESET_LANES_MAX,
      items: {
        type: "object", additionalProperties: false, required: ["id", "title", "goal"],
        properties: {
          id: { type: "string", pattern: ID },
          title: { type: "string", minLength: 1, maxLength: LANESET_TITLE_MAX },
          goal: { type: "string", minLength: 1, maxLength: LANESET_GOAL_MAX },
        },
      },
    },
  },
};

/** Why a `laneset` file body cannot be used (the field named), or null. */
export function lanesetProblem(body: unknown): string | null {
  const errors = validate(LANESET_SCHEMA, body as never);
  if (errors.length > 0) return errors.map((e) => `${e.path === "" ? "the file" : e.path}: ${e.message}`).join("; ");
  const seen = new Set<string>();
  for (const [i, l] of ((body as { lanes: SetLane[] }).lanes).entries()) {
    if (seen.has(l.id)) return `lanes[${i}].id: "${l.id}" is used twice; a lane id is unique in the set`;
    seen.add(l.id);
  }
  return null;
}

/** The set a `laneset` body holds, or why it cannot be used. */
export function laneSetOf(body: unknown): LaneSet | string {
  const bad = lanesetProblem(body);
  if (bad !== null) return `the lane set is not usable: ${bad}`;
  const b = body as { id: string; title: string; version: number; about?: string; lanes: SetLane[] };
  return { id: b.id, title: b.title, version: b.version, about: b.about ?? "", lanes: b.lanes.map((l) => ({ id: l.id, title: l.title, goal: l.goal })) };
}

const shown = (v: unknown): string => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };

/**
 * What is wrong with a planner's use of a set, or null. `plan` is a planner's output or a plan as recorded (they name the same keys): each sub-goal's `from_set` names a set lane,
 * a set lane is used by at most one sub-goal, and every set lane is either used or left out with a reason (`left_out`). A plan may leave EVERY set lane out. Without a set
 * (`set` null) the plan names neither key.
 */
export function planSetProblem(plan: { subgoals: readonly unknown[]; left_out?: unknown }, set: LaneSet | null): string | null {
  const given = plan as Record<string, unknown>;
  const used = new Map<string, string>();
  for (const g of plan.subgoals) {
    if (!isPlainObject(g) || !Object.hasOwn(g, "from_set")) continue;
    const name = `sub-goal ${shown(g.title)}`;
    if (set === null) return `${name} holds "from_set", and this loop has no lane set`;
    const id = g.from_set;
    if (typeof id !== "string" || !set.lanes.some((l) => l.id === id)) return `${name}: from_set ${shown(id)} is not a lane of the ${set.id} set (${set.lanes.map((l) => l.id).join(", ")})`;
    if (used.has(id)) return `${name}: from_set ${shown(id)} is already the lane of sub-goal ${shown(used.get(id))}; a set lane starts one sub-goal`;
    used.set(id, String(g.title));
  }
  if (set === null) return Object.hasOwn(given, "left_out") ? 'the plan holds "left_out", and this loop has no lane set' : null;
  const out = new Set<string>();
  if (Object.hasOwn(given, "left_out")) {
    if (!Array.isArray(given.left_out)) return "left_out must be a list of { lane, why }";
    for (const x of given.left_out) {
      if (!isPlainObject(x) || typeof x.lane !== "string" || typeof x.why !== "string" || Object.keys(x).some((k) => k !== "lane" && k !== "why")) return "each left_out entry is { lane, why }";
      if (!set.lanes.some((l) => l.id === x.lane)) return `left_out names ${shown(x.lane)}, which is not a lane of the ${set.id} set (${set.lanes.map((l) => l.id).join(", ")})`;
      if (x.why.trim() === "") return `left_out ${shown(x.lane)} needs a reason: say in one line why this lane does not apply`;
      if (x.why.length > LANESET_WHY_MAX) return `left_out ${shown(x.lane)}: the reason is ${x.why.length} characters; the most is ${LANESET_WHY_MAX}`;
      if (used.has(x.lane)) return `the lane ${shown(x.lane)} is both a sub-goal's from_set and left out`;
      if (out.has(x.lane)) return `left_out names ${shown(x.lane)} twice`;
      out.add(x.lane);
    }
  }
  const missing = set.lanes.filter((l) => !used.has(l.id) && !out.has(l.id)).map((l) => l.id);
  return missing.length === 0 ? null : `the ${set.id} set's lane${missing.length === 1 ? "" : "s"} ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} neither the from_set of a sub-goal nor in left_out with a reason`;
}

/** What a plan records of the set it started from (see PlanSet). Call only after planSetProblem passed. */
export function planSetOf(plan: { left_out?: readonly { lane: string; why: string }[] }, set: LaneSet): PlanSet {
  return {
    id: set.id, title: set.title,
    left_out: (plan.left_out ?? []).map((x) => ({ lane: x.lane, title: set.lanes.find((l) => l.id === x.lane)?.title ?? x.lane, why: x.why })),
  };
}

/** The planner's schema parts for a set: a sub-goal's optional `from_set` and the plan's optional `left_out`. Added in code, so the shared plan-output file (and every loop's hash) stays as it was. */
export function planSetSchema(set: LaneSet): { subgoal: Record<string, Schema>; top: Record<string, Schema> } {
  const ids = set.lanes.map((l) => l.id);
  return {
    subgoal: { from_set: { type: "string", enum: ids, description: `the id of the ${set.title} set's lane this sub-goal is; leave it out for a sub-goal the case needs beyond the set` } },
    top: {
      left_out: {
        type: "array", maxItems: ids.length, description: "each set lane you leave out, with one line on why it does not apply to this case",
        items: { type: "object", additionalProperties: false, required: ["lane", "why"], properties: { lane: { type: "string", enum: ids }, why: { type: "string", minLength: 1, maxLength: LANESET_WHY_MAX } } },
      },
    },
  };
}

/** The lines the planner is given about a set: each lane's id, title and goal, and the rule for using them. */
export function setBrief(set: LaneSet): string {
  return [
    `This case style starts from the "${set.title}" lane set. It is where your plan starts, not a list you must fill.`,
    ...set.lanes.map((l) => `- ${l.id}: ${l.title}. ${l.goal}`),
    'Propose one sub-goal for each set lane that applies to this case, and put that lane\'s id in the sub-goal\'s "from_set". Add sub-goals the case needs beyond the set, with no "from_set".',
    'For each set lane you leave out, add { "lane": <its id>, "why": <one line> } to "left_out". You may leave every set lane out if none fits. Every set lane must be used or left out.',
  ].join("\n");
}

/** What the loop pages say of a set: it is part of the loop's version, so a change to the set's file changes every loop that names it. */
export const SET_CHANGE_NOTE = "A lane set is part of a loop's version: saving a change to the set's file changes the version of this loop and of every other loop that names it. Cases already started keep the version they began with.";
