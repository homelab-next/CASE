// Firing the handoffs a loop declares (slice 19), by code, after a person signed the publish gate. A handoff id is `<run>/<handoff>/<slot>` and the
// sender's `handoff.made` is the record: one already made is found, never made again, so a process that stopped between product.published and the last
// handoff completes on the next call. The sender names the receiver after it exists, and a retry adopts the receiver by its link identity (the workbench's
// `handOff`), so there is never a receiver the sender does not name and never two. Nothing here passes a gate, signs, accepts or publishes for anyone.
import { unionCompartments, withCompartments } from "../core/compartments";
import { canonical } from "../core/canonical";
import { holdWords } from "../core/state/publication-hold";
import type { FailedValidation } from "../core/state/validation-mark";
import { standingOf } from "./held";
import type { Json } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import type { HandoffDecl } from "../core/handoff";
import { handoffRule } from "../core/org";
import type { Signer } from "../core/org";
import { Refused } from "../core/refused";
import type { CaseSession } from "../core/session";
import { loopOf, signerOf } from "../core/state";
import type { CaseState } from "../core/state";
import { kindOf } from "../core/envelope";
import { strictest } from "../core/types";
import type { Actor, Entry, Product } from "../core/types";
import type { Workbench } from "../core/workbench";
import type { EngineDeps } from "./engine";
import { handoffId, makeHandoff } from "./handoffs";
import { storedRows } from "../modules/reuse";
import { REQUESTER } from "../core/org";
import { controlOwnersOf, fanItemsOf, inputsOf, unitRouteOf } from "./subloop";
import type { FanItem } from "./subloop";
import { INPUT_SELECTORS } from "./manifests";
import { loopCaseType } from "./memory";
import type { InputSelector, SubloopSpec } from "./manifests";
import type { LoopManifest } from "./loops";

const ENGINE: Actor = { kind: "system", id: "engine" };

/** What one call fired: the handoffs it made, the fan-outs it capped, each one it refused with the reason, and the receivers a spawn or request has now. */
export interface FireReport {
  made: string[];
  capped: string[];
  refused: { handoff: string; reason: string }[];
  /** Only when there are some: the publications whose declared handoffs are held (src/core/state/publication-hold.ts). */
  held?: string[];
}

/** The handoffs the case's loop declares, from the version its run bound (the current one for a case with no run); none for a loop with none. */
export function declsOf(state: Readonly<CaseState>, deps: Pick<EngineDeps, "loops" | "config">): HandoffDecl[] {
  return manifestOf(state, deps)?.handoffs ?? [];
}

/** The manifest of the loop version the case's run bound (the current one for a case with no run), or null. */
export function manifestOf(state: Readonly<CaseState>, deps: Pick<EngineDeps, "loops" | "config">): LoopManifest | null {
  const loops = deps.loops;
  if (loops === undefined) return null;
  const id = loopOf(state, deps.config.loops.default);
  const bound = state.loop.bound;
  const loop = bound === null || bound.loop !== id ? loops.current(id) : loops.atHash(id, bound.hash);
  return loop === null || typeof loop === "string" ? null : loop.manifest;
}

/**
 * Fires a handoff a lapsed deadline names (a notify or an escalate in the same case), once. There is no product: it carries a small record of the lapse in its
 * place, and its id is `deadline-<deadline>/<handoff>/0`, so a second pass finds it made. Nothing here signs, accepts or publishes for anyone.
 */
