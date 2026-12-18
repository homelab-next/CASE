// A loop: a pipeline named by a manifest, with where each of its stages' components comes from, and its two hashes.
import { registryProblem } from "../core/match";
import { DEFAULT_FLOW_CEILING, flowEdges, flowProblem } from "../core/flow";
import type { FlowCeiling, FlowCtx, FlowDecl, FlowGroup, FlowLock } from "../core/flow";
import { compartmentsProblem, COMPARTMENTS, MAX_COMPARTMENTS } from "../core/compartments";
import type { Compartment } from "../core/compartments";
import { readFileSync } from "node:fs";
import type { Json } from "../core/canonical";
import { canonical, isPlainObject } from "../core/canonical";
import { readingOver } from "../core/blobs";
import type { BlobStore } from "../core/blobs";
import { sha256Hex } from "../core/hash";
import type { Schema } from "../core/schema";
import { validate } from "../core/schema";
import type { Marking } from "../core/types";
import { handoffProblem } from "../core/handoff";
import { deadlineProblem } from "../core/deadline";
import type { DeadlineDecl } from "../core/deadline";
import { triggerProblem } from "../core/trigger";
import type { TriggerDecl } from "../core/trigger";
import type { HandoffDecl } from "../core/handoff";
import { CASE_TYPE_ID } from "../core/state/memory";
import { laneSetOf, LANESET_ID } from "../core/laneset";
import type { LaneSet } from "../core/laneset";
import { loadProfile } from "../agents/context";
import type { Profile } from "../agents/context";
import { REGISTER_LIMITS, REGISTERS, registerDeclShapeProblem, registersProblem } from "../core/registerguards";
import type { RegisterDecl, RegisterName } from "../core/registerguards";
import { baselineProblem, controlsProblem } from "../core/criterion";
import { loadRoles } from "../reference/roles";
import { describeErrors, parseManifestFile } from "../modules/manifests";
import type { LoadedManifest } from "../modules/manifests";
import type { Registry } from "../modules/registry";
import { CHECK_SCRIPT, ComponentError, ItemComponents, MEMORY_SOURCE, manifestFromBytes, memoryManifest, parseSource, resolveComponent, rootRelative, scriptManifest } from "./components";
import type { Components, ResolveContext, ResolvedItem, SourceSpec } from "./components";
import { IMPROVE_ROLES, improveProblem, INPUT_SELECTORS, legacyHash, loadChecks, loadPipeline, pipelineProblem, stageFrom } from "./manifests";
import type { Pipeline, StageManifest } from "./manifests";

export const DEFAULT_LOOP = "investigation";
export const LOCK_FORMAT = 1;

export interface LoopInput { type: "question" | "observables" | "window" | "cards" | "findings" | "product"; required: boolean }
export interface LoopOutput { from: "product" | "findings" | "cards.kept" }
export interface LoopManifest {
  id: string; title: string; about: string; version: number; hash: string; path: string | null; root: string | null; implicit: boolean;
  profile: string; entry: string; stages: (string | Record<string, Json>)[]; inputs: Record<string, LoopInput>; outputs: Record<string, LoopOutput>;
  components: Record<string, Record<string, SourceSpec>>; // stage (or "*") → "kind:id" → source
  uses: { playbooks: string[]; pivots: string[]; sources: string[] };
  /** The case type a case made on this loop takes when the person names none; null when the loop names none. */
  case_type: string | null;
  /** The lane set this loop's cases start from (the id of a `laneset` file); written only when the manifest has the key, so a loop without one is as it was. */
  laneset?: string;
  /** Whether this loop's cases are the triage queue's, and the pivot its plan must run; written only when the manifest has the key (see isQueueLoop, planFirstOf). */
  queue?: boolean;
  plan_runs_first?: string;
  /** The handoffs this loop declares, written only when the manifest has the key. */
  handoffs?: HandoffDecl[];
  /** The triggers this loop declares, written only when the manifest has the key. */
  triggers?: TriggerDecl[];
  /** The deadlines this loop declares, written only when the manifest has the key. */
  deadlines?: DeadlineDecl[];
  /** The register clauses this loop declares: the publish gate options that write a register entry; written only when the manifest has the key. */
  registers?: RegisterDecl[];
  /** The registers this loop reads: each run binds a snapshot of their active entries at its start; written only when the manifest has the key. */
  register_reads?: RegisterName[];
  /** The compartment labels every case made on this loop carries at least (a default; a case may carry more); written only when the manifest has the key. Labels only. */
  compartments?: Compartment[];
  /** `required` when each case on this loop signs a scope record at its plan gate before any lookup runs; written only when the manifest has the key. */
  scope?: "required";
  /** The flow this loop declares (CTI flow, task 1): caps, route-backs, pack mode, persona and skill lists, optional stages; written only when the manifest has the key. */
  flow?: FlowDecl;
}
export interface LoopLock {
  format: 1; loop: string; version: number; title: string; about: string; hash: string; legacy_hash: string | null;
  manifest: { path: string | null; hash: string }; profile: string; entry: string; items: ResolvedItem[]; subloops: { stage: string; loop: string; hash: string }[];
  /** The triggers the manifest declares, for verify to recompute a firing from the case's own blobs; written only when there are some. */
  triggers?: TriggerDecl[];
  /** The deadlines and the handoffs a lapse of each fires, for verify to recompute a clock from the case's own blobs; written only when there are deadlines. */
  deadlines?: DeadlineDecl[];
  deadline_handoffs?: { id: string; deadline: string }[];
  /** The register clauses the manifest declares, for verify to recompute a request from the case's own blobs; written only when there are some. */
  registers?: RegisterDecl[];
  /** The registers the manifest reads, for verify to hold a run's bound snapshot to the store; written only when there are some. */
  register_reads?: RegisterName[];
  /** The manifest's `scope: required`, for the runner and verify to know from the case's own blobs; written only when there is one. */
  scope?: "required";
  /** The manifest's flow and every edge the loop can take with its cap group, for verify to hold a ledger to the bound version's caps; written only when the manifest has a flow. */
  flow?: FlowLock;
  /** CTI flow, task 5: the id of the loop's validate stage, for verify to hold a run to its record; written only when there is one. */
  validate?: string;
  /** CTI flow, task 5: the id of the feedback stage of a loop with flow.lessons structured, for verify to judge its lessons call; written only then. */
  lessons_stage?: string;
  /** The ids of the research stages of a loop with flow.research planned, for verify to hold each pass to its accepted steps; written only then. */
  research_stages?: string[];
}
/** The lock's names of the stages verify judges by role, each only where the loop has one (CTI flow, task 5). */
function partsOfStages(stages: readonly StageManifest[], flow: FlowDecl | undefined): Pick<LoopLock, "validate" | "lessons_stage" | "research_stages"> {
  const validate = stages.find((s) => s.role === "validate")?.id;
  const lessons = flow?.lessons === undefined ? undefined : stages.find((s) => s.role === "feedback")?.id;
  return {
    ...(validate === undefined ? {} : { validate }), ...(lessons === undefined ? {} : { lessons_stage: lessons }),
    ...(flow?.research === undefined ? {} : { research_stages: stages.filter((s) => s.role === "research").map((s) => s.id) }),
  };
}
/** What the engine reads of a flow while it runs: the caps and edges, and the pack mode and allow-lists only where declared (a flow without them has the runtime it had). */
function runtimeFlow(caps: FlowDecl["caps"], edges: Record<string, FlowGroup | null>, decl: FlowDecl): NonNullable<Pipeline["flow"]> {
  return { caps: caps ?? {}, edges, ...(decl.pack === undefined ? {} : { pack: decl.pack }), ...(decl.personas === undefined ? {} : { personas: [...decl.personas] }), ...(decl.skills === undefined ? {} : { skills: [...decl.skills] }), ...(decl.optional === undefined ? {} : { optional: [...decl.optional] }), ...(decl.routes_back === undefined ? {} : { routes_back: { ...decl.routes_back } }), ...(decl.lessons === undefined ? {} : { lessons: decl.lessons }), ...(decl.sections === undefined ? {} : { sections: { required: [...decl.sections.required], optional: [...decl.sections.optional] } }), ...(decl.research === undefined ? {} : { research: decl.research }), ...(decl.drafting === undefined ? {} : { drafting: decl.drafting }), ...(decl.empty_lookups === undefined ? {} : { empty_lookups: decl.empty_lookups }), ...(decl.revisions === undefined ? {} : { revisions: decl.revisions }), ...(decl.audit === undefined ? {} : { audit: decl.audit }), ...(decl.section_caps === undefined ? {} : { section_caps: { ...decl.section_caps } }), ...(decl.review_calls === undefined ? {} : { review_calls: decl.review_calls }) };
}
export interface ResolvedLoop { manifest: LoopManifest; pipeline: Pipeline; profile: Profile; components: Components; lock: LoopLock }
export interface LoopCaps { max_depth: number; max_children: number;
  /** The person-owned ceilings of a flow's integer caps (`loops.flow_ceiling`); the defaults when not given. */
  flow_ceiling?: FlowCeiling;
  /** The most items a fan-out may declare a cap of (`loops.max_fan_out`); 16 when not given. */
  max_fan_out?: number }
