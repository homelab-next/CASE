// The action store (slice 25, R5): the setup's one record of what was done to its world. A ledger of its own (chain id "actions") at <store>/ledger.sqlite, hash-chained like the register store.
// Only this class writes it, and only the workbench calls it, only in a synthetic setup (the stamp, `action.opened`, is synthetic or not; a store stamped real takes no entry). An entry comes from
// the `action.executed` a person's command wrote in a source case (`enter` takes its source: case, seq and hash); the store makes it by the engine, once. Every refusal writes nothing: the fold's
// own rules are the check, run on the entry before it is appended. The world lake is made from this store and the effect table (src/modules/effects-world.ts).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "./blobs";
import { actionIdOf, isEntered, isOpened } from "./actguards";
import { targetStateBefore } from "./actions";
import type { EnteredPayload } from "./actguards";
import { ACTION_LIMITS } from "./effects";
import type { ActionRef, EffectAction } from "./effects";
import { Ledger } from "./ledger";
import { Refused } from "./refused";
import type { Actor, Entry, EntryInput } from "./types";

export const ACTIONS_CHAIN = "actions";
const ENGINE: Actor = { kind: "system", id: "engine" };
export class ActionRefused extends Refused {}
const CLOSED = "the action store is closed";
const SKIP_LIMIT = 100;
const SYSTEM = "an action entry is written by the workbench";

export interface ActionEntry extends ActionRef {
  /** The action's number in the store, from 1 with no gap. */
  n: number; actor: string;
  /** The case's `action.executed` entry this comes from. */
  source: { case: string; seq: number; hash: string };
  /** The seq of the entry in the store's own ledger (the order the fold decides in), and its time. */
  storeSeq: number; ts: string;
}
export interface ActionState {
  seq: number;
  /** The stamp of the first entry: null before it. */
  synthetic: boolean | null;
  entries: ActionEntry[];
  /** The source of each entry (`<case>#<seq>#<hash>`), so an executed action is entered once. */
  bySource: Record<string, string>;
  perCase: Record<string, number>;
  skipped: { seq: number; type: string; reason: string }[];
}

export const initialActions = (): ActionState => ({ seq: 0, synthetic: null, entries: [], bySource: {}, perCase: {}, skipped: [] });
const skip = (s: ActionState, e: Entry, reason: string): ActionState => ({ ...s, skipped: [...s.skipped, { seq: e.seq, type: String(e.type), reason }].slice(-SKIP_LIMIT) });
const sourceOf = (p: { case: string; seq: number; hash: string }): string => `${p.case}#${p.seq}#${p.hash}`;

/** One entry of the store's ledger. Never throws and never changes `s` or `e`. */
export function applyAction(s: ActionState, e: Entry): ActionState {
  const at: ActionState = { ...s, seq: e.seq };
  const p = e.payload as unknown;
  switch (e.type as string) {
    case "action.opened": {
      if (!isOpened(p)) return skip(at, e, "malformed action.opened");
      if (e.actor.kind !== "system" || e.actor.id !== ENGINE.id) return skip(at, e, SYSTEM);
      if (s.synthetic !== null || s.seq !== 0) return skip(at, e, "the store is opened once, by its first entry");
      return { ...at, synthetic: p.synthetic };
    }
    case "action.entered": {
      if (!isEntered(p)) return skip(at, e, "malformed action.entered");
      if (e.actor.kind !== "system" || e.actor.id !== ENGINE.id) return skip(at, e, SYSTEM);
      if (s.synthetic === null) return skip(at, e, "a store's first entry is action.opened");
      if (s.synthetic !== true) return skip(at, e, "an action is entered in a store stamped synthetic only");
      if (p.n !== s.entries.length + 1) return skip(at, e, "an action follows the one before it, counted from 1 with no gap");
      if (Object.hasOwn(s.bySource, sourceOf(p))) return skip(at, e, "an action is entered once");
      const last = s.entries[s.entries.length - 1];
      if (last !== undefined && Date.parse(p.at) < Date.parse(last.at)) return skip(at, e, "an action's instant does not go back");
      if ((s.perCase[p.case] ?? 0) >= ACTION_LIMITS.per_case) return skip(at, e, `a case has at most ${ACTION_LIMITS.per_case} actions`);
      if (s.entries.length >= ACTION_LIMITS.per_setup) return skip(at, e, `a setup has at most ${ACTION_LIMITS.per_setup} actions`);
      const entry: ActionEntry = { id: p.id, kind: p.kind, target: p.target, at: p.at, seq: e.seq, n: p.n, actor: p.actor, source: { case: p.case, seq: p.seq, hash: p.hash }, storeSeq: e.seq, ts: e.ts };
      return { ...at, entries: [...s.entries, entry], bySource: { ...s.bySource, [sourceOf(p)]: p.id }, perCase: { ...s.perCase, [p.case]: (s.perCase[p.case] ?? 0) + 1 } };
    }
    default:
      return at;
  }
}

