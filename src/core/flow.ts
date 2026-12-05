// The `flow` block of a loop manifest (CTI flow, task 1): caps on the work a loop may send backwards, a token budget, route-backs by challenge class, a pack mode, persona and skill
// allow-lists and optional stages. ONE shared module: the loop parser, nextStep, verify and the improve save check all judge a flow by these functions, so a rule that holds live
// holds in the ledger. Every typed value is compared EXACTLY (no coercion, no case folding, no trimming); each refusal is a sentence. Pure: no clock, no model, no random draw.
import { isPlainObject } from "./canonical";
import type { Json } from "./canonical";
import { CAPPED_SECTIONS, SECTION_CAP_MAX } from "./drafting-limits";
import type { SectionCaps } from "./drafting-limits";
import { sectionsDeclProblem } from "./sections";
import type { SectionsDecl } from "./sections";

/** The constant ceiling of one edge's send-backs (the engine's SEND_BACK_CAP): a manifest cap can only be lower. */
export const FLOW_EDGE_CONSTANT = 3;

export const FLOW_CAPS = ["replans", "loose_ends_passes", "loose_ends_per_pass", "senior_data_requests", "adversarial_routebacks", "total_backedges", "parallel_analysts", "token_budget", "soft_budget_fraction", "plan_subgoals", "planned_lookups"] as const;
/** The plan-wide caps of planned research: every planned loop names both, and no other loop may. */
const PLANNED_CAPS = ["plan_subgoals", "planned_lookups"] as const;
export type FlowCapName = (typeof FLOW_CAPS)[number];
/** The caps that bind a group of edges (the back-edges of one kind); `total_backedges` binds them all. */
export const FLOW_GROUPS = ["replans", "loose_ends_passes", "senior_data_requests", "adversarial_routebacks"] as const;
export type FlowGroup = (typeof FLOW_GROUPS)[number];
export const FLOW_CLASSES = ["evidence", "reasoning", "bias", "fallacy"] as const;
export type FlowClass = (typeof FLOW_CLASSES)[number];
export const FLOW_KEYS = ["caps", "routes_back", "pack", "personas", "skills", "optional", "checks", "lessons", "sections", "research", "drafting", "empty_lookups", "revisions", "audit", "section_caps", "review_calls"] as const;
export const FLOW_PACKS = ["digest", "full"] as const;

/** The `flow` block as a manifest declares it. */
export interface FlowDecl {
  caps?: Partial<Record<FlowCapName, number>>;
  routes_back?: Partial<Record<FlowClass, string>>;
  pack?: (typeof FLOW_PACKS)[number];
  personas?: string[];
  skills?: string[];
  optional?: string[];
  /** The opt-in checks (a check manifest with `opt_in: true`) the loop's checks stage runs besides every other (task 4). */
  checks?: string[];
  /** Task 5: the lessons of the loop's feedback stage are structured: asked only when code finds a reason, and each measure past its target carries code's gap sentence. */
  lessons?: "structured";
  /** Named product sections (src/core/sections.ts): the ids the assemble product must hold and may hold. */
  sections?: SectionsDecl;
  /** Planned research (src/core/planned.ts): code runs the accepted plan's lookups, and the researcher reads what came back. */
  research?: "planned";
  /** The assemble stage costs few requests: it asks for every call in one reply, gives every card in full where they fit, and sets the named sections with propose_narrative, not in the answer. */
  drafting?: "batch";
  /** Planned research only: a sub-goal whose planned lookups all ran and found nothing is a recorded gap, not a send-back to Plan. */
  empty_lookups?: "gap";
  /** Batch drafting only: a revision keeps the claims audit, judgments, comparison and named sections it does not replace or remove (src/core/carry.ts). */
  revisions?: "keep";
  /** Batch drafting only: a draft of a case whose cards hold claim ids is not accepted without a claims audit (src/core/drafting-limits.ts). */
  audit?: "required";
  /** Batch drafting only: the most characters of a text section, refused at the drafting call. */
  section_caps?: SectionCaps;
  /** The challenge stage, and a researcher sent back for a question, are asked for every call in one reply. */
  review_calls?: "batch";
}
/** What the engine needs of a flow while it runs: the caps and, for every edge the loop can take, the group it counts against (null: only the total and the constant). */
export interface FlowRuntime {
  caps: Partial<Record<FlowCapName, number>>; edges: Record<string, FlowGroup | null>;
  /** The loop's declared pack mode and persona and skill allow-lists (task 2), written only when the manifest declares them. */
  pack?: (typeof FLOW_PACKS)[number]; personas?: string[]; skills?: string[];
  /** The stages the loop declares optional (task 3): past the soft budget their runners pass at once. Written only when the manifest declares some. */
  optional?: string[];
  /** Where a failed challenge sends the work by the class of its blocking challenge (task 4). Written only when declared. */
  routes_back?: Partial<Record<FlowClass, string>>;
  /** Task 5: see FlowDecl.lessons. Written only when declared. */
  lessons?: "structured";
  /** See FlowDecl.sections. Written only when declared. */
  sections?: SectionsDecl;
  /** See FlowDecl.research. Written only when declared. */
  research?: "planned";
  /** See FlowDecl.drafting and FlowDecl.empty_lookups. Written only when declared. */
  drafting?: "batch";
  empty_lookups?: "gap";
  revisions?: "keep";
  audit?: "required";
  section_caps?: SectionCaps;
  review_calls?: "batch";
}
/** The flow as a loop's lock records it: the declaration and the edges, for verify to hold a ledger to without the stage files. */
export type FlowLock = FlowDecl & {
  edges: Record<string, FlowGroup | null>;
  /** Task 4, only with route-backs: the challenge stages with their on_fail, and the research stages, for verify to judge a route-back without the stage files. */
  review?: { stages: Record<string, string | null>; research: string[] };
};

