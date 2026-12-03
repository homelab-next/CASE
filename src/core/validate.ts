// CTI flow, task 5: what a publication left behind, recomputed from the bytes. ONE shared module: the validate stage and verify judge a publication by checkPublication, so a rule that holds live holds in the ledger. No
// recorded hash is trusted: each is compared with the hash of the bytes it names. The delivery target is the case's own published/<n>/ folder (the configuration lists no other). Reads only.
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "./blobs";
import { canonical, isPlainObject, parseJson } from "./canonical";
import type { Json } from "./canonical";
import { sha256Hex } from "./hash";
import { cardRefs } from "./state/cites";
import { fold } from "./state";
import { SECTIONS } from "./types";
import type { Entry } from "./types";

export const VALIDATE_PROBLEMS_MAX = 16;
export const VALIDATE_PROBLEM_CHARS = 300;

const TEXT_OF_PRODUCT = SECTIONS.filter((k) => k !== "key_findings");

/** The card ids a draft cites: its findings', its recorded narrative cites and the cards its narrative text names. */
export function citedByDraft(d: { product: Record<string, unknown>; cited?: unknown }): string[] {
  const ids = new Set<string>();
  const findings = Array.isArray(d.product.key_findings) ? d.product.key_findings : [];
  for (const f of findings) if (isPlainObject(f) && Array.isArray(f.cites)) for (const c of f.cites) if (typeof c === "string") ids.add(c);
  if (Array.isArray(d.cited)) for (const c of d.cited) if (typeof c === "string") ids.add(c);
  for (const k of TEXT_OF_PRODUCT) if (typeof d.product[k] === "string") for (const id of cardRefs(d.product[k] as string)) ids.add(id);
  return [...ids];
}

const hashOf = (text: string): string => sha256Hex(new TextEncoder().encode(text));
/** A file name of a bundle: one plain name, so nothing read is ever outside the folder. */
const plainName = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(x);

function bundleOf(caseDir: string, ref: unknown): { manifest: Record<string, unknown> & { files: unknown[] }; files: Record<string, unknown> } | null {
  const dir = join(caseDir, "blobs");
  if (!isPlainObject(ref) || typeof ref.blob !== "string" || !existsSync(dir)) return null;
  let body: unknown;
  try { body = parseJson(new BlobStore(dir).text(ref.blob))?.value; } catch { return null; }
  if (!isPlainObject(body) || !isPlainObject(body.manifest) || !Array.isArray(body.manifest.files) || !isPlainObject(body.files)) return null;
  return body as unknown as { manifest: Record<string, unknown> & { files: unknown[] }; files: Record<string, unknown> };
}

/** The case's folder of publication `n`, if `published` and it are real folders: a link is refused, never followed. `why` says what is there instead (null: nothing). */
export function publishedFolder(caseDir: string, n: number): { dir: string; names: string[] } | { why: string | null } {
  for (const rel of ["published", `published/${n}`]) {
    try {
      if (!lstatSync(join(caseDir, rel)).isDirectory()) return { why: `${rel} is a link or not a folder` };
    } catch {
      return { why: null };
    }
  }
  const dir = join(caseDir, "published", String(n));
  try { return { dir, names: readdirSync(dir).sort() }; } catch { return { why: `published/${n} cannot be read` }; }
}

/** The bytes of a regular file: null when it is missing, unreadable, a link or anything else. */
export function plainBytes(path: string): Uint8Array | null {
  try { return lstatSync(path).isFile() ? new Uint8Array(readFileSync(path)) : null; } catch { return null; }
}

/** At most 16 problems of at most 300 characters; past the cap the last line counts the rest. */
function capped(problems: readonly string[]): string[] {
  const clipped = problems.map((p) => p.slice(0, VALIDATE_PROBLEM_CHARS));
  if (clipped.length <= VALIDATE_PROBLEMS_MAX) return clipped;
  return [...clipped.slice(0, VALIDATE_PROBLEMS_MAX - 1), `and ${clipped.length - (VALIDATE_PROBLEMS_MAX - 1)} more problems`];
}

/**
 * Everything wrong with publication `published` (a product.published entry) of the case in `caseDir`, with the case's record as it was after entry `upto`; empty when what landed is what was recorded. The bundle blob must
 * hash to its name and its manifest to the files it holds; product.json to the published draft's hash, and the case's draft to the same; each cite a live card; and the folder published/<n>/ must hold exactly those bytes.
 */
