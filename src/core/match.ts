// The match of an activity descriptor against the exercise registry (slice 23, ruling R9), pure and browser-safe: given the hosts, accounts and source addresses of some activity and the window it happened in, which
// exercises of the registry cover it, in code. What it hands back is a verdict, a count of extras and the registry's version, and nothing else: never a row, an id, a host or a window of the registry. No model is
// asked; the same input gives the same output however it is ordered. The registry is DATA this reads, never truth, and the case that runs it never records it (only its hash).
import { isObj, isOneOf, isStr } from "./state/guards";

export const MATCH_VERDICTS = ["exercise", "not-exercise", "partial"] as const;
export type MatchVerdict = (typeof MATCH_VERDICTS)[number];
/** A descriptor holds at most `values` hosts, accounts and addresses together; a registry at most `exercises`; a value at most `value_chars` characters. */
export const MATCH_LIMITS = { values: 64, exercises: 12, value_chars: 200 } as const;
export interface Descriptor { hosts: string[]; accounts: string[]; addresses: string[]; window: { from: string; to: string } }
export interface MatchOutput { verdict: MatchVerdict; extras: number; registry_version: string }
export interface RegistryExercise { id: string; window: { from: string; to: string }; hosts: string[]; accounts: string[]; source_ranges: string[]; kind: string }

const SHA256 = /^[0-9a-f]{64}$/;
const isInstant = (x: unknown): x is string => isStr(x) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(x) && Number.isFinite(Date.parse(x));
const isWindow = (x: unknown): x is { from: string; to: string } => isObj(x) && Object.keys(x).length === 2 && isInstant(x.from) && isInstant(x.to) && Date.parse(x.from) < Date.parse(x.to);
const isValues = (x: unknown): x is string[] => Array.isArray(x) && x.every((v) => isStr(v) && v !== "" && v.length <= MATCH_LIMITS.value_chars);
const stray = (x: Record<string, unknown>, keys: readonly string[]): string | null => Object.keys(x).find((k) => !keys.includes(k)) ?? null;

/** Whether `address` (a dotted IPv4 quad) lies inside `range` (a dotted quad and a prefix of 0 to 32). Anything that is not one holds nothing. */
export function inCidr(address: string, range: string): boolean {
  const quad = (t: string): number | null => {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(t);
    if (m === null) return null;
    const parts = [m[1]!, m[2]!, m[3]!, m[4]!].map(Number);
    return parts.some((p) => p > 255) ? null : ((parts[0]! * 2 ** 24) + (parts[1]! * 2 ** 16) + (parts[2]! * 2 ** 8) + parts[3]!);
  };
  const [base, prefix, ...rest] = range.split("/");
  if (base === undefined || prefix === undefined || rest.length > 0 || !/^\d{1,2}$/.test(prefix) || Number(prefix) > 32) return false;
  const a = quad(address), b = quad(base);
  if (a === null || b === null) return false;
  const size = 2 ** (32 - Number(prefix));
  return Math.floor(a / size) === Math.floor(b / size);
}

/** Why a descriptor is not exactly one, or null: its keys, the three lists of values (at most 64 in all, at least one), and a window of two instants in order. */
export function descriptorProblem(x: unknown): string | null {
  if (!isObj(x)) return "a descriptor is a mapping of hosts, accounts, addresses and window";
  const extra = stray(x, ["hosts", "accounts", "addresses", "window"]);
  if (extra !== null) return `a descriptor has no "${extra}"`;
  for (const k of ["hosts", "accounts", "addresses"] as const) if (!isValues(x[k])) return `a descriptor's ${k} are a list of texts of 1 to ${MATCH_LIMITS.value_chars} characters`;
  if (!isWindow(x.window)) return "a descriptor's window is { from, to }, two instants in order";
  const n = (x.hosts as string[]).length + (x.accounts as string[]).length + (x.addresses as string[]).length;
  if (n === 0) return "a descriptor holds at least one value";
  if (n > MATCH_LIMITS.values) return `a descriptor holds at most ${MATCH_LIMITS.values} values (it has ${n})`;
  return null;
}