export function fireLapseHandoff(wb: Workbench, deps: Pick<EngineDeps, "loops" | "config" | "org">, session: CaseSession, decl: HandoffDecl): { made: string | null; refused: string | null } {
  const deadline = decl.on_deadline!;
  const run = `deadline-${deadline}`;
  const id = handoffId(run, decl.id, 0);
  if (session.state.handoffs?.made[id] !== undefined) return { made: null, refused: null };
  const started = session.state.deadline?.started.find((x) => x.id === deadline);
  const lapsed = session.state.deadline?.lapsed.find((x) => x.id === deadline);
  if (started === undefined || lapsed === undefined) return { made: null, refused: null };
  const meta = session.state.meta!;
  const product = { kind: "deadline-lapse", marking: meta.marking, deadline, due: started.due, lapsed_at: lapsed.at, case: session.id } as unknown as Product;
  const draft = { hash: sha256Hex(canonical(product as unknown as Json)), n: 0 };
  try {
    fireOne(wb, deps, session, { decl, slot: 0, item: null, product, draft, run, stage: `deadline:${deadline}`, sender: loopOf(session.state, deps.config.loops.default), publisher: null });
    return { made: id, refused: null };
  } catch (err) {
    if (!(err instanceof Refused || err instanceof TypeError)) throw err;
    return { made: null, refused: err.message.split("\n")[0]!.slice(0, 300) };
  }
}

/** Who signed the publish gate that published the entry: the last publish sign-off before it, else the one who passed the gate, else who published. */
export function publisherOf(entries: readonly Entry[], published: Entry): Signer | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.seq >= published.seq || e.run !== published.run) continue;
    if ((e.type === "gate.signed" || e.type === "gate.passed") && e.payload.gate === "publish") {
      const s = signerOf(e.actor);
      if (s !== null) return s;
    }
  }
  return signerOf(published.actor);
}

const matches = (decl: HandoffDecl, product: Product): boolean => {
  const on = decl.on_product;
  if (on === undefined || kindOf(product) !== on.kind) return false;
  if (on.variant !== undefined && product.variant !== on.variant) return false;
  if (decl.when?.disposition !== undefined && product.disposition !== decl.when.disposition) return false;
  if (decl.when?.route !== undefined && product.route !== decl.when.route) return false;
  if (decl.when?.inquiry !== undefined && product.inquiry !== decl.when.inquiry) return false;
  // 0.25.0: a request that goes to the unit a product names is made only when the product names one
  if (decl.signers?.seats_from === "unit" && product.unit === undefined) return false;
  return true;
};

/**
 * Fires every declared handoff whose product the run published, in product order (declaration order, then item order), for the case `senderId`. Writes the
 * sender's `handoff.capped` once per fan-out that offered more than its cap and `handoff.made` for each item within it; a handoff that cannot be made (an
 * unusable receiver loop, a rule that cannot be used, inputs the receiver does not take) is reported refused and writes nothing, the publish standing.
 */
export function fireHandoffs(wb: Workbench, deps: Pick<EngineDeps, "loops" | "config" | "org"> & Partial<Pick<EngineDeps, "registry">>, senderId: string): FireReport {
  const report: FireReport = { made: [], capped: [], refused: [] };
  const session: CaseSession = wb.session(senderId);
  const decls = declsOf(session.state, deps).filter((d) => d.on_product !== undefined);
  if (decls.length === 0) return report;
  const runId = session.state.run.id;
  if (runId === null) return report;
  const entries = session.entries();
  for (const pub of entries.filter((e) => e.type === "product.published" && e.run === runId)) {
    if (pub.type !== "product.published") continue;
    const state = session.state;
    const draft = state.drafts.findLast((d) => d.hash === pub.payload.draft_hash);
    if (draft === undefined) continue;
    const product = draft.product;
    // in a loop with a validate stage nothing fires until the verdict, or a person's resume past a failed one
    const standing = standingOf(session, pub, entries);
    if (standing.hold !== null) {
      if (decls.some((d) => matches(d, product))) (report.held ??= []).push(holdWords(standing.hold));
      continue;
    }
    const sender = loopOf(state, deps.config.loops.default);
    const publisher = publisherOf(entries, pub);
    for (const decl of decls) {
      if (!matches(decl, product)) continue;
      let items: { slot: number; item: FanItem | null }[] = [{ slot: 0, item: null }];
      if (decl.fan_out !== undefined) {
        // slice 22: a request to the owner (seats_from: owner) over controls goes to each entity's unit owner when the criterion's own lookups name the units
        const route = decl.fan_out.per === "controls" && decl.signers?.seats_from === "owner" && deps.registry !== undefined && deps.org?.org !== undefined
          ? unitRouteOf(state, session.blobs, (blob) => storedRows(session, deps.registry!, blob), (unit) => unitOwnerKind(deps.org!.org, unit)) : null;
        const f = fanItemsOf(product, decl.fan_out, controlOwnersOf(state, session.blobs), route);
        items = f.items.map((item, slot) => ({ slot, item }));
        if (f.capped.length > 0 && !(state.handoffs?.capped ?? []).some((c) => c.handoff === decl.id && c.run === runId)) {
          session.commit(() => [{ type: "handoff.capped", actor: ENGINE, payload: { handoff: decl.id, run: runId, offered: f.offered, kept: items.length } }]);
          report.capped.push(decl.id);
        }
      }
      for (const { slot, item } of items) {
        const id = handoffId(runId, decl.id, slot);
        if (session.state.handoffs?.made[id] !== undefined) continue;
        try {
          fireOne(wb, deps, session, { decl, slot, item, product, draft, run: runId, stage: pub.stage ?? "publish", sender, publisher, ...(standing.mark === null ? {} : { failed_validation: standing.mark }) });
          report.made.push(id);
        } catch (err) {
          if (!(err instanceof Refused || err instanceof TypeError)) throw err;
          report.refused.push({ handoff: id, reason: err.message.split("\n")[0]!.slice(0, 300) });
        }
      }
    }
  }
  return report;
}

