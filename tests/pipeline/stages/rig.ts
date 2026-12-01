// A small source-health rig for the profile and compare stages (slice 16): a copy of the sample with two sql sources over a fixture SQLite
// file (proxy, costly and amber, with a 6-hour hole on its third day; wifi, free and green, complete), the observable type `source`, and an
// hourly profile pivot per source. The pinned pivot (v0.3.2) cannot mark a pivot `profile: true`, so the profile stage names its pivots, and it
// needs a pivot to yield a column of its target type, so each names its bucket column (no bucket label is a source id).
import { Database } from "bun:sqlite";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json } from "../../../src/core/canonical";
import type { CaseSession } from "../../../src/core/session";
import { Workbench } from "../../../src/core/workbench";
import type { ChildLink, ProbeMark } from "../../../src/core/workbench";
import type { Actor, Entry, TimeWindow } from "../../../src/core/types";
import type { FiredRegister } from "../../../src/core/trigger";
import { loadProfile } from "../../../src/agents/context";
import { Providers } from "../../../src/agents/providers";
import { ScriptedProvider } from "../../../src/agents/providers/scripted";
import { loadConfig } from "../../../src/modules/config";
import { ConnectorPool } from "../../../src/modules/connectors";
import { parseManifestFile } from "../../../src/modules/manifests";
import { Observables } from "../../../src/modules/observables";
import type { Registry } from "../../../src/modules/registry";
import { loadRegistry } from "../../../src/modules/registry-record";
import { Secrets } from "../../../src/modules/secrets";
import { cheapestSeeker } from "../../../src/modules/seeker";
import { Engine } from "../../../src/pipeline/engine";
import type { EngineDeps } from "../../../src/pipeline/engine";
import { stageFrom } from "../../../src/pipeline/manifests";
import type { Pipeline, StageManifest } from "../../../src/pipeline/manifests";
import { copySample } from "../../helpers/sample-root";

export const person: Actor = { kind: "human", id: "analyst" };
export const ENGINE: Actor = { kind: "system", id: "engine" };
export const WINDOW: TimeWindow = { from: "2026-11-17T00:00:00.000Z", to: "2026-11-20T00:00:00.000Z" };
/** The proxy's hole: six whole hours on the third day, past the first 50 hourly rows, so only the full result shows it. */
export const HOLE = { from: "2026-11-19T06:00:00.000Z", to: "2026-11-19T12:00:00.000Z" };
export const GAP = (entity: string) => ({ rule: "gap", pivot: `${entity}_profile_hourly`, entity, bucket: "hour", count: "row_count", bucket_ms: 3_600_000, min: 1 });

const source = (id: string, title: string, marking: string, cost: string) => `kind: source
id: ${id}
title: ${title}
connector: sql
location: ../data/health.sqlite
marking: "${marking}"
where: machine
${cost}limits: { max_rows: 500 }
quality: The ${id} log.
tables:
  - name: ${id}
    time_column: ts
    columns: [{ name: ts }, { name: who }]
`;
const pivot = (id: string, limit: number) => `  - id: ${id}_profile_hourly
    title: ${id} rows by hour
    from: source
    to: source
    source: ${id}
    needs_window: true
    yields: { hour: source }
    query: "select substr(ts, 1, 13) as hour, count(*) as row_count from ${id} where ts >= {window.from} and ts < {window.to} group by hour order by hour limit ${limit}"
`;

/** The root, once per file: the sample's manifests plus the two sources, their pivots (each ending `limit <limit>`, 500 by default), the type and the data. */
export function makeRoot(opts: { limit?: number } = {}): { dir: string; root: string; close(): void } {
  const limit = opts.limit ?? 500;
  const dir = mkdtempSync(join(tmpdir(), "profile-compare-"));
  const root = join(dir, "root");
  copySample(root);
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(join(root, "sources", "proxy.yaml"), source("proxy", "Web proxy", "TLP:AMBER", "cost: { weight: 5, unit: rows }\n"));
  writeFileSync(join(root, "sources", "wifi.yaml"), source("wifi", "Wireless", "TLP:GREEN", ""));
  writeFileSync(join(root, "profile-pivots.yaml"), `kind: pivots\npivots:\n${pivot("proxy", limit)}${pivot("wifi", limit)}`);
  appendFileSync(join(root, "types.yaml"), "  - { id: source, title: Source, pattern: '[a-z][a-z0-9_-]{1,40}' }\n");
  const db = new Database(join(root, "data", "health.sqlite"), { create: true });
  try {
    db.run("create table proxy (ts text, who text)");
    db.run("create table wifi (ts text, who text)");
    const p = db.prepare("insert into proxy values (?, ?)");
    const w = db.prepare("insert into wifi values (?, ?)");
    const h0 = Date.parse(HOLE.from), h1 = Date.parse(HOLE.to);
    db.transaction(() => {
      for (let t = Date.parse(WINDOW.from!); t < Date.parse(WINDOW.to!); t += 600_000) {
        const ts = new Date(t).toISOString();
        if (t < h0 || t >= h1) p.run(ts, "ws-1");
        w.run(ts, "ws-2");
      }
    })();
  } finally {
    db.close();
  }
  return { dir, root, close: () => rmSync(dir, { recursive: true, force: true }) };
}

