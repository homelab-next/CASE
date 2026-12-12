// Reads what a module printed, in the order the design gives (section 5); the first failure stops. Bytes within the limit (the runner's), valid UTF-8,
// strict JSON, then `schema`, `library`, `contract`, the catalogue's hash. What comes back is validated values only; projection to the page's
// shape is project.ts. Nothing here puts a module's text anywhere.
import { familySha256 } from "./hash";
import { isDoc, parseStrictJson } from "./json";
import type { Strict } from "./json";
import { RUN_TIMEOUT_MS } from "./run";
import type { Ran } from "./run";
import { isPlainToken, oneLine } from "./text";
import { TIERS } from "./wire";
import type { Tier, Trouble } from "./wire";

export interface Bad { ok: false; state: Trouble; say: string }
export type Doc = Record<string, Strict>;
export interface Decoded { ok: true; doc: Doc; whole: boolean }

const SCHEMA = /^([a-z][a-z0-9-]{0,40})\/([1-9][0-9]{0,5})$/;
const bad = (state: Trouble, say: string): Bad => ({ ok: false, state, say });

/** The sentences for the codes a module's refusal may carry; any other code gets the last one. CASE's words, never the module's. */
const REFUSALS: Record<string, string> = {
  "unknown-id": "the module does not know that item",
  "bad-input": "the module did not accept the request",
  internal: "the module failed inside",
  refused: "the module refused the request",
};
const REFUSED_DEFAULT = "the module refused the request";

/** What a failed run was, in CASE's words. */
export function failedRun(r: Extract<Ran, { kind: "failed" }>, limitBytes: number): Bad {
  if (r.why === "cannot-start") return bad("not answering", "its command could not be started");
  if (r.why === "timeout") return bad("not answering", `it did not answer within ${RUN_TIMEOUT_MS / 1000} seconds`);
  return bad("not answering", `it printed more than ${limitBytes} bytes`);
}

/** The run as one JSON object of the expected schema, or why not. `expect` is the schema name without its number. */
export function decode(ran: Ran, expect: string, token: string, limitBytes: number): Decoded | Bad {
  if (ran.kind === "failed") return failedRun(ran, limitBytes);
  if (![0, 1, 2, 3].includes(ran.code)) return bad("not answering", `it ended with exit code ${ran.code}`);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(ran.out);
  } catch {
    return bad("not readable", "what it printed is not valid UTF-8");
  }
  const parsed = parseStrictJson(text);
  if (!parsed.ok) {
    if (ran.code === 1 || ran.code === 2) return bad("not answering", `it ended with exit code ${ran.code}`);
    return bad("not readable", parsed.why === "key-twice" ? "a key appears twice in what it printed" : parsed.why === "too-deep" ? "what it printed is nested too deeply" : "what it printed is not JSON");
  }
  const doc = parsed.value;
  if (!isDoc(doc)) return bad("not readable", "what it printed is not a JSON object");
  const m = typeof doc.schema === "string" ? SCHEMA.exec(doc.schema) : null;
  if (m === null) return bad("not readable", "what it printed names no schema CASE can read");
  // a refusal is an answer: library-answer/1 with ok false, whatever the verb was
  if (m[1] === "library-answer" && m[2] === "1" && doc.ok === false && (ran.code === 1 || ran.code === 2)) {
    const code = isDoc(doc.error) && isPlainToken(doc.error.code) ? doc.error.code : "";
    return bad("refused", Object.hasOwn(REFUSALS, code) ? REFUSALS[code]! : REFUSED_DEFAULT);
  }
  if (ran.code === 1 || ran.code === 2) return bad("not answering", `it ended with exit code ${ran.code}`);
  if (m[1] !== expect) return bad("not readable", `it printed ${oneLine(String(doc.schema), 60).text}, not ${expect}`);
  if (Number(m[2]) !== 1) return bad(Number(m[2]) < 1 ? "too old" : "not known", `it prints ${expect}/${m[2]}; CASE reads ${expect}/1`);
  if (doc.library !== token) return bad("not readable", "its library is not the one the configuration names");
  return { ok: true, doc, whole: ran.code === 0 };
}

export interface HashRule { field: string; without: string[] }
export interface StatusWord { word: string; tier: Tier; means: string }
export interface Described {
  version: string; contract: number; title: string; statuses: StatusWord[];
  sections: { name: string; title: string }[];
  catalogue: { hash: HashRule | null; private: boolean };
}

const tierOf = (x: unknown): Tier => (TIERS as readonly unknown[]).includes(x) ? (x as Tier) : "none";

