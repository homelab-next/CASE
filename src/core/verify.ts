import { breachCountsOf, breachOutputProblem } from "./breach";
import type { BreachCounts } from "./breach";
import { descriptorProblem, matchOfInputs, matchOutputProblem, registryProblem } from "./match";
import type { Descriptor, MatchOutput, RegistryExercise } from "./match";
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { PLACEHOLDER } from "pivot/connectors/placeholders";
import { rowsOfBlob } from "pivot/connectors/rows";
import type { SourceManifest } from "pivot/catalogue/manifests";
import { BlobStore, collectBlobRefs, isBlobRef } from "./blobs";
import { canonical, parseJson } from "./canonical";
import { compartmentsProblem, isCompartments, lacking, unionCompartments } from "./compartments";
import type { Compartment } from "./compartments";
import { planTerms } from "./plan-terms";
import { scopeProblem, scopeRefusal } from "./scope";
import type { ScopeRecord } from "./scope";
import { isFired, isFiredRegister, isFollowed, isSkipped, occurrences, registerOccurrence } from "./trigger";
import { baseOf, foldRegister } from "./register";
import { isClockBound, isInstant } from "./clock";
import { capHit, overCapSentence, overConstantSentence } from "./flow";
import { carriedParts } from "./carry";
import { auditProblem, capProblem, claimIdsOf } from "./drafting-limits";
import type { SectionCaps } from "./drafting-limits";
import type { AnswerParts } from "./carry";
import { candidatesOf, plannedCap, plannedOutcome, PLANNED_UNRUN, sourceStepOf, subgoalSteps } from "./planned";
import type { PlannedRecord } from "./planned";
import { checkPublication, citedByDraft, plainBytes, publishedFolder, validatedProblem } from "./validate";
import { explainProblem, lessonReasons, NO_REASON } from "./lessons-structured";
import { boundTargets, gapSentence, gapsRecorded, recomputedMops } from "./mops";
import { publicationOfRequest, publicationStanding, requestStanding, whileWords } from "./state/publication-hold";
import type { LockText, PublicationStanding } from "./state/publication-hold";
import { markOf, markStep, markWords } from "./state/validation-mark";
import type { ValidationMark } from "./state/validation-mark";
import { assessedProblem, catalogueProblem, factsOfInput, gradeProblem, valueProblem, LOOSE_PER_PASS_DEFAULT, LOOSE_PREFIX, looseEnds, looseFacts, maxWeightOf, passesUsed, pursuedProblem, skipReason, tokensLeft, usedTokens } from "./looseends";
import type { LooseInput } from "./looseends";
import type { FlowRuntime } from "./flow";
import { withinMs } from "./deadline";
import { PRODUCT_KINDS, envelopeProblem } from "./envelope";
import { hypothesisIds, planHypothesesProblem, productHypothesesProblem } from "./hypotheses";
import { omittedLine, omittedSections, productSectionsProblem, sectionCards, sectionsDeclProblem, SOURCES_SECTION, sourcesCited, writtenSections } from "./sections";
import type { ProductSection, SectionsDecl } from "./sections";
import { issuesProblem, UNMET_PREFIX } from "./issues";
import { baselineValues, computeMetrics, isStatusInputs, STATUS_COLUMNS, statusRow } from "./status";
import type { ResultRows, StatusInputs } from "./status";
import { COMPARE_COLUMNS, compareRows, itemRow, queryRowLimit } from "./compare";
import { criterionRows, isCriterionInputs } from "./criterion";
import type { CompareInputs } from "./compare";
import type { Json } from "./canonical";
import { GENESIS, sha256Hex } from "./hash";
import { checkRow } from "./ledger";
import { foldLessons, lessonHash } from "./lessons";
import type { LessonDraft } from "./lessons";
import { MEMORY_CHAIN } from "./memstore";
import { rescore } from "./score";
import { decisionOf, eachSeatProblem, effectiveRule, latestSignOffs, orgOf, orgProblem, qualifies, quorumOf, sameSigner, signerId, signoffProblem, smallOrg, sodVerdict } from "./org";
import { orgKinds } from "../reference/roles";
import type { Decision, EffectiveRule, Org, SignOff, Signer, StageGate } from "./org";
import { challengeRecordProblem, evidenceQuestions, routeBack } from "./challenge";
import { evidenceRouteProblem } from "./flow";
import { seniorFacts } from "./senior";
import type { SeniorFacts } from "./senior";
import { apply, fold, initial, latestDraft, probeOutputOf, seatsShapeProblem, signerOf, sodContextOf } from "./state";
import { PROBE_ACTOR_ID } from "./state/improve";
import { isObj, isTermsHash } from "./state/guards";
import { plannedProbes, readAnswers, readProbeOutput, readScoreSheet, repeatsOf } from "./state/improve";
import type { OutputScore, ProbeOutput } from "./state/improve";
import type { LedgerRow, RowFault } from "./ledger";
import type { CaseState } from "./state";
import { BLOB_FIELDS, blobFieldNullable, nestedBlobValues, SECTIONS, strictest } from "./types";
import type { Actor, Card, Entry, EntryType, Plan, Product } from "./types";
import type { PublishedReport } from "./wire";

export interface VerifyReport {
  ok: boolean;
  case: string;
  entries: number;
  head: string;
  firstBad: null | { seq: number; reason: RowFault };
  blobs: {
    /** Distinct blobs referenced at the positions BLOB_FIELDS and NESTED_BLOB_PATHS define. */
    referenced: number;
    /** Each missing or corrupt blob, with the first entry that references it, and each malformed reference (its value as compact JSON, cut to 80 characters, or `<field>: absent` for a required position that is missing) with its entry. In entry order. */
    bad: { blob: string; state: "missing" | "corrupt" | "malformed"; seq: number }[];
    /** Values shaped like a blob reference anywhere else (source rows, tool arguments...). Counted, never checked, never a failure. */
    lookalikes: number;
  };
  /** Present when the report was made for a case folder (`verifyCase`). */
  published?: PublishedReport;
}

export type { PublishedReport };

/** The payload fields of an entry type that hold blob references. */
function blobFieldsOf(type: string): readonly string[] {
  return Object.hasOwn(BLOB_FIELDS, type) ? BLOB_FIELDS[type as keyof typeof BLOB_FIELDS] : [];
}

/** The blob references at the defined positions of a payload, and how many look-alikes sit anywhere else in it. */
function scanPayload(type: string, payload: Json): { refs: string[]; malformed: string[]; lookalikes: number } {
  const fields = blobFieldsOf(type);
  const refs: string[] = [];
  const malformed: string[] = [];
  let lookalikes = 0;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return { refs, malformed, lookalikes: collectBlobRefs(payload).length };
  // A position that may not hold null and is missing is a result with nothing behind it.
  for (const field of fields) if (!Object.hasOwn(payload, field) && !blobFieldNullable(type, field)) malformed.push(`${field}: absent`);
  // the positions below a payload's own fields (a compare card's inputs): a reference there is checked, not a look-alike
  const nested = nestedBlobValues(type, payload);
  for (const { value } of nested) {
    if (isBlobRef(value)) refs.push(value.blob);
    else malformed.push(JSON.stringify(value).slice(0, 80));
  }
  for (const [key, value] of Object.entries(payload)) {
    if (fields.includes(key)) {
      if (value === null && blobFieldNullable(type, key)) continue;
      if (isBlobRef(value)) refs.push(value.blob);
      else malformed.push(JSON.stringify(value).slice(0, 80));
    } else {
      lookalikes += collectBlobRefs(value).length - nested.filter((n) => n.field === key && isBlobRef(n.value)).length;
    }
  }
  return { refs, malformed, lookalikes };
}

/** The ledger file cannot be read as a ledger at all (not SQLite, tables missing, no case id). */
export class UnreadableLedgerError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "UnreadableLedgerError";
  }
}

/** Checks a ledger file and its blobs without going through `Ledger`, so it can inspect a file `Ledger` would refuse. */
export function verifyLedger(ledgerPath: string, blobDir: string): VerifyReport {
  let db: Database;
  try {
    db = new Database(ledgerPath, { readonly: true });
  } catch (err) {
    throw new UnreadableLedgerError(reasonOf(err));
  }
  try {
    let caseId: string;
    let rows: Iterable<LedgerRow>;
    try {
      // Wait for a writer holding the file instead of reporting it unreadable (SQLite's default wait is zero).
      db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      const meta = db.query("SELECT value FROM meta WHERE key = 'case_id'").get() as { value: string } | null;
      if (meta === null) throw new UnreadableLedgerError("no case id in the ledger");
      caseId = meta.value;
      // One row at a time, so a long chain is never held in memory at once.
      rows = db.query("SELECT * FROM entries ORDER BY seq ASC").iterate() as Iterable<LedgerRow>;
    } catch (err) {
      if (err instanceof UnreadableLedgerError) throw err;
      throw new UnreadableLedgerError(reasonOf(err));
    }

    let firstBad: VerifyReport["firstBad"] = null;
    const fail = (seq: number, reason: NonNullable<VerifyReport["firstBad"]>["reason"]): void => {
      firstBad ??= { seq, reason };
    };

    let prevSeq = 0;
    let prevHash = GENESIS;
    /** Each referenced blob and the first entry that references it, in order of first reference. */
    const firstRef = new Map<string, number>();
    const malformed: VerifyReport["blobs"]["bad"] = [];
    let lookalikes = 0;
    let entries = 0;
    for (const row of readRows(rows)) {
      entries += 1;
      const payload = parseJson(row.payload);
      if (payload !== null) {
        const scan = scanPayload(row.type, payload.value);
        for (const blob of scan.refs) if (!firstRef.has(blob)) firstRef.set(blob, row.seq);
        for (const blob of scan.malformed) malformed.push({ blob, state: "malformed", seq: row.seq });
        lookalikes += scan.lookalikes;
      }
      if (firstBad === null) {
        // The same row check the ledger runs before it commits.
        const fault = checkRow(row, caseId, prevSeq, prevHash);
        if (fault !== null) fail(row.seq, fault);
      }
      prevSeq = row.seq;
      prevHash = row.hash;
    }

    // Do not create the directory: verification must not touch the case.
    const blobDirKind = !existsSync(blobDir) ? "absent" : statSync(blobDir).isDirectory() ? "dir" : "not_a_dir";
    const store = blobDirKind === "dir" ? new BlobStore(blobDir) : null;
    const bad: VerifyReport["blobs"]["bad"] = [];
    for (const [blob, seq] of firstRef) {
      const state = store !== null ? store.check(blob) : blobDirKind === "absent" ? "missing" : "corrupt";
      if (state !== "ok") bad.push({ blob, state, seq });
    }
    bad.push(...malformed);
    bad.sort((a, b) => a.seq - b.seq);

    return {
      ok: firstBad === null && bad.length === 0,
      case: caseId,
      entries,
      head: entries === 0 ? GENESIS : prevHash,
      firstBad,
      blobs: { referenced: firstRef.size, bad, lookalikes },
    };
  } finally {
    db.close();
  }
}

const BUSY_TIMEOUT_MS = 10000;

/** Rows from SQLite; a failure while reading them means the file cannot be read as a ledger. */
function* readRows(rows: Iterable<LedgerRow>): Generator<LedgerRow> {
  const it = rows[Symbol.iterator]();
  for (;;) {
    let next: IteratorResult<LedgerRow>;
    try {
      next = it.next();
    } catch (err) {
      throw new UnreadableLedgerError(reasonOf(err));
    }
    if (next.done) return;
    yield next.value;
  }
}

function reasonOf(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split("\n")[0]!;
}

export function verifyCase(caseDir: string): VerifyReport & { published: PublishedReport } {
  const report = verifyLedger(join(caseDir, "ledger.sqlite"), join(caseDir, "blobs"));
  const published = verifyPublished(caseDir);
  return { ...report, ok: report.ok && published.ok, published };
}

/** The manifest a bundle carries; declared here because src/core/ does not import src/pipeline/. */
interface BundleManifestShape { head: { seq: number; hash: string }; files: { name: string; sha256: string }[] }

const isHead = (x: unknown): x is { seq: number; hash: string } => isObj(x) && typeof x.seq === "number" && typeof x.hash === "string";

/** Why a head is not an entry of the ledger; null when it is, and its hash is the one the entry has. */
function headProblem(head: unknown, hashes: ReadonlyMap<number, string>): string | null {
  if (!isHead(head)) return "the manifest names no head";
  const actual = hashes.get(head.seq);
  if (actual === undefined) return `the head the manifest names, entry ${head.seq}, is not an entry of this ledger`;
  if (actual !== head.hash) return `the head hash the manifest names is not the hash of entry ${head.seq}`;
  return null;
}

/**
 * Compares each `published/<n>/` folder with the bundle blob the ledger's product.published entry names. A bundle is ok when the folder holds
 * exactly manifest.json and the files its manifest lists, each file hashes to the manifest's sha256, manifest.json is the blob's manifest,
 * product.json hashes to the entry's draft_hash, and the head the manifest names is an entry of this ledger with the hash the manifest and
 * the entry give. Reads only; a folder no entry records is listed, so a stray or half-made one is seen.
 */
export function verifyPublished(caseDir: string): PublishedReport {
  const db = new Database(join(caseDir, "ledger.sqlite"), { readonly: true });
  const hashes = new Map<number, string>();
  const recorded: { seq: number; n: number; draft_hash: string; head_hash: string; blob: string }[] = [];
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    for (const row of db.query("SELECT seq, type, hash, payload FROM entries ORDER BY seq ASC").iterate() as Iterable<{ seq: number; type: string; hash: string; payload: string }>) {
      hashes.set(row.seq, row.hash);
      if (row.type !== "product.published") continue;
      const p = parseJson(row.payload)?.value;
      if (!isObj(p) || typeof p.n !== "number" || typeof p.draft_hash !== "string" || typeof p.head_hash !== "string" || !isObj(p.bundle) || typeof p.bundle.blob !== "string") continue;
      recorded.push({ seq: row.seq, n: p.n, draft_hash: p.draft_hash, head_hash: p.head_hash, blob: p.bundle.blob });
    }
  } finally {
    db.close();
  }
  const store = new BlobStore(join(caseDir, "blobs"));
  const root = join(caseDir, "published");
  const bundles: PublishedReport["bundles"] = recorded.map((r) => {
    const out = (state: PublishedReport["bundles"][number]["state"], detail: string): PublishedReport["bundles"][number] => ({ n: r.n, seq: r.seq, state, detail });
    // the bundle blob: canonical { manifest, files }
    let manifest: BundleManifestShape;
    let manifestBytes: string;
    try {
      const body = parseJson(new TextDecoder().decode(store.get(r.blob)))?.value;
      if (!isObj(body) || !isObj(body.manifest) || !Array.isArray(body.manifest.files)) return out("bad_blob", "the bundle blob is not a bundle");
      if (!body.manifest.files.every((f) => isObj(f) && typeof f.name === "string" && typeof f.sha256 === "string")) return out("bad_blob", "the bundle's manifest lists a file that is not a name and a hash");
      manifest = body.manifest as unknown as BundleManifestShape;
      manifestBytes = canonical(body.manifest as Json);
    } catch (err) {
      return out("bad_blob", `the bundle blob is ${err instanceof Error && err.name === "BlobMissingError" ? "missing" : "corrupt or unreadable"}`);
    }
    const found = publishedFolder(caseDir, r.n);
    if ("why" in found) return out("missing", found.why ?? `there is no folder published/${r.n}; the bundle is still in the ledger's blob`);
    const { dir: folder, names } = found;
    const head = headProblem(manifest.head, hashes) ?? (isHead(manifest.head) && manifest.head.hash !== r.head_hash ? "the head hash the manifest names is not the one the entry records" : null);
    if (head !== null) return out("bad_head", head);
    const manifestOnDisk = plainBytes(join(folder, "manifest.json"));
    if (manifestOnDisk === null) return out("differs", names.includes("manifest.json") ? "manifest.json is a link or not a regular file" : "manifest.json is missing");
    const onDisk = new TextDecoder().decode(manifestOnDisk);
    const shown = parseJson(onDisk)?.value;
    if (isObj(shown) && isObj(shown.head)) {
      const shownHead = headProblem(shown.head, hashes) ?? (isHead(shown.head) && shown.head.hash !== r.head_hash ? "the head hash the folder's manifest names is not the one the entry records" : null);
      if (shownHead !== null) return out("bad_head", `manifest.json: ${shownHead}`);
    }
    if (onDisk !== manifestBytes) return out("differs", "manifest.json is not the bundle's manifest");
    const listed = manifest.files.map((f) => f.name);
    for (const name of names) if (name !== "manifest.json" && !listed.includes(name)) return out("differs", `${name} is not a file of the bundle`);
    for (const f of manifest.files) {
      if (typeof f.name !== "string" || f.name !== f.name.split(/[\\/]/).pop() || f.name === "") return out("differs", "the manifest lists a file name that is not a plain name");
      if (!names.includes(f.name)) return out("differs", `${f.name} is missing`);
      const bytes = plainBytes(join(folder, f.name));
      if (bytes === null) return out("differs", `${f.name} is a link or not a regular file`);
      if (sha256Hex(bytes) !== f.sha256) return out("differs", `${f.name} is not what the manifest lists`);
    }
    if (!listed.includes("product.json")) return out("differs", "the bundle has no product.json");
    const productBytes = plainBytes(join(folder, "product.json"));
    if (productBytes === null || sha256Hex(productBytes) !== r.draft_hash) return out("differs", "product.json is not the draft the entry names");
    return out("ok", "");
  });
  let unrecorded: string[] = [];
  try {
    const known = new Set(recorded.map((r) => String(r.n)));
    unrecorded = readdirSync(root).filter((name) => !known.has(name)).sort();
  } catch { /* nothing was published */ }
  return { ok: bundles.every((b) => b.state === "ok") && unrecorded.length === 0, bundles, unrecorded };
}

export interface LinkReport { ok: boolean; links: { key: string; child: string; status: "matches" | "not_loaded" | "head_differs" | "not_its_child" | "version_differs" }[] }

const CHILD_ID = /^CASE-[1-9][0-9]*$/;
/** Each row's seq, type, hash, run and parsed payload, in order, read-only. */
function rowsOf(ledgerPath: string): { case: string; rows: { seq: number; type: string; hash: string; run: string | null; payload: unknown }[] } {
  const db = new Database(ledgerPath, { readonly: true });
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    const meta = db.query("SELECT value FROM meta WHERE key = 'case_id'").get() as { value: string } | null;
    const rows = (db.query("SELECT seq, type, hash, run, payload FROM entries ORDER BY seq ASC").all() as { seq: number; type: string; hash: string; run: string | null; payload: string }[])
      .map((r) => ({ seq: r.seq, type: r.type, hash: r.hash, run: r.run, payload: parseJson(r.payload)?.value ?? null }));
    return { case: meta?.value ?? "", rows };
  } finally {
    db.close();
  }
}

/**
 * For each subloop.finished of the case: the child's ledger holds an entry of that seq and hash, its subloop.child names this case, run, stage, attempt
 * and input hash, its first entry is the origin subloop.started recorded (when it recorded one), and the run it finished bound the loop version
 * subloop.started names (loop_hash). A child that is not in `casesDir` is not_loaded and does not fail the report. Reads only; it does not recompute
 * what came back.
 */
export function verifyLinks(caseDir: string, casesDir: string): LinkReport {
  const parent = rowsOf(join(caseDir, "ledger.sqlite"));
  const started = new Map<string, { child: string; input_hash: string; loop_hash: string | null; origin: string | null }>();
  const links: LinkReport["links"] = [];
  for (const r of parent.rows) {
    const p = r.payload;
    if ((r.type !== "subloop.started" && r.type !== "subloop.finished") || !isObj(p) || typeof p.stage !== "string" || typeof p.attempt !== "number" || typeof p.child !== "string") continue;
    const key = `${r.run ?? ""}/${p.stage}/${p.attempt}${typeof p.slot === "number" ? `/${p.slot}` : ""}`;
    if (r.type === "subloop.started") {
      if (typeof p.input_hash === "string" && !started.has(key)) {
        started.set(key, { child: p.child, input_hash: p.input_hash, loop_hash: typeof p.loop_hash === "string" ? p.loop_hash : null, origin: typeof p.origin === "string" ? p.origin : null });
      }
      continue;
    }
    const out = (status: LinkReport["links"][number]["status"]): void => void links.push({ key, child: p.child as string, status });
    const opened = started.get(key);
    // a child id that is not a case id names no folder of casesDir, and a finish that names another child than the start is no link
    if (!CHILD_ID.test(p.child) || opened === undefined || opened.child !== p.child) { out("not_its_child"); continue; }
    const ledgerPath = join(casesDir, p.child, "ledger.sqlite");
    if (!existsSync(ledgerPath)) { out("not_loaded"); continue; }
    let child: ReturnType<typeof rowsOf>;
    try {
      child = rowsOf(ledgerPath);
    } catch {
      out("head_differs");
      continue;
    }
    const link = child.rows.find((x) => x.type === "subloop.child" && x.seq <= 3)?.payload;
    if (child.case !== p.child || !isObj(link) || link.parent !== parent.case || link.run !== r.run || link.stage !== p.stage || link.attempt !== p.attempt || link.input_hash !== opened.input_hash
      || (opened.origin !== null && child.rows[0]?.hash !== opened.origin)) {
      out("not_its_child");
      continue;
    }
    // the version the child's run bound: the loop.bound in the commit of that run's run.started
    // (a run that also bound shared memory or an org has those entries between its loop.bound and its run.started)
    const startedAt = child.rows.findIndex((x) => x.type === "run.started" && isObj(x.payload) && x.payload.run === p.child_run);
    const bound = ((): unknown => {
      for (let i = startedAt - 1; i >= 0 && SEAT_START.has(child.rows[i]!.type); i--) if (child.rows[i]!.type === "loop.bound") return child.rows[i]!.payload;
      return null;
    })();
    if (startedAt >= 0 && opened.loop_hash !== null && !(isObj(bound) && bound.hash === opened.loop_hash)) {
      out("version_differs");
      continue;
    }
    const head = isHead(p.head) ? p.head : null;
    const at = head === null ? undefined : child.rows.find((x) => x.seq === head.seq);
    out(at !== undefined && at.hash === head!.hash ? "matches" : "head_differs");
  }
  return { ok: links.every((l) => l.status === "matches" || l.status === "not_loaded"), links };
}

// ---------- the simulated clock (slice 20) ----------
export interface ClockReport { ok: boolean; checked: boolean; queries: number; clamped: number; problems: string[]; warnings: string[] }
/** What a case's first commit may hold before clock.bound: the entries a case is made with. */
const FIRST_COMMIT: ReadonlySet<string> = new Set(["case.created", "case.loop_set", "subloop.child", "handoff.received", "improve.requested", "case.type_set", "probe.child", "budget.set", "card.created", "trigger.fired", "standing.bound", "deadline.started"]);

/**
 * The simulated clock of a case, recomputed from its own ledger. For a ledger that holds `clock.bound`: it is the engine's, once, in the first commit (nothing
 * but what a case is made with comes before it); no entry is dated before its start; each `query.issued` asks a window that ends, at the latest, at its own
 * time, and one that was clamped records the window as asked: used `to` is the entry's ts, the asked `to` is open or later, and `from` is unchanged.
 * Given the setup (`setup`) the case ran in, the setup must be synthetic; without it a WARNING says so (not a failure). A ledger with no `clock.bound` is
 * not checked. What no ledger alone proves: a rewrite that drops clock.bound and unclamps every window, with a consistent story, reads as a wall-time case.
 */
export function verifyClock(caseDir: string, setup: SetupCheck | null = null): ClockReport {
  const me = fullRows(join(caseDir, "ledger.sqlite"));
  const bounds = me.rows.filter((r) => r.type === "clock.bound");
  if (bounds.length === 0) return { ok: true, checked: false, queries: 0, clamped: 0, problems: [], warnings: [] };
  const problems: string[] = [];
  const warnings: string[] = [];
  const first = bounds[0]!;
  const start = isClockBound(first.payload) ? Date.parse(first.payload.start) : Number.NaN;
  for (const b of bounds) {
    if (b.actor?.kind !== "system") problems.push(`clock.bound (entry ${b.seq}) was not written by the workbench`);
    if (!isClockBound(b.payload)) problems.push(`clock.bound (entry ${b.seq}) is malformed: it is { mode: "sim", start: <a UTC instant> } and nothing else`);
    const before = me.rows.filter((r) => r.seq < b.seq);
    if (before.length === 0 || before[0]!.type !== "case.created" || before.some((r) => !FIRST_COMMIT.has(r.type))) problems.push(`clock.bound (entry ${b.seq}) is not in the case's first commit`);
  }
  if (bounds.length > 1) problems.push(`the clock is bound twice (entries ${bounds.map((b) => b.seq).join(", ")})`);
  if (!Number.isNaN(start)) {
    for (const r of me.rows) if (Date.parse(r.ts) < start) problems.push(`entry ${r.seq} is dated ${r.ts}, before the simulated clock's start ${(first.payload as { start: string }).start}`);
  }
  let queries = 0, clamped = 0;
  for (const r of me.rows) {
    if (r.type !== "query.issued" || !isObj(r.payload) || !isObj(r.payload.window)) continue;
    queries++;
    const p = r.payload;
    const w = p.window as { from: string | null; to: string | null };
    const name = `query ${String(p.query)} (entry ${r.seq})`;
    const ts = Date.parse(r.ts);
    const c = p.clamped;
    if (w.to === null) { problems.push(`${name} has an open window in a case on a simulated clock`); continue; }
    if (c === undefined) {
      if (Date.parse(w.to) > ts) problems.push(`${name} asks a window ending after the entry's own time and records no clamp`);
      continue;
    }
    clamped++;
    if (!isObj(c)) { problems.push(`${name} records a clamp that is not a window`); continue; }
    if (w.to !== r.ts) problems.push(`${name} records a clamp but its window ends at ${w.to}, not at the entry's own time`);
    if (typeof c.to === "string" && Date.parse(c.to) <= ts) problems.push(`${name} records a clamp of a window that ended before the entry's own time`);
    if (c.from !== w.from) problems.push(`${name} was clamped from a start that is not the window's own`);
  }
  if (setup === null) warnings.push("clock: not checked against the setup: setup not available");
  else if (!setup.synthetic) problems.push("a simulated clock exists only in a synthetic setup, and this setup is not one");
  return { ok: problems.length === 0, checked: true, queries, clamped, problems, warnings };
}
export function clockLines(r: ClockReport): string[] {
  if (!r.checked) return [];
  return [`clock sim: ${r.queries} ${r.queries === 1 ? "query" : "queries"}, ${r.clamped} clamped`, ...r.problems.map((p) => `clock BROKEN: ${p}`), ...r.warnings.map((w) => `WARNING ${w}`)];
}

// ---------- held publications ----------
const lockTextIn = (caseDir: string): LockText => (ref) => {
  const bytes = blobOf(caseDir, ref);
  return bytes === null ? null : new TextDecoder().decode(bytes);
};

/** The first `seq` rows of a ledger chain, each checked, and the last one's hash `hash`; false when the ledger does not hold exactly that. */
function prefixHolds(ledgerPath: string, caseId: string, seq: number, hash: string): boolean {
  const db = new Database(ledgerPath, { readonly: true });
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    let prev = 0, prevHash = GENESIS;
    for (const row of db.query("SELECT * FROM entries WHERE seq <= ?1 ORDER BY seq ASC").iterate(seq) as Iterable<LedgerRow>) {
      if (checkRow(row, caseId, prev, prevHash) !== null) return false;
      prev = row.seq;
      prevHash = row.hash;
    }
    return prev === seq && prevHash === hash;
  } finally {
    db.close();
  }
}

/**
 * The entries of a source case a firing is judged over. With the firing's record (`judged`): exactly that chain-verified prefix, which must not be later than the
 * firing or than the entry the source wrote to say it was followed. A firing with no record (an older one): the entries as of its time. A string says why the record
 * does not hold. `after` picks the publication the older rule always keeps in sight.
 */
function judgedEntries(sourceDir: string, source: string, entries: readonly Entry[], fired: Record<string, unknown>, ts: string, next: string, after: (es: readonly Entry[]) => Entry | null): readonly Entry[] | string {
  const judged = fired.judged;
  if (judged === undefined) {
    const pub = after(entries);
    return entries.filter((e) => (pub !== null && e.seq <= pub.seq) || e.ts <= ts);
  }
  if (!isObj(judged) || typeof judged.seq !== "number" || typeof judged.hash !== "string" || !prefixHolds(join(sourceDir, "ledger.sqlite"), source, judged.seq, judged.hash)) return `what it judged is not in ${source}'s ledger`;
  const at = judged.seq;
  const followed = entries.find((e) => e.type === "trigger.followed" && isObj(e.payload) && (e.payload as Record<string, unknown>).id === fired.id && (e.payload as Record<string, unknown>).next === next);
  if ((followed !== undefined && followed.seq <= at) || entries.some((e) => e.seq === at && e.ts > ts)) return `what it judged is later than the firing in ${source}'s ledger`;
  return entries.filter((e) => e.seq <= at);
}

/** What is wrong with the failed-validation mark a firing carries against the one the ledger makes, or null. */
function markProblem(got: unknown, want: PublicationStanding["mark"]): string | null {
  if (want === null) return got === undefined ? null : "carries a mark of a failed validation, and the ledger makes none";
  return got !== undefined && canonical(got as Json) === canonical(want as unknown as Json) ? null : `does not carry the mark the ledger makes (${markWords(want)})`;
}

// ---------- triggers (slice 20) ----------
export interface TriggerReport { ok: boolean; checked: boolean; id: string | null; previous: string | null; previous_status: "none" | "matches" | "not_loaded"; problems: string[]; warnings: string[]; /** Slice 21: register facts the check could not reach (the store or the source case not loaded here); a failure under `strict`. */ not_checked: string[]; /** Slice 21: lines about a register event firing. */ register_lines: string[] }

/**
 * The trigger firing of a case, recomputed from its own ledger and, when it is beside it, the previous case's. `trigger.fired` is the engine's, once, in the first
 * commit; its id is its loop, trigger and occurrence; its time is the entry's own and not before the occurrence; a schedule's occurrence is on the calendar it
 * declares (and, once a run bound the loop version, the calendar that version declares); its mode is the case's clock's; its baseline blob hashes to the blob it
 * names and is the product its previous case published LAST, which that case (when here) really did publish and records following; and no other case here
 * holds the same firing. A previous case that is not here is not a failure. What no ledger alone proves: a rewrite of the case, its calendar and its previous
 * case together with a consistent story.
 */
