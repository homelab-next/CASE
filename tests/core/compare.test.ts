import { expect, test } from "bun:test";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { compareRows, compareRulesProblem, COVERAGE_ITEMS_MAX } from "../../src/core/compare";
import type { CompareInputs, CompareRule } from "../../src/core/compare";
import { envelopeProblem, ITEMS_MAX } from "../../src/core/envelope";
import type { Product } from "../../src/core/types";

// compare is pure: the rows are built here, the blobs are a map, and no lake is needed.
const DAY = { from: "2026-01-05T00:00:00.000Z", to: "2026-01-06T00:00:00.000Z" };
const HOUR = 3_600_000;
const hourLabel = (h: number, day = "2026-01-05") => `${day}T${String(h).padStart(2, "0")}`;

type Rows = { columns: string[]; rows: Json[][] };
const hourly = (skip: (h: number) => boolean, hours = 24): Rows => ({
  columns: ["hour", "row_count"],
  rows: Array.from({ length: hours }, (_, h) => h).filter((h) => !skip(h)).map((h) => [hourLabel(h), 100 + h]),
});
const gapRule = (over: Partial<Extract<CompareRule, { rule: "gap" }>> = {}): CompareRule =>
  ({ rule: "gap", pivot: "proxy_profile_hourly", entity: "proxy", bucket: "hour", count: "row_count", bucket_ms: HOUR, min: 1, ...over });
const inputs = (rules: CompareRule[], results: CompareInputs["results"], over: Partial<CompareInputs> = {}): CompareInputs =>
  ({ format: 1, rules, declared: [], window: DAY, results, ...over });
const reader = (blobs: Record<string, Rows>) => (blob: string): Rows | null => blobs[blob] ?? null;
const proxyResult = { card: "c-proxy", step: "s1", pivot: "proxy_profile_hourly", blob: "b-proxy" };

test("a 6-hour hole in hourly rows is one gap item with its interval and 6 hours", () => {
  const out = compareRows(inputs([gapRule()], [proxyResult]), reader({ "b-proxy": hourly((h) => h >= 8 && h < 14) }));
  expect(out.items).toHaveLength(1);
  const [item] = out.items;
  expect(item).toMatchObject({
    entity: "proxy", cause: "gap", verdict: "deviate", basis: "measured", cites: ["c-proxy"],
    interval: { from: "2026-01-05T08:00:00.000Z", to: "2026-01-05T14:00:00.000Z" }, amount: { value: 6, unit: "hours" },
  });
  expect(item!.check).toContain("gap");
  expect(item!.check).toContain("proxy_profile_hourly");
  expect(out.coverage).toEqual({ checked: 1, in_scope: 1 });
});

test("two holes give two items, sorted by their start", () => {
  const out = compareRows(inputs([gapRule()], [proxyResult]), reader({ "b-proxy": hourly((h) => h === 3 || h === 4 || h === 20) }));
  expect(out.items.map((i) => [i.interval?.from, i.interval?.to, i.amount?.value])).toEqual([
    ["2026-01-05T03:00:00.000Z", "2026-01-05T05:00:00.000Z", 2],
    ["2026-01-05T20:00:00.000Z", "2026-01-05T21:00:00.000Z", 1],
  ]);
});

test("a hole at either edge of the window is a gap that starts or ends there", () => {
  const out = compareRows(inputs([gapRule()], [proxyResult]), reader({ "b-proxy": hourly((h) => h < 2 || h >= 22) }));
  expect(out.items.map((i) => [i.interval?.from, i.interval?.to, i.amount?.value])).toEqual([
    ["2026-01-05T00:00:00.000Z", "2026-01-05T02:00:00.000Z", 2],
    ["2026-01-05T22:00:00.000Z", "2026-01-06T00:00:00.000Z", 2],
  ]);
});

test("a bucket under min counts as a hole, and an empty result is one gap over the whole window", () => {
  const thin: Rows = { columns: ["hour", "row_count"], rows: hourly(() => false).rows.map((r) => (r[0] === hourLabel(5) ? [r[0], 2] : r)) };
  const a = compareRows(inputs([gapRule({ min: 3 })], [proxyResult]), reader({ "b-proxy": thin }));
  expect(a.items.map((i) => i.interval)).toEqual([{ from: "2026-01-05T05:00:00.000Z", to: "2026-01-05T06:00:00.000Z" }]);
  const b = compareRows(inputs([gapRule()], [proxyResult]), reader({ "b-proxy": { columns: ["hour", "row_count"], rows: [] } }));
  expect(b.items.map((i) => [i.interval, i.amount])).toEqual([[DAY, { value: 24, unit: "hours" }]]);
});