/** Why a registry body is not one, or null: `{ exercises }`, at most 12, each exactly an id, a window, hosts, accounts, source ranges and a kind, no id twice. */
export function registryProblem(body: unknown): string | null {
  if (!isObj(body) || !Array.isArray(body.exercises)) return "an exercise registry holds a list of exercises";
  if (body.exercises.length > MATCH_LIMITS.exercises) return `an exercise registry holds at most ${MATCH_LIMITS.exercises} exercises`;
  const ids = new Set<string>();
  for (const [i, e] of body.exercises.entries()) {
    const at = `exercise ${i + 1}`;
    if (!isObj(e)) return `${at} is not a mapping`;
    const extra = stray(e, ["id", "window", "hosts", "accounts", "source_ranges", "kind"]);
    if (extra !== null) return `${at} has no "${extra}"`;
    if (!isStr(e.id) || e.id === "" || e.id.length > MATCH_LIMITS.value_chars) return `${at} has an id`;
    if (ids.has(e.id)) return `${e.id} is named twice`;
    ids.add(e.id);
    if (!isWindow(e.window)) return `${at}'s window is { from, to }, two instants in order`;
    for (const k of ["hosts", "accounts", "source_ranges"] as const) if (!isValues(e[k]) || (e[k] as string[]).length > MATCH_LIMITS.values) return `${at}'s ${k} are a list of at most ${MATCH_LIMITS.values} texts`;
    if (!isOneOf(e.kind, ["drill", "pen-test"] as const)) return `${at}'s kind is drill or pen-test`;
  }
  return null;
}

const total = (d: Descriptor): number => d.hosts.length + d.accounts.length + d.addresses.length;

/** The match: for each exercise whose window overlaps the descriptor's, the values it covers; the best (most covered, a window that holds the descriptor's, then the lowest id) decides. No overlapping exercise, or nothing covered: not-exercise, every value an extra. */
export function matchOf(d: Descriptor, exercises: readonly RegistryExercise[], version: string): MatchOutput {
  const from = Date.parse(d.window.from), to = Date.parse(d.window.to);
  const hosts = new Set(d.hosts), accounts = new Set(d.accounts), addresses = new Set(d.addresses);
  let best: { covered: number; contains: boolean; id: string } | null = null;
  for (const e of exercises) {
    const ef = Date.parse(e.window.from), et = Date.parse(e.window.to);
    if (!(ef < to && from < et)) continue;
    const covered = [...hosts].filter((h) => e.hosts.includes(h)).length + [...accounts].filter((a) => e.accounts.includes(a)).length + [...addresses].filter((a) => e.source_ranges.some((r) => inCidr(a, r))).length;
    const here = { covered, contains: ef <= from && to <= et, id: e.id };
    if (best === null || here.covered > best.covered || (here.covered === best.covered && (here.contains && !best.contains || (here.contains === best.contains && here.id < best.id)))) best = here;
  }
  const n = hosts.size + accounts.size + addresses.size;
  if (best === null || best.covered === 0) return { verdict: "not-exercise", extras: n, registry_version: version };
  const extras = n - best.covered + (best.contains ? 0 : 1);
  return { verdict: extras === 0 ? "exercise" : "partial", extras, registry_version: version };
}

/** Why an output is not exactly `{ verdict, extras, registry_version }`, or null; with the descriptor, also that the count is no more than its values and the verdict's relations hold. */
export function matchOutputProblem(x: unknown, d: Descriptor | null): string | null {
  if (!isObj(x)) return "a match output is a mapping of verdict, extras and registry_version";
  const extra = stray(x, ["verdict", "extras", "registry_version"]);
  if (extra !== null) return `a match output has no "${extra}": it says a verdict, a count and the registry's version, nothing else`;
  if (!isOneOf(x.verdict, MATCH_VERDICTS)) return `a match output's verdict is one of ${MATCH_VERDICTS.join(", ")}`;
  if (!Number.isSafeInteger(x.extras) || (x.extras as number) < 0) return "a match output's extras is a whole number of 0 or more";
  if (!isStr(x.registry_version) || !SHA256.test(x.registry_version)) return "a match output's registry_version is a lowercase sha256";
  if (x.verdict === "exercise" && x.extras !== 0) return "an output of verdict exercise has no extras";
  if (x.verdict === "partial" && (x.extras as number) < 1) return "an output of verdict partial has at least one extra";
  if (d !== null) {
    const n = total(d);
    if ((x.extras as number) > n) return `a match output's extras is at most the descriptor's ${n} values`;
    if (x.verdict === "not-exercise" && x.extras !== n) return `an output of verdict not-exercise has every one of the descriptor's ${n} values as an extra`;
  }
  return null;
}

/** What the match stage records in the case, once: the descriptor, the registry's id and hash (never its rows) and the output. */
export interface MatchInputs { format: 1; descriptor: Descriptor; registry: { id: string; hash: string }; output: MatchOutput | null }
/** The match over a registry body's exercises, in the order of their ids (so the order a file lists them in never matters). */
export function matchOfInputs(d: Descriptor, exercises: readonly RegistryExercise[], version: string): MatchOutput {
  return matchOf(d, [...exercises].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), version);
}
