// Registers (slice 21): the key of an entry, the fold of a register store's ledger (latest version per key; status computed at an instant, never written),
// the snapshot a case binds and its version. Server-side core: it hashes. The shapes, limits and the body built from a signed decision are
// registerguards.ts's. The store's ledger is written only through RegisterStore (regstore.ts); this fold ignores every other entry type.
import { canonical } from "./canonical";
import type { Json } from "./canonical";
import { sha256Hex } from "./hash";
import { REGISTER_LIMITS, REGISTER_TABLE, REGISTERS, entryId, expiryProblem, isEntered, isOpened } from "./registerguards";
import type { EnteredPayload, RegisterBody, RegisterName, RegisterOp } from "./registerguards";
import type { Entry } from "./types";

export * from "./registerguards";

/** `overdue` (C6): a POA&M item past its due instant is an open obligation, still active for a snapshot; only an exception expires. */
export type RegisterStatus = "active" | "overdue" | "expired" | "revoked" | "closed";
export interface RegisterEntry {
  id: string; register: RegisterName; key: string; n: number; op: RegisterOp; supersedes: number | null; body: RegisterBody;
  source: EnteredPayload["source"]; simulated: boolean; seq: number; ts: string;
}
export interface RegisterState {
  seq: number;
  /** The stamp of the first entry: null before it. */
  synthetic: boolean | null;
  entries: RegisterEntry[];
  /** The versions of each key (`<register>/<key>`), in order. */
  byKey: Record<string, RegisterEntry[]>;
  /** The source request of each entry (`<case>#<seq>#<hash>`), so a request is entered once. */
  bySource: Record<string, string>;
  counts: Record<RegisterName, number>;
  skipped: { seq: number; type: string; reason: string }[];
}

const SKIP_LIMIT = 100;
const SYSTEM = "a register entry is written by the workbench";

/** The key of a subject: its control, then 12 hex digits of the hash of its sorted entities, so the same entities in any order are one key. */
export function keyOf(subject: { control: string; entities: readonly string[] }): string {
  const sorted = [...subject.entities].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `${subject.control}.${sha256Hex(canonical(sorted as unknown as Json)).slice(0, 12)}`;
}

export const initialRegister = (): RegisterState => ({ seq: 0, synthetic: null, entries: [], byKey: {}, bySource: {}, counts: { exceptions: 0, poam: 0 }, skipped: [] });
const skip = (s: RegisterState, e: Entry, reason: string): RegisterState => ({ ...s, skipped: [...s.skipped, { seq: e.seq, type: String(e.type), reason }].slice(-SKIP_LIMIT) });
const sourceOf = (p: EnteredPayload): string => `${p.source.case}#${p.source.seq}#${p.source.hash}`;
const ms = (iso: string): number => Date.parse(iso);

/** The version a version stands on: itself, or (for a reject) the nearest earlier version that is not one. */
export function baseOf(versions: readonly RegisterEntry[], at: number): RegisterEntry | null {
  for (let i = at; i >= 0; i--) if (versions[i]!.op !== "reject") return versions[i]!;
  return null;
}

/** The status of one version at an instant: computed from its own expiry and op, never written. A reject keeps the item as the version it rejects a claim on. */
export function statusOf(s: Readonly<RegisterState>, entry: RegisterEntry, at: string): RegisterStatus {
  const versions = s.byKey[`${entry.register}/${entry.key}`] ?? [entry];
  const base = baseOf(versions, Math.max(0, versions.findIndex((v) => v.n === entry.n)));
  if (base === null) return "closed";
  if (base.op === "revoke") return "revoked";
  if (base.op === "close") return "closed";
  if (base.body.expiry === null || ms(at) < ms(base.body.expiry)) return "active";
  return entry.register === "poam" ? "overdue" : "expired";
}

const latest = (s: Readonly<RegisterState>, register: string, key: string): RegisterEntry | null => {
  const v = s.byKey[`${register}/${key}`];
  return v === undefined ? null : v[v.length - 1]!;
};

/** Why `p` may not follow the versions of its key, or null: the transition each op allows. */
function transitionProblem(s: Readonly<RegisterState>, p: EnteredPayload): string | null {
  const last = latest(s, p.register, p.key);
  const at = p.body.at;
  const stat = last === null ? null : statusOf(s, last, at);
  switch (p.op) {
    case "grant":
      return last !== null && stat === "active" ? `${p.register}/${p.key} is active: renew it, do not grant it again` : null;
    case "renew":
      return last === null || (last.op !== "grant" && last.op !== "renew") ? "renew needs an earlier grant of this key" : null;
    case "revoke":
      return last === null || (last.op !== "grant" && last.op !== "renew") || stat !== "active" ? "revoke needs an active grant of this key" : null;
    case "open":
      return last !== null && last.op !== "close" ? `${p.register}/${p.key} is open: close it or reject the claim before opening it again` : null;
    case "close":
    case "reject":
      return last === null || last.op === "close" ? `${p.op} needs an open item of this key` : null;
  }
}