test("no hole is one conform item", () => {
  const out = compareRows(inputs([gapRule()], [proxyResult]), reader({ "b-proxy": hourly(() => false) }));
  expect(out.items).toHaveLength(1);
  expect(out.items[0]).toMatchObject({ entity: "proxy", cause: "gap", verdict: "conform", basis: "measured", interval: null, amount: null, cites: ["c-proxy"] });
});

test("a window not on the hour has buckets on the UTC hour, as the labels are: the hour labelled 03 is the bucket [03:00, 04:00)", () => {
  const window = { from: "2026-01-05T00:30:00.000Z", to: "2026-01-05T06:30:00.000Z" };
  // the labels 00..06 are the hours the window touches; 03 is missing, so [03:00, 04:00) is the hole
  const rows: Rows = { columns: ["hour", "row_count"], rows: [0, 1, 2, 4, 5, 6].map((h) => [hourLabel(h), 10]) };
  const out = compareRows(inputs([gapRule()], [proxyResult], { window }), reader({ "b-proxy": rows }));
  expect(out.items.map((i) => [i.verdict, i.interval, i.amount])).toEqual([
    ["deviate", { from: "2026-01-05T03:00:00.000Z", to: "2026-01-05T04:00:00.000Z" }, { value: 1, unit: "hours" }],
  ]);
  // the same rows read as duplicates fall in the same hours
  const dup: CompareRule = { rule: "duplicate", pivot: "proxy_profile_hourly", entity: "proxy", bucket: "hour", count: "row_count", bucket_ms: HOUR };
  const twice: Rows = { columns: ["hour", "row_count"], rows: [[hourLabel(3), 2]] };
  expect(compareRows(inputs([dup], [proxyResult], { window }), reader({ "b-proxy": twice })).items.map((i) => i.interval))
    .toEqual([{ from: "2026-01-05T03:00:00.000Z", to: "2026-01-05T04:00:00.000Z" }]);
});

test("a short bucket at either edge of the window is judged against the min pro-rated to its length, and its gap is clipped to the window", () => {
  const window = { from: "2026-01-05T00:30:00.000Z", to: "2026-01-05T06:30:00.000Z" };
  const rows = (first: number, last: number): Rows => ({ columns: ["hour", "row_count"], rows: [[hourLabel(0), first], ...[1, 2, 3, 4, 5].map((h) => [hourLabel(h), 10]), [hourLabel(6), last]] });
  // min 10 an hour: a half hour needs 5
  const at = (first: number, last: number) => compareRows(inputs([gapRule({ min: 10 })], [proxyResult], { window }), reader({ "b-proxy": rows(first, last) })).items.map((i) => [i.verdict, i.interval, i.amount]);
  expect(at(5, 5)).toEqual([["conform", null, null]]);
  expect(at(4, 6)).toEqual([["deviate", { from: "2026-01-05T00:30:00.000Z", to: "2026-01-05T01:00:00.000Z" }, { value: 30, unit: "minutes" }]]);
  expect(at(6, 4)).toEqual([["deviate", { from: "2026-01-05T06:00:00.000Z", to: "2026-01-05T06:30:00.000Z" }, { value: 30, unit: "minutes" }]]);
  // a sliver whose pro-rated min rounds to 0 is not checked: 5 minutes of a 5-an-hour rule
  const sliver = { from: "2026-01-05T00:55:00.000Z", to: "2026-01-05T02:00:00.000Z" };
  const thin: Rows = { columns: ["hour", "row_count"], rows: [[hourLabel(1), 10]] };
  expect(compareRows(inputs([gapRule({ min: 5 })], [proxyResult], { window: sliver }), reader({ "b-proxy": thin })).items.map((i) => i.verdict)).toEqual(["conform"]);
});

