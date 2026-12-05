// A sub-loop: what a parent case gives a child case of another loop, and what comes back. Pure: it reads states and writes nothing.
import { labelsOfOutput, unionCompartments, withCompartments } from "../core/compartments";
import type { Compartment } from "../core/compartments";
import type { Json } from "../core/canonical";
import { canonical } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import type { IdAllocator } from "../core/ids";
import { Refused } from "../core/refused";
import { CARD_REF, cardFields, cardRefs, latestDraft, caseLabels } from "../core/state";
import type { CaseState, SubloopState } from "../core/state";
import { SECTIONS, strictest } from "../core/types";
import type { Card, Entry, EntryInput, Finding, Marking, Product, Section } from "../core/types";
import type { ChildLink, NewCase } from "../core/workbench";
import type { RunSummary } from "./engine";
import type { LoopInput, LoopOutput, ResolvedLoop } from "./loops";
import { DEFAULT_LOOP } from "./loops";
import type { FanOutSpec, InputSelector, SubloopSpec } from "./manifests";

const ENGINE = { kind: "system", id: "engine" } as const;
/** The most of a finding's statement a returned card's title keeps. */
const TITLE_CHARS = 60;

const cardNumber = (id: string): number => Number.parseInt(id.slice(1), 10);
const byCardId = (a: Card, b: Card): number => cardNumber(a.id) - cardNumber(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The cards a case keeps in its lanes, in card-id order (so the order they were kept in does not matter), as cardFields gives them. */
function keptCards(state: Readonly<CaseState>): Card[] {
  const out: Card[] = [];
  for (const lane of state.lanes) for (const id of lane.cards) if (Object.hasOwn(state.cards, id)) out.push(cardFields(state.cards[id]!));
  return out.sort(byCardId);
}

/** The latest published product of a case; null when none was published. */
function publishedProduct(state: Readonly<CaseState>): Product | null {
  const last = state.published.at(-1);
  if (last === undefined) return null;
  return state.drafts.findLast((d) => d.hash === last.draft_hash)?.product ?? null;
}

const PRODUCT_SELECTORS: readonly InputSelector[] = ["findings.latest", "product.latest"];

/** One selector's value from the parent's state; the reason when the parent cannot give it. */
function select(state: Readonly<CaseState>, sel: InputSelector): Json | { missing: string } {
  const meta = state.meta!;
  const draft = latestDraft(state as CaseState);
  switch (sel) {
    case "case.question": return meta.asked;
    case "case.observables": return meta.starting.map((o) => ({ type: o.type, value: o.value }));
    case "case.window": return { ...meta.window } as unknown as Json;
    case "cards.kept": return keptCards(state) as unknown as Json;
    case "findings.latest": return draft === null ? { missing: "the parent has no draft to give findings from" } : draft.product.key_findings as unknown as Json;
    case "product.latest": return draft === null ? { missing: "the parent has no draft to give a product from" } : draft.product as unknown as Json;
  }
}
const isMissing = (x: Json | { missing: string }): x is { missing: string } =>
  typeof x === "object" && x !== null && !Array.isArray(x) && Object.keys(x).length === 1 && typeof (x as { missing?: unknown }).missing === "string";

/**
 * The child's inputs from the parent's state, by the stage's mapping. Throws Refused when a required one is not there ("the parent has no draft to give
 * findings from"). `head` is the parent's head hash, named in each input card's origin; it is not part of the input hash, so a retry of the same
 * attempt finds the same child.
 */
export function inputsOf(state: Readonly<CaseState>, spec: SubloopSpec, child: Record<string, LoopInput>, head = "", item: FanItem | null = null): { inputs: Record<string, Json>; input_hash: string; case: NewCase; cards: Card[] } {
  const meta = state.meta;
  if (meta === null) throw new Refused("the parent case has not been made");
  const inputs: Record<string, Json> = {};
  for (const name of Object.keys(spec.inputs).sort()) {
    const value = select(state, spec.inputs[name]!);
    if (isMissing(value)) {
      if (child[name]?.required ?? true) throw new Refused(`input "${name}" of loop "${spec.loop}": ${value.missing}`);
      continue;
    }
    inputs[name] = value;
  }
  const typeOf = (name: string): LoopInput["type"] | null => child[name]?.type ?? null;
  const given = (type: LoopInput["type"]): Json | undefined => {
    const name = Object.keys(inputs).find((n) => typeOf(n) === type);
    return name === undefined ? undefined : inputs[name];
  };
  if (item !== null) {
    // a fan-out child is asked about its own item: the templated question, and the entity as its one observable, where the stage hands those inputs on
    const q = Object.keys(inputs).find((n) => typeOf(n) === "question");
    if (q !== undefined && spec.fan_out?.question !== undefined) inputs[q] = fill(spec.fan_out.question, item.text);
    const o = Object.keys(inputs).find((n) => typeOf(n) === "observables");
    if (o !== undefined && item.observable !== null) inputs[o] = [{ type: item.observable.type, value: item.observable.value }];
  }
  const run = state.run.id ?? "";
  const loop = state.loop.bound?.loop ?? state.loop.id ?? DEFAULT_LOOP;
  const cards: Card[] = [];
  for (const name of Object.keys(inputs)) {
    if (typeOf(name) !== "cards") continue;
    for (const c of inputs[name] as unknown as Card[]) {
      // a card that crosses a case boundary is a new note card of the workbench's: no query, source, step or sub-goal of the parent, nor a person's
      // statement, and no text that reads as a citation of a card of the child
      cards.push({
        id: c.id, title: foreignText(c.title, meta.id), body: foreignText(c.body, meta.id), kind: "note", made_by: "system", query: null,
        columns: [...c.columns], column_types: [...c.column_types], rows: c.rows.map((row) => [...row]), row_count: c.row_count,
        coverage: null, empty: null, marking: c.marking, ...withCompartments(c.compartments ?? []), source: null, step: null, subgoal: null, why: `from parent ${meta.id} card ${c.id}`, event_time: null,
        quality_notes: [], from: { case: meta.id, loop, run, card: c.id, head },
      });
    }
  }
  const stageTitle = state.run.stages.find((s) => s.id === state.run.current)?.title ?? state.run.current ?? "a sub-loop stage";
  const asked = given("question");
  const starting = given("observables");
  const window = given("window");
  // what the child is asked can be made of the parent's product (a fan-out's item, or findings or the product handed on): its words carry the product's marking
  const fromProduct = item !== null || Object.keys(inputs).some((n) => PRODUCT_SELECTORS.includes(spec.inputs[n]!));
  const product = fromProduct ? latestDraft(state as CaseState)?.product ?? null : null;
  const marking = strictest(meta.marking, ...cards.map((c) => c.marking), ...(product === null ? [] : [product.marking]));
  // slice 23: the child carries at least the parent's labels, those of each card it is given and those of the product it is asked from
  const labels = unionCompartments(caseLabels(state), ...cards.map((c) => c.compartments), product?.compartments);
  const made: NewCase = {
    title: `${meta.title} (from ${meta.id} · ${stageTitle})`,
    asked: typeof asked === "string" ? asked : meta.asked,
    why: `asked by ${meta.id} at its ${stageTitle} stage, run ${run}`,
    starting: Array.isArray(starting) ? (starting as unknown as NewCase["starting"]) : meta.starting.map((o) => ({ ...o })),
    window: window !== undefined && window !== null && typeof window === "object" && !Array.isArray(window) ? (window as unknown as NewCase["window"]) : { ...meta.window },
    objective: meta.objective,
    marking,
    ...withCompartments(labels),
  };
  // the item is part of what the child was asked, so two children whose inputs read alike are still two
  const input_hash = sha256Hex(canonical((item === null ? inputs : { inputs, item: item.key }) as Json));
  return { inputs, input_hash, case: made, cards };
}

/** One thing a fan-out makes a child of: the entity or `to_change` entry as the product states it, and the words a question template may use of it. */
export interface FanItem { key: Json; observable: { type: string; value: string } | null; text: { value: string; action: string; target: string; owner: string } }

/** A question template with `{value}`, `{action}`, `{target}` and `{owner}` filled in. */
export const fill = (template: string, t: FanItem["text"]): string =>
  template.replace(/\{(value|action|target|owner)\}/g, (_m, k: keyof FanItem["text"]) => t[k]);

/**
 * The items a fan-out stage makes children of, from the parent's latest draft, in product order: an assessment's or triage note's entities (only the
 * `roles` asked for), or an after-action's `to_change`. An item the draft states twice is one. The first `cap` are `items`; the rest are `capped`, and
 * `offered` is how many there were: nothing past the cap is started, and nothing is dropped unrecorded. With no draft, `delivered` (the product the case was handed,
 * when it was handed one) is what it fans out over.
 */
export function fanItems(state: Readonly<CaseState>, spec: Pick<SubloopSpec, "fan_out">, delivered: Product | null = null, blobs: { text(hash: string): string } | null = null): { items: FanItem[]; capped: FanItem[]; offered: number } {
  if (spec.fan_out === undefined) throw new Refused("this stage fans out over nothing");
  const draft = latestDraft(state as CaseState);
  // a case with no draft of its own yet (a hub, which scopes before it assembles) fans out over what it was handed: the sender's signed product
  const product = draft === null ? delivered : draft.product;
  if (product === null) throw new Refused("the parent has no draft to fan out over");
  return fanItemsOf(product, spec.fan_out, blobs === null ? new Map() : controlOwnersOf(state, blobs));
}

/** The owner seat of each control, from the controls a criterion card of the case recorded in its inputs (the latest card that is not discarded); empty when it holds none. */
export function controlOwnersOf(state: Readonly<CaseState>, blobs: { text(hash: string): string }): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const card = Object.values(state.cards).filter((c) => c.place !== "discarded" && c.derived?.by === "criterion").sort((a, b) => b.created_seq - a.created_seq)[0];
  if (card === undefined) return out;
  try {
    const inputs = JSON.parse(blobs.text(card.derived!.inputs.blob)) as { controls?: { controls?: { id?: unknown; owner_seat?: unknown }[] } };
    for (const c of inputs.controls?.controls ?? []) if (typeof c.id === "string" && typeof c.owner_seat === "string") out.set(c.id, c.owner_seat);
  } catch { /* a card whose inputs cannot be read names no owner */ }
  return out;
}

