// The kinds of action and the caps on acting (slice 25): pure data, browser-safe (no hash, no file), shared by the effect rule (src/core/effects.ts), the action store's shapes (actguards.ts) and the case's action entries (actions.ts).
export const EFFECT_ACTIONS = ["isolate_host", "disable_account"] as const;
export const EFFECT_ROLES = ["harm", "collateral", "response"] as const;
export type EffectAction = (typeof EFFECT_ACTIONS)[number];
export const EFFECTS_LIMITS = { beats_per_storyline: 8, rows_per_beat: 2000, stops_per_beat: 4, file_bytes: 256 * 1024, storylines: 32 } as const;
/** An effects setup's lake is copied into a world lake, so the disk doubles: a build projected over this is refused. */
export const EFFECTS_MAX_LAKE_BYTES = 1_200_000_000;
/** The workbench's own caps on acting (slice 25, global constraint 6). */
export const ACTION_LIMITS = { per_case: 8, per_setup: 64, target_chars: 64, reason_chars: 200, signs_per_action: 4, world_rows_per_action: 5000 } as const;

/** The type of target each kind of action takes. */
export const TARGET_TYPE: Readonly<Record<EffectAction, "host" | "account">> = { isolate_host: "host", disable_account: "account" };
export const isEffectAction = (x: unknown): x is EffectAction => typeof x === "string" && (EFFECT_ACTIONS as readonly string[]).includes(x);