test("a site missing from flows is a coverage deviate citing both cards", () => {
  const rule: CompareRule = { rule: "coverage", pivot: "flows_site_daily", entity: "flows", key: "site", count: "row_count", expected_pivot: "assets_sites", expected_key: "site" };
  const out = compareRows(
    inputs([rule], [
      { card: "c-flows", step: "s2", pivot: "flows_site_daily", blob: "b-flows" },
      { card: "c-assets", step: "s3", pivot: "assets_sites", blob: "b-assets" },
    ]),
    reader({
      "b-flows": { columns: ["dt", "site", "row_count"], rows: [["2026-01-05", "hq", 50], ["2026-01-05", "lab", 9]] },
      "b-assets": { columns: ["site", "hosts"], rows: [["hq", 40], ["lab", 3], ["depot", 7]] },
    }),
  );
  expect(out.items).toHaveLength(1);
  expect(out.items[0]).toMatchObject({ entity: "flows", cause: "coverage", verdict: "deviate", basis: "measured", interval: null, cites: ["c-assets", "c-flows"] });
  expect(out.items[0]!.observed).toContain("depot");
  const all = compareRows(
    inputs([rule], [
      { card: "c-flows", step: "s2", pivot: "flows_site_daily", blob: "b-flows" },
      { card: "c-assets", step: "s3", pivot: "assets_sites", blob: "b-assets" },
    ]),
    reader({
      "b-flows": { columns: ["dt", "site", "row_count"], rows: [["2026-01-05", "hq", 50]] },
      "b-assets": { columns: ["site", "hosts"], rows: [["hq", 40]] },
    }),
  );
  expect(all.items.map((i) => i.verdict)).toEqual(["conform"]);
});

const dupRule = (over: Partial<Extract<CompareRule, { rule: "duplicate" }>> = {}): CompareRule =>
  ({ rule: "duplicate", pivot: "dns_duplicate_keys", entity: "dns", bucket: "bucket", count: "dup_groups", bucket_ms: HOUR, ...over });
const dnsResult = { card: "c-dns", step: "s4", pivot: "dns_duplicate_keys", blob: "b-dns" };
/** pivot v0.4.1's dns_duplicate_keys: one row per hour that holds a duplicate group, with how many there are. */
const dupBuckets = (groups: Record<number, number>): Rows =>
  ({ columns: ["bucket", "dup_groups"], rows: Object.entries(groups).map(([h, n]) => [hourLabel(Number(h)), n]) });

test("duplicate buckets: the run of hours whose count is over 0 is one deviate item over those hours, however many groups each holds", () => {
  const out = compareRows(inputs([dupRule()], [dnsResult]), reader({ "b-dns": dupBuckets({ 16: 2500, 17: 2600, 18: 2400, 19: 2541 }) }));
  expect(out.items).toHaveLength(1);
  expect(out.items[0]).toMatchObject({
    entity: "dns", cause: "duplicate", verdict: "deviate", basis: "measured", cites: ["c-dns"], amount: null,
    interval: { from: "2026-01-05T16:00:00.000Z", to: "2026-01-05T20:00:00.000Z" },
  });
  expect(out.items[0]!.observed).toBe("10041 rows written more than once from 2026-01-05T16:00:00.000Z to 2026-01-05T20:00:00.000Z");
  expect(out.coverage).toEqual({ checked: 1, in_scope: 1 });
});

test("duplicate buckets: two runs are two items, a bucket with count 0 is no duplicate hour, and none is one conform item", () => {
  const two = compareRows(inputs([dupRule()], [dnsResult]), reader({ "b-dns": dupBuckets({ 3: 5, 4: 0, 9: 1, 10: 7 }) }));
  expect(two.items.map((i) => [i.verdict, i.interval])).toEqual([
    ["deviate", { from: "2026-01-05T03:00:00.000Z", to: "2026-01-05T04:00:00.000Z" }],
    ["deviate", { from: "2026-01-05T09:00:00.000Z", to: "2026-01-05T11:00:00.000Z" }],
  ]);
  const none = compareRows(inputs([dupRule()], [dnsResult]), reader({ "b-dns": { columns: ["bucket", "dup_groups"], rows: [] } }));
  expect(none.items.map((i) => [i.verdict, i.interval, i.observed])).toEqual([["conform", null, "no row more than once"]]);
  const zeros = compareRows(inputs([dupRule()], [dnsResult]), reader({ "b-dns": dupBuckets({ 5: 0 }) }));
  expect(zeros.items.map((i) => i.verdict)).toEqual(["conform"]);
  // a bucket that is not a time, or a count that is not one, is unknown; so is the old per-row result, which has no bucket column
  expect(compareRows(inputs([dupRule()], [dnsResult]), reader({ "b-dns": { columns: ["bucket", "dup_groups"], rows: [["soon", 2]] } })).items.map((i) => i.verdict)).toEqual(["unknown"]);
  expect(compareRows(inputs([dupRule()], [dnsResult]), reader({ "b-dns": { columns: ["bucket", "dup_groups"], rows: [[hourLabel(1), -1]] } })).items.map((i) => i.verdict)).toEqual(["unknown"]);
  const old = compareRows(inputs([dupRule()], [dnsResult]), reader({ "b-dns": { columns: ["ts", "query", "copies"], rows: [["2026-01-05T10:00:05Z", "a.example", 2]] } }));
  expect(old.items.map((i) => [i.verdict, i.observed])).toEqual([["unknown", "the result has no column bucket"]]);
});

