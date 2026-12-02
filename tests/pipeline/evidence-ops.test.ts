// Slice 24, Task 3 (P11 core): the writers of evidence objects. A freeze is signed by the custodian and the authorizer (two different signers), built from the case's own lookups, refused outside a signed
// scope, over 64 cards, or by a persona in a real setup; after the first sign-off the runner refuses every lookup; an exhibit is registered from the register's row, verified by code (PATH's exhibitHash over the
// host's rows), and moved by two-person transfers that chain from the holder; the publish check refuses a product whose custody does not hold. Synthetic only; no model.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { frozenRefusal } from "../../src/core/evidence";
import { CaseSession } from "../../src/core/session";
import { EvidenceRefused, evidenceProblem, freezeEvidence, registerExhibit, transferExhibit, verifyExhibit } from "../../src/pipeline/evidence";
import { verifyEvidence } from "../../src/core/verify-evidence";
import { previewBundle } from "../../src/pipeline/publish";
import type { Actor } from "../../src/core/types";
import { card } from "../helpers/entries";
import { evidenceCase, frozenItems, GOOD_HASH, human, personaOf, PRODUCT, REAL_ORG, SYS } from "../helpers/evidence-case";
import type { Body } from "../helpers/signed-case";
import { scratchDir } from "../helpers/scratch";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("evidence-ops-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const agent: Actor = { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" };
function session(org?: Body, through: "start" | "plan" | "looks" = "looks"): { s: CaseSession; dir: string; done: () => void } {
  n += 1;
  const b = evidenceCase(tmp, `o${n}`, org, through);
  const s = new CaseSession({ id: "CASE-1", dir: b.dir, ledger: b.ledger, blobs: new BlobStore(join(b.dir, "blobs")), onError: () => {} });
  return { s, dir: b.dir, done: () => b.done() };
}
const refused = (fn: () => unknown): string => { try { fn(); } catch (e) { if (e instanceof EvidenceRefused) return e.message; throw e; } return ""; };
const frozen = (s: CaseSession, who = "analyst", seat = "custodian") => freezeEvidence(s, { actor: human(who), seat });

test("the first freeze sign-off builds the set from the case's own lookups; the second, by another signer in the other seat, completes it", () => {
  const { s, dir, done } = session();
  expect(frozenRefusal(s.state)).toBeNull();
  const one = frozen(s);
  expect(one).toMatchObject({ complete: false, count: 4 });
  expect(s.state.evidence!.frozen).toMatchObject({ complete: false, count: 4 });
  const blob = JSON.parse(new TextDecoder().decode(s.blobs.get(s.state.evidence!.frozen!.blob.blob))) as { items: unknown[] };
  expect(blob.items).toEqual(frozenItems());
  expect(frozenRefusal(s.state)).toContain("frozen");
  const two = frozen(s, "colleague", "authorizer");
  expect(two).toMatchObject({ complete: true, set_hash: one.set_hash });
  expect(s.state.evidence!.frozen!.complete).toBe(true);
  done();
  expect(verifyEvidence(dir)).toMatchObject({ ok: true, checked: true });
});

test("a freeze is refused: a seat held by another, the same seat twice, one signer for both seats, an agent, a persona in a real setup, a seat that is no freeze seat", () => {
  const { s, done } = session();
  expect(refused(() => frozen(s, "analyst", "authorizer"))).toContain("does not hold");
  expect(refused(() => frozen(s, "analyst", "examiner"))).toContain("freeze");
  expect(refused(() => freezeEvidence(s, { actor: agent, seat: "custodian" }))).toContain("person");
  frozen(s);
  expect(refused(() => frozen(s, "colleague", "custodian"))).toContain("already");
  expect(refused(() => frozen(s, "analyst", "authorizer"))).toMatch(/does not hold|one signer/);
  const real = session(REAL_ORG);
  expect(refused(() => freezeEvidence(real.s, { actor: personaOf("persona-custodian", "custodian"), seat: "custodian", played_by: "analyst" }))).toContain("synthetic");
  real.done();
  done();
});

