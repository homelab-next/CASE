// SPDX-License-Identifier: Apache-2.0
// bun run roles: the NICE Framework work roles from the committed components file and the role index (reference/nice/roles.yaml). Reads
// and prints; only reads. A role's Markdown text is LOADOUT's, read from the folder in CASE_LOADOUT_DIR.
//   list [--category DD|IN|IO|OG|PD]       the roles, one a line
//   show <role-id> [--json]                a role with its tasks, knowledge and skills
//   search <words…> [--limit N]            the roles whose words match best, most first
//   text <role-id>                         the role's Markdown text from the LOADOUT folder named by CASE_LOADOUT_DIR (says so if it is not there)
//   coverage [--category X]                per role: the loops built today, the loops planned (with their slice), the seat
import { loadNice, roleText, rolesFor, type NiceRole } from "../reference/nice";
import { coverage, loadRoles } from "../reference/roles";

const USAGE = [
  "usage: bun run roles list [--category DD|IN|IO|OG|PD]",
  "       bun run roles show <role-id> [--json]",
  "       bun run roles search <words…> [--limit N]",
  "       bun run roles text <role-id>",
  "       bun run roles coverage [--category DD|IN|IO|OG|PD]",
].join("\n");

/** The value of `--category X`, upper-cased, or null when absent; a flag with no value is a usage error. */
function categoryArg(args: string[]): string | null {
  const i = args.indexOf("--category");
  if (i < 0) return null;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) usage();
  return v.toUpperCase();
}

function usage(): never {
  console.error(USAGE);
  process.exit(2);
}

/** The value of `--name N` as a whole number of 0 or more, or undefined when absent; a bad value is a usage error. */
function count(args: string[], name: string): number | undefined {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || !/^\d+$/.test(v)) usage();
  args.splice(i, 2);
  return Number(v);
}

function roleOr(id: string | undefined): NiceRole {
  if (id === undefined) usage();
  const role = nice.role(id.toUpperCase());
  if (role === undefined) {
    console.error(`there is no NICE work role ${id} in v${nice.version}`);
    process.exit(1);
  }
  return role;
}

const nice = loadNice();
const [command, ...rest] = process.argv.slice(2);
const args = [...rest];

switch (command) {
  case "list": {
    const category = categoryArg(args);
    for (const r of nice.roles.filter((r) => category === null || r.category === category)) console.log(`${r.id}  ${r.title}`);
    break;
  }
  case "show": {
    const json = args.includes("--json");
    const role = roleOr(args.find((a) => !a.startsWith("--")));
    if (json) { console.log(JSON.stringify(role, null, 2)); break; }
    console.log(`${role.id}  ${role.title}  (${role.category}, NICE v${nice.version})\n${role.text}`);
    for (const [title, list] of [["Tasks", role.tasks], ["Knowledge", role.knowledge], ["Skills", role.skills]] as const) {
      console.log(`\n${title} (${list.length}):`);
      for (const s of list) console.log(`  ${s.id}  ${s.text}`);
    }
    break;
  }
  case "search": {
    const limit = count(args, "limit") ?? 5;
    const text = args.join(" ");
    if (text.trim() === "") usage();
    const hits = rolesFor(nice, text, limit);
    if (hits.length === 0) { console.error("no NICE work role matches those words"); process.exit(1); }
    for (const h of hits) console.log(`${h.role.id}  ${h.role.title}  (${h.score})`);
    break;
  }
  case "text": {
    const role = roleOr(args[0]);
    const t = roleText(role.id);
    if (!t.ok) { console.error(t.why); process.exit(1); }
    process.stdout.write(t.text);
    break;
  }
  case "coverage": {
    const category = categoryArg(args);
    const rows = coverage(loadRoles(undefined, nice)).filter((r) => category === null || r.category === category);
    const cells = rows.map((r) => [r.id, r.title, r.built.join(", ") || "-", r.planned.map((p) => (p.slice === null ? p.id : `${p.id} (${p.slice})`)).join(", ") || "-", r.seat]);
    const head = ["role", "title", "built", "planned (slice)", "seat"];
    const width = head.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i]!.length)));
    const line = (c: string[]) => c.map((x, i) => (i === c.length - 1 ? x : x.padEnd(width[i]!))).join("  ");
    console.log(line(head));
    for (const c of cells) console.log(line(c));
    const n = (s: string) => rows.filter((r) => r.status === s).length;
    console.log(`\nbuilt ${n("built")}, planned ${n("planned")}, none ${n("none")} of ${rows.length} (a planned loop with no slice is not yet in the build order)`);
    break;
  }
  default:
    usage();
}