export function verifyTriggers(caseDir: string, casesDir: string, setup: SetupCheck | null = null, opts: { store?: string | null; strict?: boolean } = {}): TriggerReport {
  const me = fullRows(join(caseDir, "ledger.sqlite"));
  const none: TriggerReport = { ok: true, checked: false, id: null, previous: null, previous_status: "none", problems: [], warnings: [], not_checked: [], register_lines: [] };
  const firedRows = me.rows.filter((r) => r.type === "trigger.fired");
  if (firedRows.length === 0) return none;
  const problems: string[] = [];
  const row = firedRows[0]!;
  const name = `trigger.fired (entry ${row.seq})`;
  if (firedRows.length > 1) problems.push(`the case records its firing twice (entries ${firedRows.map((r) => r.seq).join(", ")})`);
  const p = isObj(row.payload) ? row.payload : {};
  if (!isFired(row.payload)) problems.push(`${name} is malformed: it does not have the shape of a firing`);
  if (!["schedule", "event", "manual"].includes(String(p.kind))) problems.push(`${name}: unknown kind ${JSON.stringify(p.kind)}`);
  if (!["sim", "wall"].includes(String(p.mode))) problems.push(`${name}: unknown mode ${JSON.stringify(p.mode)}`);
  const str = (k: string): string => (typeof p[k] === "string" ? (p[k] as string) : "");
  if (row.actor?.kind !== "system") problems.push(`${name} was not written by the workbench`);
  const before = me.rows.filter((r) => r.seq < row.seq);
  if (before.length === 0 || before[0]!.type !== "case.created" || before.some((r) => !FIRST_COMMIT.has(r.type))) problems.push(`${name} is not in the case's first commit`);
  const occurrence = str("occurrence"), at = str("at");
  if (str("id") !== `${str("loop")}/${str("trigger")}/${occurrence}`) problems.push(`${name}: its id is not ${str("loop")}/${str("trigger")}/${occurrence}`);
  if (at !== row.ts) problems.push(`${name}: its time ${at} is not the entry's own time ${row.ts}`);
  // an event's occurrence is the item's key, never an instant: only a schedule's and a manual trigger's is one to compare the time with
  else if (occurrence !== "" && p.kind !== "event" && at < occurrence) problems.push(`${name}: its time ${at} is before the occurrence ${occurrence}`);
  if (p.kind !== "event" && occurrence !== "" && !isInstant(occurrence)) problems.push(`${name}: the occurrence ${occurrence} of a ${String(p.kind)} firing is not an instant`);
  if (p.kind !== "schedule" && p.oncalendar !== null) problems.push(`${name}: a ${String(p.kind)} firing names a calendar`);
  const sim = me.rows.some((r) => r.type === "clock.bound");
  if (p.mode === "wall" && sim) problems.push(`${name} says it ran on wall time, and the case is bound to a simulated clock`);
  if (p.mode === "sim" && !sim) problems.push(`${name} says it ran on a simulated clock, and the case is not bound to one`);
  if (p.mode === "sim" && setup !== null && !setup.synthetic) problems.push("a simulated clock exists only in a synthetic setup, and this setup is not one");
  if (p.kind === "schedule") {
    const cal = typeof p.oncalendar === "string" ? p.oncalendar : null;
    if (cal === null || !occurrences(cal, new Date(Date.parse(occurrence) - 1).toISOString(), occurrence).includes(occurrence)) problems.push(`${name}: occurrence ${occurrence} is not on the declared calendar (${cal ?? "none"})`);
    const bound = me.rows.find((r) => r.type === "loop.bound");
    if (bound !== undefined && isObj(bound.payload)) {
      const bytes = blobOf(caseDir, bound.payload.lock);
      const lock = bytes === null ? null : parseJson(new TextDecoder().decode(bytes))?.value;
      const decls = isObj(lock) && Array.isArray(lock.triggers) ? (lock.triggers as unknown[]) : [];
      const d = decls.find((x) => isObj(x) && x.id === p.trigger);
      const declared = isObj(d) && isObj(d.schedule) && typeof d.schedule.oncalendar === "string" ? d.schedule.oncalendar : null;
      if (declared === null) problems.push(`${name}: the loop version the case bound declares no schedule trigger ${str("trigger")}`);
      else if (declared !== cal) problems.push(`${name}: the loop version the case bound declares the calendar ${declared}, not ${cal ?? "none"}`);
    }
  }
  const prev = isObj(p.previous) && typeof p.previous.case === "string" && typeof p.previous.product_hash === "string" ? { case: p.previous.case, hash: p.previous.product_hash } : null;
  if (isObj(p.baseline)) {
    if (new BlobStore(join(caseDir, "blobs")).check(String(p.baseline.blob)) !== "ok") problems.push(`${name}: the baseline blob is missing or does not hash to the blob it names`);
    if (prev === null) problems.push(`${name} binds a baseline and names no previous case`);
    else if (p.baseline.blob !== prev.hash) problems.push(`${name}: the baseline is not the product its previous case published (${prev.case})`);
  }
  for (const r of me.rows) {
    if (r.type === "trigger.followed" && !isFollowed(r.payload)) problems.push(`trigger.followed (entry ${r.seq}) is malformed`);
    if (r.type === "trigger.skipped" && !isSkipped(r.payload)) problems.push(`trigger.skipped (entry ${r.seq}) is malformed`);
  }
  let previous_status: TriggerReport["previous_status"] = "none";
  if (prev !== null) {
    const path = CHILD_ID.test(prev.case) ? join(casesDir, prev.case, "ledger.sqlite") : "";
    if (path === "" || !existsSync(path)) previous_status = "not_loaded";
    else {
      previous_status = "matches";
      let other: ReturnType<typeof fullRows> | null = null;
      try { other = fullRows(path); } catch { problems.push(`${name}: ${prev.case} cannot be read`); }
      if (other !== null) {
        const published = other.rows.filter((r) => r.type === "product.published" && isObj(r.payload)).map((r) => String((r.payload as Record<string, unknown>).draft_hash));
        if (!published.includes(prev.hash)) problems.push(`${name}: ${prev.case} published no product with hash ${prev.hash.slice(0, 8)}`);
        else if (published.at(-1) !== prev.hash) problems.push(`${name}: the product ${prev.hash.slice(0, 8)} is not the last product ${prev.case} published`);
        // a firing made from a publication that was held then, or without (or with an invented) mark of a failed validation resumed past
        const entries = entriesOf(path);
        const source = join(casesDir, prev.case);
        const last = (es: readonly Entry[]): Entry | null => es.findLast((e) => e.type === "product.published" && isObj(e.payload) && (e.payload as Record<string, unknown>).draft_hash === prev.hash) ?? null;
        const seen = judgedEntries(source, prev.case, entries, p, row.ts, me.case, last);
        if (typeof seen === "string") problems.push(`${name}: ${seen}`);
        else if (last(entries) !== null) {
          const from = last(seen);
          if (from === null) problems.push(`${name}: what it judged holds no such publication of ${prev.case}`);
          else {
            const standing = publicationStanding(seen, from, lockTextIn(source));
            if (standing.hold !== null) problems.push(`${name}: it was fired from ${prev.case} ${whileWords(standing.hold)}`);
            else { const bad = markProblem(p.failed_validation, standing.mark); if (bad !== null) problems.push(`${name} ${bad}`); }
          }
        }
        if (!other.rows.some((r) => r.type === "trigger.followed" && isObj(r.payload) && r.payload.id === p.id && r.payload.next === me.case)) problems.push(`${name}: ${prev.case} does not record that it was followed by this case`);
      }
    }
  }
  if (prev === null && p.register === undefined && (p.failed_validation !== undefined || p.judged !== undefined)) problems.push(`${name} records a judgement of a publication, and is made from none`);
  if (p.failed_validation !== undefined && p.judged === undefined) problems.push(`${name} carries the mark of a failed validation and does not record what it judged`);
  // slice 21: a firing a register event made, recomputed from the register store and the case that wrote the entry
  const not_checked: string[] = [];
  const register_lines: string[] = [];
  if (p.register !== undefined && isFired(row.payload)) {
    const prevCase = prev;
    if (prevCase !== null || p.baseline !== null) problems.push(`${name}: a register firing names no previous case and binds no baseline`);
    firedRegister(me, row, casesDir, opts.store ?? null, problems, not_checked, register_lines);
    // once a run bound the loop version, its lock must declare the trigger that fired as an event of this reason's subject (a forged firing cannot name another loop's trigger)
    const lockRow = me.rows.find((r) => r.type === "loop.bound");
    if (lockRow !== undefined && isObj(lockRow.payload) && isFiredRegister(p.register)) {
      const bytes = blobOf(caseDir, lockRow.payload.lock);
      const lock = bytes === null ? null : parseJson(new TextDecoder().decode(bytes))?.value;
      const decls = isObj(lock) && Array.isArray(lock.triggers) ? (lock.triggers as unknown[]) : [];
      const d = decls.find((x) => isObj(x) && x.id === p.trigger && typeof x.event === "string");
      const want = `register.${p.register.reason}`;
      if (d === undefined) problems.push(`${name}: the loop version the case bound declares no event trigger ${str("trigger")}`);
      else if ((d as { event: string }).event !== want) problems.push(`${name}: the loop version the case bound declares the event ${(d as { event: string }).event} for trigger ${str("trigger")}, not ${want}`);
    }
    if (opts.strict === true && not_checked.length > 0) problems.push(`${not_checked.length} register fact(s) of this firing not checked: the register store or the source case is not loaded (--strict)`);
  }
  // the same firing in two loaded cases
  if (existsSync(casesDir)) {
    for (const name2 of readdirSync(casesDir).filter((n) => CHILD_ID.test(n) && n !== me.case && n !== basename(resolve(caseDir))).sort()) {
      const path = join(casesDir, name2, "ledger.sqlite");
      if (!existsSync(path)) continue;
      try {
        const there = fullRows(path).rows;
        if (there.some((r) => r.type === "trigger.fired" && isObj(r.payload) && r.payload.id === p.id)) problems.push(`${str("id")} is fired in ${name2} too`);
        // slice 21: one register occurrence fires once, whatever the loop or trigger it was fired under
        else if (isObj(p.register) && there.some((r) => r.type === "trigger.fired" && isObj(r.payload) && isObj(r.payload.register) && r.payload.occurrence === p.occurrence)) problems.push(`the occurrence ${str("occurrence")} is fired in ${name2} too`);
      } catch { /* an unreadable sibling is that case's own report */ }
    }
  }
  return { ok: problems.length === 0, checked: true, id: str("id"), previous: prev?.case ?? null, previous_status, problems, warnings: [], not_checked, register_lines };
}
export function triggerLines(r: TriggerReport): string[] {
  if (!r.checked) return [];
  const what = r.previous === null ? "no previous case" : r.previous_status === "not_loaded" ? `${r.previous} not available here, its ledger not checked` : `${r.previous} matches`;
  return [`trigger ${r.id}: ${what}`, ...r.register_lines, ...r.problems.map((x) => `trigger BROKEN: ${x}`)];
}

/**
 * What a firing by a register event claims, recomputed (slice 21). From the register store, when it is loaded: the entry it names exists at that version, was written by
 * the case its `reopens` link names, is about the subject it carries, and, for an `expiry`, was the version standing at the firing with its expiry at or before it
 * (nothing later decided by then); for a `claim`, was an open POA&M item with nothing decided after it. From the source case, when it is loaded: it holds the settled
 * entry and records it was reopened by this case. A claim's claimant is the person who asked for the case. A fact whose store or case is not here is NOT CHECKED
 * (a failure under strict). What no ledger alone proves: that the source case or the store says today what it said then.
 */
function firedRegister(me: { case: string; rows: FullRow[] }, row: FullRow, casesDir: string, storeDir: string | null, problems: string[], notChecked: string[], lines: string[]): void {
  const reg = (row.payload as Record<string, unknown>).register;
  if (!isFiredRegister(reg)) return;
  const fired = row.payload as unknown as { id: string; at: string; occurrence: string };
  const id = `${reg.register}/${reg.key}/${reg.n}`;
  const say = (why: string): void => { problems.push(`register ${id}: ${why}`); };
  const before = problems.length;
  if (fired.occurrence !== registerOccurrence(reg.register, reg.key, reg.n, reg.reason)) say("the occurrence is not the entry and the reason");
  const created = me.rows.find((r) => r.type === "case.created");
  const asked = isObj(created?.payload) ? (created!.payload as Record<string, unknown>).requested_by : undefined;
  if (reg.reason === "claim" && canonical((reg.claimed_by ?? null) as unknown as Json) !== canonical((asked ?? null) as unknown as Json)) say("claimed_by is not the person who asked for this case");
  if (reg.reason === "expiry" && asked !== undefined) say("an expiry firing is asked for by no one, and this case names a requester");
  let store: Entry[] | null = null;
  if (storeDir !== null && existsSync(join(storeDir, "ledger.sqlite"))) { try { store = entriesOf(join(storeDir, "ledger.sqlite")); } catch { say("the register store cannot be read"); } }
  let via = "";
  if (store !== null) {
    const versions = foldRegister(store).byKey[`${reg.register}/${reg.key}`] ?? [];
    const entry = versions.find((v) => v.n === reg.n);
    if (entry === undefined) say(`the firing names ${id}, which the register store does not hold`);
    else {
      const sourceDir = join(casesDir, entry.source.case);
      if (CHILD_ID.test(entry.source.case) && existsSync(join(sourceDir, "ledger.sqlite"))) {
        try {
          const entries = entriesOf(join(sourceDir, "ledger.sqlite"));
          const fired_ = row.payload as Record<string, unknown>;
          const seen = judgedEntries(sourceDir, entry.source.case, entries, fired_, row.ts, me.case, (es) => publicationOfRequest(es, entry.source.seq));
          if (typeof seen === "string") say(`the firing: ${seen}`);
          else {
            const standing = requestStanding(seen, entry.source.seq, lockTextIn(sourceDir));
            const bad = standing.hold !== null ? `was fired from ${entry.source.case} ${whileWords(standing.hold)}` : markProblem((row.payload as Record<string, unknown>).failed_validation, standing.mark);
            if (bad !== null) say(`the firing ${bad}`);
          }
        } catch { /* an unreadable source case is said below */ }
      }
      if (entry.source.case !== reg.source_case) say(`the firing reopens ${reg.source_case}, and the entry was written by ${entry.source.case}`);
      if (canonical({ control: entry.body.subject.control, entities: [...entry.body.subject.entities].sort() } as unknown as Json) !== canonical({ control: reg.subject.control, entities: [...reg.subject.entities].sort() } as unknown as Json)) say("its subject is not the entry's");
      // what stood at the firing: the versions decided by then, not this case's own (what this case decides follows its firing, even in a simulated clock that has not moved)
      const stood = versions.filter((v) => v.body.at <= fired.at && v.source.case !== me.case);
      const latest = stood.at(-1);
      const base = stood.length === 0 ? null : baseOf(stood, stood.length - 1);
      if (entry.body.at > fired.at) say("the entry was decided after the firing");
      else if (reg.reason === "claim" && (base === null || base.op !== "open")) say(`${reg.key} is not an open item at the firing`);
      else if (latest !== undefined && (reg.reason === "claim" ? latest.n !== reg.n : base === null || base.n !== reg.n) && latest.n > reg.n) say(`${id} was superseded: version ${stood.find((v) => v.n > reg.n)!.n} stood at the firing`);
      else if (reg.reason === "expiry") {
        if (base === null || base.n !== reg.n || (base.op !== "grant" && base.op !== "renew" && base.op !== "open")) say("it is not the standing grant, renewal or opening of its key at the firing");
        else if (base.body.expiry === null || base.body.expiry > fired.at) say(`its expiry ${String(base.body.expiry)} is after the firing at ${fired.at}`);
      }
    }
    via = "the register store";
  } else {
    // no store: the case that wrote the entry still has to hold it, settled; and a claim is held to the snapshot this case was bound to
    const srcPath = CHILD_ID.test(reg.source_case) ? join(casesDir, reg.source_case, "ledger.sqlite") : "";
    if (srcPath !== "" && existsSync(srcPath)) {
      const src = fullRows(srcPath).rows;
      if (!src.some((r) => r.type === "register.settled" && isObj(r.payload) && r.payload.entry === id)) say(`${reg.source_case} holds no settled entry ${id}`);
    }
    const bound = me.rows.find((r) => r.type === "register.bound");
    if (reg.reason === "claim" && bound !== undefined && isObj(bound.payload)) {
      const bytes = blobOf(join(casesDir, me.case), bound.payload.blob);
      const parsed = bytes === null ? null : parseJson(new TextDecoder().decode(bytes))?.value;
      const entries = isObj(parsed) && Array.isArray(parsed.entries) ? (parsed.entries as unknown[]) : [];
      if (!entries.some((x) => isObj(x) && x.register === "poam" && x.key === reg.key && (x.op === "open" || x.op === "reject"))) say("the key is not an open item of the case's bound snapshot");
      else via = "the case's bound snapshot";
    } else {
      notChecked.push(id);
      lines.push(`register ${id}: ${reg.reason} firing; the register store is not loaded here, so NOT CHECKED`);
    }
  }
  // the case that wrote the entry records that this one reopens it
  const srcPath = CHILD_ID.test(reg.source_case) ? join(casesDir, reg.source_case, "ledger.sqlite") : "";
  if (srcPath !== "" && existsSync(srcPath) && reg.source_case !== me.case) {
    const src = fullRows(srcPath).rows;
    if (!src.some((r) => r.type === "trigger.followed" && isObj(r.payload) && r.payload.id === fired.id && r.payload.next === me.case && r.payload.edge === "reopens")) say(`${reg.source_case} does not record that it was reopened by this case`);
  }
  if (problems.length === before && via !== "") lines.push(`register ${id}: ${reg.reason} firing matches ${via}`);
}

// ---------- standing budgets (slice 20) ----------
export interface StandingReport { ok: boolean; checked: boolean; lines: string[]; problems: string[]; warnings: string[] }
/** What a plan commit holds besides the acceptance: its lanes, its gate, its sign-off and a grant or a draw. Anything else between plan.accepted and a standing entry is another commit. */
const PLAN_COMMIT: ReadonlySet<string> = new Set(["plan.accepted", "lane.created", "gate.passed", "gate.signed", "decision.recorded", "standing.drew", "standing.granted"]);
const MAX_USES = 52, MAX_DAYS = 400, DAY = 86_400_000;

/**
 * The standing budgets of a case, recomputed from its own ledger and, when they are beside it, the other side's. A grant: a person's, in the commit of the
 * plan.accepted it names, of a case a trigger fired, for that trigger, with 1 to 52 uses and an end after its time and within 400 days. A binding: the engine's, in
 * the first commit, its terms hash to the grant it names (and, when the grant's case is here, are that grant's, which was not revoked or expired then). A draw: a
 * person's, in the commit of its plan.accepted, naming the bound grant, each amount at most the grant's per step on a step of a pivot the grant names, equal to
 * that acceptance's budget, before the end and any revocation, within the uses; its mirror in the grant's ledger (when both are here) names the same draw and
 * entry. Settled draws never exceed the uses, and each names a draw that is really there. What no ledger alone proves: a rewrite of the grant and its draws
 * together with a consistent story; the per-step maximum (the configuration's `limits.standing_step_max`, not in a ledger); and a draw whose grantor's case is
 * not here (it is judged on the terms bound at fire time, and its mirror is checked when that case is).
 */
export function verifyStanding(caseDir: string, casesDir: string): StandingReport {
  const me = fullRows(join(caseDir, "ledger.sqlite"));
  const mine = me.rows.filter((r) => r.type.startsWith("standing."));
  const none: StandingReport = { ok: true, checked: false, lines: [], problems: [], warnings: [] };
  if (mine.length === 0) return none;
  const problems: string[] = [];
  const warnings: string[] = [];
  const lines: string[] = [];
  const load = (id: string): ReturnType<typeof fullRows> | null => {
    if (!CHILD_ID.test(id) || id === me.case) return null;
    const path = join(casesDir, id, "ledger.sqlite");
    if (!existsSync(path)) return null;
    try { return fullRows(path); } catch { problems.push(`${id} cannot be read`); return null; }
  };
  const person = (r: FullRow): boolean => r.actor?.kind === "human";
  const hashOf = (g: Record<string, unknown>): string => sha256Hex(canonical({ id: g.id, loop: g.loop, trigger: g.trigger, steps: g.steps, per_step: g.per_step, total: g.total, uses: g.uses, until: g.until, plan_seq: g.plan_seq } as unknown as Json));
  const sameCommit = (a: number, b: number): boolean => me.rows.filter((r) => r.seq >= a && r.seq <= b).every((r) => PLAN_COMMIT.has(r.type));
  const fired = me.rows.find((r) => r.type === "trigger.fired" && isObj(r.payload));
  const firedP = fired !== undefined && isObj(fired.payload) ? fired.payload : null;
  const planOf = (id: string): { steps: { id: string; pivot: string; free: boolean }[] } | null => {
    const prop = me.rows.findLast((r) => r.type === "plan.proposed" && isObj(r.payload) && isObj(r.payload.plan) && r.payload.plan.id === id);
    const plan = prop !== undefined && isObj(prop.payload) ? prop.payload.plan : null;
    return isObj(plan) && Array.isArray(plan.steps) ? { steps: (plan.steps as unknown[]).filter(isObj).map((s) => ({ id: String(s.id), pivot: String(s.pivot), free: s.free === true })) } : null;
  };
  const accepted = (plan: string, before: number): FullRow | undefined => me.rows.findLast((r) => r.seq < before && r.type === "plan.accepted" && isObj(r.payload) && r.payload.plan === plan);

  // ----- grants this case made
  for (const g of mine.filter((r) => r.type === "standing.granted")) {
    const p = isObj(g.payload) ? g.payload : {};
    const name = `standing.granted (entry ${g.seq})`;
    const id = String(p.id);
    if (!person(g)) problems.push(`${name} was not written by a person`);
    const planId = id.slice(id.indexOf("/") + 1);
    if (id !== `${me.case}/${planId}`) problems.push(`${name}: its id is not ${me.case}/<plan>`);
    const acc = typeof p.plan_seq === "number" ? me.rows.find((r) => r.seq === p.plan_seq) : undefined;
    if (acc === undefined || acc.type !== "plan.accepted" || !isObj(acc.payload) || acc.payload.plan !== planId) problems.push(`${name}: it names no plan.accepted of plan ${planId} (entry ${String(p.plan_seq)})`);
    else {
      if (acc.actor?.kind !== "human" || g.actor?.id !== acc.actor.id) problems.push(`${name}: it is not by the person who accepted the plan`);
      if (!sameCommit(acc.seq, g.seq)) problems.push(`${name} is not in the commit of the plan.accepted it names`);
    }
    if (firedP === null) problems.push(`${name}: this case was not fired by a trigger`);
    else if (firedP.loop !== p.loop || firedP.trigger !== p.trigger) problems.push(`${name}: it is for ${String(p.loop)}/${String(p.trigger)}, not the trigger that fired this case`);
    const uses = p.uses, until = Date.parse(String(p.until)), at = Date.parse(g.ts);
    if (typeof uses !== "number" || !Number.isInteger(uses) || uses < 1 || uses > MAX_USES) problems.push(`${name}: ${String(uses)} uses is outside 1 to ${MAX_USES}`);
    if (typeof p.per_step !== "number" || !(p.per_step > 0)) problems.push(`${name}: its amount per step is not above zero`);
    if (typeof p.total !== "number" || !Number.isFinite(p.total) || !(p.total > 0)) problems.push(`${name}: it has no total amount above zero`);
    else if (typeof p.per_step === "number" && p.total < p.per_step) problems.push(`${name}: its total ${p.total} is below its amount per step ${p.per_step}`);
    if (Number.isNaN(until) || until <= at) problems.push(`${name}: it does not end after it was granted`);
    else if (until > at + MAX_DAYS * DAY) problems.push(`${name}: it lasts more than ${MAX_DAYS} days`);
    const settled = mine.filter((r) => r.type === "standing.settled" && isObj(r.payload) && r.payload.id === id);
    const revoked = mine.find((r) => r.type === "standing.revoked" && isObj(r.payload) && r.payload.id === id);
    if (revoked !== undefined && !person(revoked)) problems.push(`standing.revoked (entry ${revoked.seq}) was not written by a person`);
    if (typeof uses === "number" && settled.length > uses) problems.push(`${id}: ${settled.length} draws are settled against ${uses} uses`);
    const keys = settled.map((r) => `${String((r.payload as Record<string, unknown>).case)}/${String((r.payload as Record<string, unknown>).plan)}`);
    if (new Set(keys).size !== keys.length) problems.push(`${id}: a draw is settled twice`);
    for (const s of settled) {
      const sp = s.payload as Record<string, unknown>;
      if (s.actor?.kind !== "system") problems.push(`standing.settled (entry ${s.seq}) was not written by the workbench`);
      const other = load(String(sp.case));
      if (other === null) continue;
      const head = isObj(sp.head) ? sp.head : {};
      const d = other.rows.find((r) => r.seq === head.seq && r.type === "standing.drew");
      if (d === undefined || d.hash !== head.hash) problems.push(`${id}: the draw settled from ${String(sp.case)} (entry ${String(head.seq)}) is not in that case's ledger`);
      else if (!isObj(d.payload) || !isObj(d.payload.grant) || d.payload.grant.id !== id || d.payload.grant.case !== me.case || d.payload.plan !== sp.plan) problems.push(`${id}: ${String(sp.case)} drew on another grant or plan than the one settled`);
      else if (Object.values(d.payload.steps as Record<string, number>).reduce((a, b) => a + b, 0) !== sp.amount) problems.push(`${id}: the settled amount ${String(sp.amount)} is not what ${String(sp.case)} drew`);
      if (revoked !== undefined && d !== undefined && d.ts >= revoked.ts) problems.push(`${id}: ${String(sp.case)} drew at or after the grant was revoked`);
    }
    // the whole of what was drawn: every settled draw and every draw a loaded case records for this grant (a draw counted once), never above the total
    if (typeof p.total === "number") {
      const drawn = new Map<string, number>();
      for (const s of settled) { const sp = s.payload as Record<string, unknown>; if (typeof sp.amount === "number") drawn.set(`${String(sp.case)}/${String(sp.plan)}`, sp.amount); }
      if (existsSync(casesDir)) {
        for (const cid of readdirSync(casesDir).filter((n) => CHILD_ID.test(n) && n !== me.case).sort()) {
          let rows: FullRow[] = [];
          try { rows = fullRows(join(casesDir, cid, "ledger.sqlite")).rows; } catch { /* an unreadable sibling is that case's own report */ }
          for (const d of rows) {
            if (d.type !== "standing.drew" || !isObj(d.payload) || !isObj(d.payload.grant) || d.payload.grant.id !== id || d.payload.grant.case !== me.case || !isObj(d.payload.steps)) continue;
            drawn.set(`${cid}/${String(d.payload.plan)}`, Object.values(d.payload.steps as Record<string, number>).reduce((a, b) => a + b, 0));
          }
        }
      }
      const sum = [...drawn.values()].reduce((a, b) => a + b, 0);
      if (sum > p.total) problems.push(`${id}: its draws add up to ${sum}, above the grant's total of ${p.total}`);
    }
    lines.push(`standing ${id}: ${settled.length} of ${String(uses)} uses ${revoked !== undefined ? "revoked" : "open"}`);
  }
  for (const s of mine.filter((r) => r.type === "standing.settled")) {
    const id = isObj(s.payload) ? String(s.payload.id) : "";
    if (!mine.some((g) => g.type === "standing.granted" && isObj(g.payload) && g.payload.id === id)) problems.push(`standing.settled (entry ${s.seq}) names a grant this case did not make`);
  }

  // ----- the binding and the draws of this case
  const bound = mine.find((r) => r.type === "standing.bound");
  const boundP = bound !== undefined && isObj(bound.payload) ? bound.payload : null;
  if (bound !== undefined && boundP !== null) {
    const name = `standing.bound (entry ${bound.seq})`;
    if (bound.actor?.kind !== "system") problems.push(`${name} was not written by the workbench`);
    const before = me.rows.filter((r) => r.seq < bound.seq);
    if (fired === undefined || before.length === 0 || before[0]!.type !== "case.created" || before.some((r) => !FIRST_COMMIT.has(r.type))) problems.push(`${name} is not in the case's first commit, with the trigger that fired it`);
    const grant = isObj(boundP.grant) ? boundP.grant : {};
    const terms = isObj(boundP.terms) ? boundP.terms : {};
    if (hashOf(terms) !== grant.hash) problems.push(`${name}: its terms do not hash to the grant it names`);
    if (firedP !== null && (terms.loop !== firedP.loop || terms.trigger !== firedP.trigger)) problems.push(`${name}: the grant is for ${String(terms.loop)}/${String(terms.trigger)}, not the trigger that fired this case`);
    const other = load(String(grant.case));
    if (other !== null) {
      const g = other.rows.find((r) => r.type === "standing.granted" && isObj(r.payload) && r.payload.id === grant.id);
      if (g === undefined) problems.push(`${name}: ${String(grant.case)} holds no standing budget ${String(grant.id)}`);
      else {
        if (!isObj(g.payload) || hashOf(g.payload) !== grant.hash) problems.push(`${name}: the grant in ${String(grant.case)} is not the one bound (its hash differs)`);
        const rv = other.rows.find((r) => r.type === "standing.revoked" && isObj(r.payload) && r.payload.id === grant.id);
        if (rv !== undefined && rv.ts <= bound.ts) problems.push(`${name}: the grant was revoked before it was bound`);
        if (fired !== undefined && isObj(g.payload) && String(g.payload.until) <= String(firedP?.occurrence ?? "")) problems.push(`${name}: the grant had ended at the occurrence`);
      }
    }
    const grantRevoked = other?.rows.find((r) => r.type === "standing.revoked" && isObj(r.payload) && r.payload.id === grant.id) ?? null;
    for (const d of mine.filter((r) => r.type === "standing.drew")) {
      const p = isObj(d.payload) ? d.payload : {};
      const dn = `standing.drew (entry ${d.seq})`;
      if (!person(d)) problems.push(`${dn} was not written by a person`);
      const dg = isObj(p.grant) ? p.grant : {};
      if (dg.id !== grant.id || dg.case !== grant.case || dg.hash !== grant.hash) problems.push(`${dn}: it draws on a grant this case was not bound to`);
      const acc = accepted(String(p.plan), d.seq);
      const steps = isObj(p.steps) ? (p.steps as Record<string, number>) : {};
      if (acc === undefined) problems.push(`${dn}: it names no plan.accepted of plan ${String(p.plan)}`);
      else {
        if (!sameCommit(acc.seq, d.seq)) problems.push(`${dn} is not in the commit of its plan.accepted`);
        if (acc.actor?.kind !== "human" || d.actor?.id !== acc.actor.id) problems.push(`${dn}: it is not by the person who accepted the plan`);
        const budgets = isObj(acc.payload) && isObj(acc.payload.budgets) ? (acc.payload.budgets as Record<string, number>) : {};
        for (const [step, amount] of Object.entries(steps)) if (budgets[step] !== amount) problems.push(`${dn}: step ${step} drew ${amount} and the plan was accepted with ${String(budgets[step] ?? "no budget")}`);
        const acceptedSteps = isObj(acc.payload) && Array.isArray(acc.payload.steps) ? (acc.payload.steps as string[]) : [];
        for (const step of Object.keys(steps)) if (!acceptedSteps.includes(step)) problems.push(`${dn}: step ${step} was not an accepted step`);
      }
      const plan = planOf(String(p.plan));
      for (const [step, amount] of Object.entries(steps)) {
        if (typeof terms.per_step === "number" && amount > terms.per_step) problems.push(`${dn}: step ${step} drew ${amount}, above the grant's ${terms.per_step} per step`);
        const ps = plan?.steps.find((s) => s.id === step);
        if (plan !== null && (ps === undefined || ps.free || !Array.isArray(terms.steps) || !terms.steps.includes(ps.pivot))) problems.push(`${dn}: step ${step} is not a costly step of a pivot the grant names`);
      }
      const amount = Object.values(steps).reduce((a, b) => a + b, 0);
      if (typeof terms.total !== "number" || !(terms.total > 0)) problems.push(`${dn}: the grant it was bound to has no total amount`);
      else if (amount > terms.total) problems.push(`${dn}: it draws ${amount}, above the grant's total of ${terms.total}`);
      if (typeof terms.until === "string" && d.ts >= terms.until) problems.push(`${dn}: the grant had ended at ${terms.until}`);
      if (grantRevoked !== null && d.ts >= grantRevoked.ts) problems.push(`${dn}: the grant was revoked at or before this draw`);
      if (typeof terms.uses === "number" && typeof p.uses_after === "number" && p.uses_after > terms.uses) problems.push(`${dn}: it is use ${String(p.uses_after)} of a grant of ${terms.uses}`);
      if (other !== null) {
        const s = other.rows.find((r) => r.type === "standing.settled" && isObj(r.payload) && r.payload.id === grant.id && r.payload.case === me.case && r.payload.plan === p.plan);
        if (s === undefined) warnings.push(`${dn}: ${String(grant.case)} has not yet settled this draw`);
        else if (!isObj(s.payload) || !isObj(s.payload.head) || s.payload.head.seq !== d.seq || s.payload.head.hash !== d.hash) problems.push(`${dn}: the mirror in ${String(grant.case)} names another entry`);
      }
      lines.push(`standing ${String(grant.id)}: drawn by this case, use ${String(p.uses_after)} of ${String(terms.uses)} ${other === null ? `(${String(grant.case)} not available here, its ledger not checked)` : "matches"}`);
    }
  } else {
    for (const d of mine.filter((r) => r.type === "standing.drew")) problems.push(`standing.drew (entry ${d.seq}) draws on a grant this case was never bound to`);
  }
  return { ok: problems.length === 0, checked: true, lines: [...lines, ...problems.map((x) => `standing BROKEN: ${x}`)], problems, warnings };
}
export const standingLines = (r: StandingReport): string[] => (r.checked ? r.lines : []);

// ---------- deadline clocks (slice 20) ----------
export interface DeadlineReport { ok: boolean; checked: boolean; lines: string[]; problems: string[]; warnings: string[] }

/**
 * The deadline clocks of a case, recomputed from its own ledger and the loop version its run bound (that lock names the deadlines and the handoffs a lapse fires).
 * A start is the engine's; its id is declared; a `fired` start is in the case's first commit and names the trigger.fired entry; a `signed` start names a real
 * gate.signed of that stage; its due time is that entry's time plus `within`. A met names a product of the declared kind (and variant) published at or before the due
 * time; a lapse is after the due time with no such product, and never beside a met; a lapse writes no sign-off, no product and no acceptance in its own commit, and
 * the handoffs the loop declares for it exist. What no ledger alone proves: a rewrite of the case together with its lock and a consistent story, and, before a run
 * binds a loop version, the `within` the loop really declared (that start is judged on the ledger alone).
 */
export function verifyDeadlines(caseDir: string): DeadlineReport {
  const me = fullRows(join(caseDir, "ledger.sqlite"));
  const none: DeadlineReport = { ok: true, checked: false, lines: [], problems: [], warnings: [] };
  const mine = me.rows.filter((r) => r.type.startsWith("deadline."));
  if (mine.length === 0) return none;
  const problems: string[] = [];
  const lines: string[] = [];
  const bound = me.rows.find((r) => r.type === "loop.bound" && isObj(r.payload));
  const lockBytes = bound === undefined || !isObj(bound.payload) ? null : blobOf(caseDir, bound.payload.lock);
  const lock = lockBytes === null ? null : parseJson(new TextDecoder().decode(lockBytes))?.value;
  const declared = isObj(lock) && Array.isArray(lock.deadlines) ? (lock.deadlines as unknown[]).filter(isObj) : null;
  const lapseHandoffs = isObj(lock) && Array.isArray(lock.deadline_handoffs) ? (lock.deadline_handoffs as unknown[]).filter(isObj) : [];
  const firedRow = me.rows.find((r) => r.type === "trigger.fired");
  const publishedBy = (decl: Record<string, unknown> | undefined, due: string): { draft_hash: string; ts: string }[] => {
    if (decl === undefined || !isObj(decl.product)) return [];
    const out: { draft_hash: string; ts: string }[] = [];
    for (const r of me.rows) {
      if (r.type !== "product.published" || !isObj(r.payload)) continue;
      const rp = r.payload;
      const draft = me.rows.findLast((d) => d.seq < r.seq && d.type === "draft.revised" && isObj(d.payload) && isObj(d.payload.draft) && d.payload.draft.hash === rp.draft_hash);
      const product = draft !== undefined && isObj(draft.payload) && isObj(draft.payload.draft) && isObj(draft.payload.draft.product) ? draft.payload.draft.product : null;
      if (product === null) continue;
      const kind = typeof product.kind === "string" && (PRODUCT_KINDS as readonly string[]).includes(product.kind) ? product.kind : "assessment";
      if (kind !== decl.product.kind) continue;
      if (typeof decl.product.variant === "string" && product.variant !== decl.product.variant) continue;
      out.push({ draft_hash: String(r.payload.draft_hash), ts: r.ts });
    }
    return out.filter((x) => x.ts <= due || due === "");
  };
  const states = new Map<string, { met: FullRow | undefined; lapsed: FullRow | undefined; due: string }>();
  for (const st of mine.filter((r) => r.type === "deadline.started")) {
    const p = isObj(st.payload) ? st.payload : {};
    const id = String(p.id);
    const name = `deadline.started (entry ${st.seq})`;
    const by = isObj(p.started_by) ? p.started_by : {};
    if (st.actor?.kind !== "system") problems.push(`${name} was not written by the workbench`);
    if (mine.filter((r) => r.type === "deadline.started" && isObj(r.payload) && r.payload.id === id).length > 1 && st.seq !== mine.find((r) => r.type === "deadline.started" && isObj(r.payload) && r.payload.id === id)!.seq) problems.push(`${name}: deadline ${id} starts twice`);
    const decl = declared === null ? undefined : declared.find((d) => d.id === id);
    if (declared !== null && decl === undefined) problems.push(`${name}: the loop version the case bound declares no deadline ${id}`);
    let from: string | null = null;
    if (by.kind === "fired") {
      const before = me.rows.filter((r) => r.seq < st.seq);
      if (before.length === 0 || before[0]!.type !== "case.created" || before.some((r) => !FIRST_COMMIT.has(r.type))) problems.push(`${name} is not in the case's first commit`);
      const target = me.rows.find((r) => r.seq === by.seq);
      if (target === undefined || target.type !== "trigger.fired") problems.push(`${name}: it names entry ${String(by.seq)}, which is not the trigger.fired of this case`);
      else from = target.ts;
      if (decl !== undefined && decl.starts !== "fired") problems.push(`${name}: the loop declares ${id} as started by a signed gate, not by the firing`);
    } else if (by.kind === "signed") {
      const target = me.rows.find((r) => r.seq === by.seq);
      const stage = decl !== undefined && isObj(decl.starts) ? String(decl.starts.signed) : null;
      const real = target !== undefined && target.type === "gate.signed" && isObj(target.payload) && (stage === null ? true : target.payload.stage === stage);
      if (!real || target === undefined) problems.push(`${name}: it names entry ${String(by.seq)}, which is not a gate.signed of stage ${stage ?? "the declared one"}`);
      else from = target.ts;
      if (decl !== undefined && decl.starts === "fired") problems.push(`${name}: the loop declares ${id} as started by the firing, not by a signed gate`);
    } else problems.push(`${name}: it is started by a firing or a signed gate, not ${JSON.stringify(by.kind)}`);
    if (decl !== undefined && from !== null) {
      const ms = withinMs(decl.within);
      const want = ms === null ? "" : new Date(Date.parse(from) + ms).toISOString();
      if (ms === null || String(p.due) !== want) problems.push(`${name}: its due time ${String(p.due)} is not the start plus ${String(decl.within)} (${want})`);
    }
    states.set(id, { met: undefined, lapsed: undefined, due: String(p.due) });
  }
  for (const r of mine.filter((x) => x.type === "deadline.met" || x.type === "deadline.lapsed")) {
    const p = isObj(r.payload) ? r.payload : {};
    const id = String(p.id);
    const s = states.get(id);
    const name = `${r.type} (entry ${r.seq})`;
    if (r.actor?.kind !== "system") problems.push(`${name} was not written by the workbench`);
    if (s === undefined) { problems.push(`${name} names deadline ${id}, which never started`); continue; }
    const decl = declared === null ? undefined : declared.find((d) => d.id === id);
    if (r.type === "deadline.met") {
      s.met = r;
      const hits = publishedBy(decl, s.due);
      if (decl !== undefined && !hits.some((h) => h.draft_hash === p.draft_hash)) problems.push(`${name}: deadline.met names a draft no product of the declared kind was published as at or before the due time`);
      if (decl === undefined && declared === null && !me.rows.some((x) => x.type === "product.published" && isObj(x.payload) && x.payload.draft_hash === p.draft_hash && x.ts <= s.due)) problems.push(`${name}: deadline.met names a draft no product was published as at or before the due time`);
    } else {
      s.lapsed = r;
      if (p.at !== r.ts) problems.push(`${name}: its time ${String(p.at)} is not the entry's own time ${r.ts}`);
      if (!(r.ts > s.due)) problems.push(`${name}: it lapsed before its due time ${s.due}`);
      if (publishedBy(decl, s.due).length > 0 || (decl === undefined && declared === null && me.rows.some((x) => x.type === "product.published" && x.ts <= s.due))) problems.push(`${name}: it lapsed though a matching product was published at or before the due time`);
      // a lapse notifies and nothing else: no sign-off, product or acceptance rides in its own commit. A commit is one instant (the ledger reads its clock once), so
      // its entries are the rows right after the lapse that carry the lapse's own time: every one of them is looked at, however many
      for (const o of me.rows.filter((x) => x.seq > r.seq)) {
        if (o.ts !== r.ts) break;
        if (o.type === "gate.signed" || o.type === "gate.passed" || o.type === "plan.accepted" || o.type === "product.published" || o.type === "run.finished") problems.push(`${name}: a lapse signs nothing, passes no gate, publishes nothing and closes nothing; entry ${o.seq} is a ${o.type}`);
      }
      for (const h of lapseHandoffs.filter((x) => x.deadline === id)) {
        if (!me.rows.some((x) => x.type === "handoff.made" && isObj(x.payload) && typeof x.payload.id === "string" && x.payload.id === `deadline-${id}/${String(h.id)}/0`)) problems.push(`${name}: the loop declares the handoff ${String(h.id)} for this deadline, and the case never made it`);
      }
    }
  }
  for (const [id, s] of states) {
    if (s.met !== undefined && s.lapsed !== undefined) problems.push(`deadline ${id} is both met and lapsed`);
    const notified = lapseHandoffs.filter((x) => x.deadline === id && me.rows.some((r) => r.type === "handoff.made" && isObj(r.payload) && r.payload.id === `deadline-${id}/${String(x.id)}/0`)).map((x) => String(x.id));
    lines.push(`deadline ${id}: due ${s.due} ${s.met !== undefined ? "met" : s.lapsed !== undefined ? `lapsed${notified.length > 0 ? `, notified by ${notified.join(", ")}` : ""}` : "open"}`);
  }
  return { ok: problems.length === 0, checked: true, lines: [...lines, ...problems.map((x) => `deadline BROKEN: ${x}`)], problems, warnings: [] };
}
export const deadlineLines = (r: DeadlineReport): string[] => (r.checked ? r.lines : []);

