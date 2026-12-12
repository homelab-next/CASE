// SPDX-License-Identifier: Apache-2.0
// The rest of CASE's agent context that LOADOUT holds byte for byte: the skills, the procedures, the rules and the standard (the personas are in
// personas.ts). A run always reads CASE's copy (its hash is what the ledger records). With CASE_LOADOUT_DIR set, a copy LOADOUT lacks or that
// differs from it is a plain note, and `bun run context sync` rewrites the copies. A profile is not synced (LOADOUT holds it as a group, another
// shape): only whether its personas and skills exist in LOADOUT is noted. objective.yaml, framework.yaml and schemas/ are CASE's own.
import { parseYamlBounded } from "../core/yaml-guard";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isObj } from "../core/state/guards";
import { LOADOUT_ENV } from "./nice";
import { applyLoadoutPersonas, json, note, setting, syncPersonas } from "./personas";

/** The folder the copies are under. */
export const CONTEXT_DIR = join(import.meta.dir, "..", "..", "sample", "context");

/** One group of copies: its manifest kind, where its files are, and the LOADOUT knowledge record (know.<know>-<id>) that holds its text. `whole`: the file is the body (no front matter). */
export interface Group { kind: string; label: string; sub: string; ext: string; know: string; whole: boolean; only?: string }
export const GROUPS: Group[] = [
  { kind: "skill", label: "skills", sub: "skills", ext: ".md", know: "skill", whole: false },
  { kind: "procedure", label: "procedures", sub: "procedures", ext: ".md", know: "procedure", whole: false },
  { kind: "rules", label: "rules", sub: "", ext: ".md", know: "rules", whole: false, only: "rules.md" },
  { kind: "standard", label: "standards", sub: "standards", ext: ".yaml", know: "standard", whole: true },
];

/** A file's front matter (through its closing `---` line) and the rest; null when it has none. */
export function splitFront(text: string): { front: string; body: string } | null {
  if (!text.startsWith("---\n")) return null;
  const i = text.indexOf("\n---\n", 3);
  return i < 0 ? null : { front: text.slice(0, i + 5), body: text.slice(i + 5) };
}

/** The id a copy states: the `id:` line of its front matter (a Markdown file) or of the YAML file itself. */
export function copyId(text: string, whole: boolean): string | null {
  const head = whole ? text : (splitFront(text)?.front ?? "");
  const m = /^id:\s*(\S+)\s*$/m.exec(head);
  return m === null ? null : m[1];
}

export type BodyRead = { ok: true; body: string } | { ok: false; why: string };
/** The text LOADOUT holds for know.<know>-<id>: the file named by body_file (default know.<know>-<id>@1-body.md). */
export function loadoutBody(g: Group, id: string, dir: string | undefined = process.env[LOADOUT_ENV]): BodyRead {
  const d = setting(dir);
  if (d === null) return { ok: false, why: `${LOADOUT_ENV} is not set` };
  let name = `know.${g.know}-${id}@1-body.md`;
  const rec = json(join(d, `know.${g.know}-${id}@1.json`));
  if (isObj(rec) && typeof rec.body_file === "string" && rec.body_file !== "" && basename(rec.body_file) === rec.body_file) name = rec.body_file;
  try { return { ok: true, body: readFileSync(join(d, name), "utf8") }; } catch { return { ok: false, why: `the ${g.kind} ${id} is not in ${LOADOUT_ENV} (${d}: ${name})` }; }
}

/** What the copy's bytes should be: LOADOUT's body, behind the copy's own front matter unless the file is the body whole. Null when the copy has no front matter to keep. */
export function expectedBytes(g: Group, copy: string, body: string): string | null {
  if (g.whole) return body;
  const s = splitFront(copy);
  return s === null ? null : s.front + body;
}

const groupOf = (kind: string): Group | undefined => GROUPS.find((g) => g.kind === kind);

