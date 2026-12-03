// Firing triggers (slice 20), the pure fold first: what is due is a function of the loaded loops' triggers, what each trigger has already made (its cases, in the
// ledgers), the clock and the event source, so a tick run twice fires nothing the second time and a replay decides what the live run decided. Nothing here
// passes a gate, signs, accepts or publishes: a triggered case runs to its first gate like any other.
import { canonical } from "../core/canonical";
import type { Json } from "../core/canonical";
import { dueAt, passDeadlines } from "./deadlines";
import type { PassReport } from "./deadlines";
import type { DeadlineDecl } from "../core/deadline";
import { occurrences, spanMs } from "../core/trigger";
import type { FiredRegister, TriggerDecl } from "../core/trigger";
import { strictest } from "../core/types";
import type { Actor, BlobRef, Entry, Marking, Payloads, Product, TimeWindow } from "../core/types";
import type { Workbench } from "../core/workbench";
import { bindingFor } from "./standing";
import { lockTextOf, standingOf } from "./held";
import { holdWords, requestStanding } from "../core/state/publication-hold";
import type { PublicationStanding } from "../core/state/publication-hold";
import type { FailedValidation } from "../core/state/validation-mark";

/** A trigger and the loop that declares it. */
export interface TriggerRef { loop: string; decl: TriggerDecl }
/** What one trigger has made so far: its cases by occurrence (ascending), whether each is still open, and the occurrences a skip consumed. */
export interface TriggerHistory { fired: { occurrence: string; case: string; open: boolean }[]; skipped: string[] }
/** An event the source says is due: its key (the occurrence's name), when it happened, and what the case it starts is about. */
export interface EventDue { register?: FiredRegister; key: string; at: string; title?: string; question?: string; observables: { type: string; value: string }[]; window: TimeWindow; marking?: Marking }
/** Where an event trigger's subject comes from; none in a real setup. Reads no truth. */
export interface EventSource { due(subject: string, afterExclusive: string, untilInclusive: string): EventDue[] }

export const triggerKey = (loop: string, trigger: string): string => `${loop}/${trigger}`;
/** The id of a firing: `<loop>/<trigger>/<occurrence>`. */
export const firedId = (loop: string, trigger: string, occurrence: string): string => `${loop}/${trigger}/${occurrence}`;

export interface Due {
  id: string; loop: string; trigger: TriggerDecl; kind: "schedule" | "event" | "manual"; occurrence: string; at: string; coalesced: number; event: EventDue | null;
}
export interface PlannedSkip { case: string; id: string; occurrence: string }
export interface TickPlan { fire: Due[]; skip: PlannedSkip[] }

export interface TickInput {
  triggers: readonly TriggerRef[];
  history(key: string): TriggerHistory;
  now: string;
  /** Nothing before this is due: the sim clock's start, or the wall tick's start (no backfill). */
  since: string;
  /** `loops.max_fired_per_tick`: at most this many per trigger per tick. */
  cap: number;
  source: EventSource | null;
}

const byOrder = (a: Due, b: Due): number => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.loop < b.loop ? -1 : a.loop > b.loop ? 1 : a.trigger.id < b.trigger.id ? -1 : a.trigger.id > b.trigger.id ? 1 : a.occurrence < b.occurrence ? -1 : a.occurrence > b.occurrence ? 1 : 0);

/**
 * What a tick at `now` fires and skips. A schedule's occurrences after its last made (or skipped) one, or after `since`, up to now; a coalescing schedule (the
 * default) fires the latest and records how many it folded; an overlap of `skip` (the default) fires nothing while the trigger's previous case is open and
 * records a skip in that case instead (the occurrence is consumed). An event trigger fires each event the source has after its last made one. Manual triggers are
 * fired by `fireManual`, never by a tick.
 */
