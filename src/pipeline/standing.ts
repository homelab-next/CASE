// A standing budget, the host's side (slice 20). Everything here is a pure function of the loaded cases' ledgers, so a replay finds what the live run found. A grant
// is a person's, written in the plan.accepted commit; the engine binds the earliest open grant of the same loop and trigger in a fired case's first commit; a person's
// plan acceptance draws on it (one commit); the engine mirrors each draw in the grant's ledger (`standing.settled`, idempotent). Nothing here accepts a plan, signs,
// publishes or spends: a draw only supplies the budget a person would have typed at the plan gate.
import type { GrantedPayload, GrantRef, BoundPayload } from "../core/standing";
import { canonical } from "../core/canonical";
import type { Json } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import type { Actor } from "../core/types";
import type { Workbench } from "../core/workbench";

/** The hash a bound grant carries: of the grant's own payload (without the seq the fold adds). */
export const grantHash = (g: GrantedPayload): string => sha256Hex(canonical(g as unknown as Json));

const ENGINE: Actor = { kind: "system", id: "engine" };

/** What the plan gate asks of the host: how many uses a grant has had across the loaded cases, and whether its case (when loaded) revoked it. */
export interface StandingHost { status(grant: GrantRef): { used: number; drawn: number; revoked: boolean; known: boolean } }

export interface OpenGrant { case: string; grant: GrantedPayload & { seq: number }; ts: string; used: number; drawn: number; revoked: boolean }

/** The `case/plan` keys of every draw of `grant`: the loaded drawing cases' own, and the grant's settled mirror (a drawing case that is no longer here). */
function drawKeys(wb: Workbench, grant: GrantRef): Map<string, number> {
  const keys = new Map<string, number>();
  for (const c of wb.listCases()) {
    const st = wb.session(c.id).state.standing;
    if (st === undefined) continue;
    for (const d of st.drew) if (d.grant.case === grant.case && d.grant.id === grant.id) keys.set(`${c.id}/${d.plan}`, Object.values(d.steps).reduce((a, b) => a + b, 0));
    if (c.id === grant.case) for (const x of st.settled) if (x.id === grant.id) if (!keys.has(`${x.case}/${x.plan}`)) keys.set(`${x.case}/${x.plan}`, x.amount);
  }
  return keys;
}

export function standingHostOf(wb: Workbench): StandingHost {
  return {
    status: (grant) => {
      let revoked = false, known = false;
      try {
        const st = wb.session(grant.case).state.standing;
        known = st?.granted.some((g) => g.id === grant.id) === true;
        revoked = st?.revoked.some((r) => r.id === grant.id) === true;
      } catch { /* the grant's case is not here */ }
      const keys = drawKeys(wb, grant);
      return { used: keys.size, drawn: [...keys.values()].reduce((a, b) => a + b, 0), revoked, known };
    },
  };
}

/** Every grant of the loaded cases for this loop and trigger, earliest first (by its entry's time, then its case and id). */
export function openGrants(wb: Workbench, loop: string, trigger: string): OpenGrant[] {
  const out: OpenGrant[] = [];
  for (const c of wb.listCases()) {
    const s = wb.session(c.id);
    for (const g of s.state.standing?.granted ?? []) {
      if (g.loop !== loop || g.trigger !== trigger) continue;
      const ts = s.entries(g.seq - 1, 1)[0]?.ts ?? "";
      const keys = drawKeys(wb, { case: c.id, id: g.id, hash: "" });
      out.push({ case: c.id, grant: g, ts, used: keys.size, drawn: [...keys.values()].reduce((a, b) => a + b, 0), revoked: s.state.standing!.revoked.some((r) => r.id === g.id) });
    }
  }
  return out.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.case < b.case ? -1 : a.case > b.case ? 1 : a.grant.id < b.grant.id ? -1 : 1));
}

/** The grant a case fired for `loop`/`trigger` at `occurrence` binds: the earliest not revoked, not expired at the occurrence, with a use left. Null when none. */
export function bindingFor(wb: Workbench, loop: string, trigger: string, occurrence: string): BoundPayload | null {
  const g = openGrants(wb, loop, trigger).find((x) => !x.revoked && x.grant.until > occurrence && x.used < x.grant.uses && x.drawn < x.grant.total);
  if (g === undefined) return null;
  const { seq: _seq, ...terms } = g.grant;
  return { grant: { case: g.case, id: g.grant.id, hash: grantHash(terms) }, terms: { ...terms, steps: [...terms.steps] } };
}

/** Writes `standing.settled` in each grant's case for each draw of it a loaded case made, once; a stop between drew and settled is completed by the next call. */
export function reconcileStanding(wb: Workbench): number {
  let n = 0;
  for (const c of wb.listCases()) {
    const drawer = wb.session(c.id);
    for (const d of drawer.state.standing?.drew ?? []) {
      let grantor;
      try { grantor = wb.session(d.grant.case); } catch { continue; }
      const st = grantor.state.standing;
      if (st === undefined || !st.granted.some((g) => g.id === d.grant.id)) continue;
      if (st.settled.some((x) => x.id === d.grant.id && x.case === c.id && x.plan === d.plan)) continue;
      const entry = drawer.entries(d.seq - 1, 1)[0];
      if (entry === undefined) continue;
      const amount = Object.values(d.steps).reduce((a, b) => a + b, 0);
      grantor.commit((s) => (s.standing?.settled.some((x) => x.id === d.grant.id && x.case === c.id && x.plan === d.plan) ? [] : [{ type: "standing.settled", actor: ENGINE, payload: { id: d.grant.id, case: c.id, plan: d.plan, amount, head: { seq: d.seq, hash: entry.hash } } }]));
      n++;
    }
  }
  return n;
}
