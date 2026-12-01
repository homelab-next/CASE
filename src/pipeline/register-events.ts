// The register event sources (slice 21): `register.expiry` (an exception's expiry, or a POA&M item's due instant, passed with its version still the standing one) and
// `register.claim` (a claim that a POA&M item is fixed). Each is a PURE function of the register store's fold and the clock: the same ledger and the same instants give
// the same events, a replay decides what the live run decided, and a source never writes to the store (an expiry signs, renews, revokes and closes nothing: it only opens
// a case, through the trigger machinery, which stops at its first gate). Nothing here reads `<synth>/truth/`.
import { isInstant } from "../core/clock";
import type { Signer } from "../core/org";
import { baseOf } from "../core/register";
import type { RegisterEntry, RegisterState } from "../core/register";
import { isRegisterKey } from "../core/registerguards";
import { isObj } from "../core/state/guards";
import { isSigner, registerOccurrence } from "../core/trigger";
import type { FiredRegister } from "../core/trigger";
import type { EventDue, EventSource } from "./triggers";

/** A claim that a POA&M item is fixed: its key, who claims and when (a synthetic setup's public claims file; a real setup has none). */
export interface Claim { key: string; claimed_by: Signer; at: string }
/** At most this many claims in a file. */
export const CLAIMS_MAX = 200;

/** Why a claims file is not usable (format 1, at most 200 claims, each `{ key, claimed_by, at }` and nothing else), or null. */
export function claimsProblem(x: unknown): string | null {
  if (!isObj(x) || Object.keys(x).sort().join() !== "claims,format" || x.format !== 1 || !Array.isArray(x.claims)) return "a claims file is { format: 1, claims: [...] }";
  if (x.claims.length > CLAIMS_MAX) return `a claims file holds at most ${CLAIMS_MAX} claims`;
  for (const c of x.claims) {
    if (!isObj(c) || Object.keys(c).sort().join() !== "at,claimed_by,key") return "a claim is { key, claimed_by, at }";
    if (!isRegisterKey(c.key)) return "a claim's key is the key of a register item";
    if (!isSigner(c.claimed_by)) return "a claim's claimed_by is { person } or { persona }";
    if (!isInstant(c.at)) return "a claim's at is a UTC instant";
  }
  return null;
}

const lt = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const ENTITY = "entity";
const observables = (r: FiredRegister): { type: string; value: string }[] => r.subject.entities.map((value) => ({ type: ENTITY, value }));

function expiryDue(s: Readonly<RegisterState>, after: string, until: string): EventDue[] {
  const out: EventDue[] = [];
  for (const all of Object.values(s.byKey)) {
    // every version's own expiry in this interval fires if that version was the standing one at its instant (a later renewal, decided after it, does not hide it)
    const vs = all.filter((v) => v.body.at <= until);
    for (let k = 0; k < vs.length; k++) {
      const base = vs[k]!;
      if ((base.op !== "grant" && base.op !== "renew" && base.op !== "open") || base.body.expiry === null) continue;
      const at = base.body.expiry;
      if (!(at > after && at <= until)) continue;
      let j = -1;
      for (let x = 0; x < vs.length; x++) if (vs[x]!.body.at <= at) j = x;
      while (j >= 0 && vs[j]!.op === "reject") j--;
      if (j !== k) continue;
      const register: FiredRegister = { register: base.register, key: base.key, n: base.n, reason: "expiry", source_case: base.source.case, subject: { control: base.body.subject.control, entities: [...base.body.subject.entities] } };
      const what = base.register === "exceptions" ? `The exception ${base.id} for control ${base.body.subject.control} has reached its expiry. Is it still needed (renew it), no longer needed (let it lapse or revoke it), or does the control now hold?`
        : `The plan-of-action item ${base.id} for control ${base.body.subject.control} is past its due date and still open. Is it fixed, and if not, what is the new plan?`;
      out.push({ key: registerOccurrence(base.register, base.key, base.n, "expiry"), at, title: `${base.register} ${base.key} reached ${at}`, question: what, observables: observables(register), window: { from: base.body.at, to: at }, register });
    }
  }
  return out;
}

function claimDue(s: Readonly<RegisterState>, claims: readonly Claim[], after: string, until: string): EventDue[] {
  const out = new Map<string, EventDue>();
  for (const c of [...claims].sort((a, b) => lt(a.at, b.at) || lt(a.key, b.key))) {
    if (!(c.at > after && c.at <= until)) continue;
    const vs: RegisterEntry[] = (s.byKey[`poam/${c.key}`] ?? []).filter((v) => v.body.at <= c.at);
    if (vs.length === 0) continue;
    const base = baseOf(vs, vs.length - 1);
    // a claim is on an item that is open: its standing version is an `open`, not a close
    if (base === null || base.op !== "open") continue;
    const last = vs[vs.length - 1]!;
    const key = registerOccurrence("poam", c.key, last.n, "claim");
    if (out.has(key)) continue;
    const register: FiredRegister = {
      register: "poam", key: c.key, n: last.n, reason: "claim", source_case: last.source.case, subject: { control: base.body.subject.control, entities: [...base.body.subject.entities] }, claimed_by: { ...c.claimed_by } as Signer,
    };
    out.set(key, {
      key, at: c.at, title: `poam ${c.key} claimed fixed`, question: `The plan-of-action item ${base.id} for control ${base.body.subject.control} is claimed fixed. Does the control hold over a fresh window?`,
      observables: observables(register), window: { from: base.body.at, to: c.at }, register,
    });
  }
  return [...out.values()];
}

/** `register.expiry` over the store's fold (null: a workbench with no store, which has no events). */
export function registerExpirySource(state: () => Readonly<RegisterState> | null): EventSource {
  return { due: (subject, after, until) => { const s = subject === "register.expiry" ? state() : null; return s === null ? [] : expiryDue(s, after, until).sort(byTime); } };
}
/** `register.claim` over the store's fold and a list of claims (a synthetic setup's). */
export function registerClaimSource(state: () => Readonly<RegisterState> | null, claims: () => readonly Claim[]): EventSource {
  return { due: (subject, after, until) => { const s = subject === "register.claim" ? state() : null; return s === null ? [] : claimDue(s, claims(), after, until).sort(byTime); } };
}
const byTime = (a: EventDue, b: EventDue): number => lt(a.at, b.at) || lt(a.key, b.key);

/** The sources given, as one (a null is no source); null when none is left. */
export function composeSources(...sources: (EventSource | null)[]): EventSource | null {
  const list = sources.filter((x): x is EventSource => x !== null);
  if (list.length === 0) return null;
  return { due: (subject, after, until) => list.flatMap((x) => x.due(subject, after, until)) };
}