// ---------- handoffs (slice 19) ----------
export type HandoffLinkStatus = "matches" | "not_loaded" | "not_its_receiver" | "not_its_sender" | "head_differs" | "product_differs" | "accepted_by_wrong_seat" | "simulated_outside_synthetic" | "accepted_by_requester" | "org_binding_forged" | "org_not_the_setups" | "mark_differs";
export interface HandoffReport { ok: boolean; links: { id: string; edge: string; direction: "out" | "in"; case: string; status: HandoffLinkStatus; note?: string }[]; warnings: string[] }
/** What verify can take from the setup the case ran in: whether it is a synthetic setup's, and the content hash of each org file it holds. Null: not available. */
export interface SetupCheck { synthetic: boolean; orgHashes: ReadonlySet<string> }
type Decided = { id: string; edge: string; other: string; status: HandoffLinkStatus; note?: string; warning?: string };

interface FullRow { seq: number; ts: string; type: string; hash: string; actor: Actor | null; payload: unknown }
function fullRows(ledgerPath: string): { case: string; rows: FullRow[] } {
  const db = new Database(ledgerPath, { readonly: true });
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    const meta = db.query("SELECT value FROM meta WHERE key = 'case_id'").get() as { value: string } | null;
    const rows = (db.query("SELECT seq, ts, type, hash, actor, payload FROM entries ORDER BY seq ASC").all() as { seq: number; ts: string; type: string; hash: string; actor: string; payload: string }[])
      .map((r) => ({ seq: r.seq, ts: r.ts, type: r.type, hash: r.hash, actor: (parseJson(r.actor)?.value ?? null) as Actor | null, payload: parseJson(r.payload)?.value ?? null }));
    return { case: meta?.value ?? "", rows };
  } finally {
    db.close();
  }
}

/**
 * The handoffs of a case, both sides. In a sender: each `handoff.made` that names a receiver in `casesDir` finds it, its first entry is the origin recorded, its
 * `handoff.received` names this handoff, this case and the same product, and a `handoff.settled` is the receiver's decision at the receiver's recorded head. In a
 * receiver: its `handoff.received` is named by a `handoff.made` of the sender (when the sender is in `casesDir`), the delivered blob hashes to the product hash, an
 * acceptance is by a seat of the rule (the seat acts as one of its kinds in the org the ledger bound, else is one of its kinds), and a simulated one is in a
 * synthetic setup only. A case at the other end that is not in `casesDir` is not_loaded and does not fail the report. Reads only.
 */
export function verifyHandoffs(caseDir: string, casesDir: string, setup: SetupCheck | null = null): HandoffReport {
  const me = fullRows(join(caseDir, "ledger.sqlite"));
  const links: HandoffReport["links"] = [];
  const warnings: string[] = [];
  const push = (id: string, edge: string, direction: "out" | "in", other: string, status: HandoffLinkStatus, note?: string): void => void links.push({ id, edge, direction, case: other, status, ...(note === undefined ? {} : { note }) });
  const load = (id: string): ReturnType<typeof fullRows> | null | "broken" => {
    if (!CHILD_ID.test(id)) return "broken";
    const path = join(casesDir, id, "ledger.sqlite");
    if (!existsSync(path)) return null;
    try { return fullRows(path); } catch { return "broken"; }
  };
  const org = ((): Org | null => {
    const row = me.rows.find((r) => r.type === "org.bound");
    const blob = row === undefined || !isObj(row.payload) ? null : blobOf(caseDir, row.payload.blob);
    const parsed = blob === null ? null : parseJson(new TextDecoder().decode(blob))?.value;
    return isObj(parsed) ? (parsed as unknown as Org) : null;
  })();
  // a simulated acceptance is outside a synthetic setup only when the ledger bound an org that is not synthetic (before a run, no org is bound; a real workbench refuses to load a persona's entry at all)
  const realOrg = me.rows.some((r) => r.type === "org.bound" && isObj(r.payload) && r.payload.synthetic !== true);
  const received = me.rows.find((r) => r.type === "handoff.received" && r.seq <= 4);
  const rec = received !== undefined && isObj(received.payload) ? received.payload : null;
  for (const r of me.rows) {
    const p = r.payload;
    if (!isObj(p)) continue;
    if (r.type === "handoff.made" && typeof p.id === "string") {
      const edge = String(p.edge);
      if (!isObj(p.receiver) || typeof p.receiver.case !== "string") { push(p.id, edge, "out", "", "matches"); continue; }
      const other = load(p.receiver.case);
      if (other === null) { push(p.id, edge, "out", p.receiver.case, "not_loaded"); continue; }
      if (other === "broken") { push(p.id, edge, "out", p.receiver.case, "not_its_receiver"); continue; }
      const got = other.rows.find((x) => x.type === "handoff.received" && x.seq <= 4)?.payload;
      const from = isObj(p.from) ? p.from : {};
      if (other.case !== p.receiver.case || !isObj(got) || got.id !== p.id || !isObj(got.sender) || got.sender.case !== me.case || other.rows[0]?.hash !== p.receiver.origin) { push(p.id, edge, "out", p.receiver.case, "not_its_receiver"); continue; }
      if (got.product_hash !== from.draft_hash || got.input_hash !== p.input_hash) { push(p.id, edge, "out", p.receiver.case, "product_differs"); continue; }
      if (canonical((p.failed_validation ?? null) as Json) !== canonical((got.failed_validation ?? null) as Json)) { push(p.id, edge, "out", p.receiver.case, "mark_differs"); continue; }
      const settled = me.rows.find((x) => x.type === "handoff.settled" && isObj(x.payload) && x.payload.id === p.id)?.payload;
      if (isObj(settled) && isObj(settled.head)) {
        const decision = other.rows.find((x) => (x.type === "handoff.accepted" || x.type === "handoff.declined") && isObj(x.payload) && x.payload.id === p.id);
        const head = settled.head as { seq?: unknown; hash?: unknown };
        const at = other.rows.find((x) => x.seq === head.seq);
        if (decision === undefined || decision.type !== `handoff.${String(settled.outcome)}` || at === undefined || at.hash !== head.hash) { push(p.id, edge, "out", p.receiver.case, "head_differs"); continue; }
      }
      // the receiver is loaded: its decision (actor, seat, kind) is judged as the receiver's own verify judges it, so a forged one the sender mirrored does not pass
      const bad = decisionChecks(join(casesDir, p.receiver.case), other, setup).find((d) => d.id === p.id && d.status !== "matches");
      if (bad !== undefined) { push(p.id, edge, "out", p.receiver.case, bad.status); continue; }
      push(p.id, edge, "out", p.receiver.case, "matches");
    }
  }
  if (rec !== null && typeof rec.id === "string" && isObj(rec.sender) && typeof rec.sender.case === "string") {
    const edge = String(rec.edge);
    const status = ((): HandoffLinkStatus => {
      const blob = blobOf(caseDir, rec.delivered);
      if (blob === null || sha256Hex(blob) !== rec.product_hash) return "product_differs";
      const other = load(rec.sender.case as string);
      if (other === "broken") return "not_its_sender";
      if (other === null) return "not_loaded";
      const made = other.rows.find((x) => x.type === "handoff.made" && isObj(x.payload) && x.payload.id === rec.id)?.payload;
      if (!isObj(made) || !isObj(made.receiver) || made.receiver.case !== me.case || made.receiver.origin !== me.rows[0]?.hash) return "not_its_sender";
      if (!isObj(made.from) || made.from.draft_hash !== rec.product_hash) return "product_differs";
      if (canonical((made.failed_validation ?? null) as Json) !== canonical((rec.failed_validation ?? null) as Json)) return "mark_differs";
      // slice 21: the item a fan-out per controls handed this child is the one its sender recorded: the sender's inputs blob is the text its input hash covers
      if (rec.item !== undefined) {
        const bytes = isObj(made.inputs) ? blobOf(join(casesDir, rec.sender.case as string), made.inputs) : null;
        if (bytes === null || sha256Hex(bytes) !== made.input_hash || rec.input_hash !== made.input_hash) return "product_differs";
        let held: unknown;
        try { held = (JSON.parse(new TextDecoder().decode(bytes)) as { item?: unknown }).item; } catch { return "product_differs"; }
        if (canonical(held as Json) !== canonical(rec.item as Json)) return "product_differs";
      }
      return "matches";
    })();
    push(rec.id, edge, "in", rec.sender.case, status);
  }
  // an acceptance, in a receiver (a request) or in the sender's own ledger (an escalate)
  for (const d of decisionChecks(caseDir, me, setup)) {
    push(d.id, d.edge, "in", d.other, d.status, d.note);
    if (d.warning !== undefined) warnings.push(`handoff ${d.id}: ${d.warning}`);
  }
  return { ok: links.every((l) => l.status === "matches" || l.status === "not_loaded"), links, warnings };
}

/**
 * Each decision (`handoff.accepted` or `handoff.declined`) of one ledger, judged: a simulated one only by a persona of a synthetic bound org (a persona with no org
 * bound is flagged), by a seat the request names (in a bound org the seat acts as one of them, else it is one of them), and, when the request carries not-requester, never
 * by its requester, with or without an org. A person's decision with no org bound is valid otherwise: before the receiver's run, none is bound and only the host that checked judged it.
 */
function decisionChecks(caseDir: string, me: ReturnType<typeof fullRows>, setup: SetupCheck | null): Decided[] {
  const out: Decided[] = [];
  const orgRow = me.rows.find((r) => r.type === "org.bound");
  const orgBlob = orgRow === undefined || !isObj(orgRow.payload) ? null : blobOf(caseDir, orgRow.payload.blob);
  const org = ((): Org | null => {
    const blob = orgBlob;
    const parsed = blob === null ? null : parseJson(new TextDecoder().decode(blob))?.value;
    return isObj(parsed) ? (parsed as unknown as Org) : null;
  })();
  const realOrg = me.rows.some((r) => r.type === "org.bound" && isObj(r.payload) && r.payload.synthetic !== true);
  const received = me.rows.find((r) => r.type === "handoff.received" && r.seq <= 4);
  const rec = received !== undefined && isObj(received.payload) ? received.payload : null;
  for (const r of me.rows) {
    if ((r.type !== "handoff.accepted" && r.type !== "handoff.declined") || !isObj(r.payload) || typeof r.payload.id !== "string" || typeof r.payload.seat !== "string") continue;
    const id = r.payload.id;
    const made = me.rows.find((x) => x.type === "handoff.made" && isObj(x.payload) && x.payload.id === id)?.payload;
    const mine = rec !== null && rec.id === id;
    const ruleSrc = mine ? rec.rule : isObj(made) ? made.rule : undefined;
    const rule = isObj(ruleSrc) && Array.isArray(ruleSrc.seats) ? (ruleSrc as unknown as { seats: string[]; sod: string[] }) : null;
    const signer = r.actor === null ? null : signerOf(r.actor);
    const simulated = r.payload.simulated === true || r.actor?.kind === "persona";
    const other = mine && isObj(rec.sender) ? String(rec.sender.case) : "";
    const edge = mine ? String(rec.edge) : isObj(made) ? String(made.edge) : "";
    const say = (status: HandoffLinkStatus, extra: { note?: string; warning?: string } = {}): void => void out.push({ id, edge, other, status, ...extra });
    // a simulated decision is a persona's of a synthetic bound org: none bound, or one that is not synthetic, flags it
    if (simulated && (org === null || realOrg || !org.synthetic)) { say("simulated_outside_synthetic"); continue; }
    // the binding itself: written by the engine (a system actor), and, when it sits right before the decision, in the decision's own commit (the same time)
    if (org !== null && orgRow !== undefined) {
      const at = me.rows.indexOf(r);
      const adjacent = at > 0 && me.rows[at - 1] === orgRow;
      if (orgRow.actor?.kind !== "system" || (adjacent && orgRow.ts !== r.ts) || (simulated && !adjacent)) { say("org_binding_forged"); continue; }
      // against the setup, when it is available: a synthetic setup, and an org of its own files
      if (setup !== null && ((simulated || org.synthetic === true) && !setup.synthetic || orgBlob === null || !setup.orgHashes.has(sha256Hex(orgBlob)))) { say("org_not_the_setups"); continue; }
    }
    if (rule === null || signer === null) { say("accepted_by_wrong_seat"); continue; }
    if (Array.isArray(rule.sod) && rule.sod.includes("not-requester") && mine && isSignerLike(rec.requested_by) && sameSigner(rec.requested_by, signer)) { say("accepted_by_requester"); continue; }
    // no org bound yet (a request is decided before the receiver's run starts): who holds a seat is not in the case, so it is said, not failed
    if (org === null) { say("matches", { note: "seat not checkable: no org bound" }); continue; }
    const wrong = qualifies(org, { gate: "handoff", stage: `handoff-${id}`, seats: rule.seats, quorum: 1, sod: [], options: null, from: { stage: false, org: [] } }, signer, r.payload.seat, r.ts) !== null;
    say(wrong ? "accepted_by_wrong_seat" : "matches", setup === null && !wrong ? { warning: "org not checked against the setup: setup not available" } : {});
  }
  return out;
}

const isSignerLike = (x: unknown): x is { person: string } | { persona: string } => isObj(x) && (typeof x.person === "string" || typeof x.persona === "string");

/** One line per handoff link: `handoff <id>: <case> <status>`. */
export function handoffLines(r: HandoffReport): string[] {
  const said: Record<HandoffLinkStatus, string> = {
    matches: "matches", not_loaded: "not loaded here, not checked", not_its_receiver: "BROKEN: it is not the receiver this case recorded", not_its_sender: "BROKEN: it is not the sender that names this case",
    head_differs: "BROKEN: its ledger does not hold the decision this case settled", product_differs: "BROKEN: what was delivered is not the product signed",
    accepted_by_wrong_seat: "BROKEN: accepted by a seat the handoff does not name", simulated_outside_synthetic: "BROKEN: a simulated acceptance outside a synthetic setup",
    accepted_by_requester: "BROKEN: decided by the person who asked, which the request's not-requester rule forbids",
    org_binding_forged: "BROKEN: the org binding is not the engine's, or not in the decision's own commit", org_not_the_setups: "BROKEN: the bound org is not one of the synthetic setup's own",
    mark_differs: "BROKEN: the two sides differ on whether the publication failed validation",
  };
  return [...r.links.map((l) => `handoff ${l.id}: ${l.direction === "out" ? "to" : "from"} ${l.case === "" ? "no case" : l.case} ${l.status === "not_loaded" ? `${l.direction === "out" ? "receiver" : "sender"} not available here, its ledger not checked` : said[l.status]}${l.note === undefined ? "" : ` (${l.note})`}`), ...r.warnings.map((w) => `WARNING ${w}`)];
}

/** One line per link: `link <key>: <child> <status>`. */
export function linkLines(r: LinkReport): string[] {
  const said: Record<LinkReport["links"][number]["status"], string> = {
    matches: "matches", not_loaded: "not loaded here, not checked", head_differs: "BROKEN: its ledger does not hold the recorded head", not_its_child: "BROKEN: it does not name this case's stage as its parent",
    version_differs: "BROKEN: its run bound another version of its loop than this case recorded",
  };
  return r.links.map((l) => `link ${l.key}: ${l.child} ${said[l.status]}`);
}

// ---------- an improve case and its probe children (slice 14) ----------

export interface ProbeReport { ok: boolean; probes: { probe: string; child: string; status: "matches" | "not_loaded" | "head_differs" | "not_its_child" | "version_differs" | "output_differs" }[] }

/** The bytes of a blob of a case folder, read-only (a store that is not there is made by nothing here); null when it is missing or corrupt. */
export function blobOf(caseDir: string, ref: unknown): Uint8Array | null {
  const dir = join(caseDir, "blobs");
  if (!isObj(ref) || typeof ref.blob !== "string" || !existsSync(dir)) return null;
  try {
    return new BlobStore(dir).get(ref.blob);
  } catch {
    return null;
  }
}

/**
 * For each probe.finished of an improve case: the version the probe ran under is the one the case recorded for it (the selected loop for `base`, the
 * staged candidate's otherwise); and, when the child is in `casesDir`, its ledger holds an entry of the recorded seq and hash, its probe.child and
 * subloop.child name this case, probe, candidate and task, its first entry is the origin probe.started recorded, the run it ran bound the loop version
 * probe.started names, no entry of improve-probe in it passes any gate but the plan gate, and the output the case recorded is the output of the
 * child's fold at that head (both the blob's bytes and output_hash); an output recorded as format 1 (before outputs carried the child's
 * questions to the person) is compared with the fold's output as format 1, without them. A child that is not in `casesDir` is not_loaded and does not fail the report.
 * Reads only. The first failing check names the status.
 */
export function verifyProbes(caseDir: string, casesDir: string): ProbeReport {
  const parent = rowsOf(join(caseDir, "ledger.sqlite"));
  const started = new Map<string, Record<string, unknown>>();
  let selected: string | null = null;
  let candidates = new Map<string, string | null>();
  const probes: ProbeReport["probes"] = [];
  for (const r of parent.rows) {
    const p = r.payload;
    if (!isObj(p)) continue;
    if (r.type === "improve.selected") { selected = typeof p.loop_hash === "string" ? p.loop_hash : null; candidates = new Map(); started.clear(); continue; }
    if (r.type === "improve.candidate" && typeof p.candidate === "string") { candidates.set(p.candidate, p.status === "staged" && typeof p.loop_hash === "string" ? p.loop_hash : null); continue; }
    if (r.type === "probe.started" && typeof p.probe === "string") { started.set(p.probe, p); continue; }
    if (r.type !== "probe.finished" || typeof p.probe !== "string" || typeof p.child !== "string") continue;
    const opened = started.get(p.probe) ?? null;
    const status = ((): ProbeReport["probes"][number]["status"] => {
      if (opened === null || opened.child !== p.child || !CHILD_ID.test(p.child) || typeof opened.candidate !== "string" || typeof opened.task !== "string" || typeof opened.loop_hash !== "string") return "not_its_child";
      const expected = opened.candidate === "base" ? selected : (candidates.get(opened.candidate) ?? null);
      if (expected === null || opened.loop_hash !== expected) return "version_differs";
      const ledgerPath = join(casesDir, p.child, "ledger.sqlite");
      if (!existsSync(ledgerPath)) return "not_loaded";
      let child: ReturnType<typeof rowsOf>;
      try {
        child = rowsOf(ledgerPath);
      } catch {
        return "head_differs";
      }
      const mark = child.rows.find((x) => x.type === "probe.child")?.payload;
      const link = child.rows.find((x) => x.type === "subloop.child" && x.seq <= 3)?.payload;
      const stray = child.rows.some((x) => x.type === "gate.passed" && isObj(x.payload) && x.payload.gate !== "plan" && isStrayActor(ledgerPath, x.seq));
      if (child.case !== p.child || !isObj(mark) || !isObj(link) || link.parent !== parent.case || mark.improve !== parent.case || mark.origin !== parent.rows[0]?.hash
        || mark.probe !== p.probe || mark.candidate !== opened.candidate || mark.task !== opened.task || child.rows[0]?.hash !== opened.origin || stray) return "not_its_child";
      if (typeof p.child_run === "string") {
        const at = child.rows.findIndex((x) => x.type === "run.started" && isObj(x.payload) && x.payload.run === p.child_run);
        const bound = at > 0 && child.rows[at - 1]!.type === "loop.bound" ? child.rows[at - 1]!.payload : null;
        if (!(isObj(bound) && bound.hash === opened.loop_hash)) return "version_differs";
      }
      const head = isHead(p.head) ? p.head : null;
      const there = head === null ? undefined : child.rows.find((x) => x.seq === head.seq);
      if (head === null || there === undefined || there.hash !== head.hash) return "head_differs";
      const bytes = blobOf(caseDir, p.output);
      if (bytes === null || typeof p.output_hash !== "string" || sha256Hex(bytes) !== p.output_hash) return "output_differs";
      let again: ProbeOutput;
      try {
        again = probeOutputOf(fold(entriesOf(ledgerPath), head.seq));
      } catch {
        return "output_differs";
      }
      if (sha256Hex(canonical(again as unknown as Json)) === p.output_hash) return "matches";
      // an output recorded before outputs carried the child's questions to the person (format 1) is that output without them; a format 2
      // output always carries them, so one stripped of them is no output and fails here
      const recorded = readProbeOutput(bytes);
      if (again.asked === undefined || recorded === null || recorded.format !== 1) return "output_differs";
      const { asked: _later, ...older } = again;
      return sha256Hex(canonical({ ...older, format: 1 } as unknown as Json)) === p.output_hash ? "matches" : "output_differs";
    })();
    probes.push({ probe: p.probe, child: p.child, status });
  }
  return { ok: probes.every((x) => x.status === "matches" || x.status === "not_loaded"), probes };
}

/** True when the entry at `seq` of the ledger was written by the system actor improve-probe. */
function isStrayActor(ledgerPath: string, seq: number): boolean {
  const db = new Database(ledgerPath, { readonly: true });
  try {
    const row = db.query("SELECT actor FROM entries WHERE seq = ?").get(seq) as { actor: string } | null;
    const actor = row === null ? null : parseJson(row.actor)?.value;
    return isObj(actor) && actor.kind === "system" && actor.id === "improve-probe";
  } finally {
    db.close();
  }
}

/** One line per probe: `probe <probe>: <child> <status>`. */
export function probeLines(r: ProbeReport): string[] {
  const said: Record<ProbeReport["probes"][number]["status"], string> = {
    matches: "matches", not_loaded: "not loaded here, not checked", head_differs: "BROKEN: its ledger does not hold the recorded head",
    not_its_child: "BROKEN: it is not the child this case recorded for the probe", version_differs: "BROKEN: the version it ran is not the one this case recorded for the probe",
    output_differs: "BROKEN: its output at the recorded head is not the output this case recorded",
  };
  return r.probes.map((x) => `probe ${x.probe}: ${x.child} ${said[x.status]}`);
}

export interface ScoreReport { ok: boolean; scored: boolean; problem: string | null }

/**
 * Recomputes the sheet of an improve case's last judge.scored from the case's own blobs (the answers, each probe's recorded output) and the matches the
 * sheet records, and compares it with the one recorded; the entry's summary must be the sheet's, the sheet's repeats the request's, and its outputs
 * exactly the run's planned probes of the tasks it has answers for. Reads no other case. A case never judged is ok and not scored.
 */
export function verifyScores(caseDir: string): ScoreReport {
  const rows = rowsOf(join(caseDir, "ledger.sqlite")).rows;
  const judged = rows.findLast((r) => r.type === "judge.scored" && isObj(r.payload));
  if (judged === undefined) return { ok: true, scored: false, problem: null };
  const bad = (problem: string): ScoreReport => ({ ok: false, scored: true, problem });
  const p = judged.payload as Record<string, unknown>;
  const answersBytes = blobOf(caseDir, p.answers);
  const answers = answersBytes === null ? null : readAnswers(answersBytes);
  if (answers === null) return bad("the answers blob is missing or is not a list of known answers");
  const sheetBytes = blobOf(caseDir, p.scores);
  const sheet = sheetBytes === null ? null : readScoreSheet(sheetBytes);
  if (sheet === null) return bad("the scores blob is missing or is not a score sheet");
  // the repeats and the probes are the request's and the run's, as the fold just before judge.scored reads them, never the sheet's own word; a
  // judge.scored the fold skips is not the case's scores, and is checked against itself alone, as it always was
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  if (fold(entries, judged.seq).improve.scored?.scores.blob === (isObj(p.scores) ? p.scores.blob : undefined)) {
    const before = fold(entries, judged.seq - 1);
    const repeats = repeatsOf(before);
    const was = sheet.repeats ?? 1;
    if (was !== repeats) return bad(`the sheet records ${was} ${was === 1 ? "repeat" : "repeats"}; the request asks for ${repeats}`);
    // a task whose answer was withdrawn after Select is not in the answers, and its outputs are unscored
    const planned = plannedProbes(before).filter((x) => answers.some((a) => a.task === x.task)).map((x) => x.probe);
    const listed = sheet.outputs.map((o) => o.probe);
    const missing = planned.filter((x) => !listed.includes(x));
    const extra = listed.filter((x, i) => !planned.includes(x) || listed.indexOf(x) !== i);
    if (missing.length > 0 || extra.length > 0) {
      const said = [missing.length === 0 ? null : `missing ${missing.join(", ")}`, extra.length === 0 ? null : `not planned or twice ${extra.join(", ")}`].filter((x) => x !== null);
      return bad(`the sheet does not score the planned probes: ${said.join("; ")}`);
    }
  }
  const outputs: Record<string, NonNullable<ReturnType<typeof readProbeOutput>>> = {};
  for (const r of rows) {
    if (r.seq >= judged.seq) break;
    if (r.type !== "probe.finished" || !isObj(r.payload) || typeof r.payload.probe !== "string") continue;
    const bytes = blobOf(caseDir, r.payload.output);
    const output = bytes === null ? null : readProbeOutput(bytes);
    if (output === null) delete outputs[r.payload.probe];
    else outputs[r.payload.probe] = output;
  }
  const again = rescore(sheet, outputs, answers);
  for (const o of sheet.outputs) {
    const now = again.outputs.find((x) => x.probe === o.probe);
    if (now === undefined) return bad(`${o.probe}: its output or its known answer is not in this case`);
    if (canonical(now as unknown as Json) !== canonical(o as unknown as Json)) {
      return bad(`${o.probe}: the recorded score is ${o.score === null ? "none" : o.score}, recomputed ${now.score === null ? "none" : now.score}${o.score === now.score ? ` (${sameScoreDiffers(o, now)})` : ""}`);
    }
  }
  for (const row of again.summary) {
    const was = sheet.summary.find((x) => x.candidate === row.candidate);
    if (was === undefined || canonical(was as unknown as Json) !== canonical(row as unknown as Json)) return bad(`summary of ${row.candidate}: the sheet records ${was === undefined ? "none" : was.score}, recomputed ${row.score}`);
  }
  if (!Array.isArray(p.summary) || canonical(p.summary as Json) !== canonical(sheet.summary as unknown as Json)) return bad("the summary judge.scored records is not the sheet's");
  return { ok: true, scored: true, problem: null };
}

/** What differs between two rows of one output whose score is the same: the claims, the failed parts, a part, or else the matches. */
function sameScoreDiffers(was: OutputScore, now: OutputScore): string {
  const num = (x: number | null | undefined): string => (x === null || x === undefined ? "none" : String(x));
  const ids = (x: string[] | undefined): string => (x === undefined || x.length === 0 ? "none" : x.join(", "));
  if (was.claims !== now.claims) return `its claims score differs: recorded ${num(was.claims)}, recomputed ${num(now.claims)}`;
  if (canonical((was.failed ?? null) as Json) !== canonical((now.failed ?? null) as Json)) return `its failed parts differ: recorded ${ids(was.failed)}, recomputed ${ids(now.failed)}`;
  const a = was.parts ?? [], b = now.parts ?? [];
  if (a.length !== b.length || a.some((x, i) => x.id !== b[i]!.id)) return "its parts differ";
  const at = a.findIndex((x, i) => canonical(x as unknown as Json) !== canonical(b[i] as unknown as Json));
  if (at >= 0) {
    const row = (x: { score: number; hit?: true }): string => `${x.score}${x.hit === true ? " (hit)" : ""}`;
    return `its part ${a[at]!.id} differs: recorded ${row(a[at]!)}, recomputed ${row(b[at]!)}`;
  }
  return "its matches differ";
}

/** No line for a case never judged; else one line: `scores: ok` or `scores: BROKEN: <the first score that differs>`. */
export function scoreLines(r: ScoreReport): string[] {
  if (!r.scored) return [];
  return [r.ok ? "scores: ok, recomputed from the case's own blobs" : `scores: BROKEN: ${r.problem ?? "they differ"}`];
}

// ---------- compare cards (slice 16) ----------

export interface CompareReport { ok: boolean; cards: number; problem: string | null }

const isCompareInputs = (x: unknown): x is CompareInputs =>
  isObj(x) && x.format === 1 && Array.isArray(x.rules) && Array.isArray(x.declared) && isObj(x.window) && typeof x.window.from === "string"
  && typeof x.window.to === "string" && Array.isArray(x.results)
  && x.results.every((r) => isObj(r) && typeof r.card === "string" && typeof r.step === "string" && typeof r.pivot === "string" && typeof r.blob === "string"
    && (r.partial === undefined || typeof r.partial === "string") && (r.limit === undefined || (Number.isSafeInteger(r.limit) && (r.limit as number) > 0)));

/** A step whose result compare reads, as the stage reads them: it finished with rows, empty, or partial. */
const COMPARE_READ = new Set(["answered", "empty", "partial"]);

/**
 * Why the compare rules the inputs record are not the bound stage manifest's, or null. The manifest is the one the run's lock names (its
 * loop.bound, in the run's run.started commit), its bytes copied into the case as card.derived.manifest. A run that bound no loop (a legacy
 * pipeline) names no manifest, and has nothing to check here.
 */
function boundRulesProblem(caseDir: string, entries: readonly Entry[], at: Entry, card: Card, inputs: CompareInputs): string | null {
  const started = entries.find((e) => e.type === "run.started" && isObj(e.payload) && e.payload.run === at.run);
  if (started === undefined) return "the run it was made in has no run.started";
  const before = entries.findLast((e) => e.seq < started.seq && (e.type === "loop.bound" || e.type === "run.started"));
  if (before === undefined || before.type !== "loop.bound") return null;
  const lockBytes = blobOf(caseDir, (before.payload as { lock?: unknown }).lock);
  let lock: unknown = null;
  try { lock = lockBytes === null ? null : JSON.parse(new TextDecoder().decode(lockBytes)); } catch { lock = null; }
  const items = isObj(lock) && Array.isArray(lock.items) ? lock.items : null;
  if (items === null) return "the lock its run bound is missing or is not a lock";
  const item = items.find((i) => isObj(i) && i.kind === "stage" && i.id === at.stage);
  if (!isObj(item) || typeof item.hash !== "string") return `the lock its run bound names no stage ${at.stage ?? "none"}`;
  const bytes = blobOf(caseDir, card.derived?.manifest);
  if (bytes === null) return `the stage manifest its run bound (${item.hash}) is not recorded with it`;
  if (sha256Hex(bytes) !== item.hash) return `the stage manifest it records is not the one its run bound (${item.hash})`;
  let body: unknown = null;
  try { body = Bun.YAML.parse(new TextDecoder().decode(bytes)); } catch { body = null; }
  const spec = isObj(body) && isObj(body.compare) ? body.compare : null;
  if (spec === null) return "the stage manifest its run bound says nothing to compare";
  if (canonical((spec.rules ?? null) as Json) !== canonical(inputs.rules as unknown as Json)) return "its rules are not the rules of the compare stage manifest its run bound";
  if (spec.declared !== true && inputs.declared.length > 0) return "it quotes declared notes, but the compare stage manifest its run bound does not take them";
  return null;
}