test("a declared note with a kind is a declared deviate item; one without a kind is none", () => {
  const out = compareRows(
    inputs([gapRule()], [proxyResult], {
      declared: [
        { source: "wifi", note: { id: "n1", text: "Controller clock runs late.", from: "2026-01-05T00:00:00Z", to: "2026-01-06T00:00:00Z", kind: "skew", amount: 7, unit: "minutes" } },
        { source: "proxy", note: { id: "n2", text: "Collector restarted.", from: null, to: null } },
      ],
    }),
    reader({ "b-proxy": hourly(() => false) }),
  );
  const declared = out.items.filter((i) => i.basis === "declared");
  expect(declared).toHaveLength(1);
  expect(declared[0]).toMatchObject({
    entity: "wifi", cause: "skew", verdict: "deviate", interval: { from: "2026-01-05T00:00:00Z", to: "2026-01-06T00:00:00Z" }, amount: { value: 7, unit: "minutes" },
  });
  expect(declared[0]!.check).toContain("n1");
  // a declared item measures nothing: coverage counts only the rules' entities
  expect(out.coverage).toEqual({ checked: 1, in_scope: 1 });
});

test("a rule whose result is missing is unknown/other, not measured", () => {
  const out = compareRows(inputs([gapRule(), gapRule({ pivot: "wifi_profile_hourly", entity: "wifi" })], [proxyResult]), reader({ "b-proxy": hourly(() => false) }));
  const wifi = out.items.find((i) => i.entity === "wifi")!;
  expect(wifi).toMatchObject({ cause: "other", verdict: "unknown", basis: "measured", observed: "not measured", interval: null, amount: null, cites: [] });
  expect(out.coverage).toEqual({ checked: 1, in_scope: 2 });
  // listed but its blob does not read: the same
  const gone = compareRows(inputs([gapRule()], [proxyResult]), reader({}));
  expect(gone.items.map((i) => [i.verdict, i.cause, i.observed])).toEqual([["unknown", "other", "not measured"]]);
  expect(gone.coverage).toEqual({ checked: 0, in_scope: 1 });
});

test("a result without the named column is unknown/other and says which column", () => {
  const out = compareRows(inputs([gapRule()], [proxyResult]), reader({ "b-proxy": { columns: ["hour", "n"], rows: [[hourLabel(0), 1]] } }));
  expect(out.items.map((i) => [i.verdict, i.cause, i.observed, i.cites])).toEqual([["unknown", "other", "the result has no column row_count", ["c-proxy"]]]);
});

test("items sort by entity, then cause, then interval start, with <", () => {
  const out = compareRows(
    inputs([gapRule({ pivot: "wifi_profile_hourly", entity: "wifi" }), gapRule(), gapRule({ pivot: "Zed_hourly", entity: "Zed" })], [
      proxyResult, { card: "c-wifi", step: "s5", pivot: "wifi_profile_hourly", blob: "b-wifi" }, { card: "c-z", step: "s6", pivot: "Zed_hourly", blob: "b-z" },
    ], { declared: [{ source: "proxy", note: { id: "n3", text: "t", from: "2026-01-05T01:00:00Z", to: "2026-01-05T02:00:00Z", kind: "duplicate" } }] }),
    reader({ "b-proxy": hourly((h) => h === 12 || h === 2), "b-wifi": hourly(() => false), "b-z": hourly(() => false) }),
  );
  // "Zed" sorts before "proxy" by code unit (localeCompare would not)
  expect(out.items.map((i) => `${i.entity}|${i.cause}|${i.interval?.from ?? "-"}`)).toEqual([
    "Zed|gap|-",
    "proxy|duplicate|2026-01-05T01:00:00Z",
    "proxy|gap|2026-01-05T02:00:00.000Z",
    "proxy|gap|2026-01-05T12:00:00.000Z",
    "wifi|gap|-",
  ]);
});

