import type { Schema } from "../../core/schema";

/** The model manifest's `loop_guard`: watch a streamed reply and stop it when it repeats itself. */
export interface LoopGuardSettings {
  enabled: boolean;
  /** How many of the latest characters are looked for earlier in the same text. */
  window: number;
  /** How many times the window must already have appeared earlier (each apart from the others) for the text to be a loop. */
  repeats: number;
}

export const DEFAULT_LOOP_GUARD: LoopGuardSettings = { enabled: true, window: 400, repeats: 3 };

export const LOOP_GUARD_SCHEMA: Schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    enabled: { type: "boolean" },
    window: { type: "integer", minimum: 50, maximum: 20000 },
    repeats: { type: "integer", minimum: 1, maximum: 100 },
  },
};

/**
 * The short-unit check, on the reasoning only: a unit of SHORT_MIN to SHORT_MAX characters, repeated back to back at the end of the text at
 * least SHORT_TIMES times and over at least SHORT_SPAN characters. Reasoning also uses a much higher threshold for repeated windows than
 * replies: thinking models often draft and revisit JSON, while a true loop keeps repeating the same tail passage.
 */
export const SHORT_MIN = 20;
export const SHORT_MAX = 200;
export const SHORT_TIMES = 30;
export const SHORT_SPAN = 1200;
/** A reasoning window must recur this many times near the end before it counts as a loop. */
export const REASONING_WINDOW_REPEATS = 12;
/** The repeated text a hit reports, at most this long. */
export const SHOWN_CHARS = 120;

/** The given settings over the defaults. */
export function loopGuardSettings(given: Partial<LoopGuardSettings> | undefined): LoopGuardSettings {
  return {
    enabled: given?.enabled ?? DEFAULT_LOOP_GUARD.enabled,
    window: given?.window ?? DEFAULT_LOOP_GUARD.window,
    repeats: given?.repeats ?? DEFAULT_LOOP_GUARD.repeats,
  };
}

/** True when `s` from `from` to its end has period `p`: each character equals the one `p` before it. */
function hasPeriod(s: string, from: number, p: number): boolean {
  for (let i = s.length - 1; i >= from + p; i--) if (s.charCodeAt(i) !== s.charCodeAt(i - p)) return false;
  return true;
}

/**
 * Watches one text as it grows (a reply's reasoning, or its content) and says when it has fallen into a loop. Deterministic: the checks run
 * whenever the text has grown by `step` characters since the last check, and look only at the text.
 */
export class LoopGuard {
  readonly #s: LoopGuardSettings;
  readonly #step: number;
  readonly #shortCheck: boolean;
  #text = "";
  #checked = 0;

  /** `short`: run the short-unit check too (the reasoning); the window check always runs. */
  constructor(settings: LoopGuardSettings, opts: { short: boolean }) {
    this.#s = settings;
    this.#shortCheck = opts.short;
    this.#step = Math.max(16, Math.min(100, Math.floor(settings.window / 4)));
  }

  /** Everything fed so far. */
  get text(): string { return this.#text; }

  /** Adds `piece`; returns the repeated text (at most SHOWN_CHARS) once the text is a loop, else null. */
  feed(piece: string): string | null {
    if (piece === "") return null;
    this.#text += piece;
    if (!this.#s.enabled || this.#text.length - this.#checked < this.#step) return null;
    this.#checked = this.#text.length;
    return this.#shortCheck ? this.#short() ?? this.#reasoningWindow() : this.#window();
  }

  /** A unit of SHORT_MIN to SHORT_MAX characters repeated at the end SHORT_TIMES times over SHORT_SPAN characters. */
  #short(): string | null {
    const t = this.#text;
    for (let p = SHORT_MIN; p <= SHORT_MAX; p++) {
      const from = t.length - p * Math.max(SHORT_TIMES, Math.ceil(SHORT_SPAN / p));
      if (from < 0) break;
      if (!hasPeriod(t, from, p)) continue;
      const unit = t.slice(t.length - p);
      for (let q = 1; q < SHORT_MIN; q++) if (hasPeriod(unit, 0, q)) return null;
      return unit.slice(0, SHOWN_CHARS);
    }
    return null;
  }

  /** The last `window` characters already seen `repeats` times earlier, each apart from the others and from the window itself. */
  #window(): string | null {
    const t = this.#text;
    const w = this.#s.window;
    if (t.length < (this.#s.repeats + 1) * w) return null;
    const last = t.length - 2 * w;
    const needle = t.slice(t.length - w);
    let seen = 0;
    for (let i = t.indexOf(needle); i !== -1 && i <= last; i = t.indexOf(needle, i + w)) {
      if (++seen >= this.#s.repeats) return needle.slice(0, SHOWN_CHARS);
    }
    return null;
  }

  /** Reasoning may revisit a passage while drafting; only a dense run of repeated windows at its tail is a loop. */
  #reasoningWindow(): string | null {
    const t = this.#text;
    const w = this.#s.window;
    if (t.length < (REASONING_WINDOW_REPEATS + 1) * w) return null;
    const last = t.length - w;
    const needle = t.slice(last);
    for (let p = 1; p < SHORT_MIN; p++) if (hasPeriod(needle, 0, p)) return null;
    let streak = 0;
    let previous = -1;
    for (let i = t.indexOf(needle); i !== -1 && i < last; i = t.indexOf(needle, i + w)) {
      if (previous >= 0 && i - previous <= 3 * w) streak++;
      else streak = 1;
      if (streak >= REASONING_WINDOW_REPEATS) return needle.slice(0, SHOWN_CHARS);
      previous = i;
    }
    return null;
  }
}
