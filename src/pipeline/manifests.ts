import type { Json } from "../core/canonical";
import { canonical } from "../core/canonical";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import type { RegisterDecl, RegisterName } from "../core/registerguards";
import type { FlowRuntime } from "../core/flow";
import { existsSync, readFileSync, statSync } from "node:fs";
import { sha256Hex } from "../core/hash";
import type { Schema } from "../core/schema";
import { validate } from "../core/schema";
import { GATES, SECTIONS, STAGE_RUNS } from "../core/types";
import type { Section, StageDef } from "../core/types";
import { describeErrors, parseManifestFile } from "../modules/manifests";
import type { LoadedManifest } from "../modules/manifests";
import type { Registry } from "../modules/registry";
import { staysInside } from "../modules/registry";
import { BUILDER_TOOL_NAMES, STAGE_TOOL_NAMES } from "../agents/tools";
import type { ToolName } from "../agents/tools";
import { SAMPLING_SCHEMA } from "../agents/providers/sampling";
import type { Sampling } from "../agents/providers/types";
import { requestExtraProblem } from "../agents/providers/extra";
import { COMPARE_STAGE_KINDS, compareRulesProblem } from "../core/compare";
import type { CompareRule } from "../core/compare";
import type { RequestExtra } from "../agents/providers/extra";
import { DECISION_LIMITS, ID_PATTERN, OPTION_CONDITIONS, OPTION_EXPIRY, signersProblem } from "../core/org";
import { ROUTES } from "../core/triage";
import type { Route } from "../core/triage";
import type { DecisionOption, Signers } from "../core/org";
import { DR_VARIANTS, ENTITY_ROLES, ST_VARIANTS } from "../core/envelope";
import type { DrVariant, StVariant } from "../core/envelope";
import { metricSpecsProblem } from "../core/status";
import type { MetricSpec } from "../core/status";

/** The improve loop's seven roles, in the order its stages run. */
export const IMPROVE_ROLES = ["select", "propose", "probe", "compose", "judge", "reflect", "adopt"] as const;
export type ImproveRole = (typeof IMPROVE_ROLES)[number];
export const ROLES = ["frame", "plan", "research", "assemble", "checks", "evaluate", "challenge", "publish", "feedback", "subloop", "profile", "compare", "criterion", "match", "compute", "acquire", "intake", "execute", "loose-ends", "validate", ...IMPROVE_ROLES] as const;
export type Role = (typeof ROLES)[number];
const isImproveRole = (role: string): role is ImproveRole => (IMPROVE_ROLES as readonly string[]).includes(role);
/** The builder tools a stage of role propose may list. */
export const PROPOSE_TOOL_NAMES = ["loop_catalogue", "adapter_catalogue", "validate_manifest", "propose_change"] as const;

/** What a sub-loop stage may hand its child: a fixed list, each giving one type of loop input. */
export type InputSelector = "case.question" | "case.observables" | "case.window" | "cards.kept" | "findings.latest" | "product.latest";
export const INPUT_SELECTORS: Record<InputSelector, "question" | "observables" | "window" | "cards" | "findings" | "product"> = {
  "case.question": "question", "case.observables": "observables", "case.window": "window", "cards.kept": "cards", "findings.latest": "findings", "product.latest": "product",
};
export type ReturnSpec = { as: "cards" } | { as: "draft_section"; section: Section };
/** What a fan-out makes children of: an assessment's or triage note's entities (optionally of some roles), an after-action's `to_change` list, or (slice 21) the deviating controls of a conformance report a criterion stage made. */
export interface FanOutSpec { per: "entities" | "to_change" | "controls"; roles?: string[]; cap: number; question?: string }
/**
 * A sub-loop stage's loop, inputs and returns. Slice 19: `edge: async` starts its children without waiting (one per item of `fan_out`, within its cap)
 * and passes; a later stage with `collect: <async stage id>` (no loop and no inputs of its own: `loop` is "" there) holds on all of them and returns their cards.
 */
export interface SubloopSpec { loop: string; inputs: Record<string, InputSelector>; returns: Record<string, ReturnSpec>; edge?: "child" | "async"; fan_out?: FanOutSpec; collect?: string }
/**
 * What a profile stage profiles (slice 16): the sources (or all), and, while the pinned pivot cannot mark a pivot `profile: true`, the profile
 * pivots by id. A pivot the registry marks is profiled whether or not it is listed here.
 */
export interface ProfileSpec { sources: string[] | "all"; pivots?: string[] }
/** What a compare stage compares (slice 16): its rules, whether the profiled sources' declared quality notes become items, and the report's variant. */
export interface CompareSpec { rules: CompareRule[]; declared: boolean; variant?: string }
/** What a criterion stage tests (slice 21): the controls file of the registry (and, when a control compares to one, the baseline file), both locked by hash at loop.bound. */
export interface CriterionSpec { controls: string; baseline?: string; /** The closure variant (slice 21, #17): re-tests the POA&M item a claim names, in a case a claim fired. */ closure?: true }
/** What a match stage matches (slice 23, #12): the exercise-registry file of the registry, locked by hash at loop.bound; the case's own starting observables and window are the descriptor. */
export interface MatchSpec { registry: string }
/** What a compute stage counts (slice 23, #35): the pivot whose accepted result it counts the records and categories of personal data from. */
export interface ComputeSpec { pivot: string }
/** The lookups an intake stage reads: the one whose rows an exhibit is registered from, and the one whose rows a copy is verified from. */
export interface IntakeSpec { register: string; rows: string }
/** What an intake stage that names none reads, as one written before it could name them did. */
export const INTAKE_LOOKUPS: IntakeSpec = { register: "host_to_exhibits", rows: "exhibit_rows" };
export const intakeLookups = (stage: { intake?: IntakeSpec }): IntakeSpec => stage.intake ?? INTAKE_LOOKUPS;
/** The product kinds an assemble stage may say it makes; with none it makes an assessment. */
export const STAGE_PRODUCTS = ["conformance-report", "decision-record", "triage-note", "action-request", "after-action", "status-report", "sitrep"] as const;
/** A decision gate's record variant is one of the envelope's DR_VARIANTS (one list) and its options, fixed in the loop. */
export interface StageDecision { variant: DrVariant; options: DecisionOption[] }

