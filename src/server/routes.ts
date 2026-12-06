// What every table of routes shares, and the one place a library adds its own. A registered route is answered behind the same guard and the
// same role check as a built-in one (app.ts), and after them, so it takes no built-in route's address.
import { isPlainObject } from "../core/canonical";
import type { Reading } from "./roles";

/** What a handler is given. `body` reads and parses the request's JSON, refusing more than 1 MiB as it reads. */
export interface Call { req: Request; url: URL; params: string[]; body(): Promise<unknown> }
export type Kind = "page" | "api" | "download";
export interface Route {
  method: "GET" | "POST"; path: RegExp;
  /** What the route reads, or the command it does: the one thing the role check looks at. */
  needs: { read: Reading } | { command: string } | { commandInBody: true };
  kind: Kind;
  handle(call: Call): Response | Promise<Response>;
}

export const json = (status: number, body: unknown): Response => Response.json(body, { status });
export const refused = (status: number, ...reasons: string[]): Response => json(status, { ok: false, refused: reasons });

/** The body as an object with only the given fields, or why it is refused. */
export function fieldsOf(body: unknown, allowed: string[]): Record<string, unknown> | string {
  if (!isPlainObject(body)) return "the body must be a JSON object";
  if (Object.hasOwn(body, "actor")) return "the server names the actor";
  const extra = Object.keys(body).find((k) => !allowed.includes(k));
  if (extra !== undefined) return `the body has a field it should not have: ${extra.slice(0, 40)}`;
  return body;
}

/** A path parameter, decoded; null when it does not decode. */
export const decoded = (raw: string): string | null => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
};

const added: Route[] = [];
/** Adds routes to every app made after this. Returns the function that takes them out again. */
export function registerRoutes(...routes: Route[]): () => void {
  added.push(...routes);
  return () => { for (const r of routes) { const at = added.indexOf(r); if (at >= 0) added.splice(at, 1); } };
}
export const registeredRoutes = (): readonly Route[] => [...added];