/** The seat kind a unit's owner seat acts as: the seat `owner-<unit>` of the org, its first kind but requester; null when the org has no such seat. */
export function unitOwnerKind(org: { seats: readonly { id: string; acts_as: readonly string[] }[] }, unit: string): string | null {
  return org.seats.find((s) => s.id === `owner-${unit}`)?.acts_as.find((k) => k !== REQUESTER) ?? null;
}

interface One { decl: HandoffDecl; slot: number; item: FanItem | null; product: Product; draft: { hash: string; n: number }; run: string; stage: string; sender: string; publisher: Signer | null; failed_validation?: FailedValidation }

function fireOne(wb: Workbench, deps: Pick<EngineDeps, "loops" | "config" | "org">, session: CaseSession, o: One): void {
  const { decl, slot, item } = o;
  const state = session.state;
  const wantsCase = decl.edge === "spawn" || decl.edge === "request";
  let inputs: Record<string, Json> = {};
  let receiver: Parameters<Workbench["handOff"]>[2] = null;
  let made: ReturnType<typeof inputsOf> | null = null;
  if (wantsCase) {
    const target = deps.loops?.current(decl.loop!) ?? null;
    if (target === null) throw new Refused(`handoff ${decl.id}: the loop "${decl.loop}" is not usable here${deps.loops?.problems(decl.loop!)[0] === undefined ? "" : `: ${deps.loops.problems(decl.loop!)[0]}`}`);
    const given = decl.inputs ?? {};
    const bad = Object.values(given).find((s) => !Object.hasOwn(INPUT_SELECTORS, s));
    if (bad !== undefined) throw new Refused(`handoff ${decl.id}: ${JSON.stringify(bad)} is not an input selector`);
    const spec: SubloopSpec = {
      loop: decl.loop!, inputs: { ...given } as Record<string, InputSelector>, returns: {},
      ...(decl.fan_out === undefined ? {} : { edge: "async" as const, fan_out: { per: decl.fan_out.per, cap: decl.fan_out.cap, ...(decl.question === undefined ? {} : { question: decl.question }) } }),
    };
    made = inputsOf(state, spec, target.manifest.inputs, session.head().hash, item);
    inputs = made.inputs;
  }
  // a request or an escalate is accepted by the seats it names: the declared ones, or (seats_from: owner) the item's owner
  let rule = null as ReturnType<typeof handoffRule>;
  if (decl.edge === "request" || decl.edge === "escalate") {
    const sigs = decl.signers!;
    // 0.25.0: seats_from unit: the owner seat of the unit the product names (the analyst's statement; the publish gate's signer accepted it)
    const unitSeat = sigs.seats_from === "unit" ? (o.product.unit === undefined || deps.org?.org === undefined ? null : unitOwnerKind(deps.org.org, o.product.unit)) : null;
    if (sigs.seats_from === "unit" && unitSeat === null) throw new Refused(`handoff ${decl.id}: the org has no owner seat for the unit ${o.product.unit ?? "(none)"}`);
    const seats = sigs.seats_from === "unit" ? [unitSeat!] : sigs.seats_from === "owner" ? [item?.text.owner ?? ""] : [...(sigs.seats ?? [])];
    if (seats.some((s) => s === "")) throw new Refused(`handoff ${decl.id}: an item with no owner has no seat to accept it`);
    rule = handoffRule({ seats, sod: (sigs.sod ?? []) as never, quorum: 1 }, deps.org?.org ?? null, o.sender, decl.id);
    if (rule === null || "problem" in rule) throw new Refused(rule === null ? `handoff ${decl.id}: no rule` : rule.problem);
  }
  const to = decl.edge === "notify" ? { seat: decl.owner_seat ?? "" } : decl.edge === "escalate" ? { queue: decl.id, seat: rule === null || "problem" in rule ? "" : rule.seats[0]! } : null;
  if (to !== null && to.seat === "") throw new Refused(`handoff ${decl.id}: it names no seat`);
  const mk = makeHandoff({
    sender: session.id, state, decl, run: o.run, stage: o.stage, product: o.product, draft: o.draft, slot, item: item === null ? null : item.key, inputs,
    rule: rule === null || "problem" in rule ? null : rule, requested_by: decl.edge === "request" ? o.publisher : null, to, ...(o.failed_validation === undefined ? {} : { failed_validation: o.failed_validation }),
  });
  if (made !== null) {
    const meta = state.meta!;
    const type = loopCaseType(deps.loops, decl.loop!);
    receiver = {
      loop: decl.loop!, cards: made.cards, ...(type === null ? {} : { type, type_by: { kind: "system", id: "loop-default" } as Actor }),
      input: { ...made.case, title: `${meta.title} (handed off by ${meta.id})`, why: `handed off by ${meta.id}, run ${o.run}, handoff ${decl.id}`, marking: strictest(made.case.marking, mk.floor), ...withCompartments(unionCompartments(made.case.compartments, mk.compartments)) },
    };
  }
  wb.handOff(session.id, mk, receiver);
}

