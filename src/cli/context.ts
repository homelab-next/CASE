// SPDX-License-Identifier: Apache-2.0
// bun run context (also bun run personas): the agent context's text is LOADOUT's; CASE keeps copies in sample/context/ (personas, skills, procedures, rules, standards).
//   sync    rewrite those copies from the LOADOUT folder named by CASE_LOADOUT_DIR; says so and stops when it is unset. Profiles, objective, framework and schemas are CASE's own.
import { LOADOUT_ENV } from "../reference/nice";
import { syncContext } from "../reference/context";

const [command] = process.argv.slice(2);
if (command !== "sync" || process.argv.length > 3) {
  console.error("usage: bun run context sync   (reads the LOADOUT records folder in CASE_LOADOUT_DIR; bun run personas sync is the same)");
  process.exit(2);
}
try {
  const rs = syncContext();
  const sum = (k: "written" | "unchanged" | "missing"): number => rs.reduce((n, r) => n + r[k].length, 0);
  console.log(`context sync from ${LOADOUT_ENV}: ${sum("written")} written, ${sum("unchanged")} already the same, ${sum("missing")} not in LOADOUT`);
  for (const r of rs) {
    console.log(`  ${r.label}: ${r.written.length} written, ${r.unchanged.length} already the same, ${r.missing.length} not in LOADOUT`);
    for (const id of r.written) console.log(`    wrote ${id}`);
    for (const id of r.missing) console.log(`    not in LOADOUT, left as it is: ${id}`);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
