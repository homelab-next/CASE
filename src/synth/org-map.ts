// The one table that says which of PATH's org truths each access control of the stack-org layout is judged against, and the caps of a capability case's variants (slice 22).
// A control's id never equals a storyline's id (an id an analyst sees must not say what a case will be found to be), so the mapping is explicit, here, and read only by the person's
// commands. An access control is judged either against one of PATH's access sets (`account|entitlement` keys), or against the planted control-state entries of the same name in
// PATH's populations (`control|account` keys, whose control name is PATH's storyline parameter).
export type TruthOf = { set: "leaver-not-removed" | "excess" | "orphan" | "dormant" } | { control: string };

export const CONTROL_TRUTH: Readonly<Record<string, TruthOf>> = {
  "leaver-holds-access": { set: "leaver-not-removed" },
  "excess-access": { set: "excess" },
  "orphan-account": { set: "orphan" },
  "dormant-access": { set: "dormant" },
  "mfa-exempt-unticketed": { control: "mfa-gap" },
  "admin-unused": { control: "stale-admin" },
};

/** A batch of the capability loop tests at most this many variants; a case holds at most this many batches. */
export const BATCH_VARIANTS = 16;
export const BATCHES = 4;
/** The most variants a capability case is scored over (R9). */
export const DISCRIMINATE_MAX = BATCH_VARIANTS * BATCHES;

/** The keys in batches of at most 16; a refusal sentence (thrown as a RangeError) over 64. */
export function batchesOf<T>(keys: readonly T[]): T[][] {
  if (keys.length > DISCRIMINATE_MAX) throw new RangeError(`a capability case is scored over at most ${DISCRIMINATE_MAX} variants; this one holds ${keys.length}`);
  const out: T[][] = [];
  for (let i = 0; i < keys.length; i += BATCH_VARIANTS) out.push(keys.slice(i, i + BATCH_VARIANTS));
  return out;
}

/**
 * A storyline's known answer selects a metric by PATH's own control name (the planted `control` parameter); the control an analyst sees has another id (CONTROL_TRUTH), so the answer
 * of a case is written with that id. Any other part, and a select that names no control, is returned as it was.
 */
export function withControlIds<P extends { scorer: string; select?: string }>(parts: readonly P[]): P[] {
  const caseId = new Map(Object.entries(CONTROL_TRUTH).flatMap(([id, t]) => ("control" in t ? [[t.control, id] as const] : [])));
  return parts.map((p) => (p.scorer === "metric" && p.select !== undefined && caseId.has(p.select) ? { ...p, select: caseId.get(p.select)! } : p));
}

/** The entitlement a planted control-state failure is about: PATH's populations name the control and the account only. */
export const PLANTED_ENTITLEMENT: Readonly<Record<string, string>> = { "mfa-gap": "mfa-exempt", "stale-admin": "domain-admin" };