/** The person-owned ceilings of the integer caps (`loops.flow_ceiling`). */
export type FlowCeiling = Record<Exclude<FlowCapName, "soft_budget_fraction">, number>;
export const DEFAULT_FLOW_CEILING: FlowCeiling = { replans: 3, loose_ends_passes: 2, loose_ends_per_pass: 3, senior_data_requests: 2, adversarial_routebacks: 3, total_backedges: 8, parallel_analysts: 3, token_budget: 2000000, plan_subgoals: 8, planned_lookups: 100 };
/** The persona and skill ids the improve loop may add to a flow (`loops.flow_allow`). */
export interface FlowAllow { personas: string[]; skills: string[] }

/** What a flow is checked against besides its own text: the ceilings, the registry's personas and skills, and the loop's stages (role and on_fail by id). Each part is optional. */
export interface FlowCtx {
  /** The loop file's own text, for a key written twice (a parsed manifest keeps the last silently); without it a repeated key goes unseen. */
  text?: string;
  ceiling?: Partial<FlowCeiling>;
  has?(kind: "persona" | "skill", id: string): boolean;
  stage?(id: string): { role: string; on_fail: string | null } | null;
}

const shown = (v: unknown): string => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };
const isCapInteger = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

// ---------- a repeated key: YAML (and JSON) keep the last one silently, so the text is read ----------

const unquote = (k: string): string => ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'")) ? k.slice(1, -1) : k);

/** The first key one inline mapping `{ a: 1, b: { c: 2 } }` (or any mapping inside it) writes twice, or null. */
function inlineRepeat(text: string): string | null {
  const sets: Set<string>[] = [];
  let quote: string | null = null;
  let token = "";
  let expectKey = false;
  for (const c of text) {
    if (quote !== null) { token += c; if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; token += c; continue; }
    if (c === "{") { sets.push(new Set()); expectKey = true; token = ""; continue; }
    if (c === "}") { sets.pop(); expectKey = false; token = ""; continue; }
    if (c === ",") { expectKey = true; token = ""; continue; }
    if (c === ":" && expectKey && sets.length > 0) {
      const k = unquote(token.trim());
      token = "";
      const set = sets[sets.length - 1]!;
      if (set.has(k)) return k;
      set.add(k);
      expectKey = false;
      continue;
    }
    token += c;
  }
  return null;
}

