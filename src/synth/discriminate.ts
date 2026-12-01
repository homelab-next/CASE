// `bun run synth discriminate --capability CASE-n` (slice 22, the person's): how well a candidate detection told the hostile variants from the benign ones. A capability case (loop capability-rnd) publishes a
// conformance report whose deviate items are the accounts each candidate fires on; the org build's variants truth (through src/synth/org-truth.ts, a person's command only) says which variants were
// hostile and which benign. The sheet is the confusion matrix over the variants a candidate can name (those anchored on an account, inside the case's window), precision, recall and F1, the lookups' cost
// from the case's ledger and the true positives for each USD, and is written to <setup>/score-discrimination.json. It writes no ledger entry, and no loop reads it. The known answer (a set over the malicious
// variants' accounts, a forbid on the benign ones, scored by the product's own items) is set by `synth answer`, which shares capabilityParts. At most 64 variants, in batches of 16.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { itemKey, roundDiv, FORBID_MAX } from "../core/parts";
import type { AnswerPart } from "../core/parts";
import type { CaseSession } from "../core/session";
import { batchesOf, DISCRIMINATE_MAX } from "./org-map";
import { readOrg } from "./org-truth";
import type { VariantItem } from "./org-truth";
import { SynthRefused } from "./setup";
import type { SynthContext } from "./setup";
import { withWorkbench } from "./workbench";

export const DISCRIMINATE_ITEMS_MAX = DISCRIMINATE_MAX;
export const SCORE_DISCRIMINATION_FILE = "score-discrimination.json";
export const CAPABILITY_LOOP = "capability-rnd";

const permille = (num: number, den: number): number | null => (den === 0 ? null : roundDiv(1000 * num, den));
const time = (s: string): number => Date.parse(s);

/** The variants a candidate can name and the case can be scored over: anchored on an account, whose window meets the case's. */
export function inScope(variants: readonly VariantItem[], window: { from: string; to: string }): VariantItem[] {
  return variants.filter((v) => v.anchor.type === "account" && time(v.window.from) <= time(window.to) && time(v.window.to) >= time(window.from));
}
const key = (v: VariantItem): string => itemKey(v.anchor.value, "other");

/** The known answer's parts for a capability case: a set over the malicious variants' accounts (F1 is the discrimination) and a forbid on the benign ones' that no malicious variant shares. */
export function capabilityParts(variants: readonly VariantItem[], window: { from: string; to: string }): AnswerPart[] {
  const mine = inScope(variants, window);
  batchesOf(mine);
  const hostile = [...new Set(mine.filter((v) => v.malicious).map(key))];
  const benign = [...new Set(mine.filter((v) => !v.malicious).map(key))].filter((k) => !hostile.includes(k));
  const parts: AnswerPart[] = [{ id: "discrimination", scorer: "set", field: "items", weight: 10, truth: hostile.map((k) => ({ key: k })), beta2: 1 }];
  if (benign.length > 0) parts.push({ id: "no-false-hostile", scorer: "forbid", field: "items", values: benign.slice(0, FORBID_MAX) });
  return parts;
}

export interface Matrix { tp: number; fp: number; tn: number; fn: number }
export interface DiscriminationSheet {
  format: 1; variants: number; out_of_scope: number; matrix: Matrix; precision: number | null; recall: number | null; f1: number | null; batches: number[];
  cost: { usd: number; lines: number; tp_per_usd: number | null };
  per_variant: { key: string; malicious: boolean; fired: boolean }[];
}

/** The matrix of the fired accounts (lower case) against the variants. Throws a RangeError over 64 variants. */
export function discriminateOf(variants: readonly VariantItem[], fired: ReadonlySet<string>, cost: { usd: number; lines: number }): DiscriminationSheet {
  const mine = variants.filter((v) => v.anchor.type === "account");
  const batches = batchesOf(mine.map((v) => v.key)).map((b) => b.length);
  const per_variant = mine.map((v) => ({ key: v.key, malicious: v.malicious, fired: fired.has(v.anchor.value.toLowerCase()) }));
  const n = (p: (x: { malicious: boolean; fired: boolean }) => boolean): number => per_variant.filter(p).length;
  const matrix = { tp: n((x) => x.malicious && x.fired), fp: n((x) => !x.malicious && x.fired), tn: n((x) => !x.malicious && !x.fired), fn: n((x) => x.malicious && !x.fired) };
  return {
    format: 1, variants: mine.length, out_of_scope: variants.length - mine.length, matrix,
    precision: permille(matrix.tp, matrix.tp + matrix.fp), recall: permille(matrix.tp, matrix.tp + matrix.fn), f1: permille(2 * matrix.tp, 2 * matrix.tp + matrix.fp + matrix.fn),
    batches, cost: { usd: cost.usd, lines: cost.lines, tp_per_usd: cost.usd > 0 ? Math.round((matrix.tp / cost.usd) * 1000) / 1000 : null },
    per_variant,
  };
}