test("a persona's sign-off in a synthetic setup is written simulated, played by the person", () => {
  const { s, dir, done } = session();
  freezeEvidence(s, { actor: personaOf("persona-custodian", "custodian"), seat: "custodian", played_by: "analyst" });
  const e = s.entries().filter((x) => x.type === "evidence.frozen")[0]!;
  expect(e.payload).toMatchObject({ simulated: true, played_by: "analyst", seat: "custodian" });
  expect(refused(() => freezeEvidence(s, { actor: personaOf("persona-authorizer", "authorizer"), seat: "authorizer" }))).toContain("played_by");
  expect(refused(() => freezeEvidence(s, { actor: personaOf("persona-examiner", "examiner"), seat: "authorizer", played_by: "analyst" }))).toContain("plays");
  freezeEvidence(s, { actor: personaOf("persona-authorizer", "authorizer"), seat: "authorizer", played_by: "analyst" });
  expect(s.state.evidence!.frozen!.complete).toBe(true);
  done();
  expect(verifyEvidence(dir).ok).toBe(true);
});

test("a freeze is refused with no signed scope, with nothing read, and with more than 64 cards; 64 are frozen", () => {
  const noScope = session(undefined, "start");
  expect(refused(() => frozen(noScope.s))).toContain("scope");
  noScope.done();
  const none = session(undefined, "plan");
  expect(refused(() => frozen(none.s))).toContain("nothing");
  none.done();
  const many = (k: number): ReturnType<typeof session> => {
    const x = session(undefined, "plan");
    for (let i = 1; i <= k; i++) {
      x.s.commit((_state, ids) => {
        const q = ids.next("query"), c = ids.next("card");
        return [
          { type: "query.issued", actor: SYS, payload: { query: q, source: "badge", source_hash: "a".repeat(64), pivot: "account_to_badge_days", pivot_hash: "b".repeat(64), connector: "fakeathena", text: `select ${i}`, bound: { value: "svc-a" }, window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-04T00:00:00.000Z" }, why: "t", estimate: null, step: null, verifies: null, purpose: "result" } },
          { type: "query.result", actor: SYS, payload: { query: q, result: x.s.blobs.put(JSON.stringify({ columns: ["a"], rows: [["x"]] }), "application/json"), rows: 1, rows_hash: sha256Hex(canonical({ columns: ["a"], rows: [["x"]] } as unknown as Json)), coverage: { kind: "full" }, duration_ms: 1, cost: null } },
          { type: "card.created", actor: SYS, payload: { card: card(c, { query: q, source: "badge" }) } },
        ] as never;
      });
    }
    return x;
  };
  const sixty4 = many(64);
  expect(frozen(sixty4.s)).toMatchObject({ count: 64 });
  sixty4.done();
  const over = many(65);
  expect(refused(() => frozen(over.s))).toContain("at most 64");
  over.done();
});

test("after the first freeze sign-off the case asks nothing: the runner's refusal names the set", () => {
  const { s, done } = session();
  expect(frozenRefusal(s.state)).toBeNull();
  const r = frozen(s);
  const why = frozenRefusal(s.state)!;
  expect(why).toContain(r.set_hash.slice(0, 12));
  expect(why).toContain("4 cards");
  expect(why).not.toMatch(/TLP|compartment|label/i);
  done();
});

test("an exhibit is registered from the register's row, verified by code, and a copy whose hash differs is match:false", () => {
  const { s, dir, done } = session();
  registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 1 });
  registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 2 });
  expect(s.state.evidence!.exhibits["EX-4100#1"]).toMatchObject({ host: "host-7", claimed_hash: GOOD_HASH, bytes: 4096, condition: "original", card: "c1" });
  expect(refused(() => registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 1 }))).toContain("already");
  expect(refused(() => registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4200", copy: 1 }))).toContain("no row");
  expect(refused(() => registerExhibit(s, { actor: agent, card: "c1", exhibit: "EX-4100", copy: 1 }))).toContain("person");
  expect(verifyExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, card: "c2" })).toMatchObject({ match: true, computed_hash: GOOD_HASH, rows: 3 });
  expect(verifyExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 2, card: "c4" })).toMatchObject({ match: false, computed_hash: GOOD_HASH });
  expect(refused(() => verifyExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, card: "c2" }))).toContain("already");
  expect(refused(() => verifyExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, card: "c3" }))).toMatch(/already|rows/);
  done();
  expect(verifyEvidence(dir).ok).toBe(true);
});