/** The first key a JSON text writes twice in one object under its "flow" key, or null. */
function jsonRepeat(body: string): string | null {
  let i = 0;
  const ws = (): void => { while (i < body.length && /\s/.test(body[i]!)) i++; };
  const str = (): string => {
    const start = i + 1;
    i++;
    while (i < body.length && body[i] !== '"') { if (body[i] === "\\") i++; i++; }
    const s = body.slice(start, i);
    i++;
    return s;
  };
  const walk = (inFlow: boolean, top: boolean): string | null => {
    ws();
    const c = body[i];
    if (c === "{") {
      i++;
      const seen = new Set<string>();
      for (;;) {
        ws();
        if (body[i] === "}") { i++; return null; }
        if (body[i] !== '"') throw new Error("not json");
        const k = str();
        ws();
        if (body[i] !== ":") throw new Error("not json");
        i++;
        if (inFlow && seen.has(k)) return k;
        seen.add(k);
        const inner = walk(inFlow || (top && k === "flow"), false);
        if (inner !== null) return inner;
        ws();
        if (body[i] === ",") i++;
      }
    }
    if (c === "[") {
      i++;
      for (;;) {
        ws();
        if (body[i] === "]") { i++; return null; }
        const inner = walk(inFlow, false);
        if (inner !== null) return inner;
        ws();
        if (body[i] === ",") i++;
      }
    }
    if (c === '"') { str(); return null; }
    while (i < body.length && !/[,}\]]/.test(body[i]!)) i++;
    return null;
  };
  try { return walk(false, true); } catch { return null; }
}

