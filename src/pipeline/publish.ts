import { Refused } from "../core/refused";
import { evidenceProblem } from "./evidence";
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { Json } from "../core/canonical";
import { canonical, isPlainObject, parseJson } from "../core/canonical";
import { sha256Hex } from "../core/hash";
import type { CaseSession } from "../core/session";
import { activeOverrules, BASIS_TEXT, blockers, holdsOverrule, latestDraft, overruleSays, overruleText } from "../core/state";
import type { CaseState, Overrule, OverruleState } from "../core/state";
import type { Actor, Draft, Entry, EntryInput, Marking, Observable, Payloads, PersonBasis } from "../core/types";
import { strictest } from "../core/types";
import { logToStderr } from "../core/deliver";
import { citedOf } from "../agents/draft";
import { omittedLine, sectionTitle, SOURCES_SECTION } from "../core/sections";
import type { EngineDeps } from "./engine";
import type { Pipeline } from "./manifests";
import type { Decision, EffectiveRule } from "../core/org";
import type { SignOffState } from "../core/state";
import { ClockBehindError } from "../core/ledger";
import { registerRequests, RegisterRefusal } from "./registers";
import { checkSignoff, gateRule, NO_SEATS, orgAt, quorumAfter, signedCommit, signedPayload, signOffOf, signsAnything } from "./signoff";
import type { SignInput } from "./signoff";

export class PublishRefused extends Refused {
  constructor(reasons: string[]) {
    super(reasons.join(". "), reasons);
    this.name = "PublishRefused";
  }
}

export interface BundleManifest {
  case: string; n: number; draft: number; draft_hash: string; head: { seq: number; hash: string }; marking: Marking; title: string; note: string;
  files: { name: string; sha256: string; bytes: number }[];
  /** A persona's sign-off counted toward the gate; written only then. */
  simulated?: true;
}
/**
 * What a gate with a rule adds to its bundle: every sign-off that counted toward it, and at a decision gate the decision code
 * computed from them. Absent for a gate with no rule, so its bundle is as before.
 */
export interface Seal { rule: EffectiveRule; signoffs: SignOffState[]; decision: Decision | null }
export interface Bundle { manifest: BundleManifest; files: Record<string, string> }