export interface StageManifest extends StageDef { hash: string; order: number; role: Role; tools: ToolName[]; schema: string | null; on_pass: string | null; on_fail: string | null;
  /** This stage's own sampling and output limit; each wins over the model manifest's. */
  sampling?: Sampling | null; max_output_tokens?: number | null;
  /** Extra fields this stage's requests add to the chat body; each wins over the model manifest's, key by key. */
  request_extra?: RequestExtra | null;
  /** The most turns this stage's agent has (the loop's MAX_TURNS when null). */
  max_turns?: number | null;
  /** An optional fast model for this stage's tool-choosing turns; null (the default) means the stage's model takes every turn. */
  fast_model?: { provider: string; model: string; effort: string | null } | null;
  /** The child loop, what it is given and what comes back: set exactly when runs is "loop". */
  subloop?: SubloopSpec | null;
  /** Set exactly on a stage of role probe. */
  probe?: { plan_gate: "accept" } | null;
  /** True for a stage written in the loop manifest. */
  inline?: boolean;
  /** Set exactly on a stage of role profile (slice 16). */
  profile?: ProfileSpec;
  /** Set exactly on a stage of role compare (slice 16). */
  compare?: CompareSpec;
  /** Set exactly on a stage of role criterion (slice 21). */
  criterion?: CriterionSpec;
  /** Set exactly on a stage of role match (slice 23). */
  match?: MatchSpec;
  /** Set exactly on a stage of role compute (slice 23). */
  compute?: ComputeSpec;
  /** Only on a stage of role intake, and only when written (see intakeLookups). */
  intake?: IntakeSpec;
  /** Only on a stage of role assemble, and only when written: the kind of product it makes (absent: an assessment). */
  product?: (typeof STAGE_PRODUCTS)[number];
  /** Only on a stage with product: status-report (slice 20): the report's variant (posture when not written) and the metrics code computes from the kept result cards. */
  variant?: StVariant; metrics?: MetricSpec[];
  /** Only on a stage with product: triage-note (slice 18), and required there: the seat kinds each route reaches, which the note records. */
  routes?: Record<Route, string[]>;
  /** Only on a stage with gate plan or publish, and only when written: who signs its gate (quorum 1 and no clause when not given). */
  signers?: Signers;
  /** Only on a stage with gate publish, and only when written: the options its signers choose from, fixed in the loop. */
  decision?: StageDecision }
export interface Pipeline { id: string; hash: string; stages: StageManifest[];
  /** The pre-slice-12 hash of these stages; absent or null: no ledger from before slice 12 can have run this pipeline. */
  legacy_hash?: string | null;
  /** The loop's register clauses (slice 21): the publish gate options that write a register entry; absent for a loop that declares none. */
  registers?: RegisterDecl[];
  /** The registers this loop's runs read (slice 21): each run binds a snapshot of their active entries at its start, and a case reads a register only through it. */
  register_reads?: RegisterName[];
  /** The loop's flow (CTI flow, task 1): its caps and every edge it can take with the group it counts against; absent for a loop that declares none, which keeps the constants. */
  flow?: FlowRuntime }

/** The pre-slice-12 formula, kept verbatim. */
export const legacyHash = (stages: readonly { id: string; hash: string }[]): string => sha256Hex(canonical(stages.map((s): Json => [s.id, s.hash])));

const nullableString: Schema = { type: ["string", "null"] };
const MODEL_CHOICE_SCHEMA: Schema = {
  type: "object", additionalProperties: false, required: ["provider", "model"],
  properties: { provider: { type: "string", minLength: 1 }, model: { type: "string", minLength: 1 }, effort: nullableString },
};
const STAGE_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "id", "order", "runs", "role"],
  properties: {
    kind: { type: "string", enum: ["stage"] },
    id: { type: "string", minLength: 1 },
    title: { type: "string", minLength: 1 },
    order: { type: "number" },
    phase: nullableString,
    runs: { type: "string", enum: [...STAGE_RUNS] },
    role: { type: "string" },
    gate: { anyOf: [{ type: "null" }, { type: "string", enum: [...GATES] }] },
    reviews: { type: "boolean" },
    tools: { type: ["array", "null"], items: { type: "string" } },
    schema: nullableString,
    model: {
      anyOf: [
        { type: "null" },
        {
          type: "object", additionalProperties: false, required: ["provider", "model"],
          properties: { provider: { type: "string", minLength: 1 }, model: { type: "string", minLength: 1 }, effort: nullableString },
        },
      ],
    },
    fast_model: { anyOf: [{ type: "null" }, MODEL_CHOICE_SCHEMA] },
    on_pass: nullableString,
    on_fail: nullableString,
    sampling: { anyOf: [{ type: "null" }, SAMPLING_SCHEMA] },
    max_output_tokens: { anyOf: [{ type: "null" }, { type: "integer", minimum: 1 }] },
    max_turns: { anyOf: [{ type: "null" }, { type: "integer", minimum: 1 }] },
    request_extra: { anyOf: [{ type: "null" }, { type: "object" }] },
    loop: { type: "string", minLength: 1 },
    inputs: { type: "object", additionalProperties: { type: "string" } },
    returns: { type: "object", additionalProperties: { type: "object" } },
    edge: { type: "string", enum: ["child", "async"] },
    collect: { type: "string", minLength: 1 },
    fan_out: {
      type: "object", additionalProperties: false, required: ["per", "cap"],
      properties: {
        per: { type: "string", enum: ["entities", "to_change", "controls"] }, roles: { type: "array", items: { type: "string", minLength: 1 } },
        cap: { type: "integer", minimum: 1 }, question: { type: "string", minLength: 1 },
      },
    },
    probe: { anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, properties: { plan_gate: { type: "string" } } }] },
    profile: {
      type: "object", additionalProperties: false, required: ["sources"],
      properties: {
        sources: { anyOf: [{ type: "string", enum: ["all"] }, { type: "array", items: { type: "string", minLength: 1 } }] },
        pivots: { type: "array", items: { type: "string", minLength: 1 } },
      },
    },
    compare: {
      type: "object", additionalProperties: false, required: ["rules", "declared"],
      properties: { rules: { type: "array" }, declared: { type: "boolean" }, variant: { type: "string", minLength: 1, maxLength: 64 } },
    },
    criterion: { type: "object", additionalProperties: false, required: ["controls"], properties: { controls: { type: "string", minLength: 1 }, baseline: { type: "string", minLength: 1 }, closure: { type: "boolean", enum: [true] } } },
    match: { type: "object", additionalProperties: false, required: ["registry"], properties: { registry: { type: "string", minLength: 1 } } },
    compute: { type: "object", additionalProperties: false, required: ["pivot"], properties: { pivot: { type: "string", minLength: 1 } } },
    intake: { type: "object", additionalProperties: false, required: ["register", "rows"], properties: { register: { type: "string", minLength: 1 }, rows: { type: "string", minLength: 1 } } },
    product: { type: "string", enum: [...STAGE_PRODUCTS] },
    // checked by routesOf, so each refusal has its sentence
    routes: {},
    variant: { type: "string", minLength: 1, maxLength: 64 },
    // checked by metricSpecsProblem, so each refusal has its sentence
    metrics: {},
    // checked by gateOf, so each refusal has its sentence
    signers: { type: "object" },
    decision: { type: "object" },
  },
};