const listed = (ids: readonly string[]): string => (ids.length === 0 ? "none" : ids.join(", "));
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The full columns and rows of a finished query's stored result, read back as the runner's storedRows reads them (pivot's rowsOfBlob, then the
 * rows hash the query recorded), from the case folder alone. The source manifest is not in the case: the readers of the connectors profile
 * pivots run on (sql, files, fakeathena, trino) need only the row limit, which is the count the query recorded. A result that does not read
 * back this way (an http source's) is null.
 */
export function rowsBack(caseDir: string, entries: readonly Entry[], q: CaseState["queries"][string]): { columns: string[]; rows: Json[][] } | null {
  const issued = entries.find((e) => e.seq === q.issued_seq);
  const bytes = blobOf(caseDir, q.result);
  if (issued === undefined || issued.type !== "query.issued" || bytes === null || q.rows === null || q.rows_hash === null) return null;
  const limit = { limits: { max_rows: q.rows } } as unknown as SourceManifest;
  try {
    const back = rowsOfBlob(limit, issued.payload as never, bytes, q.rows);
    return back !== null && sha256Hex(canonical({ columns: back.columns, rows: back.rows })) === q.rows_hash ? back : null;
  } catch {
    return null;
  }
}

/** Why one compare card is not what its recorded inputs give, or null. */
function compareCardProblem(caseDir: string, entries: readonly Entry[], at: Entry, card: Card): string | null {
  const bytes = blobOf(caseDir, card.derived?.inputs);
  let inputs: unknown = null;
  try {
    inputs = bytes === null ? null : JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    inputs = null;
  }
  if (!isCompareInputs(inputs)) return "its inputs blob is missing or is not compare inputs";
  // the plan and the queries as they stood when the card was made
  const before = fold(entries as Entry[], at.seq - 1);
  const plan = before.plan;
  if (plan.current === null || plan.status !== "accepted") return "there was no accepted plan when it was made";
  const current = plan.current;
  const accepted = entries.findLast((e) => e.seq < at.seq && e.type === "plan.accepted" && isObj(e.payload) && e.payload.plan === current.id);
  const actor = accepted?.actor as Actor | null | undefined;
  const byProbe = isObj(actor) && actor.kind === "system" && actor.id === "improve-probe" && before.improve.probe_of?.plan_gate === "accept";
  if (!isObj(actor) || (actor.kind !== "human" && !byProbe)) {
    return `the plan it compares was accepted by ${isObj(actor) ? `${actor.kind} ${actor.id}` : "nobody"}, not by a person or improve-probe in a probe child`;
  }
  const rows = new Map<string, { columns: string[]; rows: Json[][] }>();
  for (const r of inputs.results) {
    const q = Object.values(before.queries).find((x) => x.status === "done" && x.purpose === "result" && x.result?.blob === r.blob);
    if (q === undefined) return `the result blob ${r.blob} is not the query.result of a finished query of this case`;
    if (q.step !== r.step) return `the result blob ${r.blob} is the result of step ${q.step ?? "none"}, not ${r.step}`;
    if (q.pivot !== r.pivot) return `the result blob ${r.blob} is the result of pivot ${q.pivot ?? "none"}, not ${r.pivot}`;
    if (q.card !== r.card) return `the result blob ${r.blob} is shown on card ${q.card ?? "none"}, not ${r.card}`;
    if (!plan.accepted_steps.includes(r.step) || !current.steps.some((s) => s.id === r.step)) return `step ${r.step} is not an accepted step of the plan`;
    // what may cut its rows is as the query recorded it: its coverage's reason, and no row limit above its query's own
    const partial = q.coverage !== null && q.coverage.kind === "partial" ? q.coverage.reason : null;
    if ((r.partial ?? null) !== partial) return `the result blob ${r.blob} is recorded as ${r.partial === undefined ? "not partial" : `partial (${r.partial})`}, its query's coverage is ${partial === null ? "full" : `partial (${partial})`}`;
    const own = queryRowLimit(q.text);
    if (own !== null && (r.limit === undefined || r.limit > own)) return `the result blob ${r.blob} is recorded with ${r.limit === undefined ? "no row limit" : `a row limit of ${r.limit}`}, its query's own is ${own}`;
    const back = rowsBack(caseDir, entries, q);
    if (back === null) return `the result blob ${r.blob} is missing, or does not read back to the rows its query recorded`;
    rows.set(r.blob, back);
  }
  // every accepted step of a pivot a rule names that finished with a result it shows on a card is among those listed, as the stage reads them
  const named = new Set(inputs.rules.flatMap((r) => (r.rule === "coverage" ? [r.pivot, r.expected_pivot] : [r.pivot])));
  for (const step of current.steps) {
    if (!named.has(step.pivot) || !plan.accepted_steps.includes(step.id)) continue;
    const st = Object.hasOwn(plan.steps, step.id) ? plan.steps[step.id]! : null;
    if (st === null || !COMPARE_READ.has(st.status)) continue;
    const q = Object.values(before.queries).filter((x) => x.step === step.id && x.pivot === step.pivot && x.purpose === "result" && x.status === "done" && x.result !== null && x.card !== null && st.cards.includes(x.card))
      .sort((a, b) => b.issued_seq - a.issued_seq)[0];
    if (q === undefined || !Object.hasOwn(before.cards, q.card!)) continue;
    if (!inputs.results.some((r) => r.step === step.id && r.blob === q.result!.blob)) return `step ${step.id} (${step.pivot}) was accepted and finished, but its result is not among those it lists`;
  }
  const bound = boundRulesProblem(caseDir, entries, at, card, inputs);
  if (bound !== null) return bound;
  let made: ReturnType<typeof compareRows>;
  try {
    made = compareRows(inputs, (blob) => rows.get(blob) ?? null);
  } catch (err) {
    return `compare cannot run on its inputs: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (canonical(card.columns as Json) !== canonical([...COMPARE_COLUMNS])) return "its columns are not compare's";
  const again = made.items.map(itemRow);
  if (!Array.isArray(card.rows) || card.rows.length !== again.length) return `${Array.isArray(card.rows) ? card.rows.length : 0} rows are recorded, ${again.length} recomputed`;
  for (let i = 0; i < again.length; i++) {
    if (canonical(card.rows[i] as Json) !== canonical(again[i]!)) return `row ${i + 1} is recorded as ${JSON.stringify(card.rows[i])}, recomputed ${JSON.stringify(again[i])}`;
  }
  if (card.row_count !== again.length) return `its row count is ${card.row_count}, recomputed ${again.length}`;
  const from = [...new Set(inputs.results.map((r) => r.card))].sort(byText);
  const said = Array.isArray(card.derived?.from) ? card.derived.from : [];
  if (canonical(said as Json) !== canonical(from)) return `it says it read ${listed(said)}, its inputs name ${listed(from)}`;
  // a floor: never below the cards it read (the declared notes' sources are marked in the registry, which the case does not hold)
  const floor = strictest(...from.map((id) => before.cards[id]?.marking ?? null));
  if (strictest(card.marking, floor) !== card.marking) return `it is marked ${card.marking}, below ${floor}, the strictest of the cards it read`;
  // the stage's own record of what it made: the same items and coverage
  const finished = entries.find((e) => e.seq > at.seq && e.type === "stage.finished" && e.run === at.run && isObj(e.payload) && e.payload.stage === at.stage);
  const output = finished !== undefined && isObj(finished.payload) ? (finished.payload as Record<string, unknown>).output : null;
  if (isObj(output)) {
    const out = blobOf(caseDir, output);
    if (out === null) return "the output its stage recorded is missing";
    const want = canonical({ items: made.items, coverage: made.coverage } as unknown as Json);
    if (new TextDecoder().decode(out) !== want) {
      let recorded: unknown = null;
      try { recorded = JSON.parse(new TextDecoder().decode(out)); } catch { recorded = null; }
      const cov = isObj(recorded) ? recorded.coverage : null;
      if (canonical((cov ?? null) as Json) !== canonical(made.coverage as unknown as Json)) {
        return `the coverage its stage recorded is ${JSON.stringify(cov ?? null)}, recomputed ${JSON.stringify(made.coverage)}`;
      }
      return "the items its stage recorded are not the ones recomputed";
    }
  }
  return null;
}

/**
 * Recomputes every compare card of a case (a card.created whose card is derived by compare) from the inputs blob it names and the stored
 * result blobs those list, by compareRows: each listed blob must be the query.result of a finished query of an accepted step of the plan as
 * it stood when the card was made, accepted by a person (or by improve-probe in a probe child); the rows, their count, the cards it says it
 * read, its marking floor and its stage's recorded output must be what the recomputation gives. Reads only this case. The first difference is
 * the problem; `cards` counts the cards recomputed before it.
 */
export function verifyCompare(caseDir: string): CompareReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  let cards = 0;
  for (const e of entries) {
    if (e.type !== "card.created" || !isObj(e.payload) || !isObj(e.payload.card)) continue;
    const card = e.payload.card as Card;
    if (!isObj(card.derived) || card.derived.by !== "compare") continue;
    const problem = compareCardProblem(caseDir, entries, e, card);
    if (problem !== null) return { ok: false, cards, problem: `${card.id}: ${problem}` };
    cards += 1;
  }
  return { ok: true, cards, problem: null };
}

/** No line for a case with no compare card; else `compare: ok, N cards recomputed` or `compare: BROKEN: <card>: <the first difference>`. */
export function compareLines(r: CompareReport): string[] {
  if (r.ok && r.cards === 0) return [];
  return [r.ok ? `compare: ok, ${r.cards} ${r.cards === 1 ? "card" : "cards"} recomputed` : `compare: BROKEN: ${r.problem ?? "it differs"}`];
}

// ---------- status reports and sitreps (slice 20) ----------

export interface StatusReport { ok: boolean; drafts: number; problems: string[] }

/** The stage manifest the run bound for the stage that wrote `card` (its bytes are recorded with the card): its body; or a sentence; or null for a run that bound no loop. */
function boundStageBody(caseDir: string, entries: readonly Entry[], at: Entry, card: Card): Record<string, unknown> | string | null {
  const started = entries.find((e) => e.type === "run.started" && isObj(e.payload) && e.payload.run === at.run);
  if (started === undefined) return "the run it was made in has no run.started";
  const before = entries.findLast((e) => e.seq < started.seq && (e.type === "loop.bound" || e.type === "run.started"));
  if (before === undefined || before.type !== "loop.bound") return null;
  const lockBytes = blobOf(caseDir, (before.payload as { lock?: unknown }).lock);
  let lock: unknown = null;
  try { lock = lockBytes === null ? null : JSON.parse(new TextDecoder().decode(lockBytes)); } catch { lock = null; }
  const items = isObj(lock) && Array.isArray(lock.items) ? lock.items : null;
  if (items === null) return "the lock its run bound is missing or is not a lock";
  const item = items.find((i) => isObj(i) && i.kind === "stage" && i.id === at.stage);
  if (!isObj(item) || typeof item.hash !== "string") return `the lock its run bound names no stage ${at.stage ?? "none"}`;
  const bytes = blobOf(caseDir, card.derived?.manifest);
  if (bytes === null) return `the stage manifest its run bound (${item.hash}) is not recorded with it`;
  if (sha256Hex(bytes) !== item.hash) return `the stage manifest it records is not the one its run bound (${item.hash})`;
  let body: unknown = null;
  try { body = Bun.YAML.parse(new TextDecoder().decode(bytes)); } catch { body = null; }
  return isObj(body) ? body : "the stage manifest its run bound cannot be read";
}

/** Why one status report draft is not what its status card's recorded inputs give, or null. */
function statusDraftProblem(caseDir: string, entries: readonly Entry[], d: Entry & { type: "draft.revised" }): string | null {
  const draft = d.payload.draft;
  let at: Entry | null = null;
  let inputs: StatusInputs | null = null;
  for (const e of entries) {
    if (e.seq >= d.seq) break;
    if (e.type !== "card.created" || !isObj(e.payload.card) || (e.payload.card as Card).derived?.by !== "status") continue;
    const bytes = blobOf(caseDir, (e.payload.card as Card).derived!.inputs);
    let parsed: unknown = null;
    try { parsed = bytes === null ? null : JSON.parse(new TextDecoder().decode(bytes)); } catch { parsed = null; }
    if (isStatusInputs(parsed) && parsed.draft === draft.hash) { at = e; inputs = parsed; }
  }
  if (at === null || inputs === null || at.type !== "card.created") return "no status card records what its numbers were computed from";
  const card = at.payload.card as Card;
  const before = fold(entries as Entry[], at.seq - 1);
  const m = before.meta;
  if (m === null || m.window.from === null || m.window.to === null) return "the case window was open when its numbers were computed";
  const period = { from: m.window.from, to: m.window.to };
  if (inputs.period.from !== period.from || inputs.period.to !== period.to) return `its status card records the period ${inputs.period.from} to ${inputs.period.to}, the case window is ${period.from} to ${period.to}`;
  if (draft.product.variant !== inputs.variant) return `it is the variant ${String(draft.product.variant)}, its status card records ${inputs.variant}`;
  const body = boundStageBody(caseDir, entries, at, card);
  if (typeof body === "string") return body;
  if (body !== null) {
    if (canonical((body.metrics ?? null) as Json) !== canonical(inputs.metrics as unknown as Json)) return "its metrics are not the metrics of the stage manifest its run bound";
    if ((body.variant ?? "posture") !== inputs.variant) return "its variant is not the variant of the stage manifest its run bound";
  }
  // each result is the stored result of a finished query of a live card of its pivot, read back from the case's own blobs
  const rows = new Map<string, ResultRows[]>();
  for (const r of inputs.results) {
    const q = Object.values(before.queries).find((x) => x.status === "done" && x.purpose === "result" && x.result?.blob === r.blob);
    if (q === undefined) return `the result blob ${r.blob} is not the query.result of a finished query of this case`;
    if (q.pivot !== r.pivot) return `the result blob ${r.blob} is the result of pivot ${q.pivot ?? "none"}, not ${r.pivot}`;
    if (q.card !== r.card) return `the result blob ${r.blob} is shown on card ${q.card ?? "none"}, not ${r.card}`;
    if (q.coverage !== null && q.coverage.kind === "partial") return `the result of card ${r.card} is partial (${q.coverage.reason}): a count over it would be short`;
    if (!Object.hasOwn(before.cards, r.card) || before.cards[r.card]!.place === "discarded") return `card ${r.card} was not a kept card when its numbers were computed`;
    const back = rowsBack(caseDir, entries, q);
    if (back === null) return `the result blob ${r.blob} is missing, or does not read back to the rows its query recorded`;
    const own = queryRowLimit(q.text);
    if (own !== null && back.rows.length >= own) return `the result of card ${r.card} holds ${back.rows.length} rows, its query's row limit: a count over it would be short`;
    rows.set(r.pivot, [...(rows.get(r.pivot) ?? []), back]);
  }
  // every kept card of a pivot a metric reads is among those listed
  const pivots = new Set(inputs.metrics.map((x) => x.from.pivot));
  for (const c of Object.values(before.cards)) {
    if (c.place === "discarded" || c.query === null || !Object.hasOwn(before.queries, c.query)) continue;
    const q = before.queries[c.query]!;
    if (q.status === "done" && q.purpose === "result" && q.result !== null && q.pivot !== null && pivots.has(q.pivot) && !inputs.results.some((r) => r.card === c.id)) return `card ${c.id} (${q.pivot}) was kept, but is not among the results its numbers were computed from`;
  }
  // the baseline is the one the firing bound, and its values are the earlier product's
  const bound = before.trigger?.fired?.baseline?.blob ?? null;
  if (inputs.baseline !== bound) return `its status card records the baseline ${inputs.baseline ?? "none"}, the case's firing bound ${bound ?? "none"}`;
  let baseline: Map<string, number> | null = null;
  if (bound !== null) {
    const bytes = blobOf(caseDir, { blob: bound });
    let earlier: unknown = null;
    try { earlier = bytes === null ? null : JSON.parse(new TextDecoder().decode(bytes)); } catch { earlier = null; }
    if (earlier === null) return "the baseline blob is missing or is not a product";
    baseline = baselineValues(earlier);
  }
  const again = computeMetrics(inputs.metrics, rows, baseline);
  if (typeof again === "string") return `its numbers cannot be recomputed: ${again}`;
  const shape = envelopeProblem(draft.product, null, null, { period, metrics: again });
  if (shape !== null) return shape;
  if (canonical(card.columns as Json) !== canonical([...STATUS_COLUMNS])) return "its status card's columns are not the status card's";
  const wantRows = again.map(statusRow);
  if (canonical(card.rows as Json) !== canonical(wantRows as unknown as Json) || card.row_count !== wantRows.length) return "its status card's rows are not the recomputed metrics";
  const from = [...new Set(inputs.results.map((r) => r.card))].sort(byText);
  if (canonical((card.derived?.from ?? []) as Json) !== canonical(from)) return `its status card says it read ${listed(card.derived?.from ?? [])}, its inputs name ${listed(from)}`;
  const floor = strictest(...from.map((id) => before.cards[id]?.marking ?? null));
  if (strictest(card.marking, floor) !== card.marking) return `its status card is marked ${card.marking}, below ${floor}, the strictest of the cards it read`;
  if (strictest(draft.product.marking, floor) !== draft.product.marking) return `it is marked ${draft.product.marking}, below ${floor}, the strictest of the cards its numbers were read from`;
  return null;
}

/**
 * Recomputes every status report draft of a case from the status card written in its own commit (its inputs blob: the specs, the stored result blobs, the
 * baseline) and the sitreps' `as_of`: an agent's sitrep draft states exactly the time of its own entry, a person's edit one an agent's draft of the case
 * stated and not after its own entry. Reads only this case. What no ledger alone proves: a rewrite that changes the stored results, the status card and
 * the draft together with a consistent story (a sql source's rows are not in the case's own ledger but in the blob the query recorded).
 */
export function verifyStatus(caseDir: string): StatusReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let drafts = 0;
  for (const e of entries) {
    if (e.type !== "draft.revised" || !isObj(e.payload) || !isObj(e.payload.draft) || !isObj((e.payload.draft as { product?: unknown }).product)) continue;
    const draft = e.payload.draft as Entry & { type: "draft.revised" } extends { payload: { draft: infer D } } ? D : never;
    const kind = (draft.product as { kind?: unknown }).kind;
    if (kind === "status-report") {
      drafts += 1;
      if ((draft.author as { kind?: unknown }).kind !== "agent") {
        // a person's edit of a report states the numbers an earlier draft of an agent stated (their explanations are theirs to change), and no other
        const numbers = (p: unknown): string => canonical((isObj(p) && Array.isArray(p.metrics) ? { variant: p.variant, period: p.period, metrics: p.metrics.map((m: Record<string, unknown>) => ({ id: m.id, definition: m.definition, value: m.value, previous: m.previous, delta: m.delta, members: m.members ?? null })) } : null) as Json);
        const same = entries.some((x) => x.seq < e.seq && x.type === "draft.revised" && isObj(x.payload) && isObj((x.payload as { draft?: unknown }).draft) && ((x.payload as { draft: { author?: { kind?: unknown } } }).draft.author?.kind === "agent")
          && numbers((x.payload as { draft: { product?: unknown } }).draft.product) === numbers(draft.product));
        if (!same) problems.push(`draft ${draft.n}: it is a person's edit whose numbers are not those of an earlier draft of an agent`);
        continue;
      }
      const why = statusDraftProblem(caseDir, entries, e as Entry & { type: "draft.revised" });
      if (why !== null) problems.push(`draft ${draft.n}: ${why}`);
    } else if (kind === "sitrep") {
      drafts += 1;
      const asOf = draft.product.as_of;
      const author = (draft.author as { kind?: unknown }).kind;
      if (author === "agent") {
        if (asOf !== e.ts) problems.push(`draft ${draft.n}: its as_of ${String(asOf)} is not the time of its own entry, ${e.ts}`);
      } else {
        const stated = entries.some((x) => x.seq < e.seq && x.type === "draft.revised" && isObj(x.payload) && isObj((x.payload as { draft?: unknown }).draft) && (x.payload as { draft: { author?: { kind?: unknown }; product?: { as_of?: unknown } } }).draft.author?.kind === "agent"
          && (x.payload as { draft: { product: { as_of?: unknown } } }).draft.product.as_of === asOf && x.ts === asOf);
        if (!stated || (typeof asOf === "string" && asOf > e.ts)) problems.push(`draft ${draft.n}: its as_of ${String(asOf)} is not the time of an agent's draft of this case, or is after its own entry`);
      }
    }
  }
  return { ok: problems.length === 0, drafts, problems };
}

/** No line for a case with no status report or sitrep; else `status: ok, N drafts recomputed` or `status: BROKEN: <the first difference>`. */
export function statusLines(r: StatusReport): string[] {
  if (r.ok && r.drafts === 0) return [];
  return [r.ok ? `status: ok, ${r.drafts} ${r.drafts === 1 ? "draft" : "drafts"} recomputed` : `status: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

export interface GateReport { ok: boolean; checked: boolean; problems: { seq: number; status: "code_passed_gate" | "adopted_unprobed"; detail: string }[] }

/** The actor of each entry of a ledger file, by seq, read-only; null where it is not JSON. */
function actorsOf(ledgerPath: string): Map<number, unknown> {
  const db = new Database(ledgerPath, { readonly: true });
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    return new Map((db.query("SELECT seq, actor FROM entries ORDER BY seq ASC").all() as { seq: number; actor: string }[]).map((r) => [r.seq, parseJson(r.actor)?.value ?? null]));
  } finally {
    db.close();
  }
}

/** The hashes a staged lock names (its loop file and every item): what the version that was probed covers. Null when the blob is not a lock. */
function lockHashes(bytes: Uint8Array | null): Set<string> | null {
  if (bytes === null) return null;
  const x = parseJson(new TextDecoder().decode(bytes))?.value;
  if (!isObj(x) || !isObj(x.manifest) || !Array.isArray(x.items)) return null;
  const out = new Set<string>();
  if (typeof x.manifest.hash === "string") out.add(x.manifest.hash);
  for (const i of x.items) if (isObj(i) && typeof i.hash === "string") out.add(i.hash);
  return out;
}

/**
 * Two rules of the improve loop that hold in any case's ledger. (a) A gate is passed by a person; the exceptions are the plan gate of a probe child,
 * passed by improve-probe, and a probe child's run held for the person's answer to a question, which improve-probe resumes without it (passedQuestions).
 * Any other gate.passed, or resume past a question, by an actor that is not a person is code_passed_gate. (b) In an improve case, every file a person's
 * accept wrote (builder.decided accepted, its written hash) is of the change Compose chose in that run, and its hash is one the staged lock of that
 * candidate names: what was probed. Anything else accepted there is adopted_unprobed. Reads only. `checked` is true for an improve case or a probe
 * child, and for any case where a problem is found.
 */
export function verifyGates(caseDir: string): GateReport {
  const ledgerPath = join(caseDir, "ledger.sqlite");
  const { rows } = rowsOf(ledgerPath);
  const actors = actorsOf(ledgerPath);
  const problems: GateReport["problems"] = [];
  // a probe child as the fold reads one: probe.child in the commit of case.created, nowhere else
  const resumes = passedQuestions(ledgerPath);
  const probeChild = rows.some((r) => r.type === "probe.child") && resumes.state.improve.probe_of !== null;
  const improveCase = rows.some((r) => r.type === "improve.requested");
  // a persona's gate.passed is a person's in a synthetic setup only when the seats check finds it completes a quorum under a synthetic org
  const personaPasses = walkSeats(caseDir).personaPasses;
  // the entries that carry a person's authority, the same ones the fold reads from a person only (authorityVeto)
  for (const r of rows) {
    const p = r.payload;
    if (!isObj(p)) continue;
    const said = r.type === "gate.passed" ? `the ${String(p.gate)} gate was passed` : r.type === "plan.accepted" ? "the plan was accepted"
      : r.type === "proposal.accepted" && p.budget !== null ? `a budget was accepted with proposal ${String(p.proposal)}`
        : r.type === "product.published" ? "the product was published" : r.type === "card.kept" ? `card ${String(p.card)} was kept` : null;
    if (said === null) continue;
    const a = actors.get(r.seq);
    if (isObj(a) && a.kind === "human") continue;
    // a persona's pass is a person's only when the seats check finds it completes a quorum; what its publication writes with it, only beside such a pass
    if (isObj(a) && a.kind === "persona") {
      if (r.type === "gate.passed" && personaPasses.has(r.seq)) continue;
      if ((r.type === "product.published" || r.type === "card.kept") && personaPasses.size > 0) continue;
    }
    const byProbe = isObj(a) && a.kind === "system" && a.id === "improve-probe";
    if (byProbe && probeChild && (r.type === "plan.accepted" || (r.type === "gate.passed" && p.gate === "plan"))) continue;
    const who = isObj(a) && typeof a.kind === "string" ? `${a.kind}${typeof a.id === "string" ? ` ${a.id}` : ""}` : "an unreadable actor";
    problems.push({ seq: r.seq, status: "code_passed_gate", detail: `${said} by ${who}` });
  }
  problems.push(...resumes.problems);
  problems.sort((a, b) => a.seq - b.seq);
  if (improveCase) {
    let candidates = new Map<string, { change: string; lock: unknown }>();
    let chosen: string | null = null;
    for (const r of rows) {
      const p = r.payload;
      if (!isObj(p)) continue;
      if (r.type === "improve.selected") { candidates = new Map(); chosen = null; continue; }
      if (r.type === "improve.candidate" && typeof p.candidate === "string" && typeof p.change === "string") { candidates.set(p.candidate, { change: p.change, lock: p.status === "staged" ? p.lock : null }); continue; }
      if (r.type === "compose.chosen") { chosen = typeof p.candidate === "string" ? p.candidate : null; continue; }
      if (r.type !== "builder.decided" || p.accepted !== true) continue;
      const c = chosen === null ? undefined : candidates.get(chosen);
      if (c === undefined || c.change !== p.change) {
        problems.push({ seq: r.seq, status: "adopted_unprobed", detail: `change ${String(p.change)} was accepted, and it is not the candidate Compose chose` });
        continue;
      }
      const covered = lockHashes(blobOf(caseDir, c.lock));
      if (covered === null || typeof p.written !== "string" || !covered.has(p.written)) {
        problems.push({ seq: r.seq, status: "adopted_unprobed", detail: `file ${String(p.file)} of change ${c.change} was written as bytes the probed version of ${chosen} does not name` });
      }
    }
  }
  return { ok: problems.length === 0, checked: improveCase || probeChild || problems.length > 0, problems };
}

/**
 * The resumes that went on past what only a person may: a run held for the person's answer to a question resumed by an actor that is not a person,
 * but for improve-probe in a probe child (no person is there to answer; the question stays asked); and any run.resumed by improve-probe but that one
 * and the resume of an interrupted probe child. Each is judged against the fold just before it; the fold at the end is returned with them.
 */
function passedQuestions(ledgerPath: string): { problems: GateReport["problems"]; state: CaseState } {
  const out: GateReport["problems"] = [];
  let s = initial();
  for (const e of entriesOf(ledgerPath)) {
    if (e.type === "run.resumed") {
      const a = e.actor as unknown;
      const human = isObj(a) && a.kind === "human";
      const byProbe = isObj(a) && a.kind === "system" && a.id === "improve-probe";
      const onQuestion = s.run.status === "paused" && s.run.hold?.kind === "question";
      const child = s.improve.probe_of !== null;
      const who = isObj(a) && typeof a.kind === "string" ? `${a.kind}${typeof a.id === "string" ? ` ${a.id}` : ""}` : "an unreadable actor";
      if (byProbe && !child) {
        out.push({ seq: e.seq, status: "code_passed_gate", detail: onQuestion ? `the person's question was passed over by ${who}, outside a probe child` : `a run was resumed by ${who}, outside a probe child` });
      } else if (byProbe && !onQuestion && s.run.status !== "interrupted") {
        out.push({ seq: e.seq, status: "code_passed_gate", detail: `a run ${s.run.status === "paused" ? `held on ${s.run.pause_reason ?? "a pause"}` : `that was ${s.run.status}`} was resumed by ${who}` });
      } else if (!human && !byProbe && onQuestion) {
        out.push({ seq: e.seq, status: "code_passed_gate", detail: `the person's question was passed over by ${who}` });
      }
    }
    s = apply(s, e);
  }
  return { problems: out, state: s };
}

/** No line for a case that is neither an improve case nor a probe child and holds no problem; else `gates: ok` or one BROKEN line per problem. */
export function gateLines(r: GateReport): string[] {
  if (!r.checked) return [];
  if (r.ok) return ["gates: ok, every gate a person's but a probe child's plan gate and its questions passed over, and every adopted file the probed version's"];
  return r.problems.map((x) => `gates: BROKEN at seq ${x.seq}: ${x.detail}`);
}

// ---------- anchors ----------

export interface AnchorReport { ok: boolean; matched: number; problems: string[]; notChecked: string[] }

/** The workbench chain a case's folder sits beside, when it sits in a data folder (`<data>/cases/CASE-N`). */
export const chainBeside = (caseDir: string): string => join(dirname(dirname(resolve(caseDir))), "workbench.sqlite");

/**
 * Each head of this case the workbench chain anchored (`case.anchored`) must still be an entry of the case with that hash: a case cut back, or
 * rewritten, after it was published or closed fails. A chain that is not there, or cannot be read, leaves the anchors not checked. An anchor
 * naming another first entry belongs to another case that had this id; one written before anchors named it is held to this case. Reads only.
 */
export function verifyAnchors(caseDir: string, chainPath: string | null): AnchorReport {
  const report: AnchorReport = { ok: true, matched: 0, problems: [], notChecked: [] };
  const skip = (why: string): AnchorReport => ({ ...report, notChecked: [why] });
  if (chainPath === null || !existsSync(chainPath)) return skip("no workbench chain to read this case's anchors from");
  const held = rowsOf(join(caseDir, "ledger.sqlite"));
  let anchors: unknown[];
  try {
    anchors = rowsOf(chainPath).rows.filter((r) => r.type === "case.anchored").map((r) => r.payload);
  } catch {
    return skip("the workbench chain cannot be read");
  }
  const hashes = new Map(held.rows.map((r) => [r.seq, r.hash]));
  let others = 0;
  for (const a of anchors) {
    if (!isObj(a) || a.case !== held.case || typeof a.seq !== "number" || typeof a.hash !== "string") continue;
    if (typeof a.origin === "string" && a.origin !== hashes.get(1)) { others += 1; continue; }
    if (hashes.get(a.seq) === a.hash) { report.matched += 1; continue; }
    report.ok = false;
    report.problems.push(`the workbench chain anchored entry ${a.seq} (${String(a.why)}) with hash ${a.hash.slice(0, 12)}; this case ${hashes.has(a.seq) ? "holds another entry there" : "has no such entry"}`);
  }
  if (others > 0) report.notChecked.push(`${others} anchor${others === 1 ? "" : "s"} of ${held.case} on the chain name${others === 1 ? "s" : ""} another case that had this id`);
  return report;
}

export function anchorLines(r: AnchorReport): string[] {
  const out = r.problems.map((p) => `anchors: BROKEN: ${p}`);
  if (r.ok && r.matched > 0) out.push(`anchors: ok, ${r.matched} head${r.matched === 1 ? " the workbench chain anchored is an entry" : "s the workbench chain anchored are entries"} of this case`);
  return [...out, ...r.notChecked.map((n) => `anchors: NOT CHECKED: ${n}`)];
}

// ---------- the memory store (slice 13) ----------

/** Every entry of a ledger file, read-only, as Ledger reads them: a row whose actor or payload is not JSON has them null, so the fold skips it. */
export function entriesOf(ledgerPath: string): Entry[] {
  const db = new Database(ledgerPath, { readonly: true });
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    const meta = db.query("SELECT value FROM meta WHERE key = 'case_id'").get() as { value: string } | null;
    return (db.query("SELECT * FROM entries ORDER BY seq ASC").all() as LedgerRow[]).map((row): Entry => {
      const actor = parseJson(row.actor);
      const payload = parseJson(row.payload);
      return {
        seq: row.seq, ts: row.ts, case: meta?.value ?? "", actor: (actor?.value ?? null) as unknown as Actor, type: row.type as EntryType,
        payload: (actor === null || payload === null ? null : payload.value) as unknown as Entry["payload"],
        cause: row.cause, run: row.run, stage: row.stage, job: row.job, prev_hash: row.prev_hash, hash: row.hash,
      } as Entry;
    });
  } finally {
    db.close();
  }
}

const NOT_ITS_HASH = "its recorded hash is not the hash of what it says";

/** The store's chain and blobs (verifyLedger), and each lesson: its recorded hash is lessonHash of what was proposed, and nothing was skipped by the fold. */
export function verifyMemory(storeDir: string): VerifyReport & { lessons: { ok: boolean; bad: { lesson: string; reason: string }[]; skipped: number } } {
  const ledgerPath = join(storeDir, "ledger.sqlite");
  const report = verifyLedger(ledgerPath, join(storeDir, "blobs"));
  const entries = entriesOf(ledgerPath);
  const bad: { lesson: string; reason: string }[] = [];
  for (const e of entries) {
    if (e.type !== "lesson.proposed" || !isObj(e.payload)) continue;
    const p = e.payload as unknown as LessonDraft & { lesson: unknown; hash: unknown };
    let hash: string | null;
    try {
      hash = lessonHash({ case_type: p.case_type, title: p.title, text: p.text, triggers: p.triggers, marking: p.marking, supersedes: p.supersedes, ...(p.compartments === undefined ? {} : { compartments: p.compartments }) });
    } catch {
      hash = null;
    }
    if (hash !== p.hash) bad.push({ lesson: typeof p.lesson === "string" ? p.lesson : `entry ${e.seq}`, reason: NOT_ITS_HASH });
  }
  const skipped = foldLessons(entries).skipped.length;
  const lessons = { ok: bad.length === 0 && skipped === 0, bad, skipped };
  return { ...report, ok: report.ok && report.case === MEMORY_CHAIN && lessons.ok, lessons };
}

export interface MemoryLinkReport { ok: boolean; links: { seq: number; lesson: string; status: "matches" | "store_differs" | "not_this_store" | "not_in_store" }[] }

