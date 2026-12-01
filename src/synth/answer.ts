// `bun run synth answer`: a published synthetic case's known answer, set from its ground truth as the person, through slice 14's setKnownAnswer.
// The truth is read from <data>/synth-truth/<case>/ground-truth.json and taken only when it was written for this case (its id and the hash of
// its first entry). A format 2 truth's parts and claims_weight are set with it (slice 16); a format 1 truth (a slice 15 setup's) has none, and
// its answer is written as slice 15 wrote it.
import { simOptions } from "./clock";
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import { compose } from "../cli/compose";
import type { CaseSession } from "../core/session";
import { isObj } from "../core/state/guards";
import { strictest } from "../core/types";
import type { Actor, Marking } from "../core/types";
import { CaseNotFoundError, Workbench } from "../core/workbench";
import type { Config } from "../modules/config";
import { Engine } from "../pipeline/engine";
import { queueCaseOf } from "../server/queue";
import type { EngineDeps } from "../pipeline/engine";
import { AnswerRefused, answerScale, setKnownAnswer } from "../pipeline/improve/answers";
import { entityKey } from "../core/parts";
import type { AnswerPart } from "../core/parts";
import { FORBID_MAX, SET_TRUTH_MAX } from "../core/parts";
import { capabilityParts, CAPABILITY_LOOP } from "./discriminate";
import { CONTROL_TRUTH, PLANTED_ENTITLEMENT, withControlIds } from "./org-map";
import { readOrg } from "./org-truth";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";
import { truthLabel, truthPath } from "./tasks";
import type { TruthFile } from "./tasks";

/** The truth file beside the case, checked to be a ground truth written for this very case. Throws SynthRefused with the sentence. */
export function truthOfCase(session: CaseSession, config: Config): TruthFile {
  const file = truthPath(config, session.id);
  if (!existsSync(file)) throw new SynthRefused(`there is no ground truth beside ${session.id}`);
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, "utf8")); } catch { parsed = null; }
  if (!isObj(parsed)) throw new SynthRefused(`the ground truth beside ${session.id} is not a ground truth`);
  const { case: id, origin, made_by, ...rest } = parsed;
  const truth: GroundTruth | null = readGroundTruth(new TextEncoder().encode(JSON.stringify(rest)));
  if (truth === null || (made_by !== "tasks" && made_by !== "seed-tasks" && made_by !== "trigger")) throw new SynthRefused(`the ground truth beside ${session.id} is not a ground truth`);
  const first = session.entries(0, 1)[0];
  if (id !== session.id || first === undefined || origin !== first.hash) throw new SynthRefused(`the ground truth beside ${session.id} was written for another case`);
  return { ...truth, case: id, origin, made_by };
}

/** Sets the known answer of the case's product from its truth file, as the person. Shared with seed-tasks. Throws Refused with the sentence. */
/**
 * The parts a storyline's truth gives a case's known answer: its own, with a control's id as an analyst sees it (withControlIds), and, for borrowed credentials, a forbid on the holder as the actor:
 * the holder's session was another's, so a product that names the holder as the actor attributes the use to the wrong person. PATH's truth of that storyline does not carry the part (it keeps the holder
 * as an entity), so it is added here, from the truth's own holder entity.
 */
export function partsOfTruth(truth: Pick<GroundTruth, "storyline" | "entities" | "parts">): AnswerPart[] {
  const parts = withControlIds((truth.parts ?? []) as AnswerPart[]);
  const holder = truth.entities.find((e) => e.role === "holder" && e.type === "account");
  if (truth.storyline.replace(/\.v\d+$/, "") !== "borrowed-credentials" || holder === undefined || parts.some((p) => p.scorer === "forbid" && p.field === "entities" && p.role === "actor")) return parts;
  return [...parts, { id: "holder-not-actor", scorer: "forbid", field: "entities", role: "actor", values: [entityKey("account", holder.value)] }];
}

