// The links read and the accept and decline routes of a requested handoff (slice 19). The read says ids, edge, loop and status of every link, both directions,
// and the request the case awaits (who may decide it, and whether this person may now); it never holds a card, a product or a query. The routes name the actor
// themselves (a person; a persona only when the body names one of the bound org's and the setup is synthetic), call the workbench's acceptance at the seat's gate
// and, for an accepted request, start the receiver's run by code. They pass no gate and sign nothing for anyone.
import { isPlainObject } from "../core/canonical";
import { signerId } from "../core/org";
import { Refused } from "../core/refused";
import type { CaseSession } from "../core/session";
import { linksOf, signerOf } from "../core/state";
import { heldOf } from "../core/state/publication-hold";
import { lockTextOf } from "../pipeline/held";
import type { Actor } from "../core/types";
import type { AwaitingView, LinksView } from "../core/wire";
import type { EngineDeps } from "../pipeline/engine";
import { checkAccept } from "../pipeline/handoffs";
import type { CaseHub } from "./hub";
import type { Reading } from "./roles";

export interface LinksRouteDeps { hub: CaseHub; deps: EngineDeps; user: string; now: () => string; shown: (text: string) => string }
export interface LinksCall { req: Request; url: URL; params: string[]; body(): Promise<unknown> }
export type LinksRoute =
  | { method: "GET"; path: RegExp; needs: { read: Reading }; kind: "api"; handle(call: LinksCall): Response | Promise<Response> }
  | { method: "POST"; path: RegExp; needs: { command: string }; kind: "api"; handle(call: LinksCall): Response | Promise<Response> };

const json = (status: number, body: unknown): Response => Response.json(body, { status });
const refused = (status: number, ...reasons: string[]): Response => json(status, { ok: false, refused: reasons });

/** The request the case awaits or decided, or null when it was handed none to decide. */
export function awaitingOf(session: CaseSession, deps: EngineDeps, user: string, at: string): AwaitingView | null {
  const r = session.state.handoffs?.received;
  if (r === undefined || r === null || !r.requested) return null;
  const rule = r.rule ?? { seats: [], sod: [] };
  const base = {
    id: r.id, edge: r.edge, sender: r.sender.case, requested_by: r.requested_by === null ? null : signerId(r.requested_by), seats: [...rule.seats], sod: [...rule.sod],
    note: r.decided?.note ?? null, decided_by: r.decided === null ? null : signerId(r.decided.signer), simulated: r.decided?.simulated === true,
  };
  if (r.status !== "requested") return { ...base, status: r.status === "accepted" ? "accepted" : "declined", may: false, why: "this request is decided" };
  try {
    checkAccept({ org: deps.org?.org ?? null, rule: { gate: "handoff", stage: "handoff", seats: rule.seats, quorum: 1, sod: rule.sod, options: null, from: { stage: true, org: [] } }, requested_by: r.requested_by, at }, { kind: "human", id: user }, {});
    return { ...base, status: "requested", may: true, why: null };
  } catch (error) {
    if (error instanceof Refused) return { ...base, status: "requested", may: false, why: error.message };
    throw error;
  }
}

/** The links read of a case. */
export function linksView(hub: CaseHub, id: string, deps: EngineDeps, user: string, at: string): LinksView {
  const session = hub.read(id);
  const held = heldOf(session.entries(), session.state.run.id, lockTextOf(session));
  return { links: linksOf(session.state), awaiting: awaitingOf(session, deps, user, at), problems: hub.handoffProblems(id), ...(held.length === 0 ? {} : { held }) };
}

const KEYS = ["note", "seat", "persona"];

/** The routes, for app.ts's table. */
export function linksRoutes(d: LinksRouteDeps): LinksRoute[] {
  const decide = (accepted: boolean) => async ({ params, body }: LinksCall): Promise<Response> => {
    const asked = await body();
    if (!isPlainObject(asked)) return refused(400, "the body must be a JSON object");
    if (Object.hasOwn(asked, "actor")) return refused(400, "the server names the actor");
    const extra = Object.keys(asked).find((k) => !KEYS.includes(k));
    if (extra !== undefined) return refused(400, `the body has a field it should not have: ${extra.slice(0, 40)}`);
    for (const k of KEYS) if (asked[k] !== undefined && typeof asked[k] !== "string") return refused(400, `${k} is text`);
    const id = params[0]!;
    d.hub.read(id);
    let actor: Actor = { kind: "human", id: d.user };
    let played_by: string | undefined;
    const persona = asked.persona as string | undefined;
    if (persona !== undefined) {
      // a persona only in a synthetic setup, only one of its org's; the person who made it act is recorded
      try {
        actor = d.hub.personaFor(id, persona);
      } catch (error) {
        if (error instanceof Refused) return refused(409, ...error.reasons.map((r) => d.shown(r)));
        throw error;
      }
      played_by = d.user;
    }
    try {
      await d.hub.decideHandoff(id, actor, { ...(asked.seat === undefined ? {} : { seat: asked.seat as string }), ...(asked.note === undefined ? {} : { note: asked.note as string }) }, accepted, d.now(), played_by);
    } catch (error) {
      if (error instanceof Refused) return refused(409, ...error.reasons.map((r) => d.shown(r)));
      throw error;
    }
    const session = d.hub.read(id);
    return json(200, { ok: true, seq: session.head().seq, status: session.state.handoffs?.received?.status ?? null, by: signerOf(actor) === null ? null : signerId(signerOf(actor)!) });
  };
  return [
    { method: "GET", path: /^\/api\/cases\/([^/]+)\/links$/, needs: { read: "links" }, kind: "api", handle: ({ params }) => json(200, linksView(d.hub, params[0]!, d.deps, d.user, d.now())) },
    { method: "POST", path: /^\/api\/cases\/([^/]+)\/handoff\/accept$/, needs: { command: "accept_handoff" }, kind: "api", handle: decide(true) },
    { method: "POST", path: /^\/api\/cases\/([^/]+)\/handoff\/decline$/, needs: { command: "decline_handoff" }, kind: "api", handle: decide(false) },
  ];
}
