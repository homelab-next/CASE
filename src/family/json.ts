// Strict JSON for what a module prints: valid UTF-8 is the caller's, this reads the text. A key given twice is refused (JSON.parse keeps the last),
// nesting is bounded, and an object is made without a prototype so a key named `__proto__` is only a key. Numbers must be finite.

export const MAX_DEPTH = 24;

export type Strict = null | boolean | number | string | Strict[] | { [key: string]: Strict };
export type StrictResult = { ok: true; value: Strict } | { ok: false; why: "not-json" | "key-twice" | "too-deep" };

class Stop extends Error {
  constructor(readonly why: "not-json" | "key-twice" | "too-deep") { super(why); }
}

const WS = new Set([" ", "\t", "\n", "\r"]);

export function parseStrictJson(text: string, maxDepth = MAX_DEPTH): StrictResult {
  let i = 0;
  const fail = (): never => { throw new Stop("not-json"); };
  const skip = (): void => { while (i < text.length && WS.has(text[i]!)) i++; };
  const string = (): string => {
    // the text between the quotes is checked by JSON.parse itself: it refuses a raw control character and a bad escape
    const start = i;
    i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) fail();
    i++;
    try {
      return JSON.parse(text.slice(start, i)) as string;
    } catch {
      return fail();
    }
  };
  const value = (depth: number): Strict => {
    skip();
    const c = text[i];
    if (c === "{") {
      if (depth >= maxDepth) throw new Stop("too-deep");
      i++;
      const out: Record<string, Strict> = Object.create(null) as Record<string, Strict>;
      skip();
      if (text[i] === "}") { i++; return out; }
      for (;;) {
        skip();
        if (text[i] !== '"') fail();
        const key = string();
        if (Object.hasOwn(out, key)) throw new Stop("key-twice");
        skip();
        if (text[i] !== ":") fail();
        i++;
        out[key] = value(depth + 1);
        skip();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "}") { i++; return out; }
        fail();
      }
    }
    if (c === "[") {
      if (depth >= maxDepth) throw new Stop("too-deep");
      i++;
      const out: Strict[] = [];
      skip();
      if (text[i] === "]") { i++; return out; }
      for (;;) {
        out.push(value(depth + 1));
        skip();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; return out; }
        fail();
      }
    }
    if (c === '"') return string();
    for (const [word, v] of [["true", true], ["false", false], ["null", null]] as const) {
      if (text.startsWith(word, i)) { i += word.length; return v; }
    }
    const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(i, i + 400));
    if (m === null) return fail();
    i += m[0].length;
    const n = Number(m[0]);
    if (!Number.isFinite(n)) fail();
    return n;
  };
  try {
    const v = value(0);
    skip();
    if (i !== text.length) fail();
    return { ok: true, value: v };
  } catch (e) {
    if (e instanceof Stop) return { ok: false, why: e.why };
    if (e instanceof RangeError) return { ok: false, why: "too-deep" };
    throw e;
  }
}

export const isObj = (x: unknown): x is Record<string, Strict> => typeof x === "object" && x !== null && !Array.isArray(x);