/** Slice 22: where each deviating entity of a control lies, by unit (from a column the control's own lookup returned beside its key), and the owner seat kind of a unit. */
export interface UnitRoute { units: ReadonlyMap<string, ReadonlyMap<string, string>>; owner(unit: string): string | null }

/**
 * Slice 22: the unit of each entity a control's own lookup returned, read from the latest criterion card's recorded inputs (never the live lake): for each control whose
 * test names a key column, the stored rows of its pivot that also hold a `unit` column map the key's value to the unit. Null when the case has no such card or no lookup names
 * units (every older loop), so a control then goes to its own owner as before. `owner` gives a unit's owner seat kind.
 */
export function unitRouteOf(state: Readonly<CaseState>, blobs: { text(hash: string): string }, rowsOf: (blob: string) => { columns: string[]; rows: Json[][] } | null, owner: (unit: string) => string | null): UnitRoute | null {
  const card = Object.values(state.cards).filter((c) => c.place !== "discarded" && c.derived?.by === "criterion").sort((a, b) => b.created_seq - a.created_seq)[0];
  if (card === undefined) return null;
  let inputs: { controls?: { controls?: { id?: unknown; test?: { pivot?: unknown; key?: unknown } }[] }; results?: { pivot?: unknown; blob?: unknown }[] };
  try { inputs = JSON.parse(blobs.text(card.derived!.inputs.blob)); } catch { return null; }
  const units = new Map<string, Map<string, string>>();
  for (const c of inputs.controls?.controls ?? []) {
    const pivot = c.test?.pivot, key = c.test?.key;
    if (typeof c.id !== "string" || typeof pivot !== "string" || typeof key !== "string") continue;
    const result = (inputs.results ?? []).find((r) => r.pivot === pivot && typeof r.blob === "string");
    const rows = result === undefined ? null : rowsOf(result.blob as string);
    if (rows === null) continue;
    const k = rows.columns.indexOf(key), u = rows.columns.indexOf("unit");
    if (k < 0 || u < 0) continue;
    const m = new Map<string, string>();
    for (const row of rows.rows) if (typeof row[k] === "string" && typeof row[u] === "string" && row[u] !== "") m.set(row[k] as string, row[u] as string);
    if (m.size > 0) units.set(c.id, m);
  }
  return units.size === 0 ? null : { units, owner };
}

