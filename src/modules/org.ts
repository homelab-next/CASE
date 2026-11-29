// The org the configuration names (`org: <id>`): a manifest of kind org in a trusted root, checked against the NICE roles index and the
// configuration's own person and view. With no `org` key there is nothing to load: the small-org default (src/core/org.ts) is code.
import { canonical } from "../core/canonical";
import type { Json } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import { orgOf, orgProblem, REQUESTER } from "../core/org";
import type { Org, OrgContext } from "../core/org";
import { loadRoles } from "../reference/roles";
import type { Config } from "./config";
import type { Registry } from "./registry";

/** An org as a run binds it: the org with every default filled, its canonical bytes and their sha256. */
export interface LoadedOrg { org: Org; bytes: string; hash: string }

let kinds: Pick<OrgContext, "seatKinds" | "roleSeat"> | null = null;
/** The seat kinds (each role's seat in the roles index, and requester) and each NICE work role's seat, read once. */
function seatKinds(): Pick<OrgContext, "seatKinds" | "roleSeat"> {
  if (kinds === null) {
    const index = loadRoles();
    const roleSeat = new Map(index.roles.map((r): [string, string] => [r.id, r.seat]));
    kinds = { seatKinds: new Set([...roleSeat.values(), REQUESTER]), roleSeat };
  }
  return kinds;
}

/**
 * The org `config.org` names, or null when it names none. A problem when no trusted root holds an org manifest of that id (a refused org
 * manifest, from an untrusted or an imported root, is named), when orgProblem refuses its body, when `config.user` is not one of its
 * persons, or when `config.role` is not a view of a seat that person holds at some time (the server's view does not change mid-run).
 */
export function loadOrg(registry: Registry, config: Pick<Config, "org" | "user" | "role" | "synthetic">): LoadedOrg | null | { problem: string } {
  if (config.org === null) return null;
  const id = config.org;
  const m = registry.get("org", id);
  if (m === null) {
    const refused = registry.problems.filter((p) => /\borg manifest\b/.test(p.error)).map((p) => `${p.path}: ${p.error}`);
    return { problem: `the configuration names org "${id}", but no trusted root holds an org manifest with that id${refused.length === 0 ? "" : `; refused: ${refused.join("; ")}`}` };
  }
  const problem = orgProblem(m.body, { synthetic: config.synthetic, ...seatKinds() });
  if (problem !== null) return { problem: `org "${id}" (${m.path}) does not load: ${problem}` };
  const org = orgOf(m.body);
  const person = org.persons.find((p) => p.id === config.user);
  if (person === undefined) return { problem: `org "${id}" does not list the configuration's user "${config.user}" as a person` };
  const held = new Set(person.holds.map((h) => h.seat));
  const views = [...new Set(org.seats.filter((s) => held.has(s.id)).flatMap((s) => s.views))];
  if (!views.includes(config.role)) {
    return { problem: `the configuration's role "${config.role}" is not a view of a seat "${config.user}" holds in org "${id}" (its views: ${views.join(", ") || "none"})` };
  }
  const bytes = canonical(org as unknown as Json);
  return { org, bytes, hash: sha256Hex(bytes) };
}