/** For each memory.bound of the case, each locked lesson against the store here. A lock from another store (another origin) is `not_this_store` and does not fail the report. */
export function verifyMemoryLinks(caseDir: string, storeDir: string): MemoryLinkReport {
  const bound = rowsOf(join(caseDir, "ledger.sqlite")).rows.filter((r) => r.type === "memory.bound");
  const storeLedger = join(storeDir, "ledger.sqlite");
  // read-only: a store that is not there is made by nothing here, and every lock is then another store's
  const entries = existsSync(storeLedger) ? entriesOf(storeLedger) : [];
  const origin = entries[0]?.hash ?? null;
  const state = foldLessons(entries);
  const links: MemoryLinkReport["links"] = [];
  for (const r of bound) {
    const p = r.payload;
    if (!isObj(p) || !isObj(p.store) || !Array.isArray(p.lessons)) continue;
    const ours = origin !== null && p.store.origin === origin;
    for (const l of p.lessons) {
      if (!isObj(l) || typeof l.lesson !== "string" || typeof l.hash !== "string") continue;
      const held = Object.hasOwn(state.lessons, l.lesson) ? state.lessons[l.lesson]! : null;
      const status = !ours ? "not_this_store" : held === null ? "not_in_store" : held.hash === l.hash ? "matches" : "store_differs";
      links.push({ seq: r.seq, lesson: l.lesson, status });
    }
  }
  return { ok: links.every((l) => l.status === "matches" || l.status === "not_this_store"), links };
}

export function hasLedger(caseDir: string): boolean {
  return existsSync(join(caseDir, "ledger.sqlite"));
}

/** One line per published bundle that is not ok, and one per folder no entry records. */
export function publishedLines(p: PublishedReport): string[] {
  return [
    ...p.bundles.filter((b) => b.state !== "ok").map((b) => `published/${b.n}: ${b.state} (entry ${b.seq}): ${b.detail}`),
    ...p.unrecorded.map((name) => `published/${name}: no entry records this folder`),
  ];
}

const TRUNCATION_NOTE = "compare the head with one recorded elsewhere: removing the newest entries cannot be detected from this file alone";

/**
 * The command's output. The first line is the verdict: BROKEN whenever the report is not ok. The head
 * is printed in full, since comparing it with one recorded elsewhere is the only way to notice the
 * newest entries were removed. Each bad blob gets a line naming its hash and the entry that references it.
 */
export function formatReport(r: VerifyReport): string {
  const missing = r.blobs.bad.filter((b) => b.state === "missing").length;
  const corrupt = r.blobs.bad.filter((b) => b.state === "corrupt").length;
  const malformed = r.blobs.bad.length - missing - corrupt;
  const intact = `chain intact · ${r.entries} entries · head ${r.head}`;
  const first = r.firstBad
    ? `case ${r.case}: BROKEN at entry ${r.firstBad.seq} (${r.firstBad.reason})`
    : r.published !== undefined && !r.published.ok && r.blobs.bad.length === 0
      ? `case ${r.case}: BROKEN · ${r.published.bundles.filter((b) => b.state !== "ok").length + r.published.unrecorded.length} published item${r.published.bundles.filter((b) => b.state !== "ok").length + r.published.unrecorded.length === 1 ? "" : "s"} not as recorded · ${intact}`
    : r.blobs.bad.length > 0
      ? `case ${r.case}: BROKEN · ${r.blobs.bad.length} blob${r.blobs.bad.length === 1 ? "" : "s"} ${malformed > 0 ? "missing, corrupt or malformed" : "missing or corrupt"} · ${intact}`
      : `case ${r.case}: ${intact}`;
  let blobLine = `blobs: ${r.blobs.referenced} referenced · ${missing} missing · ${corrupt} corrupt`;
  if (malformed > 0) blobLine += ` · ${malformed} malformed reference${malformed === 1 ? "" : "s"}`;
  if (r.blobs.lookalikes > 0) blobLine += ` · ${r.blobs.lookalikes} look-alike${r.blobs.lookalikes === 1 ? "" : "s"} outside reference fields, not checked`;
  const lines = [first, blobLine, ...r.blobs.bad.map((b) => `  ${b.state} blob ${b.blob}, referenced by entry ${b.seq}`)];
  if (r.published !== undefined) lines.push(...publishedLines(r.published));
  if (r.firstBad === null) lines.push(TRUNCATION_NOTE);
  return lines.join("\n");
}


// ---------- seats (slice 17) ----------

export interface SeatsReport {
  ok: boolean;
  /** True when the case holds a gate.waiting with a rule, a gate.signed, or a problem: only then is a line printed. */
  checked: boolean;
  /** The waits of a gate with a rule that hold at least one sign-off. */
  gates: number;
  /** gate.signed entries by a person; by a persona (simulated, never counted with the real ones); and the people's that a policy let past a clause. */
  real: number;
  simulated: number;
  by_policy: number;
  /** The first difference, at the entry where it is seen. */
  problem: { seq: number; reason: string } | null;
}

const SEAT_START: ReadonlySet<string> = new Set(["loop.bound", "memory.bound", "register.bound", "org.bound"]);
/** What a persona may write: its sign-off, the gate that sign-off passes and its decision, and the publication's entries in that commit. */
const PERSONA_SIGNS: ReadonlySet<string> = new Set(["gate.signed", "gate.passed", "decision.recorded", "evidence.frozen", "exhibit.transferred", "hold.placed", "hold.released", "action.signed"]);
const PERSONA_PUBLISHES: ReadonlySet<string> = new Set(["decision.recorded", "register.requested", "card.kept", "lane.created", "product.published"]);
const actorText = (a: unknown): string => (isObj(a) && typeof a.kind === "string" ? `${a.kind}${typeof a.id === "string" ? ` ${a.id}` : ""}` : "an unreadable actor");
const listText = (xs: readonly string[]): string => `[${xs.join(", ")}]`;

class SeatBroken extends Error {
  constructor(readonly seq: number, reason: string) {
    super(reason);
  }
}

interface SeatWait {
  /** Each signer's latest sign-off in this wait, with the draft it signs (at a publish gate only those on the latest draft count). */
  gate: "plan" | "publish"; rule: EffectiveRule; seq: number; signoffs: (SignOff & { on: string | null; terms?: string })[]; draft: string | null;
  /** The sign-off that completed the quorum, and the decision it made at a decision gate. */
  done: { seq: number; ts: string; actor: unknown; decision: Decision | null; counted: SignOff[] } | null;
}

/**
 * The org each run bound: for each run.started, the org.bound of its start commit (the entries just before it, of its time, that bind the run),
 * read from its blob. A blob that is missing, is not JSON, whose sha256 is not the entry's hash, or that is not the org the entry names, is a
 * problem at that org.bound; so is an org.bound anywhere but a start commit.
 */
export function orgsOfRuns(caseDir: string, entries: readonly Entry[]): Map<number, Org> {
  const out = new Map<number, Org>();
  const inStart = new Set<number>();
  const read = (b: Entry): Org => {
    const p = b.payload as unknown as Record<string, unknown>;
    const bytes = blobOf(caseDir, p.blob);
    if (bytes === null) throw new SeatBroken(b.seq, "the org blob org.bound names is missing or corrupt");
    if (sha256Hex(bytes) !== p.hash) throw new SeatBroken(b.seq, "the org blob's sha256 is not the hash org.bound records");
    const body = parseJson(new TextDecoder().decode(bytes))?.value;
    if (!isObj(body) || typeof body.id !== "string" || !Array.isArray(body.seats) || !Array.isArray(body.persons) || !Array.isArray(body.personas) || !isObj(body.policy)) {
      throw new SeatBroken(b.seq, "the org blob org.bound names is not an org");
    }
    if (body.id !== p.org || body.version !== p.version || (body.synthetic === true) !== (p.synthetic === true)) {
      throw new SeatBroken(b.seq, "org.bound does not name the org its blob holds (its id, version and synthetic mark)");
    }
    // the org the loader would load, and exactly the bytes it binds: a forged org (a policy its persons forbid, a seat no role justifies) is not one
    const problem = orgProblem(body, { synthetic: body.synthetic === true, ...orgKinds() });
    if (problem !== null) throw new SeatBroken(b.seq, `the org blob org.bound names does not load: ${problem}`);
    if (canonical(orgOf(body) as unknown as Json) !== new TextDecoder().decode(bytes)) throw new SeatBroken(b.seq, "the org blob org.bound names is not the org as the loader binds it");
    return body as unknown as Org;
  };
  entries.forEach((e, i) => {
    if (e.type !== "run.started") return;
    for (let j = i - 1; j >= 0 && entries[j]!.ts === e.ts && SEAT_START.has(entries[j]!.type); j--) {
      const b = entries[j]!;
      if (b.type !== "org.bound") continue;
      inStart.add(b.seq);
      out.set(e.seq, read(b));
    }
  });
  // the one other place an org is bound: a receiver binds its synthetic org just before a persona decides its request (the entry right before the decision), read like any other
  entries.forEach((e, i) => {
    if (e.type !== "org.bound" || inStart.has(e.seq)) return;
    const next = entries[i + 1];
    if (next === undefined || (next.type !== "handoff.accepted" && next.type !== "handoff.declined") || next.actor?.kind !== "persona") return;
    read(e);
    inStart.add(e.seq);
  });
  for (const e of entries) if (e.type === "org.bound" && !inStart.has(e.seq)) throw new SeatBroken(e.seq, "an org.bound outside a run's start commit");
  return out;
}

/** The loop each run bound: for each run.started, the loop.bound of its start commit, its loop id and its lock read from its blob. */
export function loopsOfRuns(caseDir: string, entries: readonly Entry[]): Map<number, { loop: string; lock: unknown }> {
  const out = new Map<number, { loop: string; lock: unknown }>();
  entries.forEach((e, i) => {
    if (e.type !== "run.started") return;
    for (let j = i - 1; j >= 0 && entries[j]!.ts === e.ts && SEAT_START.has(entries[j]!.type); j--) {
      const b = entries[j]!;
      if (b.type !== "loop.bound") continue;
      const bytes = blobOf(caseDir, b.payload.lock);
      out.set(e.seq, { loop: b.payload.loop, lock: bytes === null ? null : parseJson(new TextDecoder().decode(bytes))?.value ?? null });
    }
  });
  return out;
}

/**
 * The rule a gate.waiting of a bound run must record, recomputed as the engine computes it: the stage manifest the run's lock names (its
 * bytes, kept in the case's blobs under the lock's hash when the run bound an org or a gate has a rule), its signers and decision,
 * strengthened by the run's bound org. Null for a gate with no rule; a string for why it cannot be recomputed.
 */
function ruleOfBoundStage(caseDir: string, bound: { loop: string; lock: unknown }, stageId: string, org: Org | null): EffectiveRule | null | string {
  const items = isObj(bound.lock) && Array.isArray(bound.lock.items) ? bound.lock.items : null;
  if (items === null) return "the lock its run bound is missing or is not a lock";
  const item = items.find((x) => isObj(x) && x.kind === "stage" && x.id === stageId);
  if (!isObj(item) || typeof item.hash !== "string") return `the lock its run bound names no stage ${stageId}`;
  const bytes = blobOf(caseDir, { blob: item.hash });
  if (bytes === null) return `the stage manifest of ${stageId} its run bound (${item.hash}) is not in the case`;
  let body: unknown = null;
  try { body = Bun.YAML.parse(new TextDecoder().decode(bytes)); } catch { body = null; }
  if (!isObj(body)) return `the stage manifest of ${stageId} its run bound cannot be read`;
  const gate = body.gate === "plan" || body.gate === "publish" || body.gate === "adopt" ? body.gate : null;
  const stage: StageGate = { gate, ...(body.signers === undefined ? {} : { signers: body.signers as StageGate["signers"] }), ...(body.decision === undefined ? {} : { decision: body.decision as StageGate["decision"] }) };
  const rule = effectiveRule(stage, org, bound.loop, stageId);
  return rule !== null && "problem" in rule ? rule.problem : rule;
}

/** The hash of the stage manifest a run's lock names for `stageId`, or null. */
function lockStage(bound: { lock: unknown }, stageId: string): string | null {
  const items = isObj(bound.lock) && Array.isArray(bound.lock.items) ? bound.lock.items : [];
  const item = items.find((x) => isObj(x) && x.kind === "stage" && x.id === stageId);
  return isObj(item) && typeof item.hash === "string" ? item.hash : null;
}

/** Whether every entry from index `from` to index `to` is of one commit: consecutive, at one instant (a commit is stamped once). */
const oneCommit = (entries: readonly Entry[], from: number, to: number): boolean => {
  for (let i = from + 1; i <= to; i++) if (entries[i]!.ts !== entries[from]!.ts) return false;
  return true;
};
/**
 * Whether the entries after the sign-off at index `from`, to index `to`, are of its commit: consecutive, at its instant, and each naming it
 * as its cause, which the sign-off's commit writes (signedCommit) and no other commit does. Equal times alone would join two commits made at
 * one instant (a frozen clock).
 */
const inSignedCommit = (entries: readonly Entry[], from: number, to: number): boolean => {
  const signed = entries[from]!;
  for (let i = from + 1; i <= to; i++) if (entries[i]!.ts !== signed.ts || entries[i]!.cause !== signed.seq) return false;
  return true;
};

/** The sign-off a gate.signed entry is, as the decision reads it. */
function signOffOfEntry(e: Entry & { type: "gate.signed" }, signer: Signer): SignOff {
  const p = e.payload;
  return {
    seq: e.seq, signer, seat: p.seat,
    ...(p.option !== undefined ? { option: p.option } : {}),
    ...(p.conditions !== undefined ? { conditions: [...p.conditions] } : {}),
    ...(p.expiry !== undefined ? { expiry: p.expiry } : {}),
    ...(p.simulated === true ? { simulated: true as const } : {}),
    ...(p.by_policy !== undefined ? { by_policy: [...p.by_policy] } : {}),
  };
}

/** The walk of verifySeats: the report, and the seq of each gate.passed a persona wrote that completes a quorum as the rules say. */
function walkSeats(caseDir: string): { report: SeatsReport; personaPasses: Set<number> } {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const counts = { gates: 0, real: 0, simulated: 0, by_policy: 0 };
  const personaPasses = new Set<number>();
  let checked = false;
  try {
    const orgs = orgsOfRuns(caseDir, entries);
    const loops = loopsOfRuns(caseDir, entries);
    let org: Org | null = null;
    let loop: { loop: string; lock: unknown } | null = null;
    let wait: (SeatWait & { signed: boolean }) | null = null;
    /** The commit of a gate passed by a sign-off: its time, its actor, whether it decides and whether its decision was seen, and what counted. */
    let passed: { index: number; ts: string; signed: number; actor: unknown; decision: Decision | null; decided: boolean; counted: SignOff[]; rule: EffectiveRule; draft: string | null } | null = null;
    let s = initial();
    /** Whether a gate.waiting of this case named its stage's kept manifest: from then on every gate of a bound run does (final review 5). */
    let marked = false;
    /** Whether the run in progress bound an org, recorded a rule or named a kept manifest: its gates' rules must then be recomputable. */
    let kept = false;
    /** A request for another plan passed a plan gate with a rule: no plan is accepted until a new one is proposed (final review 6). */
    let replanned = false;
    const closeCommit = (i: number): void => {
      if (passed === null) return;
      if (i < entries.length && entries[i]!.ts === passed.ts && entries[i]!.cause === passed.signed) return;
      if (passed.decision !== null && !passed.decided) throw new SeatBroken(entries[passed.index]!.seq, "a decision gate was passed and no decision.recorded is in its commit");
      passed = null;
    };
    for (let i = 0; i < entries.length; i++) {
      closeCommit(i);
      const e = entries[i]!;
      const a = e.actor as unknown;
      if (!isObj(a)) { s = apply(s, e); continue; }
      const shape = seatsShapeProblem(e);
      if (shape !== null && (e.type === "gate.signed" || e.type === "decision.recorded" || e.type === "org.bound" || e.type === "gate.waiting")) throw new SeatBroken(e.seq, shape);
      if (e.type === "run.started") { org = orgs.get(e.seq) ?? null; loop = loops.get(e.seq) ?? null; kept = org !== null; replanned = false; }
      const theOrg = (who: string): Org => org ?? smallOrg(who);
      // a persona: listed by a synthetic bound org, and only on its sign-off, the gate it passes and that commit's decision and publication
      // (the acceptance or decline of a handoff is a request decided before the receiver's run binds its org: verifyHandoffs checks its seat against the sender's)
      if (a.kind === "persona" && e.type !== "handoff.accepted" && e.type !== "handoff.declined") {
        checked = true;
        const inPublish = passed !== null && signerKeyOf(passed.actor) === signerKeyOf(a) && PERSONA_PUBLISHES.has(e.type);
        if (!PERSONA_SIGNS.has(e.type) && !inPublish) throw new SeatBroken(e.seq, `a persona wrote ${e.type}; a persona writes only a sign-off, the gate it passes, its decision and its publication`);
        const o = theOrg(String(a.id));
        if (!o.synthetic) throw new SeatBroken(e.seq, `a persona signs only under a synthetic org; ${o.id} is not one`);
        const listed = o.personas.find((x) => x.id === a.id);
        if (listed === undefined) throw new SeatBroken(e.seq, `org ${o.id} lists no persona ${String(a.id)}`);
        if (listed.seat !== a.seat) throw new SeatBroken(e.seq, `persona ${listed.id} plays seat ${listed.seat}, not ${String(a.seat)}`);
      }
      switch (e.type) {
        case "gate.waiting": {
          const rule = e.payload.signers;
          // a bound run's recorded rule is the one its loop and org make: a forged weaker rule (or none) does not verify. A run that bound no
          // loop (a legacy pipeline) names no stage manifest, and a run with no org and no rule recorded keeps none unless a stage names one
          const manifest = e.payload.manifest;
          if (manifest !== undefined) {
            const named = loop === null || s.run.current === null ? null : lockStage(loop, s.run.current);
            if (named === null || manifest.blob !== named) throw new SeatBroken(e.seq, "the stage manifest this gate.waiting names is not the one its run's lock names");
            marked = true;
          } else if (marked && e.payload.gate !== "adopt" && loop !== null) {
            throw new SeatBroken(e.seq, "a gate.waiting names no kept stage manifest, after this case's gates named theirs");
          }
          if (rule !== undefined || manifest !== undefined) kept = true;
          if (e.payload.gate !== "adopt" && loop !== null && s.run.current !== null) {
            const want = ruleOfBoundStage(caseDir, loop, s.run.current, org);
            if (typeof want === "string") { if (kept) throw new SeatBroken(e.seq, want); }
            else if (canonical((want ?? null) as unknown as Json) !== canonical((rule ?? null) as unknown as Json)) {
              throw new SeatBroken(e.seq, "the rule this gate.waiting records is not the one the run's bound loop and org make");
            }
          }
          if (rule === undefined || e.payload.gate === "adopt") { wait = null; break; }
          checked = true;
          wait = { gate: e.payload.gate, rule, seq: e.seq, signoffs: [], draft: e.payload.gate === "publish" ? latestDraft(s)?.hash ?? null : null, done: null, signed: false };
          break;
        }
        case "gate.signed": {
          checked = true;
          const p = e.payload;
          const signer = signerOf(e.actor);
          if (signer === null) throw new SeatBroken(e.seq, `a sign-off is a person's or a persona's, not ${actorText(a)}'s`);
          if (wait === null || wait.gate !== p.gate || wait.rule.stage !== p.stage) throw new SeatBroken(e.seq, "a sign-off at a gate whose gate.waiting names no seats");
          if (s.run.status !== "waiting" || s.run.waiting !== p.gate) throw new SeatBroken(e.seq, `a sign-off at the ${p.gate} gate while the run does not wait there`);
          if (wait.done !== null) throw new SeatBroken(e.seq, "a sign-off after the quorum was complete");
          const where = p.gate === "publish" ? { draft_hash: latestDraft(s)?.hash ?? null, plan: null } : { draft_hash: null, plan: s.plan.current?.id ?? null };
          if (p.draft_hash !== where.draft_hash || p.plan !== where.plan) throw new SeatBroken(e.seq, `the sign-off names ${p.gate === "publish" ? `draft ${String(p.draft_hash)}` : `plan ${String(p.plan)}`}, not the one the gate waits on`);
          const o = theOrg(signerId(signer));
          if ("persona" in signer) {
            if (p.simulated !== true || typeof p.played_by !== "string") throw new SeatBroken(e.seq, "a persona's sign-off is simulated: true, played by a person");
          } else if (p.simulated !== undefined || p.played_by !== undefined) {
            throw new SeatBroken(e.seq, "a person's sign-off is never simulated");
          }
          const q = qualifies(o, wait.rule, signer, p.seat, e.ts);
          if (q !== null) throw new SeatBroken(e.seq, q);
          if (wait.rule.options === null) {
            if (p.option !== undefined || p.conditions !== undefined || p.expiry !== undefined) throw new SeatBroken(e.seq, "a sign-off names an option at a gate that offers none");
          } else {
            const option = wait.rule.options.find((x) => x.id === p.option);
            if (option === undefined) throw new SeatBroken(e.seq, `${String(p.option)} is not an option of this gate`);
            const why = signoffProblem(option, p.conditions ?? [], p.expiry ?? null, e.ts, p.note);
            if (why !== null) throw new SeatBroken(e.seq, why);
          }
          const verdict = sodVerdict(o, wait.rule, signer, e.ts, sodContextOf(entries, e.seq));
          if ("problem" in verdict) throw new SeatBroken(e.seq, verdict.problem);
          const recorded = p.by_policy ?? [];
          if (canonical(recorded as unknown as Json) !== canonical(verdict.by_policy as unknown as Json)) {
            throw new SeatBroken(e.seq, `by_policy is ${listText(recorded)} and the policy waives ${verdict.by_policy.length === 0 ? "nothing" : verdict.by_policy.join(", ")}`);
          }
          // slice 23: the sign-offs of a plan gate of more than one signer each sign the terms of the acceptance; no other gate's carries any
          const termed = p.gate === "plan" && wait.rule.quorum > 1;
          if (termed && !isTermsHash(p.terms)) throw new SeatBroken(e.seq, "a sign-off at a plan gate of more than one signer names no terms (the hash of the steps, budgets and scope it signs)");
          if (!termed && p.terms !== undefined) throw new SeatBroken(e.seq, "a sign-off carries terms only at a plan gate of more than one signer");
          const mine = { ...signOffOfEntry(e, signer), on: p.draft_hash, ...(p.terms === undefined ? {} : { terms: p.terms }) };
          wait.signoffs = [...wait.signoffs.filter((x) => !sameSigner(x.signer, signer)), mine];
          // as the command counts them (currentSignOffs): at a publish gate, the sign-offs on the draft it waits on
          const counting = (wait.gate === "publish" ? wait.signoffs.filter((x) => x.on === where.draft_hash) : wait.signoffs).map(({ on: _on, ...x }) => x as SignOff);
          if (wait.rule.each_seat === true) {
            const why = eachSeatProblem(o, wait.rule, counting.map((x) => ({ signer: x.signer, seat: x.seat })));
            if (why !== null) throw new SeatBroken(e.seq, why);
          }
          if (!wait.signed) { wait.signed = true; counts.gates += 1; }
          if (p.simulated === true) counts.simulated += 1;
          else { counts.real += 1; if (recorded.length > 0) counts.by_policy += 1; }
          if (wait.rule.options === null) {
            const qd = quorumOf(wait.rule, counting);
            if (qd.met) wait.done = { seq: e.seq, ts: e.ts, actor: a, decision: null, counted: qd.counted };
          } else {
            const d = decisionOf(wait.rule, counting);
            if (d !== null && "problem" in d) throw new SeatBroken(e.seq, d.problem);
            if (d !== null) {
              const seqs = new Set(d.signed_by.map((x) => x.seq));
              wait.done = { seq: e.seq, ts: e.ts, actor: a, decision: d, counted: latestSignOffs(counting).filter((x) => seqs.has(x.seq)) };
            }
          }
          break;
        }
        case "gate.passed": {
          const gate = e.payload.gate;
          const recorded = wait !== null && wait.gate === gate ? wait : null;
          wait = null;
          const unsigned = recorded === null || recorded.signoffs.length === 0;
          // the one gate code passes: a probe child's plan gate, by improve-probe, with no sign-off (Task 6, plan §6)
          const byProbe = gate === "plan" && s.improve.probe_of !== null && a.kind === "system" && a.id === PROBE_ACTOR_ID && unsigned;
          // a person's request for another plan passes the plan gate as a send-back, not a sign-off: in the request's own commit, which names it
          // as its cause (a frozen clock makes equal times no bound), and no plan is accepted after it until a new one is proposed
          const prev = i > 0 ? entries[i - 1]! : null;
          const byReplan = gate === "plan" && a.kind === "human" && prev !== null && prev.type === "plan.replan_requested" && oneCommit(entries, i - 1, i) && e.cause === prev.seq && unsigned;
          if (recorded === null) {
            if (a.kind === "persona") throw new SeatBroken(e.seq, `a persona passed the ${gate} gate, which names no seats`);
            // whatever the waits said: the gate's rule, recomputed from the run's bound stage and org, is met or there is none (final review 2)
            if (gate !== "adopt" && loop !== null && s.run.current !== null && !byProbe) {
              const want = ruleOfBoundStage(caseDir, loop, s.run.current, org);
              if (typeof want === "string") { if (kept) throw new SeatBroken(e.seq, want); }
              else if (want !== null && byReplan) replanned = true;
              else if (want !== null) throw new SeatBroken(e.seq, `the ${gate} gate's rule (${want.seats.join(" or ")}, quorum ${want.quorum}) was passed with no wait that records it and no sign-off`);
            }
            break;
          }
          const w = recorded;
          if (byProbe) break;
          if (byReplan) { replanned = true; break; }
          if (w.done === null) throw new SeatBroken(e.seq, `the ${gate} gate was passed before its quorum was complete (${latestSignOffs(w.signoffs).length} of ${w.rule.quorum})`);
          // slice 23: a persona never accepts a plan or passes its gate; a person passes a plan gate whose quorum personas' sign-offs completed, in a commit of their own
          if (gate === "plan" && a.kind === "persona") throw new SeatBroken(e.seq, "a persona never passes a plan gate: the person accepts the plan");
          if (gate === "plan" && a.kind === "human" && isObj(w.done.actor) && w.done.actor.kind === "persona") break;
          const from = entries.findIndex((x) => x.seq === w.done!.seq);
          if (!inSignedCommit(entries, from, i)) throw new SeatBroken(e.seq, `the ${gate} gate was passed outside the commit of the sign-off that completed its quorum`);
          if (canonical(a as unknown as Json) !== canonical(w.done.actor as Json)) throw new SeatBroken(e.seq, "the gate.passed is not by the signer who completed the quorum");
          if (a.kind === "persona") personaPasses.add(e.seq);
          passed = { index: i, ts: e.ts, signed: w.done.seq, actor: a, decision: w.done.decision, decided: false, counted: w.done.counted, rule: w.rule, draft: w.draft };
          break;
        }
        case "decision.recorded": {
          checked = true;
          if (passed === null || passed.decision === null || passed.decided) throw new SeatBroken(e.seq, "a decision.recorded outside the commit of a decision gate's completing sign-off");
          const d = passed.decision;
          const want = { stage: passed.rule.stage, draft_hash: latestDraft(s)?.hash ?? null, option: d.option, conditions: d.conditions, expiry: d.expiry, authority: passed.rule.seats, signed_by: d.signed_by };
          if (canonical(e.payload as unknown as Json) !== canonical(want as unknown as Json)) throw new SeatBroken(e.seq, "decision.recorded is not the decision its sign-offs make");
          passed.decided = true;
          break;
        }
        case "product.published": {
          if (passed === null) break;
          const simulated = passed.counted.some((x) => x.simulated === true);
          if ((e.payload.simulated === true) !== simulated) throw new SeatBroken(e.seq, "product.published is simulated exactly when a counted sign-off was");
          const body = parseJson(new TextDecoder().decode(blobOf(caseDir, e.payload.bundle) ?? new Uint8Array()))?.value;
          if (!isObj(body) || !isObj(body.manifest) || !isObj(body.files)) throw new SeatBroken(e.seq, "the bundle of a signed gate cannot be read");
          if ((body.manifest.simulated === true) !== simulated) throw new SeatBroken(e.seq, "the bundle's manifest is simulated exactly when a counted sign-off was");
          if (passed.decision !== null) {
            const dr = typeof body.files["decision-record.json"] === "string" ? parseJson(body.files["decision-record.json"])?.value : null;
            const { option, conditions, expiry, signed_by } = passed.decision;
            if (!isObj(dr) || canonical(dr.decision as Json) !== canonical({ option, conditions, expiry } as unknown as Json) || canonical(dr.signed_by as Json) !== canonical(signed_by as unknown as Json)) {
              throw new SeatBroken(e.seq, "the bundle's decision-record.json is not the decision recorded");
            }
          }
          break;
        }
        // a new draft at a publish gate keeps the wait: only the sign-offs on the latest draft count. A stage started leaves the gate.
        case "plan.proposed":
          replanned = false;
          break;
        case "plan.accepted": {
          if (replanned) throw new SeatBroken(e.seq, "a plan was accepted after a request for another plan, before a new plan was proposed");
          // slice 23: a plan gate of more than one signer is passed on the terms every counted sign-off signed, once its quorum is complete
          if (wait !== null && wait.gate === "plan" && wait.rule.quorum > 1) {
            checked = true;
            if (wait.done === null) throw new SeatBroken(e.seq, `the plan was accepted before the quorum of its gate was complete (${latestSignOffs(wait.signoffs).length} of ${wait.rule.quorum})`);
            const pa = e.payload;
            const scopeHash = typeof (pa as { scope_hash?: unknown }).scope_hash === "string" ? (pa as { scope_hash: string }).scope_hash : null;
            const want = planTerms(pa.steps, pa.budgets, scopeHash);
            const lie = latestSignOffs(wait.signoffs).find((x) => (x as { terms?: string }).terms !== want);
            if (lie !== undefined) throw new SeatBroken(e.seq, `the plan was accepted on terms (steps, budgets and scope) other than those ${signerId(lie.signer)} signed as ${lie.seat}`);
          }
          break;
        }
        case "stage.started":
        case "publish.rejected":
        case "plan.denied":
        case "run.finished":
          wait = null;
          break;
        default:
          break;
      }
      s = apply(s, e);
    }
    closeCommit(entries.length);
  } catch (err) {
    if (!(err instanceof SeatBroken)) throw err;
    return { report: { ok: false, checked: true, ...counts, problem: { seq: err.seq, reason: err.message } }, personaPasses };
  }
  return { report: { ok: true, checked, ...counts, problem: null }, personaPasses };
}

const signerKeyOf = (a: unknown): string => (isObj(a) ? `${String(a.kind)}:${String(a.id)}` : "");

/**
 * Every seat sign-off recomputed from the case's own ledger and the blob of the org each run bound (its start commit's org.bound; the small-org
 * default when that run bound none), at each entry's time: the seat held and accepted, the option's rules, separation of duties (and exactly
 * what the single-signer policy waived), simulated exactly for a persona under a synthetic org that lists it, the gate passed in the commit
 * of the sign-off that completes the quorum by that signer (a probe child's plan gate passed by improve-probe, and a person's request for
 * another plan, are the gates passed with none), the decision code makes from them, and the publication's simulated mark. Reads only.
 */
export function verifySeats(caseDir: string): SeatsReport {
  return walkSeats(caseDir).report;
}

/** No line for a case with no gate.waiting that carries a rule and no gate.signed; else the one seats line. */
export function seatLines(r: SeatsReport): string[] {
  if (!r.checked) return [];
  if (!r.ok) return [`seats: BROKEN at seq ${r.problem!.seq}: ${r.problem!.reason}`];
  return [`seats: ok, ${r.gates} ${r.gates === 1 ? "gate" : "gates"} signed by seat (${r.real} real, ${r.simulated} simulated and not counted, ${r.by_policy} by policy)`];
}

// ---------- the criterion (slice 21) ----------

export interface CriterionReport { ok: boolean; cards: number; problem: string | null }

/** The register.bound of the run a card was made in: the last one in that run's start commit, or null (a run that read no register). */
function boundOfRun(entries: readonly Entry[], run: string | null): Entry | null {
  const started = entries.find((e) => e.type === "run.started" && isObj(e.payload) && e.payload.run === run);
  if (started === undefined) return null;
  for (let i = entries.indexOf(started) - 1; i >= 0 && entries[i]!.ts === started.ts && SEAT_START.has(entries[i]!.type); i--) if (entries[i]!.type === "register.bound") return entries[i]!;
  return null;
}

/** The manifest a run's lock names for (stage, kind, id): its hash, or null. */
function lockItemHash(entries: readonly Entry[], caseDir: string, run: string | null, stage: string, kind: string, id: string): string | null {
  const started = entries.find((e) => e.type === "run.started" && isObj(e.payload) && e.payload.run === run);
  if (started === undefined) return null;
  const bound = loopsOfRuns(caseDir, entries).get(started.seq);
  const items = bound !== undefined && isObj(bound.lock) && Array.isArray(bound.lock.items) ? bound.lock.items : [];
  const item = items.find((x) => isObj(x) && x.kind === kind && x.id === id && x.stage === stage);
  return isObj(item) && typeof item.hash === "string" ? item.hash : null;
}

const yamlBody = (bytes: Uint8Array | null): Record<string, unknown> | null => {
  if (bytes === null) return null;
  try { const b = Bun.YAML.parse(new TextDecoder().decode(bytes)); return isObj(b) ? b : null; } catch { return null; }
};