/** The same over a product (a handoff fans out over the product the run published). */
export function fanItemsOf(product: Product, fan: FanOutSpec, owners: ReadonlyMap<string, string> = new Map(), route: UnitRoute | null = null): { items: FanItem[]; capped: FanItem[]; offered: number } {
  const all: FanItem[] = [];
  const seen = new Set<string>();
  const add = (x: FanItem): void => {
    const k = canonical(x.key);
    if (seen.has(k)) return;
    seen.add(k);
    all.push(x);
  };
  if (fan.per === "entities") {
    for (const e of product.entities ?? []) {
      if (fan.roles !== undefined && !fan.roles.includes(e.role)) continue;
      add({ key: { type: e.type, value: e.value }, observable: { type: e.type, value: e.value }, text: { value: e.value, action: "", target: e.value, owner: "" } });
    }
  } else if (fan.per === "controls") {
    // slice 21: the deviating controls of a conformance report a criterion made: measured deviate items that carry a control and no waiver (an exception already covers a waived one),
    // grouped in code by control, in control order, each with its entities (sorted, at most 16 and each of at most 200 characters) and the control's owner seat
    const by = new Map<string, Set<string>>();
    for (const i of product.items ?? []) {
      if (i.verdict !== "deviate" || i.basis !== "measured" || typeof i.control !== "string" || i.waived !== undefined || i.entity === "" || i.entity.length > 200) continue;
      by.set(i.control, (by.get(i.control) ?? new Set<string>()).add(i.entity));
    }
    for (const control of [...by.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const all = [...by.get(control)!].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      // slice 22: when the criterion's own lookups name each entity's unit, the control splits by unit and each part goes to that unit's owner; with no route (every older loop) it is one item
      const units = route?.units.get(control) ?? null;
      const groups = new Map<string, string[]>();
      for (const e of all) { const u = units?.get(e) ?? ""; groups.set(u, [...(groups.get(u) ?? []), e]); }
      for (const unit of [...groups.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a < b ? -1 : a > b ? 1 : 0))) {
        const entities = groups.get(unit)!.slice(0, 16);
        const unitOwner = unit === "" || route === null ? null : route.owner(unit);
        const owner = unitOwner ?? owners.get(control) ?? "";
        add({ key: { control, entities }, observable: null, text: { value: control, action: "", target: entities.join(", "), owner } });
      }
    }
  } else {
    for (const c of product.to_change ?? []) {
      add({ key: { type: c.type, summary: c.summary, owner: c.owner }, observable: null, text: { value: c.summary, action: c.type, target: c.summary, owner: c.owner } });
    }
  }
  return { items: all.slice(0, fan.cap), capped: all.slice(fan.cap), offered: all.length };
}