export function checkPublication(caseDir: string, entries: readonly Entry[], published: Entry, upto: number): string[] {
  const p = (isPlainObject(published.payload) ? published.payload : {}) as Record<string, unknown>;
  const { n, draft_hash } = p;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || typeof draft_hash !== "string") return ["the product.published entry names no publication"];
  const rel = `published/${n}`;
  if (p.dir !== rel) return capped([`publication ${n} names the folder ${JSON.stringify(p.dir)}, not ${rel}`]);
  const body = bundleOf(caseDir, p.bundle);
  if (body === null) return [`the bundle blob of publication ${n} is missing, corrupt or not a bundle`];
  const out: string[] = [];
  const { manifest, files } = body;
  if (manifest.n !== n) out.push(`the bundle is of publication ${JSON.stringify(manifest.n)}, not ${n}`);
  if (manifest.draft_hash !== draft_hash) out.push(`the bundle names another draft than product.published does`);
  const names: string[] = [];
  for (const f of manifest.files) {
    if (!isPlainObject(f) || !plainName(f.name) || f.name === "manifest.json" || names.includes(f.name)) { out.push(`the bundle's manifest lists a file that is not one plain name once`); continue; }
    names.push(f.name);
    const text = Object.hasOwn(files, f.name) ? files[f.name] : undefined;
    if (typeof text !== "string" || hashOf(text) !== f.sha256 || new TextEncoder().encode(text).byteLength !== f.bytes) out.push(`the bundle records a hash for ${f.name} that its bytes do not make`);
  }
  for (const name of Object.keys(files)) if (!names.includes(name)) out.push(`the bundle holds a file its manifest does not list`);
  if (!names.includes("product.json") || typeof files["product.json"] !== "string" || hashOf(files["product.json"]) !== draft_hash) out.push("the bundle's product.json does not hash to the published draft");

  const state = fold(entries.filter((e) => e.seq <= upto));
  const draft = state.drafts.find((d) => d.hash === draft_hash);
  if (draft === undefined) out.push("no draft of the case is the published one");
  else {
    let made: string | null = null;
    try { made = sha256Hex(canonical(draft.product as unknown as Json)); } catch { made = null; }
    if (made !== draft_hash) out.push("the published draft's product does not hash to its recorded hash");
    for (const id of citedByDraft(draft as unknown as { product: Record<string, unknown>; cited?: unknown })) {
      if (!Object.hasOwn(state.cards, id) || state.cards[id]!.place === "discarded") out.push(`the product cites ${id}, which is not a live card`);
    }
  }

  const folder = publishedFolder(caseDir, n);
  if ("why" in folder) return capped([...out, `the delivery target ${folder.why ?? `${rel} is missing`}`]);
  const { dir, names: present } = folder;
  const bytesAt = (name: string): string | null => { const bytes = plainBytes(join(dir, name)); return bytes === null ? null : sha256Hex(bytes); };
  for (const name of names) {
    const text = files[name];
    if (!present.includes(name)) out.push(`${rel}/${name} is missing`);
    else if (typeof text !== "string" || bytesAt(name) !== hashOf(text)) out.push(`${rel}/${name} is not what the bundle recorded`);
  }
  if (bytesAt("manifest.json") !== hashOf(canonical(manifest as unknown as Json))) out.push(`${rel}/manifest.json is not the bundle's manifest`);
  for (const name of present) if (name !== "manifest.json" && !names.includes(name)) out.push(`${rel}/${name} is not a file of the bundle`);
  return capped(out);
}

/** What is wrong with the payload of a publish.validated entry, or null: exactly ok and problems, the list within its caps, and ok exactly when it is empty. */
export function validatedProblem(payload: unknown): string | null {
  if (!isPlainObject(payload)) return "a publish.validated payload must be a mapping";
  const unknown = Object.keys(payload).find((k) => k !== "ok" && k !== "problems");
  if (unknown !== undefined) return `a publish.validated payload has the unknown key ${JSON.stringify(unknown)}`;
  const { ok, problems } = payload as Record<string, unknown>;
  if (typeof ok !== "boolean") return "a publish.validated says ok as true or false";
  if (!Array.isArray(problems)) return "a publish.validated lists its problems";
  if (problems.length > VALIDATE_PROBLEMS_MAX) return `a publish.validated lists at most ${VALIDATE_PROBLEMS_MAX} problems, not ${problems.length}`;
  if (!problems.every((x) => typeof x === "string" && x !== "" && x.length <= VALIDATE_PROBLEM_CHARS)) return `a publish.validated problem is text of 1 to ${VALIDATE_PROBLEM_CHARS} characters`;
  return ok === (problems.length === 0) ? null : "a publish.validated is ok exactly when it lists no problem";
}