/** One entry of the store's ledger. Never throws and never changes `s` or `e`. */
export function applyRegister(s: RegisterState, e: Entry): RegisterState {
  const at: RegisterState = { ...s, seq: e.seq };
  const p = e.payload as unknown;
  switch (e.type) {
    case "register.opened": {
      if (!isOpened(p)) return skip(at, e, "malformed register.opened");
      if (e.actor.kind !== "system") return skip(at, e, SYSTEM);
      if (s.synthetic !== null || s.seq !== 0) return skip(at, e, "the store is opened once, by its first entry");
      return { ...at, synthetic: p.synthetic };
    }
    case "register.entered": {
      if (!isEntered(p)) return skip(at, e, "malformed register.entered");
      if (e.actor.kind !== "system") return skip(at, e, SYSTEM);
      if (s.synthetic === null) return skip(at, e, "a store's first entry is register.opened");
      if (keyOf(p.body.subject) !== p.key) return skip(at, e, "the key is not the key of the subject");
      const other = REGISTERS.find((r) => r !== p.register && Object.hasOwn(s.byKey, `${r}/${p.key}`));
      if (other !== undefined) return skip(at, e, `the key ${p.key} is already used in ${other}`);
      if (Object.hasOwn(s.bySource, sourceOf(p))) return skip(at, e, "a request is entered once");
      const versions = Object.hasOwn(s.byKey, `${p.register}/${p.key}`) ? s.byKey[`${p.register}/${p.key}`]! : [];
      if (p.n !== versions.length + 1) return skip(at, e, "a version follows the one before it, counted from 1 with no gap");
      if (versions.length >= REGISTER_LIMITS.versions_per_key) return skip(at, e, `a key has at most ${REGISTER_LIMITS.versions_per_key} versions`);
      if (s.counts[p.register] >= REGISTER_LIMITS.entries_per_register) return skip(at, e, `a register holds at most ${REGISTER_LIMITS.entries_per_register} entries`);
      if (p.simulated === true && s.synthetic !== true) return skip(at, e, "a simulated entry is in a store stamped synthetic only");
      const why = expiryProblem(p.register, p.op, p.body.expiry, p.body.at) ?? transitionProblem(s, p);
      if (why !== null) return skip(at, e, why);
      const entry: RegisterEntry = {
        id: p.id, register: p.register, key: p.key, n: p.n, op: p.op, supersedes: p.supersedes, body: JSON.parse(JSON.stringify(p.body)) as RegisterBody,
        source: { ...p.source }, simulated: p.simulated === true, seq: e.seq, ts: e.ts,
      };
      return {
        ...at, entries: [...s.entries, entry], byKey: { ...s.byKey, [`${p.register}/${p.key}`]: [...versions, entry] }, bySource: { ...s.bySource, [sourceOf(p)]: p.id },
        counts: { ...s.counts, [p.register]: s.counts[p.register] + 1 },
      };
    }
    default:
      return at;
  }
}

/** The store's state after entry `upTo` (every entry when it is not given). */
export function foldRegister(entries: readonly Entry[], upTo?: number): RegisterState {
  let s = initialRegister();
  for (const e of entries) {
    if (upTo !== undefined && e.seq > upTo) break;
    s = applyRegister(s, e);
  }
  return s;
}

const lt = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** The latest version of each key that is active (or, a POA&M item, overdue: still owed) at `at`, by id (register, key, then n). */
export function activeEntries(s: Readonly<RegisterState>, at: string, registers: readonly RegisterName[] = REGISTERS): RegisterEntry[] {
  return Object.values(s.byKey)
    .map((v) => v[v.length - 1]!)
    .filter((e) => registers.includes(e.register) && ["active", "overdue"].includes(statusOf(s, e, at)))
    .sort((a, b) => lt(a.register, b.register) || lt(a.key, b.key) || a.n - b.n);
}

export interface SnapshotEntry { id: string; register: RegisterName; key: string; n: number; op: RegisterOp; body: RegisterBody; simulated?: true }
export interface Snapshot { format: 1; entries: SnapshotEntry[] }
export const SNAPSHOT_FORMAT = 1;
/** The active entries at `at`, as the blob a case binds holds them: no clock, no status, nothing but what the entries say. */
export function snapshotOf(s: Readonly<RegisterState>, at: string, registers: readonly RegisterName[] = REGISTERS): Snapshot {
  return {
    format: SNAPSHOT_FORMAT,
    entries: activeEntries(s, at, registers).map((e) => ({ id: e.id, register: e.register, key: e.key, n: e.n, op: e.op, body: e.body, ...(e.simulated ? { simulated: true as const } : {}) })),
  };
}
/** The version of a register as a case sees it: the canonical hash of the snapshot. */
export const versionOf = (snapshot: Snapshot): string => sha256Hex(canonical(snapshot as unknown as Json));
export { entryId, REGISTER_TABLE };