export const DEFAULT_MAX_FAN_OUT = 16;
export interface LoopCatalog {
  /** Every loop manifest and the implicit one, by id with `<`: resolved, or with the problems that stop it. */
  list(): { id: string; manifest: LoopManifest | null; loop: ResolvedLoop | null; problems: string[] }[];
  current(id: string): ResolvedLoop | null;
  problems(id: string): string[];
  /**
   * The loop a lock describes, built from the content store alone; the reason when a hash it names is not there. With `over` (a probe child's
   * staging store), every hash is read from it first, then from the content store; nothing is put in either.
   */
  fromLock(lock: LoopLock, over?: BlobStore): ResolvedLoop | string;
  /** The lock a blob holds; null when it is not one. */
  readLock(bytes: Uint8Array): LoopLock | null;
  /**
   * The version of loop `id` whose pipeline hash is `hash`: the current one when it is that one, else the one the workbench chain recorded
   * (loop.recorded), rebuilt from its lock and the content store; the reason when neither is here.
   */
  atHash(id: string, hash: string): ResolvedLoop | string;
}

/** True for a loop one of whose stages has an improve role. */
export const isImproveLoop = (loop: Pick<ResolvedLoop, "pipeline">): boolean => loop.pipeline.stages.some((s) => (IMPROVE_ROLES as readonly string[]).includes(s.role));

/** The note an implicit loop carries: it is usable, and says where it came from. */
export const IMPLICIT_NOTE = "no loop manifest: every stage manifest is the investigation loop";
const INPUT_TYPES = ["question", "observables", "window", "cards", "findings", "product"] as const;
const OUTPUT_FROM = ["product", "findings", "cards.kept"] as const;
const IMPLICIT_IO: Pick<LoopManifest, "inputs" | "outputs"> = {
  inputs: { question: { type: "question", required: true }, observables: { type: "observables", required: true }, window: { type: "window", required: true } },
  outputs: { product: { from: "product" }, findings: { from: "findings" }, cards: { from: "cards.kept" } },
};
const lt = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const strList: Schema = { type: "array", items: { type: "string", minLength: 1 } };

const LOOP_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "id", "title", "version", "profile", "entry", "stages"],
  properties: {
    kind: { type: "string", enum: ["loop"] },
    id: { type: "string", minLength: 1 },
    title: { type: "string", minLength: 1 },
    about: { type: "string" },
    version: { type: "integer", minimum: 1 },
    profile: { type: "string", minLength: 1 },
    entry: { type: "string", minLength: 1 },
    stages: { type: "array", minItems: 1, items: { anyOf: [{ type: "string", minLength: 1 }, { type: "object" }] } },
    inputs: {
      type: "object",
      additionalProperties: { type: "object", additionalProperties: false, required: ["type"], properties: { type: { type: "string", enum: [...INPUT_TYPES] }, required: { type: "boolean" } } },
    },
    outputs: { type: "object", additionalProperties: { type: "object", additionalProperties: false, required: ["from"], properties: { from: { type: "string", enum: [...OUTPUT_FROM] } } } },
    components: { type: "object", additionalProperties: { type: "object" } },
    uses: { type: "object", additionalProperties: false, properties: { playbooks: strList, pivots: strList, sources: strList } },
    case_type: { type: "string", pattern: CASE_TYPE_ID.source },
    // a lane set: a component of the loop, so it is in the loop's lock and hash
    laneset: { type: "string", pattern: LANESET_ID.source },
    // this loop's cases are the rows of the triage queue; and the pivot a plan of it must run
    queue: { type: "boolean" },
    plan_runs_first: { type: "string", minLength: 1 },
    // checked by handoffProblem, so each refusal has its sentence
    handoffs: { type: "array", items: { type: "object" } },
    // checked by triggerProblem, so each refusal has its sentence
    triggers: { type: "array", items: { type: "object" } },
    // checked by deadlineProblem
    deadlines: { type: "array", items: { type: "object" } },
    // checked by registersProblem
    registers: { type: "array", items: { type: "object" } },
    register_reads: { type: "array", maxItems: 2, items: { type: "string", enum: [...REGISTERS] } },
    // Checked by compartmentsProblem as well (sorted, each once)
    compartments: { type: "array", minItems: 1, maxItems: MAX_COMPARTMENTS, items: { type: "string", enum: [...COMPARTMENTS] } },
    // The plan gate signs a scope record, and no lookup runs before it
    scope: { type: "string", enum: ["required"] },
    // CTI flow, task 1: checked by flowProblem, so each refusal has its sentence
    flow: {},
  },
};

/** What loop files written before `queue` and `plan_runs_first` were held to, by their names: read for a file that does not say. */
const BEFORE_THE_FIELDS: Record<string, { queue: boolean; plan_runs_first: string }> = {
  "intake-triage": { queue: true, plan_runs_first: "alert_to_details" },
  "intake-triage-flow": { queue: false, plan_runs_first: "alert_to_details" },
};
const before = (id: string): { queue: boolean; plan_runs_first: string } | null => (Object.hasOwn(BEFORE_THE_FIELDS, id) ? BEFORE_THE_FIELDS[id]! : null);
/** Whether a loop's cases are rows of the triage queue. */
export const isQueueLoop = (m: Pick<LoopManifest, "id" | "queue">): boolean => m.queue ?? before(m.id)?.queue ?? false;
/** The pivot a plan of this loop must run, or null. */
export const planFirstOf = (m: Pick<LoopManifest, "id" | "plan_runs_first">): string | null => m.plan_runs_first ?? before(m.id)?.plan_runs_first ?? null;

/** An inline stage: a stage body without kind, validated as a stage manifest is; its hash is that of its canonical body. */
function inlineStage(body: Record<string, Json>): StageManifest | string {
  if (body.kind !== undefined && body.kind !== "stage") return "an inline stage is a stage body without kind";
  const made = stageFrom({ ...body, kind: "stage" }, sha256Hex(canonical(body)), typeof body.id === "string" ? body.id : "", true);
  if (typeof made === "string") return made;
  made.inline = true;
  return made;
}
const stageIdOf = (s: string | Record<string, Json>): string => (typeof s === "string" ? s : String(s.id));