/** The store's state after entry `upTo` (every entry when it is not given). */
export function foldActions(entries: readonly Entry[], upTo?: number): ActionState {
  let s = initialActions();
  for (const e of entries) {
    if (upTo !== undefined && e.seq > upTo) break;
    s = applyAction(s, e);
  }
  return s;
}

/** The actions in store order, as the effect rule takes them. */
export const actionRefs = (s: Readonly<ActionState>): ActionRef[] => s.entries.map((e) => ({ id: e.id, kind: e.kind, target: e.target, at: e.at, seq: e.storeSeq }));

/** The source's proof, run inside the store's transaction: a sentence says why the executed entry the caller names is not a source of this entry, null says it is. */
export type SourceCheck = () => string | null;
const UNIQUE_TABLE = "CREATE TABLE IF NOT EXISTS action_active (kind TEXT NOT NULL, target TEXT NOT NULL, source TEXT NOT NULL, UNIQUE (kind, target), UNIQUE (source))";
export interface ActionRequest { kind: EffectAction; target: string; at: string; actor: string }

export class ActionStore {
  readonly dir: string;
  private readonly ledger: Ledger;
  private current: ActionState;
  /** The state as the open transaction would leave it (STAGED: `current`, and so every reader outside the transaction, is unchanged until the outermost one commits; a rollback drops it). */
  private pending: ActionState | null = null;
  private depth = 0;
  /** How many `staged` calls are running now (synchronously): only code inside one sees `pending`; a reader between them, in a hold, sees the committed state. */
  private active = 0;
  private closed = false;

  private constructor(dir: string, ledger: Ledger) {
    this.dir = dir;
    this.ledger = ledger;
    this.current = initialActions();
    this.sync();
  }

  /** Opens (making it) the store folder and, for a new one, writes its stamp. A store stamped one way is not opened by a workbench of the other. */
  static open(dir: string, opts: { synthetic: boolean; now?: () => string; onError?: (error: unknown, entry?: Entry) => void }): ActionStore {
    mkdirSync(dir, { recursive: true });
    new BlobStore(join(dir, "blobs"));
    const ledger = Ledger.open(join(dir, "ledger.sqlite"), ACTIONS_CHAIN, { ...(opts.now ? { now: opts.now } : {}), ...(opts.onError ? { onError: opts.onError } : {}) });
    try {
      // one transaction, so two processes opening a new store at once stamp it once
      ledger.transaction(() => { if (ledger.head().seq === 0) ledger.append({ type: "action.opened", actor: ENGINE, payload: { synthetic: opts.synthetic } }); });
      const stamp = foldActions(ledger.read(0)).synthetic;
      if (stamp !== opts.synthetic) throw new ActionRefused(stamp === null ? "the action store has no stamp" : `the action store at ${dir} is stamped ${stamp ? "synthetic" : "real"}; this workbench is ${opts.synthetic ? "synthetic" : "real"}`);
    } catch (err) {
      ledger.close();
      throw err;
    }
    return new ActionStore(dir, ledger);
  }

  get state(): Readonly<ActionState> {
    if (!this.closed) this.sync();
    return this.view();
  }

  get open(): boolean { return !this.closed; }
  head(): { seq: number; hash: string } { return this.ledger.head(); }
  /** The hash of entry 1; null for an empty store. */
  origin(): string | null { return this.ledger.get(1)?.hash ?? null; }
  entries(after = 0, limit = -1): Entry[] { return this.ledger.read(after, limit); }

