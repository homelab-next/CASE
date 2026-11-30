// The org the configuration names (`org: <id>`): a manifest of kind org in a trusted root, checked against the NICE roles index and the
// configuration's own person and view. With no `org` key there is nothing to load: the small-org default (src/core/org.ts) is code.
import { canonical } from "../core/canonical";
import type { Json } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import { orgOf, orgProblem } from "../core/org";
import type { Org, OrgContext } from "../core/org";
import { orgKinds } from "../reference/roles";
import { loadConfig, rootsOf } from "./config";
import type { Config } from "./config";
import { loadRegistry } from "./registry-record";
import type { Registry } from "./registry";

/** An org as a run binds it: the org with every default filled, its canonical bytes and their sha256. */
export interface LoadedOrg { org: Org; bytes: string; hash: string }

/** The seat kinds (each role's seat in the roles index, and requester) and each NICE work role's seat, read once (the roles index's). */
const seatKinds = (): Pick<OrgContext, "seatKinds" | "roleSeat"> => orgKinds();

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

/**
 * What verify takes from the setup a configuration file names: whether it is a synthetic setup's (a synth.json beside it, the mark the live path uses) and the
 * sha256 of each org file the setup's roots hold, as the loader binds it. Null when the configuration cannot be read (verify then says the setup is not available).
 */
export function setupCheckOf(configPath: string): { synthetic: boolean; orgHashes: ReadonlySet<string> } | null {
  try {
    const config = loadConfig({ path: configPath });
    const registry = loadRegistry(rootsOf(config));
    const orgHashes = new Set<string>();
    for (const m of registry.all("org")) {
      if (orgProblem(m.body, { synthetic: config.synthetic, ...seatKinds() }) !== null) continue;
      orgHashes.add(sha256Hex(canonical(orgOf(m.body) as unknown as Json)));
    }
    return { synthetic: config.synthetic, orgHashes };
  } catch {
    return null;
  }
}
