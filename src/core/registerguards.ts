// Registers (slice 21), pure and browser-safe: the two registers and their ops, the limits (R4), the clause a loop declares (`registers:`), a subject, the body of
// an entry built from a signed decision, and the exact shape of the four register entries. Nothing here reads a clock, a file or a hash: `register.ts` folds the
// store with them. A register entry is written only at a gate a person passes; nothing here signs, closes or renews for anyone.
import { canonical } from "./canonical";
import type { Json } from "./canonical";
import { isInstant } from "./clock";
import { ID_PATTERN } from "./org";
import { isBool, isObj, isOneOf, isStr } from "./state/guards";
import { isBlobRefShape, isCount } from "./state/shapes";

export const REGISTERS = ["exceptions", "poam"] as const;
export type RegisterName = (typeof REGISTERS)[number];
export type RegisterOp = "grant" | "renew" | "revoke" | "open" | "close" | "reject";

/** R4: every count has a per-item cap and a total cap. */
export const REGISTER_LIMITS = {
  entities: 16, entity_chars: 200, conditions: 8, condition_chars: 500, reason_chars: 2000, body_bytes: 4096, owners: 8,
  versions_per_key: 32, entries_per_register: 2000, snapshot_entries: 200, snapshot_bytes: 262144, decls: 4, cites: 16, cite_chars: 200,
} as const;
const DAY = 86_400_000;

/** Per register: its ops, the ops that carry an expiry (an exception's expiry, a POA&M item's due instant) and how many days after the decision it may be. */
export const REGISTER_TABLE: { readonly [R in RegisterName]: { readonly ops: readonly RegisterOp[]; readonly expiry_ops: readonly RegisterOp[]; readonly max_days: number } } = {
  exceptions: { ops: ["grant", "renew", "revoke"], expiry_ops: ["grant", "renew"], max_days: 366 },
  poam: { ops: ["open", "close", "reject"], expiry_ops: ["open"], max_days: 730 },
};
const MIN_DAYS = 1;
const isRegisterName = (x: unknown): x is RegisterName => isOneOf(x, REGISTERS);
const opsOf = (r: RegisterName): readonly RegisterOp[] => REGISTER_TABLE[r].ops;

// ---------- the loop's clause ----------
/**
 * `subject: inputs` writes about the control and entities the case was handed; `subject: claims` (a POA&M `close` or `reject`) writes about each item a closure case
 * claimed, with the `basis` of the write: `measured` (the criterion's own verdict decides which items) or `attested` (a person names the items in the decision's conditions).
 */
export interface RegisterDecl { id: string; register: RegisterName; op: RegisterOp; on_option: string; subject: "inputs" | "claims"; basis?: "measured" | "attested" }
const DECL_KEYS = ["id", "register", "op", "on_option", "subject", "basis"];
export const BASES = ["measured", "attested"] as const;

/** Why a `registers:` clause cannot be used at a decision gate offering `options` (null: the stage has none), or null. */
export function registerDeclProblem(decl: unknown, options: readonly { id: string; expiry: string; conditions?: string }[] | null): string | null {
  if (!isObj(decl)) return "a registers clause is a mapping";
  const at = `registers clause ${isStr(decl.id) ? decl.id : "?"}`;
  const stray = Object.keys(decl).find((k) => !DECL_KEYS.includes(k));
  if (stray !== undefined) return `${at} has an unknown key "${stray}"`;
  if (!isStr(decl.id) || !ID_PATTERN.test(decl.id)) return `a registers clause's id matches ${ID_PATTERN.source}`;
  if (!isRegisterName(decl.register)) return `${at}: register is one of ${REGISTERS.join(", ")}`;
  if (!isOneOf(decl.op, opsOf(decl.register))) return `${at}: ${decl.register} takes the ops ${opsOf(decl.register).join(", ")}`;
  if (decl.subject !== "inputs" && decl.subject !== "claims") return `${at}: subject is inputs or claims (inputs: the control and entities a handoff or a trigger gave the case; claims: the items a closure case claimed)`;
  if (decl.subject === "inputs") {
    if (decl.register === "poam" && (decl.op === "close" || decl.op === "reject")) return `${at}: close and reject are written on a closure's claims (subject: claims), never on inputs`;
    if (decl.basis !== undefined) return `${at}: basis is for a claims clause`;
  } else {
    if (decl.register !== "poam") return `${at}: claims are on the poam register`;
    if (decl.op !== "close" && decl.op !== "reject") return `${at}: claims take close or reject`;
    if (!isOneOf(decl.basis, BASES)) return `${at}: basis is measured or attested`;
    if (decl.op === "reject" && decl.basis !== "measured") return `${at}: a reject is measured`;
  }
  if (!isStr(decl.on_option) || decl.on_option === "") return `${at}: on_option names an option of the decision gate`;
  if (options === null) return `${at}: the loop's publish stage is not a decision gate, so it offers no option to write on`;
  const option = options.find((o) => o.id === decl.on_option);
  if (option === undefined) return `${at}: ${decl.on_option} is not an option of the decision gate`;
  const needs = REGISTER_TABLE[decl.register].expiry_ops.includes(decl.op);
  if (needs && option.expiry !== "required") return `${at}: ${decl.op} needs an option whose expiry is required`;
  if (!needs && option.expiry !== "none") return `${at}: ${decl.op} needs an option with no expiry`;
  if (decl.subject === "claims" && option.conditions !== undefined) {
    if (decl.basis === "attested" && option.conditions !== "required") return `${at}: an attested close needs an option that requires conditions (it names the items it closes there)`;
    if (decl.basis === "measured" && option.conditions !== "none") return `${at}: a measured close needs an option with no conditions`;
  }
  return null;
}

