// `synth claims --plant N` (slice 21): a person's command, in a synthetic setup only. It plants claims that plan-of-action items are fixed, for the `register.claim` event source
// to read. It reads the open POA&M items of the setup's register store, and the lake's weekly scan rows (public tables, as the setup's own pivots read them), and writes:
//   - `<setup>/claims.json`: public (a key, the claimant, an instant): the only file the event source reads;
//   - the claims file in the truth folder beside the cases (TRUTH_DIR): for each claim, whether it is true. A claim is true when the lake holds no critical finding for the item's hosts between the item's opening and
//     the claim's instant, which is also what the closure case measures: the truth is partly circular, a known limit (docs/registers.md).
// A claim is never a register write, and nothing here reads a case. The truth file is read by `synth answer` and by nothing else.
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baseOf } from "../core/register";
import type { RegisterEntry } from "../core/register";
import { claimsProblem, CLAIMS_MAX } from "../pipeline/register-events";
import type { Claim } from "../pipeline/register-events";
import { readClock } from "./clock";
import { readClaims } from "./events";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";
import { TRUTH_DIR } from "./tasks";
import { withWorkbench } from "./workbench";

export const CLAIMS_FILE = "claims.json";
export const CLAIM_TRUTH_FILE = "claims.json";
export const PLANT_MAX = 16;
const CLAIM_STEP_MS = 6 * 3_600_000;
const CLAIMANT_SEAT = "system-owner";
/** The one control a claim's truth is read from the lake for: its entities are hosts, and the weekly scan's critical rows say whether a host is still affected. */
const TRUTH_CONTROL = "critical-findings";

export interface ClaimTruth { key: string; at: string; truth: boolean }

/** True when the lake's scan rows hold a critical finding for one of `hosts` in [from, to). Public tables only. */
function stillAffected(dir: string, hosts: readonly string[], from: string, to: string): boolean {
  const db = new Database(join(dir, "lake.sqlite"), { readonly: true });
  try {
    const marks = hosts.map(() => "?").join(", ");
    const row = db.query(`select count(*) as n from ocsf_vulnerability_finding where time >= ? and time < ? and vuln_severity = 'Critical' and resource_name in (${marks})`).get(from, to, ...hosts) as { n: number };
    return row.n > 0;
  } finally {
    db.close();
  }
}

export async function synthClaims(ctx: SynthContext, opts: { plant: number }): Promise<number> {
  const { dir, io, config } = ctx;
  const say = (m: string): number => { io.error(m); return 1; };
  if (!config.synthetic) return say("claims are planted in a synthetic setup only");
  const clock = readClock(dir);
  if (clock === null) return say("no simulated clock: run `synth clock start --at <date>` in a fresh setup first");
  if (!Number.isInteger(opts.plant) || opts.plant < 1 || opts.plant > PLANT_MAX) return say(`--plant wants a whole number from 1 to ${PLANT_MAX}`);
  let existing: Claim[];
  try { existing = readClaims(dir); } catch (err) { return say(err instanceof Error ? err.message : String(err)); }
  return withWorkbench(ctx, "claims", async (wb, _host, deps) => {
    wb.reconcileRegisters();
    const state = wb.registerState();
    const claimant = deps.org?.org.personas.find((p) => p.seat === CLAIMANT_SEAT) ?? null;
    if (claimant === null) return say(`the setup's org has no persona for the seat ${CLAIMANT_SEAT}, so nobody can claim a fix`);
    const open: { latest: RegisterEntry; base: RegisterEntry }[] = [];
    for (const [k, versions] of Object.entries(state?.byKey ?? {})) {
      if (!k.startsWith("poam/")) continue;
      const latest = versions[versions.length - 1]!;
      const base = baseOf(versions, versions.length - 1);
      if (base === null || base.op !== "open") continue;
      open.push({ latest, base });
    }
    if (open.length === 0) return say("there is no open plan-of-action item to claim a fix of");
    const eligible = open.filter((o) => !existing.some((c) => c.key === o.latest.key && c.at > o.latest.body.at)).sort((a, b) => (a.latest.key < b.latest.key ? -1 : 1));
    if (eligible.length === 0) return say("there is no open plan-of-action item without a claim: every open item has one pending");
    const picked = eligible.slice(0, opts.plant);
    const lacking = picked.find((o) => o.base.body.subject.control !== TRUTH_CONTROL);
    if (lacking !== undefined) return say(`${lacking.base.body.subject.control} has no truth rule: a claim's truth is read from the lake's weekly scan for ${TRUTH_CONTROL} only`);
    if (existing.length + picked.length > CLAIMS_MAX) return say(`a claims file holds at most ${CLAIMS_MAX} claims; this one has ${existing.length} and ${picked.length} more would pass it`);
    const planted: Claim[] = [];
    const truths: ClaimTruth[] = [];
    picked.forEach((o, i) => {
      const at = new Date(Date.parse(clock.now) + CLAIM_STEP_MS * (i + 1)).toISOString();
      planted.push({ key: o.latest.key, claimed_by: { persona: claimant.id }, at });
      truths.push({ key: o.latest.key, at, truth: !stillAffected(dir, o.base.body.subject.entities, o.base.body.at, at) });
    });
    const all = [...existing, ...planted].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const file = { format: 1, claims: all };
    const bad = claimsProblem(file);
    if (bad !== null) return say(`the claims file would not be usable: ${bad}`);
    // the truth first, then the public file: a stop between them leaves a truth with no claim (harmless), never a claim with no truth
    const folder = join(config.data_dir, TRUTH_DIR);
    mkdirSync(folder, { recursive: true });
    const truthFile = join(folder, CLAIM_TRUTH_FILE);
    const had = existsSync(truthFile) ? (JSON.parse(await Bun.file(truthFile).text()) as { claims: ClaimTruth[] }).claims : [];
    writeFileSync(truthFile, `${JSON.stringify({ format: 1, claims: [...had, ...truths] }, null, 2)}\n`);
    writeFileSync(join(dir, CLAIMS_FILE), `${JSON.stringify(file, null, 2)}\n`);
    io.log(`planted ${planted.length} claim${planted.length === 1 ? "" : "s"} for the open plan-of-action items: ${planted.map((c) => `${c.key} at ${c.at}`).join(", ")}`);
    return 0;
  });
}