type Body = {
  id: string; title?: string; order: number; phase?: string | null; runs: StageDef["runs"]; role: string; gate?: StageDef["gate"]; reviews?: boolean;
  tools?: string[] | null; schema?: string | null; model?: { provider: string; model: string; effort?: string | null } | null; on_pass?: string | null; on_fail?: string | null;
  sampling?: Sampling | null; max_output_tokens?: number | null; max_turns?: number | null; request_extra?: RequestExtra | null;
  fast_model?: { provider: string; model: string; effort?: string | null } | null;
  loop?: string; inputs?: Record<string, string>; returns?: Record<string, Record<string, Json>>;
  edge?: "child" | "async"; collect?: string; fan_out?: { per: "entities" | "to_change" | "controls"; roles?: string[]; cap: number; question?: string };
  probe?: { plan_gate?: string } | null;
  profile?: { sources?: string[] | "all"; pivots?: string[] }; compare?: { rules?: unknown; declared?: boolean; variant?: string }; criterion?: { controls?: string; baseline?: string; closure?: boolean }; match?: { registry?: string }; compute?: { pivot?: string }; intake?: IntakeSpec; product?: (typeof STAGE_PRODUCTS)[number];
  signers?: Record<string, Json>; decision?: Record<string, Json>; routes?: Json; variant?: string; metrics?: Json;
};

/** Why a stage of an improve role cannot run as it says, or null: Select, Probe and Adopt are code or a person's; Propose, Compose and Reflect an agent; Judge either code or an agent. */
function improveRunsProblem(b: Body): string | null {
  if (!isImproveRole(b.role)) return null;
  if (b.role === "select" || b.role === "probe" || b.role === "adopt") {
    if ((b.runs !== "script" && b.runs !== "human") || b.model != null) return `a stage of role ${b.role} runs a script or a person, with no model`;
  } else if (b.role === "judge") {
    if (b.runs !== "script" && b.runs !== "agent") return "a stage of role judge runs a script or an agent";
  } else if (b.runs !== "agent") return `a stage of role ${b.role} runs an agent`;
  return null;
}

/** Why a stage of role loose-ends (CTI flow, task 3) cannot run as it says, or null: a script (the best ranked are followed) or an agent (a pick among the candidates), never a person; no gate; no tool (it runs no lookup); an agent has an output schema, a script has no model or schema. */
function looseEndsRunsProblem(b: Body): string | null {
  if (b.role !== "loose-ends") return null;
  if (b.runs !== "script" && b.runs !== "agent") return "a stage of role loose-ends runs a script (the best ranked) or an agent (a pick), never a person or a loop";
  if (b.gate != null) return "a loose-ends stage has no gate";
  if ((b.tools ?? []).length > 0) return "a stage of role loose-ends has no tools: it runs no lookup";
  if (b.runs === "script") return b.model != null || b.fast_model != null || b.schema != null ? "a loose-ends stage that runs a script has no model or schema" : null;
  return b.schema == null ? "a loose-ends stage that runs an agent needs an output schema: schema: loose-ends-output" : null;
}

/** Why a stage of role validate (CTI flow, task 5) cannot run as it says, or null: code only, after a publication, and nothing is sent back from it. */
function validateStageProblem(b: Body): string | null {
  if (b.role !== "validate") return null;
  if (b.runs !== "script") return "a stage of role validate runs a script: no model reads or judges what it checks";
  if (b.gate != null) return "a validate stage has no gate";
  if ((b.tools ?? []).length > 0 || b.model != null || b.fast_model != null || b.schema != null || b.reviews === true) return "a stage of role validate has no tools, model, schema or reviews";
  return b.on_fail != null ? "a validate stage has no on_fail: nothing is sent back, and nothing published again, after a publication" : null;
}

/** The code stages of a matter's custody (slice 24): the preservation and the intake of exhibits. */
const EVIDENCE_ROLES: readonly string[] = ["acquire", "intake", "execute"];
/** The sentence a profile stage without what it profiles gets. */
const PROFILE_NEEDS = "a profile stage says what it profiles: profile: { sources: [source ids] or all }";
const COMPARE_NEEDS = "a compare stage says what it compares: compare: { rules: [...], declared: true or false }";