test("a card that is not the host's artifact rows is refused for a verification; a register card with another host's rows is refused for a registration", () => {
  const { s, done } = session();
  registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 1 });
  expect(refused(() => verifyExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, card: "c3" }))).toContain("artifact rows");
  expect(refused(() => verifyExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, card: "c9" }))).toContain("no card");
  expect(refused(() => registerExhibit(s, { actor: human("analyst"), card: "c3", exhibit: "EX-4100", copy: 1 }))).toContain("register");
  done();
});

test("at most 16 exhibits are registered", () => {
  const { s, done } = session();
  for (let i = 0; i < 16; i++) {
    s.commit(() => [{ type: "exhibit.registered", actor: SYS, payload: { exhibit: `EX-${4200 + i}`, copy: 1, host: "host-7", claimed_hash: GOOD_HASH, bytes: 1, condition: "original", card: "c1" } }] as never);
  }
  expect(Object.keys(s.state.evidence!.exhibits)).toHaveLength(16);
  expect(refused(() => registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 1 }))).toContain("16");
  done();
});

test("a transfer takes the giver's and the receiver's sign-offs, two different signers, from the holder; a ninth is refused", () => {
  const { s, dir, done } = session();
  registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 1 });
  const t = (who: string, seat: string, to: string, terms = "for examination", from?: string) => transferExhibit(s, { actor: human(who), exhibit: "EX-4100", copy: 1, to, seat, terms, ...(from === undefined ? {} : { from }) });
  expect(t("analyst", "custodian", "examiner")).toMatchObject({ n: 1, complete: false });
  expect(s.state.evidence!.exhibits["EX-4100#1"]!.holder).toBe("custodian");
  expect(refused(() => t("analyst", "examiner", "examiner"))).toMatch(/does not hold|one signer/);
  expect(refused(() => t("colleague", "examiner", "examiner", "other terms"))).toContain("terms");
  expect(t("colleague", "examiner", "examiner")).toMatchObject({ n: 1, complete: true });
  expect(s.state.evidence!.exhibits["EX-4100#1"]!.holder).toBe("examiner");
  expect(refused(() => transferExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, to: "second-examiner", from: "custodian", seat: "custodian", terms: "x" }))).toContain("holder");
  expect(refused(() => t("analyst", "second-examiner", "second-examiner", "", "examiner"))).toContain("terms");
  expect(refused(() => transferExhibit(s, { actor: agent, exhibit: "EX-4100", copy: 1, to: "examiner", seat: "custodian", terms: "x" }))).toContain("person");
  expect(refused(() => transferExhibit(s, { actor: human("analyst"), exhibit: "EX-4999", copy: 1, to: "examiner", seat: "custodian", terms: "x" }))).toContain("not registered");
  done();
  expect(verifyEvidence(dir).ok).toBe(true);
});

