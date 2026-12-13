// The family reader the server uses: one place that starts a module (run.ts), reads what it printed (read.ts) and projects it to the page's shape
// (wire.ts). Answers are held in memory for five minutes per module, verb and arguments; `again()` drops them. Nothing a module printed is written
// to disk, and nothing here touches a case store, a case file or a ledger.
import type { FamilyModuleConfig } from "./tokens";
import { FAMILY_TOKENS, TILE_MODULES, tokenInfo } from "./tokens";
import { CATALOGUE_LIMIT, listed, runModule, SMALL_LIMIT } from "./run";
import type { Call, Limits, Ran, Spec } from "./run";
import { readAnswer, readCatalogue, readDescribe } from "./read";
import type { Bad, Catalogued, Described } from "./read";
import { isDoc } from "./json";
import type { Strict } from "./json";
import { block, CELL_MAX, isPlainToken, oneLine } from "./text";
import type { Failed, FamilyCell, FamilyItemAnswer, FamilyListAnswer, FamilyListView, FamilyModuleView, FamilyModulesView, FamilyRow, ModuleState, Tier } from "./wire";

export const HOLD_MS = 5 * 60_000;
export const MAX_ROWS = 2000;
export const MAX_PLATFORMS = 12;

export interface FamilyOptions { now?: () => number; limits?: Limits; hold_ms?: number }

type Opened = { ok: true; described: Described; spec: Spec } | Bad;
interface Held { view: FamilyListView; index: Map<string, { sections: Set<string>; platforms: Set<string>; hash: string | null }> }
type Listing = { ok: true; held: Held } | Bad;

const iso = (t: number): string => new Date(t).toISOString();
const hash8 = (h: unknown): string | null => (typeof h === "string" && /^[0-9a-f]{64}$/.test(h) ? h.slice(0, 8) : null);

export class FamilyReader {
  private readonly cache = new Map<string, { at: number; value: Promise<unknown> }>();
  private readonly good = new Map<string, FamilyListView>();
  private readonly errors = new Map<string, string>();
  private readonly now: () => number;
  private readonly hold: number;
  private readonly limits: Limits;

  constructor(private readonly modules: Readonly<Record<string, FamilyModuleConfig>>, opts: FamilyOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.hold = opts.hold_ms ?? HOLD_MS;
    this.limits = opts.limits ?? {};
  }

  /** "Ask again": every held answer is dropped (the last good answers stay, and are marked with their time when shown). */
  again(): void { this.cache.clear(); }