/** A describe's validated values: the contract number, the version, the status words with their tiers, the sections, and the catalogue's hash rule. */
export function readDescribe(ran: Ran, token: string): { ok: true; described: Described } | Bad {
  const d = decode(ran, "library-describe", token, 1_048_576);
  if (!d.ok) return d;
  const doc = d.doc;
  if (doc.contract !== 1) return bad(typeof doc.contract === "number" && doc.contract < 1 ? "too old" : "not known", `its contract is ${typeof doc.contract === "number" ? doc.contract : "not a number"}; CASE reads contract 1`);
  if (typeof doc.version !== "string" || doc.version === "") return bad("not readable", "it states no version");
  const vocab = isDoc(doc.vocab) ? doc.vocab : {};
  const statuses: StatusWord[] = [];
  if (Array.isArray(vocab.status)) {
    for (const s of vocab.status.slice(0, 200)) if (isDoc(s) && typeof s.word === "string") statuses.push({ word: oneLine(s.word, 60).text, tier: tierOf(s.tier), means: oneLine(s.means, 300).text });
  }
  const sections: { name: string; title: string }[] = [];
  if (Array.isArray(vocab.sections)) {
    for (const s of vocab.sections.slice(0, 100)) if (isDoc(s) && isPlainToken(s.name)) sections.push({ name: s.name, title: oneLine(s.title, 80).text || s.name });
  }
  const schemas = isDoc(doc.schemas) ? doc.schemas : {};
  const cat = isDoc(schemas["library-catalogue/1"]) ? schemas["library-catalogue/1"] : {};
  let hash: HashRule | null = null;
  if (isDoc(cat.hash) && isPlainToken(cat.hash.field) && Array.isArray(cat.hash.without) && cat.hash.without.length <= 8 && cat.hash.without.every(isPlainToken)) {
    hash = { field: cat.hash.field, without: [...(cat.hash.without as string[])] };
  }
  return {
    ok: true,
    described: {
      version: oneLine(doc.version, 64).text, contract: 1, title: oneLine(doc.title, 200).text, statuses, sections,
      // `private` is the module's word; when it does not say, it is shown as private
      catalogue: { hash, private: cat.private !== false },
    },
  };
}

export interface Catalogued { version: string; items: Doc[]; whole: boolean; hash: string | null; hashChecked: boolean }

/** A catalogue's validated values: the schema, the library, the items, and `content_sha256` recomputed by the rule the module's describe states. */
export function readCatalogue(ran: Ran, token: string, described: Described, limitBytes: number): { ok: true; catalogue: Catalogued } | Bad {
  const d = decode(ran, "library-catalogue", token, limitBytes);
  if (!d.ok) return d;
  const doc = d.doc;
  if (typeof doc.version !== "string") return bad("not readable", "the catalogue states no version");
  if (!Array.isArray(doc.items)) return bad("not readable", "the catalogue has no list of items");
  const rule = described.catalogue.hash;
  let hashChecked = false;
  let shown: string | null = null;
  if (rule !== null && Object.hasOwn(doc, rule.field)) {
    const stated = doc[rule.field];
    const rest: Record<string, Strict> = Object.create(null) as Record<string, Strict>;
    for (const k of Object.keys(doc)) if (k !== rule.field && !rule.without.includes(k)) rest[k] = doc[k]!;
    let computed: string;
    try {
      computed = familySha256(rest);
    } catch {
      return bad("not readable", "the catalogue's hash could not be recomputed");
    }
    if (stated !== computed) return bad("not readable", "the catalogue's hash is not the hash of what it holds");
    hashChecked = true;
    shown = computed;
  }
  return { ok: true, catalogue: { version: oneLine(doc.version, 64).text, items: doc.items.filter(isDoc), whole: d.whole, hash: shown, hashChecked } };
}

export interface Answered { version: string; whole: boolean; private: boolean; data: Doc; trust: Doc | null; notes: string[] }

/** A `get` answer's validated values. */
export function readAnswer(ran: Ran, token: string): { ok: true; answer: Answered } | Bad {
  const d = decode(ran, "library-answer", token, 1_048_576);
  if (!d.ok) return d;
  const doc = d.doc;
  if (doc.ok !== true) return bad("not readable", "the answer does not say it succeeded");
  if (!isDoc(doc.data)) return bad("not readable", "the answer has no data");
  return {
    ok: true,
    answer: {
      version: typeof doc.version === "string" ? oneLine(doc.version, 64).text : "", whole: d.whole, private: doc.private !== false,
      data: doc.data, trust: isDoc(doc.trust) ? doc.trust : null,
      notes: Array.isArray(doc.notes) ? doc.notes.slice(0, 20).map((n) => oneLine(n, 200).text).filter((n) => n !== "") : [],
    },
  };
}
