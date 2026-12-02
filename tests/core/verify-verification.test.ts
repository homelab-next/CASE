// Slice 25, task 5 (C8b): verify computes the phase of every card a verification product cites from the ledgers, never from a stored field. The case is the one `action.followup` fires (through the trigger machinery,
// over a real action store); a card's lookup is POST when the world it saw (its world head) includes the action AND it was issued at or after the action's instant, PRE otherwise. A verification product must cite
// a POST card; what it says remains (its items) rests on POST cards only; a lookup whose head claims the action before the action's instant is a forgery. Each lie is re-chained so only this check names it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { rowsHashOf } from "../../src/core/evidence-set";
import { sha256Hex } from "../../src/core/hash";
import type { Draft, Entry, Product } from "../../src/core/types";
import { verifyActions } from "../../src/core/verify-actions";
import { Workbench } from "../../src/core/workbench";
import { fireTriggers } from "../../src/pipeline/triggers";
import type { TriggerRef } from "../../src/pipeline/triggers";
import { actionFollowupSource } from "../../src/synth/events";
import { card } from "../helpers/entries";
import { readEntries, rewrite } from "../helpers/signed-case";
import { NO_CHECK } from "../helpers/no-check";

const START = "2026-10-01T00:00:00.000Z";
const ACT_AT = "2026-10-03T10:00:00.000Z";
const FOLLOW = "2026-10-04T10:00:00.000Z";
const HOST = "relay.example";
const refs: TriggerRef[] = [{ loop: "effect-verify", decl: { id: "action-followup", event: "action.followup", overlap: "allow", question: "(effect check) what do the later lookups show?" } }];
let root: string;
let honest: string;   // a data folder: the action store (one action) and the verification case, product published citing a POST card
let ids: { pre: string; post: string; storeSeq: number };

const base = (over: Record<string, unknown>): Product => ({ objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "a", sources: [], assumptions: [], change: "", variant: "verification", effect: "verified", ...over }) as unknown as Product;
const item = (cites: string[]) => ({ entity: HOST, cause: "other", check: "later lookups", expected: "no rows", observed: "rows", verdict: "deviate", basis: "stated", interval: null, amount: null, cites });
const finding = (cites: string[]) => ({ id: "F-1", statement: "s", likelihood: "likely", confidence: "low", confidence_basis: "b", cites, assumptions: [], reasoning: "r" });

function build(dir: string, productOf: (c: { pre: string; post: string }) => Product, o: { preAt?: string } = {}): { caseId: string; storeSeq: number; ids: { pre: string; post: string } } {
  let clock = START;
  const wb = Workbench.open(dir, { synthetic: true, sim_clock: { start: START }, now: () => clock, onError: () => {} });
  try {
    clock = ACT_AT;
    const made = wb.actions.enter({ case: "CASE-9", seq: 12, hash: "d".repeat(64) }, { kind: "isolate_host", target: HOST, at: ACT_AT, actor: "analyst" }, NO_CHECK);
    const head = (seq: number) => wb.actions.entries().find((e) => e.seq === seq)!.hash;
    clock = FOLLOW;
    const fired = fireTriggers(wb, refs, { now: clock, since: START, cap: 16, source: actionFollowupSource(() => wb.actions.state.entries), mode: "sim" });
    expect(fired.made.length).toBe(1);
    const s = wb.session(fired.made[0]!.case);
    const out = { pre: "", post: "" };
    const look = (name: "pre" | "post", seq: number, at: string): void => {
      clock = at;
      s.commit((_st, ids2) => [{ type: "query.issued", actor: { kind: "system", id: "runner" }, payload: { query: ids2.next("query"), source: "s", source_hash: "a".repeat(64), pivot: null, pivot_hash: null, connector: "x", text: `select ${name}`, bound: {}, window: { from: null, to: null }, why: "w", estimate: null, step: null, verifies: null, purpose: "result", world: { head: { seq, hash: head(seq) } } } } as never]);
      const q = Object.values(s.state.queries).find((x) => x.text === `select ${name}`)!;
      const result = s.blobs.put(JSON.stringify({ columns: ["a"], rows: [["x"]] }), "application/json");
      s.commit(() => [{ type: "query.result", actor: { kind: "system", id: "runner" }, payload: { query: q.id, result, rows: 1, rows_hash: rowsHashOf(["a"], [["x"]]), coverage: { kind: "full" }, duration_ms: 1, cost: null } } as never]);
      s.commit((_st, ids2) => { const id = ids2.next("card"); out[name] = id; return [{ type: "card.created", actor: { kind: "system", id: "runner" }, payload: { card: card(id, { query: q.id }) } } as never]; });
    };
    look("pre", made.entry.storeSeq - 1, o.preAt ?? "2026-10-03T09:00:00.000Z");
    look("post", made.entry.storeSeq, FOLLOW);
    const product = productOf(out);
    const hash = sha256Hex(canonical(product as unknown as Json));
    const draft: Draft = { n: 1, hash, author: { kind: "system", id: "engine" }, product, reason: "r" };
    s.commit(() => [
      { type: "draft.revised", actor: draft.author, payload: { draft }, run: "run-1", stage: "publish" },
      { type: "product.published", actor: { kind: "human", id: "alex" }, payload: { n: 1, draft_hash: hash, head_hash: "h", dir: "published/1", bundle: s.blobs.put("{}") }, run: "run-1", stage: "publish" },
    ]);
    return { caseId: fired.made[0]!.case, storeSeq: made.entry.storeSeq, ids: out };
  } finally { wb.close(); }
}
let made: ReturnType<typeof build>;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "verify-verification-"));
  honest = join(root, "honest");
  made = build(honest, (c) => base({ key_findings: [finding([c.post])], items: [item([c.post])], effect: "partial" }));
  ids = { ...made.ids, storeSeq: made.storeSeq };
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const caseDir = (d: string, id: string): string => join(d, "cases", id);
const check = (d: string, id: string, store = true) => verifyActions(caseDir(d, id), { store: store ? join(d, "actions") : null });
let n = 0;
const variant = (productOf: Parameters<typeof build>[1], o: Parameters<typeof build>[2] = {}) => { const d = join(root, `v${n++}`); const m = build(d, productOf, o); return check(d, m.caseId); };

