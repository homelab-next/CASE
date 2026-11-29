// A consistent forgery of a case's compare card, for verify's tests: new inputs put in the case's blobs, and the card's rows, count and sources
// and its stage's recorded output rewritten to what compareRows gives over them, so only a check of the inputs against the case can catch it.
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { rowsOfBlob } from "pivot/connectors/rows";
import type { SourceManifest } from "pivot/catalogue/manifests";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { compareRows, itemRow } from "../../src/core/compare";
import type { CompareInputs } from "../../src/core/compare";
import type { Card } from "../../src/core/types";

type Row = { seq: number; type: string; stage: string | null; payload: string };

/** Rewrites the case's (first) compare card as `edit` of its inputs gives it; returns the card's id. */
export function forgeCompare(caseDir: string, edit: (inputs: CompareInputs) => CompareInputs, card: (c: Card) => Card = (c) => c): string {
  const db = new Database(join(caseDir, "ledger.sqlite"));
  try {
    const rows = db.query("SELECT seq, type, stage, payload FROM entries ORDER BY seq").all() as Row[];
    const at = rows.find((r) => r.type === "card.created" && (JSON.parse(r.payload) as { card: Card }).card.derived?.by === "compare")!;
    const was = (JSON.parse(at.payload) as { card: Card }).card;
    const store = new BlobStore(join(caseDir, "blobs"));
    const inputs = edit(JSON.parse(store.text(was.derived!.inputs.blob)) as CompareInputs);
    const ref = store.put(canonical(inputs as unknown as Json));
    // each result's full rows, read back as verify reads them: the query.issued and query.result of the query whose result it is
    const read = (blob: string): { columns: string[]; rows: Json[][] } | null => {
      const result = rows.find((r) => r.type === "query.result" && (JSON.parse(r.payload) as { result: { blob: string } }).result.blob === blob);
      if (result === undefined) return null;
      const { query, rows: n } = JSON.parse(result.payload) as { query: string; rows: number };
      const issued = rows.find((r) => r.type === "query.issued" && (JSON.parse(r.payload) as { query: string }).query === query)!;
      return rowsOfBlob({ limits: { max_rows: n } } as unknown as SourceManifest, JSON.parse(issued.payload) as never, store.get(blob), n);
    };
    const made = compareRows(inputs, read);
    const next = card({
      ...was, rows: made.items.map(itemRow), row_count: made.items.length,
      derived: { ...was.derived!, inputs: ref, from: [...new Set(inputs.results.map((r) => r.card))].sort() },
    });
    db.query("UPDATE entries SET payload = ? WHERE seq = ?").run(JSON.stringify({ ...(JSON.parse(at.payload) as object), card: next }), at.seq);
    const fin = rows.find((r) => r.seq > at.seq && r.type === "stage.finished" && (JSON.parse(r.payload) as { stage: string }).stage === at.stage);
    if (fin !== undefined) {
      const output = store.put(canonical({ items: made.items, coverage: made.coverage } as unknown as Json));
      db.query("UPDATE entries SET payload = ? WHERE seq = ?").run(JSON.stringify({ ...(JSON.parse(fin.payload) as object), output }), fin.seq);
    }
    return was.id;
  } finally {
    db.close();
  }
}
