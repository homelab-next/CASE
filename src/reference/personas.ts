// SPDX-License-Identifier: Apache-2.0
// The 14 personas' Markdown text. LOADOUT is where it is edited (persona.<id>@1.json and know.persona-<id>@1-body.md); CASE keeps a copy in
// sample/context/personas/ because its loops load a persona by id. When CASE_LOADOUT_DIR holds a persona, that text is the one a run reads;
// otherwise CASE's copy is. Never fetches, never throws: a persona LOADOUT lacks is a plain note and the copy is used.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isObj } from "../core/state/guards";
import { LOADOUT_ENV } from "./nice";

/** Where CASE's copies are. */
export const PERSONAS_DIR = join(import.meta.dir, "..", "..", "sample", "context", "personas");

export interface LoadoutPersona { id: string; title: string; body_file: string; text: string }
export type PersonaRead = { ok: true; persona: LoadoutPersona } | { ok: false; id: string; why: string };

const setting = (dir: string | undefined): string | null => (dir === undefined || dir.trim() === "" ? null : dir);
const json = (file: string): unknown => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; } };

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
  return `---\nkind: persona\nid: ${p.id}\ntitle: ${p.title}\n---\n${p.text}`;
}

const told = new Set<string>();
/** Says a note once a process, on stderr. */
function note(why: string): void {
  if (told.has(why)) return;
  told.add(why);
  process.stderr.write(`note: ${why}\n`);
}

/**
 * The loader rule. For each persona manifest in `manifests` (a registry's), the LOADOUT text and title replace the copy's when
 * CASE_LOADOUT_DIR holds the persona; one plain note otherwise. Only `text` and `title` change: the manifest's hash stays its file's.
 */
export function applyLoadoutPersonas(manifests: { kind: string; id: string; title: string; text: string | null }[], dir: string | undefined = process.env[LOADOUT_ENV]): void {
  if (setting(dir) === null) return;
  for (const m of manifests) {
    if (m.kind !== "persona") continue;
    const r = loadoutPersona(m.id, dir);
    if (!r.ok) { note(r.why); continue; }
    m.text = r.persona.text;
    m.title = r.persona.title;
  }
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
