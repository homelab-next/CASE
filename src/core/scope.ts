// The scope of an inquiry (slice 23, ruling R5): what a case may QUERY, set by the people who approved it. A loop that declares `scope: required` signs, at its plan gate, a scope record
// (accounts, hosts, sources, a window and a cap on lookups); before it is signed no lookup runs in that case, after it the runner refuses any lookup outside it, and `verify` rescans every
// lookup of the case against it. This governs what a CASE may ask of a source, not who may see a case: nothing here reads who is asking. Pure and browser-safe.
import { isObj } from "./state/guards";

/** The caps of a record: each list at most `list` values, the window at most `window_days` days, the lookups at most `query_cap`. */
export const SCOPE_LIMITS = { list: 32, window_days: 90, query_cap: 200, value_chars: 200 } as const;
const DAY_MS = 86_400_000;

export interface ScopeRecord { accounts: string[]; hosts: string[]; sources: string[]; window: { from: string; to: string }; query_cap: number }
/** What the fold keeps of the signed record: the record, its sha256 as the acceptance recorded it, and the acceptance's seq. */
export interface ScopeState { record: ScopeRecord; hash: string; seq: number }

const KEYS = ["accounts", "hosts", "sources", "window", "query_cap"] as const;
const isInstant = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(x) && Number.isFinite(Date.parse(x));

/** The sentence that refuses a record that is not exactly the shape defined (key set, types, caps, window), or null. */
export function scopeProblem(x: unknown): string | null {
  if (!isObj(x)) return "a scope is a mapping of accounts, hosts, sources, window and query_cap";
  const extra = Object.keys(x).find((k) => !(KEYS as readonly string[]).includes(k));
  if (extra !== undefined) return `a scope has no "${extra}"`;
  const missing = KEYS.find((k) => !Object.hasOwn(x, k));
  if (missing !== undefined) return `a scope names its ${missing}`;
  for (const k of ["accounts", "hosts", "sources"] as const) {
    const v = x[k];
    if (!Array.isArray(v)) return `a scope's ${k} is a list`;
    if (v.length > SCOPE_LIMITS.list) return `a scope's ${k} holds at most ${SCOPE_LIMITS.list} values`;
    if (!v.every((s) => typeof s === "string" && s !== "" && s.length <= SCOPE_LIMITS.value_chars && s === s.trim())) return `a scope's ${k} are texts of 1 to ${SCOPE_LIMITS.value_chars} characters, trimmed`;
    if (new Set(v).size !== v.length) return `a scope's ${k} names a value twice`;
  }
  if ((x.sources as unknown[]).length === 0) return "a scope names at least one source";
  if ((x.accounts as unknown[]).length + (x.hosts as unknown[]).length === 0) return "a scope names at least one account or host";
  const w = x.window;
  if (!isObj(w) || Object.keys(w).some((k) => k !== "from" && k !== "to") || !isInstant(w.from) || !isInstant(w.to)) return "a scope's window is { from, to }, two instants";
  const span = Date.parse(w.to) - Date.parse(w.from);
  if (!(span > 0)) return "a scope's window ends after it starts";
  if (span > SCOPE_LIMITS.window_days * DAY_MS) return `a scope's window is at most ${SCOPE_LIMITS.window_days} days`;
  const cap = x.query_cap;
  if (!Number.isSafeInteger(cap) || (cap as number) < 1 || (cap as number) > SCOPE_LIMITS.query_cap) return `a scope's query_cap is a whole number from 1 to ${SCOPE_LIMITS.query_cap}`;
  return null;
}

export const isScopeRecord = (x: unknown): x is ScopeRecord => scopeProblem(x) === null;

/** What a lookup asks, as the runner knows it before sending and as the ledger records it after (`query.issued`): the source, the window as asked, the bound value, and how many lookups the case has made before this one. */
export interface ScopeAsk { source: string; window: { from: string | null; to: string | null }; bound: unknown; made: number }

/** Which entity list a bound name draws from: an account name, a host name, or `value` (a pivot's one value: either). Any other name is not one the guard can place, so it is refused. */
const KIND_OF: Readonly<Record<string, "account" | "host" | "either">> = { account: "account", user: "account", username: "account", host: "host", hostname: "host", value: "either" };

/** The sentence that refuses a bound mapping in a scope-required case, or null: every key names an account or host, every value is a listed one of that kind, and at least one value is bound (a scope has no aggregate-only flag). */
export function boundRefusal(scope: ScopeRecord, bound: unknown): string | null {
  if (!isObj(bound)) return "the bound values of a lookup must be a mapping of name to value";
  let entities = 0;
  for (const [name, v] of Object.entries(bound)) {
    const kind = Object.hasOwn(KIND_OF, name) ? KIND_OF[name]! : null;
    if (kind === null) return `the bound name {${name}} is not an account or a host the scope of this inquiry can check; name it account, user, username, host, hostname or value`;
    if (v === null || v === "") continue;
    if (typeof v !== "string" && typeof v !== "number") return `the value for {${name}} is not a text or a number the scope of this inquiry can check`;
    const t = String(v);
    const ok = (kind !== "host" && scope.accounts.includes(t)) || (kind !== "account" && scope.hosts.includes(t));
    if (!ok) return `the ${kind === "either" ? "account or host" : kind} asked about ({${name}}) is not in the scope of this inquiry`;
    entities += 1;
  }
  if (entities === 0) return "this lookup binds no account or host, and the scope of this inquiry does not allow aggregate-only queries";
  return null;
}

/**
 * The sentence that refuses a lookup outside the scope, or null. The one rule the runner applies and verify applies again, so replay equals live. The guard sees the source, the
 * window asked, the bound value and the count; it cannot read entities out of free query text, so every bound value must be a listed account or host of the kind its name says, and one at least must be bound, and the
 * source must be listed. A lookup past `query_cap` is refused.
 */
export function scopeRefusal(scope: ScopeRecord, ask: ScopeAsk): string | null {
  if (!scope.sources.includes(ask.source)) return `the scope of this inquiry does not list the source ${ask.source}`;
  const from = ask.window.from === null ? NaN : Date.parse(ask.window.from);
  const to = ask.window.to === null ? NaN : Date.parse(ask.window.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return "the scope of this inquiry needs a window with both ends set";
  if (from < Date.parse(scope.window.from) || to > Date.parse(scope.window.to)) return `the window asked is not inside the scope's window (${scope.window.from} to ${scope.window.to})`;
  const unbound = boundRefusal(scope, ask.bound);
  if (unbound !== null) return unbound;
  if (ask.made >= scope.query_cap) return `the scope of this inquiry allows ${scope.query_cap} lookups; ${ask.made} are made`;
  return null;
}

/** The refusal of every lookup before a scope is signed. */
export const NO_SCOPE = "this inquiry's loop requires a signed scope at its plan gate, and none is signed yet: no lookup runs until it is";