test("the same inputs give canonical-equal output, and the items fit a conformance report", () => {
  const make = () => compareRows(
    inputs([gapRule(), gapRule({ pivot: "wifi_profile_hourly", entity: "wifi" })], [proxyResult], {
      declared: [{ source: "wifi", note: { id: "n1", text: "late", from: null, to: null, kind: "skew", amount: 7, unit: "minutes" } }],
    }),
    reader({ "b-proxy": hourly((h) => h >= 8 && h < 14) }),
  );
  const a = make(), b = make();
  expect(canonical(a as unknown as Json)).toBe(canonical(b as unknown as Json));
  const measured = a.items.filter((i) => i.cites.length > 0);
  const report = { objective: "o", question: "q", marking: "TLP:CLEAR", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "",
    kind: "conformance-report", variant: "coverage", items: measured, coverage: a.coverage, method: "profile and compare" } as unknown as Product;
  expect(envelopeProblem(report)).toBeNull();
});

test("gap amounts under an hour are whole minutes", () => {
  const rows: Rows = { columns: ["slot", "row_count"], rows: [0, 15, 45].map((m) => [`2026-01-05T00:${String(m).padStart(2, "0")}:00Z`, 4]) };
  const window = { from: "2026-01-05T00:00:00.000Z", to: "2026-01-05T01:00:00.000Z" };
  const out = compareRows(inputs([gapRule({ bucket: "slot", bucket_ms: 15 * 60_000 })], [proxyResult], { window }), reader({ "b-proxy": rows }));
  expect(out.items.map((i) => [i.interval, i.amount])).toEqual([[{ from: "2026-01-05T00:30:00.000Z", to: "2026-01-05T00:45:00.000Z" }, { value: 15, unit: "minutes" }]]);
});

test("compareRulesProblem names what is wrong with a rule", () => {
  expect(compareRulesProblem([gapRule()])).toBeNull();
  expect(compareRulesProblem([gapRule({ bucket_ms: 2 * HOUR }), gapRule({ bucket_ms: 15 * 60_000 })])).toBeNull();
  expect(compareRulesProblem({})).toBe("compare rules are a list");
  expect(compareRulesProblem([{ ...gapRule(), rule: "median" }])).toBe("rule 1's kind is not one of gap, coverage, duplicate, no-rows, max, baseline");
  expect(compareRulesProblem([gapRule({ bucket_ms: 7 * 60_000 })])).toBe("rule 1's bucket_ms is a positive whole number of ms that divides an hour or is a whole number of hours");
  expect(compareRulesProblem([gapRule({ bucket_ms: 90 * 60_000 })])).toContain("bucket_ms");
  expect(compareRulesProblem([gapRule({ bucket_ms: 0 })])).toContain("bucket_ms");
  expect(compareRulesProblem([gapRule({ min: 0 })])).toBe("rule 1's min is a whole number of at least 1");
  expect(compareRulesProblem([gapRule(), dupRule()])).toBeNull();
  expect(compareRulesProblem([gapRule(), { rule: "duplicate", pivot: "p", entity: "dns", bucket: "bucket", bucket_ms: HOUR }])).toBe("rule 2 needs count");
  expect(compareRulesProblem([dupRule({ bucket_ms: 7 * 60_000 })])).toBe("rule 1's bucket_ms is a positive whole number of ms that divides an hour or is a whole number of hours");
  expect(compareRulesProblem([{ rule: "duplicate", pivot: "p", entity: "dns", at: "ts", count: "copies" }])).toBe(`rule 1 has an unknown key "at"`);
  expect(compareRulesProblem([{ ...gapRule(), extra: 1 }])).toBe(`rule 1 has an unknown key "extra"`);
});

