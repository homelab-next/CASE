// SPDX-License-Identifier: Apache-2.0
// bun run roles: the NICE Framework work roles from the committed components file. Reads one file and prints; writes nothing.
//   list [--category DD|IN|IO|OG|PD]       the roles, one a line
//   show <role-id> [--json]                a role with its tasks, knowledge and skills
//   search <words…> [--limit N]            the roles whose words match best, most first
//   skill <role-id> [--tasks N] [--knowledge N] [--skills N]   the role as a workbench skill manifest, for context/skills/
import { loadNice, niceSkill, rolesFor, type NiceRole } from "../reference/nice";

const USAGE = [
  "usage: bun run roles list [--category DD|IN|IO|OG|PD]",
  "       bun run roles show <role-id> [--json]",
  "       bun run roles search <words…> [--limit N]",
  "       bun run roles skill <role-id> [--tasks N] [--knowledge N] [--skills N]",
].join("\n");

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
    const i = args.indexOf("--category");
    const category = i < 0 ? null : args[i + 1]?.toUpperCase();
    if (category === undefined) usage();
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
  case "skill": {
    const limits = { tasks: count(args, "tasks"), knowledge: count(args, "knowledge"), skills: count(args, "skills") };
    const role = roleOr(args[0]);
    process.stdout.write(niceSkill(role, limits, nice.version));
    break;
  }
  default:
    usage();
}
