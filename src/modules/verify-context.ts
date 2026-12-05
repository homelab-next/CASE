// What `verify` reads beside a case in its data folder: the sibling cases, the workbench chain, the stores, and a synthetic setup's org, inventory
// and exercise registry. One place, so the command line and the server check a case alike.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { sha256Hex } from "../core/hash";
import { chainBeside } from "../core/verify";
import type { VerifyContext } from "../core/verify-all";
import { SYNTH_SETUP_FILE } from "./config";
import { setupCheckOf } from "./org";
import { inventory as publicInventory } from "./response/refuse";

/** The setup a case ran in: the given configuration, else the config.yaml of the nearest folder above the case that holds a synth.json (a synthetic setup). Null: not available. */
function setupOfCase(caseDir: string, config: string | null): ReturnType<typeof setupCheckOf> {
  if (config !== null) return setupCheckOf(config);
  for (let d = dirname(resolve(caseDir)), i = 0; i < 8 && dirname(d) !== d; d = dirname(d), i++) {
    if (existsSync(join(d, SYNTH_SETUP_FILE))) return setupCheckOf(join(d, "config.yaml"));
  }
  return null;
}

/** The public inventory of the synthetic setup a case lives in (its world lake's assets and group members), or null when the case is in none or the setup has no world lake. */
function inventoryOfCase(caseDir: string, config: string | null): ReturnType<typeof publicInventory> | null {
  const start = config !== null ? dirname(resolve(config)) : dirname(resolve(caseDir));
  for (let d = start, i = 0; i < 8 && dirname(d) !== d; d = dirname(d), i++) {
    if (existsSync(join(d, SYNTH_SETUP_FILE)) && existsSync(join(d, "lake.sqlite"))) {
      try { return publicInventory(join(d, "lake.sqlite")); } catch { return null; }
    }
  }
  return null;
}

/** The exercise registry file of the setup a case lives in (a synthetic insider setup keeps it as context/exercise-registry.yaml), by hash: the bytes a match card is recomputed over; null when the case has no setup or the hash is not its file's. */
function registryOfCase(caseDir: string, config: string | null): ((hash: string) => Uint8Array | null) | undefined {
  const start = config !== null ? dirname(resolve(config)) : dirname(resolve(caseDir));
  for (let d = start, i = 0; i < 8 && dirname(d) !== d; d = dirname(d), i++) {
    const file = join(d, "root", "context", "exercise-registry.yaml");
    if (existsSync(join(d, SYNTH_SETUP_FILE)) && existsSync(file)) {
      const bytes = new Uint8Array(readFileSync(file));
      return (hash) => (sha256Hex(bytes) === hash ? bytes : null);
    }
  }
  return undefined;
}

export interface BesideOptions { config?: string | null; strict?: boolean; chain?: string | null; registers?: string | null; actions?: string | null }

/** The context of a case in its data folder (`<data>/cases/CASE-N`); each store named replaces the one beside the cases. */
export function contextBeside(caseDir: string, opts: BesideOptions = {}): VerifyContext {
  const config = opts.config ?? null;
  const data = dirname(dirname(resolve(caseDir)));
  return {
    casesDir: dirname(resolve(caseDir)), chain: opts.chain ?? chainBeside(caseDir), strict: opts.strict ?? false,
    setup: setupOfCase(caseDir, config), inventory: inventoryOfCase(caseDir, config), exerciseRegistry: registryOfCase(caseDir, config),
    registers: opts.registers ?? join(data, "registers"), actions: opts.actions ?? join(data, "actions"),
  };
}
