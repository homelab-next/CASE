// A slice 15 setup, made as a fixture: a tiny --scripted setup built now, its truths rewritten as pivot v0.3.2 wrote them (format 1, no kind,
// no parts, no claims_weight) and its source-health truths and loop taken away. Synthetic only: built in the folder it is given, a fresh
// temporary one the test removes.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { buildSetup } from "../../src/synth/build";
import type { Built } from "../../src/synth/build";

export function legacySetup(dir: string): Built {
  const built = buildSetup(dir, { params: TINY_PARAMS, model: "scripted" }, null);
  const truth = join(built.dir, "truth");
  for (const f of readdirSync(truth).filter((n) => n.endsWith(".json") && n !== "mess.json")) {
    if (f.startsWith("source-health-")) { rmSync(join(truth, f)); continue; }
    const { kind: _k, parts: _p, claims_weight: _w, ...rest } = JSON.parse(readFileSync(join(truth, f), "utf8")) as Record<string, unknown>;
    writeFileSync(join(truth, f), `${JSON.stringify({ ...rest, format: 1 }, null, 2)}\n`);
  }
  rmSync(join(built.dir, "root", "loops", "source-health.yaml"), { force: true });
  return built;
}