/** The personas and skills a profile file names that LOADOUT lacks, as plain notes. A profile that will not parse is left to the loader. */
export function profileNotes(path: string, dir: string | undefined = process.env[LOADOUT_ENV]): string[] {
  const d = setting(dir);
  if (d === null) return [];
  let body: unknown;
  try { body = parseYamlBounded(readFileSync(path, "utf8")); } catch { return []; }
  if (!isObj(body) || !isObj(body.stages)) return [];
  const pid = typeof body.id === "string" ? body.id : basename(path);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of Object.values(body.stages)) {
    if (!isObj(s)) continue;
    const want: [string, string][] = [];
    if (typeof s.persona === "string") want.push(["persona", s.persona]);
    if (Array.isArray(s.skills)) for (const k of s.skills) if (typeof k === "string") want.push(["skill", k]);
    for (const [name, id] of want) {
      if (seen.has(`${name}.${id}`) || existsSync(join(d, `${name}.${id}@1.json`))) continue;
      seen.add(`${name}.${id}`);
      out.push(`the profile ${pid} names the ${name} ${id}, which LOADOUT lacks (${LOADOUT_ENV})`);
    }
  }
  return out;
}

/**
 * With CASE_LOADOUT_DIR set: a plain note (also on stderr, once) for each persona, skill, procedure, rules and standard whose copy differs from
 * LOADOUT or that LOADOUT lacks, and for each profile naming a persona or skill LOADOUT lacks. A run never uses LOADOUT's text in place of the copy.
 */
export function applyLoadoutContext(manifests: { kind: string; id: string; path: string }[], dir: string | undefined = process.env[LOADOUT_ENV]): string[] {
  const notes = applyLoadoutPersonas(manifests, dir);
  if (setting(dir) === null) return notes;
  const add = (why: string): void => { notes.push(why); note(why); };
  for (const m of manifests) {
    if (m.kind === "profile") { for (const why of profileNotes(m.path, dir)) add(why); continue; }
    const g = groupOf(m.kind);
    if (g === undefined) continue;
    const r = loadoutBody(g, m.id, dir);
    if (!r.ok) { add(`${r.why}; CASE's copy is used`); continue; }
    let copy: string | null = null;
    try { copy = readFileSync(m.path, "utf8"); } catch { /* unreadable: treated as differing */ }
    if (copy === null || expectedBytes(g, copy, r.body) !== copy) add(`the copy differs from LOADOUT: run \`bun run context sync\` (${g.kind} ${m.id}, ${LOADOUT_ENV})`);
  }
  return notes;
}

export interface GroupReport { label: string; written: string[]; unchanged: string[]; missing: string[] }

/** The files of a group in `dir`. */
function filesOf(g: Group, dir: string): string[] {
  if (g.only !== undefined) return existsSync(join(dir, g.only)) ? [g.only] : [];
  return readdirSync(dir).filter((n) => n.endsWith(g.ext) && n !== "README.md").sort();
}

/** Rewrites the copies under `root` (default CASE's sample/context) from the LOADOUT folder; one that LOADOUT lacks is left as it is and listed in `missing`. Throws only when `dir` is unset. */
export function syncContext(dir: string | undefined = process.env[LOADOUT_ENV], root: string = CONTEXT_DIR): GroupReport[] {
  if (setting(dir) === null) throw new Error(`${LOADOUT_ENV} is not set; point it at a LOADOUT records folder, then run the sync again`);
  const reports: GroupReport[] = [{ label: "personas", ...syncPersonas(dir, join(root, "personas")) }];
  for (const g of GROUPS) {
    const rep: GroupReport = { label: g.label, written: [], unchanged: [], missing: [] };
    const gdir = join(root, g.sub);
    for (const f of filesOf(g, gdir)) {
      const path = join(gdir, f);
      const copy = readFileSync(path, "utf8");
      const id = copyId(copy, g.whole);
      if (id === null) { rep.missing.push(f); continue; }
      const r = loadoutBody(g, id, dir);
      const bytes = r.ok ? expectedBytes(g, copy, r.body) : null;
      if (bytes === null) { rep.missing.push(id); continue; }
      if (bytes === copy) rep.unchanged.push(id);
      else { writeFileSync(path, bytes); rep.written.push(id); }
    }
    reports.push(rep);
  }
  return reports;
}
