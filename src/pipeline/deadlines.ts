// Deadline clocks, the host's side (slice 20). One pass over the loaded cases, a pure function of their ledgers and `now`: it starts a deadline a signed gate starts
// (idempotent; a fired deadline starts in its case's first commit), marks one met when a product of its kind was published at or before its due time, marks one
// lapsed when `now` is past its due time and no such product was, and fires the declared handoffs a lapse names. A lapse notifies and nothing else: it signs, accepts,
// publishes and closes nothing, and a second pass writes nothing.
import { kindOf } from "../core/envelope";
import { withinMs } from "../core/deadline";
import type { DeadlineDecl } from "../core/deadline";
import type { CaseSession } from "../core/session";
import type { Actor } from "../core/types";
import type { Workbench } from "../core/workbench";
import type { EngineDeps } from "./engine";
import { fireLapseHandoff, manifestOf } from "./fire";

const ENGINE: Actor = { kind: "system", id: "engine" };
export interface PassReport { started: string[]; met: string[]; lapsed: string[]; notified: string[]; refused: { id: string; reason: string }[] }

/** The instant `due`: `from` plus `within`, as a UTC timestamp. */
export const dueAt = (from: string, within: string): string => new Date(Date.parse(from) + withinMs(within)!).toISOString();

/** The draft hash of the first product the case published at or before `due` whose kind (and variant) the deadline names, or null. */
function metBy(s: CaseSession, decl: DeadlineDecl, due: string): string | null {
  for (const e of s.entries()) {
    if (e.type !== "product.published" || e.ts > due) continue;
    const draft = s.state.drafts.findLast((d) => d.hash === e.payload.draft_hash);
    if (draft === undefined || kindOf(draft.product) !== decl.product.kind) continue;
    if (decl.product.variant !== undefined && draft.product.variant !== decl.product.variant) continue;
    return e.payload.draft_hash;
  }
  return null;
}

export function passDeadlines(wb: Workbench, deps: Pick<EngineDeps, "loops" | "config" | "org">, o: { now: string }): PassReport {
  const report: PassReport = { started: [], met: [], lapsed: [], notified: [], refused: [] };
  for (const c of wb.listCases()) {
    const s = wb.session(c.id);
    const man = manifestOf(s.state, deps);
    const decls = man?.deadlines ?? [];
    if (decls.length === 0) continue;
    for (const decl of decls) {
      const key = `${s.id}/${decl.id}`;
      let started = s.state.deadline?.started.find((x) => x.id === decl.id);
      if (started === undefined && decl.starts !== "fired") {
        const stage = decl.starts.signed;
        const signed = s.entries().find((e) => e.type === "gate.signed" && e.payload.stage === stage);
        if (signed !== undefined) {
          s.commit((st) => (st.deadline?.started.some((x) => x.id === decl.id) ? [] : [{ type: "deadline.started", actor: ENGINE, payload: { id: decl.id, due: dueAt(signed.ts, decl.within), started_by: { kind: "signed", seq: signed.seq } } }]));
          started = s.state.deadline?.started.find((x) => x.id === decl.id);
          report.started.push(key);
        }
      }
      if (started === undefined) continue;
      const done = s.state.deadline!.met.some((x) => x.id === decl.id) || s.state.deadline!.lapsed.some((x) => x.id === decl.id);
      if (done) continue;
      const hash = metBy(s, decl, started.due);
      if (hash !== null) {
        s.commit((st) => (st.deadline?.met.some((x) => x.id === decl.id) || st.deadline?.lapsed.some((x) => x.id === decl.id) ? [] : [{ type: "deadline.met", actor: ENGINE, payload: { id: decl.id, draft_hash: hash } }]));
        report.met.push(key);
      } else if (o.now > started.due) {
        const last = s.entries(s.state.seq - 1, 1)[0]?.ts ?? "";
        const at = o.now > last ? o.now : last;
        s.commit((st) => (st.deadline?.met.some((x) => x.id === decl.id) || st.deadline?.lapsed.some((x) => x.id === decl.id) ? [] : [{ type: "deadline.lapsed", actor: ENGINE, payload: { id: decl.id, at } }]), { at });
        report.lapsed.push(key);
      }
    }
    // the handoffs a lapse names: made once each, completed by the next pass if a stop came between the lapse and them
    for (const h of man?.handoffs ?? []) {
      if (h.on_deadline === undefined || !(s.state.deadline?.lapsed ?? []).some((x) => x.id === h.on_deadline)) continue;
      const r = fireLapseHandoff(wb, deps, s, h);
      if (r.made !== null) report.notified.push(r.made);
      if (r.refused !== null) report.refused.push({ id: `${s.id}/${h.id}`, reason: r.refused });
    }
  }
  return report;
}