/**
 * What a finished case gives for its loop's outputs. product: the latest published product (null when none); findings: the latest draft's findings, with
 * that draft's marking ({ marking, findings }, null when there is no draft); cards.kept: the kept cards, as cardFields gives them.
 */
export function outputsOf(state: Readonly<CaseState>, outputs: Record<string, LoopOutput>): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const name of Object.keys(outputs).sort()) {
    switch (outputs[name]!.from) {
      case "product": out[name] = publishedProduct(state) as unknown as Json; break;
      case "findings": {
        const d = latestDraft(state as CaseState);
        out[name] = d === null ? null : { marking: d.product.marking, findings: d.product.key_findings as unknown as Json };
        break;
      }
      case "cards.kept": out[name] = keptCards(state) as unknown as Json; break;
    }
  }
  return out;
}

/** The label fields of a recorded output (slice 23): the labels of the case that ran and of the value, only when there are some, so an unlabelled case's record is exactly what it was. */
export function outputLabelFields(run: { compartments?: readonly Compartment[] }, value: Json): { compartments?: Compartment[] } {
  return withCompartments(unionCompartments(run.compartments, labelsOfOutput(value)));
}

export const outputHash = (outputs: Record<string, Json>): string => sha256Hex(canonical(outputs));

/** A child's text with every card reference rewritten so it can never read as a citation of a card of the parent: `[c3]` becomes `(CASE-2 card 3)`. */
export function foreignText(text: string, child: string): string {
  const ref = (id: string): string => `${child} card ${id.slice(1)}`;
  return text
    .replace(/\[([^[\]\n]*)\]/g, (whole, inner: string) => (cardRefs(inner).length === 0 ? whole : `(${inner.replace(CARD_REF, ref)})`))
    .replace(CARD_REF, (id) => `(${ref(id)})`);
}

