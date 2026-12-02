// When the simulator may act (slice 25, invariant 2): only in a synthetic effects setup, on a simulated clock, against a store stamped synthetic, naming an exact member of the lake's public inventory.
// Each clause is its own sentence. Nothing here acts; it only answers whether acting is allowed.
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { readLakeCatalog } from "pivot/synth/format";
import { isClockBound } from "../../core/clock";
import { isEffectAction } from "../../core/effects";
import { setupOf, SynthRefused } from "../../synth/setup";
import { worldPaths } from "../world-paths";
import type { ResponseContext } from "./connector";

const ONLY = "a response action is taken only in a synthetic effects setup";

/** The exact names of the lake's public inventory: hosts from assets.host; accounts from assets.owner and group_members.user. */
export function inventory(lake: string): { hosts: Set<string>; accounts: Set<string> } {
  const db = new Database(lake, { readonly: true });
  try {
    const col = (sql: string): string[] => (db.query(sql).all() as { v: unknown }[]).map((r) => r.v).filter((v): v is string => typeof v === "string");
    return { hosts: new Set(col("SELECT host AS v FROM assets")), accounts: new Set([...col("SELECT owner AS v FROM assets"), ...col("SELECT user AS v FROM group_members")]) };
  } finally { db.close(); }
}

/** The sentence that refuses acting in this context, or null when every clause holds. */
export function syntheticRefusal(ctx: ResponseContext): string | null {
  let dir: string;
  let effects: boolean;
  try {
    const s = setupOf(ctx.config);
    dir = s.dir;
    effects = s.setup.params.effects === true;
  } catch (err) {
    if (err instanceof SynthRefused) return `${ONLY}: ${err.message}`;
    throw err;
  }
  if (!effects) return `${ONLY}: this synthetic setup did not record effects (build it with --effects)`;
  const lake = worldPaths(dir).world;
  if (!existsSync(lake)) return `${ONLY}: the setup has no world lake, so it is not a synthetic lake`;
  let kind = false;
  try {
    const db = new Database(lake, { readonly: true });
    try { kind = readLakeCatalog(db) !== null; } finally { db.close(); }
  } catch { kind = false; }
  if (!kind) return `${ONLY}: the lake is not a synthetic lake (its catalog is not the synthetic lake's)`;
  if (ctx.store === null || ctx.store.state.synthetic !== true) return `${ONLY}: the action store is not stamped synthetic`;
  if (!isClockBound(ctx.clock)) return `${ONLY}: the case does not run on a simulated clock`;
  const req = ctx.request;
  if (req === null) return null;
  if (!isEffectAction(req.kind)) return `${ONLY}: the kind ${JSON.stringify(req.kind)} is not one of isolate_host or disable_account, spelled exactly`;
  const inv = inventory(lake);
  const [names, what] = req.kind === "isolate_host" ? [inv.hosts, "host"] : [inv.accounts, "account"];
  if (typeof req.target !== "string" || !names.has(req.target)) return `${ONLY}: ${JSON.stringify(req.target)} is not a ${what} of the public inventory, spelled exactly as it is there (no other spelling, address or alias is taken)`;
  return null;
}