// ---------- a gap rule over a source's working hours (slice 16, Task 13: a source that is quiet at night by design) ----------
test("with from_hour and to_hour, only the buckets that start in those UTC hours are checked: a quiet night is no gap, a hole by day is", () => {
  // rows from 07:00 to 19:00 only, and none from 09:00 to 15:00
  const day = hourly((h) => h < 7 || h >= 19 || (h >= 9 && h < 15));
  const out = compareRows(inputs([gapRule({ from_hour: 7, to_hour: 19 })], [proxyResult]), reader({ "b-proxy": day }));
  expect(out.items.map((i) => [i.verdict, i.interval, i.amount])).toEqual([
    ["deviate", { from: "2026-01-05T09:00:00.000Z", to: "2026-01-05T15:00:00.000Z" }, { value: 6, unit: "hours" }],
  ]);
  expect(out.items[0]!.expected).toBe("at least 1 rows in each 1 hour from 07:00 to 19:00 UTC, from 2026-01-05T00:00:00.000Z to 2026-01-06T00:00:00.000Z");
  // a hole that runs into the night ends where the checked hours end
  const late = compareRows(inputs([gapRule({ from_hour: 7, to_hour: 19 })], [proxyResult]), reader({ "b-proxy": hourly((h) => h < 7 || h >= 17) }));
  expect(late.items.map((i) => i.interval)).toEqual([{ from: "2026-01-05T17:00:00.000Z", to: "2026-01-05T19:00:00.000Z" }]);
  // with rows in every working hour: one conform item, which says which hours were checked
  const full = compareRows(inputs([gapRule({ from_hour: 7, to_hour: 19 })], [proxyResult]), reader({ "b-proxy": hourly((h) => h < 7 || h >= 19) }));
  expect(full.items.map((i) => [i.verdict, i.observed])).toEqual([["conform", "at least 1 rows in every bucket from 07:00 to 19:00 UTC"]]);
  // without them, the same night is a gap, as before
  expect(compareRows(inputs([gapRule()], [proxyResult]), reader({ "b-proxy": hourly((h) => h < 7 || h >= 19) })).items.map((i) => i.verdict)).toEqual(["deviate", "deviate"]);
});

test("compareRulesProblem: from_hour and to_hour come together, are whole hours with from before to, and need a bucket that divides an hour", () => {
  expect(compareRulesProblem([gapRule({ from_hour: 7, to_hour: 19 })])).toBeNull();
  expect(compareRulesProblem([gapRule({ from_hour: 0, to_hour: 24, bucket_ms: 15 * 60_000 })])).toBeNull();
  expect(compareRulesProblem([gapRule({ from_hour: 7 })])).toBe("rule 1 gives from_hour and to_hour together, or neither");
  expect(compareRulesProblem([gapRule({ from_hour: 19, to_hour: 7 })])).toBe("rule 1's from_hour and to_hour are whole hours of the day, 0 to 24, from before to");
  expect(compareRulesProblem([gapRule({ from_hour: 7.5, to_hour: 19 })])).toBe("rule 1's from_hour and to_hour are whole hours of the day, 0 to 24, from before to");
  expect(compareRulesProblem([gapRule({ from_hour: 7, to_hour: 19, bucket_ms: 2 * HOUR })])).toBe("rule 1 checks hours of the day, so its bucket_ms divides an hour");
  expect(compareRulesProblem([{ ...dupRule(), from_hour: 1, to_hour: 2 }])).toBe(`rule 1 has an unknown key "from_hour"`);
});

test("a dated declared note outside the window is no item; one that overlaps it is clipped to it; an undated one is as before", () => {
  const note = (id: string, from: string | null, to: string | null) => ({ source: "proxy", note: { id, text: "t", from, to, kind: "gap" } });
  const out = compareRows(
    inputs([gapRule()], [proxyResult], {
      declared: [
        note("before", "2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z"),
        note("touching", "2026-01-04T00:00:00Z", "2026-01-05T00:00:00Z"),
        note("after", "2026-01-06T00:00:00Z", "2026-01-07T00:00:00Z"),
        note("across", "2026-01-04T20:00:00Z", "2026-01-05T03:00:00Z"),
        note("inside", "2026-01-05T10:00:00Z", "2026-01-05T12:00:00Z"),
        note("undated", null, null),
      ],
    }),
    reader({ "b-proxy": hourly(() => false) }),
  );
  const declared = out.items.filter((i) => i.basis === "declared");
  expect(declared.map((i) => [i.check, i.interval])).toEqual([
    ["declared note undated", null],
    ["declared note across", { from: DAY.from, to: "2026-01-05T03:00:00Z" }],
    ["declared note inside", { from: "2026-01-05T10:00:00Z", to: "2026-01-05T12:00:00Z" }],
  ]);
});