/**
 * `flow`: what a loop's flow block is checked against (the ceilings, the registry's personas and skills, the stages named by file). Without it the block is checked for its shape only,
 * which is what a loop rebuilt from its lock is (its limits were met when it was first resolved).
 */
export function parseLoop(m: LoadedManifest, flow?: FlowCtx): LoopManifest | string {
  const errors = validate(LOOP_SCHEMA, m.body as Json);
  if (errors.length > 0) return describeErrors(errors);
  const b = m.body as unknown as {
    id: string; title: string; about?: string; version: number; profile: string; entry: string; stages: (string | Record<string, Json>)[];
    inputs?: Record<string, { type: LoopInput["type"]; required?: boolean }>; outputs?: Record<string, LoopOutput>; components?: Record<string, Record<string, Json>>;
    uses?: { playbooks?: string[]; pivots?: string[]; sources?: string[] }; case_type?: string; laneset?: string; queue?: boolean; plan_runs_first?: string; handoffs?: unknown[]; triggers?: unknown[]; deadlines?: unknown[]; registers?: unknown[]; register_reads?: RegisterName[]; compartments?: Compartment[]; scope?: "required"; flow?: unknown;
  };
  if (b.compartments !== undefined) { const why = compartmentsProblem(b.compartments); if (why !== null) return `the loop's ${why}`; }
  const ids: string[] = [];
  for (const s of b.stages) {
    if (typeof s !== "string") {
      const made = inlineStage(s);
      if (typeof made === "string") return `stage ${typeof s.id === "string" ? `"${s.id}"` : `${ids.length + 1}`}: ${made}`;
    }
    const id = stageIdOf(s);
    if (ids.includes(id)) return `stage "${id}" is listed twice`;
    ids.push(id);
  }
  if (!ids.includes(b.entry)) return `entry "${b.entry}" is not a stage of this loop`;
  if (ids[0] !== b.entry) return `the entry "${b.entry}" must be the first stage listed`;
  let declared: FlowDecl | undefined;
  if (Object.hasOwn(b, "flow")) {
    // an inline stage knows its own role; a stage named by file is looked up by the caller
    const inline = new Map(b.stages.flatMap((s) => (typeof s === "string" ? [] : [[String(s.id), { role: typeof s.role === "string" ? s.role : "", on_fail: typeof s.on_fail === "string" ? s.on_fail : null }] as const])));
    const ctx: FlowCtx = { ...flow, ...(flow?.stage === undefined ? {} : { stage: (id: string) => inline.get(id) ?? flow.stage!(id) }) };
    const checked = flowProblem(b.flow, ids, b.entry, ctx);
    if (typeof checked === "string") return checked;
    declared = checked.flow;
  }
  const components: Record<string, Record<string, SourceSpec>> = {};
  for (const [stage, raw] of Object.entries(b.components ?? {})) {
    if (stage !== "*" && !ids.includes(stage)) return `components: "${stage}" is not a stage of this loop`;
    components[stage] = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!/^[^:\s]+:[^:\s]+$/.test(k)) return `components.${stage}: "${k}" is not kind:id`;
      const spec = parseSource(v);
      if (spec === null) return `components.${stage}.${k}: a source is root, { pinned: <sha256> }, { loop-output: <loop>.<output> } or { memory: <store>/<selector> }`;
      components[stage]![k] = spec;
    }
  }
  const inputs: Record<string, LoopInput> = {};
  for (const [k, v] of Object.entries(b.inputs ?? {})) inputs[k] = { type: v.type, required: v.required ?? true };
  const handoffs: HandoffDecl[] = [];
  for (const raw of b.handoffs ?? []) {
    const bad = handoffProblem(raw, null);
    if (bad !== null) return bad;
    const decl = raw as HandoffDecl;
    if (handoffs.some((x) => x.id === decl.id)) return `handoff "${decl.id}" is declared twice`;
    handoffs.push(JSON.parse(JSON.stringify(decl)) as HandoffDecl);
  }
  const triggers: TriggerDecl[] = [];
  for (const raw of b.triggers ?? []) {
    const bad = triggerProblem(raw);
    if (bad !== null) return bad;
    const decl = raw as TriggerDecl;
    if (triggers.some((x) => x.id === decl.id)) return `trigger "${decl.id}" is declared twice`;
    triggers.push(JSON.parse(JSON.stringify(decl)) as TriggerDecl);
  }
  const deadlines: DeadlineDecl[] = [];
  for (const raw of b.deadlines ?? []) {
    const bad = deadlineProblem(raw);
    if (bad !== null) return bad;
    const decl = raw as DeadlineDecl;
    if (deadlines.some((x) => x.id === decl.id)) return `deadline "${decl.id}" is declared twice`;
    if (typeof decl.starts === "object" && !ids.includes(decl.starts.signed)) return `deadline "${decl.id}": "${decl.starts.signed}" is not a stage of this loop`;
    deadlines.push(JSON.parse(JSON.stringify(decl)) as DeadlineDecl);
  }
  const registers: RegisterDecl[] = [];
  for (const raw of b.registers ?? []) {
    const bad = registerDeclShapeProblem(raw);
    if (bad !== null) return bad;
    const decl = raw as RegisterDecl;
    if (registers.some((x) => x.id === decl.id)) return `registers clause "${decl.id}" is declared twice`;
    registers.push(JSON.parse(JSON.stringify(decl)) as RegisterDecl);
  }
  if (registers.length > REGISTER_LIMITS.decls) return `a loop declares at most ${REGISTER_LIMITS.decls} registers clauses`;
  for (const h of handoffs) {
    if (h.on_deadline !== undefined && !deadlines.some((d) => d.id === h.on_deadline)) return `handoff "${h.id}": on_deadline names "${h.on_deadline}", which is no deadline of this loop`;
  }
  for (const d of deadlines) {
    if (d.on_lapse === undefined) continue;
    const h = handoffs.find((x) => x.id === d.on_lapse);
    if (h === undefined) return `deadline "${d.id}": on_lapse names "${d.on_lapse}", which is no handoff of this loop`;
    if (h.on_deadline !== d.id) return `deadline "${d.id}": on_lapse names "${d.on_lapse}", which is not fired by this deadline`;
  }
  return {
    id: b.id, title: b.title, about: b.about ?? "", version: b.version, hash: m.hash, path: m.root === "" ? null : rootRelative(m.root, m.path), root: m.root === "" ? null : m.root,
    implicit: false, profile: b.profile, entry: b.entry, stages: b.stages, inputs, outputs: { ...(b.outputs ?? {}) }, components,
    uses: { playbooks: [...(b.uses?.playbooks ?? [])], pivots: [...(b.uses?.pivots ?? [])], sources: [...(b.uses?.sources ?? [])] }, case_type: b.case_type ?? null,
    ...(b.laneset === undefined ? {} : { laneset: b.laneset }),
    ...(b.queue === undefined ? {} : { queue: b.queue }),
    ...(b.plan_runs_first === undefined ? {} : { plan_runs_first: b.plan_runs_first }),
    ...(handoffs.length === 0 ? {} : { handoffs }),
    ...(triggers.length === 0 ? {} : { triggers }),
    ...(deadlines.length === 0 ? {} : { deadlines }),
    ...(registers.length === 0 ? {} : { registers }),
    ...((b.register_reads ?? []).length === 0 ? {} : { register_reads: [...b.register_reads!] }),
    ...(b.compartments === undefined ? {} : { compartments: [...b.compartments] }),
    ...(b.scope === undefined ? {} : { scope: b.scope }),
    ...(declared === undefined ? {} : { flow: declared }),
  };
}