/** Why a stage of role profile or compare, or one carrying their fields or product, cannot run as it says; null when it can (or has none of them). */
function profileCompareProblem(b: Body): string | null {
  if (b.profile !== undefined && b.role !== "profile") return "only a profile stage has profile";
  if (b.compare !== undefined && b.role !== "compare") return "only a compare stage has compare";
  if (b.criterion !== undefined && b.role !== "criterion") return "only a criterion stage has criterion";
  if (b.match !== undefined && b.role !== "match") return "only a match stage has match";
  if (b.compute !== undefined && b.role !== "compute") return "only a compute stage has compute";
  if (b.intake !== undefined && b.role !== "intake") return "only an intake stage has intake";
  if (b.product !== undefined && b.role !== "assemble") return "only an assemble stage has product";
  if (b.routes !== undefined && b.product !== "triage-note") return "only a triage-note stage has routes";
  if ((b.variant !== undefined || b.metrics !== undefined) && b.product !== "status-report") return "only a status-report stage has variant and metrics";
  if (b.product === "status-report") {
    if (b.variant !== undefined && !(ST_VARIANTS as readonly string[]).includes(b.variant)) return `a status-report stage's variant is one of ${ST_VARIANTS.join(", ")}`;
    const why = metricSpecsProblem(b.metrics);
    if (why !== null) return why;
  }
  if (b.role !== "profile" && b.role !== "compare" && b.role !== "criterion" && b.role !== "match" && b.role !== "compute" && !EVIDENCE_ROLES.includes(b.role)) return null;
  // code alone: no model reads what these stages read, and no tool or schema has anything to do
  if (b.runs !== "script" || b.model != null || b.fast_model != null || (b.tools ?? []).length > 0 || b.schema != null) return `a stage of role ${b.role} runs a script, with no model, tools or schema`;
  // slice 24: the stages of a matter's custody are code; the two-person sign-offs they wait for are entries of their own, not an engine gate
  if (EVIDENCE_ROLES.includes(b.role)) {
    if (b.gate != null) return `a stage of role ${b.role} has no gate: the people it waits for sign entries of their own`;
    // slice 25: the execute stage names the seats whose approvals it waits for: one signer from each (each_seat), at least two seat kinds
    if (b.role === "execute" && (b.signers === undefined || b.signers.each_seat !== true)) return "an execute stage names the seats that approve an action, signers: { seats: [...], quorum: <their number>, each_seat: true }";
    if (b.role !== "execute" && b.signers !== undefined) return `a stage of role ${b.role} names no signers`;
    return null;
  }
  if (b.role === "profile") {
    if (b.gate !== "plan") return "a profile stage has gate: plan";
    if (b.profile === undefined || b.profile.sources === undefined || b.profile.sources.length === 0) return PROFILE_NEEDS;
    return null;
  }
  if (b.role === "match") {
    if (b.gate != null) return "a match stage has no gate";
    return b.match === undefined ? "a match stage says which registry it matches against: match: { registry: <exercise-registry id> }" : null;
  }
  if (b.role === "compute") {
    if (b.gate != null) return "a compute stage has no gate";
    return b.compute === undefined ? "a compute stage says which pivot it counts: compute: { pivot: <pivot id> }" : null;
  }
  if (b.role === "criterion") {
    if (b.gate != null) return "a criterion stage has no gate";
    return b.criterion === undefined ? "a criterion stage says which controls it tests: criterion: { controls: <controls id> }" : null;
  }
  if (b.gate != null) return "a compare stage has no gate";
  if (b.compare === undefined) return COMPARE_NEEDS;
  const rules = compareRulesProblem(b.compare.rules, COMPARE_STAGE_KINDS);
  return rules === null ? null : `compare.rules: ${rules}`;
}

const unknownKey = (what: string, o: Record<string, Json>, keys: readonly string[]): string | null => {
  const k = Object.keys(o).find((x) => !keys.includes(x));
  return k === undefined ? null : `${what} has an unknown key "${k}"`;
};
const idProblem = (what: string, id: Json | undefined): string | null =>
  typeof id === "string" && ID_PATTERN.test(id) ? null : `the ${what} ${JSON.stringify(id ?? null)} does not match ${ID_PATTERN.source}`;

const ROUTES_NEEDS = "a triage-note stage names where each route goes: routes: { <route>: [seat kinds] } for every one of the seven routes";

/** A triage-note stage's routes (slice 18): every one of the seven, each 0 to 4 seat kinds; or why they cannot be used. */
function routesOf(raw: Json | undefined): Record<Route, string[]> | string {
  if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw)) return ROUTES_NEEDS;
  const unknown = Object.keys(raw).find((k) => !(ROUTES as readonly string[]).includes(k));
  if (unknown !== undefined) return `routes: "${unknown}" is not a route (${ROUTES.join(", ")})`;
  const out: Partial<Record<Route, string[]>> = {};
  for (const route of ROUTES) {
    if (!Object.hasOwn(raw, route)) return `routes: the route "${route}" is missing: name every one of the seven routes`;
    const seats = raw[route];
    if (!Array.isArray(seats) || seats.length > 4) return `routes: "${route}" names 0 to 4 seat kinds`;
    for (const k of seats) {
      const bad = idProblem("seat kind", k);
      if (bad !== null) return `routes: ${bad}`;
    }
    out[route] = [...(seats as string[])];
  }
  return out as Record<Route, string[]>;
}

/** The options of a decision gate, or why they cannot be offered. */
function optionsOf(raw: Json | undefined): DecisionOption[] | string {
  const n = `from ${DECISION_LIMITS.options_min} to ${DECISION_LIMITS.options_max}`;
  if (!Array.isArray(raw) || raw.length < DECISION_LIMITS.options_min || raw.length > DECISION_LIMITS.options_max) return `a decision gate offers ${n} options`;
  const out: DecisionOption[] = [];
  for (const o of raw) {
    if (o === null || typeof o !== "object" || Array.isArray(o)) return "each option is a mapping of id, title, conditions and expiry";
    const bad = idProblem("option id", o.id);
    if (bad !== null) return bad;
    const extra = unknownKey(`option ${o.id as string}`, o, ["id", "title", "conditions", "expiry"]);
    if (extra !== null) return extra;
    if (typeof o.title !== "string" || o.title.trim() === "") return `option ${o.id as string} has no title`;
    if (!(OPTION_CONDITIONS as readonly Json[]).includes(o.conditions ?? null)) return `option ${o.id as string}: conditions is ${OPTION_CONDITIONS.slice(0, -1).join(", ")} or ${OPTION_CONDITIONS.at(-1)}`;
    if (!(OPTION_EXPIRY as readonly Json[]).includes(o.expiry ?? null)) return `option ${o.id as string}: expiry is ${OPTION_EXPIRY.join(" or ")}`;
    if (out.some((x) => x.id === o.id)) return `duplicate option id ${o.id as string}`;
    out.push({ id: o.id as string, title: o.title, conditions: o.conditions as DecisionOption["conditions"], expiry: o.expiry as DecisionOption["expiry"] });
  }
  return out;
}

/**
 * A stage's gate signers and decision options, or why they cannot be used. Whether each seat is a seat kind is the org's to say, when a run
 * starts; here a seat is only an id.
 */