/** Why a clause is not well formed on its own (a loop file read before its stages are known): the same check, against an option that fits the clause. */
export function registerDeclShapeProblem(decl: unknown): string | null {
  if (!isObj(decl)) return registerDeclProblem(decl, null);
  const fits = isRegisterName(decl.register) && isOneOf(decl.op, opsOf(decl.register)) && REGISTER_TABLE[decl.register].expiry_ops.includes(decl.op) ? "required" : "none";
  return registerDeclProblem(decl, [{ id: String(decl.on_option), expiry: fits, conditions: decl.basis === "attested" ? "required" : "none" }]);
}

/** Why a loop's list of clauses cannot be used (at most 4, each id once), or null. */
export function registersProblem(decls: unknown, options: readonly { id: string; expiry: string; conditions?: string }[] | null): string | null {
  if (!Array.isArray(decls)) return "registers is a list of clauses";
  if (decls.length > REGISTER_LIMITS.decls) return `a loop declares at most ${REGISTER_LIMITS.decls} registers clauses`;
  const seen = new Set<string>();
  for (const d of decls) {
    const bad = registerDeclProblem(d, options);
    if (bad !== null) return bad;
    const id = (d as RegisterDecl).id;
    if (seen.has(id)) return `registers clause "${id}" is declared twice`;
    seen.add(id);
  }
  return null;
}

// ---------- a subject, a key, a body ----------
export interface RegisterSubject { control: string; entities: string[] }
export const isControlId = (x: unknown): x is string => isStr(x) && ID_PATTERN.test(x);
/** A control and 1 to 16 distinct, non-empty entities of at most 200 characters, and nothing else. */
export function isSubject(x: unknown): x is RegisterSubject {
  if (!isObj(x) || Object.keys(x).sort().join() !== "control,entities" || !isControlId(x.control)) return false;
  const e = x.entities;
  return Array.isArray(e) && e.length >= 1 && e.length <= REGISTER_LIMITS.entities && e.every((v) => isStr(v) && v !== "" && v.length <= REGISTER_LIMITS.entity_chars) && new Set(e).size === e.length;
}
const SUBJECT_TEXT = `the subject is a control and 1 to ${REGISTER_LIMITS.entities} distinct entities of at most ${REGISTER_LIMITS.entity_chars} characters`;

/** What a register entry records: the subject, the owner seats, the reason, the expiry (or due) instant, the conditions, and the instant of the decision. */
export interface RegisterBody {
  subject: RegisterSubject; owner: string[]; reason: string; expiry: string | null; conditions: string[]; at: string;
  /** Only on a POA&M `close` or `reject` (slice 21): measured by the criterion, or attested by a person. */
  basis?: "measured" | "attested";
  /** Only on a `reject`: the cards that show the deviation (at most 16 of at most 200 characters). */
  cites?: string[];
}
const BODY_KEYS = "at,conditions,expiry,owner,reason,subject";
const bytesOf = (x: unknown): number => new TextEncoder().encode(canonical(x as Json)).byteLength;

export function isBody(x: unknown): x is RegisterBody {
  if (!isObj(x) || !onlyKeys(x, BODY_KEYS, ["basis", "cites"]) || !isSubject(x.subject) || !isInstant(x.at)) return false;
  if (x.basis !== undefined && !isOneOf(x.basis, BASES)) return false;
  if (x.cites !== undefined && !(Array.isArray(x.cites) && x.cites.length >= 1 && x.cites.length <= REGISTER_LIMITS.cites && x.cites.every((c) => isStr(c) && c.length >= 1 && c.length <= REGISTER_LIMITS.cite_chars) && new Set(x.cites).size === x.cites.length)) return false;
  const o = x.owner, c = x.conditions;
  if (!Array.isArray(o) || o.length < 1 || o.length > REGISTER_LIMITS.owners || !o.every((s) => isStr(s) && ID_PATTERN.test(s))) return false;
  if (!isStr(x.reason) || x.reason.trim() === "" || x.reason.length > REGISTER_LIMITS.reason_chars) return false;
  if (!(x.expiry === null || isInstant(x.expiry))) return false;
  if (!Array.isArray(c) || c.length > REGISTER_LIMITS.conditions || !c.every((s) => isStr(s) && s.length >= 1 && s.length <= REGISTER_LIMITS.condition_chars)) return false;
  return bytesOf(x) <= REGISTER_LIMITS.body_bytes;
}

