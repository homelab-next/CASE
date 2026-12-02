// The ONLY reader of `<setup>/truth/effects.json` (slice 25). Imported by the effect layer that makes the world lake (effects-world.ts) and by the Judge (src/synth/effects-answer.ts),
// and by nothing else: no stage, tool, model context, route, verify or discipline code (tests/server/boundaries.test.ts holds it). The format and its strict reader are PATH's.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { effectTableProblem, readEffectTable } from "pivot/synth/effects/table";
import type { EffectTable } from "../core/effects";

export { effectTableProblem, readEffectTable };
export const EFFECT_FILE = join("truth", "effects.json");

/** The effect table of the setup in `dir`, or the sentence that says why it cannot be read (no file, or not a format-1 table within every cap). */
export function loadEffectTable(dir: string): EffectTable | string {
  const file = join(dir, EFFECT_FILE);
  if (!existsSync(file)) return `${file}: this setup has no effect table`;
  const t = readEffectTable(new Uint8Array(readFileSync(file)));
  return typeof t === "string" ? `${file}: ${t}` : (t as unknown as EffectTable);
}