function gateOf(b: Body): { signers?: Signers; decision?: StageDecision } | string {
  const out: { signers?: Signers; decision?: StageDecision } = {};
  if (b.signers !== undefined) {
    if (b.gate === "adopt") return "the adopt gate takes no signers in this slice";
    if (b.gate !== "plan" && b.gate !== "publish" && !(b.role === "execute" && b.gate == null)) return "only a plan or publish gate names signers";
    const extra = unknownKey("signers", b.signers, ["seats", "quorum", "sod", "each_seat"]);
    if (extra !== null) return extra;
    const seats = b.signers.seats;
    if (!Array.isArray(seats) || seats.length === 0) return "signers: seats names at least one seat kind";
    for (const k of seats) {
      const bad = idProblem("seat kind", k);
      if (bad !== null) return `signers: ${bad}`;
    }
    const problem = signersProblem("signers", b.signers, null);
    if (problem !== null) return problem;
    const quorum = (b.signers.quorum as number | undefined) ?? 1;
    out.signers = { seats: [...(seats as string[])], quorum, sod: [...((b.signers.sod ?? []) as Signers["sod"])], ...(b.signers.each_seat === true ? { each_seat: true as const } : {}) };
  }
  if (b.decision !== undefined) {
    if (b.gate !== "publish") return "only a publish gate offers options";
    const extra = unknownKey("decision", b.decision, ["variant", "options"]);
    if (extra !== null) return extra;
    const variant = b.decision.variant;
    if (!(DR_VARIANTS as readonly Json[]).includes(variant ?? null)) return `decision: variant is one of ${DR_VARIANTS.join(", ")}`;
    const options = optionsOf(b.decision.options);
    if (typeof options === "string") return `decision: ${options}`;
    out.decision = { variant: variant as StageDecision["variant"], options };
  }
  return out;
}

/** A sub-loop stage's returns, or why they cannot be used. */
function returnsOf(raw: Record<string, Record<string, Json>>): Record<string, ReturnSpec> | string {
  const out: Record<string, ReturnSpec> = {};
  for (const [name, r] of Object.entries(raw)) {
    const keys = Object.keys(r);
    if (r.as === "cards" && keys.every((k) => k === "as")) out[name] = { as: "cards" };
    else if (r.as === "draft_section" && keys.every((k) => k === "as" || k === "section")) {
      if (typeof r.section !== "string" || !(SECTIONS as readonly string[]).includes(r.section)) return `returns.${name}: section ${JSON.stringify(r.section ?? null)} is not one of ${SECTIONS.join(", ")}`;
      out[name] = { as: "draft_section", section: r.section as Section };
    } else return `returns.${name}: must be { as: cards } or { as: draft_section, section: <one of ${SECTIONS.join(", ")}> }`;
  }
  return out;
}

/** A judge stage is shown the known answers, so it may have no tool. */
export const JUDGE_HAS_NO_TOOLS = "a judge stage has no tools: it is shown the known answers, and nothing it is shown may reach a later stage";

