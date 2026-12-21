// MITRE ATT&CK as the card tags and the ATT&CK lens use it: one vendored release, read from reference/attack/enterprise-attack.json (made by tools/gen-attack.ts).
// Nothing here reads the network; the data is bundled with the page. Browser-safe.
import data from "../../reference/attack/enterprise-attack.json";

/**
 * The two decisions Matt may change, in one place. `agentMayPropose`: an agent may suggest a tag (a person still accepts it); false makes tags person-only,
 * and the agent's tool refuses. `matrices`: which ATT&CK matrices a tag may name; this version has Enterprise only.
 */
export const ATTACK_DECISIONS = { agentMayPropose: true, matrices: ["enterprise-attack"] as readonly string[] } as const;
/** The most open tag proposals one card may have: an eager agent proposing a technique for everything buries the matrix. */
export const MAX_OPEN_TAG_PROPOSALS_PER_CARD = 3;

export interface Tactic { id: string; shortname: string; name: string }
export interface Technique { id: string; name: string; tactics: string[]; deprecated: boolean; revoked: boolean }
interface AttackData { domain: string; attack_version: string; source: { url: string; sha256: string }; notice: string[]; tactics: Tactic[]; techniques: Technique[] }
const DATA = data as AttackData;

/** The ATT&CK release the vendored data is. A new tag records it. */
export const ATTACK_VERSION: string = DATA.attack_version;
export const ATTACK_SOURCE: Readonly<{ url: string; sha256: string }> = DATA.source;
export const ATTACK_NOTICE: readonly string[] = DATA.notice;
/** The matrix's tactics in its own order. */
export const TACTICS: readonly Tactic[] = DATA.tactics;
export const TECHNIQUES: readonly Technique[] = DATA.techniques;

const BY_ID = new Map(DATA.techniques.map((t) => [t.id, t]));
const TACTIC_BY_SHORT = new Map(DATA.tactics.map((t) => [t.shortname, t]));
const ID = /^T\d{4}(\.\d{3})?$/;

export const techniqueOf = (id: string): Technique | null => BY_ID.get(id) ?? null;
export const tacticOf = (shortname: string): Tactic | null => TACTIC_BY_SHORT.get(shortname) ?? null;

/** Why a new tag may not name `id`, or null when it may. The one check a person's tag and an agent's proposal both pass. */
export function tagRefusal(id: unknown): string | null {
  if (typeof id !== "string" || !ID.test(id)) return `"${String(id).slice(0, 40)}" is not an ATT&CK technique id (such as T1078 or T1078.004)`;
  const t = BY_ID.get(id);
  if (t === undefined) return `${id} is not in ATT&CK ${ATTACK_VERSION} (Enterprise)`;
  if (t.revoked) return `${id} (${t.name}) is revoked in ATT&CK ${ATTACK_VERSION}; it may not be used for a new tag`;
  if (t.deprecated) return `${id} (${t.name}) is deprecated in ATT&CK ${ATTACK_VERSION}; it may not be used for a new tag`;
  return null;
}

/** Techniques whose id or name holds every word of `query`, usable ones first; for the search box on a card. */
export function searchTechniques(query: string, limit = 12): Technique[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return [];
  const hits = DATA.techniques.filter((t) => { const hay = `${t.id} ${t.name}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
  const usable = (t: Technique): number => (t.revoked || t.deprecated ? 1 : 0);
  return hits.sort((a, b) => usable(a) - usable(b) || (a.id < b.id ? -1 : 1)).slice(0, limit);
}