/** What one memory item of a loop's lock reads: the stage, the component, the store and its selector. */
export interface MemoryUse { stage: string; component: string; store: "shared" | "case"; selector: string }
/** The memory a loop's stages read, from its lock: one per memory item, sorted by stage then component with `<`. */
export function memoryUses(lock: Pick<LoopLock, "items">): MemoryUse[] {
  const out: MemoryUse[] = [];
  for (const i of lock.items) {
    if (i.source !== "memory" || typeof i.memory !== "string" || !MEMORY_SOURCE.test(i.memory)) continue;
    const slash = i.memory.indexOf("/");
    out.push({ stage: i.stage, component: i.id, store: i.memory.slice(0, slash) === "case" ? "case" : "shared", selector: i.memory.slice(slash + 1) });
  }
  return out.sort((a, b) => lt(a.stage, b.stage) || lt(a.component, b.component));
}

/** The version-2 hash of "How the hard questions are answered". */
export function loopHash(parts: { loop: string; manifest: string; entry: string; stages: [string, string][]; components: [string, string, string, string, string][]; subloops: [string, string, string][] }): string {
  const components = [...parts.components].sort((a, b) => lt(a[0], b[0]) || lt(a[1], b[1]) || lt(a[2], b[2]));
  return sha256Hex(canonical({ v: 2, loop: parts.loop, manifest: parts.manifest, entry: parts.entry, stages: parts.stages, components, subloops: parts.subloops } as unknown as Json));
}

const byItem = (a: ResolvedItem, b: ResolvedItem): number => lt(a.stage, b.stage) || lt(a.kind, b.kind) || lt(a.id, b.id);

/** The kinds of file a staged candidate changes that no loop resolves as a component: they are named in a staged lock as items of source "staged". */
export const STAGED_ITEM_KINDS: readonly string[] = ["source", "playbook"];

/** The hash of a staged version: the loop's own hash and every staged file (kind, id, path, bytes' hash), sorted. */
function stagedHash(core: string, staged: readonly ResolvedItem[]): string {
  const files = staged.map((i): [string, string, string, string] => [i.kind, i.id, i.path ?? "", i.hash]).sort((a, b) => lt(a[0], b[0]) || lt(a[1], b[1]) || lt(a[2], b[2]));
  return sha256Hex(canonical({ v: "staged", core, files } as unknown as Json));
}

/** The hash of a lock's own content, as loopHash computes it; a staged lock's hash also covers the staged files it names. */
function hashOfLock(lock: Pick<LoopLock, "loop" | "manifest" | "entry" | "items" | "subloops">, stages: StageManifest[]): string {
  const core = loopHash({
    loop: lock.loop, manifest: lock.manifest.hash, entry: lock.entry, stages: stages.map((s): [string, string] => [s.id, s.hash]),
    components: lock.items.filter((i) => i.kind !== "stage" && i.source !== "staged").map((i): [string, string, string, string, string] => [i.stage, i.kind, i.id, i.source, i.hash]),
    subloops: lock.subloops.map((x): [string, string, string] => [x.stage, x.loop, x.hash]),
  });
  const staged = lock.items.filter((i) => i.source === "staged");
  return staged.length === 0 ? core : stagedHash(core, staged);
}

/**
 * A loop's lock with the files of a candidate no component names (a source's field notes, a playbook's steps) as items of source "staged", and
 * its hash over them too; the lock itself when there are none. The version a probe child binds is then the whole change, and Adopt compares it.
 */
export function stagedLock(lock: LoopLock, staged: readonly ResolvedItem[]): LoopLock {
  if (lock.items.some((i) => i.source === "staged")) throw new Error("the lock is staged already");
  if (staged.length === 0) return lock;
  const items = [...lock.items, ...staged.map((i) => ({ ...i, stage: "*", source: "staged" as const }))].sort(byItem);
  return { ...lock, items, hash: stagedHash(lock.hash, items.filter((i) => i.source === "staged")) };
}

/** True when a lock names staged files: it is a candidate's, bound only by a probe child, over its improve case's staging store. */
export const isStagedLock = (lock: Pick<LoopLock, "items">): boolean => lock.items.some((i) => i.source === "staged");

/** A profile from its manifest, by the context's own reader (which reads a registry; this one holds the one manifest). */
function profileFrom(m: LoadedManifest): Profile {
  const one = { get: (kind: string, id: string) => (kind === "profile" && id === m.id ? m : null), rootOf: () => ({ path: m.root, trusted: true, credentials: [] }) };
  return loadProfile(one as unknown as Registry, m.id);
}

/** The profile's entry for your agent, which no loop stage runs: its components are listed under this name. */
export const AGENT_ENTRY = "agent";
/** The schema every check is given: a checks stage's component. */
const PRODUCT_SCHEMA = "product";

/** A profile entry's components, as kind and id: its persona, procedure, skills, references and gate guides. */
function entryComponents(entry: Profile["stages"][string]): [string, string][] {
  const out: [string, string][] = [["persona", entry.persona]];
  if (entry.procedure !== null) out.push(["procedure", entry.procedure]);
  for (const id of entry.skills) out.push(["skill", id]);
  for (const id of entry.references) out.push(["reference", id]);
  for (const id of entry.gates) out.push(["gate", id]);
  return out;
}

/** The components a stage has, as kind and id: its profile entry's, its schema, and a checks stage's checks with their scripts and the product schema they are given. */
function componentsOf(stage: StageManifest, profile: Profile, checks: readonly string[]): [string, string][] {
  const out: [string, string][] = [];
  const entry = stage.runs === "loop" || !Object.hasOwn(profile.stages, stage.id) ? null : profile.stages[stage.id]!;
  if (entry !== null) out.push(...entryComponents(entry));
  if (stage.schema !== null) out.push(["schema", stage.schema]);
  if (stage.role === "match" && stage.match !== undefined) out.push(["exercise-registry", stage.match.registry]);
  if (stage.role === "criterion" && stage.criterion !== undefined) out.push(["controls", stage.criterion.controls], ...(stage.criterion.baseline === undefined ? [] : [["baseline", stage.criterion.baseline] as [string, string]]));
  if (stage.role === "checks") {
    for (const id of checks) out.push(["check", id], [CHECK_SCRIPT, id]);
    out.push(["schema", PRODUCT_SCHEMA]);
  }
  return out;
}
const profileComponents = (profile: Profile): [string, string][] => [
  ["rules", profile.rules], ...(profile.framework === null ? [] : [["framework", profile.framework] as [string, string]]),
  ...(profile.standard === null ? [] : [["standard", profile.standard] as [string, string]]),
];

interface Slot { id: string; manifest: LoopManifest | null; m: LoadedManifest | null; problems: string[]; loop: ResolvedLoop | null; done: boolean }

