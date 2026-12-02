// The case-side entries of an action (slice 25, task 4), pure: `action.requested`, `action.signed` and `action.executed`, their exact shapes (key sets, canonical spellings, caps), the hashes that chain them
// (the request hash, the hash of each sign-off's payload) and the one place that decides whether a target is spelled the way an inventory spells it. Nothing here reads a clock, a file, a lake or the effect table;
// whether a target is a MEMBER of the inventory is the connector's check (and verify's, when it is handed the inventory). Every typed input is compared EXACTLY: no trimming, no case folding, no coercion.
import { canonical } from "./canonical";
import type { Json } from "./canonical";
import { ACTION_ID, actionIdOf, isActionId, TARGET_SPELLING } from "./actguards";
import { ACTION_LIMITS, EFFECT_ACTIONS, isEffectAction, TARGET_TYPE } from "./effects";
import type { EffectAction } from "./effects";
import { sha256Hex } from "./hash";
import { isObj, isStr } from "./state/guards";
import { isCount } from "./state/shapes";

export { ACTION_ID, actionIdOf, isActionId, ACTION_LIMITS, EFFECT_ACTIONS, isEffectAction, TARGET_TYPE };
export type { EffectAction };
export const ACTION_KINDS: readonly EffectAction[] = EFFECT_ACTIONS;
export const TARGET_STATES = ["reachable", "isolated", "enabled", "disabled"] as const;
export type TargetStateName = (typeof TARGET_STATES)[number];
export const ACTION_ENTRY_TYPES = ["action.requested", "action.signed", "action.executed"] as const;
export type ActionEntryType = (typeof ACTION_ENTRY_TYPES)[number];
export const isActionEntryType = (t: unknown): t is ActionEntryType => (ACTION_ENTRY_TYPES as readonly unknown[]).includes(t);
export const EXECUTE_CONNECTOR = "simulator";
export const EXECUTE_RESULTS = ["accepted", "refused"] as const;
/** The only reasons the case's request text may be: 1 to 200 characters, no padding. */
export const REASON_CHARS = ACTION_LIMITS.reason_chars;

const HEX = /^[0-9a-f]{64}$/;
const SEAT_ID = /^[a-z][a-z0-9-]{0,47}$/;
const IPV4 = /^[0-9]{1,3}(\.[0-9]{1,3}){3}$/;
/** A host's canonical spelling: lower-case labels of letters, digits and hyphens, joined by dots; no trailing dot, no address, no `@` or `\`. */
const HOST_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
/** An account's canonical spelling: lower-case letters, digits and `._-`, starting with a letter or digit; no domain part, no `@`, no `\`, not only digits. */
const ACCOUNT_NAME = /^[a-z0-9][a-z0-9._-]*$/;

export const isReason = (x: unknown): x is string => isStr(x) && x !== "" && x.length <= REASON_CHARS && x === x.trim() && !/[\u0000-\u001f\u007f]/.test(x);

/** Why `target` is not the spelling an inventory holds for a target of `kind`, or null: structural aliases (case, padding, a trailing dot, an address, domain\user, user@domain, a number) are refused here. Membership is not judged here. */
export function targetSpellingProblem(kind: EffectAction, target: unknown): string | null {
  if (!isStr(target)) return "a target is text";
  if (!TARGET_SPELLING.test(target) || target.length > ACTION_LIMITS.target_chars) return `${JSON.stringify(target)} is not a target spelling (1 to ${ACTION_LIMITS.target_chars} printable ASCII characters, no space)`;
  if (target.includes("@") || target.includes("\\")) return `${JSON.stringify(target)} is a domain-qualified alias; a target is the bare name the public inventory holds`;
  if (target.endsWith(".")) return `${JSON.stringify(target)} ends with a dot; a target is the name exactly as the inventory spells it`;
  if (target.includes(":") || IPV4.test(target)) return `${JSON.stringify(target)} is an address; a target is a name`;
  if (/^[0-9]+$/.test(target)) return `${JSON.stringify(target)} is a number; a target is a name`;
  if (TARGET_TYPE[kind] === "host" ? !HOST_NAME.test(target) : !ACCOUNT_NAME.test(target)) return `${JSON.stringify(target)} is not the canonical spelling of ${TARGET_TYPE[kind] === "host" ? "a host" : "an account"} (lower case, exactly as the inventory spells it)`;
  return null;
}

/** The hash a request is bound by: sha256 of the canonical `{id, kind, target, reason}`. */
export const requestHashOf = (r: { id: string; kind: string; target: string; reason: string }): string => sha256Hex(canonical({ id: r.id, kind: r.kind, target: r.target, reason: r.reason } as unknown as Json));
/** The hash of a sign-off: sha256 of the canonical payload of the `action.signed` entry. */
export const signHashOf = (payload: unknown): string => sha256Hex(canonical(payload as Json));

export interface RequestedPayload { id: string; kind: EffectAction; target: string; reason: string; request_hash: string }
export interface SignedPayload { id: string; seat: string; request_hash: string; simulated?: true; played_by?: string }
export interface Head { seq: number; hash: string }
export interface ExecutedPayload {
  id: string; request_hash: string; sign_hashes: string[]; connector: "simulator"; result: "accepted" | "refused"; reason: string | null;
  before: TargetStateName | null; after: TargetStateName | null; world: { head: Head };
}

