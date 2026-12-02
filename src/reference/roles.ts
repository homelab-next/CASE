// SPDX-License-Identifier: Apache-2.0
// The NICE role index (reference/nice/roles.yaml): each v2.2.0 work role with its skill, the loops that perform it, the seat proposed to
// hold it and the report kinds it produces and consumes. Checked in code against the NICE file (every role once, the file's own ids,
// titles and categories) and against the loop manifests (a built loop is one today). coverage() says, per role, what runs now.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { NO_ROLE_SEAT_KINDS, REQUESTER } from "../core/org";
import { isObj } from "../core/state/guards";
import { loadNice, niceSkill, type Nice } from "./nice";

const REPO = join(import.meta.dir, "..", "..");
export const ROLES_FILE = join(REPO, "reference", "nice", "roles.yaml");
/** Where the 42 skill files are committed: the sample root's context, so a profile there can name one. */
export const SKILLS_DIR = join(REPO, "sample", "context", "skills", "nice");
/** The roots whose loops/ folder holds the loops that are built today: the sample, the synthetic overlay, and the stack layout's (slice 18's intake-triage). */
export const LOOP_ROOTS = [join(REPO, "sample"), join(REPO, "synth", "root"), join(REPO, "synth", "layouts", "stack"), join(REPO, "synth", "layouts", "stack-effects")];

/** The roadmap's ten report kinds, each answering one reader decision. */
export const REPORT_KINDS = ["triage-note", "assessment", "sitrep", "conformance-report", "decision-record", "action-request", "plan", "status-report", "after-action", "advisory"] as const;
const STATUSES = ["built", "planned", "weak-fit"] as const;
export type LoopStatus = (typeof STATUSES)[number];

export class RolesError extends Error {}

export interface RoleLoop { id: string; status: LoopStatus; slice: number | null }
export interface RoleEntry {
  id: string;
  title: string;
  category: string;
  skill: string;
  loops: RoleLoop[];
  seat: string;
  produces: string[];
  consumes: string[];
  note: string | null;
}
export interface RoleIndex { version: string; reportKinds: string[]; dcwfTrack: string; platformLoops: RoleLoop[]; roles: RoleEntry[] }

const bad = (words: string): never => { throw new RolesError(words); };
const str = (x: unknown): x is string => typeof x === "string" && x.trim() !== "";
const strList = (x: unknown): x is string[] => Array.isArray(x) && x.every(str);

function loopOf(x: unknown, who: string): RoleLoop {
  if (!isObj(x) || !str(x.id)) return bad(`${who}: a loop has no id`);
  const status = x.status;
  if (!STATUSES.includes(status as LoopStatus)) return bad(`${who}: loop ${x.id} has status ${JSON.stringify(status)}; it is built, planned or weak-fit`);
  const slice = x.slice ?? null;
  if (slice !== null && (!Number.isInteger(slice) || (slice as number) < 16 || (slice as number) > 28)) return bad(`${who}: loop ${x.id}'s slice must be a whole number from 16 to 28`);
  if (status === "built" && slice !== null) return bad(`${who}: loop ${x.id} is built, so it has no slice`);
  return { id: x.id, status: status as LoopStatus, slice: slice as number | null };
}

/** True when a root's loops/<id>.yaml is a loop manifest with that id. */
export function loopManifestExists(roots: string[] = LOOP_ROOTS): (id: string) => boolean {
  return (id) => roots.some((root) => {
    const file = join(root, "loops", `${id}.yaml`);
    if (!existsSync(file)) return false;
    const m = Bun.YAML.parse(readFileSync(file, "utf8")) as unknown;
    return isObj(m) && m.kind === "loop" && m.id === id;
  });
}