  private held<T>(key: string, make: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit !== undefined && this.now() - hit.at < this.hold) return hit.value as Promise<T>;
    const value = make();
    this.cache.set(key, { at: this.now(), value });
    return value;
  }

  private spec(token: string): Spec | null {
    const m = this.modules[token];
    if (m === undefined || tokenInfo(token) === null) return null;
    return { token, command: m.command, ...(m.cwd === undefined ? {} : { cwd: m.cwd }), ...(m.data === undefined ? {} : { data: m.data }) };
  }

  private ask(spec: Spec, call: Call, big = false): Promise<Ran> {
    return runModule(spec, call, { ...this.limits, maxBytes: big ? CATALOGUE_LIMIT : SMALL_LIMIT }).then((r) => {
      // the text a failing command printed on standard error is kept only when the caller asked for it (`family check`); the page is never given it
      if (this.limits.keepStderr === true && r.stderr !== "") this.errors.set(spec.token, block(r.stderr, 2000).text);
      return r;
    });
  }

  /** What a command last printed on standard error, cleaned for a terminal; only when `keepStderr` was asked for. */
  stderrOf(token: string): string { return this.errors.get(token) ?? ""; }

  private open(token: string): Promise<Opened> {
    return this.held(`${token}|describe`, async (): Promise<Opened> => {
      const spec = this.spec(token);
      if (spec === null) return { ok: false, state: "not answering", say: "it is not set up" };
      const r = readDescribe(await this.ask(spec, { verb: "describe" }), token);
      return r.ok ? { ok: true, described: r.described, spec } : r;
    });
  }

  private listing(token: string): Promise<Listing> {
    return this.held(`${token}|catalogue`, async (): Promise<Listing> => {
      const o = await this.open(token);
      if (!o.ok) return o;
      const r = readCatalogue(await this.ask(o.spec, { verb: "catalogue" }, true), token, o.described, CATALOGUE_LIMIT);
      if (!r.ok) return r;
      const held = this.project(token, o.described, r.catalogue, this.modules[token]!);
      this.good.set(token, held.view);
      return { ok: true, held };
    });
  }

  private project(token: string, d: Described, c: Catalogued, conf: FamilyModuleConfig): Held {
    const name = tokenInfo(token)!.name;
    const meaning = new Map(d.statuses.map((s) => [s.word, s]));
    const tierOfWord = (w: string): Tier => meaning.get(w)?.tier ?? "none";
    const platforms = new Set<string>();
    for (const it of c.items) if (isDoc(it.status)) for (const p of Object.keys(it.status)) if (isPlainToken(p)) platforms.add(p);
    const cols = [...platforms].sort().slice(0, MAX_PLATFORMS);
    const notes: string[] = [];
    const rows: FamilyRow[] = [];
    const index: Held["index"] = new Map();
    let leftOut = 0;
    let shortened = 0;
    let more = 0;
    for (const it of c.items) {
      if (!isPlainToken(it.id) || index.has(it.id)) { leftOut++; continue; }
      if (rows.length >= MAX_ROWS) { more++; continue; }
      const cell = (x: unknown, tier: Tier = "none"): FamilyCell => {
        const o = oneLine(x, CELL_MAX);
        if (o.cut) shortened++;
        return { text: o.text, tier };
      };
      const status = isDoc(it.status) ? it.status : {};
      const effect = it.action_effect === "read-only" || it.action_effect === "changes" ? it.action_effect : "destructive";
      const words = cols.map((p): FamilyCell => (typeof status[p] === "string" ? cell(status[p], tierOfWord(oneLine(status[p], 60).text)) : { text: "", tier: "none" }));
      rows.push({ id: it.id, cells: [cell(it.title), ...words, { text: effect, tier: "none" }] });
      index.set(it.id, {
        sections: new Set(Array.isArray(it.sections) ? it.sections.filter(isPlainToken) : []),
        platforms: new Set(Object.keys(status).filter(isPlainToken)),
        hash: hash8(it.plan_sha256),
      });
    }
    if (leftOut > 0) notes.push(`${leftOut} ${leftOut === 1 ? "row" : "rows"} left out: its id is not a plain token or is listed twice`);
    if (shortened > 0) notes.push(`${shortened} ${shortened === 1 ? "value was" : "values were"} shortened to ${CELL_MAX} characters`);
    if (more > 0) notes.push(`${more} more ${more === 1 ? "row" : "rows"} than the ${MAX_ROWS} a screen shows`);
    if (!c.whole) notes.push(`${name} says this list is not whole`);
    if (!c.hashChecked) notes.push("the catalogue carries no hash CASE could check");
    if (conf.seen !== undefined && conf.seen !== c.version) notes.push(`changed: was ${oneLine(conf.seen, 64).text}`);
    return {
      view: {
        token, name, title: d.title, unit: TILE_MODULES.find((m) => m.token === token)?.unit ?? "rows", version: c.version, read_at: iso(this.now()), private: d.catalogue.private, hash8: hash8(c.hash), examples: conf.data === undefined, ships: tokenInfo(token)!.ships, whole: c.whole,
        more, left_out: leftOut, notes, columns: ["Title", ...cols, "Does"], rows,
        meanings: d.statuses, from_memory: null,
      },
      index,
    };
  }

  private failed(token: string, b: Bad): Failed {
    return { ok: false, token, name: tokenInfo(token)?.name ?? token, state: b.state, say: b.say };
  }

  async list(token: string): Promise<FamilyListAnswer> {
    if (this.spec(token) === null) return { ...this.failed(token, { ok: false, state: "not answering", say: "it is not set up" }), state: "not set up", say: notSetUp(token), last_good: null };
    const l = await this.listing(token);
    if (l.ok) return { ok: true, view: l.held.view };
    const last = this.good.get(token);
    return { ...this.failed(token, l), last_good: last === undefined ? null : { ...last, from_memory: last.read_at } };
  }

  async item(token: string, id: string, section: string | null, platform: string | null): Promise<FamilyItemAnswer> {
    const spec = this.spec(token);
    if (spec === null) return { ...this.failed(token, { ok: false, state: "not answering", say: "" }), state: "not set up", say: notSetUp(token) };
    const l = await this.listing(token);
    if (!l.ok) return this.failed(token, l);
    const known = l.held.index.get(id);
    const listedId = listed(id, new Set(l.held.index.keys()));
    if (known === undefined || listedId === null) return this.failed(token, { ok: false, state: "refused", say: "the module's list does not hold that item" });
    const wanted = section ?? (known.sections.has("summary") ? "summary" : [...known.sections][0] ?? "");
    const sectionL = listed(wanted, known.sections);
    if (sectionL === null) return this.failed(token, { ok: false, state: "refused", say: "the module's list does not give that item that section" });
    const options: { flag: "--section" | "--platform"; value: NonNullable<ReturnType<typeof listed>> }[] = [{ flag: "--section", value: sectionL }];
    if (platform !== null) {
      const platformL = listed(platform, known.platforms);
      if (platformL === null) return this.failed(token, { ok: false, state: "refused", say: "the module's list does not give that item that platform" });
      options.push({ flag: "--platform", value: platformL });
    }
    const o = await this.open(token);
    if (!o.ok) return this.failed(token, o);
    const key = `${token}|get|${id}|${wanted}|${platform ?? ""}`;
    const got = await this.held(key, async () => readAnswer(await this.ask(spec, { verb: "get", id: listedId, options }), token));
    if (!got.ok) return this.failed(token, got);
    const a = got.answer;
    const trust = a.trust ?? {};
    const statuses: { platform: string; word: string; tier: Tier }[] = [];
    if (isDoc(trust.status)) {
      const t = new Map(o.described.statuses.map((s) => [s.word, s.tier]));
      for (const [p, w] of Object.entries(trust.status).slice(0, 40)) if (isPlainToken(p) && typeof w === "string") statuses.push({ platform: p, word: oneLine(w, 60).text, tier: t.get(oneLine(w, 60).text) ?? "none" });
    }
    const text = block(a.data.text);
    const notes = [...a.notes];
    if (!a.whole) notes.push(`${tokenInfo(token)!.name} says this answer is not whole`);
    if (text.cut) notes.push("the text was cut");
    const missing = Array.isArray(a.data.missing) ? a.data.missing.slice(0, 20).map((m: Strict) => oneLine(m, 80).text).filter((m: string) => m !== "") : [];
    return {
      ok: true,
      view: {
        token, name: tokenInfo(token)!.name, id, title: oneLine(a.data.title, CELL_MAX).text, version: a.version || o.described.version, read_at: iso(this.now()),
        private: a.private, examples: this.modules[token]!.data === undefined, ships: tokenInfo(token)!.ships, whole: a.whole, notes,
        section: wanted, platform, sections: o.described.sections.filter((s) => known.sections.has(s.name)), platforms: [...known.platforms].sort(),
        trust_line: oneLine(trust.line, CELL_MAX).text, statuses, plan_hash8: known.hash, text: text.text, missing,
      },
    };
  }

  /** One row for every configured module, and for each module that has a tile even when it is not named. */
  async modulesView(): Promise<FamilyModulesView> {
    const tokens = FAMILY_TOKENS.map((t) => t.token).filter((t) => this.modules[t] !== undefined || TILE_MODULES.some((m) => m.token === t));
    const rows = await Promise.all(tokens.map((t) => this.moduleRow(t)));
    const set = rows.filter((r) => r.state !== "not set up");
    return { read_at: iso(this.now()), modules: rows, answering: rows.filter((r) => r.state === "answering").length, set_up: set.length, examples: set.some((r) => r.examples && r.ships === "examples"), library: set.some((r) => r.examples && r.ships === "library") };
  }

  private async moduleRow(token: string): Promise<FamilyModuleView> {
    const info = tokenInfo(token)!;
    const tiles = TILE_MODULES.filter((m) => m.token === token).map((m) => m.mode);
    const base = { token, name: info.name, tiles };
    if (this.modules[token] === undefined) {
      return { ...base, state: "not set up", say: notSetUp(token), version: null, contract: null, data: "none", examples: false, ships: info.ships, changed: null, count: tiles.length > 0 ? "not set up" : null };
    }
    const conf = this.modules[token]!;
    const data = conf.data === undefined ? "none" : "set";
    const o = await this.open(token);
    if (!o.ok) return { ...base, state: o.state, say: o.say, version: null, contract: null, data, examples: false, ships: info.ships, changed: null, count: tiles.length > 0 ? o.state : null };
    let state: ModuleState = "answering";
    let say: string | null = null;
    let count: string | null = null;
    const unit = TILE_MODULES.find((m) => m.token === token)?.unit;
    if (unit !== undefined) {
      const l = await this.listing(token);
      if (l.ok) count = `${l.held.view.rows.length + l.held.view.more} ${unit}`;
      else { state = l.state; say = l.say; count = l.state; }
    }
    return {
      ...base, state, say, version: o.described.version, contract: o.described.contract, data, examples: conf.data === undefined, ships: info.ships,
      changed: conf.seen !== undefined && conf.seen !== o.described.version ? `was ${oneLine(conf.seen, 64).text}` : null, count,
    };
  }
}

/** The sentence for a module the configuration does not name: the key to add. */
export const notSetUp = (token: string): string => `${tokenInfo(token)?.name ?? "This module"} is not set up. Add it under family.modules.${token} in the configuration.`;