/** Whether the case is a receiver whose run waits for nothing but code: a spawn's, or a request that was accepted, with no run yet. */
export function dueOf(state: Readonly<CaseState>): boolean {
  const r = state.handoffs?.received;
  return r !== undefined && r !== null && state.run.status === "none" && (r.edge === "spawn" || (r.edge === "request" && r.status === "accepted"));
}

/**
 * For a host with no hub (the synth commands): fires the case's declared handoffs, then starts the run of each receiver code owes one, to its first gate
 * (passing none), and settles any decided request in its sender. Returns what it made and started.
 */
export async function carryHandoffs(wb: Workbench, deps: Pick<EngineDeps, "loops" | "config" | "org"> & Partial<Pick<EngineDeps, "registry">>, engineOf: (id: string) => { start(actor: Actor): void; advance(): Promise<unknown> }, senderId: string): Promise<{ made: string[]; started: string[]; refused: string[] }> {
  const report = fireHandoffs(wb, deps, senderId);
  const started: string[] = [];
  for (const id of report.made) {
    const receiver = wb.session(senderId).state.handoffs?.made[id]?.receiver?.case;
    if (receiver === undefined || !dueOf(wb.session(receiver).state)) continue;
    const engine = engineOf(receiver);
    engine.start(ENGINE);
    await engine.advance();
    started.push(receiver);
  }
  wb.reconcileHandoffs();
  return { made: report.made, started, refused: report.refused.map((r) => `${r.handoff}: ${r.reason}`) };
}
