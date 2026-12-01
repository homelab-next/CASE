// Slice 23, task 4b (loop #35): the counts of a breach assessment are computed in code, never by a model, from the rows of the stores-touched lookup: the records of people the account's actions touched in stores the data
// inventory marks personal, how many such stores, and which categories of personal data they hold. At most 64 categories and 64 stores; one over is refused with a sentence. Synthetic names only.
import { expect, test } from "bun:test";
import { BREACH_LIMITS, breachCounts, breachCountsOf, breachOutputProblem } from "../../src/core/breach";

const COLS = ["store", "share", "data_class", "pii_categories", "inventory_records", "records_touched", "first_seen", "last_seen", "actions"];
const row = (store: string, share: string, cls: string, cats: string, touched: number | null): unknown[] => [store, share, cls, cats, 1000, touched, "2026-10-01T00:00:00.000Z", "2026-10-02T00:00:00.000Z", 3];

test("records are summed over the personal stores only; stores are counted once each; categories are the sorted union", () => {
  const r = breachCounts(COLS, [
    row("srv-1", "records-a", "personal", "identity,contact", 120),
    row("srv-1", "records-b", "personal", "contact,financial", 30),
    row("srv-2", "projects", "confidential", "", 500),
    row("srv-3", "records-c", "personal", "health", null),
  ]);
  expect(r).toEqual({ records: 150, stores: 3, categories: ["contact", "financial", "health", "identity"] });
});

test("a result with no personal store counts nothing: zero records, no stores, no categories", () => {
  expect(breachCounts(COLS, [row("srv-2", "projects", "confidential", "", 500)])).toEqual({ records: 0, stores: 0, categories: [] });
  expect(breachCounts(COLS, [])).toEqual({ records: 0, stores: 0, categories: [] });
});

test("several results are counted as one: the same store and share in two results is one store", () => {
  const a = { columns: COLS, rows: [row("srv-1", "records-a", "personal", "identity", 10)] };
  const b = { columns: COLS, rows: [row("srv-1", "records-a", "personal", "identity", 5), row("srv-4", "records-d", "personal", "employment", 7)] };
  expect(breachCountsOf([a, b])).toEqual({ records: 22, stores: 2, categories: ["employment", "identity"] });
});

test("a column that is missing, or a count that is not a whole number of 0 or more, is refused with a sentence", () => {
  expect(breachCounts(["store", "share"], [])).toContain("data_class");
  expect(breachCounts(COLS, [row("s", "x", "personal", "identity", -1)])).toContain("records_touched");
  expect(breachCounts(COLS, [row("s", "x", "personal", "identity", 1.5)])).toContain("records_touched");
});

test("at the cap of 64 categories and of 64 stores it counts; one over is refused", () => {
  const cats = (n: number): string => Array.from({ length: n }, (_, i) => `c${String(i).padStart(2, "0")}`).join(",");
  expect(breachCounts(COLS, [row("s", "x", "personal", cats(64), 1)])).toMatchObject({ categories: expect.any(Array) });
  expect(breachCounts(COLS, [row("s", "x", "personal", cats(65), 1)])).toContain("64 categories");
  const stores = (n: number): unknown[][] => Array.from({ length: n }, (_, i) => row(`srv-${i}`, "x", "personal", "identity", 1));
  expect(breachCounts(COLS, stores(64))).toMatchObject({ stores: 64 });
  expect(breachCounts(COLS, stores(65))).toContain("64 stores");
  expect(BREACH_LIMITS).toEqual({ categories: 64, stores: 64 });
});

test("an output is exactly { records, stores, categories }: whole numbers, categories sorted, unique and at most 64", () => {
  const ok = { records: 5, stores: 1, categories: ["contact", "identity"] };
  expect(breachOutputProblem(ok)).toBeNull();
  expect(breachOutputProblem({ ...ok, extra: 1 })).toContain("extra");
  expect(breachOutputProblem({ records: 5, stores: 1 })).toContain("categories");
  expect(breachOutputProblem({ ...ok, records: -1 })).toContain("records");
  expect(breachOutputProblem({ ...ok, stores: 1.5 })).toContain("stores");
  expect(breachOutputProblem({ ...ok, categories: ["identity", "contact"] })).toContain("sorted");
  expect(breachOutputProblem({ ...ok, categories: ["contact", "contact"] })).toContain("sorted");
  expect(breachOutputProblem({ ...ok, categories: Array.from({ length: 65 }, (_, i) => `c${String(i).padStart(2, "0")}`) })).toContain("64");
  expect(breachOutputProblem({ ...ok, categories: [1] })).toContain("categories");
  expect(breachOutputProblem(null)).toContain("mapping");
});
