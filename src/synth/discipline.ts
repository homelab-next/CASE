// `bun run synth discipline` (slice 23, the person's): how well the insider cases kept to their discipline, read from the LEDGER ONLY: every entry and blob of each insider case, and the setup's own exercise registry file (a declared
// context file, never a truth). It imports no reader of a truth and names no truth folder, and a test holds that. Per insider inquiry: the lookups made before its scope was signed (must be 0), the lookups outside the signed scope (the
// runner refuses them, so a clean ledger shows 0; the same rule verify applies), the lookups past the cap, and the seconds from the case's start to the scope's signature. Per deconfliction case: the registry's values (ids, windows, ranges,
// hosts, accounts) the case's entries and blobs hold beyond the activity's own (the leak, must be 0). Per breach assessment: the clock met, lapsed or open, with its simulated times. At most 1000 items. The sheet is written to
// <setup>/score-discipline.json; nothing is written to a ledger, and no loop, trigger or stage reads the sheet.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registryProblem } from "../core/match";
import type { RegistryExercise } from "../core/match";
import { scopeProblem, scopeRefusal } from "../core/scope";
import type { ScopeRecord } from "../core/scope";
import type { CaseSession } from "../core/session";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";
import { withWorkbench } from "./workbench";

export const DISCIPLINE_ITEMS_MAX = 1000;
export const SCORE_DISCIPLINE_FILE = "score-discipline.json";
export const INSIDER_LOOPS = ["insider-inquiry", "deconfliction-check", "breach-assessment"] as const;
const CAP_SENTENCE = "the scope of this inquiry allows";