/** The role index's YAML checked against the NICE file and the loops; anything that does not match is refused with a sentence. */
export function parseRoles(raw: unknown, nice: Nice, loopExists: (id: string) => boolean): RoleIndex {
  if (!isObj(raw)) return bad("the role index is not a mapping");
  if (raw.kind !== "nice-roles") bad("the role index's kind must be nice-roles");
  if (String(raw.version) !== nice.version) bad(`the role index is for NICE v${String(raw.version)}, but the NICE file is v${nice.version}`);
  if (!strList(raw.report_kinds) || raw.report_kinds.join() !== REPORT_KINDS.join()) bad(`report_kinds must be the ten report kinds: ${REPORT_KINDS.join(", ")}`);
  if (!str(raw.dcwf_track)) bad("the role index has no dcwf_track note");
  if (!Array.isArray(raw.platform_loops) || !Array.isArray(raw.roles)) return bad("the role index has no platform_loops or roles list");
  const platformLoops = raw.platform_loops.map((l) => loopOf(l, "platform_loops"));
  const kinds = new Set<string>(REPORT_KINDS);
  const seen = new Set<string>();
  const roles: RoleEntry[] = raw.roles.map((r): RoleEntry => {
    if (!isObj(r) || !str(r.id)) return bad("a role in the index has no id");
    const n = nice.role(r.id);
    if (n === undefined) return bad(`${r.id} is not a NICE v${nice.version} work role`);
    if (seen.has(r.id)) bad(`${r.id} is in the role index twice`);
    seen.add(r.id);
    if (r.title !== n.title) bad(`${r.id}'s title is ${JSON.stringify(n.title)} in the NICE file, not ${JSON.stringify(r.title)}`);
    if (r.category !== n.category) bad(`${r.id}'s category is ${n.category} in the NICE file, not ${String(r.category)}`);
    const skill = `nice-${r.id.toLowerCase()}`;
    if (r.skill !== skill) bad(`${r.id}'s skill must be ${skill}`);
    if (!str(r.seat)) bad(`${r.id} names no seat`);
    if (!Array.isArray(r.loops)) bad(`${r.id} has no loops list`);
    for (const k of ["produces", "consumes"] as const) {
      if (!Array.isArray(r[k]) || !(r[k] as unknown[]).every((x) => typeof x === "string")) bad(`${r.id}'s ${k} must be a list of report kinds`);
      for (const x of r[k] as string[]) if (!kinds.has(x)) bad(`${r.id} ${k} ${JSON.stringify(x)}, which is not a report kind`);
    }
    if (r.note !== undefined && r.note !== null && !str(r.note)) bad(`${r.id}'s note must be a line of text`);
    return {
      id: r.id, title: n.title, category: n.category, skill, loops: (r.loops as unknown[]).map((l) => loopOf(l, n.id)), seat: r.seat as string,
      produces: r.produces as string[], consumes: r.consumes as string[], note: (r.note as string | undefined) ?? null,
    };
  });
  for (const n of nice.roles) if (!seen.has(n.id)) bad(`${n.id} is not in the role index`);
  // one loop, one status: a loop is not built for one role and planned for another
  const status = new Map<string, RoleLoop>();
  for (const l of [...platformLoops, ...roles.flatMap((r) => r.loops)]) {
    const was = status.get(l.id);
    if (was === undefined) { status.set(l.id, l); continue; }
    if (was.status !== l.status || was.slice !== l.slice) {
      const say = (x: RoleLoop) => (x.slice === null ? x.status : `${x.status} for slice ${x.slice}`);
      const [a, b] = [was, l].sort((x, y) => STATUSES.indexOf(x.status) - STATUSES.indexOf(y.status) || (x.slice ?? 0) - (y.slice ?? 0));
      bad(`loop ${l.id} is ${say(a!)} for one role and ${say(b!)} for another`);
    }
  }
  for (const l of status.values()) if (l.status === "built" && !loopExists(l.id)) bad(`loop ${l.id} is built, but no loop manifest has that id`);
  roles.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { version: nice.version, reportKinds: [...REPORT_KINDS], dcwfTrack: raw.dcwf_track as string, platformLoops, roles };
}

/** The committed index, checked against the committed NICE file and the loops of the sample and synthetic roots. */
export function loadRoles(file: string = ROLES_FILE, nice: Nice = loadNice(), roots: string[] = LOOP_ROOTS): RoleIndex {
  return parseRoles(Bun.YAML.parse(readFileSync(file, "utf8")) as unknown, nice, loopManifestExists(roots));
}