test("an honest verification case: a POST card cited, residual items rest on POST cards; it checks", () => {
  const r = check(honest, made.caseId);
  expect(r).toMatchObject({ ok: true, checked: true, problems: [] });
});

test("a product that cites only a PRE card is refused: a verification rests on at least one POST card", () => {
  const r = variant((c) => base({ key_findings: [finding([c.pre])] }));
  expect(r.ok).toBe(false);
  expect(r.problems.join("\n")).toContain("POST");
});

test("what remains (items) rests on POST cards: a PRE card cited as evidence of a residual is refused even when a POST card is cited elsewhere", () => {
  const r = variant((c) => base({ key_findings: [finding([c.post])], items: [item([c.pre])], effect: "failed" }));
  expect(r.ok).toBe(false);
  expect(r.problems.join("\n")).toMatch(/PRE card .* as evidence of what remains/);
});

test("a lookup issued before the action's instant that claims the world with the action in it is a forgery, even with its head a real one", () => {
  const r = variant((c) => base({ key_findings: [finding([c.post])] }), { preAt: "2026-10-03T09:00:00.000Z" });
  expect(r.ok).toBe(true);
  const d = join(root, `v${n++}`);
  const m = build(d, (c) => base({ key_findings: [finding([c.post])] }));
  // re-chain the PRE lookup's world head to the action's own and its instant stays before the action
  rewrite(caseDir(d, m.caseId), (xs) => {
    const q = xs.filter((e) => e.type === "query.issued")[0]!;
    const w = (xs.filter((e) => e.type === "query.issued")[1]!.payload as unknown as { world: unknown }).world;
    (q.payload as unknown as { world: unknown }).world = w;
    return xs;
  });
  const bad = check(d, m.caseId);
  expect(bad.ok).toBe(false);
  expect(bad.problems.join("\n")).toMatch(/before the action's instant/);
});

test("a verification product in a case no action.followup fired, or of an action the store does not hold, is refused; with no store loaded it is NOT CHECKED, and a failure only under strict", () => {
  const d = join(root, `v${n++}`);
  const m = build(d, (c) => base({ key_findings: [finding([c.post])] }));
  rewrite(caseDir(d, m.caseId), (xs) => { for (const e of xs) if (e.type === "trigger.fired") (e.payload as unknown as { occurrence: string; id: string }).occurrence = "A-0007/24h"; return xs; });
  expect(check(d, m.caseId).problems.join("\n")).toContain("A-0007");
  const none = check(honest, made.caseId, false);
  expect(none.ok).toBe(true);
  expect(none.notChecked.join("\n")).toContain("phase");
  const strict = verifyActions(caseDir(honest, made.caseId), { store: null, strict: true });
  expect(strict.ok).toBe(false);
  void readEntries;
});