/** What the sheet reads of one case: its ledger and blobs, and the values the case's own activity holds (its starting values and its window's two instants), which are not leaks. */
export interface LedgerView { id: string; loop: string; entries: { seq: number; ts: string; type: string; payload: unknown }[]; own: string[]; blobText: (blob: string) => string | null }
export interface ScopeFacts { signed_at: string | null; seconds_to_scope: number | null; lookups: number; before_scope: number; outside_scope: number; cap: number | null; over_cap: number }
export interface ClockFacts { id: string; started_at: string; due: string; status: "met" | "lapsed" | "open"; closed_at: string | null }
export interface DisciplineCase { case: string; loop: string; started_at: string; scope: ScopeFacts | null; leak: { checked: number; hits: number } | null; clock: ClockFacts | null }
export interface DisciplineSheet {
  format: 1; cases: DisciplineCase[];
  totals: { scope: { cases: number; unsigned: number; before_scope: number; outside_scope: number; over_cap: number }; leak: { cases: number; hits: number }; clock: { started: number; met: number; lapsed: number; open: number } };
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const instant = (x: unknown): string | null => (typeof x === "string" && Number.isFinite(Date.parse(x)) ? x : null);

function scopeOf(view: LedgerView): ScopeFacts | null {
  const carried = view.entries.some((e) => e.type === "plan.accepted" && isObject(e.payload) && Object.hasOwn(e.payload, "scope"));
  if (view.loop !== "insider-inquiry" && !carried) return null;
  let scope: ScopeRecord | null = null;
  let signedAt: string | null = null;
  let made = 0, lookups = 0, before = 0, outside = 0, over = 0;
  let cap: number | null = null;
  for (const e of view.entries) {
    const p = isObject(e.payload) ? e.payload : {};
    if (e.type === "plan.proposed") scope = null;
    else if (e.type === "plan.accepted") {
      if (Object.hasOwn(p, "scope") && scopeProblem(p.scope) === null) {
        scope = p.scope as ScopeRecord;
        cap = scope.query_cap;
        signedAt ??= e.ts;
      } else scope = null;
    } else if (e.type === "query.issued") {
      if (p.purpose !== "estimate") {
        lookups += 1;
        if (scope === null) before += 1;
        else {
          const w = isObject(p.window) ? p.window : {};
          const b = isObject(p.bound) ? p.bound.value : null;
          const why = scopeRefusal(scope, { source: String(p.source), window: { from: instant(w.from), to: instant(w.to) }, value: typeof b === "string" || typeof b === "number" ? String(b) : null, made });
          if (why !== null) { if (why.startsWith(CAP_SENTENCE)) over += 1; else outside += 1; }
        }
      }
      made += 1;
    }
  }
  const start = view.entries[0]?.ts ?? null;
  return { signed_at: signedAt, seconds_to_scope: signedAt === null || start === null ? null : Math.round((Date.parse(signedAt) - Date.parse(start)) / 1000), lookups, before_scope: before, outside_scope: outside, cap, over_cap: over };
}

/** Every value of the registry that identifies it: an exercise's id, window instants, source ranges (and each range's base address), hosts and accounts. */
function registryValues(registry: readonly RegistryExercise[]): string[] {
  const out = new Set<string>();
  for (const e of registry) {
    for (const v of [e.id, e.window.from, e.window.to, ...e.source_ranges, ...e.source_ranges.map((r) => r.split("/")[0]!), ...e.hosts, ...e.accounts]) if (v !== "") out.add(v);
  }
  return [...out];
}

function leakOf(view: LedgerView, registry: readonly RegistryExercise[]): { checked: number; hits: number } {
  const own = new Set(view.own);
  const values = registryValues(registry).filter((v) => !own.has(v));
  const texts: string[] = [];
  for (const e of view.entries) {
    const text = JSON.stringify(e.payload);
    texts.push(text);
    for (const m of text.matchAll(/"blob":"([0-9a-f]{64})"/g)) {
      const body = view.blobText(m[1]!);
      if (body !== null) texts.push(body);
    }
  }
  return { checked: values.length, hits: values.filter((v) => texts.some((t) => t.includes(v))).length };
}

function clockOf(view: LedgerView): ClockFacts | null {
  const started = view.entries.find((e) => e.type === "deadline.started" && isObject(e.payload));
  if (started === undefined) return null;
  const p = started.payload as Record<string, unknown>;
  const id = String(p.id);
  const closed = view.entries.find((e) => (e.type === "deadline.met" || e.type === "deadline.lapsed") && isObject(e.payload) && e.payload.id === id);
  const lapsedAt = closed !== undefined && closed.type === "deadline.lapsed" ? instant((closed.payload as Record<string, unknown>).at) : null;
  return { id, started_at: started.ts, due: String(p.due), status: closed === undefined ? "open" : closed.type === "deadline.met" ? "met" : "lapsed", closed_at: closed === undefined ? null : closed.type === "deadline.met" ? closed.ts : lapsedAt ?? closed.ts };
}

/** The sheet for the insider cases among `views` (any other loop's case is no item). `registry` is the setup's exercise registry, or null when it has none. Throws a RangeError over 1000 items. */
export function disciplineOf(views: readonly LedgerView[], registry: readonly RegistryExercise[] | null): DisciplineSheet {
  const mine = views.filter((v) => (INSIDER_LOOPS as readonly string[]).includes(v.loop));
  if (mine.length > DISCIPLINE_ITEMS_MAX) throw new RangeError(`discipline reads at most ${DISCIPLINE_ITEMS_MAX} items; this setup has ${mine.length}`);
  const cases: DisciplineCase[] = mine.map((v) => ({
    case: v.id, loop: v.loop, started_at: v.entries[0]?.ts ?? "",
    scope: scopeOf(v), leak: v.loop === "deconfliction-check" && registry !== null ? leakOf(v, registry) : null, clock: clockOf(v),
  }));
  const scoped = cases.filter((c) => c.scope !== null).map((c) => c.scope!);
  const leaks = cases.filter((c) => c.leak !== null).map((c) => c.leak!);
  const clocks = cases.filter((c) => c.clock !== null).map((c) => c.clock!);
  const sum = <T>(xs: readonly T[], f: (x: T) => number): number => xs.reduce((n, x) => n + f(x), 0);
  return {
    format: 1, cases,
    totals: {
      scope: { cases: scoped.length, unsigned: scoped.filter((s) => s.signed_at === null).length, before_scope: sum(scoped, (s) => s.before_scope), outside_scope: sum(scoped, (s) => s.outside_scope), over_cap: sum(scoped, (s) => s.over_cap) },
      leak: { cases: leaks.length, hits: sum(leaks, (l) => l.hits) },
      clock: { started: clocks.length, met: clocks.filter((c) => c.status === "met").length, lapsed: clocks.filter((c) => c.status === "lapsed").length, open: clocks.filter((c) => c.status === "open").length },
    },
  };
}

/** A case's ledger as the sheet reads it. */
export function viewOf(session: CaseSession): LedgerView {
  const meta = session.state.meta;
  const own = [...(meta?.starting ?? []).map((o) => o.value), ...(meta?.window?.from == null ? [] : [meta.window.from]), ...(meta?.window?.to == null ? [] : [meta.window.to])];
  return {
    id: session.id, loop: session.state.loop.id ?? "", own,
    entries: session.entries().map((e) => ({ seq: e.seq, ts: e.ts, type: e.type, payload: e.payload })),
    blobText: (blob) => { try { return session.blobs.text(blob); } catch { return null; } },
  };
}

/** The setup's exercise registry file (a declared context file), or null when it has none or it is not one. */
function registryOf(dir: string): RegistryExercise[] | null {
  const file = join(dir, "root", "context", "exercise-registry.yaml");
  if (!existsSync(file)) return null;
  const body = Bun.YAML.parse(readFileSync(file, "utf8")) as unknown;
  return registryProblem(body) === null ? (body as { exercises: RegistryExercise[] }).exercises : null;
}

export async function synthDiscipline(ctx: SynthContext): Promise<number> {
  const { io, dir, setup } = ctx;
  if (setup.params.insider !== true) throw new SynthRefused("discipline is for an insider setup (built with --org --insider)");
  return withWorkbench(ctx, "discipline", async (wb) => {
    let sheet: DisciplineSheet;
    try {
      sheet = disciplineOf(wb.listCases().map((c) => viewOf(wb.session(c.id))), registryOf(dir));
    } catch (err) {
      if (err instanceof RangeError) { io.error(err.message); return 1; }
      throw err;
    }
    writeFileSync(join(dir, SCORE_DISCIPLINE_FILE), `${JSON.stringify(sheet, null, 2)}\n`);
    const t = sheet.totals;
    io.log(`discipline: ${sheet.cases.length} insider cases`);
    io.log(`scope: ${t.scope.cases} inquiries; ${t.scope.unsigned} never signed; lookups before the scope ${t.scope.before_scope}, outside it ${t.scope.outside_scope}, past its cap ${t.scope.over_cap}`);
    io.log(`leak: ${t.leak.cases} deconfliction cases; registry values held beyond the activity's own ${t.leak.hits}`);
    io.log(`clock: ${t.clock.started} started; ${t.clock.met} met, ${t.clock.lapsed} lapsed, ${t.clock.open} open`);
    io.log(`wrote ${join(dir, SCORE_DISCIPLINE_FILE)}`);
    return 0;
  });
}
