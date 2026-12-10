// SPDX-License-Identifier: Apache-2.0
// The NICE Workforce Framework components (NIST SP 800-181 Rev. 1), read from the committed JSON and joined into work roles with their
// tasks, knowledge and skills. Pure apart from loadNice's one file read: no network, no clock. A role is found by its words in code
// (rolesFor), never by a model, and its Markdown text, held in LOADOUT, read on request (roleText).
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isObj } from "../core/state/guards";

/** The committed components file. A newer release goes beside it and this name changes. */
export const NICE_FILE = join(import.meta.dir, "..", "..", "reference", "nice", "v2-2-0_nf_components.json");

export interface NiceStatement { id: string; text: string }
export interface NiceRole {
  id: string;
  title: string;
  text: string;
  category: string;
  opm: string[];
  tasks: NiceStatement[];
  knowledge: NiceStatement[];
  skills: NiceStatement[];
}
export interface NiceArea { id: string; title: string; text: string; knowledge: NiceStatement[]; skills: NiceStatement[] }
export interface NiceCategory { id: string; title: string; text: string }
export interface Nice {
  version: string;
  categories: NiceCategory[];
  roles: NiceRole[];
  areas: NiceArea[];
  role(id: string): NiceRole | undefined;
}

interface RawElement { element_type: string; element_identifier: string; title: string; text: string }
interface RawRelationship { source_element_identifier: string; dest_element_identifier: string }

const byId = <T extends { id: string }>(a: T, b: T): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The components file's JSON joined into categories, roles and competency areas; a file of another shape is refused. */
export function parseNice(raw: unknown): Nice {
  if (!isObj(raw) || !Array.isArray(raw.documents) || !Array.isArray(raw.elements) || !Array.isArray(raw.relationships)) {
    throw new Error("the NICE components file has no documents, elements or relationships");
  }
  const doc = raw.documents[0];
  const version = isObj(doc) && typeof doc.version === "string" ? doc.version : null;
  if (version === null) throw new Error("the NICE components file names no version");
  const elements = new Map<string, RawElement>();
  for (const e of raw.elements as RawElement[]) elements.set(e.element_identifier, e);
  const out = new Map<string, string[]>();
  for (const r of raw.relationships as RawRelationship[]) {
    const list = out.get(r.source_element_identifier) ?? [];
    list.push(r.dest_element_identifier);
    out.set(r.source_element_identifier, list);
  }
  const linked = (id: string, type: string): NiceStatement[] =>
    [...new Set(out.get(id) ?? [])].map((d) => elements.get(d)).filter((e): e is RawElement => e !== undefined && e.element_type === type)
      .map((e) => ({ id: e.element_identifier, text: e.text })).sort(byId);
  const ofType = (type: string): RawElement[] => [...elements.values()].filter((e) => e.element_type === type);

  const categories = ofType("category").map((e) => ({ id: e.element_identifier, title: e.title, text: e.text })).sort(byId);
  const categoryOf = new Map<string, string>();
  for (const c of categories) for (const d of out.get(c.id) ?? []) categoryOf.set(d, c.id);
  const roles: NiceRole[] = ofType("work_role").map((e) => ({
    id: e.element_identifier, title: e.title, text: e.text,
    category: categoryOf.get(e.element_identifier) ?? e.element_identifier.split("-")[0]!,
    opm: linked(e.element_identifier, "opm_code").map((s) => s.id),
    tasks: linked(e.element_identifier, "task"),
    knowledge: linked(e.element_identifier, "knowledge"),
    skills: linked(e.element_identifier, "skill"),
  })).sort(byId);
  const areas: NiceArea[] = ofType("competency_area").map((e) => ({
    id: e.element_identifier, title: e.title, text: e.text,
    knowledge: linked(e.element_identifier, "knowledge"), skills: linked(e.element_identifier, "skill"),
  })).sort(byId);
  const index = new Map(roles.map((r) => [r.id, r]));
  return { version, categories, roles, areas, role: (id) => index.get(id) };
}

/** The committed file, parsed. */
export function loadNice(file: string = NICE_FILE): Nice {
  return parseNice(JSON.parse(readFileSync(file, "utf8")) as unknown);
}

const STOP = new Set(["a", "an", "and", "the", "of", "to", "in", "on", "for", "or", "with", "by", "is", "are", "be", "as", "at", "from", "that", "this", "its", "it", "into", "knowledge", "skill", "skills"]);
const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));

export interface RoleHit { role: NiceRole; score: number }

/**
 * The roles whose words best match a text (a question, a stage's goal, a persona), most first, at most `n`. For each of the text's
 * words a role scores 3 if its title holds it, 2 if its description does, and up to 10 for the share of its statements that hold it
 * (a share, so a role with a long list is not favoured for its length); ties by role id. No match is no hit.
 */
export function rolesFor(nice: Nice, text: string, n: number): RoleHit[] {
  const asked = [...new Set(words(text))];
  if (asked.length === 0) return [];
  const hits: RoleHit[] = [];
  for (const role of nice.roles) {
    const title = new Set(words(role.title));
    const about = new Set(words(role.text));
    const statements = [...role.tasks, ...role.knowledge, ...role.skills].map((s) => new Set(words(s.text)));
    let score = 0;
    for (const w of asked) {
      if (title.has(w)) score += 3;
      if (about.has(w)) score += 2;
      if (statements.length > 0) score += (10 * statements.filter((s) => s.has(w)).length) / statements.length;
    }
    score = Math.round(score * 1000) / 1000;
    if (score > 0) hits.push({ role, score });
  }
  hits.sort((a, b) => b.score - a.score || (a.role.id < b.role.id ? -1 : a.role.id > b.role.id ? 1 : 0));
  return hits.slice(0, n);
}

/** The environment variable that names the LOADOUT records folder, where each role's text (know.nice-<id>@1-body.md) is held. */
export const LOADOUT_ENV = "CASE_LOADOUT_DIR";

export type RoleText = { ok: true; id: string; file: string; text: string } | { ok: false; id: string; why: string };

/**
 * A role's text from the LOADOUT folder named by CASE_LOADOUT_DIR (or `dir`): the record know.nice-<id>@1.json's `body_file`, else
 * know.nice-<id>@1-body.md. Never throws and never fetches: no setting, no folder or no file is a plain sentence in `why`.
 */
export function roleText(roleId: string, dir: string | undefined = process.env[LOADOUT_ENV]): RoleText {
  const id = `know.nice-${roleId.toLowerCase()}`;
  const no = (why: string): RoleText => ({ ok: false, id, why });
  if (dir === undefined || dir.trim() === "") return no(`${LOADOUT_ENV} is not set, so the text of ${roleId} (LOADOUT's ${id}) is not read`);
  let body = `${id}@1-body.md`;
  try {
    const rec: unknown = JSON.parse(readFileSync(join(dir, `${id}@1.json`), "utf8"));
    if (isObj(rec) && typeof rec.body_file === "string" && rec.body_file !== "" && basename(rec.body_file) === rec.body_file) body = rec.body_file;
  } catch { /* no record: the default body name is tried */ }
  const file = join(dir, body);
  try {
    return { ok: true, id, file, text: readFileSync(file, "utf8") };
  } catch {
    return no(`${body} is not in ${LOADOUT_ENV} (${dir}), so the text of ${roleId} is not read`);
  }
}