/** One stage from a parsed body: what toStage did, without the registry. `trusted` is whether the bytes came from a trusted root or the content store. */
export function stageFrom(body: Record<string, Json>, hash: string, title: string, trusted: boolean): StageManifest | string {
  if (!trusted) return "a stage manifest is accepted only from a trusted root";
  const errors = validate(STAGE_SCHEMA, body as Json);
  if (errors.length > 0) return describeErrors(errors);
  const b = body as unknown as Body;
  if (!(ROLES as readonly string[]).includes(b.role)) return `role "${b.role}" is not one of ${ROLES.join(", ")}`;
  let subloop: SubloopSpec | null = null;
  if (b.runs === "loop") {
    if (b.role !== "subloop") return "a stage that runs a loop has role subloop";
    if (b.model != null || b.fast_model != null || (b.tools ?? []).length > 0 || b.schema != null) return "a stage that runs a loop has no model, tools or schema";
    if (b.collect !== undefined) {
      // a stage that only collects what an async stage started: nothing of its own to run
      if (b.loop !== undefined || b.inputs !== undefined || b.edge !== undefined || b.fan_out !== undefined) return "a collect stage names the async stage it collects and what comes back: it has no loop, inputs, edge or fan_out of its own";
      if (b.returns === undefined) return "a collect stage says what comes back: returns";
      const returns = returnsOf(b.returns);
      if (typeof returns === "string") return returns;
      subloop = { loop: "", inputs: {}, returns, collect: b.collect };
    } else {
      if (b.loop === undefined || b.inputs === undefined || (b.returns === undefined && b.edge !== "async")) return "a stage that runs a loop needs loop, inputs and returns";
      for (const [name, sel] of Object.entries(b.inputs)) {
        if (!Object.hasOwn(INPUT_SELECTORS, sel)) return `inputs.${name}: ${JSON.stringify(sel)} is not one of ${Object.keys(INPUT_SELECTORS).join(", ")}`;
      }
      if (b.fan_out !== undefined && b.edge !== "async") return "only an async stage has fan_out: edge: async";
      if (b.edge === "async" && Object.keys(b.returns ?? {}).length > 0) return "an async stage returns nothing: the collect stage that collects it says what comes back";
      const returns = returnsOf(b.returns ?? {});
      if (typeof returns === "string") return returns;
      subloop = { loop: b.loop, inputs: { ...b.inputs } as Record<string, InputSelector>, returns };
      if (b.edge === "async") subloop.edge = "async";
      if (b.fan_out !== undefined) {
        const f = b.fan_out;
        if (f.roles !== undefined && f.per !== "entities") return "fan_out roles are for per: entities";
        if (f.roles !== undefined) {
          const bad = f.roles.find((r) => !(ENTITY_ROLES as readonly string[]).includes(r));
          if (bad !== undefined) return `fan_out roles: "${bad}" is not one of ${ENTITY_ROLES.join(", ")}`;
        }
        subloop.fan_out = { per: f.per, ...(f.roles === undefined ? {} : { roles: [...f.roles] }), cap: f.cap, ...(f.question === undefined ? {} : { question: f.question }) };
      }
    }
  } else {
    if (b.role === "subloop") return "a stage of role subloop runs a loop";
    if (b.loop !== undefined || b.inputs !== undefined || b.returns !== undefined) return "only a stage that runs a loop has loop, inputs or returns";
    if (b.edge !== undefined || b.collect !== undefined || b.fan_out !== undefined) return "only a stage that runs a loop has edge, collect or fan_out";
  }
  let probe: { plan_gate: "accept" } | null = null;
  if (b.role === "probe") {
    if (b.probe == null || b.probe.plan_gate === undefined) return "a probe stage says how its children's plan gate is passed: probe: { plan_gate: accept }";
    if (b.probe.plan_gate !== "accept") return "a probe's plan gate is accept in this version";
    probe = { plan_gate: "accept" };
  } else if (b.probe != null) return "only a probe stage has probe";
  if (b.gate === "adopt" && b.role !== "adopt") return "only an adopt stage has gate adopt";
  if (b.role === "adopt" && b.gate !== "adopt") return "an adopt stage has gate: adopt";
  const runsProblem = improveRunsProblem(b) ?? looseEndsRunsProblem(b) ?? validateStageProblem(b) ?? profileCompareProblem(b);
  if (runsProblem !== null) return runsProblem;
  const gate = gateOf(b);
  if (typeof gate === "string") return gate;
  let routes: Record<Route, string[]> | null = null;
  if (b.product === "triage-note") {
    const made = routesOf(b.routes);
    if (typeof made === "string") return made;
    routes = made;
  }
  const tools = b.tools ?? [];
  // the Judge is shown the known answers: a tool would let it write them where a later stage's pack reads (a question, a note, memory)
  if (b.role === "judge" && tools.length > 0) return JUDGE_HAS_NO_TOOLS;
  if (b.role === "propose") {
    const other = tools.find((t) => !(PROPOSE_TOOL_NAMES as readonly string[]).includes(t));
    if (other !== undefined) return `"${other}" is not one of a propose stage's tools: ${PROPOSE_TOOL_NAMES.join(", ")}`;
  } else {
    const builders = tools.find((t) => (BUILDER_TOOL_NAMES as readonly string[]).includes(t));
    if (builders !== undefined) return `"${builders}" is the loop builder's, not a stage's`;
    const unknown = tools.find((t) => !(STAGE_TOOL_NAMES as readonly string[]).includes(t));
    if (unknown !== undefined) return `tool "${unknown}" is not in the fixed tool list`;
  }
  const model = b.model == null ? null : { provider: b.model.provider, model: b.model.model, effort: b.model.effort ?? null };
  if (b.runs === "agent" && model === null) return "a stage that runs an agent needs a model";
  if (b.request_extra !== undefined && b.request_extra !== null) {
    const problem = requestExtraProblem(b.request_extra);
    if (problem !== null) return problem;
  }
  const stage: StageManifest = {
    id: b.id, title: b.title ?? title, phase: b.phase ?? null, runs: b.runs, gate: b.gate ?? null, reviews: b.reviews ?? false, model,
    hash, order: b.order, role: b.role as Role, tools: tools as ToolName[], schema: b.schema ?? null, on_pass: b.on_pass ?? null, on_fail: b.on_fail ?? null,
    sampling: b.sampling ?? null, max_output_tokens: b.max_output_tokens ?? null, max_turns: b.max_turns ?? null,
    request_extra: b.request_extra ?? null,
    fast_model: b.fast_model == null ? null : { provider: b.fast_model.provider, model: b.fast_model.model, effort: b.fast_model.effort ?? null },
  };
  if (subloop !== null) stage.subloop = subloop;
  if (probe !== null) stage.probe = probe;
  // each only when written, so a stage manifest of today is the object it was
  if (b.profile !== undefined) stage.profile = { sources: b.profile.sources === "all" ? "all" : [...b.profile.sources!], ...(b.profile.pivots === undefined ? {} : { pivots: [...b.profile.pivots] }) };
  if (b.compare !== undefined) {
    const rules = (b.compare.rules as CompareRule[]).map((r) => ({ ...r }));
    stage.compare = { rules, declared: b.compare.declared!, ...(b.compare.variant === undefined ? {} : { variant: b.compare.variant }) };
  }
  if (b.criterion !== undefined) stage.criterion = { controls: b.criterion.controls!, ...(b.criterion.baseline === undefined ? {} : { baseline: b.criterion.baseline }), ...(b.criterion.closure === true ? { closure: true as const } : {}) };
  if (b.match !== undefined) stage.match = { registry: b.match.registry! };
  if (b.compute !== undefined) stage.compute = { pivot: b.compute.pivot! };
  if (b.intake !== undefined) stage.intake = { register: b.intake.register, rows: b.intake.rows };
  if (b.product !== undefined) stage.product = b.product;
  if (routes !== null) stage.routes = routes;
  if (b.product === "status-report") {
    stage.variant = (b.variant ?? "posture") as StVariant;
    stage.metrics = (b.metrics as unknown as MetricSpec[]).map((m) => ({ id: m.id, definition: m.definition, from: { ...m.from }, ...(m.members === undefined ? {} : { members: m.members }) }));
  }
  if (gate.signers !== undefined) stage.signers = gate.signers;
  if (gate.decision !== undefined) stage.decision = gate.decision;
  return stage;
}

/** One manifest as a stage, or the reason it cannot be used. */
function toStage(m: LoadedManifest, registry: Registry): StageManifest | string {
  return stageFrom(m.body, m.hash, m.title, registry.rootOf(m.path)?.trusted === true);
}

/** Why a decision gate and the decision record it decides are not paired in these stages; null when they are, or when there is neither. */
function decisionPairProblem(stages: readonly StageManifest[]): string | null {
  const decide = stages.find((s) => s.gate === "publish" && s.decision !== undefined);
  const record = stages.find((s) => s.role === "assemble" && s.product === "decision-record");
  if (decide !== undefined && record === undefined) return `the decision gate "${decide.id}" needs an assemble stage with product: decision-record`;
  if (record !== undefined && decide === undefined) return `the assemble stage "${record.id}" makes a decision record, which needs a publish gate with decision options`;
  return null;
}