/** The first key the flow block of a loop file's text writes twice in one mapping, or null. Block YAML, inline mappings and JSON are read; other text finds none. */
export function flowRepeatedKey(text: string): string | null {
  const body = text.trimStart();
  if (body.startsWith("{")) return jsonRepeat(body);
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^flow:\s*(#.*)?$/.test(l) || /^flow:\s*\{/.test(l));
  if (at < 0) return null;
  const head = lines[at]!.replace(/^flow:\s*/, "");
  if (head.startsWith("{")) return inlineRepeat(head);
  const stack: { indent: number; keys: Set<string> }[] = [];
  for (let n = at + 1; n < lines.length; n++) {
    const raw = lines[n]!;
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    if (indent === 0) break;
    if (raw.trimStart().startsWith("- ")) continue;
    const m = /^\s*("[^"]*"|'[^']*'|[^\s:{[#][^:]*?)\s*:(?:\s+(.*))?$/.exec(raw);
    if (m === null) continue;
    while (stack.length > 0 && stack[stack.length - 1]!.indent > indent) stack.pop();
    if (stack.length === 0 || stack[stack.length - 1]!.indent < indent) stack.push({ indent, keys: new Set() });
    const k = unquote(m[1]!);
    const top = stack[stack.length - 1]!;
    if (top.keys.has(k)) return k;
    top.keys.add(k);
    const rest = (m[2] ?? "").trim();
    if (rest.startsWith("{")) { const dup = inlineRepeat(rest); if (dup !== null) return dup; }
  }
  return null;
}

// ---------- the declaration ----------

/**
 * Why the `evidence` route may not name a stage of this role, or null: only a research stage is asked the question an evidence route-back writes. Used at load (flowProblem) and by verify on a bound lock. `role` undefined: not known here.
 */
export function evidenceRouteProblem(target: unknown, role: string | undefined): string | null {
  if (role === undefined || role === "research") return null;
  const named = `the loop's flow.routes_back.evidence names ${shown(target)}`;
  return role === "plan" ? `${named}, a plan stage: an evidence challenge asks research a question and never goes straight to plan` : `${named}, which is not a research stage: an evidence challenge asks research a question`;
}

/**
 * A flow block as the loop file wrote it, or the sentence that refuses it. `ids` is the loop's stage ids in order, `entry` its entry stage, `ctx` what else it is checked against
 * (without it: shape only). Every key, class, cap and id is compared exactly as spelt.
 */
export function flowProblem(raw: unknown, ids: readonly string[], entry: string, ctx: FlowCtx = {}): { flow: FlowDecl } | string {
  const dup = ctx.text === undefined ? null : flowRepeatedKey(ctx.text);
  if (dup !== null) return `the loop's flow repeats the key ${shown(dup)}`;
  if (!isPlainObject(raw)) return "the loop's flow must be a mapping";
  const given = raw as Record<string, Json>;
  for (const k of Object.keys(given)) {
    if (!(FLOW_KEYS as readonly string[]).includes(k)) return `the loop's flow names ${shown(k)}, which is no part of a flow (${FLOW_KEYS.join(", ")})`;
  }
  const flow: FlowDecl = {};
  const stageOf = ctx.stage;

  if (Object.hasOwn(given, "caps")) {
    const caps = given.caps;
    if (!isPlainObject(caps)) return "the loop's flow.caps must be a mapping";
    const out: Partial<Record<FlowCapName, number>> = {};
    for (const [k, v] of Object.entries(caps as Record<string, Json>)) {
      if (!(FLOW_CAPS as readonly string[]).includes(k)) return `the loop's flow.caps names ${shown(k)}, which is no cap (the caps are ${FLOW_CAPS.join(", ")})`;
      const name = k as FlowCapName;
      if (name === "soft_budget_fraction") {
        if (!(typeof v === "number" && v > 0 && v <= 1)) return `the loop's flow.caps.soft_budget_fraction must be a number above 0 and at most 1, not ${shown(v)}`;
      } else {
        if (!isCapInteger(v)) return `the loop's flow.caps.${name} must be a whole number, 0 or more, not ${shown(v)}`;
        const max = ctx.ceiling?.[name];
        if (max !== undefined && v > max) return `the loop's flow.caps.${name} is ${v}, over the ceiling of ${max} (loops.flow_ceiling)`;
      }
      out[name] = v as number;
    }
    const edge = FLOW_GROUPS.filter((g) => out[g] !== undefined);
    const total = out.total_backedges;
    if (total !== undefined && edge.length > 0) {
      let largest: FlowGroup = edge[0]!;
      for (const g of edge) if (out[g]! > out[largest]!) largest = g;
      if (total < out[largest]!) return `the loop's flow.caps.total_backedges is ${total}, below its largest single cap (${largest}, ${out[largest]})`;
      const sum = edge.reduce((n, g) => n + out[g]!, 0);
      if (total > sum) return `the loop's flow.caps.total_backedges is ${total}, above the sum of the other caps (${sum}): it could never bind`;
    }
    flow.caps = out;
  }

  if (Object.hasOwn(given, "routes_back")) {
    const rb = given.routes_back;
    if (!isPlainObject(rb)) return "the loop's flow.routes_back must be a mapping";
    const out: Partial<Record<FlowClass, string>> = {};
    for (const [k, v] of Object.entries(rb as Record<string, Json>)) {
      if (!(FLOW_CLASSES as readonly string[]).includes(k)) return `the loop's flow.routes_back names the class ${shown(k)}, which is not one of ${FLOW_CLASSES.join(", ")}`;
      if (typeof v !== "string" || !ids.includes(v)) return `the loop's flow.routes_back.${k} names ${shown(v)}, which is not a stage of this loop`;
      const role = stageOf?.(v)?.role;
      const unasked = k === "evidence" ? evidenceRouteProblem(v, role) : null;
      if (unasked !== null) return unasked;
      if (k !== "evidence" && role === "research") return `the loop's flow.routes_back.${k} names ${shown(v)}, a research stage: only an evidence challenge writes research a question`;
      out[k as FlowClass] = v;
    }
    flow.routes_back = out;
  }

  if (Object.hasOwn(given, "pack")) {
    const p = given.pack;
    if (typeof p !== "string" || !(FLOW_PACKS as readonly string[]).includes(p)) return `the loop's flow.pack is ${shown(p)}; it is ${FLOW_PACKS.join(" or ")}`;
    if (p === "digest" && stageOf !== undefined && !ids.some((id) => stageOf(id)?.role === "assemble")) return "the loop's flow.pack is digest, and the loop has no assemble stage";
    flow.pack = p as (typeof FLOW_PACKS)[number];
  }

  for (const [key, kind] of [["personas", "persona"], ["skills", "skill"]] as const) {
    if (!Object.hasOwn(given, key)) continue;
    const list = given[key];
    if (!Array.isArray(list) || !list.every((x) => typeof x === "string" && x !== "")) return `the loop's flow.${key} must be a list of ${kind} ids`;
    const seen = new Set<string>();
    for (const id of list as string[]) {
      if (seen.has(id)) return `the loop's flow.${key} lists ${shown(id)} twice`;
      seen.add(id);
      if (ctx.has !== undefined && !ctx.has(kind, id)) return `the loop's flow.${key} names ${shown(id)}, which is no ${kind} here`;
    }
    flow[key] = [...(list as string[])];
  }

  if (Object.hasOwn(given, "checks")) {
    const list = given.checks;
    if (!Array.isArray(list) || !list.every((x) => typeof x === "string" && x !== "")) return "the loop's flow.checks must be a list of check ids";
    const seen = new Set<string>();
    for (const id of list as string[]) {
      if (seen.has(id)) return `the loop's flow.checks lists ${shown(id)} twice`;
      seen.add(id);
    }
    flow.checks = [...(list as string[])];
  }

  if (Object.hasOwn(given, "sections")) {
    const checked = sectionsDeclProblem(given.sections);
    if (typeof checked === "string") return checked;
    if (stageOf !== undefined && !ids.some((id) => stageOf(id)?.role === "assemble")) return "the loop's flow.sections needs an assemble stage, and the loop has none";
    flow.sections = checked.sections;
  }

  if (Object.hasOwn(given, "research")) {
    const r = given.research;
    if (r !== "planned") return `the loop's flow.research is ${shown(r)}; it is planned or left out`;
    if (stageOf !== undefined && !ids.some((id) => stageOf(id)?.role === "research")) return "the loop's flow.research is planned, and the loop has no research stage";
    flow.research = r;
  }

  for (const name of PLANNED_CAPS) {
    const named = flow.caps?.[name] !== undefined;
    if (flow.research === "planned" && !named) return `the loop's flow.research is planned, and flow.caps names no ${name}: every planned loop caps its plan`;
    if (flow.research === undefined && named) return `the loop's flow.caps.${name} is for a loop with flow.research planned`;
  }

  if (Object.hasOwn(given, "drafting")) {
    const d = given.drafting;
    if (d !== "batch") return `the loop's flow.drafting is ${shown(d)}; it is batch or left out`;
    if (stageOf !== undefined && !ids.some((id) => stageOf(id)?.role === "assemble")) return "the loop's flow.drafting needs an assemble stage, and the loop has none";
    flow.drafting = d;
  }

  if (Object.hasOwn(given, "revisions")) {
    const r = given.revisions;
    if (r !== "keep") return `the loop's flow.revisions is ${shown(r)}; it is keep or left out`;
    if (flow.drafting !== "batch") return "the loop's flow.revisions is for a loop with flow.drafting batch";
    flow.revisions = r;
  }

  if (Object.hasOwn(given, "audit")) {
    const a = given.audit;
    if (a !== "required") return `the loop's flow.audit is ${shown(a)}; it is required or left out`;
    if (flow.drafting !== "batch") return "the loop's flow.audit is for a loop with flow.drafting batch";
    flow.audit = a;
  }

  if (Object.hasOwn(given, "section_caps")) {
    const c = given.section_caps;
    if (flow.drafting !== "batch") return "the loop's flow.section_caps is for a loop with flow.drafting batch";
    if (!isPlainObject(c) || Object.keys(c).length === 0) return "the loop's flow.section_caps must name sections and their most characters";
    for (const [name, n] of Object.entries(c)) {
      if (!(CAPPED_SECTIONS as readonly string[]).includes(name)) return `the loop's flow.section_caps names ${shown(name)}, which is not one of ${CAPPED_SECTIONS.join(", ")}`;
      if (!isCapInteger(n) || n < 1 || n > SECTION_CAP_MAX) return `the loop's flow.section_caps.${name} is ${shown(n)}; it is a whole number from 1 to ${SECTION_CAP_MAX}`;
    }
    flow.section_caps = { ...(c as SectionCaps) };
  }

  if (Object.hasOwn(given, "review_calls")) {
    const r = given.review_calls;
    if (r !== "batch") return `the loop's flow.review_calls is ${shown(r)}; it is batch or left out`;
    flow.review_calls = r;
  }

  if (Object.hasOwn(given, "empty_lookups")) {
    const e = given.empty_lookups;
    if (e !== "gap") return `the loop's flow.empty_lookups is ${shown(e)}; it is gap or left out`;
    if (flow.research !== "planned") return "the loop's flow.empty_lookups is for a loop with flow.research planned";
    flow.empty_lookups = e;
  }

  if (Object.hasOwn(given, "lessons")) {
    const l = given.lessons;
    if (l !== "structured") return `the loop's flow.lessons is ${shown(l)}; it is structured or left out`;
    flow.lessons = l;
  }

  if (Object.hasOwn(given, "optional")) {
    const list = given.optional;
    if (!Array.isArray(list) || !list.every((x) => typeof x === "string")) return "the loop's flow.optional must be a list of stage ids";
    const seen = new Set<string>();
    for (const id of list as string[]) {
      if (seen.has(id)) return `the loop's flow.optional lists ${shown(id)} twice`;
      seen.add(id);
      if (id === entry) return `the loop's flow.optional names ${shown(id)}, the entry stage, which cannot be skipped`;
      if (!ids.includes(id)) return `the loop's flow.optional names ${shown(id)}, which is not a stage of this loop`;
    }
    flow.optional = [...(list as string[])];
  }
  return { flow };
}

/** The group a back-edge from a stage of role `from` to one of role `to` counts against, or null when only the total and the constant bound it. */
export function edgeGroup(from: string, to: string): FlowGroup | null {
  if (from === "research" && to === "plan") return "replans";
  if (from === "loose-ends" && to === "plan") return "loose_ends_passes";
  if (from === "assemble" && to === "research") return "senior_data_requests";
  if (from === "challenge" && (to === "research" || to === "assemble")) return "adversarial_routebacks";
  return null;
}

/** Every edge the loop can take (a stage's on_fail, and a challenge stage's route-back targets), each with its group. */
export function flowEdges(stages: readonly { id: string; role: string; on_fail: string | null }[], flow: FlowDecl): Record<string, FlowGroup | null> {
  const role = new Map(stages.map((s) => [s.id, s.role]));
  const out: Record<string, FlowGroup | null> = {};
  for (const s of stages) if (s.on_fail !== null) out[`${s.id}>${s.on_fail}`] = edgeGroup(s.role, role.get(s.on_fail) ?? "");
  for (const s of stages) {
    if (s.role !== "challenge") continue;
    for (const to of Object.values(flow.routes_back ?? {})) if (to !== undefined) out[`${s.id}>${to}`] = edgeGroup(s.role, role.get(to) ?? "");
  }
  return out;
}

// ---------- the counters and the caps ----------

/** The fold's counters of a run, as the state keeps them: send-backs per edge since run.started, and what a person's resume set aside. */
export interface FlowCounters { backedges: Readonly<Record<string, number>>; base: Readonly<Record<string, number>> }

/**
 * The send-backs of each edge not set aside by a person's resume, and their total. Derived from the ledger's entries, never from a number an entry carries. A person's resume past a cap setting the counts (route-backs included) aside is
 * intended: the person is the control, and the run's token budget still binds.
 */
export function flowTotals(run: { flow?: FlowCounters | undefined }): { total: number; byEdge: Record<string, number> } {
  const byEdge: Record<string, number> = {};
  let total = 0;
  const { backedges, base } = run.flow ?? { backedges: {}, base: {} };
  for (const [edge, n] of Object.entries(backedges)) {
    const net = n - (Object.hasOwn(base, edge) ? base[edge]! : 0);
    if (net <= 0) continue;
    byEdge[edge] = net;
    total += net;
  }
  return { total, byEdge };
}

export type CapHit = { by: "group"; group: FlowGroup; cap: number; used: number } | { by: "total"; cap: number; used: number };

/**
 * The cap the next send-back along `edge` would pass, or null. A group cap is bounded by the constant 3 (a manifest cap is never higher than the engine's own); the total is the manifest's.
 * `net` is flowTotals().byEdge: what each edge has used since a person's resume last set it aside.
 */
export function capHit(flow: FlowRuntime, edge: string, net: Readonly<Record<string, number>>): CapHit | null {
  const group = Object.hasOwn(flow.edges, edge) ? flow.edges[edge]! : null;
  if (group !== null) {
    const cap = flow.caps[group];
    if (cap !== undefined) {
      const eff = Math.min(cap, FLOW_EDGE_CONSTANT);
      let used = 0;
      for (const [e, g] of Object.entries(flow.edges)) if (g === group) used += Object.hasOwn(net, e) ? net[e]! : 0;
      if (used >= eff) return { by: "group", group, cap: eff, used };
    }
  }
  const total = flow.caps.total_backedges;
  if (total !== undefined) {
    let used = 0;
    for (const n of Object.values(net)) used += n;
    if (used >= total) return { by: "total", cap: total, used };
  }
  return null;
}

/** The sentence of nextStep's pause for a cap hit. */
export const capSentence = (hit: CapHit): string => `the cap on ${hit.by === "group" ? hit.group : "total_backedges"} is ${hit.cap} and ${hit.used} are used`;

const ORD = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
/** The sentence of verify's finding for a send-back that passed a cap. */
export const overCapSentence = (edge: string, hit: CapHit): string =>
  hit.by === "group"
    ? `the send-back ${edge} is the ${ORD(hit.used + 1)} on ${hit.group}, and the loop this run bound caps it at ${hit.cap}`
    : `the send-back ${edge} is the ${ORD(hit.used + 1)} of the run, and the loop this run bound caps the run at ${hit.cap}`;
/** The same for a loop with no flow: the constant per edge. */
export const overConstantSentence = (edge: string, used: number): string => `the send-back ${edge} is the ${ORD(used + 1)} on its edge, and a loop with no flow caps an edge at ${FLOW_EDGE_CONSTANT}`;

/** What a back-edge's progress is measured against: the cards and drafts of the case when the previous send-back on the edge was made. */
export interface FlowMark { cards: number; drafts: number }
/** True when nothing new was made since the previous send-back on this edge: no card and no draft. False when there was no previous one. */
export const noProgress = (mark: FlowMark | undefined, now: FlowMark): boolean => mark !== undefined && mark.cards === now.cards && mark.drafts === now.drafts;

// ---------- the improve loop's save check ----------

const lists = (flow: FlowDecl | undefined, key: "personas" | "skills"): string[] => flow?.[key] ?? [];

/**
 * Why a candidate flow is not one the improve loop may save over `base`, or null. It may lower or keep a cap (adding one is lowering it from the ceiling), never raise or drop one; it may
 * narrow the persona and skill lists, and add only what `allow` (the person's configuration) lists; routes_back, pack and optional stay as they were; it may not add a flow to a loop that
 * has none, nor remove the flow of a loop that caps its work (without it every cap is the ceiling).
 */
export function flowSaveProblem(base: FlowDecl | undefined, candidate: FlowDecl | undefined, allow: FlowAllow): string | null {
  if (base === undefined) return candidate === undefined ? null : "a candidate may not add a flow to a loop that has none";
  const baseCaps = base.caps ?? {};
  if (candidate === undefined) {
    return Object.keys(baseCaps).length === 0 ? flowSaveProblem(base, {}, allow) : "a candidate may not remove the flow of a loop that caps its work: without it every cap is lifted to the ceiling";
  }
  const caps = candidate.caps ?? {};
  for (const name of FLOW_CAPS) {
    const was = baseCaps[name];
    if (was === undefined) continue;
    const now = caps[name];
    if (now === undefined) return `a candidate lowers a cap or keeps it, never raises it: flow.caps.${name} is ${was} and the candidate leaves it out, which lifts it to the ceiling`;
    if (now > was) return `a candidate lowers a cap or keeps it, never raises it: flow.caps.${name} is ${was} and the candidate makes it ${now}`;
  }
  for (const [key, kind, listed] of [["personas", "persona", allow.personas], ["skills", "skill", allow.skills]] as const) {
    const had = lists(base, key);
    for (const id of lists(candidate, key)) {
      if (!had.includes(id) && !listed.includes(id)) return `a candidate may add only a ${kind} the configuration allows (loops.flow_allow.${key}): ${shown(id)} is not listed`;
    }
  }
  for (const key of ["routes_back", "pack", "optional", "checks", "lessons", "sections", "research", "drafting", "empty_lookups", "revisions", "audit", "section_caps", "review_calls"] as const) {
    if (JSON.stringify(base[key] ?? null) !== JSON.stringify(candidate[key] ?? null)) return `a candidate changes the caps, personas and skills of a flow only (lower caps, fewer personas and skills): not its ${key}`;
  }
  return null;
}
