// Slice 24, Task 3: a small case folder for the evidence checks, written straight into a ledger (no engine): a synthetic org of the evidence seats bound at a run's start, a signed scope, the
// cards of the lookups (the exhibit register's, a host's raw artifact rows, and a plain one), the blobs the queries recorded, and the entries each test adds. MODELLED data only: invented
// hosts, accounts and hashes. `rewrite` (signed-case) edits a copy and re-chains every hash, so the chain verifies and only a check of this slice can name the lie.
import { mkdirSync } from "node:fs";
import { makeFrozenSet } from "../../src/core/evidence-set";
import type { FrozenSet } from "../../src/core/evidence";
import type { BlobRef } from "../../src/core/types";
import { join } from "node:path";
import { exhibitHash } from "pivot/synth/evidence/exhibit";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { Ledger } from "../../src/core/ledger";
import type { ScopeRecord } from "../../src/core/scope";
import { rowsHashOf, queryHashOf } from "../../src/core/evidence-set";
import type { Actor, EntryInput, Product } from "../../src/core/types";
import { card } from "./entries";
import { loaded, persona } from "./signed-case";
import type { Body } from "./signed-case";
import { PLAN } from "./tools-fixture";

export const CASE_ID = "CASE-1";
export const human = (id: string): Actor => ({ kind: "human", id });
export const personaOf = persona;
export const SYS: Actor = { kind: "system", id: "test" };
export const HOST = "host-7";
export const ACQUIRED = "2026-10-03T12:00:00.000Z";
export const SCOPE: ScopeRecord = { accounts: ["svc-a"], hosts: [HOST], sources: ["exhibit-register", "host-artifacts", "badge"], window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-10T00:00:00.000Z" }, query_cap: 20 };

export const EV_ORG: Body = {
  kind: "org", id: "evidence-test", title: "Evidence (test)", version: 1, synthetic: true,
  teams: [{ id: "room", title: "Evidence room" }, { id: "legal", title: "Legal" }],
  seats: [
    { id: "custodian", team: "room", title: "Custodian", work_roles: [], acts_as: ["custodian"], views: ["requester"] },
    { id: "examiner", team: "room", title: "Examiner", work_roles: ["IN-WRL-002"], acts_as: ["evidence-examiner"], views: ["analyst"] },
    { id: "second-examiner", team: "room", title: "Second examiner", work_roles: ["IN-WRL-002"], acts_as: ["evidence-examiner"], views: ["analyst"] },
    { id: "authorizer", team: "legal", title: "Authorizer", work_roles: [], acts_as: ["authorizer"], views: ["requester"] },
    { id: "counsel", team: "legal", title: "Counsel", work_roles: ["OG-WRL-006"], acts_as: ["counsel"], views: ["analyst"] },
  ],
  persons: [
    { id: "analyst", holds: [{ seat: "custodian" }, { seat: "second-examiner" }, { seat: "counsel" }] },
    { id: "colleague", holds: [{ seat: "authorizer" }, { seat: "examiner" }] },
  ],
  personas: [
    { id: "persona-custodian", seat: "custodian" }, { id: "persona-examiner", seat: "examiner" },
    { id: "persona-second", seat: "second-examiner" }, { id: "persona-authorizer", seat: "authorizer" },
    { id: "persona-counsel", seat: "counsel" },
  ],
};
/** The same org, real (not synthetic): its personas are refused. */
export const REAL_ORG: Body = { ...EV_ORG, id: "evidence-real", synthetic: false, personas: [] };

/** The host's artifact rows up to the acquisition: what the exhibit hash is over (the columns of the host_artifacts table). */
export const ARTIFACT_COLUMNS = ["ts", "host", "kind", "name", "location_class", "account", "detail"];
export const ARTIFACT_ROWS: Json[][] = [
  ["2026-10-02T01:00:00.000Z", HOST, "scheduled_task", "rotate-logs", "system", "svc-a", "standard"],
  ["2026-10-02T09:30:00.000Z", HOST, "service", "agent-update", "system", "svc-a", "signed"],
  ["2026-10-03T03:00:00.000Z", HOST, "file_drop", "tmp-9f3", "temp", "svc-a", "script"],
];
const asObjects = (columns: string[], rows: Json[][]) => rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]!])));
export const GOOD_HASH = exhibitHash(asObjects(ARTIFACT_COLUMNS, ARTIFACT_ROWS) as never);
export const REGISTER_COLUMNS = ["exhibit_id", "acquired_at", "method", "condition", "copy_no", "claimed_hash", "bytes", "row_count", "custodian_account"];
const regRow = (copy: number, hash: string): Json[] => ["EX-4100", ACQUIRED, "dd-image", "original", copy, hash, 4096, ARTIFACT_ROWS.length, "svc-a"];
export const REGISTER_ROWS: Json[][] = [regRow(1, GOOD_HASH), regRow(2, "f".repeat(64))];