/** Why one criterion card is not what its recorded inputs give, or null. */
function criterionCardProblem(caseDir: string, entries: readonly Entry[], at: Entry, card: Card): string | null {
  const bytes = blobOf(caseDir, card.derived?.inputs);
  let inputs: unknown = null;
  try { inputs = bytes === null ? null : JSON.parse(new TextDecoder().decode(bytes)); } catch { inputs = null; }
  if (!isCriterionInputs(inputs)) return "its inputs blob is missing or is not criterion inputs";
  const before = fold(entries as Entry[], at.seq - 1);
  const plan = before.plan;
  if (plan.current === null || plan.status !== "accepted") return "there was no accepted plan when it was made";
  const current = plan.current;
  const accepted = entries.findLast((e) => e.seq < at.seq && e.type === "plan.accepted" && isObj(e.payload) && e.payload.plan === current.id);
  const actor = accepted?.actor as Actor | null | undefined;
  const byProbe = isObj(actor) && actor.kind === "system" && actor.id === "improve-probe" && before.improve.probe_of?.plan_gate === "accept";
  if (!isObj(actor) || (actor.kind !== "human" && !byProbe)) return `the plan it tests was accepted by ${isObj(actor) ? `${actor.kind} ${actor.id}` : "nobody"}, not by a person or improve-probe in a probe child`;
  const rows = new Map<string, { columns: string[]; rows: Json[][] }>();
  for (const r of inputs.results) {
    const q = Object.values(before.queries).find((x) => x.status === "done" && x.purpose === "result" && x.result?.blob === r.blob);
    if (q === undefined) return `the result blob ${r.blob} is not the query.result of a finished query of this case`;
    if (q.step !== r.step || q.pivot !== r.pivot || q.card !== r.card) return `the result blob ${r.blob} is not the result of step ${r.step}, pivot ${r.pivot}, card ${r.card}`;
    if (!plan.accepted_steps.includes(r.step) || !current.steps.some((s) => s.id === r.step)) return `step ${r.step} is not an accepted step of the plan`;
    const partial = q.coverage !== null && q.coverage.kind === "partial" ? q.coverage.reason : null;
    if ((r.partial ?? null) !== partial) return `the result blob ${r.blob} is recorded with another coverage than its query's`;
    const own = queryRowLimit(q.text);
    if (own !== null && (r.limit === undefined || r.limit > own)) return `the result blob ${r.blob} is recorded with a row limit above its query's own`;
    const back = rowsBack(caseDir, entries, q);
    if (back === null) return `the result blob ${r.blob} is missing, or does not read back to the rows its query recorded`;
    rows.set(r.blob, back);
  }
  // every accepted step of a pivot a control names that finished is among those listed, as the stage reads them
  const named = new Set(inputs.controls.controls.flatMap((c) => (c.test.rule === "coverage" ? [c.test.pivot, c.test.expected_pivot] : [c.test.pivot])));
  for (const step of current.steps) {
    if (!named.has(step.pivot) || !plan.accepted_steps.includes(step.id)) continue;
    const st = Object.hasOwn(plan.steps, step.id) ? plan.steps[step.id]! : null;
    if (st === null || !COMPARE_READ.has(st.status)) continue;
    const q = Object.values(before.queries).filter((x) => x.step === step.id && x.pivot === step.pivot && x.purpose === "result" && x.status === "done" && x.result !== null && x.card !== null && st.cards.includes(x.card))
      .sort((a, b) => b.issued_seq - a.issued_seq)[0];
    if (q === undefined || !Object.hasOwn(before.cards, q.card!)) continue;
    if (!inputs.results.some((r) => r.step === step.id && r.blob === q.result!.blob)) return `step ${step.id} (${step.pivot}) was accepted and finished, but its result is not among those it lists`;
  }
  // the controls (and baseline) the run's lock names: the very bytes, in the case, under the hash the lock gives; the recorded controls are theirs
  const stage = at.stage ?? "";
  const lockHash = lockItemHash(entries, caseDir, at.run, stage, "controls", inputs.controls.id);
  if (lockHash !== null && lockHash !== inputs.controls.hash) return "the controls it records are not the version its run's lock names";
  const file = blobOf(caseDir, { blob: inputs.controls.hash });
  if (file === null || sha256Hex(file) !== inputs.controls.hash) return "the controls file it records is not recorded in the case under its hash";
  const body = yamlBody(file);
  const theirs = body !== null && Array.isArray(body.controls) ? body.controls.map((c) => (isObj(c) ? { id: c.id, title: c.title, owner_seat: c.owner_seat, severity: c.severity, test: c.test } : null)) : null;
  if (canonical((theirs ?? null) as Json) !== canonical(inputs.controls.controls as unknown as Json)) return "the controls it records are not the controls of the file recorded under their hash";
  if (inputs.baseline !== null) {
    const bh = lockItemHash(entries, caseDir, at.run, stage, "baseline", inputs.baseline.id);
    if (bh !== null && bh !== inputs.baseline.hash) return "the baseline it records is not the version its run's lock names";
  }
  // the register: only the snapshot its run was bound to
  const bound = boundOfRun(entries, at.run);
  if (inputs.register === null) {
    if (bound !== null) return "its run was bound to a register version and it records none";
  } else {
    if (bound === null || (bound.payload as { version?: unknown }).version !== inputs.register.version) return "the register version it records is not the one its run was bound to";
    const snap = blobOf(caseDir, (bound.payload as { blob?: unknown }).blob);
    if (snap === null || new TextDecoder().decode(snap) !== canonical(inputs.register.snapshot as unknown as Json)) return "the register snapshot it records is not the one its run was bound to";
  }
  // a closure: the claim is the item the case was fired for, an open item of the snapshot the run was bound to, about the subject the firing carries
  const fired = before.trigger?.fired?.register;
  if (inputs.claims !== undefined) {
    if (fired === undefined || fired.reason !== "claim") return "it carries claims and this case was not fired by a claim";
    if (inputs.claims.length !== 1 || inputs.claims[0]!.key !== fired.key) return "its claims are not the item this case was fired for";
    const claim = inputs.claims[0]!;
    const held = inputs.register?.snapshot.entries.find((x) => x.id === claim.entry);
    if (held === undefined || held.register !== "poam" || held.key !== claim.key || held.op === "close") return "the claimed item is not an open item of the snapshot its run was bound to";
    if (held.body.subject.control !== claim.control || canonical([...held.body.subject.entities].sort() as unknown as Json) !== canonical([...claim.entities].sort() as unknown as Json)) return "the claim is not about the subject of the item the snapshot holds";
    if (canonical([...fired.subject.entities].sort() as unknown as Json) !== canonical([...claim.entities].sort() as unknown as Json) || fired.subject.control !== claim.control) return "the claim is not about the subject the firing carries";
  } else if (fired !== undefined && fired.reason === "claim") return "this case was fired by a claim and its criterion card re-tests none";
  let made: ReturnType<typeof criterionRows>;
  try { made = criterionRows(inputs, (blob) => rows.get(blob) ?? null); } catch (err) { return `the criterion cannot run on its inputs: ${err instanceof Error ? err.message : String(err)}`; }
  const columns = [...COMPARE_COLUMNS, "control", "waived_entry", "waived_expiry"];
  if (canonical(card.columns as Json) !== canonical(columns)) return "its columns are not the criterion's";
  const again = made.items.map((i) => [...itemRow(i), i.control, i.waived?.entry ?? null, i.waived?.expiry ?? null]);
  if (!Array.isArray(card.rows) || card.rows.length !== again.length) return `${Array.isArray(card.rows) ? card.rows.length : 0} rows are recorded, ${again.length} recomputed`;
  for (let i = 0; i < again.length; i++) {
    if (canonical(card.rows[i] as Json) !== canonical(again[i]! as Json)) return `row ${i + 1} is recorded as ${JSON.stringify(card.rows[i])}, recomputed ${JSON.stringify(again[i])}`;
  }
  if (card.row_count !== again.length) return `its row count is ${card.row_count}, recomputed ${again.length}`;
  const from = [...new Set(inputs.results.map((r) => r.card))].sort(byText);
  const said = Array.isArray(card.derived?.from) ? card.derived.from : [];
  if (canonical(said as Json) !== canonical(from)) return `it says it read ${listed(said)}, its inputs name ${listed(from)}`;
  const floor = strictest(...from.map((id) => before.cards[id]?.marking ?? null));
  if (strictest(card.marking, floor) !== card.marking) return `it is marked ${card.marking}, below ${floor}, the strictest of the cards it read`;
  const finished = entries.find((e) => e.seq > at.seq && e.type === "stage.finished" && e.run === at.run && isObj(e.payload) && e.payload.stage === at.stage);
  const output = finished !== undefined && isObj(finished.payload) ? (finished.payload as Record<string, unknown>).output : null;
  if (isObj(output)) {
    const out = blobOf(caseDir, output);
    if (out === null) return "the output its stage recorded is missing";
    if (new TextDecoder().decode(out) !== canonical({ items: made.items, coverage: made.coverage, waived: made.waived } as unknown as Json)) return "the items its stage recorded are not the ones recomputed";
  }
  return null;
}

/** Recomputes every criterion card of a case (derived by criterion) from its inputs blob, the stored results, the controls its run's lock names and the register snapshot its run was bound to. */
export function verifyCriterion(caseDir: string): CriterionReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  let cards = 0;
  for (const e of entries) {
    if (e.type !== "card.created" || !isObj(e.payload) || !isObj(e.payload.card)) continue;
    const card = e.payload.card as Card;
    if (!isObj(card.derived) || card.derived.by !== "criterion") continue;
    const problem = criterionCardProblem(caseDir, entries, e, card);
    if (problem !== null) return { ok: false, cards, problem: `${card.id}: ${problem}` };
    cards += 1;
  }
  return { ok: true, cards, problem: null };
}

export function criterionLines(r: CriterionReport): string[] {
  if (r.ok && r.cards === 0) return [];
  return [r.ok ? `criterion: ok, ${r.cards} ${r.cards === 1 ? "card" : "cards"} recomputed` : `criterion: BROKEN: ${r.problem ?? "it differs"}`];
}

// ---------- compartment labels (slice 23) ----------

export interface CompartmentReport { ok: boolean; /** The labelled items read: a case, a card, a product, a link or a handoff that carries a list. */ checked: number; problems: string[] }

const labelsOf = (x: unknown): Compartment[] => (isObj(x) && isCompartments(x.compartments) ? [...x.compartments] : []);

/**
 * The compartment labels of a case, recomputed from its own ledger (and, for a child, its parent's when `casesDir` holds it): every list is a sorted set of
 * known ids (at most four); a product carries at least the case's labels and its cited cards'; a derived card at least those of the cards it read; a note
 * (a person's statement, a card from another case) at least the case's; a child's link at least its parent's, and the child at least its link's; a handoff's made and
 * received at least the sender's labels and the product it carried, and the receiver at least what it was handed. A case with no label anywhere is not checked and prints nothing.
 * These are LABELS: nothing here, or anywhere, refuses a read because of one. What no ledger alone proves: the labels of a source's own result cards (the source manifest
 * is not in the case), and a rewrite that lowers a label everywhere with a consistent story.
 */
export function verifyCompartments(caseDir: string, casesDir: string | null = null): CompartmentReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let checked = 0;
  const say = (seq: number, what: string): void => void problems.push(`entry ${seq}: ${what}`);
  /** A list in an entry: its shape is the whole check; true when it is a good one. */
  const shape = (seq: number, what: string, holder: unknown): boolean => {
    if (!isObj(holder) || !Object.hasOwn(holder, "compartments")) return true;
    const why = compartmentsProblem(holder.compartments);
    if (why !== null) { say(seq, `${what}: ${why}`); return false; }
    checked += 1;
    return true;
  };
  const need = (seq: number, what: string, have: readonly Compartment[], floor: readonly Compartment[], of: string): void => {
    const missing = lacking(have, floor);
    if (missing.length > 0) say(seq, `${what} carries ${have.length === 0 ? "none" : have.join(", ")}, without ${missing.join(", ")}: ${of}`);
  };
  let meta: Compartment[] = [];
  const cards = new Map<string, Compartment[]>();
  const drafts = new Map<string, Compartment[]>();
  let link: Compartment[] = [];
  let received: Compartment[] = [];
  for (const e of entries) {
    if (!isObj(e.payload)) continue;
    const p = e.payload as Record<string, unknown>;
    switch (e.type) {
      case "case.created": {
        if (shape(e.seq, "the case", p)) meta = labelsOf(p);
        break;
      }
      case "subloop.child": {
        if (!shape(e.seq, "the link", p)) break;
        link = labelsOf(p);
        need(e.seq, "the case", meta, link, "at least its link's labels");
        const parent = typeof p.parent === "string" ? p.parent : null;
        if (casesDir !== null && parent !== null && CHILD_ID.test(parent) && existsSync(join(casesDir, parent, "ledger.sqlite"))) {
          const created = entriesOf(join(casesDir, parent, "ledger.sqlite")).find((x) => x.type === "case.created");
          need(e.seq, "the link", link, labelsOf(created?.payload), `at least its parent ${parent}'s labels`);
        }
        break;
      }
      case "handoff.received": {
        if (!shape(e.seq, "the handoff received", p)) break;
        received = labelsOf(p);
        need(e.seq, "the case", meta, received, "at least the labels it was handed");
        const text = blobOf(caseDir, p.delivered);
        if (text !== null) {
          try { need(e.seq, "the handoff received", received, labelsOf(JSON.parse(new TextDecoder().decode(text))), "at least its delivered product's labels"); } catch { /* an unreadable blob is the chain check's */ }
        }
        break;
      }
      case "handoff.made": {
        if (!shape(e.seq, "the handoff made", p)) break;
        need(e.seq, "the handoff made", labelsOf(p), meta, "at least the sender case's labels");
        const from = isObj(p.from) && typeof p.from.draft_hash === "string" ? p.from.draft_hash : null;
        if (from !== null && drafts.has(from)) need(e.seq, "the handoff made", labelsOf(p), drafts.get(from)!, "at least the product it carried");
        break;
      }
      case "card.created": {
        const c = p.card;
        if (!isObj(c) || !shape(e.seq, `card ${typeof c.id === "string" ? c.id : "?"}`, c)) break;
        const id = String(c.id);
        const mine = labelsOf(c);
        cards.set(id, mine);
        if (isObj(c.derived) && Array.isArray(c.derived.from)) {
          need(e.seq, `card ${id}`, mine, unionCompartments(...c.derived.from.map((f) => cards.get(String(f)))), "at least the cards it read");
        } else if (c.person !== undefined || c.from !== undefined) {
          need(e.seq, `card ${id}`, mine, meta, "a note carries at least the case's labels");
        }
        break;
      }
      case "draft.revised": {
        const d = p.draft;
        if (!isObj(d) || !isObj(d.product) || !shape(e.seq, `draft ${String(d.n)}`, d.product)) break;
        const mine = labelsOf(d.product);
        if (typeof d.hash === "string") drafts.set(d.hash, mine);
        const cited = citedByDraft(d as { product: Record<string, unknown>; cited?: unknown });
        need(e.seq, `the product of draft ${String(d.n)}`, mine, unionCompartments(meta, ...cited.map((id) => cards.get(id))), "at least the case's labels and its cited cards'");
        break;
      }
      default:
        break;
    }
  }
  return { ok: problems.length === 0, checked, problems };
}

/** No line for a case with no label; else `compartments: ok, N labelled items recomputed` or `compartments: BROKEN: <the first difference>`. */
export function compartmentLines(r: CompartmentReport): string[] {
  if (r.ok && r.checked === 0) return [];
  return [r.ok ? `compartments: ok, ${r.checked} labelled ${r.checked === 1 ? "item" : "items"} recomputed` : `compartments: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

// ---------- the scope of an inquiry (slice 23) ----------

/** A sql source records the text it ran with each {name} turned into $name (dots to underscores): the pivot's own text, rendered. */
const sqlRendered = (text: string): string => text.replace(PLACEHOLDER, (_m, n: string) => "$" + n.split(".").join("_"));

/** A manifest's entry as it is read: keys written with nothing after them left out, at any depth. */
const withoutEmptyKeys = (x: unknown): unknown => Array.isArray(x) ? x.map(withoutEmptyKeys)
  : isObj(x) ? Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null).map(([k, v]) => [k, withoutEmptyKeys(v)])) : x;
/** The hash of one catalogue pivot's own item, as PATH 0.17 states it; null when the item is not plain JSON data. */
const itemHashOf = (item: unknown): string | null => {
  try { return sha256Hex(canonical(withoutEmptyKeys(item) as Json)); } catch { return null; }
};

export interface ScopeReport { ok: boolean; /** True when the case's loop requires a scope or an acceptance carries one. */ checked: boolean; lookups: number; problems: string[] }

/**
 * For a case whose loop requires a scope (the lock a run bound says `scope: required`) or whose plan acceptance carries one: each carried record is a record of exactly the shape defined (key set,
 * types, caps, a window of at most 90 days) and its recorded hash is the hash of what it says; each acceptance of a requiring loop carries one; and each lookup of the case (`query.issued`, but a
 * price estimate) is, by the same rule the runner applied, after a signed scope, inside its sources, its window and its accounts and hosts, and within its cap. A re-plan clears the scope until
 * the next acceptance signs one. A case whose loop requires none, and carries none, is not checked and prints nothing. What no ledger alone proves: that the people the loop names signed it
 * (verifySeats reads the sign-off), and a rewrite that drops the loop's lock and every lookup's record with a consistent story.
 */
export function verifyScope(caseDir: string): ScopeReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  const lockedPivots = new Map<string, { file: string; item: string | null; text: string }>();
  let required = false;
  let carried = false;
  for (const e of entries) {
    if (e.type === "loop.bound" && isObj(e.payload)) {
      const bytes = blobOf(caseDir, e.payload.lock);
      if (bytes !== null) try {
        const lock = JSON.parse(new TextDecoder().decode(bytes)) as { scope?: unknown };
        if (lock.scope === "required") required = true;
        // the pivot files the run bound (the engine locks every catalogue pivot file's bytes into the case's blobs when its loop requires a scope)
        const files = (lock as { pivot_catalogue?: unknown }).pivot_catalogue;
        if (Array.isArray(files)) for (const hash of files) {
          if (typeof hash !== "string") continue;
          const manifest = blobOf(caseDir, { blob: hash });
          if (manifest === null) continue;
          let parsed: unknown;
          try { parsed = Bun.YAML.parse(new TextDecoder().decode(manifest)); } catch { continue; }
          if (!isObj(parsed) || !Array.isArray(parsed.pivots)) continue;
          for (const pivot of parsed.pivots) if (isObj(pivot) && typeof pivot.id === "string" && typeof pivot.query === "string") {
            lockedPivots.set(pivot.id, { file: hash, item: itemHashOf(pivot), text: pivot.query });
          }
        }
      } catch { /* the chain check names an unreadable blob */ }
    }
    if (e.type === "plan.accepted" && isObj(e.payload) && (Object.hasOwn(e.payload, "scope") || Object.hasOwn(e.payload, "scope_hash"))) carried = true;
  }
  if (!required && !carried) return { ok: true, checked: false, lookups: 0, problems };
  let scope: ScopeRecord | null = null;
  let made = 0;
  let lookups = 0;
  for (const e of entries) {
    if (!isObj(e.payload)) continue;
    const p = e.payload as Record<string, unknown>;
    if (e.type === "plan.proposed") scope = null;
    else if (e.type === "plan.accepted") {
      const signed = Object.hasOwn(p, "scope") || Object.hasOwn(p, "scope_hash");
      if (!signed) {
        scope = null;
        if (required) problems.push(`entry ${e.seq}: the plan was accepted without the scope its loop requires`);
      } else if (!required) {
        problems.push(`entry ${e.seq}: the plan was accepted with a scope, but its loop requires none`);
      } else {
        const why = scopeProblem(p.scope);
        if (why !== null) { problems.push(`entry ${e.seq}: ${why}`); scope = null; }
        else if (typeof p.scope_hash !== "string" || p.scope_hash !== sha256Hex(canonical(p.scope as Json))) { problems.push(`entry ${e.seq}: the scope's recorded hash is not the hash of the scope it says`); scope = null; }
        else scope = p.scope as unknown as ScopeRecord;
      }
    } else if (e.type === "query.issued" && required) {
      if (typeof p.pivot !== "string") {
        problems.push(`entry ${e.seq}: the lookup has no catalogue pivot`);
      } else {
        const locked = lockedPivots.get(p.pivot);
        if (locked === undefined) problems.push(`entry ${e.seq}: pivot ${p.pivot} is not in the catalogue locked for this case`);
        // the rule is versioned by the entry: one that says `item` records the pivot's own hash, one written before says nothing and records its file's
        else if (p.pivot_hash !== (p.pivot_hash_of === undefined ? locked.file : p.pivot_hash_of === "item" ? locked.item : null) || (p.text !== locked.text && p.text !== sqlRendered(locked.text))) problems.push(`entry ${e.seq}: lookup text or pivot hash differs from the catalogue pivot ${p.pivot} locked for this run`);
      }
      if (p.purpose !== "estimate") {
        lookups += 1;
        const w = isObj(p.window) ? p.window : {};
        if (scope === null) problems.push(`entry ${e.seq}: a lookup was issued before a scope was signed`);
        else {
          const why = scopeRefusal(scope, { source: String(p.source), window: { from: typeof w.from === "string" ? w.from : null, to: typeof w.to === "string" ? w.to : null }, bound: p.bound, made });
          if (why !== null) problems.push(`entry ${e.seq}: lookup ${String(p.query)} is outside the signed scope: ${why}`);
        }
      }
      made += 1;
    } else if (e.type === "query.issued") made += 1;
  }
  return { ok: problems.length === 0, checked: true, lookups, problems };
}

/** No line for a case with no scope; else `scope: ok, N lookups inside the signed scope` or `scope: BROKEN: <the first difference>`. */
export function scopeLines(r: ScopeReport): string[] {
  if (r.ok && !r.checked) return [];
  return [r.ok ? `scope: ok, ${r.lookups} ${r.lookups === 1 ? "lookup" : "lookups"} inside the signed scope` : `scope: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

// ---------- the exercise match (slice 23, #12) ----------
export interface MatchReport { ok: boolean; cards: number; problem: string | null }
/**
 * Why one match card is not what its recorded inputs say, or null: its inputs blob is exactly { format, descriptor, registry: { id, hash }, output }; the descriptor is a descriptor and is the case's own start (the hosts,
 * accounts and addresses among its starting values, sorted, and its window); the registry's hash is the one the run's lock names for that stage, and is the version the output states; the output is exactly {verdict, extras,
 * registry_version} with the relations a verdict implies; the card's columns and one row are the output's; the stage's recorded output is it; and, when the registry's bytes are given (the setup's content store), they hash to
 * the registry's hash, are a registry, and the same code run again over the descriptor gives the same output. Without them the verdict is not recomputed: the case never holds the registry's rows, by design.
 */
function matchCardProblem(caseDir: string, entries: readonly Entry[], at: Entry, card: Card, registry: ((hash: string) => Uint8Array | null) | null): string | null {
  const bytes = blobOf(caseDir, card.derived?.inputs);
  let inputs: unknown = null;
  try { inputs = bytes === null ? null : JSON.parse(new TextDecoder().decode(bytes)); } catch { inputs = null; }
  if (!isObj(inputs) || Object.keys(inputs).sort().join() !== "descriptor,format,output,registry" || inputs.format !== 1) return "its inputs blob is missing or is not exactly { format, descriptor, registry, output }";
  const dp = descriptorProblem(inputs.descriptor);
  if (dp !== null) return `its descriptor: ${dp}`;
  const descriptor = inputs.descriptor as unknown as Descriptor;
  const reg = inputs.registry;
  if (!isObj(reg) || Object.keys(reg).sort().join() !== "hash,id" || typeof reg.id !== "string" || typeof reg.hash !== "string" || !/^[0-9a-f]{64}$/.test(reg.hash)) return "its registry is exactly { id, hash }: it records the registry's hash and never its rows";
  const op = matchOutputProblem(inputs.output, descriptor);
  if (op !== null) return `its output: ${op}`;
  const output = inputs.output as unknown as MatchOutput;
  if (output.registry_version !== reg.hash) return "its output states a registry version that is not the registry hash it records";
  // the descriptor is the case's own start
  const created = entries.find((e) => e.type === "case.created" && isObj(e.payload));
  const made = (created?.payload ?? {}) as Record<string, unknown>;
  const starting = Array.isArray(made.starting) ? (made.starting as { type: string; value: string }[]) : [];
  const win = (isObj(made.window) ? made.window : {}) as Record<string, unknown>;
  const own: Descriptor = { hosts: [], accounts: [], addresses: [], window: { from: String(win.from), to: String(win.to) } };
  for (const o of starting) {
    const list = o.type === "host" ? "hosts" : o.type === "account" ? "accounts" : o.type === "address" ? "addresses" : null;
    if (list !== null && !own[list].includes(o.value)) own[list].push(o.value);
  }
  for (const k of ["hosts", "accounts", "addresses"] as const) own[k].sort();
  if (canonical(own as unknown as Json) !== canonical(descriptor as unknown as Json)) return "its descriptor is not the activity this case was handed (its starting values and window)";
  const stage = at.stage ?? "";
  const lock = lockItemHash(entries, caseDir, at.run, stage, "exercise-registry", reg.id);
  if (lock === null) return "the run's lock names no registry for this stage";
  if (lock !== reg.hash) return "the registry hash it records is not the registry its run's lock names";
  if (canonical(card.columns as unknown as Json) !== canonical(["verdict", "extras", "registry_version"])) return "its columns are not verdict, extras and registry_version";
  if (!Array.isArray(card.rows) || card.rows.length !== 1 || card.row_count !== 1 || canonical(card.rows[0] as Json) !== canonical([output.verdict, output.extras, output.registry_version])) return "its row is not the output it records";
  const finished = entries.find((e) => e.seq > at.seq && e.type === "stage.finished" && e.run === at.run && isObj(e.payload) && e.payload.stage === at.stage);
  const recorded = finished !== undefined && isObj(finished.payload) ? (finished.payload as Record<string, unknown>).output : null;
  if (isObj(recorded)) {
    const out = blobOf(caseDir, recorded);
    if (out === null || new TextDecoder().decode(out) !== canonical(output as unknown as Json)) return "the output its stage recorded is not the one the card records";
  }
  if (registry !== null) {
    const file = registry(reg.hash);
    if (file !== null) {
      if (sha256Hex(file) !== reg.hash) return "the registry's bytes given are not the bytes of the hash it records";
      const body = yamlBody(file);
      const why = registryProblem(body);
      if (why !== null) return `the registry's bytes given are not a registry: ${why}`;
      const again = matchOfInputs(descriptor, (body as { exercises: RegistryExercise[] }).exercises, reg.hash);
      if (canonical(again as unknown as Json) !== canonical(output as unknown as Json)) return `the output is ${JSON.stringify(output)}, recomputed over the registry ${JSON.stringify(again)}`;
    }
  }
  return null;
}

/** Checks every match card of a case (derived by match) against its inputs, the case's own start and the run's lock, and recomputes it when `registry` gives the bytes of the registry a hash names. */
export function verifyMatch(caseDir: string, registry?: (hash: string) => Uint8Array | null): MatchReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  let cards = 0;
  for (const e of entries) {
    if (e.type !== "card.created" || !isObj(e.payload) || !isObj(e.payload.card)) continue;
    const card = e.payload.card as Card;
    if (!isObj(card.derived) || card.derived.by !== "match") continue;
    const problem = matchCardProblem(caseDir, entries, e, card, registry ?? null);
    if (problem !== null) return { ok: false, cards, problem: `${card.id}: ${problem}` };
    cards += 1;
  }
  return { ok: true, cards, problem: null };
}
export function matchLines(r: MatchReport): string[] { return r.ok && r.cards === 0 ? [] : [r.ok ? `match: ok, ${r.cards} ${r.cards === 1 ? "card" : "cards"} checked` : `match: BROKEN: ${r.problem ?? "it differs"}`]; }

// ---------- the breach counts (slice 23, #35) ----------
export interface ComputeReport { ok: boolean; cards: number; problem: string | null }
/**
 * Why one compute card is not what its recorded inputs give, or null: its inputs blob is exactly { format, pivot, results, output }; each result is the stored result of a finished query of this case for an accepted step of that
 * pivot, with the coverage and row limit its query recorded, and every accepted finished step of the pivot is listed; the output is exactly { records, stores, categories } and equals the counts the same code gives over the
 * stored rows; the card's columns and one row, its `from` cards and its marking are the output's and the results'; and the stage's recorded output is it.
 */
function computeCardProblem(caseDir: string, entries: readonly Entry[], at: Entry, card: Card): string | null {
  const bytes = blobOf(caseDir, card.derived?.inputs);
  let inputs: unknown = null;
  try { inputs = bytes === null ? null : JSON.parse(new TextDecoder().decode(bytes)); } catch { inputs = null; }
  if (!isObj(inputs) || Object.keys(inputs).sort().join() !== "format,output,pivot,results" || inputs.format !== 1 || typeof inputs.pivot !== "string" || !Array.isArray(inputs.results)) return "its inputs blob is missing or is not exactly { format, pivot, results, output }";
  const op = breachOutputProblem(inputs.output);
  if (op !== null) return `its output: ${op}`;
  const output = inputs.output as unknown as BreachCounts;
  const before = fold(entries as Entry[], at.seq - 1);
  const plan = before.plan;
  if (plan.current === null || plan.status !== "accepted") return "there was no accepted plan when it was made";
  const current = plan.current;
  const sets: { columns: string[]; rows: Json[][] }[] = [];
  const listed = new Set<string>();
  for (const r of inputs.results) {
    if (!isObj(r) || typeof r.card !== "string" || typeof r.step !== "string" || typeof r.pivot !== "string" || typeof r.blob !== "string" || Object.keys(r).some((k) => !["card", "step", "pivot", "blob", "partial", "limit"].includes(k))) return "a result it lists is not { card, step, pivot, blob }";
    const q = Object.values(before.queries).find((x) => x.status === "done" && x.purpose === "result" && x.result?.blob === r.blob);
    if (q === undefined) return `the result blob ${r.blob} is not the query.result of a finished query of this case`;
    if (q.step !== r.step || q.pivot !== r.pivot || q.card !== r.card || r.pivot !== inputs.pivot) return `the result blob ${r.blob} is not the result of step ${r.step}, pivot ${String(inputs.pivot)}, card ${r.card}`;
    if (!plan.accepted_steps.includes(r.step) || !current.steps.some((x) => x.id === r.step)) return `step ${r.step} is not an accepted step of the plan`;
    const partial = q.coverage !== null && q.coverage.kind === "partial" ? q.coverage.reason : null;
    if ((r.partial ?? null) !== partial) return `the result blob ${r.blob} is recorded with another coverage than its query's`;
    if (partial !== null) return `the result of card ${r.card} is partial, so a count over it is short`;
    const back = rowsBack(caseDir, entries, q);
    if (back === null) return `the result blob ${r.blob} is missing, or does not read back to the rows its query recorded`;
    const own = queryRowLimit(q.text);
    if (own !== null && (typeof r.limit !== "number" || r.limit > own)) return `the result blob ${r.blob} is recorded with a row limit above its query's own`;
    if (typeof r.limit === "number" && back.rows.length >= r.limit) return `the result of card ${r.card} holds its row limit, so a count over it is short`;
    sets.push(back);
    listed.add(r.step);
  }
  for (const step of current.steps) {
    if (step.pivot !== inputs.pivot || !plan.accepted_steps.includes(step.id)) continue;
    const st = Object.hasOwn(plan.steps, step.id) ? plan.steps[step.id]! : null;
    if (st !== null && COMPARE_READ.has(st.status) && !listed.has(step.id)) return `step ${step.id} (${step.pivot}) was accepted and finished, but its result is not among those it lists`;
  }
  const again = breachCountsOf(sets);
  if (typeof again === "string") return `the counts cannot be recomputed: ${again}`;
  if (canonical(again as unknown as Json) !== canonical(output as unknown as Json)) return `the output is ${JSON.stringify(output)}, recomputed ${JSON.stringify(again)}`;
  if (canonical(card.columns as unknown as Json) !== canonical(["records", "stores", "categories"])) return "its columns are not records, stores and categories";
  if (!Array.isArray(card.rows) || card.rows.length !== 1 || card.row_count !== 1 || canonical(card.rows[0] as Json) !== canonical([output.records, output.stores, output.categories.join(",")])) return "its row is not the output it records";
  const from = [...new Set((inputs.results as { card: string }[]).map((r) => r.card))].sort(byText);
  const said = Array.isArray(card.derived?.from) ? card.derived.from : [];
  if (canonical(said as Json) !== canonical(from)) return `it says it read ${listed2(said)}, its inputs name ${listed2(from)}`;
  const floor = strictest(...from.map((id) => before.cards[id]?.marking ?? null));
  if (strictest(card.marking, floor) !== card.marking) return `it is marked ${card.marking}, below ${floor}, the strictest of the cards it read`;
  const finished = entries.find((e) => e.seq > at.seq && e.type === "stage.finished" && e.run === at.run && isObj(e.payload) && e.payload.stage === at.stage);
  const recorded = finished !== undefined && isObj(finished.payload) ? (finished.payload as Record<string, unknown>).output : null;
  if (isObj(recorded)) {
    const out = blobOf(caseDir, recorded);
    if (out === null || new TextDecoder().decode(out) !== canonical(output as unknown as Json)) return "the output its stage recorded is not the one the card records";
  }
  return null;
}
const listed2 = (xs: unknown): string => (Array.isArray(xs) && xs.length > 0 ? xs.join(", ") : "no card");

/** Recomputes every compute card of a case (derived by compute) from its inputs blob and the stored results of its accepted steps. */
export function verifyCompute(caseDir: string): ComputeReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  let cards = 0;
  for (const e of entries) {
    if (e.type !== "card.created" || !isObj(e.payload) || !isObj(e.payload.card)) continue;
    const card = e.payload.card as Card;
    if (!isObj(card.derived) || card.derived.by !== "compute") continue;
    const problem = computeCardProblem(caseDir, entries, e, card);
    if (problem !== null) return { ok: false, cards, problem: `${card.id}: ${problem}` };
    cards += 1;
  }
  return { ok: true, cards, problem: null };
}
export function computeLines(r: ComputeReport): string[] { return r.ok && r.cards === 0 ? [] : [r.ok ? `compute: ok, ${r.cards} ${r.cards === 1 ? "card" : "cards"} recomputed` : `compute: BROKEN: ${r.problem ?? "it differs"}`]; }

// ---------- the flow's caps and budgets (CTI flow, task 1) ----------

export interface FlowReport { ok: boolean; /** True when the bound loop declares a flow, or the case holds a send-back or a budget. */ checked: boolean; problems: string[] }

const SENT_BACK_KEYS = ["from", "to", "reason", "count"];

/** The flow a lock records (`caps` and the `edges` the loop can take), or null when it records none or its shape is not one. */
function lockFlowOf(lock: unknown): FlowRuntime | null {
  if (!isObj(lock) || !isObj(lock.flow)) return null;
  const f = lock.flow as Record<string, unknown>;
  if (!isObj(f.edges) || (f.caps !== undefined && !isObj(f.caps))) return null;
  const caps: Record<string, number> = {};
  for (const [k, v] of Object.entries((f.caps ?? {}) as Record<string, unknown>)) if (typeof v === "number") caps[k] = v;
  const edges: Record<string, never> = {};
  for (const [k, v] of Object.entries(f.edges as Record<string, unknown>)) (edges as Record<string, unknown>)[k] = typeof v === "string" ? v : null;
  return { caps, edges } as unknown as FlowRuntime;
}

/**
 * Every send-back of a case is judged against the loop version the run BOUND (the lock of the latest loop.bound before it), by the same functions the engine uses: an edge the loop does not
 * declare; a send-back past a cap of the bound flow, or past the constant 3 per edge when the bound version has no flow (a send-back in a person's name from a gate stage is counted, not
 * refused); a count that is not the run's own next number (a counter is the ledger's, never carried); an entry that carries more than from, to, reason and count (a cap comes from the lock,
 * never from an entry). Every budget.set is a person's or the engine's. Each entry is judged against the state folded from the entries before it, so what comes after never changes the verdict.
 * What no ledger alone proves: a rewrite that drops the loop.bound and every send-back with a consistent story.
 */