export function loadLoops(registry: Registry, ctx: ResolveContext, caps: LoopCaps): LoopCatalog {
  const slots = new Map<string, Slot>();
  const slot = (id: string): Slot => {
    let s = slots.get(id);
    if (s === undefined) { s = { id, manifest: null, m: null, problems: [], loop: null, done: false }; slots.set(id, s); }
    return s;
  };
  const loaded = registry.all("loop");
  // a flow block is held to the person's ceilings and to what the registry has: its personas and skills, and the stages a loop names by file
  const flowCtx: FlowCtx = {
    ceiling: caps.flow_ceiling ?? DEFAULT_FLOW_CEILING,
    has: (kind, id) => registry.get(kind, id) !== null,
    stage: (id) => {
      const body = registry.get("stage", id)?.body;
      return body === undefined ? null : { role: typeof body.role === "string" ? body.role : "", on_fail: typeof body.on_fail === "string" ? body.on_fail : null };
    },
  };
  const textOf = (m: LoadedManifest): string | undefined => { try { return readFileSync(m.path, "utf8"); } catch { return undefined; } };
  for (const m of loaded) {
    const s = slot(m.id);
    s.m = m;
    const parsed = parseLoop(m, { ...flowCtx, ...(textOf(m) === undefined ? {} : { text: textOf(m)! }) });
    if (typeof parsed === "string") { s.problems.push(`${rootRelative(m.root, m.path)}: ${parsed}`); s.done = true; }
    else s.manifest = parsed;
  }
  // a loop file the registry refused is listed with its reason
  let refused = 0;
  for (const p of registry.problems) {
    let parsed: ReturnType<typeof parseManifestFile>;
    try { parsed = parseManifestFile(p.path, readFileSync(p.path)); } catch { continue; }
    if (parsed.kind !== "loop") continue;
    refused++;
    const id = typeof parsed.body.id === "string" && parsed.body.id !== "" ? parsed.body.id : rootRelative(p.root, p.path);
    const s = slot(id);
    s.problems.push(`${rootRelative(p.root, p.path)}: ${p.error.split(p.root).join("")}`);
    if (s.manifest === null) s.done = true;
  }
  const implicit = loaded.length === 0 && refused === 0 && registry.all("stage").length > 0;
  if (implicit) {
    const s = slot(DEFAULT_LOOP);
    s.manifest = {
      id: DEFAULT_LOOP, title: "Investigation", about: "", version: 1, hash: sha256Hex(canonical({ implicit: DEFAULT_LOOP })), path: null, root: null, implicit: true,
      profile: DEFAULT_LOOP, entry: "", stages: [], ...IMPLICIT_IO, components: {}, uses: { playbooks: [], pivots: [], sources: [] }, case_type: null,
    };
    s.problems.push(IMPLICIT_NOTE);
  }

  const foundChecks = loadChecks(registry);
  const checkIds = foundChecks.checks.map((c) => c.id);
  const trustedStage = (m: LoadedManifest): boolean => registry.rootOf(m.path)?.trusted === true;
  /** The loop a stage of a parsed loop runs, from its inline body or its stage manifest. */
  const childOf = (s: string | Record<string, Json>): string | null => {
    const body = typeof s === "string" ? registry.get("stage", s)?.body ?? null : s;
    return body !== null && body.runs === "loop" && typeof body.loop === "string" ? body.loop : null;
  };
  const children = (id: string): string[] => {
    const man = slots.get(id)?.manifest ?? null;
    return man === null ? [] : man.stages.map(childOf).filter((c): c is string => c !== null);
  };
  /** A path back to `id` through the loops its stages run, or null. */
  const cycleFrom = (id: string): string[] | null => {
    const seen = new Set<string>();
    const walk = (at: string, path: string[]): string[] | null => {
      for (const c of children(at)) {
        if (c === id) return [...path, c];
        if (seen.has(c)) continue;
        seen.add(c);
        const found = walk(c, [...path, c]);
        if (found !== null) return found;
      }
      return null;
    };
    return walk(id, [id]);
  };
  /** The loops a loop's declared handoffs start. */
  const handoffTargets = (id: string): string[] => (slots.get(id)?.manifest?.handoffs ?? []).flatMap((h) => (h.loop === undefined ? [] : [h.loop]));
  /** A path of declared handoffs from `id` back to itself, or null. */
  const handoffCycle = (id: string): string[] | null => {
    const seen = new Set<string>();
    const walk = (at: string, path: string[]): string[] | null => {
      for (const c of handoffTargets(at)) {
        if (c === id) return [...path, c];
        if (seen.has(c)) continue;
        seen.add(c);
        const found = walk(c, [...path, c]);
        if (found !== null) return found;
      }
      return null;
    };
    return walk(id, [id]);
  };
  /** The longest chain of sub-loops from `id`, cycles aside. */
  const longest = (id: string, on: Set<string> = new Set()): string[] => {
    let best = [id];
    on.add(id);
    for (const c of children(id)) {
      if (on.has(c)) continue;
      const down = longest(c, on);
      if (down.length + 1 > best.length) best = [id, ...down];
    }
    on.delete(id);
    return best;
  };

  const resolve = (id: string): Slot => {
    const s = slot(id);
    if (s.done) return s;
    s.done = true; // set first: a loop met again while it resolves is a cycle, already refused below
    if (s.manifest === null) { s.problems.push(`there is no loop "${id}"`); return s; }
    const cycle = cycleFrom(id);
    if (cycle !== null) { s.problems.push(`a loop may not run itself: ${cycle.join(" > ")}`); return s; }
    if (handoffTargets(id).includes(id)) { s.problems.push(`a loop may not hand off to itself: loop "${id}"`); return s; }
    const hcycle = handoffCycle(id);
    if (hcycle !== null) { s.problems.push(`the declared handoffs make a cycle: ${hcycle.join(" > ")}`); return s; }
    const chain = longest(id);
    if (chain.length - 1 > caps.max_depth) {
      s.problems.push(`the chain of sub-loops ${chain.join(" > ")} is ${chain.length - 1} deep; loops.max_depth is ${caps.max_depth}`);
      return s;
    }
    // each sub-loop stage makes at least one child a run
    const subs = children(id).length;
    if (subs > caps.max_children) {
      s.problems.push(`loop "${id}" has ${subs} sub-loop stages; loops.max_children is ${caps.max_children}`);
      return s;
    }
    let made: ResolvedLoop | string[];
    try {
      made = resolveLoop(s.manifest, s.problems);
    } catch (err) {
      made = [`loop "${id}" cannot be resolved: ${err instanceof Error ? err.message : String(err)}`];
    }
    if (Array.isArray(made)) s.problems.push(...made);
    else s.loop = made;
    return s;
  };

  /** The loop resolved, or the problems that stop it; `notes` takes what does not (an implicit loop's left-out stage manifests). */
  const resolveLoop = (man: LoopManifest, notes: string[]): ResolvedLoop | string[] => {
    const problems: string[] = [];
    if (man.case_type !== null && ctx.caseTypes !== undefined && !ctx.caseTypes.includes(man.case_type)) problems.push(`case_type "${man.case_type}" is not a case type here`);
    // the stages, in the order listed
    let stages: StageManifest[] = [];
    const stageItems: { manifest: LoadedManifest | null; item: ResolvedItem; body: Json }[] = [];
    if (man.implicit) {
      const built = loadPipeline(registry);
      if (built.pipeline === null) return built.problems;
      stages = built.pipeline.stages;
      notes.push(...built.problems);
      man.entry = stages[0]!.id;
      man.stages = stages.map((x) => x.id);
    } else {
      for (const raw of man.stages) {
        if (typeof raw !== "string") { stages.push(inlineStage(raw) as StageManifest); continue; }
        const m = registry.get("stage", raw);
        if (m === null) { problems.push(`stage "${raw}" is no stage manifest and no inline stage`); continue; }
        const made = stageFrom(m.body, m.hash, m.title, trustedStage(m));
        if (typeof made === "string") problems.push(`stage "${raw}" (${rootRelative(m.root, m.path)}): ${made}`);
        else stages.push(made);
      }
      if (problems.length > 0) return problems;
      const problem = pipelineProblem(stages);
      if (problem !== null) return [problem];
    }
    const improve = improveProblem(stages);
    if (improve !== null) return [improve];
    for (const [i, st] of stages.entries()) {
      const raw = man.implicit ? st.id : man.stages[i]!;
      if (typeof raw === "string") {
        const m = registry.get("stage", st.id)!;
        stageItems.push({ manifest: m, item: { stage: st.id, kind: "stage", id: st.id, title: st.title, source: "root", hash: st.hash, path: rootRelative(m.root, m.path) }, body: null });
      } else {
        stageItems.push({ manifest: null, item: { stage: st.id, kind: "stage", id: st.id, title: st.title, source: "inline", hash: st.hash, path: null }, body: raw });
      }
    }

    // sub-loops: the child resolves first, and what this stage hands it and takes back must fit it
    const subloops: { stage: string; loop: string; hash: string }[] = [];
    for (const st of stages) {
      if (st.subloop == null) continue;
      if (st.subloop.collect !== undefined) {
        // a collect stage collects an earlier async stage of this loop; what comes back must fit the loop that stage runs
        const at = stages.findIndex((x) => x.id === st.subloop!.collect);
        const src = at < 0 ? null : stages[at]!;
        if (src === null || src.subloop == null || src.subloop.edge !== "async" || at >= stages.indexOf(st)) {
          problems.push(`stage "${st.id}": collect names "${st.subloop.collect}", which is not an earlier stage with edge async`);
          continue;
        }
        const target = slots.has(src.subloop.loop) ? resolve(src.subloop.loop) : null;
        if (target?.loop != null) {
          for (const [name, r] of Object.entries(st.subloop.returns)) {
            if (!Object.hasOwn(target.loop.manifest.outputs, name)) { problems.push(`stage "${st.id}": loop "${src.subloop.loop}" has no output "${name}"`); continue; }
            const from = target.loop.manifest.outputs[name]!.from;
            if (r.as === "draft_section" && from !== "product" && from !== "findings") problems.push(`stage "${st.id}": returns.${name}: a draft section takes a product or findings output, and "${name}" is ${from}`);
          }
        }
        continue;
      }
      const fan = st.subloop.fan_out;
      const most = caps.max_fan_out ?? DEFAULT_MAX_FAN_OUT;
      if (fan !== undefined && fan.cap > most) problems.push(`stage "${st.id}": the fan-out cap ${fan.cap} is over loops.max_fan_out, which is ${most}`);
      if (fan?.per === "controls" && !stages.some((x) => x.role === "criterion")) problems.push(`stage "${st.id}": a fan-out per controls needs a criterion stage in this loop`);
      const child = st.subloop.loop;
      const c = slots.has(child) ? resolve(child) : null;
      if (c === null || c.manifest === null) { problems.push(`stage "${st.id}" runs loop "${child}", which is not a loop here`); continue; }
      if (c.loop === null) { problems.push(`stage "${st.id}": sub-loop "${child}" is not usable: ${c.problems.filter((p) => p !== IMPLICIT_NOTE)[0] ?? "it has problems"}`); continue; }
      const cm = c.loop.manifest;
      for (const [name, input] of Object.entries(cm.inputs)) {
        if (input.required && !Object.hasOwn(st.subloop.inputs, name)) problems.push(`stage "${st.id}": loop "${child}" needs input "${name}"`);
      }
      for (const [name, sel] of Object.entries(st.subloop.inputs)) {
        if (!Object.hasOwn(cm.inputs, name)) { problems.push(`stage "${st.id}": loop "${child}" has no input "${name}"`); continue; }
        const want = cm.inputs[name]!.type;
        if (INPUT_SELECTORS[sel] !== want) problems.push(`stage "${st.id}": input "${name}" is a ${want}, and ${sel} gives a ${INPUT_SELECTORS[sel]}`);
      }
      for (const [name, r] of Object.entries(st.subloop.returns)) {
        if (!Object.hasOwn(cm.outputs, name)) { problems.push(`stage "${st.id}": loop "${child}" has no output "${name}"`); continue; }
        const from = cm.outputs[name]!.from;
        if (r.as === "draft_section" && from !== "product" && from !== "findings") problems.push(`stage "${st.id}": returns.${name}: a draft section takes a product or findings output, and "${name}" is ${from}`);
      }
      subloops.push({ stage: st.id, loop: child, hash: c.loop.pipeline.hash });
    }

    // handoffs: the receiver must be a usable loop that takes what the handoff gives it, and a fan-out stays within the cap
    const most = caps.max_fan_out ?? DEFAULT_MAX_FAN_OUT;
    for (const h of man.handoffs ?? []) {
      if (h.fan_out !== undefined && h.fan_out.cap > most) problems.push(`handoff "${h.id}": the fan-out cap ${h.fan_out.cap} is over loops.max_fan_out, which is ${most}`);
      if (h.fan_out?.per === "controls" && !stages.some((x) => x.role === "criterion")) problems.push(`handoff "${h.id}": a fan-out per controls needs a criterion stage in this loop`);
      if (h.edge === "notify" && h.owner_seat === undefined) problems.push(`handoff "${h.id}": a notify names the seat it tells: owner_seat`);
      if (h.loop === undefined) continue;
      const c = slots.has(h.loop) ? resolve(h.loop) : null;
      if (c === null || c.manifest === null) { problems.push(`handoff "${h.id}" hands off to loop "${h.loop}", which is not a loop here`); continue; }
      if (c.loop === null) { problems.push(`handoff "${h.id}": loop "${h.loop}" is not usable: ${c.problems.filter((p) => p !== IMPLICIT_NOTE)[0] ?? "it has problems"}`); continue; }
      const given = h.inputs ?? {};
      const take = c.loop.manifest.inputs;
      for (const [name, input] of Object.entries(take)) {
        if (input.required && !Object.hasOwn(given, name)) problems.push(`handoff "${h.id}": loop "${h.loop}" needs input "${name}"`);
      }
      for (const [name, sel] of Object.entries(given)) {
        if (!Object.hasOwn(take, name)) { problems.push(`handoff "${h.id}": loop "${h.loop}" has no input "${name}"`); continue; }
        if (!Object.hasOwn(INPUT_SELECTORS, sel)) { problems.push(`handoff "${h.id}": inputs.${name}: ${JSON.stringify(sel)} is not one of ${Object.keys(INPUT_SELECTORS).join(", ")}`); continue; }
        const want = take[name]!.type;
        if (INPUT_SELECTORS[sel as keyof typeof INPUT_SELECTORS] !== want) problems.push(`handoff "${h.id}": input "${name}" is a ${want}, and ${sel} gives a ${INPUT_SELECTORS[sel as keyof typeof INPUT_SELECTORS]}`);
      }
    }

    // registers: each clause names an option of the loop's publish gate that fits its op (an expiry where it needs one)
    if (man.registers !== undefined) {
      const options = stages.find((x) => x.gate === "publish")?.decision?.options ?? null;
      const bad = registersProblem(man.registers, options);
      if (bad !== null) problems.push(bad);
      // a closure's writes are about the items a claim named: a criterion stage that re-tests them, reading the poam register, is what they stand on
      if (man.registers.some((d) => d.subject === "claims")) {
        if (!stages.some((x) => x.role === "criterion" && x.criterion?.closure === true)) problems.push("a registers clause on claims needs a criterion stage with closure: true");
        if (!(man.register_reads ?? []).includes("poam")) problems.push("a registers clause on claims needs register_reads naming poam");
      }
    }

    // the profile, then every component of every stage, each from its source
    const specOf = (stage: string, kind: string, id: string): SourceSpec => man.components[stage]?.[`${kind}:${id}`] ?? "root";
    const resolved: { manifest: LoadedManifest; item: ResolvedItem }[] = [];
    let profile: Profile;
    try {
      const p = resolveComponent(ctx, "*", "profile", man.profile, specOf("*", "profile", man.profile));
      profile = profileFrom(p.manifest);
      resolved.push(p);
    } catch (err) {
      return [...problems, `profile "${man.profile}": ${err instanceof Error ? err.message : String(err)}`];
    }
    const named = new Map<string, Set<string>>([["*", new Set([`profile:${man.profile}`])]]);
    const want: [string, string, string][] = profileComponents(profile).map(([k, i]) => ["*", k, i]);
    // a lane set is a component of the loop, for every stage: it is in the lock and the hash
    if (man.laneset !== undefined) want.push(["*", "laneset", man.laneset]);
    for (const st of stages) {
      if (st.runs === "agent" && !Object.hasOwn(profile.stages, st.id)) problems.push(`stage "${st.id}" runs an agent, and profile "${profile.id}" has no entry for it`);
      // fail closed: a check a trusted root declares that cannot load is never left out of a checks stage; the loop is not usable until it is repaired
      if (st.role === "checks") for (const b of foundChecks.broken) problems.push(`stage "${st.id}": check "${b.id}" cannot be loaded: ${b.problem}`);
      for (const [k, i] of componentsOf(st, profile, [...checkIds, ...(man.flow?.checks ?? [])])) want.push([st.id, k, i]);
    }
    // CTI flow, task 4: the opt-in checks a flow lists must be ones, and need a checks stage to run in
    if (man.flow?.lessons !== undefined && !stages.some((st) => st.role === "feedback" && st.runs === "agent" && st.schema !== null)) problems.push("the loop's flow.lessons is structured, and the loop has no feedback stage that runs an agent with a schema");
    for (const id of man.flow?.checks ?? []) if (!foundChecks.opt_in.some((c) => c.id === id)) problems.push(`the loop's flow.checks names "${id}", which is no opt-in check here`);
    if ((man.flow?.checks ?? []).length > 0 && !stages.some((st) => st.role === "checks")) problems.push("the loop's flow.checks names checks, and the loop has no checks stage");
    // named sections are an assessment's: the loop's assemble stage must be one an agent writes an assessment in
    if (man.flow?.sections !== undefined && stages.some((st) => st.role === "assemble" && (st.product !== undefined || st.runs !== "agent"))) problems.push("the loop's flow.sections names sections of an assessment, and its assemble stage does not have an agent write one");
    // your agent is no stage of the loop, and reads its context through the loop's version as a stage does
    if (Object.hasOwn(profile.stages, AGENT_ENTRY) && !stages.some((st) => st.id === AGENT_ENTRY)) {
      for (const [k, i] of entryComponents(profile.stages[AGENT_ENTRY]!)) want.push([AGENT_ENTRY, k, i]);
    }
    for (const [stage, kind, id] of want) {
      const set = named.get(stage) ?? new Set<string>();
      if (set.has(`${kind}:${id}`)) continue;
      set.add(`${kind}:${id}`);
      named.set(stage, set);
      try {
        resolved.push(resolveComponent(ctx, stage, kind, id, specOf(stage, kind, id)));
      } catch (err) {
        if (!(err instanceof ComponentError)) throw err;
        problems.push(`${stage === "*" ? `profile "${profile.id}"` : `stage "${stage}"`}: ${err.message}`);
      }
    }
    for (const [stage, given] of Object.entries(man.components)) {
      for (const k of Object.keys(given)) if (!(named.get(stage)?.has(k) ?? false)) problems.push(`components.${stage}: "${k}" is not a component of stage ${stage}`);
    }
    // the controls and baseline files a criterion stage tests: each is a usable file, its owner seats the roles index's
    const seats = new Set(loadRoles().roles.map((r) => r.seat));
    for (const r of resolved) {
      const bad = r.manifest.kind === "controls" ? controlsProblem(r.manifest.body, seats) : r.manifest.kind === "baseline" ? baselineProblem(r.manifest.body) : r.manifest.kind === "exercise-registry" ? registryProblem(r.manifest.body) : null;
      if (bad !== null) problems.push(`${r.item.kind} "${r.item.id}": ${bad}`);
    }
    let laneset: LaneSet | undefined;
    for (const r of resolved) {
      if (r.manifest.kind !== "laneset") continue;
      const made = laneSetOf(r.manifest.body);
      if (typeof made === "string") problems.push(`laneset "${r.item.id}": ${made}`);
      else laneset = made;
    }
    if (problems.length > 0) return problems;

    // the bytes of everything the lock names are in the content store
    if (man.path !== null && !ctx.content.has(man.hash)) {
      const m = registry.get("loop", man.id);
      if (m !== null) ctx.content.put(new Uint8Array(readFileSync(m.path)));
    }
    for (const x of stageItems) {
      if (x.manifest !== null && !ctx.content.has(x.item.hash)) ctx.content.put(new Uint8Array(readFileSync(x.manifest.path)));
      if (x.body !== null) ctx.content.put(canonical(x.body));
    }
    const items = [...stageItems.map((x) => x.item), ...resolved.map((r) => r.item)].sort(byItem);
    const legacy = stages.every((x) => x.inline !== true && x.runs !== "loop") ? legacyHash(stages) : null;
    const draft = { loop: man.id, manifest: { path: man.path, hash: man.hash }, entry: man.entry, items, subloops };
    const flowLock: FlowLock | undefined = man.flow === undefined ? undefined : { ...man.flow, edges: flowEdges(stages, man.flow), ...(man.flow.routes_back === undefined ? {} : { review: {
      stages: Object.fromEntries(stages.filter((s) => s.role === "challenge").map((s) => [s.id, s.on_fail])), research: stages.filter((s) => s.role === "research").map((s) => s.id),
    } }) };
    const lock: LoopLock = {
      format: LOCK_FORMAT, loop: man.id, version: man.version, title: man.title, about: man.about, hash: hashOfLock(draft, stages), legacy_hash: legacy,
      manifest: draft.manifest, profile: man.profile, entry: man.entry, items, subloops,
      ...(man.triggers === undefined ? {} : { triggers: man.triggers }),
      ...(man.registers === undefined ? {} : { registers: man.registers }),
      ...(man.register_reads === undefined ? {} : { register_reads: man.register_reads }),
      ...(man.scope === undefined ? {} : { scope: man.scope }),
      ...(flowLock === undefined ? {} : { flow: flowLock }),
      ...partsOfStages(stages, flowLock),
      ...(man.deadlines === undefined ? {} : { deadlines: man.deadlines, deadline_handoffs: (man.handoffs ?? []).flatMap((h) => (h.on_deadline === undefined ? [] : [{ id: h.id, deadline: h.on_deadline }])) }),
    };
    ctx.content.put(canonical(lock as unknown as Json));
    return {
      manifest: man, pipeline: { id: man.id, hash: lock.hash, legacy_hash: legacy, stages, ...(laneset === undefined ? {} : { laneset }), ...(man.registers === undefined ? {} : { registers: man.registers }), ...(man.register_reads === undefined ? {} : { register_reads: man.register_reads }), ...(flowLock === undefined ? {} : { flow: runtimeFlow(flowLock.caps, flowLock.edges, flowLock) }) }, profile, components: ItemComponents.of(resolved), lock,
    };
  };

  for (const id of [...slots.keys()]) resolve(id);
  const ids = [...slots.keys()].sort(lt);

  return {
    list: () => ids.map((id) => { const s = slots.get(id)!; return { id, manifest: s.manifest, loop: s.loop, problems: [...s.problems] }; }),
    current: (id) => slots.get(id)?.loop ?? null,
    problems: (id) => (slots.has(id) ? [...slots.get(id)!.problems] : [`there is no loop "${id}"`]),
    fromLock: (lock, over) => fromLock(ctx, lock, over),
    readLock,
    atHash: (id, hash) => {
      const now = slots.get(id)?.loop ?? null;
      if (now !== null && now.pipeline.hash === hash) return now;
      const recorded = ctx.chain.read().filter((e) => e.type === "loop.recorded" && e.payload.loop === id && e.payload.hash === hash);
      for (const e of recorded.reverse()) {
        if (e.type !== "loop.recorded") continue;
        let lock: LoopLock | null = null;
        try { lock = ctx.content.check(e.payload.lock.blob) === "ok" ? readLock(ctx.content.get(e.payload.lock.blob)) : null; } catch { lock = null; }
        if (lock === null || lock.loop !== id || lock.hash !== hash) continue;
        return fromLock(ctx, lock);
      }
      return `version ${hash.slice(0, 12)} of loop "${id}" is not in this workbench; import its loop file`;
    },
  };
}

