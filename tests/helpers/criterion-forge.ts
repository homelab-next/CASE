// A consistent forgery of a case's criterion card, for verify's tests: new inputs put in the case's blobs, and the card's rows, count and sources and its stage's
// recorded output rewritten to what criterionRows gives over them, so only a check of the inputs against the case can catch it (as compare-forge does for compare).
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { rowsOfBlob } from "pivot/connectors/rows";
import type { SourceManifest } from "pivot/catalogue/manifests";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { itemRow } from "../../src/core/compare";
import { criterionRows } from "../../src/core/criterion";
import type { CriterionInputs } from "../../src/core/criterion";
import type { Card } from "../../src/core/types";

type Row = { seq: number; type: string; stage: string | null; payload: string };

/** Rewrites the case's (first) criterion card as `edit` of its inputs gives it; `card` then edits the card itself (a forged row). Returns the card's id. */
export function forgeCriterion(caseDir: string, edit: (inputs: CriterionInputs) => CriterionInputs, card: (c: Card) => Card = (c) => c): string {
  const db = new Database(join(caseDir, "ledger.sqlite"));
  try {
    const rows = db.query("SELECT seq, type, stage, payload FROM entries ORDER BY seq").all() as Row[];
    const at = rows.find((r) => r.type === "card.created" && (JSON.parse(r.payload) as { card: Card }).card.derived?.by === "criterion")!;
    const was = (JSON.parse(at.payload) as { card: Card }).card;
    const store = new BlobStore(join(caseDir, "blobs"));
    const inputs = edit(JSON.parse(store.text(was.derived!.inputs.blob)) as CriterionInputs);
    const ref = store.put(canonical(inputs as unknown as Json));
    const read = (blob: string): { columns: string[]; rows: Json[][] } | null => {
      const result = rows.find((r) => r.type === "query.result" && (JSON.parse(r.payload) as { result: { blob: string } }).result.blob === blob);
      if (result === undefined) return null;
      const { query, rows: n } = JSON.parse(result.payload) as { query: string; rows: number };
      const issued = rows.find((r) => r.type === "query.issued" && (JSON.parse(r.payload) as { query: string }).query === query)!;
      return rowsOfBlob({ limits: { max_rows: n } } as unknown as SourceManifest, JSON.parse(issued.payload) as never, store.get(blob), n);
    };
    const made = criterionRows(inputs, read);
    const next = card({
      ...was, rows: made.items.map((i) => [...itemRow(i), i.control, i.waived?.entry ?? null, i.waived?.expiry ?? null]), row_count: made.items.length,
      derived: { ...was.derived!, inputs: ref, from: [...new Set(inputs.results.map((r) => r.card))].sort() },
    });
    db.query("UPDATE entries SET payload = ? WHERE seq = ?").run(JSON.stringify({ ...(JSON.parse(at.payload) as object), card: next }), at.seq);
    const fin = rows.find((r) => r.seq > at.seq && r.type === "stage.finished" && (JSON.parse(r.payload) as { stage: string }).stage === at.stage);
    if (fin !== undefined) {
      const output = store.put(canonical({ items: made.items, coverage: made.coverage, waived: made.waived } as unknown as Json));
      db.query("UPDATE entries SET payload = ? WHERE seq = ?").run(JSON.stringify({ ...(JSON.parse(fin.payload) as object), output }), fin.seq);
    }
    return was.id;
  } finally {
    db.close();
  }
}
