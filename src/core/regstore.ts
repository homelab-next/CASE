// The register store (slice 21): a ledger of its own (chain id "registers") at <store>/ledger.sqlite, with an empty blobs/ beside it, as the lessons store is.
// Only this class writes it, and only the workbench calls it: no command a person types writes a register. An entry comes from a request a person's gate
// signed in a source case (`enter` takes its source: case, seq and hash of the `register.requested` entry); the store makes it by the engine, once. Every
// refusal writes nothing: the fold's own rules are the check, run on the entry before it is appended.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "./blobs";
import { Ledger } from "./ledger";
import { applyRegister, foldRegister, initialRegister, keyOf } from "./register";
import type { RegisterEntry, RegisterState } from "./register";
import type { EnteredPayload, RequestedPayload } from "./registerguards";
import { Refused } from "./refused";
import type { Actor, Entry, EntryInput } from "./types";

export const REGISTERS_CHAIN = "registers";
const ENGINE: Actor = { kind: "system", id: "engine" };

export class RegisterRefused extends Refused {}
const CLOSED = "the register store is closed";

export interface RegisterSource { case: string; seq: number; hash: string }

export class RegisterStore {
  readonly dir: string;
  private readonly ledger: Ledger;
  private current: RegisterState;
  private closed = false;

  private constructor(dir: string, ledger: Ledger) {
    this.dir = dir;
    this.ledger = ledger;
    this.current = initialRegister();
    this.sync();
  }

  /**
   * Opens (making it) the store folder and, for a new one, writes its first entry: the stamp (`register.opened`, synthetic or not). A store stamped one way is
   * not opened by a workbench of the other: a synthetic store's entries (a persona's) never meet a real workbench, and a real store takes no persona's.
   */
  static open(dir: string, opts: { synthetic: boolean; now?: () => string; onError?: (error: unknown, entry?: Entry) => void }): RegisterStore {
    mkdirSync(dir, { recursive: true });
    new BlobStore(join(dir, "blobs"));
    const ledger = Ledger.open(join(dir, "ledger.sqlite"), REGISTERS_CHAIN, { ...(opts.now ? { now: opts.now } : {}), ...(opts.onError ? { onError: opts.onError } : {}) });
    try {
      if (ledger.head().seq === 0) ledger.append({ type: "register.opened", actor: ENGINE, payload: { synthetic: opts.synthetic } });
      const stamp = foldRegister(ledger.read(0)).synthetic;
      if (stamp !== opts.synthetic) throw new RegisterRefused(stamp === null ? "the register store has no stamp" : `the register store at ${dir} is stamped ${stamp ? "synthetic" : "real"}; this workbench is ${opts.synthetic ? "synthetic" : "real"}`);
    } catch (err) {
      ledger.close();
      throw err;
    }
    return new RegisterStore(dir, ledger);
  }

  get state(): Readonly<RegisterState> {
    if (!this.closed) this.sync();
    return this.current;
  }

  get open(): boolean {
    return !this.closed;
  }

  head(): { seq: number; hash: string } {
    return this.ledger.head();
  }

  /** The hash of entry 1; null for an empty store. */
  origin(): string | null {
    return this.ledger.get(1)?.hash ?? null;
  }

  entries(after = 0, limit = -1): Entry[] {
    return this.ledger.read(after, limit);
  }

  /**
   * Makes the entry a source request asks for, by the engine: idempotent by its source (the same case, seq and hash is returned, nothing written). The next
   * version number is the store's. Throws RegisterRefused, writing nothing, when the store's rules do not allow it (a gap, a second grant of an active key, a
   * key of another register, 32 versions of a key, 2000 entries of a register, a simulated entry in a store not stamped synthetic).
   */
  enter(source: RegisterSource, request: RequestedPayload): { entry: RegisterEntry; fresh: boolean } {
    const s = this.writable();
    const had = s.bySource[`${source.case}#${source.seq}#${source.hash}`];
    if (had !== undefined) return { entry: s.entries.find((e) => e.id === had)!, fresh: false };
    if (keyOf(request.body.subject) !== request.key) throw new RegisterRefused("the key is not the key of the subject");
    const n = (Object.hasOwn(s.byKey, `${request.register}/${request.key}`) ? s.byKey[`${request.register}/${request.key}`]!.length : 0) + 1;
    const payload: EnteredPayload = {
      id: `${request.register}/${request.key}/${n}`, register: request.register, key: request.key, n, op: request.op, supersedes: n === 1 ? null : n - 1,
      body: request.body, source: { case: source.case, seq: source.seq, hash: source.hash, request: request.id }, ...(request.simulated === true ? { simulated: true as const } : {}),
    };
    const input: EntryInput = { type: "register.entered", actor: ENGINE, payload };
    // the fold's rules are the check: the entry as it would be, applied to a copy of the state, must be taken
    const probe = applyRegister(s, { seq: s.seq + 1, ts: "", case: REGISTERS_CHAIN, actor: ENGINE, type: input.type, payload, cause: null, run: null, stage: null, job: null, prev_hash: "", hash: "" } as unknown as Entry);
    const refused = probe.skipped[probe.skipped.length - 1];
    if (refused !== undefined && refused.seq === s.seq + 1) throw new RegisterRefused(refused.reason);
    const entry = this.ledger.append(input);
    this.current = applyRegister(this.current, entry);
    const skipped = this.current.skipped.find((k) => k.seq === entry.seq);
    if (skipped !== undefined) throw new Error(`the register store wrote entry ${entry.seq}, which its fold skipped: ${skipped.reason}`);
    return { entry: this.current.entries[this.current.entries.length - 1]!, fresh: true };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.ledger.close();
  }

  private writable(): RegisterState {
    if (this.closed) throw new RegisterRefused(CLOSED);
    this.sync();
    return this.current;
  }

  /** Folds in whatever the ledger holds past the state (another handle on the same folder may have written). */
  private sync(): void {
    for (const e of this.ledger.read(this.current.seq)) this.current = applyRegister(this.current, e);
  }
}