  /**
   * Makes the entry a case's `action.executed` asks for, by the engine. THE STORE IS THE AUTHORITY across processes: all of it runs in ONE exclusive transaction on the store's file (BEGIN IMMEDIATE, waiting out another process),
   * which re-reads the store as it is NOW, then, in this order: returns the entry already made for this source (idempotent); refuses a kind and target already acted on (the connector's own state, recomputed from the store as it is);
   * runs `check` (the source: the case's own ledger read now, its fold, the shared proof; a sentence refuses); applies the fold's rules to the entry as it would be; keeps the unique key (kind, exact target) in a table of the same
   * file; and appends. A refusal writes nothing. `check` is REQUIRED (the caller's closure over the source case; the type has no optional form, and a test of the store alone passes the NO_CHECK of tests/helpers, which src cannot import).
   * The id is the store's next. Throws ActionRefused.
   */
  enter(source: { case: string; seq: number; hash: string }, req: ActionRequest, check: SourceCheck): { entry: ActionEntry; fresh: boolean } {
    if (this.closed) throw new ActionRefused(CLOSED);
    if (typeof check !== "function") throw new ActionRefused("an action is entered with its source check: the proof of the case's execution is not optional");
    return this.staged(() => {
      this.sync();
      const s = this.view();
      const had = s.bySource[sourceOf(source)];
      if (had !== undefined) return { entry: s.entries.find((e) => e.id === had)!, fresh: false };
      const now = targetStateBefore(req.kind, req.target, s.entries);
      if (now === "isolated" || now === "disabled") throw new ActionRefused(`${req.kind} on ${req.target} is already done in this setup (the target is ${now}): the store holds one active entry for a kind and target`);
      const why = check();
      if (why !== null) throw new ActionRefused(`the execution does not stand as a source: ${why}`);
      const n = s.entries.length + 1;
      const payload = { id: actionIdOf(n), case: source.case, seq: source.seq, hash: source.hash, kind: req.kind, target: req.target, at: req.at, n, actor: req.actor } as EnteredPayload;
      const input: EntryInput = { type: "action.entered", actor: ENGINE, payload };
      // the fold's rules are the check: the entry as it would be, applied to a copy of the state, must be taken
      const probe = applyAction(s, { seq: s.seq + 1, ts: "", case: ACTIONS_CHAIN, actor: ENGINE, type: input.type, payload, cause: null, run: null, stage: null, job: null, prev_hash: "", hash: "" } as unknown as Entry);
      const refused = probe.skipped[probe.skipped.length - 1];
      if (refused !== undefined && refused.seq === s.seq + 1) throw new ActionRefused(refused.reason);
      // the unique key of the file itself: one row per (kind, target) and per executed entry, so a second entry for either cannot exist even if every check above were skipped
      this.ledger.sql(UNIQUE_TABLE);
      for (const e of s.entries) this.ledger.sql("INSERT OR IGNORE INTO action_active (kind, target, source) VALUES (?, ?, ?)", e.kind, e.target, e.source.hash);
      try { this.ledger.sql("INSERT INTO action_active (kind, target, source) VALUES (?, ?, ?)", req.kind, req.target, source.hash); } catch { throw new ActionRefused(`${req.kind} on ${req.target}, or that executed entry, is already held by an active entry of the store`); }
      const entry = this.ledger.append(input);
      const next = applyAction(s, entry);
      const skipped = next.skipped.find((k) => k.seq === entry.seq);
      if (skipped !== undefined) throw new Error(`the action store wrote entry ${entry.seq}, which its fold skipped: ${skipped.reason}`);
      this.pending = next;
      return { entry: next.entries[next.entries.length - 1]!, fresh: true };
    });
  }

  /** Runs `fn` (which may enter and apply the world) inside the store's one transaction. */
  atomic<T>(fn: () => T): T {
    if (this.closed) throw new ActionRefused(CLOSED);
    return this.staged(fn);
  }

  /** Holds the store's write lock across `fn`, which may wait (the connector's answer): no other process enters until it ends. */
  hold<T>(fn: () => Promise<T>): Promise<T> {
    if (this.closed) throw new ActionRefused(CLOSED);
    // the hold is the OUTERMOST transaction: an atomic inside it is nested, and what it stages is promoted only when the hold's commit has stood (and read back from the file, so memory is disk)
    if (this.depth > 0) return this.ledger.hold(fn);
    this.depth = 1;
    this.pending = null;
    return this.ledger.hold(fn).finally(() => {
      this.pending = null;
      this.depth = 0;
      if (!this.closed) this.sync();
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.ledger.close();
  }

  /** The state a reader inside the open transaction sees (its own staged entries), else the committed one. */
  private view(): ActionState { return this.active > 0 ? this.pending ?? this.current : this.current; }

  /**
   * One transaction on the store's file whose effects on the in-memory state are STAGED: what `fn` enters is in `pending` (so `fn`'s own reads, the world's application among them, see it) and becomes `current` only after the
   * OUTERMOST transaction commits; a throw anywhere (a nested step, the world's application, the commit) drops it, so memory is the committed file's, as a rollback leaves it, with no reopen.
   */
  private staged<T>(fn: () => T): T {
    this.active += 1;
    try {
      if (this.depth > 0) {
        // nested (in another atomic, or in a hold): only the outermost promotes, and a throw here takes back this step's staging
        const mark = this.pending;
        try { return this.ledger.transaction(fn); } catch (err) { this.pending = mark; throw err; }
      }
      this.depth = 1;
      this.pending = null;
      try {
        const r = this.ledger.transaction(fn);
        if (this.pending !== null) this.current = this.pending;
        return r;
      } finally {
        this.pending = null;
        this.depth = 0;
      }
    } finally {
      this.active -= 1;
    }
  }

  private sync(): void {
    // in a hold but outside an atomic nothing is read: the file holds the hold's uncommitted rows, and a reader sees the committed state
    if (this.depth > 0 && this.active === 0) return;
    let s = this.view();
    for (const e of this.ledger.read(s.seq)) s = applyAction(s, e);
    if (this.depth > 0) this.pending = s; else this.current = s;
  }
}