export function verifyFlow(caseDir: string): FlowReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let flow: FlowRuntime | null = null;
  let anyFlow = false;
  let touched = false;
  // the run's own counters, derived here from the entries (never from a number an entry carries): send-backs per edge since run.started, and what a person's resume of a send_back pause set aside
  let backedges: Record<string, number> = {};
  let base: Record<string, number> = {};
  let gates = new Map<string, string | null>();
  let hold: { kind?: unknown; edge?: unknown } | null = null;
  const actorKind = (e: { actor: unknown }): unknown => (e.actor as { kind?: unknown } | null)?.kind;
  for (const [i, e] of entries.entries()) {
    if (e.type === "loop.bound" && isObj(e.payload)) {
      const bytes = blobOf(caseDir, e.payload.lock);
      flow = null;
      if (bytes !== null) try { flow = lockFlowOf(JSON.parse(new TextDecoder().decode(bytes))); } catch { flow = null; }
      if (flow !== null) anyFlow = true;
    } else if (e.type === "run.started" && isObj(e.payload)) {
      backedges = {};
      base = {};
      hold = null;
      const stages = Array.isArray(e.payload.stages) ? (e.payload.stages as unknown[]).filter(isObj) : [];
      gates = new Map(stages.map((s) => [String(s.id), typeof s.gate === "string" ? s.gate : null]));
      const marked = Object.hasOwn(e.payload, "flow");
      if (flow !== null && !(marked && e.payload.flow === true)) problems.push(`entry ${e.seq}: run.started does not mark the flow the loop it bound declares`);
      if (flow === null && marked) problems.push(`entry ${e.seq}: run.started marks a flow, and the loop it bound declares none`);
    } else if (e.type === "run.paused" && isObj(e.payload)) {
      hold = isObj(e.payload.hold) ? (e.payload.hold as { kind?: unknown; edge?: unknown }) : null;
    } else if (e.type === "run.resumed") {
      if (actorKind(e) === "human" && hold !== null && hold.kind === "send_back") base = { ...backedges };
      hold = null;
    } else if (e.type === "budget.set") {
      touched = true;
      const a = e.actor as { kind?: unknown; id?: unknown } | null;
      const person = a !== null && a.kind === "human";
      const engine = a !== null && a.kind === "system" && a.id === "engine";
      if (!person && !engine) problems.push(`entry ${e.seq}: budget.set was written by the ${String(a?.kind)} ${String(a?.id)}; only a person or the workbench's engine sets a run's budget`);
    } else if (e.type === "stage.sent_back" && isObj(e.payload)) {
      touched = true;
      const p = e.payload as Record<string, unknown>;
      for (const k of Object.keys(p)) if (!SENT_BACK_KEYS.includes(k)) problems.push(`entry ${e.seq}: stage.sent_back carries ${JSON.stringify(k)}; its keys are from, to, reason and count, and a cap comes from the lock of the version the run bound`);
      if (typeof p.from !== "string" || typeof p.to !== "string") continue;
      const edge = `${p.from}>${p.to}`;
      const seen = Object.hasOwn(backedges, edge) ? backedges[edge]! : 0;
      if (p.count !== seen + 1) problems.push(`entry ${e.seq}: the send-back ${edge} carries the count ${String(p.count)}, and this run had ${seen} before it: a counter is the ledger's, never carried`);
      const net: Record<string, number> = {};
      for (const [k, n] of Object.entries(backedges)) if (n - (Object.hasOwn(base, k) ? base[k]! : 0) > 0) net[k] = n - (Object.hasOwn(base, k) ? base[k]! : 0);
      backedges = { ...backedges, [edge]: seen + 1 };
      if (flow !== null && !Object.hasOwn(flow.edges, edge)) { problems.push(`entry ${e.seq}: stage.sent_back ${edge} is an edge the loop this run bound does not declare`); continue; }
      // a send-back in a person's name, from a gate, and the one more a person's resume lets through are counted and not refused here
      const viaPerson = (gates.get(p.from) ?? null) !== null || actorKind(e) === "human";
      const resumed = i > 0 && entries[i - 1]!.type === "run.resumed" && actorKind(entries[i - 1]!) === "human";
      if (viaPerson || resumed || !gates.has(p.from)) continue;
      if (flow === null) {
        const used = Object.hasOwn(net, edge) ? net[edge]! : 0;
        if (used >= 3) problems.push(`entry ${e.seq}: ${overConstantSentence(edge, used)}`);
      } else {
        const hit = capHit(flow, edge, net);
        if (hit !== null) problems.push(`entry ${e.seq}: ${overCapSentence(edge, hit)}`);
      }
    }
  }
  return { ok: problems.length === 0, checked: anyFlow || touched, problems };
}

/** No line for a case with nothing to check; else `flow: ok` or `flow: BROKEN: <the first difference>`. */
export function flowLines(r: FlowReport): string[] {
  if (r.ok && !r.checked) return [];
  return [r.ok ? "flow: ok, every send-back and budget is inside the caps of the loop version the run bound" : `flow: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

// ---------- hypotheses, issues and unmet send-backs (CTI flow, task 2) ----------

/** The bound lock's flow as task 2 reads it: the persona and skill allow-lists, whether it declares replans, and the stage id that sends work back to research as the senior analyst (the assemble stage). */
interface LockPart { allow: { personas: string[]; skills: string[] } | undefined; replans: boolean; senior: string | null }
function lockPartOf(lock: unknown): LockPart {
  const none: LockPart = { allow: undefined, replans: false, senior: null };
  if (!isObj(lock) || !isObj(lock.flow)) return none;
  const f = lock.flow as Record<string, unknown>;
  const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string") : []);
  const caps = isObj(f.caps) ? (f.caps as Record<string, unknown>) : {};
  const edges = isObj(f.edges) ? (f.edges as Record<string, unknown>) : {};
  const senior = Object.entries(edges).find(([, g]) => g === "senior_data_requests")?.[0]?.split(">")[0] ?? null;
  return { allow: { personas: strs(f.personas), skills: strs(f.skills) }, replans: typeof caps.replans === "number" && caps.replans > 0, senior };
}

const whoIs = (a: unknown): string => {
  if (!isObj(a)) return "unknown actor";
  const o = a as Record<string, unknown>;
  return `${String(o.kind)} ${String(o.id)}${o.kind === "agent" && typeof o.stage === "string" ? ` of the stage ${o.stage}` : ""}`;
};

/**
 * The hypotheses of a case, judged by the functions the engine used (src/core/hypotheses.ts, src/core/issues.ts), each entry against the state folded from the entries BEFORE it: every plan.proposed's hypotheses, tests and
 * needs (needs against the BOUND lock's allow-lists); every draft that states a hypotheses part or a matrix against the plan accepted before it (its hash is recomputed and named), the findings of the draft and the
 * cards of the case; a part that is new or changed in a draft written by an actor other than the assemble stage's agent; every research output's issues; an unmet send-back from a bound loop that declares no
 * replans or whose output holds no blocked sub-goal. What no ledger alone proves: the stage of the assemble actor is read from the lock's edges (the one that sends work back to research as the senior analyst).
 */
export function verifyHypotheses(caseDir: string): FlowReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let lock: LockPart = { allow: undefined, replans: false, senior: null };
  let checked = false;
  let stages: Record<string, unknown>[] = [];
  for (const e of entries) {
    const p = isObj(e.payload) ? (e.payload as Record<string, unknown>) : null;
    if (p === null) continue;
    if (e.type === "loop.bound") {
      const bytes = blobOf(caseDir, p.lock);
      lock = { allow: undefined, replans: false, senior: null };
      if (bytes !== null) try { lock = lockPartOf(JSON.parse(new TextDecoder().decode(bytes))); } catch { /* an unreadable lock holds no flow */ }
    } else if (e.type === "run.started") {
      stages = Array.isArray(p.stages) ? (p.stages as unknown[]).filter(isObj) : [];
    } else if (e.type === "plan.proposed" && isObj(p.plan)) {
      const plan = p.plan as Record<string, unknown>;
      if (!Array.isArray(plan.subgoals)) continue;
      if (Object.hasOwn(plan, "hypotheses") || Object.hasOwn(plan, "needs") || plan.subgoals.some((g) => isObj(g) && (Object.hasOwn(g, "tests") || Object.hasOwn(g, "needs") || Object.hasOwn(g, "hypotheses")))) {
        checked = true;
        const why = planHypothesesProblem(plan as { subgoals: unknown[] }, lock.allow);
        if (why !== null) problems.push(`entry ${e.seq}: plan ${String(plan.id)}: ${why}`);
      }
    } else if (e.type === "draft.revised" && isObj(p.draft) && isObj((p.draft as Record<string, unknown>).product)) {
      const draft = p.draft as Record<string, unknown>;
      const product = draft.product as Record<string, unknown>;
      const holds = Object.hasOwn(product, "hypotheses") || Object.hasOwn(product, "matrix");
      // a draft the assemble agent wrote with no part is judged too (the plan accepted before it may state hypotheses); a person's edit is not held to state one
      const byAgent = isObj(e.actor) && (e.actor as { kind?: unknown }).kind === "agent";
      if (!holds && !(byAgent && lock.allow !== undefined)) continue;
      if (!holds && (product.kind !== undefined)) continue;
      checked = true;
      const before = fold(entries, e.seq - 1);
      // the plan accepted before this draft, by its entries (the latest plan.accepted names it; the latest plan.proposed of that id is what was accepted)
      const acc = entries.findLast((x) => x.seq < e.seq && x.type === "plan.accepted" && isObj(x.payload));
      const accId = acc === undefined ? null : String((acc.payload as Record<string, unknown>).plan);
      const proposedPlan = (x: { type: string; payload: unknown }): Record<string, unknown> | null => (x.type === "plan.proposed" && isObj(x.payload) && isObj((x.payload as Record<string, unknown>).plan) ? ((x.payload as Record<string, unknown>).plan as Record<string, unknown>) : null);
      const prop = accId === null ? undefined : entries.findLast((x) => x.seq < acc!.seq && proposedPlan(x)?.id === accId);
      const plan = prop === undefined ? null : proposedPlan(prop);
      const ids = plan !== null && Array.isArray(plan.hypotheses) ? (plan.hypotheses as unknown[]).flatMap((h) => (isObj(h) && typeof h.id === "string" ? [h.id] : [])) : [];
      const why = productHypothesesProblem(product, { ids, card: (id) => (Object.hasOwn(before.cards, id) ? { live: before.cards[id]!.place !== "discarded" } : null) });
      if (why !== null) {
        const suffix = plan === null ? "; there is no accepted plan before it" : /accepted plan/.test(why) ? `; the plan accepted before it is ${accId}, hash ${sha256Hex(canonical(plan as unknown as Json))}` : "";
        problems.push(`entry ${e.seq}: draft ${String(draft.n)}: ${why}${suffix}`);
      }
      // the part is the assemble stage's agent's to state: a part that is new or changed in a draft by another actor is named; a person's edit that keeps it is not
      const was = before.drafts.length === 0 ? null : before.drafts[before.drafts.length - 1]!.product;
      const same = was !== null && canonical({ h: (was.hypotheses ?? null) as unknown as Json, m: (was.matrix ?? null) as unknown as Json }) === canonical({ h: (product.hypotheses ?? null) as unknown as Json, m: (product.matrix ?? null) as unknown as Json });
      if (holds && !same) {
        const a = e.actor as { kind?: unknown; stage?: unknown } | null;
        const stage = typeof e.stage === "string" ? e.stage : null;
        const isSenior = lock.senior === null ? stage !== null && stages.some((s) => s.id === stage && s.runs === "agent" && s.reviews !== true && s.gate === null) : stage === lock.senior;
        if (a === null || a.kind !== "agent" || stage === null || a.stage !== stage || !isSenior) problems.push(`entry ${e.seq}: draft ${String(draft.n)}: its hypotheses part was written by the ${whoIs(e.actor)}; only the assemble stage's agent states one`);
      }
    } else if (e.type === "stage.finished" && typeof p.stage === "string") {
      const unmet = p.outcome === "fail" && typeof p.reason === "string" && p.reason.startsWith(UNMET_PREFIX);
      let out: unknown = null;
      const bytes = isObj(p.output) ? blobOf(caseDir, p.output) : null;
      if (bytes !== null) try { out = JSON.parse(new TextDecoder().decode(bytes)); } catch { out = null; }
      const goals = isObj(out) && Array.isArray((out as Record<string, unknown>).subgoals) ? ((out as Record<string, unknown>).subgoals as unknown[]).filter(isObj) : [];
      if (unmet) {
        checked = true;
        if (!lock.replans) problems.push(`entry ${e.seq}: the stage ${p.stage} sent the work back as unmet, and the loop this run bound declares no replans`);
        else if (!goals.some((g) => g.outcome === "blocked")) problems.push(`entry ${e.seq}: the stage ${p.stage} sent the work back as unmet, and its output holds no blocked sub-goal`);
      }
      for (const g of goals) {
        if (!Object.hasOwn(g, "issues")) continue;
        checked = true;
        const state = fold(entries, e.seq - 1);
        const plan = state.plan.current;
        const goal = plan === null ? undefined : plan.subgoals.find((x) => x.id === g.id);
        const steps = goal === undefined ? undefined : goal.steps.filter((s) => state.plan.accepted_steps.includes(s));
        const why = issuesProblem(g.issues, steps);
        if (why !== null) problems.push(`entry ${e.seq}: research output, sub-goal ${String(g.id)}: ${why}`);
      }
    }
  }
  return { ok: problems.length === 0, checked, problems };
}

/** No line for a case with nothing to check; else `hypotheses: ok` or `hypotheses: BROKEN: <the first difference>`. */
export function hypothesesLines(r: FlowReport): string[] {
  if (r.ok && !r.checked) return [];
  return [r.ok ? "hypotheses: ok, every hypothesis, comparison and issue is as the rule of the loop this run bound allows" : `hypotheses: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

// ---------- loose ends (CTI flow, task 3) ----------

/** What verifyLooseEnds reads of a bound lock: the loose-ends stage (the stage whose edge counts against loose_ends_passes), the caps that bear on a pass, and the stages the loop declares optional. */
interface LooseLock { stage: string | null; cap: number | undefined; perPass: number; fraction: number | undefined; optional: string[] }
function lockLooseOf(lock: unknown): LooseLock {
  const none: LooseLock = { stage: null, cap: undefined, perPass: LOOSE_PER_PASS_DEFAULT, fraction: undefined, optional: [] };
  if (!isObj(lock) || !isObj(lock.flow)) return none;
  const f = lock.flow as Record<string, unknown>;
  const caps = isObj(f.caps) ? (f.caps as Record<string, unknown>) : {};
  const edges = isObj(f.edges) ? (f.edges as Record<string, unknown>) : {};
  const stage = Object.entries(edges).find(([, g]) => g === "loose_ends_passes")?.[0]?.split(">")[0] ?? null;
  const num = (x: unknown): number | undefined => (typeof x === "number" ? x : undefined);
  return { stage, cap: num(caps.loose_ends_passes), perPass: num(caps.loose_ends_per_pass) ?? LOOSE_PER_PASS_DEFAULT, fraction: num(caps.soft_budget_fraction), optional: Array.isArray(f.optional) ? f.optional.filter((x): x is string => typeof x === "string") : [] };
}

const noneOr = (xs: readonly string[]): string => (xs.length === 0 ? "none" : xs.join(", "));

/**
 * The loose-ends assessments of a case, judged by the functions the stage used (src/core/looseends.ts), each against the state folded from the entries up to the START of its pass, so what comes later never changes a verdict:
 * written by the engine; the bound loop declares a loose-ends stage and it is that stage; a pass open and not yet assessed (one per pass, none after the stage finished); the payload exactly an assessment; the pass skipped exactly when
 * skipReason says (passes used from the ledger, the soft budget from the fold); candidates and dropped what looseEnds makes of the recorded inputs; the inputs' facts (values, steps, goals, tokens left, the frame's weight limit) what
 * the ledger folds to; pursued some of the candidates, once each, within the bound loop's per-pass cap; a refused pick pursuing nothing; each finish agreeing with its pass. What no ledger alone proves: the route, weight and grade of a
 * VALUE (the registry the run read made them) and the order of the model's pick.
 */
export function verifyLooseEnds(caseDir: string): FlowReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let lock: LooseLock = lockLooseOf(null);
  let runId = "";
  let first: string | null = null;
  let checked = false;
  /** The passes open: the seq the pass started at and what its assessment (if any) said. */
  const open = new Map<string, { start: number; assessed: { seq: number; pursued: number } | null }>();
  for (const e of entries) {
    const p = isObj(e.payload) ? (e.payload as Record<string, unknown>) : null;
    if (p === null) continue;
    if (e.type === "loop.bound") {
      const bytes = blobOf(caseDir, p.lock);
      lock = lockLooseOf(null);
      if (bytes !== null) try { lock = lockLooseOf(JSON.parse(new TextDecoder().decode(bytes))); } catch { /* an unreadable lock declares no loose-ends stage */ }
    } else if (e.type === "run.started") {
      runId = typeof p.run === "string" ? p.run : "";
      const stages = Array.isArray(p.stages) ? (p.stages as unknown[]).filter(isObj) : [];
      first = stages.length > 0 && typeof stages[0]!.id === "string" ? (stages[0]!.id as string) : null;
      open.clear();
    } else if (e.type === "stage.started" && p.stage === lock.stage && lock.stage !== null) {
      open.set(lock.stage, { start: e.seq, assessed: null });
    } else if (e.type === "stage.finished" && p.stage === lock.stage && lock.stage !== null && p.outcome !== "declined") {
      checked = true;
      const cur = open.get(lock.stage);
      if (cur === undefined) continue;
      if (cur.assessed === null) problems.push(`entry ${e.seq}: the stage ${lock.stage} finished without assessing its pass`);
      else {
        const back = p.outcome === "fail" && typeof p.reason === "string" && p.reason.startsWith(LOOSE_PREFIX);
        if (back && cur.assessed.pursued === 0) problems.push(`entry ${e.seq}: the stage ${lock.stage} sent the work back as loose ends, and its pass pursued nothing`);
        if (p.outcome === "pass" && cur.assessed.pursued > 0) problems.push(`entry ${e.seq}: the stage ${lock.stage} passed, and its pass pursued ${cur.assessed.pursued}`);
      }
      open.delete(lock.stage);
    } else if (e.type === "looseends.assessed") {
      checked = true;
      const at = `entry ${e.seq}`;
      // a refused assessment still closes its pass's account (one finding for it, not one more for the finish that follows)
      const mark = (): void => { const c = lock.stage === null ? undefined : open.get(lock.stage); if (c !== undefined && c.assessed === null) c.assessed = { seq: e.seq, pursued: Array.isArray(p.pursued) ? p.pursued.length : 0 }; };
      const a = e.actor as { kind?: unknown; id?: unknown } | null;
      if (a === null || a.kind !== "system" || a.id !== "engine") { mark(); problems.push(`${at}: looseends.assessed was written by the ${whoIs(e.actor)}; only the engine (system engine) writes one`); continue; }
      if (lock.stage === null) { problems.push(`${at}: looseends.assessed is written by a loose-ends stage, and the loop this run bound declares none`); continue; }
      const shape = assessedProblem(p);
      if (shape !== null) { mark(); problems.push(`${at}: ${shape}`); continue; }
      if (e.stage !== lock.stage) { problems.push(`${at}: looseends.assessed names the stage ${String(e.stage)}, which is not the loop's loose-ends stage (${lock.stage})`); continue; }
      const cur = open.get(lock.stage);
      if (cur === undefined) { problems.push(`${at}: looseends.assessed was written when the stage ${lock.stage} had no pass open (it had finished or never started)`); continue; }
      if (cur.assessed !== null) { problems.push(`${at}: the stage ${lock.stage} already assessed this pass (entry ${cur.assessed.seq})`); continue; }
      const pay = p as { candidates: string[]; pursued: string[]; dropped: { ref: string; reason: string }[]; inputs?: LooseInput; skipped?: string; refused?: string[] };
      cur.assessed = { seq: e.seq, pursued: pay.pursued.length };
      const before = fold(entries, cur.start);
      // the pass is skipped exactly when the bound loop says so: its passes used (counted from the entries before the pass started) and the soft budget at its start
      const expected = skipReason({
        cap: lock.cap, optional: lock.optional.includes(lock.stage), fraction: lock.fraction, budget: before.run.budget_tokens, used: usedTokens(before),
        passes: passesUsed(entries.filter((x) => x.seq < cur.start), lock.stage, runId),
      });
      const recorded = pay.skipped ?? null;
      if (recorded !== expected) {
        problems.push(`${at}: the pass is recorded as ${recorded === null ? "run" : `skipped as ${recorded}`}, and the loop this run bound ${expected === null ? "does not skip it" : `skips it as ${expected}`}`);
        continue;
      }
      if (recorded !== null) continue;
      const input = pay.inputs!;
      const made = looseEnds(input);
      const refs = made.candidates.map((c) => c.ref);
      if (canonical(pay.candidates) !== canonical(refs)) problems.push(`${at}: its candidates (${noneOr(pay.candidates)}) are not what its inputs make (${noneOr(refs)})`);
      const dropOf = (xs: readonly { ref: string; reason: string }[]): string => noneOr(xs.map((d) => `${d.ref} ${d.reason}`));
      if (canonical(pay.dropped as unknown as Json) !== canonical(made.dropped as unknown as Json)) problems.push(`${at}: its dropped (${dropOf(pay.dropped)}) are not what its inputs make (${dropOf(made.dropped)})`);
      const bad = pursuedProblem(pay.candidates, pay.pursued, lock.perPass);
      if (bad !== null) problems.push(`${at}: ${bad}`);
      if (pay.refused !== undefined && pay.refused.length > 0 && pay.pursued.length > 0) problems.push(`${at}: its pick was refused, and it pursued ${pay.pursued.length}`);
      // the facts of the inputs are the fold's at the start of the pass
      const now = looseFacts(before);
      const had = factsOfInput(input);
      for (const part of ["values", "steps", "goals"] as const) {
        if (canonical(had[part] as unknown as Json) !== canonical(now[part] as unknown as Json)) problems.push(`${at}: its inputs' ${part} are not the case's at the start of the pass`);
      }
      // the registry's part: each value's route, weight, grade and bears re-derived from the recorded catalogue slice and the fold, and every step's and goal's grade from the same slice
      const cat = catalogueProblem(input.catalogue, before);
      if (cat !== null) problems.push(`${at}: its inputs' catalogue: ${cat}`);
      for (const v of input.values) { const why = valueProblem(v, input.catalogue, before); if (why !== null) problems.push(`${at}: its inputs' value ${v.type} ${v.value}: ${why}`); }
      for (const st of input.steps) { const why = gradeProblem(`its inputs' step ${st.id}`, st.route, st.grade, input.catalogue); if (why !== null) problems.push(`${at}: ${why}`); }
      for (const g of input.goals) { const why = gradeProblem(`its inputs' goal ${g.id}`, g.route, g.grade, input.catalogue); if (why !== null) problems.push(`${at}: ${why}`); }
      let limit: number | null = null;
      const frame = first === null ? undefined : entries.findLast((x) => x.seq < cur.start && x.type === "stage.finished" && isObj(x.payload) && x.payload.stage === first && x.payload.outcome === "pass" && isObj(x.payload.output));
      const bytes = frame === undefined || !isObj(frame.payload) ? null : blobOf(caseDir, (frame.payload as Record<string, unknown>).output);
      if (bytes !== null) try { limit = maxWeightOf(JSON.parse(new TextDecoder().decode(bytes))); } catch { limit = null; }
      if (input.remaining.weight !== limit) problems.push(`${at}: its inputs' remaining.weight is ${String(input.remaining.weight)}, and the frame's limit at the start of the pass was ${limit === null ? "none" : limit}`);
      const left = tokensLeft(before);
      if (input.remaining.tokens !== left) problems.push(`${at}: its inputs' remaining.tokens is ${String(input.remaining.tokens)}, and the run had ${left === null ? "no budget" : `${left} left`} at the start of the pass`);
    }
  }
  return { ok: problems.length === 0, checked, problems };
}