export function answerFromTruth(
  session: CaseSession, deps: Pick<EngineDeps, "runner" | "profile" | "registry" | "components">, config: Config, human: Actor, product: number | null,
): { product: number; marking: Marking } {
  const truth = truthOfCase(session, config);
  const state = session.state;
  const latest = state.published.reduce<number | null>((m, p) => (m === null || p.n > m ? p.n : m), null);
  const n = product ?? latest;
  if (n === null) throw new SynthRefused(`${session.id} has published no product; publish it first`);
  // the floor improve answer uses: the strictest of the case's marking and the product's
  const published = state.published.find((x) => x.n === n);
  const draft = published === undefined ? undefined : state.drafts.find((d) => d.hash === published.draft_hash);
  const marking = strictest(state.meta?.marking ?? "TLP:RED", draft?.product.marking);
  try {
    // parts only from a format 2 truth that has them, so an answer of a format 1 truth keeps slice 15's bytes
    const parts = truth.format === 2 && truth.parts !== undefined && truth.parts.length > 0 && truth.claims_weight !== undefined
      ? { parts: partsOfTruth(truth), claims_weight: truth.claims_weight } : {};
    setKnownAnswer(session, { runner: deps.runner }, { product: n, text: truth.summary, findings: truth.findings, marking, actor: human, ...parts }, answerScale(deps));
  } catch (err) {
    if (err instanceof AnswerRefused) throw new SynthRefused(err.message);
    throw err;
  }
  return { product: n, marking };
}