export function dueTriggers(i: TickInput): TickPlan {
  const fire: Due[] = [];
  const skip: PlannedSkip[] = [];
  for (const { loop, decl } of i.triggers) {
    const h = i.history(triggerKey(loop, decl.id));
    const made = new Set(h.fired.map((f) => f.occurrence));
    const consumed = new Set(h.skipped);
    const last = [...made, ...consumed].sort().at(-1) ?? null;
    const open = [...h.fired].reverse().find((f) => f.open) ?? null;
    const overlap = decl.overlap ?? "skip";
    let due: Due[] = [];
    if (decl.schedule !== undefined) {
      const after = last !== null && last > i.since ? last : i.since;
      const occs = occurrences(decl.schedule.oncalendar, after, i.now).filter((o) => !made.has(o) && !consumed.has(o));
      const coalesce = decl.schedule.coalesce ?? true;
      const picked = coalesce ? occs.slice(-1) : occs;
      const folded = coalesce ? occs.length - picked.length : 0;
      due = picked.map((o) => ({ id: firedId(loop, decl.id, o), loop, trigger: decl, kind: "schedule" as const, occurrence: o, at: o, coalesced: folded, event: null }));
    } else if (decl.event !== undefined && i.source !== null) {
      // an event's key is no instant: what was made or skipped is excluded by name, and the source is asked from `since`
      due = i.source.due(decl.event, i.since, i.now).filter((e) => !made.has(e.key) && !consumed.has(e.key)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((e) => ({ id: firedId(loop, decl.id, e.key), loop, trigger: decl, kind: "event" as const, occurrence: e.key, at: e.at, coalesced: 0, event: e }));
    }
    if (due.length === 0) continue;
    if (overlap === "skip" && open !== null) {
      for (const d of due) skip.push({ case: open.case, id: d.id, occurrence: d.occurrence });
      continue;
    }
    fire.push(...due.slice(0, i.cap));
  }
  return { fire: fire.sort(byOrder), skip };
}

// ---------- firing ----------
const ENGINE: Actor = { kind: "system", id: "engine" };
const DEFAULT_QUESTION = "What has changed since the last run?";
const DEFAULT_MARKING: Marking = "TLP:GREEN";

export interface FireOptions { now: string; since: string; cap: number; source: EventSource | null; mode: "sim" | "wall" }
export interface FireResult { made: { id: string; case: string }[]; skipped: string[]; refused: { id: string; reason: string }[]; /** Only when there are some: the events not fired because their source publication is held. */ held?: string[] }

/** A trigger as the loaded loops declare it, with the loop's own case type (recorded as the case's type, by the engine). */
export interface FiringRef extends TriggerRef { case_type?: string; title?: string; deadlines?: DeadlineDecl[] }

/** What each trigger has made so far, read from the cases' own ledgers (the cases the workbench holds): a pure function of them. */
export function historyOf(wb: Workbench): (key: string) => TriggerHistory {
  const by = new Map<string, TriggerHistory>();
  for (const c of wb.listCases()) {
    const st = wb.session(c.id).state;
    const f = st.trigger?.fired;
    if (f === null || f === undefined) continue;
    const key = triggerKey(f.loop, f.trigger);
    const h = by.get(key) ?? { fired: [], skipped: [] };
    h.fired.push({ occurrence: f.occurrence, case: c.id, open: st.run.status !== "finished" });
    for (const k of st.trigger!.skipped) h.skipped.push(k.occurrence);
    by.set(key, h);
  }
  for (const h of by.values()) h.fired.sort((a, b) => (a.occurrence < b.occurrence ? -1 : a.occurrence > b.occurrence ? 1 : 0));
  return (key) => by.get(key) ?? { fired: [], skipped: [] };
}

/** What a firing records of the ledger it judged: nothing for a loop with no validate stage. */
type Judged = { seq: number; hash: string } | null;
const judgedOf = (entries: readonly Entry[], standing: PublicationStanding): Judged => (standing.gated ? { seq: entries.at(-1)!.seq, hash: entries.at(-1)!.hash } : null);

/**
 * The last product the trigger's cases published, newest case first: its case, its product, the hash both name and the mark it carries; null when none has
 * published. A case whose last publication is held (src/core/state/publication-hold.ts) is no previous case: nothing is made from what it published.
 */
function lastPublished(wb: Workbench, h: TriggerHistory): { case: string; product: Product; hash: string; mark: FailedValidation | null; judged: Judged } | null {
  for (const f of [...h.fired].reverse()) {
    const session = wb.session(f.case);
    const st = session.state;
    const pub = st.published.at(-1);
    if (pub === undefined) continue;
    const draft = st.drafts.findLast((d) => d.hash === pub.draft_hash);
    if (draft === undefined) continue;
    const entries = session.entries();
    const standing = standingOf(session, entries.find((e) => e.seq === pub.seq)!, entries);
    if (standing.hold !== null) continue;
    return { case: f.case, product: draft.product, hash: pub.draft_hash, mark: standing.mark, judged: judgedOf(entries, standing) };
  }
  return null;
}

/** Where the request a register entry came from stands; null when it cannot be told (no store entry, or no source case here). */
function registerStanding(wb: Workbench, r: FiredRegister): (PublicationStanding & { judged: Judged }) | null {
  const entry = wb.registerState()?.byKey[`${r.register}/${r.key}`]?.find((v) => v.n === r.n);
  if (entry === undefined || !wb.listCases().some((c) => c.id === entry.source.case)) return null;
  const session = wb.session(entry.source.case);
  const entries = session.entries();
  const standing = requestStanding(entries, entry.source.seq, lockTextOf(session));
  return { ...standing, judged: judgedOf(entries, standing) };
}

/** The source without the register events whose source publication is held: they are not consumed, so a later tick finds them once released. `held` is told of each. */
function unheld(wb: Workbench, source: EventSource | null, held: Set<string>): EventSource | null {
  if (source === null) return null;
  return {
    due: (subject, after, until) => source.due(subject, after, until).filter((e) => {
      const hold = e.register === undefined ? null : registerStanding(wb, e.register)?.hold ?? null;
      if (hold !== null) held.add(`${e.register!.source_case} ${holdWords(hold)}`);
      return hold === null;
    }),
  };
}

function make(wb: Workbench, d: Due, ref: FiringRef, h: TriggerHistory, o: { mode: "sim" | "wall" }): string {
  const decl = d.trigger;
  // slice 21: a register event is its own subject: no previous case, no baseline
  const prev = d.event?.register !== undefined ? null : lastPublished(wb, h);
  const wantsBaseline = decl.link?.baseline === "previous" && prev !== null;
  // what the firing is made from failed validation and a person resumed past it: the firing says so
  const from = d.event?.register !== undefined ? registerStanding(wb, d.event.register) : prev;
  const mark = from?.mark ?? null;
  const judged = from?.judged ?? null;
  const floor = strictest(decl.marking ?? DEFAULT_MARKING, prev?.product.marking ?? DEFAULT_MARKING);
  const span = decl.window === undefined ? null : spanMs(decl.window.last);
  const to = d.kind === "event" ? d.event!.window.to : d.occurrence;
  const window = d.kind === "event" ? { ...d.event!.window } : { from: span === null ? null : new Date(Date.parse(d.occurrence) - span).toISOString(), to };
  const oncalendar = decl.schedule?.oncalendar ?? null;
  const input = {
    title: `${ref.title ?? d.loop}: ${d.occurrence}`, asked: d.event?.question ?? decl.question ?? DEFAULT_QUESTION, why: `triggered by ${d.loop}/${decl.id}`,
    starting: (d.event?.observables ?? []).map((x) => ({ type: x.type, value: x.value })), window, objective: decl.objective ?? null, marking: floor,
  };
  const s = wb.createCase(input, ENGINE, {
    loop: d.loop, ...(ref.case_type === undefined ? {} : { type: ref.case_type, type_by: ENGINE }),
    trigger: {
      ...(d.event?.register?.claimed_by === undefined ? {} : { requested_by: d.event.register.claimed_by }),
      floor, baseline_text: wantsBaseline ? canonical(prev!.product as unknown as Json) : null,
      // slice 20: the earliest open standing grant of this loop and trigger a person made, bound in the same commit; none when there is none
      standing: bindingFor(wb, d.loop, decl.id, d.at),
      // slice 20: the deadlines of the loop that start at a firing start in this commit
      ...((ref.deadlines ?? []).some((x) => x.starts === "fired")
        ? { deadlines: (at: string, firedSeq: number) => (ref.deadlines ?? []).filter((x) => x.starts === "fired").map((x) => ({ id: x.id, due: dueAt(at, x.within), started_by: { kind: "fired" as const, seq: firedSeq } })) }
        : {}),
      build: (baseline: BlobRef | null, at: string): Payloads["trigger.fired"] => ({
        id: d.id, loop: d.loop, trigger: decl.id, kind: d.kind, occurrence: d.occurrence, at, mode: o.mode, oncalendar,
        previous: prev === null ? null : { case: prev.case, product_hash: prev.hash }, baseline, coalesced: d.coalesced,
        ...(mark === null ? {} : { failed_validation: mark }),
        ...(judged === null ? {} : { judged }),
        ...(d.event?.register === undefined ? {} : { register: JSON.parse(JSON.stringify(d.event.register)) as FiredRegister }),
      }),
    },
  });
  return s.id;
}

/** Writes `trigger.followed` in each previous case a fired case names, once; idempotent, so a stop between the two writes is completed by the next call. */
export function reconcileTriggers(wb: Workbench): number {
  let n = 0;
  for (const c of wb.listCases()) {
    const f = wb.session(c.id).state.trigger?.fired;
    if (f === null || f === undefined) continue;
    // slice 21: the case that wrote the register entry records that this one reopens it, once, by the same completing write
    if (f.register !== undefined) {
      try {
        const src = wb.session(f.register.source_case);
        if (!src.state.trigger?.followed.some((x) => x.id === f.id)) {
          src.commit((s) => (s.trigger?.followed.some((x) => x.id === f.id) ? [] : [{ type: "trigger.followed", actor: ENGINE, payload: { id: f.id, next: c.id, edge: "reopens" } }]));
          n++;
        }
      } catch { /* a source case this workbench does not hold is not written to: verify says NOT CHECKED */ }
    }
    if (f.previous === null) continue;
    const prev = wb.session(f.previous.case);
    if (prev.state.trigger?.followed.some((x) => x.id === f.id)) continue;
    prev.commit((s) => (s.trigger?.followed.some((x) => x.id === f.id) ? [] : [{ type: "trigger.followed", actor: ENGINE, payload: { id: f.id, next: c.id } }]));
    n++;
  }
  return n;
}

/**
 * Fires what is due at `o.now`: each firing makes its case in ONE commit (case, loop, the firing, the baseline blob, the clock) and then the previous case
 * records that it was followed; a due occurrence an open previous case blocks is recorded as skipped in that case. A tick run twice fires nothing the second
 * time. Nothing here starts a run, passes a gate, signs or publishes.
 */
export function fireTriggers(wb: Workbench, refs: readonly FiringRef[], o: FireOptions): FireResult {
  const result: FireResult = { made: [], skipped: [], refused: [] };
  const history = historyOf(wb);
  const held = new Set<string>();
  const plan = dueTriggers({ triggers: refs, history, now: o.now, since: o.since, cap: o.cap, source: unheld(wb, o.source, held) });
  if (held.size > 0) result.held = [...held];
  for (const k of plan.skip) {
    const s = wb.session(k.case);
    if (s.state.trigger?.skipped.some((x) => x.id === k.id)) continue;
    s.commit((st) => (st.trigger?.skipped.some((x) => x.id === k.id) ? [] : [{ type: "trigger.skipped", actor: ENGINE, payload: { id: k.id, occurrence: k.occurrence, reason: "previous run open" } }]));
    result.skipped.push(k.id);
  }
  for (const d of plan.fire) {
    const ref = refs.find((r) => r.loop === d.loop && r.decl.id === d.trigger.id)!;
    try {
      result.made.push({ id: d.id, case: make(wb, d, ref, history(triggerKey(d.loop, d.trigger.id)), o) });
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      result.refused.push({ id: d.id, reason: err.message.split("\n")[0]!.slice(0, 300) });
    }
  }
  reconcileTriggers(wb);
  return result;
}

/** Fires a manual trigger now (a person's or a command's asking); it is not a tick's, takes no cap and ignores overlap. Throws when the loop declares no such trigger. */
export function fireManual(wb: Workbench, refs: readonly FiringRef[], which: { loop: string; trigger: string }, o: { now: string; mode: "sim" | "wall" }): FireResult {
  const ref = refs.find((r) => r.loop === which.loop && r.decl.id === which.trigger && r.decl.manual === true);
  if (ref === undefined) throw new TypeError(`no manual trigger ${which.loop}/${which.trigger}`);
  const h = historyOf(wb)(triggerKey(ref.loop, ref.decl.id));
  const id = firedId(ref.loop, ref.decl.id, o.now);
  const result: FireResult = { made: [], skipped: [], refused: [] };
  if (h.fired.some((f) => f.occurrence === o.now)) return result;
  const d: Due = { id, loop: ref.loop, trigger: ref.decl, kind: "manual", occurrence: o.now, at: o.now, coalesced: 0, event: null };
  result.made.push({ id, case: make(wb, d, ref, h, o) });
  reconcileTriggers(wb);
  return result;
}

// ---------- ticking ----------
import type { LoopCatalog } from "./loops";
import type { Config } from "../modules/config";
import type { EngineDeps } from "./engine";

/** The triggers of the usable loops a catalog holds, with each loop's case type and title. A loop with problems fires nothing. */
export function triggerRefs(loops: LoopCatalog | undefined): FiringRef[] {
  const out: FiringRef[] = [];
  for (const l of loops?.list() ?? []) {
    if (l.loop === null || l.manifest === null) continue;
    for (const decl of l.manifest.triggers ?? []) out.push({ loop: l.id, decl, title: l.manifest.title, ...(l.manifest.case_type === null ? {} : { case_type: l.manifest.case_type }), ...((l.manifest.deadlines ?? []).length === 0 ? {} : { deadlines: l.manifest.deadlines }) });
  }
  return out;
}

export interface TickReport { made: { id: string; case: string }[]; started: string[]; skipped: string[]; refused: { id: string; reason: string }[]; deadlines?: PassReport; held?: string[] }

/**
 * A host with no hub (the synth commands, the hub's tick): fires what is due, then starts the run of each case it made, to its first gate. It passes none: the run
 * stops at its plan gate like any run, for a person (or, in a synthetic setup, a persona). A run that cannot start is refused with the sentence; the case stays.
 */
export async function tickCases(
  wb: Workbench, deps: { loops?: LoopCatalog; config: Config; org?: EngineDeps["org"] }, engineOf: (id: string) => { start(actor: Actor): void; advance(): Promise<unknown> }, o: FireOptions,
): Promise<TickReport> {
  const fired = fireTriggers(wb, triggerRefs(deps.loops), o);
  const started: string[] = [];
  const refused = [...fired.refused];
  for (const m of fired.made) {
    if (wb.session(m.case).state.run.status !== "none") continue;
    try {
      const e = engineOf(m.case);
      e.start(ENGINE);
      await e.advance();
      started.push(m.case);
    } catch (err) {
      refused.push({ id: m.id, reason: `its run could not be started: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]!.slice(0, 200)}` });
    }
  }
  // slice 20: the deadline pass over every loaded case: signed starts, met, lapsed and the notifications a lapse names; a lapse that could not notify is said
  const deadlines = passDeadlines(wb, deps, { now: o.now });
  refused.push(...deadlines.refused);
  return { made: fired.made, started, skipped: fired.skipped, refused, deadlines, ...(fired.held === undefined ? {} : { held: fired.held }) };
}
