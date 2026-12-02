// A script's turns made from shared templates, so a script of many alike turns need not repeat them. A turn entry `{ use, with }` stands for the turns of
// the template `use` (a list of turns in the script's `templates` mapping) with its values filled in: a string that is exactly `⟦name⟧` becomes the value
// `name` of `with` (of any JSON type), a `⟦name⟧` inside a longer string becomes the value's text, and `{ "$json": x }` becomes the JSON text of x (so a reply's
// content, which is JSON text, is written as the JSON it is and never escaped twice). An entry with no `use` is a turn as it is.
import type { Json } from "../../core/canonical";
import { isPlainObject } from "../../core/canonical";
import { ManifestError } from "../../modules/manifests";

const WHOLE = /^⟦([A-Za-z0-9_]+)⟧$/;
const PART = /⟦([A-Za-z0-9_]+)⟧/g;

function fill(value: unknown, vals: Record<string, unknown>, where: string): unknown {
  const need = (name: string): unknown => {
    if (!Object.hasOwn(vals, name)) throw new ManifestError(`${where}: the template needs a value "${name}", which is not given`);
    return vals[name];
  };
  if (typeof value === "string") {
    const whole = WHOLE.exec(value);
    if (whole !== null) return need(whole[1]!);
    return value.replace(PART, (_m, name: string) => {
      const v = need(name);
      if (typeof v !== "string" && typeof v !== "number") throw new ManifestError(`${where}: the value "${name}" is not text, so it cannot be put inside a longer text`);
      return String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, vals, where));
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "$json") return JSON.stringify(fill((value as Record<string, unknown>).$json, vals, where));
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, vals, where)]));
  }
  return value;
}

/** The entries with each `use` entry replaced by its template's turns. Throws ManifestError naming the entry. */
export function expandTurns(entries: readonly unknown[], templates: unknown): unknown[] {
  const out: unknown[] = [];
  entries.forEach((e, i) => {
    if (!isPlainObject(e) || !("use" in e)) { out.push(e); return; }
    const where = `turns[${i}]`;
    const tpl = isPlainObject(templates) ? (templates as Record<string, unknown>)[String(e.use)] : undefined;
    if (!Array.isArray(tpl)) throw new ManifestError(`${where}: there is no template "${String(e.use)}"`);
    const vals = e.with === undefined ? {} : e.with;
    if (!isPlainObject(vals)) throw new ManifestError(`${where}: with must be a mapping`);
    for (const t of tpl) out.push(fill(t as Json, vals as Record<string, unknown>, where));
  });
  return out;
}