test("a transfer by a persona in a real setup is refused; in a synthetic one it is simulated; eight transfers are held and the ninth refused", () => {
  const real = session(REAL_ORG);
  registerExhibit(real.s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 1 });
  expect(refused(() => transferExhibit(real.s, { actor: personaOf("persona-custodian", "custodian"), played_by: "analyst", exhibit: "EX-4100", copy: 1, to: "examiner", seat: "custodian", terms: "x" }))).toContain("synthetic");
  real.done();
  const { s, dir, done } = session();
  registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 1 });
  const seats = ["custodian", "examiner"];
  for (let i = 0; i < 8; i++) {
    const from = seats[i % 2]!, to = seats[(i + 1) % 2]!;
    const giver = from === "custodian" ? "analyst" : "colleague";
    transferExhibit(s, { actor: human(giver), exhibit: "EX-4100", copy: 1, to, seat: from, terms: "move" });
    transferExhibit(s, { actor: personaOf(`persona-${to}`, to), played_by: "analyst", exhibit: "EX-4100", copy: 1, to, seat: to, terms: "move" });
  }
  expect(s.state.evidence!.exhibits["EX-4100#1"]!.transfers).toHaveLength(8);
  expect(s.entries().filter((e) => e.type === "exhibit.transferred" && (e.payload as { simulated?: boolean }).simulated === true)).toHaveLength(8);
  expect(refused(() => transferExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, to: "examiner", seat: "custodian", terms: "ninth" }))).toContain("8");
  done();
  expect(verifyEvidence(dir).ok).toBe(true);
});

test("the publish check refuses an evidence product whose custody does not hold, naming the card, and lets a plain one through", () => {
  const { s, done } = session();
  frozen(s);
  frozen(s, "colleague", "authorizer");
  registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 1 });
  registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 2 });
  verifyExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, card: "c2" });
  verifyExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 2, card: "c4" });
  const draft = (cites: string[], variant = "forensic") => { const product = PRODUCT(cites, variant); return { n: 1, hash: sha256Hex(canonical(product as unknown as Json)), author: SYS, product, reason: "t", cited: cites }; };
  expect(evidenceProblem(s, draft(["c3"]))).toBeNull();
  expect(evidenceProblem(s, draft(["c2"]))).toContain("custody chain");
  expect(evidenceProblem(s, draft(["c4"]))).toContain("c4");
  expect(evidenceProblem(s, draft(["c4"], "plain"))).toBeNull();
  transferExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 1, to: "examiner", seat: "custodian", terms: "x" });
  transferExhibit(s, { actor: human("colleague"), exhibit: "EX-4100", copy: 1, to: "examiner", seat: "examiner", terms: "x" });
  expect(evidenceProblem(s, draft(["c2", "c3"]))).toBeNull();
  done();
});

test("previewBundle, the one door to a publication, refuses a draft whose custody does not hold and names the card; a plain draft passes this check", () => {
  const { s, done } = session();
  frozen(s);
  frozen(s, "colleague", "authorizer");
  registerExhibit(s, { actor: human("analyst"), card: "c1", exhibit: "EX-4100", copy: 2 });
  verifyExhibit(s, { actor: human("analyst"), exhibit: "EX-4100", copy: 2, card: "c4" });
  const put = (cites: string[], variant: string) => {
    const product = PRODUCT(cites, variant);
    const hash = sha256Hex(canonical(product as unknown as Json));
    s.commit(() => [{ type: "draft.revised", actor: SYS, payload: { draft: { n: s.state.drafts.length + 1, hash, author: SYS, product, reason: "t", cited: cites } } } as never]);
  };
  const deps = { pipeline: { stages: [] } } as never;
  put(["c4"], "forensic");
  const refusedPreview = previewBundle(s, deps);
  expect("reasons" in refusedPreview ? refusedPreview.reasons.join(" ") : "").toContain("c4");
  expect("reasons" in refusedPreview ? refusedPreview.reasons.join(" ") : "").toContain("custody");
  put(["c4"], "plain");
  const plain = previewBundle(s, deps);
  expect("reasons" in plain ? plain.reasons.join(" ") : "").not.toContain("custody");
  done();
});