test("past COVERAGE_ITEMS_MAX missing values a coverage rule gives one item listing them, their count its amount, so a report of many sites still fits ITEMS_MAX", () => {
  const rule: CompareRule = { rule: "coverage", pivot: "flows_site_daily", entity: "flows", key: "site", count: "row_count", expected_pivot: "assets_sites", expected_key: "site" };
  const sites = (n: number) => Array.from({ length: n }, (_, i) => `site-${String(i).padStart(3, "0")}`);
  const run = (n: number) => compareRows(
    inputs([rule], [{ card: "c-flows", step: "s2", pivot: "flows_site_daily", blob: "b-flows" }, { card: "c-assets", step: "s3", pivot: "assets_sites", blob: "b-assets" }]),
    reader({ "b-flows": { columns: ["dt", "site", "row_count"], rows: [["2026-01-05", "hq", 5]] }, "b-assets": { columns: ["site", "hosts"], rows: [["hq", 1], ...sites(n).map((s) => [s, 1])] } }),
  );
  // at the cap, one item a value, as before
  expect(run(COVERAGE_ITEMS_MAX).items).toHaveLength(COVERAGE_ITEMS_MAX);
  const many = run(ITEMS_MAX + 6);
  expect(many.items).toHaveLength(1);
  expect(many.items[0]).toMatchObject({ entity: "flows", cause: "coverage", verdict: "deviate", basis: "measured", interval: null, amount: { value: ITEMS_MAX + 6, unit: "values" }, cites: ["c-assets", "c-flows"] });
  expect(many.items[0]!.observed).toContain("site-000");
  const report = { objective: "o", question: "q", marking: "TLP:CLEAR", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "",
    kind: "conformance-report", variant: "coverage", items: many.items, coverage: many.coverage, method: "compare" } as unknown as Product;
  expect(envelopeProblem(report)).toBeNull();
});

test("a result recorded as partial, or one whose rows reach its row limit, gives its rules unknown items saying why, never a measured gap", () => {
  // 20 hourly rows of a 24-hour day, cut at a limit of 20: hours 20..23 are not in the result, and are no gap
  const cut = hourly((h) => h >= 20);
  const limited = compareRows(inputs([gapRule()], [{ ...proxyResult, limit: 20 }]), reader({ "b-proxy": cut }));
  expect(limited.items.map((i) => [i.verdict, i.cause, i.basis, i.interval, i.cites])).toEqual([["unknown", "other", "measured", null, ["c-proxy"]]]);
  expect(limited.items[0]!.observed).toBe("not measured: the result holds 20 rows, its row limit, so rows past it may be cut");
  expect(limited.coverage).toEqual({ checked: 0, in_scope: 1 });
  // under the limit, measured as before
  expect(compareRows(inputs([gapRule()], [{ ...proxyResult, limit: 21 }]), reader({ "b-proxy": cut })).items.map((i) => [i.verdict, i.interval?.from])).toEqual([["deviate", "2026-01-05T20:00:00.000Z"]]);
  // a partial result
  const partial = compareRows(inputs([gapRule()], [{ ...proxyResult, partial: "timeout" }]), reader({ "b-proxy": cut }));
  expect(partial.items.map((i) => [i.verdict, i.observed])).toEqual([["unknown", "not measured: the result is partial (timeout)"]]);
  // a coverage rule whose expected result is cut is unknown too
  const rule: CompareRule = { rule: "coverage", pivot: "flows_site_daily", entity: "flows", key: "site", count: "row_count", expected_pivot: "assets_sites", expected_key: "site" };
  const cov = compareRows(
    inputs([rule], [{ card: "c-flows", step: "s2", pivot: "flows_site_daily", blob: "b-flows" }, { card: "c-assets", step: "s3", pivot: "assets_sites", blob: "b-assets", limit: 2 }]),
    reader({ "b-flows": { columns: ["dt", "site", "row_count"], rows: [["2026-01-05", "hq", 5]] }, "b-assets": { columns: ["site", "hosts"], rows: [["depot", 1], ["hq", 1]] } }),
  );
  expect(cov.items.map((i) => [i.verdict, i.cites])).toEqual([["unknown", ["c-assets", "c-flows"]]]);
});