/**
 * Seat kinds that sign but are no NICE work role's seat (slice 23): the HR partner of an insider inquiry, who holds no cybersecurity work role. Added to every list of seat kinds
 * (the org loader, verify and the sign-off commands read the same one). `requester` still signs nothing.
 */
export const EXTRA_SEAT_KINDS: readonly string[] = NO_ROLE_SEAT_KINDS;

let kinds: { seatKinds: ReadonlySet<string>; roleSeat: ReadonlyMap<string, string> } | null = null;
/**
 * What an org is checked against (orgProblem's context, less `synthetic`): the seat kinds, each role's seat in the roles index and requester,
 * and each NICE work role's seat; read once. The org loader and verify read the same one, so verify refuses exactly what the loader would.
 */
export function orgKinds(): { seatKinds: ReadonlySet<string>; roleSeat: ReadonlyMap<string, string> } {
  if (kinds === null) {
    const roleSeat = new Map(loadRoles().roles.map((r): [string, string] => [r.id, r.seat]));
    kinds = { seatKinds: new Set([...roleSeat.values(), ...EXTRA_SEAT_KINDS, REQUESTER]), roleSeat };
  }
  return kinds;
}

export interface RoleCoverage {
  id: string;
  title: string;
  category: string;
  seat: string;
  /** built: a loop runs today; planned: one is planned; none: weak-fit loops or nothing. */
  status: "built" | "planned" | "none";
  built: string[];
  planned: { id: string; slice: number | null }[];
}

/** Per role, in id order: the loops built today and the loops planned, by slice (a loop not yet in the build order last). */
export function coverage(index: RoleIndex): RoleCoverage[] {
  return index.roles.map((r) => {
    const built = r.loops.filter((l) => l.status === "built").map((l) => l.id);
    const planned = r.loops.filter((l) => l.status === "planned").map((l) => ({ id: l.id, slice: l.slice }))
      .sort((a, b) => (a.slice ?? 99) - (b.slice ?? 99) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { id: r.id, title: r.title, category: r.category, seat: r.seat, status: built.length > 0 ? "built" : planned.length > 0 ? "planned" : "none", built, planned };
  });
}

const SKILL_FILE = /^nice-[a-z0-9-]+\.md$/;

/** The real path of `p`, or of its nearest folder that exists with the rest joined on, so a link cannot hide where a folder is. */
function realish(p: string): string {
  const abs = resolve(p);
  if (existsSync(abs)) return realpathSync(abs);
  const up = dirname(abs);
  return up === abs ? abs : join(realish(up), abs.slice(up.length + (up.endsWith(sep) ? 0 : 1)));
}

/**
 * Writes every role's niceSkill file into `dir`, made if absent, and returns how many. A folder that is not empty is refused, and so is
 * one inside the repository, except the sample's own skills/nice folder, which is rewritten while it holds nothing but NICE skill files.
 */
export function writeSkills(nice: Nice, dir: string, repo: string = REPO): number {
  const target = realish(dir);
  const root = realish(repo);
  const own = realish(join(repo, "sample", "context", "skills", "nice"));
  const rel = relative(root, target);
  const inRepo = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  if (inRepo && target !== own) bad(`${dir} is inside the repository; skills are written there only into sample/context/skills/nice`);
  if (existsSync(target)) {
    if (!lstatSync(target).isDirectory()) bad(`${dir} is not a folder`);
    const names = readdirSync(target);
    if (target === own) {
      for (const n of names) if (!SKILL_FILE.test(n) || !lstatSync(join(target, n)).isFile()) bad(`${dir} holds ${n}, which is not a NICE skill file`);
      for (const n of names) rmSync(join(target, n));
    } else if (names.length > 0) {
      bad(`${dir} is not empty`);
    }
  }
  mkdirSync(target, { recursive: true });
  for (const r of nice.roles) writeFileSync(join(target, `nice-${r.id.toLowerCase()}.md`), niceSkill(r, {}, nice.version));
  return nice.roles.length;
}