/** Today's rules, loosened for a loop: at most one stage per gate; a review stage is needed only when there is a publish gate. */
export function pipelineProblem(stages: StageManifest[]): string | null {
  if (stages.length === 0) return "a loop has no stage";
  const byId = new Map(stages.map((s) => [s.id, s]));
  for (const s of stages) {
    for (const edge of ["on_pass", "on_fail"] as const) {
      if (s[edge] !== null && !byId.has(s[edge]!)) return `stage "${s.id}": ${edge} names "${s[edge]}", which is not a stage of this loop`;
    }
  }
  // a run starts at the first stage listed, the loop's entry
  const entry = stages[0]!;
  const reached = new Set<string>([entry.id]);
  const todo = [entry];
  while (todo.length > 0) {
    const s = todo.pop()!;
    for (const to of [s.on_pass, s.on_fail]) if (to !== null && !reached.has(to)) { reached.add(to); todo.push(byId.get(to)!); }
  }
  const unreached = stages.find((s) => !reached.has(s.id));
  if (unreached !== undefined) return `stage "${unreached.id}" is not reached from the entry "${entry.id}"`;
  for (const start of stages) {
    const walked = [start.id];
    for (let at = start.on_pass; at !== null; at = byId.get(at)!.on_pass) {
      walked.push(at);
      if (at === start.id) return `on_pass cycle: ${walked.join(" > ")}`;
      if (walked.indexOf(at) !== walked.length - 1) break;
    }
  }
  // CTI flow, task 3: a loose-ends stage sends the run back to Plan (a new plan and its gate), so it comes after a plan stage and names one as its on_fail
  for (const [i, s] of stages.entries()) {
    if (s.role !== "loose-ends") continue;
    if (!stages.slice(0, i).some((x) => x.role === "plan")) return `the loose-ends stage "${s.id}" needs a plan stage before it`;
    const back = s.on_fail === null ? undefined : byId.get(s.on_fail);
    if (back === undefined || back.role !== "plan") return `the loose-ends stage "${s.id}" sends its work back to a plan stage: its on_fail must name one, not ${JSON.stringify(s.on_fail)}`;
  }
  // CTI flow, task 5: validate checks what a publication left, so it comes after the publish gate, once
  const validating = stages.map((s, i) => ({ s, i })).filter((x) => x.s.role === "validate");
  if (validating.length > 1) return `a loop has at most one validate stage; there are ${validating.length}`;
  if (validating.length === 1 && !stages.slice(0, validating[0]!.i).some((x) => x.gate === "publish")) return `the validate stage "${validating[0]!.s.id}" needs a publish gate before it: with nothing published there is nothing to validate`;
  for (const gate of GATES) {
    const n = stages.filter((s) => s.gate === gate).length;
    if (n > 1) return `there may be at most one stage for gate ${gate}; there are ${n}`;
  }
  const at = stages.findIndex((s) => s.gate === "publish");
  if (at >= 0) {
    const reviewing = stages.map((s, i) => ({ s, i })).filter((x) => x.s.reviews);
    if (reviewing.length === 0) return "a publish gate needs a review stage before it; no stage has reviews: true";
    const late = reviewing.find((x) => x.i > at);
    if (late !== undefined) return `the publish stage "${stages[at]!.id}" comes before the review stage "${late.s.id}"`;
  }
  return decisionPairProblem(stages);
}

/** Why these stages are not an improve loop's; null when they are, or when none of them has an improve role. */
export function improveProblem(stages: readonly StageManifest[]): string | null {
  if (!stages.some((s) => isImproveRole(s.role))) return null;
  const other = stages.find((s) => !isImproveRole(s.role));
  if (other !== undefined) return `an improve loop has only the seven improve roles; stage "${other.id}" has role ${other.role}`;
  const ROLE_LIST = "an improve loop has one stage of each of select, propose, probe, compose, judge, reflect and adopt";
  const byRole = new Map<string, StageManifest>();
  for (const role of IMPROVE_ROLES) {
    const of = stages.filter((s) => s.role === role);
    if (of.length === 0) return `${ROLE_LIST}; it has no ${role}`;
    if (of.length > 1) return `${ROLE_LIST}; it has ${of.length === 2 ? "two" : of.length} ${role}`;
    byRole.set(role, of[0]!);
  }
  const inOrder = stages[0]!.role === "select" && IMPROVE_ROLES.every((role, i) => byRole.get(role)!.on_pass === (i + 1 < IMPROVE_ROLES.length ? byRole.get(IMPROVE_ROLES[i + 1]!)!.id : null));
  if (!inOrder) return "an improve loop runs select, propose, probe, compose, judge, reflect, adopt in that order";
  const failing = stages.find((s) => s.on_fail !== null);
  if (failing !== undefined) return `an improve loop has no on_fail; stage "${failing.id}" has one`;
  const reviewing = stages.find((s) => s.reviews);
  if (reviewing !== undefined) return `an improve loop has no review stage; stage "${reviewing.id}" has reviews: true`;
  const gated = stages.find((s) => s.gate === "plan" || s.gate === "publish");
  if (gated !== undefined) return `an improve loop has no plan or publish gate; stage "${gated.id}" has gate ${gated.gate}`;
  return null;
}

/**
 * The pipeline from every `stage` manifest of the registry. A manifest that cannot be used is left out with a problem; the pipeline is
 * null, with a problem saying why, when what is left does not make a whole pipeline.
 */
export function loadPipeline(registry: Registry): { pipeline: Pipeline | null; problems: string[] } {
  const problems: string[] = [];
  const stages: StageManifest[] = [];
  for (const m of registry.all("stage")) {
    const made = toStage(m, registry);
    if (typeof made === "string") problems.push(`stage "${m.id}" (${m.path}): ${made}`);
    else stages.push(made);
  }
  stages.sort((a, b) => a.order - b.order);
  const refuse = (why: string): { pipeline: null; problems: string[] } => ({ pipeline: null, problems: [...problems, why] });

  if (stages.length === 0) return refuse("no stage manifest could be used: there is no stage");
  for (let i = 1; i < stages.length; i++) {
    if (stages[i]!.order === stages[i - 1]!.order) return refuse(`stages "${stages[i - 1]!.id}" and "${stages[i]!.id}" share order ${stages[i]!.order}`);
  }
  const ids = new Set(stages.map((s) => s.id));
  for (const s of stages) {
    for (const edge of ["on_pass", "on_fail"] as const) {
      if (s[edge] !== null && !ids.has(s[edge]!)) return refuse(`stage "${s.id}": ${edge} names "${s[edge]}", which is not a stage`);
    }
  }
  for (const start of stages) {
    const walked = [start.id];
    for (let at = start.on_pass; at !== null; at = stages.find((x) => x.id === at)!.on_pass) {
      walked.push(at);
      if (at === start.id) return refuse(`on_pass cycle: ${walked.join(" > ")}`);
      if (walked.indexOf(at) !== walked.length - 1) break; // a cycle that does not return to start is reported from its own members
    }
  }
  // the default pipeline is an investigation: one plan gate and one publish gate, and no adopt gate (that is the improve loop's alone)
  for (const gate of GATES) {
    const n = stages.filter((s) => s.gate === gate).length;
    const want = gate === "adopt" ? 0 : 1;
    if (n !== want) return refuse(`there must be ${want === 1 ? "exactly one stage" : "no stage"} for gate ${gate}; there are ${n}`);
  }
  const reviewing = stages.filter((s) => s.reviews);
  if (reviewing.length === 0) return refuse("no stage has reviews: true; there must be at least one review stage");
  const publish = stages.find((s) => s.gate === "publish")!;
  const late = reviewing.find((s) => s.order > publish.order);
  if (late !== undefined) return refuse(`the publish stage "${publish.id}" comes before the review stage "${late.id}"`);
  const pair = decisionPairProblem(stages);
  if (pair !== null) return refuse(pair);

  return { pipeline: { id: "default", hash: legacyHash(stages), stages }, problems };
}

