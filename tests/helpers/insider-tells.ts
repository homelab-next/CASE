// The words that give a storyline away in an insider setup, and a scan of a case for them (slice 23, task 4b): every storyline id a setup placed and every id PATH ships (the twins included), each title, the verdict and plant
// words, and a variant key. The insider loops' cases are scanned entry by entry and blob by blob (what a model was sent included): none may hold one. The same words tests/synth/insider-blind.test.ts scans the setup's own
// cases and printed output for.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CaseSession } from "../../src/core/session";
import type { SynthSetup } from "../../src/synth/setup";

const PATH_STORYLINES = join(import.meta.dir, "..", "..", "node_modules", "pivot", "synth");

export function tellsOf(dir: string): { what: string; test: (text: string) => boolean }[] {
  const setup = JSON.parse(readFileSync(join(dir, "synth.json"), "utf8")) as SynthSetup;
  const base = ["storylines", "storylines-stack", "storylines-stack-org", "storylines-stack-org-insider", "storylines-stack-org-evidence", "storylines-stack-org-evidence-insider"].flatMap((d) => readdirSync(join(PATH_STORYLINES, d)).filter((f) => f.endsWith(".yaml")).map((f) => f.replace(/\.yaml$/, "")));
  const ids = new Set([...setup.storylines.map((s) => s.id), ...base]);
  return [
    ...[...ids].map((id) => ({ what: id, test: (t: string) => t.includes(id) })),
    ...setup.storylines.map((s) => ({ what: s.title, test: (t: string) => t.includes(s.title) })),
    { what: "a verdict or a plant word", test: (t: string) => /\b(?:malicious|benign|planted|look-alike|storyline)\b/i.test(t) },
    { what: "a variant key", test: (t: string) => /\bv-\d{3}\b/.test(t) },
  ];
}

function blobsOf(x: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(x)) for (const v of x) blobsOf(v, out);
  else if (x !== null && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.blob === "string" && /^[0-9a-f]{64}$/.test(o.blob)) out.add(o.blob);
    for (const v of Object.values(o)) blobsOf(v, out);
  }
  return out;
}

/** What a case says that a tell names: every entry's payload and every blob any entry names, scanned for each tell. Empty when the case is blind. `allow` words a loop's own vocabulary uses and the scan excuses. */
export function toldBy(s: CaseSession, tells: ReturnType<typeof tellsOf>, allow: readonly string[] = []): { seq: number; type: string; what: string }[] {
  const out: { seq: number; type: string; what: string }[] = [];
  for (const e of s.entries()) {
    const texts = [JSON.stringify(e.payload), ...[...blobsOf(e.payload)].map((b) => { try { return new TextDecoder().decode(s.blobs.get(b)); } catch { return ""; } })];
    for (const t of tells) if (!allow.includes(t.what) && texts.some((x) => t.test(x))) out.push({ seq: e.seq, type: e.type, what: t.what });
  }
  return out;
}
