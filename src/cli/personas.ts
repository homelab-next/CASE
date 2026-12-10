// SPDX-License-Identifier: Apache-2.0
// bun run personas: the 14 personas' text is LOADOUT's; CASE keeps a copy in sample/context/personas/.
//   sync    rewrite those copies from the LOADOUT folder named by CASE_LOADOUT_DIR (front matter and body); says so and stops when it is unset
import { LOADOUT_ENV } from "../reference/nice";
import { syncPersonas } from "../reference/personas";

const [command] = process.argv.slice(2);
if (command !== "sync" || process.argv.length > 3) {
  console.error("usage: bun run personas sync   (reads the LOADOUT records folder in CASE_LOADOUT_DIR)");
  process.exit(2);
}
try {
  const r = syncPersonas();
  console.log(`personas sync from ${LOADOUT_ENV}: ${r.written.length} written, ${r.unchanged.length} already the same, ${r.missing.length} not in LOADOUT`);
  for (const id of r.written) console.log(`  wrote ${id}`);
  for (const id of r.missing) console.log(`  not in LOADOUT, left as it is: ${id}`);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