export interface CheckManifest {
  id: string; title: string; order: number; hash: string; path: string; script: string; runner: "bun" | "exec"; timeout_ms: number;
  /** False for a check whose failure is noted rather than sent back; true unless the manifest says `blocking: false`. */
  blocking: boolean;
  /** True for a check only a loop whose flow.checks lists it runs (CTI flow, task 4); written only then. */
  opt_in?: true;
}

const CHECK_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "id", "order", "script", "runner", "timeout_ms"],
  properties: {
    kind: { type: "string", enum: ["check"] },
    id: { type: "string", minLength: 1 },
    title: { type: "string", minLength: 1 },
    order: { type: "number" },
    script: { type: "string", minLength: 1 },
    runner: { type: "string", enum: ["bun", "exec"] },
    timeout_ms: { type: "number" },
    blocking: { type: "boolean" },
    opt_in: { type: "boolean" },
  },
};

/** The checks a registry holds that may run: from trusted roots only, each with a script that is a plain file inside its own folder. Others are left out with a problem. */
export function loadChecks(registry: Registry): { checks: CheckManifest[]; problems: string[]; broken: { id: string; problem: string }[];
  /** Checks with `opt_in: true`: run only by a loop whose flow.checks lists them (CTI flow, task 4). */
  opt_in: CheckManifest[] } {
  const problems: string[] = [];
  const checks: CheckManifest[] = [];
  /** Checks a trusted root declares that cannot run: the Checks stage does not pass while any is here. No absolute path is named. */
  const broken: { id: string; problem: string }[] = [];
  for (const m of registry.all("check")) {
    const root = registry.rootOf(m.path);
    if (root?.trusted !== true) { problems.push(`check ${m.id} is in a root that is not trusted for scripts; it will not run`); continue; }
    const bad = (problem: string): void => { problems.push(`check ${m.id}: ${problem}`); broken.push({ id: m.id, problem }); };
    const errors = validate(CHECK_SCHEMA, m.body as Json);
    if (errors.length > 0) { problems.push(`check ${m.id} (${m.path}): ${describeErrors(errors)}`); broken.push({ id: m.id, problem: describeErrors(errors) }); continue; }
    const b = m.body as unknown as { script: string; order: number; runner: "bun" | "exec"; timeout_ms: number; title?: string; blocking?: boolean; opt_in?: boolean };
    if (!(b.timeout_ms > 0) || !Number.isFinite(b.timeout_ms)) { bad("timeout_ms must be a positive number"); continue; }
    const plain = b.script === basename(b.script) && b.script !== "." && b.script !== ".." && !isAbsolute(b.script) && !/[\\/]/.test(b.script);
    if (!plain) { bad(`script "${b.script}" must be a plain file name in the manifest's folder`); continue; }
    const file = join(dirname(m.path), b.script);
    if (!staysInside(root.path, file)) { bad(`script "${b.script}" is outside the module root`); continue; }
    if (!existsSync(file) || !statSync(file).isFile()) { bad(`script "${b.script}" is missing`); continue; }
    checks.push({ id: m.id, title: b.title ?? m.title, order: b.order, hash: m.hash, path: m.path, script: b.script, runner: b.runner, timeout_ms: b.timeout_ms, blocking: b.blocking !== false, ...(b.opt_in === true ? { opt_in: true as const } : {}) });
  }
  // a check manifest in a trusted root that the registry itself refused (its id is taken, its body is invalid) is broken too, recognised by its
  // parsed kind. A file that cannot be parsed at all counts when its folder holds another check manifest, so an unreadable check cannot drop out.
  const checkDirs = new Set(registry.all("check").map((m) => dirname(m.path)));
  const unparsed: { p: (typeof registry.problems)[number]; text: string | null }[] = [];
  const idsBroken = new Set(broken.map((x) => x.id));
  for (const p of registry.problems) {
    if (registry.rootOf(p.path)?.trusted !== true) continue;
    let bytes: Uint8Array;
    try { bytes = readFileSync(p.path); } catch { continue; }
    const what = `${relative(p.root, p.path)}: ${p.error.split(p.root).join("")}`;
    let parsed: ReturnType<typeof parseManifestFile>;
    try {
      parsed = parseManifestFile(p.path, bytes);
    } catch {
      unparsed.push({ p, text: new TextDecoder().decode(bytes) });
      continue;
    }
    if (parsed.kind !== "check") continue;
    checkDirs.add(dirname(p.path));
    const id = typeof parsed.body.id === "string" && parsed.body.id !== "" ? parsed.body.id : basename(p.path).replace(/\.[^.]*$/, "");
    if (idsBroken.has(id)) continue;
    idsBroken.add(id);
    broken.push({ id, problem: what });
  }
  for (const { p, text } of unparsed) {
    if (!checkDirs.has(dirname(p.path))) continue;
    const id = /^id:\s*["']?([^"'\s]+)/m.exec(text ?? "")?.[1] ?? basename(p.path).replace(/\.[^.]*$/, "");
    if (idsBroken.has(id)) continue;
    idsBroken.add(id);
    broken.push({ id, problem: `${relative(p.root, p.path)}: ${p.error.split(p.root).join("")}` });
  }
  checks.sort((a, b) => a.order - b.order);
  return { checks: checks.filter((c) => c.opt_in !== true), problems, broken, opt_in: checks.filter((c) => c.opt_in === true) };
}