const isObjectJson = (x: Json): x is Record<string, Json> => typeof x === "object" && x !== null && !Array.isArray(x);
const isProduct = (x: Json): x is Record<string, Json> => isObjectJson(x) && Array.isArray(x.key_findings) && typeof x.marking === "string";
const isFindings = (x: Json): x is Record<string, Json> => isObjectJson(x) && Array.isArray(x.findings) && typeof x.marking === "string";
const isCardList = (x: Json): boolean => Array.isArray(x) && x.every((c) => isObjectJson(c) && typeof c.id === "string" && Array.isArray(c.columns));

/** The findings an output gives and the marking they carry; null when it gives none. */
function findingsOf(value: Json): { marking: Marking; findings: Finding[] } | null {
  if (isProduct(value)) return { marking: value.marking as Marking, findings: value.key_findings as unknown as Finding[] };
  if (isFindings(value)) return { marking: value.marking as Marking, findings: value.findings as unknown as Finding[] };
  return null;
}
const findingText = (f: Finding): string =>
  `${f.statement}\n\nLikelihood: ${f.likelihood}. Confidence: ${f.confidence}.${f.reasoning === "" ? "" : `\n\n${f.reasoning}`}`;
/** The sections a product holds as text: every section but the findings. */
const NARRATIVE_SECTIONS: readonly Section[] = SECTIONS.filter((x) => x !== "key_findings");

/**
 * The parent's entries for what came back, in order: card.created for each `as: cards`, proposal.created (narrative) for each `as: draft_section`. Card ids
 * come from `ids`. Every returned card is a note the workbench made, with no query, source or rows of the parent, and the marking of what it was made from.
 */
export function returnsOf(outputs: Record<string, Json>, spec: SubloopSpec, origin: { case: string; loop: string; run: string; head: string; compartments?: readonly Compartment[] }, ids: IdAllocator): { entries: EntryInput[]; cards: string[] } {
  const entries: EntryInput[] = [];
  const cards: string[] = [];
  const why = `from sub-loop ${origin.loop} run ${origin.run} of ${origin.case}`;
  const note = (over: { title: string; body: string; marking: Marking; card: string | null; columns?: string[]; column_types?: (string | null)[]; rows?: Json[][]; row_count?: number }): void => {
    const id = ids.next("card");
    const card: Card = {
      id, title: foreignText(over.title, origin.case), body: foreignText(over.body, origin.case), kind: "note", made_by: "system", query: null,
      columns: over.columns ?? [], column_types: over.column_types ?? [], rows: over.rows ?? [], row_count: over.row_count ?? 0,
      coverage: null, empty: null, marking: over.marking, ...withCompartments(origin.compartments ?? []), source: null, step: null, subgoal: null, why, event_time: null, quality_notes: [],
      from: { case: origin.case, loop: origin.loop, run: origin.run, card: over.card, head: origin.head },
    };
    entries.push({ type: "card.created", actor: ENGINE, payload: { card } });
    cards.push(id);
  };
  for (const name of Object.keys(spec.returns).sort()) {
    if (!Object.hasOwn(outputs, name)) continue;
    const r = spec.returns[name]!;
    const value = outputs[name]!;
    if (r.as === "cards") {
      if (isCardList(value)) {
        for (const c of value as unknown as Card[]) {
          note({ title: c.title, body: c.body, marking: c.marking, card: c.id, columns: [...c.columns], column_types: [...c.column_types], rows: c.rows.map((row) => [...row]), row_count: c.row_count });
        }
        continue;
      }
      const f = findingsOf(value);
      if (f === null) continue;
      for (const x of f.findings) note({ title: x.statement.slice(0, TITLE_CHARS), body: findingText(x), marking: f.marking, card: null });
      continue;
    }
    let text: string | null = null;
    let marking: Marking | null = null;
    if (isProduct(value) && (NARRATIVE_SECTIONS as readonly string[]).includes(r.section) && typeof value[r.section] === "string") {
      text = value[r.section] as string;
      marking = value.marking as Marking;
    } else {
      const f = findingsOf(value);
      if (f !== null) marking = f.marking;
      if (f !== null) text = f.findings.map((x) => `- ${x.statement} (${x.likelihood}; confidence ${x.confidence})`).join("\n");
    }
    if (text === null || text.trim() === "") continue;
    entries.push({
      type: "proposal.created", actor: ENGINE,
      payload: { proposal: { id: ids.next("proposal"), kind: "narrative", title: `From sub-loop ${origin.loop} (${origin.case})`, by: `sub-loop:${origin.loop}`, section: r.section, text: foreignText(text, origin.case), cites: [], ...(marking === null ? {} : { marking }) } },
    });
  }
  return { entries, cards };
}