class Missing extends Error {}

/** The loop a lock describes, from the content store alone, or read through `over` first. */
function fromLock(ctx: ResolveContext, lock: LoopLock, over?: BlobStore): ResolvedLoop | string {
  // a staged version's files are in its improve case's staging store and nowhere else
  if (over === undefined && isStagedLock(lock)) return `the lock of loop "${lock.loop}" is a staged candidate's; only a probe child binds it`;
  const store = over === undefined ? ctx.content : readingOver(over, ctx.content);
  const bytesOf = (hash: string, what: string): Uint8Array => {
    if (store.check(hash) !== "ok") throw new Missing(`the content store does not hold ${what} (${hash})`);
    return store.get(hash);
  };
  try {
    const stageItem = new Map(lock.items.filter((i) => i.kind === "stage").map((i) => [i.id, i]));
    let man: LoopManifest;
    let listed: (string | Record<string, Json>)[];
    if (lock.manifest.path !== null) {
      const m = manifestFromBytes(bytesOf(lock.manifest.hash, `loop "${lock.loop}"`), { kind: "loop", id: lock.loop, root: "", path: lock.manifest.path });
      const parsed = parseLoop(m);
      if (typeof parsed === "string") return `loop "${lock.loop}" in the content store: ${parsed}`;
      man = { ...parsed, path: lock.manifest.path, root: null };
      listed = parsed.stages;
    } else {
      man = {
        id: lock.loop, title: lock.title, about: lock.about, version: lock.version, hash: lock.manifest.hash, path: null, root: null, implicit: true,
        profile: lock.profile, entry: lock.entry, stages: [], ...IMPLICIT_IO, components: {}, uses: { playbooks: [], pivots: [], sources: [] }, case_type: null,
      };
      listed = [...stageItem.keys()];
    }
    const stages: StageManifest[] = [];
    for (const raw of listed) {
      let made: StageManifest | string;
      if (typeof raw !== "string") made = inlineStage(raw);
      else {
        const item = stageItem.get(raw);
        if (item === undefined || item.path === null) return `the lock names no stage "${raw}"`;
        const m = manifestFromBytes(bytesOf(item.hash, `stage "${raw}"`), { kind: "stage", id: raw, root: "", path: item.path });
        made = stageFrom(m.body, item.hash, m.title, true);
      }
      if (typeof made === "string") return `stage "${stageIdOf(raw)}" in the content store: ${made}`;
      stages.push(made);
    }
    if (lock.manifest.path === null) {
      stages.sort((a, b) => a.order - b.order);
      man.stages = stages.map((s) => s.id);
    }
    const entries: { manifest: LoadedManifest; item: ResolvedItem }[] = [];
    let profile: Profile | null = null;
    for (const item of lock.items) {
      if (item.kind === "stage") continue;
      let m: LoadedManifest;
      if (item.source === "memory") {
        m = memoryManifest(item.id, item.memory!);
        // the item's hash is its selector's: a lock whose selector was changed under its hash is not the loop it names
        if (m.hash !== item.hash) return `the lock of loop "${lock.loop}": ${item.kind} "${item.id}" of stage ${item.stage} does not hash to its memory source`;
      } else if (item.source === "loop-output") {
        const text = new TextDecoder().decode(bytesOf(item.hash, `reference "${item.id}"`));
        const marking: Marking | null = item.origin?.marking ?? null;
        m = { kind: "reference", id: item.id, title: item.title, hash: item.hash, root: "", path: "", dir: "", body: { kind: "reference", id: item.id, title: item.title, marking }, text };
      } else if (item.kind === CHECK_SCRIPT) {
        m = scriptManifest(item.id, bytesOf(item.hash, `the script of check "${item.id}"`), "", item.path ?? "");
      } else {
        m = manifestFromBytes(bytesOf(item.hash, `${item.kind} "${item.id}"`), { kind: item.kind, id: item.id, root: "", path: item.path ?? "" });
      }
      if (item.stage === "*" && item.kind === "profile") profile = profileFrom(m);
      entries.push({ manifest: m, item: { ...item } });
    }
    if (profile === null) return `the lock of loop "${lock.loop}" names no profile`;
    const setItem = entries.find((e) => e.item.kind === "laneset");
    const set = setItem === undefined ? undefined : laneSetOf(setItem.manifest.body);
    if (typeof set === "string") return `the lock of loop "${lock.loop}": ${set}`;
    const hash = hashOfLock(lock, stages);
    if (hash !== lock.hash) return `the lock of loop "${lock.loop}" does not hash to ${lock.hash.slice(0, 12)}`;
    const flowEdgesOf = man.flow === undefined ? undefined : flowEdges(stages, man.flow);
    return { manifest: man, pipeline: { id: lock.loop, hash, legacy_hash: lock.legacy_hash, stages, ...(set === undefined ? {} : { laneset: set }), ...(man.registers === undefined ? {} : { registers: man.registers }), ...(man.register_reads === undefined ? {} : { register_reads: man.register_reads }), ...(flowEdgesOf === undefined ? {} : { flow: runtimeFlow(man.flow!.caps, flowEdgesOf, man.flow!) }) }, profile, components: ItemComponents.of(entries), lock };
  } catch (err) {
    if (err instanceof Missing) return err.message;
    return `the lock of loop "${lock.loop}" cannot be rebuilt: ${err instanceof Error ? err.message : String(err)}`;
  }
}

