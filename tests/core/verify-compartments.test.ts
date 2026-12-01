// Slice 23, Task 3 (step 3): verify recomputes the compartment labels of a case from its own ledger (and its parent's beside it). Every lie is a re-chained copy (every hash recomputed), so the
// chain is intact and only the compartments check can name it. A case with no label prints nothing and is not checked. Labels only: this reads and reports; nothing refuses a read.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { Ledger } from "../../src/core/ledger";
import type { Card, Entry, Product } from "../../src/core/types";
import { compartmentLines, verifyCase, verifyCompartments } from "../../src/core/verify";
import { card } from "../helpers/entries";
import { rewrite } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";

const REF = { blob: sha256Hex("{}"), bytes: 2 };
const SYS = { kind: "system", id: "test" } as const;
const CASE = (id: string, compartments?: string[]) => ({ id, title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER", ...(compartments === undefined ? {} : { compartments }) });
const product = (over: Record<string, unknown> = {}): Product => ({ objective: "o", question: "q", marking: "TLP:AMBER", summary: "see c1", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "", ...over } as Product);
const draft = (p: Product, n = 1): Record<string, unknown> => ({ n, hash: sha256Hex(canonical(p as unknown as Json)), author: { kind: "system", id: "test" }, product: p, reason: "r", cited: ["c1"] });
const withLabels = (c: Card, compartments: string[]): Card => ({ ...c, compartments } as Card);

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("verify-compartments-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

/** A case folder holding `entries`, written through a ledger so the chain is honest. */
function make(root: string, id: string, entries: { type: string; payload: unknown; blob?: Json }[]): string {
  const dir = join(root, id);
  const blobs = new BlobStore(join(dir, "blobs"));
  blobs.put("{}");
  let tick = 0;
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), id, { now: () => new Date(Date.UTC(2026, 10, 23, 20, 0, tick++)).toISOString() });
  for (const e of entries) {
    const payload = e.blob === undefined ? e.payload : { ...(e.payload as object), delivered: blobs.put(canonical(e.blob)) };
    ledger.append({ type: e.type, payload, actor: SYS } as never);
  }
  ledger.close();
  return dir;
}
const fresh = (): string => { n += 1; const d = join(tmp, `r${n}`); mkdirSync(d, { recursive: true }); return d; };
const copyOf = (dir: string): string => { const out = join(fresh(), "CASE-1"); cpSync(dir, out, { recursive: true }); return out; };

/** The honest case: labelled insider; one card carrying legal, one derived from it, a note, a product carrying both. */
const honest = (root: string): string => make(root, "CASE-1", [
  { type: "case.created", payload: CASE("CASE-1", ["insider"]) },
  { type: "card.created", payload: { card: withLabels(card("c1"), ["insider", "privileged-legal"]) } },
  { type: "card.created", payload: { card: withLabels({ ...card("c2"), derived: { by: "compare", inputs: REF, from: ["c1"] } } as Card, ["insider", "privileged-legal"]) } },
  { type: "card.created", payload: { card: withLabels({ ...card("c3"), kind: "note", made_by: "human", person: { basis: "told", detail: "", about: [], answers: null } } as Card, ["insider"]) } },
  { type: "draft.revised", payload: { draft: draft(product({ compartments: ["insider", "privileged-legal"] })) } },
]);

const broken = (dir: string): string => compartmentLines(verifyCompartments(dir)).join("");

test("an honest labelled case verifies, with one line; the chain is intact", () => {
  const dir = honest(fresh());
  expect(verifyCase(dir).ok).toBe(true);
  const r = verifyCompartments(dir);
  expect(r).toMatchObject({ ok: true, problems: [] });
  expect(r.checked).toBe(5);
  expect(compartmentLines(r)).toEqual(["compartments: ok, 5 labelled items recomputed"]);
});

test("a case with no label anywhere is not checked and prints nothing", () => {
  const dir = make(fresh(), "CASE-1", [{ type: "case.created", payload: CASE("CASE-1") }, { type: "card.created", payload: { card: card("c1") } }, { type: "draft.revised", payload: { draft: draft(product()) } }]);
  expect(verifyCompartments(dir)).toEqual({ ok: true, checked: 0, problems: [] });
  expect(compartmentLines(verifyCompartments(dir))).toEqual([]);
});

test("forgery: a product that carries fewer labels than its cited card (every hash recomputed) fails; so does one below the case's", () => {
  const dir = copyOf(honest(fresh()));
  rewrite(dir, (es: Entry[]) => es.map((e) => {
    if (e.type !== "draft.revised") return e;
    const p = product({ compartments: ["insider"] });
    return { ...e, payload: { draft: draft(p) } } as unknown as Entry;
  }));
  expect(verifyCase(dir).ok).toBe(true);
  expect(broken(dir)).toContain("compartments: BROKEN");
  expect(broken(dir)).toContain("the product of draft 1");
  expect(broken(dir)).toContain("privileged-legal");
  const none = copyOf(honest(fresh()));
  rewrite(none, (es: Entry[]) => es.map((e) => (e.type === "draft.revised" ? ({ ...e, payload: { draft: draft(product({ summary: "none cited" })) } } as unknown as Entry) : e)));
  expect(verifyCase(none).ok).toBe(true);
  expect(verifyCompartments(none).problems.join("")).toContain("without insider");
});

test("forgery: a derived card below the cards it read, and a note below the case, fail", () => {
  const d1 = copyOf(honest(fresh()));
  rewrite(d1, (es: Entry[]) => es.map((e) => (e.type === "card.created" && (e.payload as { card: { id: string } }).card.id === "c2" ? ({ ...e, payload: { card: withLabels((e.payload as { card: Card }).card, ["insider"]) } } as unknown as Entry) : e)));
  expect(verifyCompartments(d1).problems.join("")).toContain("card c2 carries insider, without privileged-legal: at least the cards it read");
  const d2 = copyOf(honest(fresh()));
  rewrite(d2, (es: Entry[]) => es.map((e) => (e.type === "card.created" && (e.payload as { card: { id: string } }).card.id === "c3" ? ({ ...e, payload: { card: (({ compartments: _x, ...rest }) => rest)((e.payload as { card: Card }).card as Card & { compartments?: string[] }) } } as unknown as Entry) : e)));
  expect(verifyCompartments(d2).problems.join("")).toContain("card c3 carries none, without insider: a note carries at least the case's labels");
});

test("forgery: a bad list anywhere is named by its shape (unsorted, unknown, empty, repeated, over the cap, not a list)", () => {
  for (const bad of [["privileged-legal", "insider"], ["bogus"], [], ["insider", "insider"], ["exercise", "insider", "insider", "privileged-legal", "privileged-legal"], "insider"]) {
    for (const where of ["case.created", "card.created", "draft.revised"] as const) {
      const dir = copyOf(honest(fresh()));
      rewrite(dir, (es: Entry[]) => es.map((e) => {
        if (e.type !== where) return e;
        const p = structuredClone(e.payload) as Record<string, unknown>;
        if (where === "case.created") p.compartments = bad;
        else if (where === "card.created") { if ((p.card as { id: string }).id === "c1") (p.card as Record<string, unknown>).compartments = bad; }
        else ((p.draft as { product: Record<string, unknown> }).product).compartments = bad;
        return { ...e, payload: p } as unknown as Entry;
      }));
      const r = verifyCompartments(dir);
      expect(r.ok, `${where} ${JSON.stringify(bad)}`).toBe(false);
      expect(r.problems[0]).toMatch(/compartments (is|holds|names)/);
    }
  }
});

test("a child's link: the link carries its parent's labels and the child its link's; a lie fails with the parent beside it, the case alone checks the child against its own link", () => {
  const root = fresh();
  make(root, "CASE-1", [{ type: "case.created", payload: CASE("CASE-1", ["insider"]) }]);
  const link = (compartments?: string[]) => ({ parent: "CASE-1", run: "run-1", stage: "s", attempt: 1, loop: "l", input_hash: "h", depth: 1, floor: "TLP:AMBER", ...(compartments === undefined ? {} : { compartments }) });
  const good = make(root, "CASE-2", [{ type: "case.created", payload: CASE("CASE-2", ["insider", "privileged-legal"]) }, { type: "subloop.child", payload: link(["insider"]) }]);
  expect(verifyCompartments(good, root)).toMatchObject({ ok: true });
  const lowLink = make(root, "CASE-3", [{ type: "case.created", payload: CASE("CASE-3", ["insider"]) }, { type: "subloop.child", payload: link(["privileged-legal"]) }]);
  expect(verifyCompartments(lowLink, root).problems.join("")).toContain("the link carries privileged-legal, without insider: at least its parent CASE-1's labels");
  const noLink = make(root, "CASE-4", [{ type: "case.created", payload: CASE("CASE-4") }, { type: "subloop.child", payload: link() }]);
  expect(verifyCompartments(noLink, root).problems.join("")).toContain("without insider");
  const lowCase = make(root, "CASE-5", [{ type: "case.created", payload: CASE("CASE-5") }, { type: "subloop.child", payload: link(["insider"]) }]);
  expect(verifyCompartments(lowCase).problems.join("")).toContain("the case carries none, without insider: at least its link's labels");
  // without the parent's ledger only the child's own link is checked
  expect(verifyCompartments(noLink)).toMatchObject({ ok: true });
});

test("a handoff: made carries the sender's labels and the product's; received the delivered product's; the receiver at least what it was handed", () => {
  const made = (compartments: string[] | undefined, caseLabels: string[]) => ({ id: "h1", edge: "spawn", loop: "l", slot: 0, to: null, from: { run: "run-1", stage: "s", draft_hash: draft(product({ compartments: ["privileged-legal"] })).hash, n: 1 }, input_hash: "h", inputs: REF, depth: 1, floor: "TLP:AMBER", receiver: null, ...(compartments === undefined ? {} : { compartments }), caseLabels });
  const sender = (labels: string[] | undefined) => make(fresh(), "CASE-1", [
    { type: "case.created", payload: CASE("CASE-1", ["insider"]) },
    { type: "draft.revised", payload: { draft: draft(product({ compartments: ["privileged-legal", ...[]], summary: "x" }), 1) } },
    { type: "handoff.made", payload: (({ caseLabels: _c, ...m }) => m)(made(labels, ["insider"])) },
  ]);
  // the draft's hash in `from` is the first draft's, which carries privileged-legal (and the case insider is below it: the draft itself lacks insider)
  expect(verifyCompartments(sender(["insider", "privileged-legal"])).problems.join("")).toContain("the product of draft 1");
  const full = make(fresh(), "CASE-1", [
    { type: "case.created", payload: CASE("CASE-1", ["insider"]) },
    { type: "draft.revised", payload: { draft: draft(product({ compartments: ["insider", "privileged-legal"], summary: "x" }), 1) } },
    { type: "handoff.made", payload: { ...(({ caseLabels: _c, ...m }) => m)(made(["insider", "privileged-legal"], ["insider"])), from: { run: "run-1", stage: "s", draft_hash: draft(product({ compartments: ["insider", "privileged-legal"], summary: "x" })).hash, n: 1 } } },
  ]);
  expect(verifyCompartments(full)).toMatchObject({ ok: true });
  const low = make(fresh(), "CASE-1", [
    { type: "case.created", payload: CASE("CASE-1", ["insider"]) },
    { type: "draft.revised", payload: { draft: draft(product({ compartments: ["insider", "privileged-legal"], summary: "x" }), 1) } },
    { type: "handoff.made", payload: { ...(({ caseLabels: _c, ...m }) => m)(made(["insider"], ["insider"])), from: { run: "run-1", stage: "s", draft_hash: draft(product({ compartments: ["insider", "privileged-legal"], summary: "x" })).hash, n: 1 } } },
  ]);
  expect(verifyCompartments(low).problems.join("")).toContain("the handoff made carries insider, without privileged-legal: at least the product it carried");
  const noSender = make(fresh(), "CASE-1", [{ type: "case.created", payload: CASE("CASE-1", ["insider"]) }, { type: "handoff.made", payload: (({ caseLabels: _c, ...m }) => m)(made(undefined, [])) }]);
  expect(verifyCompartments(noSender).problems.join("")).toContain("the handoff made carries none, without insider: at least the sender case's labels");
  const received = (compartments: string[] | undefined, caseLabels: string[] | undefined, delivered: Product) => make(fresh(), "CASE-2", [
    { type: "case.created", payload: CASE("CASE-2", caseLabels) },
    { type: "handoff.received", payload: { id: "h1", edge: "spawn", sender: { case: "CASE-1", run: "run-1", stage: "s" }, product_hash: "p".repeat(64), input_hash: "h", floor: "TLP:AMBER", requested: false, requested_by: null, ...(compartments === undefined ? {} : { compartments }) }, blob: delivered as unknown as Json },
  ]);
  expect(verifyCompartments(received(["insider"], ["insider"], product({ compartments: ["insider"] })))).toMatchObject({ ok: true });
  expect(verifyCompartments(received(["insider"], ["insider"], product({ compartments: ["insider", "privileged-legal"] }))).problems.join("")).toContain("the handoff received carries insider, without privileged-legal: at least its delivered product's labels");
  expect(verifyCompartments(received(["insider"], undefined, product())).problems.join("")).toContain("the case carries none, without insider: at least the labels it was handed");
});