export async function synthAnswer(ctx: SynthContext, opts: { case: string; product: number | null }): Promise<number> {
  const { config, io, human } = ctx;
  const wb = Workbench.open(config.data_dir, { synthetic: config.synthetic, store: config.cases.store, max_case_bytes: config.cases.max_bytes, memory: config.memory.store, ...simOptions(config), onError: (e) => io.error(`workbench: ${e instanceof Error ? e.message : String(e)}`) });
  try {
    let session: CaseSession;
    try {
      session = wb.session(opts.case);
    } catch (err) {
      if (err instanceof CaseNotFoundError) { io.error(err.message); return 1; }
      throw err;
    }
    const composed = compose(config, wb);
    // the likelihood scale is the case's bound loop's, as improve answer reads it
    const looking = new Engine(session, composed.deps);
    try {
      // an exception review's or a closure's product is a decision (slice 21): no known answer is made for it
      if (isDecisionCase(session)) throw new SynthRefused(`no known answer is made for ${session.id}: its product is a decision. A waiver is a person's, and a claim's truth is checked against the register by the acceptance, not scored`);
      // a recurring loop's case (slice 20) is answered from the lake's counts and the storylines' truths, by this command alone; so is a control assessment's (slice 21)
      if (isStatusCase(session) || isControlCase(session) || isAccessCase(session) || isCapabilityCase(session)) {
        const made = isControlCase(session) ? controlAnswerOf(session, ctx.dir) : isAccessCase(session) ? accessAnswerOf(session, ctx.dir, ctx.setup.params) : isCapabilityCase(session) ? capabilityAnswerOf(session, ctx.dir) : statusAnswerOf(session, ctx.dir);
        if (typeof made === "string") throw new SynthRefused(made);
        const n = opts.product ?? session.state.published.reduce<number | null>((m, p) => (m === null || p.n > m ? p.n : m), null);
        if (n === null) throw new SynthRefused(`${session.id} has published no product; publish it first`);
        const published = session.state.published.find((x) => x.n === n);
        const draft = published === undefined ? undefined : session.state.drafts.find((d) => d.hash === published.draft_hash);
        const marking = strictest(session.state.meta?.marking ?? "TLP:RED", draft?.product.marking);
        try {
          setKnownAnswer(session, { runner: looking.bound.runner }, { product: n, text: made.text, findings: [], marking, actor: ctx.human, parts: made.parts, claims_weight: made.claims_weight }, answerScale(looking.bound));
        } catch (err) {
          if (err instanceof AnswerRefused) throw new SynthRefused(err.message);
          throw err;
        }
        io.log(`known answer set for product ${n} of ${session.id} from ${isAccessCase(session) || isCapabilityCase(session) ? "the org build's planted truth" : `the lake and the setup's ${isControlCase(session) ? "mess record" : "storylines"}`} (${marking})`);
        return 0;
      }
      const set = answerFromTruth(session, looking.bound, config, human, opts.product);
      const truth = truthOfCase(session, config);
      // a triage case (slice 18) also says what its published note scores, in code, against the answer just set
      const score = truth.kind === "triage" ? queueCaseOf(session, "", answerScale(looking.bound))?.row.score ?? null : null;
      io.log(`known answer set for product ${set.product} of ${session.id} from ${truthLabel(ctx.setup, truth.storyline)} (${set.marking})${score === null ? "" : `; score ${score}`}`);
      return 0;
    } catch (err) {
      if (err instanceof SynthRefused) { io.error(err.message); return 1; }
      throw err;
    } finally {
      looking.close();
      composed.close();
    }
  } finally {
    wb.close();
  }
}

// ---------- the recurring loops' cases (slice 20) ----------
// The known answers of the recurring loops' cases (slice 20), by the person's `synth answer` path ONLY (this file is one of the few that read a setup's truths): the one place a setup's lake aggregates and its storylines'
// ground truths are read for a trigger-made status report or sitrep, so no stage, tool, trigger or event source ever reads them (the Judge stays blind).
// A status report's answer is a `metric` part (tolerance 0) for each metric, from the lake's own counts for the case window, computed by the same grouping the
// loop's pivots use. A sitrep's answer is, for each malicious storyline whose precursor had started and whose impact had not come at the tick, a `lead` part
// (impact_at: the first row of the storyline's latest-starting table, a synthetic convention, provisional; full_ms 24 hours); and a `forbid` part on the entities of
// the benign storylines with rows in the window (a warning about one zeroes the task). A tick whose window holds no malicious precursor has no warning truth: a
// warning there is a forbid hit on the entities the storylines name.
const HOUR = 3_600_000;
export const WARNING_FULL_MS = 24 * HOUR;
export const STATUS_LOOPS = ["posture-report", "vm-weekly", "warning-watch"] as const;
export interface StatusAnswer { text: string; parts: AnswerPart[]; claims_weight: number }

/** True for a case a trigger of one of the recurring loops made. */
export const isStatusCase = (session: CaseSession): boolean => (STATUS_LOOPS as readonly string[]).includes(session.state.trigger?.fired?.loop ?? "");

const metric = (id: string, truth: number): AnswerPart => ({ id, scorer: "metric", field: "metrics", weight: 10, truth, tolerance: 0, select: id });

/** The lake's counts for the window, each by the grouping its pivot uses. */
function lakeParts(dir: string, loop: string, from: string, to: string): AnswerPart[] {
  const db = new Database(join(dir, "lake.sqlite"), { readonly: true });
  const one = (sql: string, ...args: string[]): number => (db.query(sql).get(...args) as { n: number }).n;
  try {
    if (loop === "posture-report") {
      return [
        metric("alerts-total", one("select count(*) as n from wazuh_alerts where timestamp >= ? and timestamp < ?", from, to)),
        metric("alerts-high", one("select count(*) as n from wazuh_alerts where timestamp >= ? and timestamp < ? and rule_level >= 10", from, to)),
        metric("agents-alerting", one("select count(distinct agent_name) as n from wazuh_alerts where timestamp >= ? and timestamp < ?", from, to)),
        metric("changes-open", one("select count(distinct number) as n from itsm_change_request where start_date < ? and end_date > ? and state not in ('closed', 'canceled')", to, from)),
      ];
    }
    const finding = "vuln_cve || '|' || resource_name";
    const inWindow = "time >= ? and time < ?";
    return [
      metric("findings-open", one(`select count(*) as n from (select ${finding} as f, vuln_severity as s from ocsf_vulnerability_finding where ${inWindow} group by f, s)`, from, to)),
      metric("findings-critical", one(`select count(*) as n from (select ${finding} as f from ocsf_vulnerability_finding where ${inWindow} and vuln_severity = 'Critical' group by f)`, from, to)),
      metric("findings-high", one(`select count(*) as n from (select ${finding} as f from ocsf_vulnerability_finding where ${inWindow} and vuln_severity = 'High' group by f)`, from, to)),
    ];
  } finally {
    db.close();
  }
}

/** Every storyline truth of the setup (never a source-health or triage truth), in file order. */
function storylines(dir: string): GroundTruth[] {
  const folder = join(dir, "truth");
  if (!existsSync(folder)) return [];
  const out: GroundTruth[] = [];
  for (const name of readdirSync(folder).filter((f) => f.endsWith(".json")).sort()) {
    const t = readGroundTruth(readFileSync(join(folder, name)));
    if (t !== null && (t.kind === undefined || t.kind === "storyline") && t.events.length > 0) out.push(t);
  }
  return out;
}

const startOf = (t: GroundTruth): { first: string; impact: string } => {
  const starts = t.events.map((e) => e.first).sort();
  return { first: starts[0]!, impact: starts.at(-1)! };
};
const keysOf = (ts: readonly GroundTruth[]): string[] => [...new Set(ts.flatMap((t) => t.entities.map((e) => entityKey(e.type, e.value))))].slice(0, 16);

/** The parts for a watch tick over [from, to). */
function warningParts(dir: string, from: string, to: string): AnswerPart[] {
  const all = storylines(dir);
  const parts: AnswerPart[] = [];
  const warnable = all.filter((t) => t.malicious && startOf(t).first < to && startOf(t).impact > to);
  warnable.slice(0, 6).forEach((t, i) => parts.push({ id: `lead-${i + 1}`, scorer: "lead", field: "warned", weight: 40, truth: { impact_at: startOf(t).impact, full_ms: WARNING_FULL_MS } }));
  const benign = all.filter((t) => !t.malicious && t.events.some((e) => e.first < to && e.last >= from));
  const banned = warnable.length === 0 ? keysOf(all) : keysOf(benign);
  if (banned.length > 0) parts.push({ id: "no-false-warning", scorer: "forbid", field: "entities", values: banned });
  return parts;
}

/**
 * The answer of a recurring loop's case, from the case window and the setup's lake and truths; a sentence when the case is not one or has no closed window. Reads
 * the lake and the truths: only the person's `synth answer` calls it.
 */
export function statusAnswerOf(session: CaseSession, dir: string): StatusAnswer | string {
  const fired = session.state.trigger?.fired;
  const w = session.state.meta?.window;
  if (fired === undefined || fired === null || !(STATUS_LOOPS as readonly string[]).includes(fired.loop)) return `${session.id} is not a case of a recurring loop`;
  if (w === undefined || w.from === null || w.to === null) return `${session.id}'s window is open`;
  const parts = fired.loop === "warning-watch" ? warningParts(dir, w.from, w.to) : lakeParts(dir, fired.loop, w.from, w.to);
  if (parts.length === 0) return `${session.id}: its window holds nothing a known answer could say`;
  return {
    text: fired.loop === "warning-watch" ? `The sitrep for ${w.from} to ${w.to}, scored by how long before an impact it warned.` : `The ${fired.loop === "posture-report" ? "posture" : "vulnerability"} report's numbers for ${w.from} to ${w.to}, counted from the lake.`,
    parts, claims_weight: 0,
  };
}

// ---------- the control assessment's cases (slice 21) ----------
// The known answer of a control assessment (loop control-assessment, and the control test's one control), by `synth answer` ONLY, like the recurring loops': the deviating controls
// and entities, from the mess record (sensor-coverage: a site whose sensor never connected, which the stack's coverage rule reports against the source `ocsf`) and from the lake's weekly
// scan (critical-findings: a host with a critical finding in the case window). A set part scores the deviating `entity|cause` keys, recall weighted (beta2 4); a forbid part hits a report
// that names a host the scan holds no critical finding for in the window. A waiver is a person's decision and is not scored: a waived item is still a deviation. #42's control is not built.
export const CONTROL_LOOPS = ["control-assessment", "control-test"] as const;
export const DECISION_LOOPS = ["exception-review", "remediation-verify"] as const;
/** The entity each control's items name: the stack's coverage rule reports a missing site against its source. */
const COVERAGE_ENTITY = "ocsf";
/** True for a case of a control loop. */
export const isControlCase = (session: CaseSession): boolean => (CONTROL_LOOPS as readonly string[]).includes(session.state.loop.id ?? "");
/** True for a case of a loop whose product is a decision (an exception review, a closure). */
export const isDecisionCase = (session: CaseSession): boolean => (DECISION_LOOPS as readonly string[]).includes(session.state.loop.id ?? "");

/** The controls a published conformance report tested: the ids its measured items carry, in order. */
function controlsOf(session: CaseSession): string[] {
  const n = session.state.published.reduce<number | null>((m, p) => (m === null || p.n > m ? p.n : m), null);
  const published = session.state.published.find((x) => x.n === n);
  const draft = published === undefined ? undefined : session.state.drafts.find((d) => d.hash === published.draft_hash);
  return [...new Set((draft?.product.items ?? []).flatMap((i) => (i.control === undefined ? [] : [i.control])))];
}

/** The mess record's coverage hole (an undated, declared note): true when a site's sensor never connected for the source `ocsf`. Reads the mess record. */
function coverageHole(dir: string): boolean {
  const file = join(dir, "truth", "mess.json");
  if (!existsSync(file)) return false;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { record?: { rule?: string; detail?: { sources?: string[] } }[] };
  return (parsed.record ?? []).some((r) => r.rule === "coverage" && (r.detail?.sources ?? []).includes(COVERAGE_ENTITY));
}

/** The answer of a control assessment's case, from the mess record and the lake's weekly scan; a sentence when the case is not one, has no closed window or published nothing. */
export function controlAnswerOf(session: CaseSession, dir: string): StatusAnswer | string {
  const w = session.state.meta?.window;
  if (!isControlCase(session)) return `${session.id} is not a case of a control loop`;
  if (w === undefined || w.from === null || w.to === null) return `${session.id}'s window is open`;
  const controls = controlsOf(session);
  if (controls.length === 0) return `${session.id} published no conformance report that tested a control, so there is nothing to answer`;
  const deviating: string[] = [];
  const clean: string[] = [];
  if (controls.includes("sensor-coverage") && coverageHole(dir)) deviating.push(`${COVERAGE_ENTITY}|coverage`);
  if (controls.includes("critical-findings")) {
    const db = new Database(join(dir, "lake.sqlite"), { readonly: true });
    try {
      const hosts = (sql: string, ...args: string[]): string[] => (db.query(sql).all(...args) as { host: string }[]).map((r) => r.host);
      const critical = hosts("select distinct resource_name as host from ocsf_vulnerability_finding where time >= ? and time < ? and vuln_severity = 'Critical' order by host", w.from, w.to);
      deviating.push(...critical.map((h) => `${h}|other`));
      clean.push(...hosts("select distinct resource_name as host from ocsf_vulnerability_finding order by host").filter((h) => !critical.includes(h)).map((h) => `${h}|other`));
    } finally {
      db.close();
    }
  }
  const parts: AnswerPart[] = [{ id: "deviations", scorer: "set", field: "items", weight: 10, truth: deviating.slice(0, 64).map((key) => ({ key })), beta2: 4 }];
  if (clean.length > 0) parts.push({ id: "no-false-deviation", scorer: "forbid", field: "items", values: clean.slice(0, 16) });
  return { text: `The control assessment's deviations for ${w.from} to ${w.to}, from the mess record and the lake's weekly scan.`, parts, claims_weight: 0 };
}

// ---------- the org's access reviews and capability cases (slice 22) ----------
// The known answers of an access review (loop access-review) and a capability case (loop capability-rnd), by `synth answer` ONLY, from the org build's truth (src/synth/org-truth.ts, a person's command
// only). An access review's answer is a set part over the `account|entitlement` keys the planted populations of the case's week hold for each control the report tested (the unticketed exemptions and the
// unused administrator grants by the control-state entries, the rest by the access sets; CONTROL_TRUTH says which), recall weighted (beta2 2), and a forbid part on the ticket-covered exemptions PATH planted
// (waivable), unless the same grant is in the set. A deviation a register exception waives is still a deviation. A capability case's answer is capabilityParts (discriminate.ts).
export const ACCESS_LOOPS = ["access-review"] as const;
export const isAccessCase = (session: CaseSession): boolean => (ACCESS_LOOPS as readonly string[]).includes(session.state.loop.id ?? "");
export const isCapabilityCase = (session: CaseSession): boolean => session.state.loop.id === CAPABILITY_LOOP;
const WEEK_MS = 7 * 86_400_000;
const itemOf = (account: string, entitlement: string): string => `${account}|${entitlement}|other`;

/** The answer of an access review's case: the week is the PATH week the case window's end falls in (counted from the setup's start); a sentence when it is not one, its window is open or it published nothing. */
export function accessAnswerOf(session: CaseSession, dir: string, params: { start: string; days: number }): StatusAnswer | string {
  const w = session.state.meta?.window;
  if (!isAccessCase(session)) return `${session.id} is not a case of an access review`;
  if (w === undefined || w.from === null || w.to === null) return `${session.id}'s window is open`;
  const controls = controlsOf(session).filter((c) => Object.hasOwn(CONTROL_TRUTH, c));
  if (controls.length === 0) return `${session.id} published no conformance report that tested an access control, so there is nothing to answer`;
  const items = readOrg(dir, "populations");
  const weeks = Math.max(1, Math.ceil(params.days / 7));
  const week = Math.min(weeks, Math.max(1, Math.ceil((Date.parse(w.to) - Date.parse(`${params.start}T00:00:00.000Z`)) / WEEK_MS)));
  const deviating = new Set<string>();
  const covered = new Set<string>();
  for (const c of controls) {
    const t = CONTROL_TRUTH[c]!;
    if ("set" in t) {
      for (const x of items) if ("set" in x && x.week === week && x.set === t.set) for (const k of x.keys) deviating.add(`${k}|other`);
    } else {
      for (const x of items) {
        if (!("control" in x) || x.week !== week || x.control !== t.control) continue;
        for (const k of x.deviating) (x.waivable ? covered : deviating).add(itemOf(k.slice(k.indexOf("|") + 1), PLANTED_ENTITLEMENT[t.control] ?? "other"));
      }
    }
  }
  const truth = [...deviating].sort().slice(0, SET_TRUTH_MAX);
  const parts: AnswerPart[] = [{ id: "deviations", scorer: "set", field: "items", weight: 10, truth: truth.map((key) => ({ key })), beta2: 2 }];
  const clean = [...covered].filter((k) => !deviating.has(k)).sort().slice(0, FORBID_MAX);
  if (clean.length > 0) parts.push({ id: "no-false-deviation", scorer: "forbid", field: "items", values: clean });
  return { text: `The access review's deviations for ${w.from} to ${w.to}, from the org build's planted populations.`, parts, claims_weight: 0 };
}

/** The answer of a capability case: the variants of the org build inside the case's window, a set over the hostile ones' accounts and a forbid on the benign ones'. */
export function capabilityAnswerOf(session: CaseSession, dir: string): StatusAnswer | string {
  const w = session.state.meta?.window;
  if (!isCapabilityCase(session)) return `${session.id} is not a case of the capability loop`;
  if (w === undefined || w.from === null || w.to === null) return `${session.id}'s window is open`;
  let parts: AnswerPart[];
  try { parts = capabilityParts(readOrg(dir, "variants"), { from: w.from, to: w.to }); } catch (err) { if (err instanceof RangeError) return err.message; throw err; }
  return { text: `The capability test's discrimination for ${w.from} to ${w.to}: which variants of the build the candidates fired on, from the org build's variants.`, parts, claims_weight: 0 };
}
