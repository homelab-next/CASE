// SPDX-License-Identifier: Apache-2.0
// The 14 personas' Markdown text. LOADOUT is where it is edited (persona.<id>@1.json and know.persona-<id>@1-body.md); CASE keeps a copy in
// sample/context/personas/ because its loops load a persona by id. A run reads the copy (its hash is what the ledger records); with CASE_LOADOUT_DIR
// set, a persona LOADOUT lacks or that differs from the copy is a plain note. Never fetches, never throws.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isObj } from "../core/state/guards";
import { frontMatterValue } from "../modules/yaml-write";
import { LOADOUT_ENV } from "./nice";

/** Where CASE's copies are. */
export const PERSONAS_DIR = join(import.meta.dir, "..", "..", "sample", "context", "personas");

export interface LoadoutPersona { id: string; title: string; body_file: string; text: string }
export type PersonaRead = { ok: true; persona: LoadoutPersona } | { ok: false; id: string; why: string };

export const setting = (dir: string | undefined): string | null => (dir === undefined || dir.trim() === "" ? null : dir);
export const json = (file: string): unknown => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; } };

/** One persona from the LOADOUT folder: the title of persona.<id>@1.json and the body named by know.persona-<id>@1.json (default know.persona-<id>@1-body.md). */
export function loadoutPersona(id: string, dir: string | undefined = process.env[LOADOUT_ENV]): PersonaRead {
  const no = (why: string): PersonaRead => ({ ok: false, id, why });
  const d = setting(dir);
  if (d === null) return no(`${LOADOUT_ENV} is not set, so the persona ${id} is read from CASE's copy`);
  const rec = json(join(d, `persona.${id}@1.json`));
  const title = isObj(rec) && typeof rec.title === "string" && rec.title !== "" ? rec.title : null;
  let body = `know.persona-${id}@1-body.md`;
  const know = json(join(d, `know.persona-${id}@1.json`));
  if (isObj(know) && typeof know.body_file === "string" && know.body_file !== "" && basename(know.body_file) === know.body_file) body = know.body_file;
  let text: string;
  try { text = readFileSync(join(d, body), "utf8"); } catch { return no(`the persona ${id} is not in ${LOADOUT_ENV} (${d}: ${body}); CASE's copy is used`); }
  if (title === null) return no(`the persona ${id} has no persona.${id}@1.json with a title in ${LOADOUT_ENV} (${d}); CASE's copy is used`);
  return { ok: true, persona: { id, title, body_file: body, text } };
}

/** The bytes of a persona file: the front matter (kind, id, title) and the body. */
export function personaFile(p: LoadoutPersona): string {
  return `---\nkind: persona\nid: ${frontMatterValue(p.id)}\ntitle: ${frontMatterValue(p.title)}\n---\n${p.text}`;
}

const told = new Set<string>();
/** Says a note once a process, on stderr. */
export function note(why: string): void {
  if (told.has(why)) return;
  told.add(why);
  process.stderr.write(`note: ${why}\n`);
}

/**
 * The loader rule, held to chain of custody: a run records the hash of the file it loaded (the copy), so LOADOUT's text is used only when it is
 * byte for byte that file, and then it is the copy's text anyway. A persona LOADOUT lacks, or whose text differs from the copy, is read from the
 * copy, with one plain note on stderr (also returned). Nothing about a manifest changes.
 */
export function applyLoadoutPersonas(manifests: { kind: string; id: string; path: string }[], dir: string | undefined = process.env[LOADOUT_ENV]): string[] {
  const notes: string[] = [];
  if (setting(dir) === null) return notes;
  for (const m of manifests) {
    if (m.kind !== "persona") continue;
    const r = loadoutPersona(m.id, dir);
    let why: string | null = null;
    if (!r.ok) why = r.why;
    else {
      let copy: string | null = null;
      try { copy = readFileSync(m.path, "utf8"); } catch { /* unreadable: treated as differing */ }
      if (copy !== personaFile(r.persona)) why = `the copy differs from LOADOUT: run \`bun run personas sync\` (persona ${m.id}, ${LOADOUT_ENV})`;
    }
    if (why !== null) { notes.push(why); note(why); }
  }
  return notes;
}

export interface SyncReport { written: string[]; unchanged: string[]; missing: string[] }

/** Rewrites each copy in `into` (default CASE's) from the LOADOUT folder; a persona LOADOUT lacks is left as it is and listed in `missing`. Throws only when `dir` is unset. */
export function syncPersonas(dir: string | undefined = process.env[LOADOUT_ENV], into: string = PERSONAS_DIR): SyncReport {
  if (setting(dir) === null) throw new Error(`${LOADOUT_ENV} is not set; point it at a LOADOUT records folder, then run the sync again`);
  const report: SyncReport = { written: [], unchanged: [], missing: [] };
  for (const f of readdirSync(into).filter((n) => n.endsWith(".md") && n !== "README.md").sort()) {
    const id = f.slice(0, -3);
    const r = loadoutPersona(id, dir);
    if (!r.ok) { report.missing.push(id); continue; }
    const bytes = personaFile(r.persona);
    if (readFileSync(join(into, f), "utf8") === bytes) report.unchanged.push(id);
    else { writeFileSync(join(into, f), bytes); report.written.push(id); }
  }
  return report;
}