const H64 = "0".repeat(64);
const body = (over: Record<string, Json>): StageManifest => {
  const made = stageFrom(over, H64, String(over.title), true);
  if (typeof made === "string") throw new Error(made);
  return made;
};

/** The three stages: Profile (the plan gate), the sample's Research, then Compare. */
export function healthPipeline(root: string, over: { profile?: Record<string, Json>; compare?: Record<string, Json> } = {}): Pipeline {
  const research = parseManifestFile(join(root, "stages", "research.yaml"), new Uint8Array(readFileSync(join(root, "stages", "research.yaml")))).body as Record<string, Json>;
  const stages = [
    body({ kind: "stage", id: "profile", title: "Profile", order: 1, runs: "script", role: "profile", gate: "plan", on_pass: "research", on_fail: null,
      profile: { sources: ["proxy", "wifi"], pivots: ["proxy_profile_hourly", "wifi_profile_hourly"] }, ...over.profile }),
    body({ ...research, order: 2, on_pass: "compare", on_fail: null }),
    body({ kind: "stage", id: "compare", title: "Compare", order: 3, runs: "script", role: "compare", on_pass: null, on_fail: null,
      compare: { rules: [GAP("proxy"), GAP("wifi")], declared: true }, ...over.compare }),
  ];
  return { id: "source-health", hash: H64, stages };
}

export interface Rig { wb: Workbench; s: CaseSession; engine: Engine; deps: EngineDeps; registry: Registry; close(): void }

/** A researcher's answer for each profiled sub-goal. */
const RESEARCH = ["g1", "g2", "g3"].map((g) => ({ actor: `researcher-${g}`, reply: { content: JSON.stringify({ outcome: "answered", found: [], note: `profiled ${g}` }) } }));

/**
 * A workbench in `dir` and a case over WINDOW, on the health pipeline. `notes` adds quality notes (with a kind) to a source as the registry
 * the stages read gives them. `probe`: the case is a probe child of an improve case not loaded here.
 */
export function rig(rootDir: string, over: { pipeline?: Pipeline; notes?: Record<string, Json[]>; probe?: boolean; fired?: FiredRegister } = {}): Rig {
  const dir = mkdtempSync(join(tmpdir(), "profile-compare-wb-"));
  const base = loadRegistry([{ path: rootDir, trusted: true, credentials: [] }]);
  if (base.problems.length > 0) throw new Error(base.problems.map((p) => p.error).join("; "));
  const notes = over.notes ?? {};
  // the registry the stages read: the same, with the declared notes a pinned pivot of v0.4.0 would give (kind, amount, unit)
  const registry = new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "source") {
        return (id: string) => {
          const s = target.source(id);
          return s === null || !Object.hasOwn(notes, id) ? s : { ...s, quality_notes: [...s.quality_notes, ...(notes[id] as never[])] };
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as Registry;
  const observables = new Observables(base.types());
  const pool = new ConnectorPool({ secrets: new Secrets({}, null), observables });
  const scripted = new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns: RESEARCH }] });
  const config = { ...loadConfig({ env: {}, home: dir, repoRoot: dir }), research: { parallel: 1 } };
  const deps: EngineDeps = {
    config, registry, runner: { registry: base, pool, observables }, seeker: cheapestSeeker(base), providers: new Providers([scripted]),
    pipeline: over.pipeline ?? healthPipeline(rootDir), profile: loadProfile(base, "investigation"),
  };
  const wb = Workbench.open(join(dir, "wb"), { onError: () => {} });
  const input = { title: "health", asked: "Are the sources complete?", why: "w", starting: [], window: WINDOW, objective: null, marking: "TLP:AMBER" as const };
  let s: CaseSession;
  if (over.probe === true) {
    const link: ChildLink = { parent: "CASE-99", run: "run-1", stage: "probe", attempt: 1, loop: "source-health", input_hash: H64, depth: 1, floor: "TLP:AMBER" };
    const probe: ProbeMark = { improve: "CASE-99", origin: "CASE-98", probe: "base/t1", candidate: "base", task: "t1", plan_gate: "accept", max_lookups: 20, max_tokens: 1_000_000 };
    s = wb.createCase(input, ENGINE, { loop: "source-health", link, probe });
  } else if (over.fired !== undefined) {
    // a case a register event fired (slice 21): its first commit holds trigger.fired with the register, as the engine writes it
    const reg = over.fired;
    const occurrence = `${reg.register}/${reg.key}/${reg.n}/${reg.reason}`;
    s = wb.createCase(input, ENGINE, {
      loop: "source-health",
      trigger: {
        ...(reg.claimed_by === undefined ? {} : { requested_by: reg.claimed_by }), floor: "TLP:AMBER", baseline_text: null,
        build: (_baseline, at) => ({ id: `source-health/fires/${occurrence}`, loop: "source-health", trigger: "fires", kind: "event", occurrence, at, mode: "wall", oncalendar: null, previous: null, baseline: null, coalesced: 0, register: reg }),
      },
    });
  } else {
    s = wb.createCase(input, person);
  }
  const engine = new Engine(s, deps);
  return {
    wb, s, engine, deps, registry,
    close(): void {
      try { wb.close(); } finally { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); }
    },
  };
}

export const ofType = <T extends Entry["type"]>(s: CaseSession, t: T): Extract<Entry, { type: T }>[] =>
  s.entries().filter((e): e is Extract<Entry, { type: T }> => e.type === t);