/** Why an op's expiry (or the want of one) does not fit, relative to the decision's instant `at`; null when it does. */
export function expiryProblem(register: RegisterName, op: RegisterOp, expiry: string | null, at: string): string | null {
  if (!REGISTER_TABLE[register].expiry_ops.includes(op)) return expiry === null ? null : `${op} takes no expiry`;
  if (expiry === null) return `${op} needs an expiry`;
  const days = (Date.parse(expiry) - Date.parse(at)) / DAY;
  const max = REGISTER_TABLE[register].max_days;
  return days >= MIN_DAYS && days <= max ? null : `the expiry is from ${MIN_DAYS} to ${max} days after the decision`;
}

export interface BodyInput {
  /** What the signers decided: the option code recorded, its conditions and expiry. */
  decision: { option: string; conditions: readonly string[]; expiry: string | null };
  /** The note of each signer the decision counted, in signed_by order. */
  notes: readonly string[];
  decl: { register: RegisterName; op: RegisterOp };
  subject: unknown;
  /** The seats that signed (the exception's owner) or the control's owner seat (a POA&M item's). */
  owner: readonly string[];
  /** The instant of the decision (its commit's time). */
  at: string;
  /** A closure's: how the close is grounded, and, for a reject, the cards that show the deviation. */
  basis?: "measured" | "attested";
  cites?: readonly string[];
}

/**
 * The body of the entry a signed decision writes, built from the decision, never from a model: its reason is the signers' note, its expiry and
 * conditions the decision's, its owner the seats. Or the sentence that refuses the gate.
 */
export function bodyOf(i: BodyInput): RegisterBody | { problem: string } {
  if (!isSubject(i.subject)) return { problem: SUBJECT_TEXT };
  const reason = i.notes.map((n) => n.trim()).filter((n) => n !== "").join("\n");
  if (reason === "") return { problem: "a register entry needs the signers' note as its reason" };
  if (reason.length > REGISTER_LIMITS.reason_chars) return { problem: `the reason is at most ${REGISTER_LIMITS.reason_chars} characters` };
  const { register, op } = i.decl;
  const why = expiryProblem(register, op, i.decision.expiry, i.at);
  if (why !== null) return { problem: why };
  if (i.decision.conditions.length > REGISTER_LIMITS.conditions) return { problem: `a decision holds at most ${REGISTER_LIMITS.conditions} conditions` };
  if (!i.decision.conditions.every((c) => c.length >= 1 && c.length <= REGISTER_LIMITS.condition_chars)) return { problem: `each condition is from 1 to ${REGISTER_LIMITS.condition_chars} characters` };
  if (i.owner.length < 1) return { problem: "a register entry names its owner: the seats that signed" };
  if (i.cites !== undefined && new Set(i.cites).size > REGISTER_LIMITS.cites) return { problem: `a reject cites at most ${REGISTER_LIMITS.cites} cites` };
  const body: RegisterBody = {
    subject: { control: i.subject.control, entities: [...i.subject.entities].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) },
    owner: [...i.owner], reason, expiry: i.decision.expiry, conditions: [...i.decision.conditions], at: i.at,
    ...(i.basis === undefined ? {} : { basis: i.basis }),
    ...(i.cites === undefined || i.cites.length === 0 ? {} : { cites: [...new Set(i.cites)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) }),
  };
  if (!isBody(body)) return { problem: `a register entry is at most ${REGISTER_LIMITS.body_bytes} bytes` };
  return body;
}