const WIN = { from: "2026-10-01T00:00:00.000Z", to: "2026-10-04T00:00:00.000Z" };
const LOOKS_TEXT: Record<string, string> = {
  host_to_exhibits: "select exhibit_id from exhibits where host = $value",
  exhibit_rows: "select ts from host_artifacts where host = $value",
  account_to_badge_days: "select day from badge where who = $value",
};
/** The pivot file the case's lock names (a scope-required loop locks every catalogue pivot file's bytes into the case): the three pivots the lookups use, their texts as the lookups send them. */
const PIVOT_MANIFEST = `kind: pivots\npivots:\n${["host_to_exhibits", "exhibit_rows", "account_to_badge_days"].map((id) => `  - id: ${id}\n    query: "${LOOKS_TEXT[id]}"\n`).join("")}`;
const PIVOT_HASH = sha256Hex(PIVOT_MANIFEST);
export function issued(q: string, source: string, pivot: string, value: string, text: string): EntryInput {
  return { type: "query.issued", actor: SYS, payload: { query: q, source, source_hash: "a".repeat(64), pivot, pivot_hash: PIVOT_HASH, connector: "fakeathena", text, bound: { value }, window: WIN, why: "test", estimate: null, step: null, verifies: null, purpose: "result" } };
}
export interface Look { id: string; card: string; source: string; pivot: string; value: string; text: string; columns: string[]; rows: Json[][] }
export const LOOKS: Look[] = [
  { id: "q1", card: "c1", source: "exhibit-register", pivot: "host_to_exhibits", value: HOST, text: "select exhibit_id from exhibits where host = $value", columns: REGISTER_COLUMNS, rows: REGISTER_ROWS },
  { id: "q2", card: "c2", source: "host-artifacts", pivot: "exhibit_rows", value: HOST, text: "select ts from host_artifacts where host = $value", columns: ARTIFACT_COLUMNS, rows: ARTIFACT_ROWS },
  // the second copy's rows, read on their own (a copy is verified from the rows its own card holds)
  { id: "q4", card: "c4", source: "host-artifacts", pivot: "exhibit_rows", value: HOST, text: "select ts from host_artifacts where host = $value", columns: ARTIFACT_COLUMNS, rows: ARTIFACT_ROWS },
  { id: "q3", card: "c3", source: "badge", pivot: "account_to_badge_days", value: "svc-a", text: "select day from badge where who = $value", columns: ["day", "swipes"], rows: [["2026-10-02", 3]] },
];

export interface Built { dir: string; blobs: BlobStore; ledger: Ledger; tick: () => string }
/**
 * A case with everything a freeze needs: the org bound at a run's start, the plan signed with SCOPE, and the three lookups with their cards. `through` stops after a stage
 * ("start", "plan", "looks"). The ledger stays open: tests append to it, then call `done()` before verify reads it.
 */