/** Why a child that has not finished is not finished yet, in a few words: the tail of the parent's "waiting on child CASE-N: …". */
export function childWaitReason(state: Readonly<CaseState>): string {
  const { run } = state;
  switch (run.status) {
    case "none": return "its run has not started";
    case "waiting": return run.waiting === null ? "it waits for a person" : `it waits for a person at its ${run.waiting} gate`;
    case "paused": return `it is paused: ${run.pause_reason ?? "no reason given"}`;
    case "interrupted": return "its run was interrupted; a person resumes it";
    case "running": return "it is still running";
    case "finished": return "it has finished";
  }
}

/**
 * Which case a parent's record names as its child: its id, the hash of its first entry (null when the record names none), and the link it was made
 * for. Ids repeat across workbenches, so a case with this id is the child only when its subloop.child names this parent, run, stage, attempt and
 * input hash, and its first entry is this one.
 */
export interface ChildRef { id: string; origin: string | null; parent: string; run: string; stage: string; attempt: number; input_hash: string }

/** The child a parent's record names, as a ChildRef. */
export const childRefOf = (parent: string, rec: Pick<SubloopState, "child" | "origin" | "run" | "stage" | "attempt" | "input_hash">): ChildRef =>
  ({ id: rec.child, origin: rec.origin, parent, run: rec.run, stage: rec.stage, attempt: rec.attempt, input_hash: rec.input_hash });

/** Whether a case (its state and the hash of its first entry) is the child `ref` names. */
export function isChildOf(state: Readonly<CaseState>, origin: string | null, ref: ChildRef): boolean {
  const p = state.loop.parent;
  if (p === null || p.case !== ref.parent || p.run !== ref.run || p.stage !== ref.stage || p.attempt !== ref.attempt || p.input_hash !== ref.input_hash) return false;
  return ref.origin === null || origin === ref.origin;
}

/** Why a host refuses to drive a case: it is not the child the parent's record names. */
export const notTheChild = (ref: ChildRef): string => `child ${ref.id} is not loaded; load it from the store`;

/** What a host's `read` gives of a child session: its state, head and why its run stopped; null when the session is not the child `ref` names. */
export function readChild(session: { readonly state: Readonly<CaseState>; head(): { seq: number; hash: string }; entries(from?: number, to?: number): readonly Entry[] }, ref: ChildRef): ChildView | null {
  if (!isChildOf(session.state, session.entries(0, 1)[0]?.hash ?? null, ref)) return null;
  const stopped = session.entries().findLast((e) => e.type === "run.finished");
  return { state: session.state, head: session.head(), stop_reason: stopped !== undefined && stopped.type === "run.finished" ? stopped.payload.reason ?? null : null };
}

export interface ChildView { state: Readonly<CaseState>; head: { seq: number; hash: string }; stop_reason?: string | null }

/** What the engine needs of the host to run a sub-loop. The host has the workbench; the engine has a session. */
export interface ChildCases {
  /** The case a stopped process made for this link, with the hash of its first entry; null when there is none. */
  find(link: ChildLink): { id: string; origin: string } | null;
  create(input: NewCase, link: ChildLink, cards: Card[]): { id: string; origin: string };
  /**
   * Starts the child's run when it has none, bound to `loop` (the version the parent's lock names), and carries it as far as it goes without a person.
   * Never passes a gate. Throws Refused, doing nothing, when the case with that id is not the child `ref` names.
   */
  drive(ref: ChildRef, opts: { loop: ResolvedLoop }): Promise<RunSummary>;
  /** The child's state and head now; null when no case here is the child `ref` names. `stop_reason`: why its run was stopped, when the host knows it. */
  read(ref: ChildRef): ChildView | null;
}