const HUMAN_ONLY = "only a person may publish or send back a product";
const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const who = (a: Actor): string => `${a.kind}:${a.id}`;
/** Text shown as plain text in Markdown: nothing in it can start a heading, a list, a link or emphasis. */
const plain = (text: string): string => text.replace(/\s+/g, " ").trim().replace(/([\\`*_{}[\]()#+\-.!|>~<&])/g, "\\$1");
/**
 * Model-written text for product.md and provenance.md with its ordinary Markdown kept (emphasis, lists, headings, code, links a reader must click)
 * and what acts without a click made inert: raw HTML and `<autolinks>` (a `<` that can open a tag or an autolink is written as an entity; `a < b` stays), images (`![` is written `!\[`, so none is
 * fetched) and a bare address's `//` (written `\/\/`, so no viewer links it itself). New renders only: the bytes of a bundle already published
 * are never rewritten.
 */
export const safe = (text: string): string =>
  text.replace(/<(?=[A-Za-z\/!?])/g, "&lt;").replace(/!\[/g, "!\\[").replace(/:\/\//g, ":\\/\\/").replace(/\]\(\s*(javascript|data|vbscript):/gi, "](blocked-$1:");
const byId = (a: string, b: string): number => a.localeCompare(b, "en", { numeric: true });

/** Why a draft's hash is not the hash of its product; null when it is. */
export function draftProblem(draft: Draft): string | null {
  try {
    return sha256Hex(canonical(draft.product as unknown as Json)) === draft.hash ? null : "the draft's hash does not match its product";
  } catch (err) {
    return `the draft's product cannot be hashed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

interface Provenance {
  card: string; title: string | null; source: string | null; source_hash: string | null; query: string | null; text: string | null; bound: Json; window: Json;
  why: string | null; by: string | null; issued: string | null; marking: Marking | null; coverage: Json; empty: string | null; rows: number | null;
  rows_hash: string | null; result_sha256: string | null;
  /** Only on a statement by the person: how they know it, what it is about, and the question it answers with that question's text. */
  person?: { basis: PersonBasis; detail: string; about: Observable[]; answers: string | null; question: string | null };
}

function provenanceOf(session: CaseSession, draft: Draft): Provenance[] {
  const ids = citedOf(draft);
  const issued = new Map<string, Extract<Entry, { type: "query.issued" }>>();
  const result = new Map<string, Extract<Entry, { type: "query.result" }>>();
  /** Who wrote each card: the actor of its card.created entry. */
  const made = new Map<string, Actor>();
  for (const e of session.entries()) {
    if (e.type === "query.issued") issued.set(e.payload.query, e);
    else if (e.type === "query.result") result.set(e.payload.query, e);
    else if (e.type === "card.created" && isPlainObject(e.payload.card) && typeof e.payload.card.id === "string" && !made.has(e.payload.card.id)) made.set(e.payload.card.id, e.actor);
  }
  return ids.map((id): Provenance => {
    const c = Object.hasOwn(session.state.cards, id) ? session.state.cards[id]! : null;
    if (c === null) {
      return { card: id, title: null, source: null, source_hash: null, query: null, text: null, bound: null, window: null, why: null, by: null, issued: null, marking: null, coverage: null, empty: null, rows: null, rows_hash: null, result_sha256: null };
    }
    if (c.person !== undefined) {
      const p = c.person;
      const question = p.answers !== null && Object.hasOwn(session.state.questions, p.answers) ? session.state.questions[p.answers]!.text : null;
      return {
        card: id, title: c.title, source: null, source_hash: null, query: null, text: null, bound: null, window: null, why: c.why, by: made.has(id) ? who(made.get(id)!) : c.made_by,
        issued: null, marking: c.marking, coverage: null, empty: null, rows: c.row_count, rows_hash: null, result_sha256: null,
        person: { basis: p.basis, detail: p.detail, about: p.about.map((o) => ({ type: o.type, value: o.value })), answers: p.answers, question },
      };
    }
    const q = c.query === null ? undefined : issued.get(c.query);
    const r = c.query === null ? undefined : result.get(c.query);
    return {
      card: id, title: c.title, source: c.source, source_hash: q?.payload.source_hash ?? null, query: c.query, text: q?.payload.text ?? null,
      bound: (q?.payload.bound ?? null) as Json, window: (q?.payload.window ?? null) as unknown as Json, why: q?.payload.why ?? c.why, by: q === undefined ? c.made_by : who(q.actor),
      issued: q?.ts ?? null, marking: c.marking, coverage: (r?.payload.coverage ?? c.coverage ?? null) as unknown as Json, empty: c.empty,
      rows: r?.payload.rows ?? c.row_count, rows_hash: r?.payload.rows_hash ?? null, result_sha256: r?.payload.result.blob ?? null,
    };
  });
}

/** The line under a finding that cites the person's statements: "Rests on the person's statement: [c5] (did it myself). A statement, not data from a source." */
function restsOn(cites: readonly string[], statements: ReadonlyMap<string, PersonBasis>): string[] {
  const said = cites.filter((id) => statements.has(id));
  if (said.length === 0) return [];
  const list = said.map((id) => `[${id}] (${BASIS_TEXT[statements.get(id)!]})`).join(", ");
  return [said.length === 1
    ? `Rests on the person's statement: ${list}. A statement, not data from a source.`
    : `Rests on the person's statements: ${list}. Statements, not data from a source.`];
}

/** The person's overrules a draft holds and is to say so for: each active one whose finding is in the draft, or that dropped one. */
function heldOverrules(state: Readonly<CaseState>, draft: Draft): OverruleState[] {
  return activeOverrules(state).filter((o) => holdsOverrule(draft.product, o) === true);
}

/** The line under a finding whose value the person set: "Set by the person (likelihood almost certain): <note>". */
const setBy = (o: Overrule | undefined): string[] => (o === undefined || o.stays === false ? [] : [`Set by the person (${overruleSays(o)}): ${o.note.trim()}`]);

/** A loop's named sections in the declared order, and what the draft left out (src/core/sections.ts). */
function namedSectionsMarkdown(p: Draft["product"]): string[] {
  if (p.sections === undefined) return [];
  return [
    ...p.sections.flatMap((s) => [`## ${sectionTitle(s.id)}`, "", safe(s.text), "", ...(s.id === SOURCES_SECTION || s.cites.length === 0 ? [] : [`Citations: ${s.cites.map((c) => `[${c}]`).join(" ")}.`, ""])]),
    ...(p.sections_omitted === undefined ? [] : [omittedLine(p.sections_omitted), ""]),
  ];
}

/** An assessment's claims audit and judgments (CTI flow, task 6b); every value is a closed term or an id the envelope holds to its spelling. */
function auditMarkdown(p: Draft["product"]): string[] {
  return [
    ...(p.claims === undefined ? [] : ["## Claims audited", "", ...p.claims.map((c) => `- ${plain(c.claim_id)}: ${c.verdict}`), ""]),
    ...(p.judgments === undefined ? [] : ["## Judgments", "", ...p.judgments.map((j) => `- ${j.topic}: ${j.likelihood}`), ""]),
  ];
}

/** The "Disposition" section of a triage note's product.md: what was proposed, the seat kinds the route reaches, and what it rests on. */
function dispositionMarkdown(p: Draft["product"]): string[] {
  if (p.kind !== "triage-note") return [];
  const cites = (ids: string[]): string => ids.map((c) => `[${c}]`).join(" ");
  const seats = p.route_seats ?? [];
  const entities = p.entities ?? [];
  return [
    "## Disposition", "",
    // the disposition, the route and the seat kinds are closed vocabularies and ids; the rest is text a person or a model wrote, escaped
    `Disposition: ${p.disposition ?? ""}.`, `Route: ${p.route ?? ""} (seat kinds: ${seats.length === 0 ? "none" : seats.join(", ")}).`,
    `Alerts: ${(p.alerts ?? []).map(plain).join(", ")}.`,
    p.cause === undefined ? "Cause: none stated." : `Cause: ${plain(p.cause.text)} ${cites(p.cause.cites)}.`,
    ...(p.duplicate_of === undefined ? [] : [`Duplicate of: ${plain(p.duplicate_of)}.`]),
    ...(entities.length === 0 ? [] : ["Entities:", "", ...entities.map((e) => `- ${e.role} ${plain(e.type)} ${plain(e.value)} ${cites(e.cites)}`)]),
    "",
  ];
}

/** The "Action request" or "After-action" section of an AR's or AA's product.md: plain sections; the workbench changes nothing. */
function handoffMarkdown(p: Draft["product"]): string[] {
  const cites = (ids: string[]): string => ids.map((c) => `[${c}]`).join(" ");
  if (p.kind === "action-request") {
    const affected = p.affected ?? [];
    return [
      "## Action request", "", `Variant: ${p.variant ?? ""}.`, `Fix by: ${plain(p.fix_by ?? "")}.`, "",
      "Changes:", "", ...(p.changes ?? []).map((c) => `- Target ${plain(c.target)}: ${plain(c.action)}. Reason: ${plain(c.reason)}`), "",
      `Rollback: ${plain(p.rollback ?? "")}`, `Verify plan: ${plain(p.verify_plan ?? "")}`,
      ...(p.backtest === undefined ? [] : [`Backtest: ${plain(p.backtest)}`]),
      ...(affected.length === 0 ? [] : ["", "Affected:", "", ...affected.map((e) => `- ${e.role} ${plain(e.type)} ${plain(e.value)} ${cites(e.cites)}`)]), "",
    ];
  }
  if (p.kind !== "after-action") return [];
  const list = (items: string[]): string[] => (items.length === 0 ? ["None."] : items.map((x) => `- ${plain(x)}`));
  return [
    "## After-action", "", `Variant: ${p.variant ?? ""}.`, "",
    "Objectives:", "", ...list(p.objectives ?? []), "", "Went well:", "", ...list(p.went_well ?? []), "",
    "To change:", "", "| Type | Summary | Owner | Cites |", "| --- | --- | --- | --- |",
    ...(p.to_change ?? []).map((c) => `| ${c.type} | ${plain(c.summary)} | ${plain(c.owner)} | ${cites(c.cites)} |`), "",
  ];
}

/** The "Status" section of a status report's product.md and the "Sitrep" section of a sitrep's: the numbers are code's, the explanations the analyst's, escaped. */
function statusMarkdown(p: Draft["product"]): string[] {
  const cites = (ids: string[]): string => ids.map((c) => `[${c}]`).join(" ");
  if (p.kind === "status-report") {
    const metrics = p.metrics ?? [];
    return [
      "## Status", "", `Variant: ${p.variant ?? ""}.`, `Period: ${p.period?.from ?? ""} to ${p.period?.to ?? ""}.`, "",
      "| Metric | Value | Previous | Change | Explanation |", "| --- | --- | --- | --- | --- |",
      ...metrics.map((m) => `| ${plain(m.id)}: ${plain(m.definition)} | ${m.value} | ${m.previous === null ? "none" : m.previous} | ${m.delta === null ? "none" : m.delta} | ${plain(m.explanation)} |`), "",
    ];
  }
  if (p.kind !== "sitrep" || p.state === undefined) return [];
  const scope = p.state.scope;
  return [
    "## Sitrep", "", `Variant: ${p.variant ?? ""}.`, `As of: ${p.as_of ?? ""} (the time of this draft, set by the workbench).`, `Level: ${p.state.level}.`,
    `Horizon: ${p.horizon == null ? "none stated" : `${p.horizon.hours} hours`}.`, "",
    "Indicators:", "", ...(p.state.indicators.length === 0 ? ["None."] : p.state.indicators.map((i) => `- ${plain(i.id)}: ${i.hit ? "hit" : "did not hit"} ${cites(i.cites)}`)),
    ...(scope.length === 0 ? [] : ["", "Scope:", "", ...scope.map((e) => `- ${e.role} ${plain(e.type)} ${plain(e.value)} ${cites(e.cites)}`)]), "",
  ];
}

/** The "Decision" section of a decision record's product.md: the option code recorded, its conditions, its expiry and who signed. */
function decisionMarkdown(seal: Seal): string[] {
  const d = seal.decision;
  if (d === null) return [];
  const option = seal.rule.options?.find((o) => o.id === d.option);
  const by = d.signed_by.map((x) => {
    const who = "person" in x.signer ? x.signer.person : `${x.signer.persona} (a persona: simulated, not counted)`;
    return `- ${plain(who)} as seat ${x.seat} (seq ${x.seq})${x.by_policy === undefined ? "" : `, by the single-signer policy (${x.by_policy.join(", ")})`}`;
  });
  return [
    "## Decision", "",
    `Decided: ${plain(option?.title ?? d.option)} (${d.option}).`,
    `Conditions: ${d.conditions.length === 0 ? "none." : ""}`, ...d.conditions.map((c) => `- ${plain(c)}`),
    `Expiry: ${d.expiry ?? "none"}.`, `Authority: ${seal.rule.seats.join(", ")}.`, "", "Signed by:", "", ...by, "",
  ];
}

/** `statements`: the cited cards that are the person's statements, with how the person knows each; `overrules`: the person's, by finding. */
function productMarkdown(draft: Draft, title: string, statements: ReadonlyMap<string, PersonBasis>, overrules: ReadonlyMap<string, Overrule> = new Map(), seal: Seal | null = null): string {
  const p = draft.product;
  const cites = (ids: string[]): string => (ids.length === 0 ? "none" : ids.map((c) => `[${c}]`).join(" "));
  const list = (items: string[]): string => (items.length === 0 ? "None." : items.map((x) => `- ${x}`).join("\n"));
  const findings = p.key_findings.map((f) => [
    `### ${f.id}. ${safe(f.statement)}`, "",
    `Likelihood: ${f.likelihood}. Confidence: ${f.confidence} (${f.confidence_basis}).`, `Citations: ${cites(f.cites)}.`, ...restsOn(f.cites, statements), ...setBy(overrules.get(f.id)),
    `Assumptions: ${f.assumptions.length === 0 ? "none" : f.assumptions.map(safe).join("; ")}.`, `Reasoning: ${safe(f.reasoning)}`,
  ].join("\n"));
  return [
    p.marking, "", `# ${plain(title)}`, "",
    `Objective: ${safe(p.objective)}`, `Question: ${safe(p.question)}`, `Draft ${draft.n}, hash ${draft.hash}`, "",
    ...namedSectionsMarkdown(p),
    ...auditMarkdown(p),
    "## Summary", "", safe(p.summary), "",
    "## Key findings", "", findings.length === 0 ? "None." : findings.join("\n\n"), "",
    "## Assessment", "", safe(p.assessment), "",
    "## Alternatives considered", "", safe(p.alternatives), "",
    "## Gaps and limits", "", safe(p.gaps_and_limits), "",
    "## Sources and their quality", "", list(p.sources.map((s) => safe(`${s.source}: ${s.quality}`))), "",
    "## Assumptions", "", list(p.assumptions.map(safe)), "",
    "## Change from earlier judgments", "", safe(p.change), "",
    ...dispositionMarkdown(p),
    ...handoffMarkdown(p),
    ...statusMarkdown(p),
    ...(seal === null ? [] : decisionMarkdown(seal)),
    p.marking, "",
  ].join("\n");
}

function provenanceMarkdown(rows: Provenance[], marking: Marking, overrules: readonly Overrule[] = []): string {
  const text = (v: unknown): string => safe(v === null ? "none" : typeof v === "string" ? v : JSON.stringify(v));
  const cards = rows.map((r) => r.person !== undefined ? [
    // a statement has no query: how the person knows takes the query's lines
    `## [${r.card}] ${safe(r.title ?? "(card not in the case)")}`, "",
    "- Source: the person (a statement, not data from a source)", `- How they know: ${text(r.why)}`,
    ...(r.person.about.length === 0 ? [] : [`- About: ${safe(r.person.about.map((o) => `${o.type} ${o.value}`).join(", "))}`]),
    ...(r.person.answers === null ? [] : [`- Answers: ${safe(r.person.answers)}${r.person.question === null ? "" : ` (${safe(r.person.question)})`}`]),
    `- By: ${text(r.by)}`, `- Marking: ${text(r.marking)}`,
  ].join("\n") : [
    `## [${r.card}] ${safe(r.title ?? "(card not in the case)")}`, "",
    `- Source: ${text(r.source)} (hash ${text(r.source_hash)})`, `- Query ${text(r.query)}: ${text(r.text)}`, `- Bound values: ${text(r.bound)}`, `- Window: ${text(r.window)}`,
    `- Why: ${text(r.why)}`, `- By: ${text(r.by)}`, `- Issued: ${text(r.issued)}`, `- Marking: ${text(r.marking)}`, `- Coverage: ${text(r.coverage)}`, `- If empty, it means: ${text(r.empty)}`,
    `- Rows: ${text(r.rows)} (hash ${text(r.rows_hash)})`, `- Result bytes SHA-256: ${text(r.result_sha256)}`,
  ].join("\n"));
  const set = overrules.length === 0 ? [] : ["# Overrules by the person", "", ...overrules.map((o) => `- ${overruleText(o)} (by ${o.by})`), ""];
  return [marking, "", "# Provenance of the cited cards", "", cards.length === 0 ? "No card is cited." : cards.join("\n\n"), "", ...set, marking, ""].join("\n");
}

/** The files of a bundle, and the manifest that lists them. Nothing here reads a clock. */
/** A counted sign-off as signoffs.json lists it: each optional field only when the sign-off has it. */
const signoffRecord = (x: SignOffState): Record<string, unknown> => ({
  seq: x.seq, ts: x.ts, seat: x.seat, signer: x.signer,
  ...(x.option !== undefined ? { option: x.option } : {}), ...(x.conditions !== undefined ? { conditions: x.conditions } : {}),
  ...(x.expiry !== undefined && x.expiry !== null ? { expiry: x.expiry } : {}), ...(x.note !== undefined ? { note: x.note } : {}),
  ...(x.simulated === true ? { simulated: true } : {}), ...(x.played_by !== undefined ? { played_by: x.played_by } : {}),
  ...(x.by_policy !== undefined ? { by_policy: x.by_policy } : {}),
});

export function buildBundle(session: CaseSession, draft: Draft, cover: { title: string; note: string }, head: { seq: number; hash: string }, n: number, seal: Seal | null = null): Bundle {
  const prov = provenanceOf(session, draft);
  // the values the person set: the product says so under each finding, and the provenance lists them (final review I4)
  const held = heldOverrules(session.state, draft);
  const files: Record<string, string> = {
    "product.json": canonical(draft.product as unknown as Json),
    "product.md": productMarkdown(draft, cover.title, new Map(prov.flatMap((r) => (r.person === undefined ? [] : [[r.card, r.person.basis] as const]))), new Map(held.map((o) => [o.finding, o])), seal),
    "provenance.json": canonical(prov as unknown as Json),
    "provenance.md": provenanceMarkdown(prov, draft.product.marking, held),
  };
  if (seal !== null) {
    files["signoffs.json"] = canonical(seal.signoffs.map(signoffRecord) as unknown as Json);
    if (seal.decision !== null) {
      const { option, conditions, expiry, signed_by } = seal.decision;
      files["decision-record.json"] = canonical({ ...draft.product, decision: { option, conditions, expiry }, signed_by } as unknown as Json);
    }
  }
  const simulated = seal !== null && seal.signoffs.some((x) => x.simulated === true);
  const manifest: BundleManifest = {
    case: session.id, n, draft: draft.n, draft_hash: draft.hash, head: { seq: head.seq, hash: head.hash }, marking: draft.product.marking, title: cover.title, note: cover.note,
    files: Object.entries(files).map(([name, text]) => ({ name, sha256: sha256Hex(bytesOf(text)), bytes: bytesOf(text).byteLength })),
    ...(simulated ? { simulated: true as const } : {}),
  };
  return { manifest, files };
}

/** Why the product's marking is lower than a card it cites; null when it covers them all. Markings that are not known count as the most restrictive. */
export function markingProblem(session: CaseSession, draft: Draft): string | null {
  const low = citedOf(draft).filter((id) => Object.hasOwn(session.state.cards, id) && strictest(draft.product.marking, session.state.cards[id]!.marking) !== strictest(draft.product.marking));
  return low.length === 0 ? null : `the product is marked ${draft.product.marking}, which is less restrictive than ${low.map((id) => `${id} (${session.state.cards[id]!.marking})`).join(", ")}`;
}

/** The Publish stage's last output on this exact draft in the current run: the publisher's title and note, or why they cannot be used; null when there is none. */
function coverOf(session: CaseSession, stage: string, hash: string): { title: string; note: string } | string | null {
  const entries = session.entries();
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.type === "run.started") return null;
    if (e.type !== "stage.finished" || e.payload.stage !== stage || e.payload.outcome !== "pass" || e.payload.draft_hash !== hash || e.payload.output === null) continue;
    const parsed = parseJson(session.blobs.text(e.payload.output.blob));
    const out = parsed === null ? null : parsed.value;
    if (typeof out !== "object" || out === null || Array.isArray(out) || typeof out.title !== "string" || typeof out.note !== "string") return null;
    // a title is one plain line; neither it nor the note may carry control characters (a note may have line breaks and tabs)
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(out.title) || out.title.trim() === "") return "the title must be one line of text with no control characters";
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(out.note)) return "the note must not contain control characters";
    return { title: out.title, note: out.note };
  }
  return null;
}

const PROBE_NEVER_PUBLISHES = "a probe child never publishes: its draft is what the improve case reads";
const publishStage = (pipeline: Pipeline): string | null => pipeline.stages.find((s) => s.gate === "publish")?.id ?? null;

/** `persona`: a persona the person made sign (simulateSign), which may only approve. */
function atGate(session: CaseSession, actor: Actor, persona = false): void {
  if (actor.kind !== "human" && !(persona && actor.kind === "persona")) throw new PublishRefused([HUMAN_ONLY]);
  const { run } = session.state;
  if (run.status === "none" || run.status === "finished" || run.waiting !== "publish") throw new PublishRefused(["the run is not waiting at the publish gate"]);
}

class Stale extends Error {}
const ATTEMPTS = 3;
const report = (deps: EngineDeps, error: unknown): void => (deps.onError ?? logToStderr("publish"))(error);

/** Removes every temporary bundle folder a stopped process left in the case's published folder, reporting each. */
export function removeTempBundles(session: CaseSession, onError: (error: unknown) => void): void {
  const root = join(session.dir, "published");
  let names: string[];
  try { names = readdirSync(root); } catch { return; }
  for (const name of names.filter((x) => x.startsWith(".tmp-"))) {
    rmSync(join(root, name), { recursive: true, force: true });
    onError(new Error(`removed ${name}, a bundle a stopped publish left unfinished`));
  }
}

/**
 * The bundle `approve` would write now, or why there is none: no draft, a draft whose hash is not its product's, the publish rule's blockers, a product
 * marked below a card it cites, or no Publish stage output naming this draft. It writes nothing and reads no gate or person; `approve` builds its bundle
 * through this function after checking both, so what is previewed and what is written cannot differ.
 */
export function previewBundle(session: CaseSession, deps: EngineDeps, seal: Seal | null = null): Bundle | { reasons: string[] } {
  const state = session.state;
  const d = latestDraft(state);
  if (d === null) return { reasons: ["there is no draft to publish"] };
  const problem = draftProblem(d);
  if (problem !== null) return { reasons: [problem] };
  // A forensic or investigative product rests only on the frozen set and a custody chain that holds (lineageProblems, the one function verify and the scorer read)
  const custody = evidenceProblem(session, d);
  if (custody !== null) return { reasons: [custody] };
  const why = blockers(state, d.hash);
  if (why.length > 0) return { reasons: why };
  const low = markingProblem(session, d);
  if (low !== null) return { reasons: [low] };
  const stage = publishStage(deps.pipeline);
  const cover = stage === null ? null : coverOf(session, stage, d.hash);
  if (cover === null) return { reasons: ["the Publish stage has not named this draft"] };
  if (typeof cover === "string") return { reasons: [cover] };
  return buildBundle(session, d, cover, session.head(), state.published.length + 1, seal);
}

/** What approve returns: the publication, or (at a gate with a rule whose quorum the sign-off did not complete) the sign-off alone. */
export type Approved = { n: number; dir: string; draft_hash: string } | { signed: true; complete: false; draft_hash: string };
export interface ApproveInput extends SignInput { actor: Actor; unload_after?: boolean }

/**
 * A person approves the draft the run waits on. Everything is checked again at this moment, from the ledger: the person, the gate, the hash against
 * the product, the product's marking against the cards it cites, and the publish rule. The bundle is written to a temporary folder and stored as a blob;
 * one commit records it, and only then is the folder moved to `published/<n>`, so a folder there always has its entry. `unload_after` is the person's
 * "Unload after publishing": it is recorded on gate.passed only when true, and nothing here unloads (the host does, once the run has finished).
 *
 * At a gate with a rule the approval is a sign-off as a seat, judged at the commit's time: one that leaves the quorum short is a commit
 * of gate.signed alone and the run keeps waiting; the one that completes it writes gate.signed, gate.passed in the completing signer's name,
 * decision.recorded at a decision gate, then the publish entries, with `simulated` when a persona's sign-off counted. `played_by` is set only
 * by simulateSign, for a persona the person made sign. At a gate with none, a seat, an option or a note is refused and nothing changes.
 */
export function approve(session: CaseSession, deps: EngineDeps, input: ApproveInput, played_by?: string): Approved {
  // a probe child ends at its publish gate: the improve case reads its draft, and nothing of it is ever published
  if (session.state.improve.probe_of !== null) throw new PublishRefused([PROBE_NEVER_PUBLISHES]);
  const { actor } = input;
  const sign: SignInput = {
    ...(input.seat === undefined ? {} : { seat: input.seat }), ...(input.option === undefined ? {} : { option: input.option }),
    ...(input.conditions === undefined ? {} : { conditions: input.conditions }), ...(input.expiry === undefined ? {} : { expiry: input.expiry }),
    ...(input.note === undefined ? {} : { note: input.note }),
  };
  const passed: Payloads["gate.passed"] = input.unload_after === true ? { gate: "publish", unload_after: true } : { gate: "publish" };
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    // a person's approval; a persona's only when simulateSign made it sign (played_by), which approve() never does by itself
    if (played_by === undefined) atGate(session, actor);
    else atGate(session, actor, true);
    // the rule from the run's bound stage and org, whatever the run's status: a paused gate keeps its rule, and a wait the fold lost is not trusted
    const rule = gateRule(session, deps);
    if (rule === null && signsAnything(sign)) throw new PublishRefused([NO_SEATS]);
    // a sign-off: checked, then counted with the wait's others; its entry will be the next one
    let at: string | undefined;
    let seal: Seal | null = null;
    let signed: EntryInput | null = null;
    let registered: EntryInput[] = [];
    if (rule !== null) {
      at = session.now();
      const checked = checkSignoff(session, orgAt(session, actor.id), actor, sign, at, rule);
      const d0 = latestDraft(session.state);
      if (d0 === null) throw new PublishRefused(["there is no draft to publish"]);
      const payload = signedPayload(checked, sign, { draft_hash: d0.hash, plan: null }, played_by);
      signed = { type: "gate.signed", actor, run: session.state.run.id, payload };
      const q = quorumAfter(session.state, rule, signOffOf(session.state.seq + 1, checked.signer, payload, at));
      if (!q.complete) {
        const made = previewBundle(session, deps);
        if ("reasons" in made) throw new PublishRefused(made.reasons);
        const head = session.state.seq;
        try {
          session.commit((s) => {
            if (s.seq !== head) throw new Stale();
            return [signed!];
          }, { at });
        } catch (err) {
          if (err instanceof Stale || err instanceof ClockBehindError) continue;
          throw err;
        }
        return { signed: true, complete: false, draft_hash: d0.hash };
      }
      seal = { rule, signoffs: q.counted, decision: q.decision };
      // The register entries this decision asks for are built here, from what was signed, so a decision that cannot make a clean one refuses the gate before anything is written
      if (q.decision !== null && deps.pipeline.registers !== undefined) {
        try {
          registered = registerRequests({ decls: deps.pipeline.registers, decision: q.decision, signoffs: q.counted, state: session.state, blobs: session.blobs, actor, run: session.state.run.id!, at });
        } catch (err) {
          if (err instanceof RegisterRefusal) throw new PublishRefused([err.message]);
          throw err;
        }
      }
    }
    const made = previewBundle(session, deps, seal);
    if ("reasons" in made) throw new PublishRefused(made.reasons);
    const bundle = made;
    const { n, head } = { n: bundle.manifest.n, head: bundle.manifest.head };
    const d = latestDraft(session.state)!;
    const rel = `published/${n}`;
    const tmp = join(session.dir, "published", `.tmp-${n}-${randomBytes(6).toString("hex")}`);
    try {
      mkdirSync(tmp, { recursive: true });
      for (const [name, text] of Object.entries(bundle.files)) writeFileSync(join(tmp, name), text);
      writeFileSync(join(tmp, "manifest.json"), canonical(bundle.manifest as unknown as Json));
      const blob = session.blobs.put(canonical({ manifest: bundle.manifest, files: bundle.files } as unknown as Json));
      session.commit((s, ids) => {
        if (s.seq !== head.seq) throw new Stale();
        const link = { run: s.run.id };
        const entries: EntryInput[] = [];
        if (signed !== null) entries.push(signed);
        entries.push({ type: "gate.passed", actor, ...link, payload: passed });
        if (seal !== null && seal.decision !== null) {
          const { option, conditions, expiry, signed_by } = seal.decision;
          entries.push({ type: "decision.recorded", actor, ...link, payload: { stage: seal.rule.stage, draft_hash: d.hash, option, conditions, expiry, authority: [...seal.rule.seats], signed_by } });
          entries.push(...registered);
        }
        const loose = citedOf(d).filter((id) => Object.hasOwn(s.cards, id) && s.cards[id]!.place === "incoming");
        let lanes = s.lanes.map((l) => ({ id: l.id, subgoal: l.subgoal }));
        if (loose.length > 0 && lanes.length === 0) {
          const lane = ids.next("lane");
          entries.push({ type: "lane.created", actor, ...link, payload: { lane, title: "Cited evidence", subgoal: null } });
          lanes = [{ id: lane, subgoal: null }];
        }
        for (const id of loose) {
          const sub = s.cards[id]!.subgoal;
          const lane = (sub === null ? undefined : lanes.find((l) => l.subgoal === sub)) ?? lanes[0]!;
          entries.push({ type: "card.kept", actor, ...link, payload: { card: id, lane: lane.id, index: null } });
        }
        const simulated = bundle.manifest.simulated === true ? { simulated: true as const } : {};
        entries.push({ type: "product.published", actor, ...link, payload: { n, draft_hash: d.hash, head_hash: head.hash, dir: rel, bundle: blob, ...simulated } });
        // the commit of a sign-off: every entry after it names it (cause), so verify reads the commit's bounds, not its time
        return signed === null ? entries : signedCommit(entries, s.seq + 1);
      }, at === undefined ? {} : { at });
    } catch (err) {
      rmSync(tmp, { recursive: true, force: true });
      // another writer appended after the sign-off's time was read: judged again at a later time
      if (err instanceof Stale || err instanceof ClockBehindError) continue;
      throw err;
    }
    // recorded: the folder takes its place. A folder under this number with no entry is a leftover.
    try {
      rmSync(join(session.dir, rel), { recursive: true, force: true });
      renameSync(tmp, join(session.dir, rel));
    } catch (err) {
      report(deps, new Error(`the product was published, but its folder could not be put in place (${err instanceof Error ? err.message : String(err)}); the bundle is in the ledger's blob`));
    }
    try {
      const now = session.head();
      deps.anchor?.({ case: session.id, seq: now.seq, hash: now.hash, why: "published", origin: session.entries(0, 1)[0]!.hash });
    } catch (err) {
      report(deps, new Error(`the product was published, but anchoring it failed: ${err instanceof Error ? err.message : String(err)}`));
    }
    return { n, dir: rel, draft_hash: d.hash };
  }
  throw new PublishRefused(["the case kept changing while the product was being published; try again"]);
}

/**
 * A person sends the draft back, or stops the run. Without `stop` the run goes to the Publish stage's on_fail stage like an engine send-back,
 * except that the cap does not apply to a person.
 */
export function reject(session: CaseSession, pipeline: Pipeline, input: { reason: string; stop: boolean; actor: Actor }): void {
  const { actor, stop } = input;
  atGate(session, actor);
  if (input.reason.trim() === "") throw new PublishRefused(["a rejection needs a reason"]);
  const id = publishStage(pipeline);
  const manifest = pipeline.stages.find((s) => s.id === id);
  if (manifest === undefined) throw new PublishRefused(["the pipeline has no publish stage"]);
  if (!stop && manifest.on_fail === null) throw new PublishRefused(["the Publish stage has nowhere to send work back to; stop the run instead"]);
  const engine: Actor = { kind: "system", id: "engine" };
  session.commit((s) => {
    const d = latestDraft(s);
    if (d === null) throw new PublishRefused(["there is no draft to reject"]);
    const link = { run: s.run.id };
    const out: EntryInput[] = [{ type: "publish.rejected", actor, ...link, payload: { draft_hash: d.hash, reason: input.reason, stop } }];
    if (stop) {
      out.push({ type: "run.finished", actor, ...link, payload: { outcome: "stopped" } });
      return out;
    }
    const to = manifest.on_fail!;
    const target = pipeline.stages.find((x) => x.id === to);
    const edge = `${manifest.id}>${to}`;
    const count = (Object.hasOwn(s.run.sendbacks, edge) ? s.run.sendbacks[edge]! : 0) + 1;
    const attempt = (s.run.stages.find((x) => x.id === manifest.id)?.attempts ?? 1);
    out.push({ type: "stage.finished", actor: engine, ...link, stage: manifest.id, payload: { stage: manifest.id, attempt, outcome: "fail", draft_hash: d.hash, output: null, reason: input.reason } });
    out.push({ type: "stage.sent_back", actor: engine, ...link, stage: to, payload: { from: manifest.id, to, reason: input.reason, count } });
    if (target?.phase != null && target.phase !== s.phase) out.push({ type: "case.phase_changed", actor: engine, ...link, stage: to, payload: { phase: target.phase } });
    out.push({ type: "stage.started", actor: engine, ...link, stage: to, payload: { stage: to, attempt: (s.run.stages.find((x) => x.id === to)?.attempts ?? 0) + 1 } });
    return out;
  });
}