export function evidenceCase(tmp: string, name: string, org: Body = EV_ORG, through: "start" | "plan" | "looks" = "looks"): Built & { done: () => void } {
  const dir = join(tmp, name, CASE_ID);
  mkdirSync(dir, { recursive: true });
  const blobs = new BlobStore(join(dir, "blobs"));
  let t = 0;
  const base = Date.parse("2026-10-05T08:00:00.000Z");
  const tick = (): string => new Date(base + 1000 * t++).toISOString();
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), CASE_ID, { now: tick });
  ledger.append({ type: "case.created", payload: { id: CASE_ID, title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" }, actor: human("analyst") });
  const lock = blobs.put(JSON.stringify({ loop: "matter", items: [], pivot_catalogue: [blobs.put(PIVOT_MANIFEST, "text/yaml").blob], scope: "required" }), "application/json");
  const orgFile = loaded(org);
  const orgBlob = blobs.put(orgFile.bytes, "application/json");
  const at = tick();
  ledger.appendMany([
    { type: "loop.bound", payload: { loop: "matter", version: 1, hash: "c".repeat(64), lock }, actor: SYS },
    { type: "org.bound", payload: { org: orgFile.org.id, version: orgFile.org.version, synthetic: orgFile.org.synthetic, hash: orgFile.hash, blob: orgBlob }, actor: SYS },
    { type: "run.started", payload: { run: "run-1", pipeline: "matter", pipeline_hash: "d".repeat(64), stages: [] }, actor: SYS },
  ] as EntryInput[], at);
  if (through !== "start") {
    ledger.append({ type: "plan.proposed", payload: { plan: PLAN("plan-1") }, actor: SYS });
    const scopeHash = sha256Hex(canonical(SCOPE as unknown as Json));
    ledger.append({ type: "plan.accepted", payload: { plan: "plan-1", steps: ["s1"], budgets: {}, scope: SCOPE, scope_hash: scopeHash }, actor: human("analyst") });
  }
  if (through === "looks") {
    for (const l of LOOKS) {
      ledger.append(issued(l.id, l.source, l.pivot, l.value, l.text));
      const result = blobs.put(JSON.stringify({ columns: l.columns, rows: l.rows }), "application/json");
      ledger.append({ type: "query.result", actor: SYS, payload: { query: l.id, result, rows: l.rows.length, rows_hash: rowsHashOf(l.columns, l.rows), coverage: { kind: "full" }, duration_ms: 1, cost: null } });
      ledger.append({ type: "card.created", actor: SYS, payload: { card: card(l.card, { query: l.id, source: l.source, columns: l.columns, rows: l.rows, row_count: l.rows.length, title: `Card ${l.card}` }) } });
    }
  }
  return { dir, blobs, ledger, tick, done: () => ledger.close() };
}
/** The set a freeze would record for the three lookups, as the writer builds it. */
export const frozenItems = () => LOOKS.map((l) => ({ card: l.card, query_hash: queryHashOf({ source: l.source, text: l.text, bound: { value: l.value }, window: WIN }), rows_hash: rowsHashOf(l.columns, l.rows), source: l.source, row_count: l.rows.length })).sort((a, b) => (a.card < b.card ? -1 : 1));
export const PRODUCT = (cites: string[], variant = "forensic"): Product => ({
  objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "",
  key_findings: [{ id: "f1", statement: "x", likelihood: "likely", confidence: "moderate", confidence_basis: "b", cites, assumptions: [], reasoning: "r" }], variant,
  // slice 24, task 4: the variants' own fields (a matter's product states a timeline, and a forensic one the exhibit it examined)
  ...(variant !== "forensic" && variant !== "investigative" ? {} : { timeline: [{ key: "file-dropped", at: "2026-10-03T03:00:00.000Z" }] }),
  ...(variant !== "forensic" && variant !== "investigative" ? {} : variant === "forensic" ? { exhibits: ["EX-4100"] } : { items: [{ entity: "svc-a", cause: "other", check: "access", expected: "authorised", observed: "a drop", verdict: "deviate", basis: "stated", interval: null, amount: null, cites: cites.length > 0 ? cites : ["c1"] }] }),
});

// ---------- an honest matter: a complete freeze, two verified exhibits, a complete transfer ----------
export interface Matter extends Built { done: () => void; set: FrozenSet; blob: BlobRef }
const entry = (type: string, payload: unknown, actor: Actor): EntryInput => ({ type, payload, actor } as unknown as EntryInput);
export const frozenPayload = (set: FrozenSet, blob: BlobRef, seat: string, extra: Record<string, unknown> = {}) => ({ set_hash: set.set_hash, count: set.items.length, blob, seat, ...extra });
export const registeredPayload = (copy: number, over: Record<string, unknown> = {}) => ({ exhibit: "EX-4100", copy, host: HOST, claimed_hash: copy === 1 ? GOOD_HASH : "f".repeat(64), bytes: 4096, condition: "original", card: "c1", ...over });
export const verifiedPayload = (copy: number, over: Record<string, unknown> = {}) => ({ exhibit: "EX-4100", copy, computed_hash: GOOD_HASH, match: copy === 1, card: copy === 1 ? "c2" : "c4", rows: ARTIFACT_ROWS.length, ...over });
export const transferPayload = (n: number, from: string, to: string, seat: string, extra: Record<string, unknown> = {}) => ({ exhibit: "EX-4100", copy: 1, n, from, to, terms: "for examination", seat, ...extra });

/** The case after its lookups: frozen by the custodian (analyst) and the authorizer (colleague), the two copies registered and verified (copy 2 is the tampered one), copy 1 moved custodian to examiner. */
export function matter(tmp: string, name: string, org: Body = EV_ORG): Matter {
  const b = evidenceCase(tmp, name, org);
  const set = makeFrozenSet(frozenItems());
  const blob = b.blobs.put(canonical(set as unknown as Json), "application/json");
  const analyst = human("analyst"), colleague = human("colleague");
  b.ledger.appendMany([
    entry("evidence.frozen", frozenPayload(set, blob, "custodian"), analyst),
    entry("evidence.frozen", frozenPayload(set, blob, "authorizer"), colleague),
    entry("exhibit.registered", registeredPayload(1), SYS), entry("exhibit.registered", registeredPayload(2), SYS),
    entry("exhibit.verified", verifiedPayload(1), SYS), entry("exhibit.verified", verifiedPayload(2), SYS),
    entry("exhibit.transferred", transferPayload(1, "custodian", "examiner", "custodian"), analyst),
    entry("exhibit.transferred", transferPayload(1, "custodian", "examiner", "examiner"), colleague),
  ]);
  return { ...b, set, blob };
}
/** Publishes a product citing `cites` (the draft and its publication), as the engine writes them. */
export function publish(b: { ledger: Ledger; blobs: BlobStore }, cites: string[], variant = "forensic", n = 1): void {
  const product = PRODUCT(cites, variant);
  const hash = sha256Hex(canonical(product as unknown as Json));
  b.ledger.append({ type: "draft.revised", actor: SYS, payload: { draft: { n, hash, author: SYS, product, reason: "test", cited: [...cites] } } } as never);
  const bundle = b.blobs.put(`bundle ${n}`, "text/plain");
  b.ledger.append({ type: "product.published", actor: human("analyst"), payload: { n, draft_hash: hash, head_hash: "e".repeat(64), dir: `published/${n}`, bundle } } as never);
}