const HEX64 = /^[0-9a-f]{64}$/;
const SOURCES: readonly string[] = ["root", "pinned", "loop-output", "inline", "memory", "staged"];
function isItem(x: unknown): x is ResolvedItem {
  if (!isPlainObject(x)) return false;
  const o = x as Record<string, unknown>;
  if (!["stage", "kind", "id", "title"].every((k) => typeof o[k] === "string")) return false;
  if (typeof o.source !== "string" || !SOURCES.includes(o.source) || typeof o.hash !== "string" || !HEX64.test(o.hash)) return false;
  if (o.path !== null && typeof o.path !== "string") return false;
  // a memory item names its selector, and no other item names one
  if (o.source === "memory" ? typeof o.memory !== "string" || !MEMORY_SOURCE.test(o.memory) : o.memory !== undefined) return false;
  if (o.origin !== undefined) {
    if (!isPlainObject(o.origin)) return false;
    const g = o.origin as Record<string, unknown>;
    if (typeof g.case !== "string" || typeof g.head !== "string" || typeof g.marking !== "string") return false;
  }
  return true;
}

/** The lock a blob holds; null when it is not one. */
export function readLock(bytes: Uint8Array): LoopLock | null {
  let x: unknown;
  try { x = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return null; }
  if (!isPlainObject(x)) return null;
  const o = x as Record<string, unknown>;
  if (o.format !== LOCK_FORMAT) return null;
  for (const k of ["loop", "title", "about", "hash", "profile", "entry"]) if (typeof o[k] !== "string") return null;
  if (typeof o.version !== "number" || !HEX64.test(o.hash as string)) return null;
  if (o.legacy_hash !== null && (typeof o.legacy_hash !== "string" || !HEX64.test(o.legacy_hash))) return null;
  if (!isPlainObject(o.manifest)) return null;
  const man = o.manifest as Record<string, unknown>;
  if ((man.path !== null && typeof man.path !== "string") || typeof man.hash !== "string") return null;
  if (!Array.isArray(o.items) || !o.items.every(isItem)) return null;
  if (!Array.isArray(o.subloops) || !o.subloops.every((s) => isPlainObject(s) && ["stage", "loop", "hash"].every((k) => typeof (s as Record<string, unknown>)[k] === "string"))) return null;
  return x as unknown as LoopLock;
}