// ---------- the four entries ----------
const KEY = /^[a-z][a-z0-9-]{0,47}\.[0-9a-f]{12}$/;
const REQUEST_ID = /^[^/\s]{1,100}\/[a-z][a-z0-9-]{0,47}\/\d{1,3}$/;
const HASH = /^[0-9a-f]{64}$/;
const CASE_ID = /^[A-Za-z0-9._-]{1,64}$/;
const entryId = (register: string, key: string, n: number): string => `${register}/${key}/${n}`;
const isKey = (x: unknown): x is string => isStr(x) && KEY.test(x);
/** A register key (a control id, a dot, 12 hex digits) and a case id, for the entries that name them (a firing's register). */
export const isRegisterKey = isKey;
export const isCaseId = (x: unknown): x is string => isStr(x) && CASE_ID.test(x);
const isHead = (x: unknown): boolean => isObj(x) && Object.keys(x).sort().join() === "hash,seq" && isCount(x.seq) && isStr(x.hash) && HASH.test(x.hash);
function onlyKeys(x: Record<string, unknown>, required: string, optional: readonly string[] = []): boolean {
  const have = Object.keys(x);
  const need = required.split(",");
  return need.every((k) => have.includes(k)) && have.every((k) => need.includes(k) || optional.includes(k));
}
/** A basis only on a close or reject of the poam register (a reject only `measured`), cites only on a reject. */
const closureFieldsFit = (register: unknown, op: unknown, body: RegisterBody): boolean =>
  (body.basis === undefined || (register === "poam" && (op === "close" || op === "reject") && (op === "close" || body.basis === "measured"))) && (body.cites === undefined || op === "reject");

/** In the source case, in the publish commit that holds the person's gate.signed, gate.passed and decision.recorded: what the signed decision asks the register to hold. */
export interface RequestedPayload { id: string; decl: string; register: RegisterName; op: RegisterOp; option: string; key: string; body: RegisterBody; simulated?: true }
/** In the store, by the workbench: one version of one key, with the source request it comes from. */
export interface EnteredPayload {
  id: string; register: RegisterName; key: string; n: number; op: RegisterOp; supersedes: number | null; body: RegisterBody;
  source: { case: string; seq: number; hash: string; request: string }; simulated?: true;
}
/** In the source case, by the workbench: the mirror of an entry the store made. */
export interface SettledPayload { id: string; entry: string; head: { seq: number; hash: string } }
export interface OpenedPayload { synthetic: boolean }

export const isRequested = (x: unknown): x is RequestedPayload =>
  isObj(x) && onlyKeys(x, "id,decl,register,op,option,key,body", ["simulated"]) && isStr(x.id) && REQUEST_ID.test(x.id) && isStr(x.decl) && ID_PATTERN.test(x.decl)
  && isRegisterName(x.register) && isOneOf(x.op, opsOf(x.register)) && isStr(x.option) && ID_PATTERN.test(x.option) && isKey(x.key) && isBody(x.body) && closureFieldsFit(x.register, x.op, x.body)
  && (x.simulated === undefined || x.simulated === true);

export const isEntered = (x: unknown): x is EnteredPayload => {
  if (!isObj(x) || !onlyKeys(x, "id,register,key,n,op,supersedes,body,source", ["simulated"])) return false;
  if (!isRegisterName(x.register) || !isKey(x.key) || !isCount(x.n) || x.n < 1 || !isOneOf(x.op, opsOf(x.register)) || !isBody(x.body) || !closureFieldsFit(x.register, x.op, x.body)) return false;
  if (x.id !== entryId(x.register, x.key, x.n) || x.supersedes !== (x.n === 1 ? null : x.n - 1)) return false;
  const s = x.source;
  if (!isObj(s) || !onlyKeys(s, "case,seq,hash,request") || !isStr(s.case) || !CASE_ID.test(s.case) || !isCount(s.seq) || s.seq < 1 || !isStr(s.hash) || !HASH.test(s.hash) || !isStr(s.request) || !REQUEST_ID.test(s.request)) return false;
  return x.simulated === undefined || x.simulated === true;
};

const ENTRY_ID = /^(exceptions|poam)\/[a-z][a-z0-9-]{0,47}\.[0-9a-f]{12}\/[1-9]\d*$/;
export const isRegisterSettled = (x: unknown): x is SettledPayload =>
  isObj(x) && onlyKeys(x, "id,entry,head") && isStr(x.id) && REQUEST_ID.test(x.id) && isStr(x.entry) && ENTRY_ID.test(x.entry) && isHead(x.head);
export const isOpened = (x: unknown): x is OpenedPayload => isObj(x) && onlyKeys(x, "synthetic") && isBool(x.synthetic);
/** In a run's start commit, by the engine: the register version the run was bound to, the snapshot of the active entries as a blob of the case. */
export interface BoundPayload { version: string; head: { seq: number; hash: string }; blob: { blob: string; bytes: number; media?: string }; at: string; entries: string[] }
export const isRegisterBound = (x: unknown): x is BoundPayload =>
  isObj(x) && onlyKeys(x, "version,head,blob,at,entries") && isStr(x.version) && HASH.test(x.version) && (isObj(x.head) && Object.keys(x.head).sort().join() === "hash,seq" && isCount(x.head.seq) && isStr(x.head.hash) && (HASH.test(x.head.hash)))
  && isBlobRefShape(x.blob) && isInstant(x.at) && Array.isArray(x.entries) && x.entries.length <= REGISTER_LIMITS.snapshot_entries && x.entries.every((e) => isStr(e) && ENTRY_ID.test(e));
export { entryId };