const KEYS: Record<ActionEntryType, readonly string[]> = {
  "action.requested": ["id", "kind", "target", "reason", "request_hash"],
  "action.signed": ["id", "seat", "request_hash"],
  "action.executed": ["id", "request_hash", "sign_hashes", "connector", "result", "reason", "before", "after", "world"],
};
const SIM = ["simulated", "played_by"];

export const isHead = (x: unknown): x is Head => isObj(x) && Object.keys(x).length === 2 && isCount(x.seq) && isStr(x.hash) && HEX.test(x.hash) && (x.seq === 0 ? x.hash === "0".repeat(64) : true);
export const isWorld = (x: unknown): x is { head: Head } => isObj(x) && Object.keys(x).length === 1 && isHead(x.head);

/** The sentence that refuses a payload that is not exactly the shape its entry type defines (key set, types, caps, canonical spellings, the request hash), or null. */
export function actionPayloadProblem(type: ActionEntryType, p: unknown): string | null {
  if (!isObj(p)) return `${type} is a mapping`;
  const allowed = type === "action.signed" ? [...KEYS[type], ...SIM] : KEYS[type];
  const extra = Object.keys(p).find((k) => !allowed.includes(k));
  if (extra !== undefined) return `${type} has no "${extra}"`;
  const missing = KEYS[type].find((k) => !Object.hasOwn(p, k));
  if (missing !== undefined) return `${type} needs "${missing}"`;
  if (!isStr(p.id) || !ACTION_ID.test(p.id)) return `${type}'s id is A- and four digits, as a string`;
  if (!isStr(p.request_hash) || !HEX.test(p.request_hash)) return `${type}'s request_hash is 64 lower-case hex digits`;
  switch (type) {
    case "action.requested": {
      if (!isEffectAction(p.kind)) return `${type}'s kind is one of ${EFFECT_ACTIONS.join(", ")}, spelled exactly`;
      const t = targetSpellingProblem(p.kind, p.target);
      if (t !== null) return `${type}'s target: ${t}`;
      if (!isReason(p.reason)) return `${type}'s reason is a trimmed text of 1 to ${REASON_CHARS} characters`;
      return requestHashOf(p as never) === p.request_hash ? null : `${type}'s request_hash is not the hash of its id, kind, target and reason`;
    }
    case "action.signed": {
      if (!isStr(p.seat) || !SEAT_ID.test(p.seat)) return `${type}'s seat is a seat id`;
      const hasSim = Object.hasOwn(p, "simulated"), hasBy = Object.hasOwn(p, "played_by");
      if (hasSim !== hasBy) return `${type}: simulated and played_by are given together`;
      if (hasSim && (p.simulated !== true || !isStr(p.played_by) || p.played_by === "" || p.played_by.length > 200 || p.played_by !== p.played_by.trim())) return `${type}: a simulated sign-off is simulated: true with the person who made the persona act`;
      return null;
    }
    case "action.executed": {
      if (!Array.isArray(p.sign_hashes) || p.sign_hashes.length < 1 || p.sign_hashes.length > ACTION_LIMITS.signs_per_action || !p.sign_hashes.every((h) => isStr(h) && HEX.test(h))) return `${type}'s sign_hashes are 1 to ${ACTION_LIMITS.signs_per_action} sha256 hashes`;
      if (new Set(p.sign_hashes as string[]).size !== p.sign_hashes.length) return `${type}'s sign_hashes name a sign-off twice`;
      if (p.connector !== EXECUTE_CONNECTOR) return `${type}'s connector is exactly "${EXECUTE_CONNECTOR}"`;
      if (p.result !== "accepted" && p.result !== "refused") return `${type}'s result is accepted or refused`;
      if (p.result === "accepted" ? p.reason !== null : !(isStr(p.reason) && p.reason !== "" && p.reason.length <= 300)) return `${type}'s reason is null for an accepted action and a sentence for a refused one`;
      const state = (x: unknown): boolean => x === null || (isStr(x) && (TARGET_STATES as readonly string[]).includes(x));
      if (!state(p.before) || !state(p.after)) return `${type}'s before and after are a target state (${TARGET_STATES.join(", ")}) or null`;
      if (p.result === "accepted" && (p.before === null || p.after === null || p.before === p.after)) return `${type}: an accepted action changes the target's state (before and after differ, neither null)`;
      if (!isWorld(p.world)) return `${type}'s world is { head: { seq, hash } }`;
      return null;
    }
  }
}

/** Whether a request's id is the next in a case: `A-0001`, then `A-0002`, with no gap. */
export const nextRequestId = (count: number): string => actionIdOf(count + 1);

/** The state of a target before an action: `isolated` (a host) or `disabled` (an account) once an earlier action of that kind on that exact name is in the store; the simulator's own rule, held equal by a test. */
export function targetStateBefore(kind: EffectAction, target: string, prior: readonly { kind: string; target: string }[]): TargetStateName {
  const done = prior.some((e) => e.kind === kind && e.target === target);
  return TARGET_TYPE[kind] === "host" ? (done ? "isolated" : "reachable") : (done ? "disabled" : "enabled");
}
export const targetStateAfter = (kind: EffectAction): TargetStateName => (TARGET_TYPE[kind] === "host" ? "isolated" : "disabled");