/** No line for a case with nothing to check; else `loose ends: ok` or `loose ends: BROKEN: <the first difference>`. */
export function looseEndsLines(r: FlowReport): string[] {
  if (r.ok && !r.checked) return [];
  return [r.ok ? "loose ends: ok, every assessment is what its inputs make, and its inputs are what the ledger folds to" : `loose ends: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

// ---------- challenges, route-backs and the senior checks (CTI flow, task 4) ----------

interface ReviewLock { routes: Record<string, string> | null; stages: Record<string, string | null>; research: string[]; checks: string[] }
const NO_REVIEW: ReviewLock = { routes: null, stages: {}, research: [], checks: [] };
function reviewLockOf(lock: unknown): ReviewLock {
  if (!isObj(lock) || !isObj(lock.flow)) return NO_REVIEW;
  const f = lock.flow as Record<string, unknown>;
  const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string") : []);
  const review = isObj(f.review) ? (f.review as Record<string, unknown>) : {};
  return {
    routes: isObj(f.routes_back) ? (f.routes_back as Record<string, string>) : null,
    stages: isObj(review.stages) ? (review.stages as Record<string, string | null>) : {}, research: strs(review.research), checks: strs(f.checks),
  };
}
/** The opt-in checks whose findings code computes (src/core/senior.ts), by the fact each reports. */
const CODE_CHECKS: Record<string, keyof SeniorFacts> = { "hypothesis-comparison": "hypotheses", ach: "ach", "read-before-cite": "unread" };
const ASKED_BY = "research.requested is written by an agent, or by the engine for an evidence route-back";
const NOT_CODES = "research.requested is not the question code writes for an open evidence challenge of a route-back";

/**
 * Each challenge, route-back, engine-written question and senior check of a case, judged against the state folded from the entries BEFORE it by the functions the engine used (src/core/challenge.ts, src/core/senior.ts) and the lock of
 * the loop version the run BOUND: a challenge's shape, class, finding and quote, its author (the challenge stage's agent), that the stage was running and the draft the latest; a send-back from a challenge stage going where the open
 * challenges say; an evidence route-back's questions, and no other question the workbench wrote; a code-computed check recorded as passed over a draft code finds fault with; a publication with a listed check not passed.
 */
export function verifyReview(caseDir: string): FlowReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let lock = NO_REVIEW;
  let checked = false;
  let state = initial();
  const raisedAt = new Map<string, number>();
  /** The questions an evidence route-back still owes, and the send-back that owes them. */
  let owed: { at: number; questions: ReturnType<typeof evidenceQuestions> } | null = null;
  const ruled = new Set<string>();
  const passed = new Map<string, { pass: boolean; blocking: boolean }>();
  const settle = (): void => {
    if (owed !== null && owed.questions.length > 0) problems.push(`entry ${owed.at}: the evidence route-back has no research.requested for ${owed.questions.map((q) => q.challenge).join(", ")}`);
    owed = null;
  };
  for (const [i, e] of entries.entries()) {
    const p = isObj(e.payload) ? (e.payload as Record<string, unknown>) : null;
    const say = (why: string): void => { problems.push(`entry ${e.seq}: ${why}`); };
    if (e.type !== "research.requested") settle();
    const latest = latestDraft(state);
    const openNow = latest === null ? [] : Object.values(state.challenges).filter((c) => c.draft_hash === latest.hash && c.status === "open");
    if (p !== null && e.type === "loop.bound") {
      const bytes = blobOf(caseDir, p.lock);
      lock = NO_REVIEW;
      if (bytes !== null) try { lock = reviewLockOf(JSON.parse(new TextDecoder().decode(bytes))); } catch { /* an unreadable lock holds no flow */ }
      if (lock.routes !== null || lock.checks.length > 0) checked = true;
      const evidence = lock.routes?.evidence;
      const unasked = evidence === undefined ? null : evidenceRouteProblem(evidence, lock.research.includes(evidence) ? "research" : "");
      if (unasked !== null) say(unasked);
    } else if (p !== null && e.type === "stage.started") {
      if (typeof p.stage === "string") ruled.delete(p.stage);
    } else if (e.type === "review.ruled" || e.type === "finding.overruled") {
      for (const stage of Object.keys(lock.stages)) ruled.add(stage);
    } else if (p !== null && e.type === "challenge.raised") {
      checked = true;
      for (const k of Object.keys(p)) if (k !== "challenge") say(`challenge.raised carries ${JSON.stringify(k)}, which is no part of it`);
      const c = isObj(p.challenge) ? (p.challenge as Record<string, unknown>) : null;
      if (c === null) say("challenge.raised holds no challenge");
      else {
        if (typeof c.id === "string") raisedAt.set(c.id, e.seq);
        const draft = state.drafts.findLast((d) => d.hash === c.draft_hash);
        const why = challengeRecordProblem(c, draft?.product.key_findings ?? [], lock.routes !== null);
        if (why !== null) say(why);
        else if (lock.routes !== null) {
          const a = e.actor;
          if (a.kind !== "agent" || !Object.hasOwn(lock.stages, a.stage)) say("a challenge is written by the challenge stage's agent");
          else if (state.run.status === "none" || state.run.current !== a.stage || state.run.stages.find((x) => x.id === a.stage)?.status !== "running") say("the challenge was written when the challenge stage was not running");
          else if (latest?.hash !== c.draft_hash) say("the challenge is against a draft that was not the latest when it was written");
        }
      }
    } else if (p !== null && e.type === "stage.sent_back") {
      const from = typeof p.from === "string" ? p.from : "";
      const to = typeof p.to === "string" ? p.to : "";
      if (lock.routes !== null && Object.hasOwn(lock.stages, from) && e.actor.kind !== "human") {
        const onFail = lock.stages[from] ?? "";
        const route = routeBack(lock.routes, onFail, openNow);
        if (to !== route.to && !(ruled.has(from) && to === onFail)) say(`the send-back ${from}>${to} goes where the open challenges do not say: they say ${route.to}`);
        else if (to === route.to && route.cls === "evidence" && lock.research.includes(to)) owed = { at: e.seq, questions: evidenceQuestions(openNow) };
      }
    } else if (p !== null && e.type === "research.requested") {
      for (const k of Object.keys(p)) if (k !== "question" && k !== "why") say(`research.requested carries ${JSON.stringify(k)}, which is no part of it`);
      if (e.actor.kind === "system" && e.actor.id === "engine") {
        const at = owed === null ? -1 : owed.questions.findIndex((q) => q.question === p.question && q.why === p.why && raisedAt.get(q.challenge) === e.cause);
        if (at < 0) say(NOT_CODES);
        else owed!.questions.splice(at, 1);
      } else if (e.actor.kind !== "agent") say(ASKED_BY);
    } else if (p !== null && e.type === "check.run") {
      const check = typeof p.check === "string" ? p.check : "";
      if (lock.checks.includes(check)) {
        passed.set(`${check}\u0000${String(p.draft_hash)}`, { pass: p.pass === true, blocking: p.blocking !== false });
        const draft = state.drafts.findLast((d) => d.hash === p.draft_hash);
        const fact = Object.hasOwn(CODE_CHECKS, check) ? CODE_CHECKS[check]! : null;
        if (fact !== null && draft !== undefined && p.pass === true) {
          const found = seniorFacts(state, entries.slice(0, i), draft)[fact];
          if (found.length > 0) say(`the check ${check} is recorded as passed, and code finds: ${found[0]}`);
        }
      }
    } else if (p !== null && e.type === "product.published") {
      for (const check of lock.checks) {
        const r = passed.get(`${check}\u0000${String(p.draft_hash)}`);
        if (r === undefined || (!r.pass && r.blocking)) say(`the draft was published without the check ${check}, which the loop this run bound lists, having passed it`);
      }
    }
    state = apply(state, e);
  }
  settle();
  return { ok: problems.length === 0, checked, problems };
}

/** No line for a case with nothing to check; else `review: ok` or `review: BROKEN: <the first difference>`. */
export function reviewLines(r: FlowReport): string[] {
  if (r.ok && !r.checked) return [];
  return [r.ok ? "review: ok, every challenge, route-back and listed check holds to the rules of the loop version the run bound" : `review: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

// ---------- validation of what landed (CTI flow, task 5) ----------

/** The stage ids a run's lock names for verify (CTI flow, task 5); null for a loop with none. */
function lockedStageId(caseDir: string, ref: unknown, key: "validate" | "lessons_stage"): string | null {
  const bytes = blobOf(caseDir, ref);
  if (bytes === null) return null;
  try {
    const lock = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return isObj(lock) && typeof lock[key] === "string" ? (lock[key] as string) : null;
  } catch {
    return null;
  }
}

/**
 * The publish.validated entries of a case, judged by the functions the stage used (src/core/validate.ts): written by the engine; the bound loop declares a validate stage, it is that stage and its pass is open; exactly ok and
 * problems within their caps; after a publication of its run, once a publication; an ok one reproduced by recomputing the publication from the bytes now (no recorded hash is trusted). A validate stage that passed has the
 * record of its publication, and passed a failed one only after a person's resume. A person may overrule a failure: run.finished must then say so exactly as the ledger makes it (src/core/validation-mark.ts), a published run
 * has a person's resume between, only a person resumes, and `marks` names each such run. A publication never validated is refused, but for a run a person stopped, which is marked. A recorded failure fails nothing by itself.
 */
export function verifyValidation(caseDir: string): FlowReport & { marks?: string[] } {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  const marks: string[] = [];
  let stage: string | null = null;
  let checked = false;
  let open = false;
  let published: Entry | null = null;
  let validated: { seq: number; ok: boolean } | null = null;
  let mark: ValidationMark | null = null;
  const n = (): number => (published === null ? 0 : (published.payload as { n: number }).n);
  const flush = (): void => { if (mark !== null) marks.push(markWords(mark)); };
  for (const e of entries) {
    const p = isObj(e.payload) ? (e.payload as Record<string, unknown>) : null;
    const at = `entry ${e.seq}`;
    if (e.type === "run.started") { flush(); published = null; validated = null; open = false; mark = null; continue; }
    if (e.type === "run.resumed" && mark !== null && open && e.actor?.kind !== "human") problems.push(`${at}: the resume after a failed validation was written by the ${whoIs(e.actor)}; only a person may resume past a failed validation`);
    mark = markStep(mark, e, n());
    if (e.type === "handoff.made" && isObj(p?.from)) {
      const from = p!.from as Record<string, unknown>;
      // a handoff a lapsed deadline made names no publication
      const of = (x: Entry): boolean => x.type === "product.published" && x.run === from.run && (x.payload as { draft_hash?: unknown }).draft_hash === from.draft_hash;
      const source = entries.findLast((x) => x.seq < e.seq && of(x)) ?? entries.find(of);
      if (source !== undefined) {
        const standing = publicationStanding(entries.filter((x) => x.seq < e.seq), source, lockTextIn(caseDir));
        const bad = standing.hold !== null ? `was made ${whileWords(standing.hold)}` : markProblem(p!.failed_validation, standing.mark);
        if (bad !== null) { checked = true; problems.push(`${at}: handoff.made ${String(p!.id)} ${bad}`); }
      }
    }
    if (e.type === "loop.bound") stage = lockedStageId(caseDir, p?.lock, "validate");
    else if (e.type === "product.published") { published = e; validated = null; }
    else if (e.type === "stage.started" && stage !== null && p?.stage === stage) open = true;
    else if (e.type === "stage.finished" && stage !== null && p?.stage === stage) {
      checked = true;
      open = false;
      if (p.outcome !== "pass") continue;
      if (validated === null) problems.push(`${at}: the stage ${stage} finished without a publish.validated`);
      else if (!validated.ok && (mark?.resumed_by ?? null) === null) problems.push(`${at}: the stage ${stage} passed a failed validation that no person resumed`);
    } else if (e.type === "run.finished") {
      const want = mark === null ? null : markOf(mark);
      const got = p?.failed_validation;
      if (want === null) {
        if (got !== undefined) { checked = true; problems.push(`${at}: the run.finished says a validation failed, and none did`); }
      } else {
        checked = true;
        if (got === undefined) problems.push(`${at}: the run.finished does not say that publication ${want.publication} failed validation`);
        else if (!isObj(got) || canonical(got as Json) !== canonical(want as unknown as Json)) problems.push(`${at}: the run.finished's failed_validation is not what the ledger makes (${markWords(want)})`);
        if (p?.outcome !== "stopped" && want.resumed_by === null) problems.push(`${at}: the run finished as ${String(p?.outcome)} after publication ${want.publication} failed validation, with no person's resume between them`);
      }
      if (stage !== null && published !== null && validated === null) {
        checked = true;
        if (p?.outcome === "stopped" && e.actor?.kind === "human") marks.push(`publication ${n()} was NEVER VALIDATED: ${e.actor.id} stopped the run first`);
        else problems.push(`${at}: the run finished as ${String(p?.outcome)}, and publication ${n()} was never validated`);
      }
    } else if (e.type === "publish.validated") {
      checked = true;
      const a = e.actor as { kind?: unknown; id?: unknown } | null;
      if (a === null || a.kind !== "system" || a.id !== "engine") { problems.push(`${at}: publish.validated was written by the ${whoIs(e.actor)}; only the engine (system engine) writes one`); continue; }
      if (stage === null) { problems.push(`${at}: publish.validated is written by a validate stage, and the loop this run bound declares none`); continue; }
      const shape = validatedProblem(p);
      if (shape !== null) { problems.push(`${at}: ${shape}`); continue; }
      if (e.stage !== stage) { problems.push(`${at}: publish.validated names the stage ${String(e.stage)}, which is not the loop's validate stage (${stage})`); continue; }
      if (published === null) { problems.push(`${at}: publish.validated comes before any publication of its run`); continue; }
      if (validated !== null) { problems.push(`${at}: publication ${n()} was already validated (entry ${validated.seq})`); continue; }
      if (!open) { problems.push(`${at}: publish.validated was written when the stage ${stage} had no pass open`); continue; }
      const ok = p!.ok as boolean;
      validated = { seq: e.seq, ok };
      if (!ok) continue;
      const found = checkPublication(caseDir, entries, published, e.seq - 1);
      if (found.length > 0) problems.push(`${at}: it says the publication is as recorded, and recomputed from the bytes it is not: ${found[0]}`);
    }
  }
  flush();
  return { ok: problems.length === 0, checked, problems, ...(marks.length === 0 ? {} : { marks }) };
}

/** No line for a case with nothing to check; a line for each failed or missing validation, never an unqualified ok beside one; else `validation: ok`, or `validation: BROKEN: <the first difference>`. */
export function validationLines(r: FlowReport & { marks?: string[] }): string[] {
  const marks = (r.marks ?? []).map((m) => `validation: ${m}`);
  if (!r.ok) return [`validation: BROKEN: ${r.problems[0] ?? "it differs"}`, ...marks];
  if (marks.length > 0) return marks;
  return r.checked ? ["validation: ok, every record of what landed holds (an ok one is reproduced from the bytes)"] : [];
}

/**
 * The lessons passes of a loop with structured lessons, judged by the functions the stage used (src/core/lessons-structured.ts): a model is asked only in a run with a reason; the reasons the pass recorded are the run's;
 * a lesson explains only a measure code listed a gap for; and every recorded measure of performance, value and gap note, is what the ledger before it and the bound objective's target make.
 */
export function verifyLessonRuns(caseDir: string): FlowReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let stage: string | null = null;
  let checked = false;
  let targets: Record<string, number> = {};
  const mops = new Map(recomputedMops(entries).map((m) => [m.entry.seq, m]));
  const text = (hash: string): string | null => { const bytes = blobOf(caseDir, { blob: hash }); return bytes === null ? null : new TextDecoder().decode(bytes); };
  for (const [i, e] of entries.entries()) {
    const p = isObj(e.payload) ? (e.payload as Record<string, unknown>) : null;
    if (e.type === "loop.bound") { stage = lockedStageId(caseDir, p?.lock, "lessons_stage"); targets = boundTargets(entries.slice(0, i + 1), text); }
    if (stage === null) continue;
    const mop = mops.get(e.seq);
    if (mop !== undefined) {
      checked = true;
      const { measure, value, note } = mop.entry.payload;
      if (e.actor?.kind !== "system" || e.actor.id !== "feedback") problems.push(`entry ${e.seq}: the measure of performance ${String(measure)} was recorded by the ${whoIs(e.actor)}; only the workbench records one`);
      if (mop.made === null) problems.push(`entry ${e.seq}: records the measure ${String(measure)}, which code does not compute`);
      else if (value !== mop.made.value) problems.push(`entry ${e.seq}: records the measure ${measure} as ${String(value)}, and the ledger makes it ${mop.made.value}`);
      else {
        const gap = gapSentence(measure, mop.made.value, Object.hasOwn(targets, measure) ? targets[measure] : undefined);
        if (note !== (gap === null ? mop.made.note : `${mop.made.note}; ${gap}`)) problems.push(`entry ${e.seq}: its note of the measure ${measure} is not the one the ledger and the bound objective's target make`);
      }
    }
    if (e.type === "model.request" && e.stage === stage) {
      checked = true;
      if (lessonReasons(entries.slice(0, i), targets).length === 0) problems.push(`entry ${e.seq}: the lessons were asked in a run with ${NO_REASON.replace("this run has ", "")}`);
    } else if (e.type === "stage.finished" && p?.stage === stage && p.output !== null && p.output !== undefined) {
      checked = true;
      const bytes = blobOf(caseDir, p.output);
      let out: unknown = null;
      try { out = bytes === null ? null : JSON.parse(new TextDecoder().decode(bytes)); } catch { out = null; }
      if (!isObj(out) || !Array.isArray(out.reasons)) { problems.push(`entry ${e.seq}: its output records no reasons`); continue; }
      const before = entries.slice(0, i);
      // the reasons are what the pass found when it began asking: a request it made is not among them
      const now = lessonReasons(before, targets);
      if (JSON.stringify(out.reasons) !== JSON.stringify(now)) problems.push(`entry ${e.seq}: its reasons (${out.reasons.join(", ") || "none"}) are not the run's (${now.join(", ") || "none"})`);
      const gaps = gapsRecorded(before, targets);
      for (const l of Array.isArray(out.lessons) ? out.lessons : []) {
        const why = explainProblem(isObj(l) ? l.measure : undefined, gaps);
        if (why !== null) problems.push(`entry ${e.seq}: a lesson of its output: ${why}`);
      }
    }
  }
  return { ok: problems.length === 0, checked, problems };
}

export function lessonRunLines(r: FlowReport): string[] {
  if (r.ok && !r.checked) return [];
  return [r.ok ? "lesson runs: ok, each lessons call has a reason the ledger holds" : `lesson runs: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

// ---------- named product sections (flow.sections) ----------

export interface SectionsReport extends FlowReport {
  /** The declared optional sections the latest draft leaves out, as code derives them; none when it leaves none. */
  omitted: string[];
}

/** The declaration a bound lock records (`flow.sections`), or null when it records none that reads as one. */
function lockSectionsOf(lock: unknown): SectionsDecl | null {
  if (!isObj(lock) || !isObj(lock.flow) || !Object.hasOwn(lock.flow, "sections")) return null;
  const read = sectionsDeclProblem((lock.flow as Record<string, unknown>).sections);
  return typeof read === "string" ? null : read.sections;
}

/**
 * Every draft's sections held to the declaration of the loop version the run bound, by the one rule the assemble stage and a person's edit use (src/core/sections.ts), each against the cards folded from the
 * entries before it and the cards the draft records as cited. A loop that declares none: a draft that holds sections is named. What was omitted is derived here, never read from the draft.
 */
export function verifySections(caseDir: string): SectionsReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let decl: SectionsDecl | null = null;
  let checked = false;
  let omitted: string[] = [];
  for (const e of entries) {
    const p = isObj(e.payload) ? (e.payload as Record<string, unknown>) : null;
    if (p === null) continue;
    if (e.type === "loop.bound") {
      const bytes = blobOf(caseDir, p.lock);
      decl = null;
      if (bytes !== null) try { decl = lockSectionsOf(JSON.parse(new TextDecoder().decode(bytes))); } catch { /* an unreadable lock declares none */ }
    } else if (e.type === "draft.revised" && isObj(p.draft) && isObj((p.draft as Record<string, unknown>).product)) {
      const draft = p.draft as Record<string, unknown>;
      const product = draft.product as Record<string, unknown>;
      if (decl === null && !Object.hasOwn(product, "sections") && !Object.hasOwn(product, "sections_omitted")) continue;
      checked = true;
      const card = sectionCards(fold(entries, e.seq - 1).cards);
      const recorded = Array.isArray(draft.cited) ? (draft.cited as unknown[]).filter((c): c is string => typeof c === "string") : [];
      const why = productSectionsProblem(product, decl, { cited: sourcesCited(product, recorded), card });
      if (why !== null) problems.push(`entry ${e.seq}: draft ${String(draft.n)}: ${why}`);
      omitted = decl === null ? [] : omittedSections(decl, Array.isArray(product.sections) ? (product.sections as unknown[]).filter(isObj) as { id: unknown }[] : []);
    }
  }
  return { ok: problems.length === 0, checked, problems, omitted };
}

/** No line for a case with nothing to check; else `sections: ok` or `sections: BROKEN: <the first difference>`, and what the latest draft omits. */
export function sectionsLines(r: SectionsReport): string[] {
  if (r.ok && !r.checked) return [];
  return [r.ok ? "sections: ok, every draft holds the sections the loop this run bound declares" : `sections: BROKEN: ${r.problems[0] ?? "it differs"}`, ...(r.omitted.length === 0 ? [] : [omittedLine(r.omitted)])];
}

// ---------- planned research (flow.research: planned) ----------

/** What a bound lock of a loop with planned research says: its research stages and its two plan-wide caps (null: it names no number). Null when the loop did not opt in. */
interface PlannedLock { stages: string[]; lookups: number | null; subgoals: number | null }
function lockPlannedOf(lock: unknown): PlannedLock | null {
  if (!isObj(lock) || !isObj(lock.flow) || (lock.flow as Record<string, unknown>).research !== "planned") return null;
  const stages = (lock as Record<string, unknown>).research_stages;
  const given = (lock.flow as Record<string, unknown>).caps;
  const caps = isObj(given) ? (given as Record<string, unknown>) : {};
  const num = (x: unknown): number | null => (typeof x === "number" ? x : null);
  return { stages: Array.isArray(stages) ? stages.filter((s): s is string => typeof s === "string") : [], lookups: num(caps.planned_lookups), subgoals: num(caps.plan_subgoals) };
}

interface PlannedQuery { id: string; seq: number; step: string | null; value: unknown; plan: string; purpose: unknown }
interface PlannedSeen {
  id: string; seq: number; step: string | null; pivot: unknown; value: unknown; window: unknown; plan: string | null; result: { blob: unknown; rows: number; rows_hash: string; coverage: unknown } | null; failed: boolean;
}

/**
 * Planned research recomputed from the ledger, by the rules the research tool runs by (src/core/planned.ts). In a loop that opted in: every query marked as run by code is for an accepted step of the accepted plan, on that
 * step's pivot, source and window, and on the plan's value or one the step's source step returned (read from the stored rows); every step's record accounts for each such value (looked up, over a cap, or not of the type), within the
 * caps, with a marked query behind each lookup; no step lookup is sent unmarked; and no research pass finishes with an accepted step it never recorded. In a loop that did not opt in, any mark or record is named.
 * Not proved: that a value counted as not of its type is not (no pattern is in the case), or why a changed pivot or a refusal stopped a step.
 */
export function verifyPlanned(caseDir: string): FlowReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let checked = false;
  let research: PlannedLock | null = null;
  const plans = new Map<string, Plan>();
  let accepted: { plan: Plan; steps: string[] } | null = null;
  const cards = new Map<string, Record<string, unknown>>();
  const discarded = new Set<string>();
  /** The cards discarded when each step last started: a step reads the values it follows before its start is written. */
  const discardedAt = new Map<string, Set<string>>();
  const queries = new Map<string, PlannedSeen>();
  let pending: PlannedQuery[] = [];
  /** The values code sent lookups for under the accepted plan, by step: a re-sent one counts once. */
  let sent = new Set<string>();
  const records = new Map<string, PlannedRecord>();
  const stepCards = new Map<string, string[]>();
  const same = (a: unknown, b: unknown): boolean => canonical((a ?? null) as Json) === canonical((b ?? null) as Json);

  /** The full rows of a card's query, or its preview; `whole` says whether every row was read. */
  const tableOf = (card: Record<string, unknown>): { columns: string[]; rows: unknown[][]; whole: boolean } => {
    const preview = { columns: Array.isArray(card.columns) ? (card.columns as string[]) : [], rows: Array.isArray(card.rows) ? (card.rows as unknown[][]) : [] };
    const q = queries.get(String(card.query));
    if (q?.result != null) {
      const back = rowsBack(caseDir, entries, { issued_seq: q.seq, result: q.result.blob, rows: q.result.rows, rows_hash: q.result.rows_hash } as unknown as CaseState["queries"][string]);
      if (back !== null) return { ...back, whole: true };
    }
    return { ...preview, whole: Number(card.row_count) <= preview.rows.length };
  };

  const judge = (seq: number, step: string, p: Record<string, unknown>): void => {
    const bad = (what: string): void => { problems.push(`entry ${seq}: planned step ${step}: ${what}`); };
    const rec = p.planned as PlannedRecord;
    if (!isObj(rec) || !Array.isArray(rec.lookups) || !rec.lookups.every(isObj) || !Number.isInteger(rec.left) || !Number.isInteger(rec.skipped) || rec.left < 0 || rec.skipped < 0
      || !(rec.unrun === null || (PLANNED_UNRUN as readonly string[]).includes(rec.unrun)) || !(rec.from === null || (isObj(rec.from) && Array.isArray(rec.from.columns) && Array.isArray(rec.from.cards)))) return bad("its record is not a record of a planned step");
    if (accepted === null || rec.plan !== accepted.plan.id) return bad(`its record names the plan ${String(rec.plan)}, and the accepted plan is ${accepted?.plan.id ?? "none"}`);
    const def = accepted.plan.steps.find((s) => s.id === step);
    if (def === undefined || !accepted.steps.includes(step)) return bad("it is not an accepted step of the accepted plan");
    const used = subgoalSteps(accepted.plan, accepted.steps, def.subgoal).reduce((n, s) => n + (s === step ? 0 : records.get(s)?.lookups.length ?? 0), 0);
    const others = [...records].reduce((n, [s, r]) => n + (s === step ? 0 : r.lookups.length), 0);
    const most = research?.lookups ?? 0;
    const cap = plannedCap(def, used, most - others);
    const values = rec.lookups.map((l) => String(l.value));
    if (values.length > cap) bad(`it looked up ${values.length} values, over the cap of ${cap}`);
    if (others + values.length > most) bad(`the plan's records now hold ${others + values.length} lookups, over the cap of ${most} a plan`);
    if (new Set(values).size !== values.length) bad("it records a value twice");
    if (rec.unrun !== null && values.length > 0) bad("it records lookups and also that it ran none");
    if (rec.unrun === null && values.length === 0) bad("it records no lookup and no reason");

    const source = def.from.value !== "" ? null : sourceStepOf(accepted.plan, accepted.steps, def);
    let candidates: string[] | null = null;
    let whole = true;
    if (rec.unrun === "no-earlier-step") {
      if (def.from.value !== "" || source !== null) bad(`it records that no earlier step finds a ${def.from.type}, and ${source === null ? "the plan gives the value" : `step ${source.id} does`}`);
    } else if (rec.unrun !== "pins" && rec.unrun !== "refused") {
      if (def.from.value !== "") {
        if (rec.from !== null) bad("the plan gives its value, and its record reads values from another step");
        candidates = [def.from.value];
      } else if (source === null || rec.from === null || rec.from.step !== source.id) {
        bad(`its values are to come from ${source === null ? "no step" : `step ${source.id}`}, and its record names ${rec.from === null ? "none" : rec.from.step}`);
      } else {
        const found = stepCards.get(source.id) ?? [];
        const tables: { columns: string[]; rows: unknown[][] }[] = [];
        for (const id of rec.from.cards) {
          const card = cards.get(id);
          if (card === undefined || !found.includes(id)) { bad(`it follows card ${id}, which is no card of step ${source.id}`); continue; }
          if ((discardedAt.get(step) ?? discarded).has(id)) bad(`it follows card ${id}, which a person had discarded`);
          const table = tableOf(card);
          whole &&= table.whole;
          const types = Array.isArray(card.column_types) ? (card.column_types as unknown[]) : [];
          for (const column of rec.from.columns) {
            const at = table.columns.indexOf(column);
            if (at >= 0 && types[at] !== def.from.type) bad(`it reads the column ${column} of card ${id}, which is not a ${def.from.type} column`);
          }
          tables.push(table);
        }
        candidates = candidatesOf(tables, rec.from.columns);
      }
    }
    if (candidates !== null) {
      let at = 0;
      for (const value of values) {
        const next = candidates.indexOf(value, at);
        if (next >= 0) { at = next + 1; continue; }
        if (whole) bad(source === null ? `it looked up ${value}, which is not the value the plan gives (${def.from.value})` : `it looked up ${value}, which is not a value step ${source.id} returned, in the order it returned them`);
      }
      if (whole && rec.unrun !== "no-values" && values.length + rec.left + rec.skipped !== candidates.length) bad(`it records ${values.length} looked up, ${rec.left} left and ${rec.skipped} not of the type, of ${candidates.length} values`);
      if (rec.left > 0 && values.length < cap) bad(`it left ${rec.left} values under the cap: it looked up ${values.length}, fewer than the cap of ${cap}`);
      if (rec.unrun === "no-values" && whole && (rec.left !== 0 || rec.skipped !== candidates.length)) bad(`it records nothing to follow, and ${source === null ? "the plan gives a value" : `step ${source.id} returned ${candidates.length} values`}`);
      if (rec.unrun === "cap" && cap !== 0) bad("it records the cap as used up, and it is not");
    }

    const listed = new Set<string>();
    for (const l of rec.lookups) {
      if (l.query === null) {
        if (l.outcome !== "refused" && l.outcome !== "needs_budget") bad(`it records ${String(l.value)} as ${String(l.outcome)} with no query`);
        continue;
      }
      listed.add(l.query);
      const q = queries.get(l.query);
      if (q === undefined) { bad(`it lists the query ${l.query}, which the case has not`); continue; }
      if (q.pivot !== def.pivot || !same(q.window, def.window) || (q.value !== undefined && q.value !== l.value)) bad(`the query ${l.query} it lists is not its pivot on ${String(l.value)} over its window`);
      if (l.reused !== true && (q.plan !== rec.plan || q.step !== step)) bad(`the query ${l.query} it lists is not marked as run by code for this step`);
      const ran = q.failed ? "failed" : q.result === null ? null : isObj(q.result.coverage) && q.result.coverage.kind === "partial" ? "partial" : q.result.rows === 0 ? "empty" : "answered";
      if (ran !== l.outcome) bad(`it records ${String(l.value)} as ${String(l.outcome)}, and the query ${l.query} ended ${ran ?? "with nothing recorded"}`);
    }
    const outcome = rec.unrun === null ? plannedOutcome(rec.lookups, rec.left) : "blocked";
    if (p.outcome !== outcome) bad(`it finished ${String(p.outcome)}, and its lookups make it ${outcome}`);
    // a lookup of this step the record does not list: only one an interrupted attempt left (failed, partial or unfinished) on one of its values, or the price of one
    for (const q of pending) {
      if (q.step !== step || q.plan !== rec.plan || listed.has(q.id)) continue;
      const seen = queries.get(q.id)!;
      const kept = seen.result !== null && isObj(seen.result.coverage) && seen.result.coverage.kind === "full";
      const ofStep = candidates === null || q.value === undefined || candidates.includes(String(q.value));
      if (!ofStep) problems.push(`entry ${q.seq}: ${q.id}: run by code for step ${step} on ${String(q.value)}, which is not one of its values`);
      else if (q.purpose !== "estimate" && kept) problems.push(`entry ${q.seq}: ${q.id}: run by code for step ${step}, and the step's record does not list it`);
    }
    pending = pending.filter((q) => !(q.step === step && q.plan === rec.plan));
  };

  for (const e of entries) {
    const p = isObj(e.payload) ? (e.payload as Record<string, unknown>) : null;
    if (p === null) continue;
    if (e.type === "loop.bound") {
      const bytes = blobOf(caseDir, p.lock);
      research = null;
      if (bytes !== null) try { research = lockPlannedOf(JSON.parse(new TextDecoder().decode(bytes))); } catch { research = null; }
      if (research !== null) checked = true;
    } else if (e.type === "plan.proposed" && isObj(p.plan)) {
      const plan = p.plan as unknown as Plan;
      if (Array.isArray(plan.steps) && Array.isArray(plan.subgoals)) plans.set(String(plan.id), plan);
    } else if (e.type === "plan.accepted") {
      const plan = plans.get(String(p.plan));
      accepted = plan === undefined || !Array.isArray(p.steps) ? null : { plan, steps: p.steps as string[] };
      if (research !== null && accepted !== null) {
        if (research.lookups === null || research.subgoals === null) problems.push(`entry ${e.seq}: the loop this run bound plans its research and names no cap on its plan`);
        else if (accepted.plan.subgoals.length > research.subgoals) problems.push(`entry ${e.seq}: ${accepted.plan.id} has ${accepted.plan.subgoals.length} sub-goals, over the cap of ${research.subgoals} (flow.caps.plan_subgoals)`);
      }
      sent = new Set();
      records.clear();
      stepCards.clear();
      pending = [];
    } else if (e.type === "card.created" && isObj(p.card)) {
      cards.set(String((p.card as Record<string, unknown>).id), p.card as Record<string, unknown>);
    } else if (e.type === "card.discarded") {
      discarded.add(String(p.card));
    } else if (e.type === "card.restored") {
      discarded.delete(String(p.card));
    } else if (e.type === "step.started") {
      discardedAt.set(String(p.step), new Set(discarded));
    } else if (e.type === "query.issued") {
      const mark = isObj(p.planned) ? String((p.planned as Record<string, unknown>).plan) : null;
      const id = String(p.query);
      const step = typeof p.step === "string" ? p.step : null;
      const value = isObj(p.bound) ? (p.bound as Record<string, unknown>).value : undefined;
      const window = isObj(p.clamped) ? p.clamped : p.window;
      queries.set(id, { id, seq: e.seq, step, pivot: p.pivot, value, window, plan: mark, result: null, failed: false });
      const bad = (what: string): void => { problems.push(`entry ${e.seq}: ${id}: ${what}`); };
      if (Object.hasOwn(p, "planned")) {
        checked = true;
        if (research === null) { bad("it is marked as run by code, and the loop this run bound did not opt in to planned research"); continue; }
        if (accepted === null || mark !== accepted.plan.id) { bad(`it is marked as run by code for the plan ${String(mark)}, and the accepted plan is ${accepted?.plan.id ?? "none"}`); continue; }
        const def = accepted.plan.steps.find((s) => s.id === step);
        if (def === undefined || !accepted.steps.includes(def.id)) { bad(`it is run by code for the step ${String(step)}, which is not an accepted step of the accepted plan`); continue; }
        if (p.purpose !== "estimate") {
          if (p.pivot !== def.pivot) bad(`it is run by code for step ${def.id} on the pivot ${String(p.pivot)}, and the step's is ${def.pivot}`);
          if (!same(window, def.window)) bad(`it is run by code for step ${def.id} over another window than the step's`);
        }
        if (def.from.value !== "" && value !== undefined && value !== def.from.value) bad(`it is run by code for step ${def.id} on ${String(value)}, and the plan gives ${def.from.value}`);
        pending.push({ id, seq: e.seq, step, value, plan: accepted.plan.id, purpose: p.purpose });
        if (p.purpose !== "estimate") {
          sent.add(`${def.id}\n${String(value)}`);
          if (research.lookups !== null && sent.size === research.lookups + 1) bad(`code has sent ${sent.size} lookups under ${accepted.plan.id}, over the cap of ${research.lookups} a plan`);
        }
      } else if (research !== null && step !== null && p.purpose === "result" && isObj(e.actor) && (e.actor as { kind?: unknown }).kind === "agent") {
        bad(`a lookup of step ${step} was sent with no plan mark; in planned research only code runs a step`);
      }
    } else if (e.type === "query.result") {
      const q = queries.get(String(p.query));
      if (q !== undefined) q.result = { blob: p.result, rows: Number(p.rows), rows_hash: String(p.rows_hash), coverage: p.coverage };
    } else if (e.type === "query.failed") {
      const q = queries.get(String(p.query));
      if (q !== undefined) q.failed = true;
    } else if (e.type === "step.finished") {
      const step = String(p.step);
      if (Object.hasOwn(p, "planned")) {
        checked = true;
        if (research === null) problems.push(`entry ${e.seq}: step ${step} records a lookup run by code, and the loop this run bound did not opt in to planned research`);
        else {
          judge(e.seq, step, p);
          const rec = p.planned as PlannedRecord;
          if (isObj(rec) && Array.isArray(rec.lookups)) records.set(step, rec);
        }
      } else if (research !== null && accepted !== null && accepted.steps.includes(step) && !(isObj(e.actor) && (e.actor as { id?: unknown }).id === "playbook")) {
        problems.push(`entry ${e.seq}: step ${step} finished with no record of what code ran, and the loop this run bound plans its research`);
      }
      if (Array.isArray(p.cards)) stepCards.set(step, p.cards as string[]);
    } else if (e.type === "stage.finished" && research !== null && accepted !== null && typeof p.stage === "string" && research.stages.includes(p.stage) && p.outcome !== "declined") {
      for (const step of accepted.plan.steps) {
        if (accepted.steps.includes(step.id) && step.playbook === undefined && !stepCards.has(step.id)) {
          problems.push(`entry ${e.seq}: the research stage finished, and the accepted step ${step.id} was never run: there is no record of it`);
        }
      }
    }
  }
  return { ok: problems.length === 0, checked, problems };
}

/** No line for a case with nothing to check; else `planned research: ok` or `planned research: BROKEN: <the first difference>`. */
export function plannedLines(r: FlowReport): string[] {
  if (r.ok && !r.checked) return [];
  return [r.ok ? "planned research: ok, every lookup run by code is one the accepted plan holds, and none it holds is left unsaid" : `planned research: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

// ---------- what a revision keeps (flow.revisions: keep) ----------

const keepsParts = (lock: unknown): boolean => isObj(lock) && isObj(lock.flow) && (lock.flow as Record<string, unknown>).revisions === "keep";
const KEPT_PARTS = ["claims", "judgments", "hypotheses", "matrix", "sections"] as const;
/** The parts of a product a revision keeps, as one comparable text each: the sources section is code's and is verifySections'. */
const keptOf = (product: Record<string, unknown>): Record<(typeof KEPT_PARTS)[number], string> => Object.fromEntries(KEPT_PARTS.map((k) => {
  const v = k === "sections" ? (Array.isArray(product.sections) ? (product.sections as unknown[]).filter((s) => isObj(s) && s.id !== SOURCES_SECTION) : []) : product[k] ?? null;
  return [k, canonical(v as Json)];
})) as Record<(typeof KEPT_PARTS)[number], string>;

/**
 * Every revision of a loop that keeps parts, rebuilt by the one function the assemble stage builds by (src/core/carry.ts): from the draft before, the answer the stage finished with, the named sections its
 * pass set (its accepted propose_narrative calls) and the plan accepted then. A draft the workbench wrote itself keeps every part. A person's edit states its own.
 */
export function verifyRevisions(caseDir: string): FlowReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let checked = false;
  let keeps = false;
  let decl: SectionsDecl | null = null;
  /** The named sections the assemble pass under way has set, by stage; and the calls not yet returned. */
  const set = new Map<string, Map<string, ProductSection>>();
  const calls = new Map<string, { stage: string; section: ProductSection }>();
  let previous: Product | null = null;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    const p = isObj(e.payload) ? (e.payload as Record<string, unknown>) : null;
    if (p === null) continue;
    const stage = typeof e.stage === "string" ? e.stage : "";
    if (e.type === "loop.bound") {
      const bytes = blobOf(caseDir, p.lock);
      let lock: unknown = null;
      if (bytes !== null) try { lock = JSON.parse(new TextDecoder().decode(bytes)); } catch { lock = null; }
      keeps = keepsParts(lock);
      decl = lockSectionsOf(lock);
    } else if (e.type === "stage.started" && typeof p.stage === "string") set.set(p.stage, new Map());
    else if (e.type === "tool.called" && p.tool === "propose_narrative") {
      const args = isObj(p.args) ? (p.args as Record<string, unknown>) : null;
      if (args !== null && typeof args.section === "string" && decl !== null && writtenSections(decl).includes(args.section)) {
        calls.set(String(p.call), { stage, section: { id: args.section, text: String(args.text ?? ""), cites: Array.isArray(args.cites) ? args.cites.filter((c): c is string => typeof c === "string") : [] } });
      }
    } else if (e.type === "tool.returned") {
      const made = calls.get(String(p.call));
      if (made !== undefined && p.ok === true) set.get(made.stage)?.set(made.section.id, made.section);
    } else if (e.type === "draft.revised" && isObj(p.draft) && isObj((p.draft as Record<string, unknown>).product)) {
      const draft = p.draft as Record<string, unknown>;
      const product = draft.product as unknown as Product;
      const before = previous;
      previous = product;
      if (!keeps) continue;
      const kind = (e.actor as { kind?: unknown } | null)?.kind;
      if (kind === "human") continue;
      const wrong = (made: Record<string, unknown>, said: string): void => {
        const have = keptOf(product as unknown as Record<string, unknown>), want = keptOf(made);
        for (const k of KEPT_PARTS) if (have[k] !== want[k]) problems.push(`entry ${e.seq}: draft ${String(draft.n)}: its ${k} are not ${said}`);
      };
      if (kind !== "agent") {
        if (before !== null) { checked = true; wrong(before as unknown as Record<string, unknown>, "those the draft before held"); }
        continue;
      }
      // the answer is in the entry that finishes the stage, after the draft's own
      const end = entries.slice(i + 1).find((x) => x.type === "stage.finished" && isObj(x.payload) && (x.payload as Record<string, unknown>).stage === stage);
      const bytes = end === undefined ? null : blobOf(caseDir, (end.payload as Record<string, unknown>).output);
      let answer: unknown = null;
      if (bytes !== null) try { answer = JSON.parse(new TextDecoder().decode(bytes)); } catch { answer = null; }
      // a run stopped between the draft's commit and the stage's end left no answer to judge by
      if (!isObj(answer)) continue;
      checked = true;
      const plan = fold(entries, e.seq - 1).plan.current;
      const made = carriedParts(before, answer as AnswerParts, [...(set.get(stage)?.values() ?? [])], decl, plan === null ? [] : hypothesisIds(plan));
      wrong(made as unknown as Record<string, unknown>, "those the answer gave or the draft before held");
    }
  }
  return { ok: problems.length === 0, checked, problems };
}

export function revisionLines(r: FlowReport): string[] {
  return r.ok && !r.checked ? [] : [r.ok ? "revisions: ok, every revision holds the parts it was to keep" : `revisions: BROKEN: ${r.problems[0] ?? "it differs"}`];
}

// ---------- what a draft is held to while it is written (flow.audit, flow.section_caps) ----------

/**
 * Every draft an analyst wrote in a loop that requires an audit holds one, and every section call accepted in a loop with section caps is within its cap: both by the functions the assemble stage
 * and propose_narrative refuse by (src/core/drafting-limits.ts).
 */
export function verifyDrafting(caseDir: string): FlowReport {
  const entries = entriesOf(join(caseDir, "ledger.sqlite"));
  const problems: string[] = [];
  let checked = false;
  let audit = false;
  let caps: SectionCaps | null = null;
  /** The section calls not yet returned. */
  const calls = new Map<string, { section: string; text: string }>();
  for (const e of entries) {
    const p = isObj(e.payload) ? (e.payload as Record<string, unknown>) : null;
    if (p === null) continue;
    if (e.type === "loop.bound") {
      const bytes = blobOf(caseDir, p.lock);
      let lock: unknown = null;
      if (bytes !== null) try { lock = JSON.parse(new TextDecoder().decode(bytes)); } catch { lock = null; }
      const flow = isObj(lock) && isObj(lock.flow) ? (lock.flow as Record<string, unknown>) : null;
      audit = flow?.audit === "required";
      caps = flow !== null && isObj(flow.section_caps) ? (flow.section_caps as SectionCaps) : null;
    } else if (e.type === "tool.called" && p.tool === "propose_narrative" && caps !== null) {
      let args: unknown = p.args;
      const stored = blobOf(caseDir, args);
      if (stored !== null) try { args = JSON.parse(new TextDecoder().decode(stored)); } catch { args = null; }
      if (isObj(args)) calls.set(String(p.call), { section: String((args as Record<string, unknown>).section), text: String((args as Record<string, unknown>).text ?? "") });
    } else if (e.type === "tool.returned" && caps !== null) {
      const made = calls.get(String(p.call));
      if (made === undefined || p.ok !== true) continue;
      checked = true;
      const over = capProblem(made.section, made.text, caps);
      if (over !== null) problems.push(`entry ${e.seq}: a section call was accepted over its cap: ${over}`);
    } else if (e.type === "draft.revised" && audit && isObj(p.draft) && isObj((p.draft as Record<string, unknown>).product)) {
      const draft = p.draft as Record<string, unknown>;
      const product = draft.product as Record<string, unknown>;
      if ((e.actor as { kind?: unknown } | null)?.kind !== "agent" || product.kind !== undefined) continue;
      checked = true;
      const why = auditProblem(product.claims, claimIdsOf(fold(entries, e.seq - 1).cards));
      if (why !== null) problems.push(`entry ${e.seq}: draft ${String(draft.n)} ${why.replace(/^the draft /, "")}`);
    }
  }
  return { ok: problems.length === 0, checked, problems };
}

export function draftingLines(r: FlowReport): string[] {
  return r.ok && !r.checked ? [] : [r.ok ? "drafting: ok, every draft holds the audit it was to hold and every accepted section is within its cap" : `drafting: BROKEN: ${r.problems[0] ?? "it differs"}`];
}