/** The deviate items of a case's latest published conformance report: each candidate control and the lower-cased account it fired on; null when nothing is published. */
export function firedOf(session: CaseSession): { control: string; entity: string }[] | null {
  const n = session.state.published.reduce<number | null>((m, p) => (m === null || p.n > m ? p.n : m), null);
  const published = session.state.published.find((x) => x.n === n);
  const draft = published === undefined ? undefined : session.state.drafts.find((d) => d.hash === published.draft_hash);
  if (draft === undefined || draft.product.kind !== "conformance-report") return null;
  return (draft.product.items ?? []).filter((i) => i.verdict === "deviate" && i.control !== undefined).map((i) => ({ control: i.control!, entity: i.entity.toLowerCase() }));
}

const pct = (x: number | null): string => (x === null ? "none" : `${x / 10}%`);

export async function synthDiscriminate(ctx: SynthContext, opts: { capability: string }): Promise<number> {
  const { io, dir, setup } = ctx;
  if (setup.params.org !== true) throw new SynthRefused("discriminate is for an org setup (built with --org); this one has no variants truth");
  const all = readOrg(dir, "variants");
  return withWorkbench(ctx, "discriminate", async (wb) => {
    let session: CaseSession;
    try { session = wb.session(opts.capability); } catch (err) { throw new SynthRefused(err instanceof Error ? err.message : String(err)); }
    if (session.state.loop.id !== CAPABILITY_LOOP) throw new SynthRefused(`${opts.capability} is not a case of the capability loop (${CAPABILITY_LOOP})`);
    const w = session.state.meta?.window;
    if (w === undefined || w.from === null || w.to === null) throw new SynthRefused(`${opts.capability}'s window is open`);
    const fired = firedOf(session);
    if (fired === null) throw new SynthRefused(`${opts.capability} has published no conformance report; publish it first`);
    const mine = inScope(all, { from: w.from, to: w.to });
    let usd = 0, lines = 0;
    for (const e of session.entries()) {
      if (e.type !== "query.result") continue;
      lines++;
      const c = (e.payload as { cost?: { amount: number; unit: string } | null }).cost;
      if (c !== null && c !== undefined && c.unit === "USD" && Number.isFinite(c.amount)) usd += c.amount;
    }
    let sheet: DiscriminationSheet;
    try { sheet = discriminateOf(mine, new Set(fired.map((f) => f.entity)), { usd, lines }); } catch (err) { if (err instanceof RangeError) throw new SynthRefused(err.message); throw err; }
    const per_candidate = Object.fromEntries([...new Set(fired.map((f) => f.control))].sort().map((c) => [c, discriminateOf(mine, new Set(fired.filter((f) => f.control === c).map((f) => f.entity)), { usd, lines }).matrix]));
    writeFileSync(join(dir, SCORE_DISCRIMINATION_FILE), `${JSON.stringify({ case: opts.capability, window: { from: w.from, to: w.to }, ...sheet, per_candidate }, null, 2)}\n`);
    io.log(`discriminate ${opts.capability}: ${sheet.variants} variants in scope (${sheet.out_of_scope} anchored on something a candidate cannot name or outside the window), ${fired.length} items fired`);
    io.log(`matrix: ${sheet.matrix.tp} true positive, ${sheet.matrix.fp} false positive, ${sheet.matrix.tn} true negative, ${sheet.matrix.fn} false negative`);
    io.log(`precision ${pct(sheet.precision)}, recall ${pct(sheet.recall)}, F1 ${pct(sheet.f1)}; cost ${usd} USD over ${lines} lookups${sheet.cost.tp_per_usd === null ? " (no rate: nothing was spent)" : `, ${sheet.cost.tp_per_usd} true positives per USD`}`);
    for (const [c, m] of Object.entries(per_candidate)) io.log(`  ${c}: ${m.tp} TP, ${m.fp} FP, ${m.tn} TN, ${m.fn} FN`);
    io.log(`wrote ${join(dir, SCORE_DISCRIMINATION_FILE)}`);
    return 0;
  });
}
