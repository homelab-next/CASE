// What a revision keeps (src/core/carry.ts): pure.
import { expect, test } from "bun:test";
import { carriedParts, staleSections } from "../../src/core/carry";
import type { Product } from "../../src/core/types";

const decl = { required: ["narrative", "sources"], optional: ["outlook"] };
const previous = {
  claims: [{ claim_id: "CL-1", verdict: "accepted" }], judgments: [{ topic: "t", likelihood: "likely" }],
  hypotheses: [{ id: "H1", verdict: "open", finding_ids: [], cites: ["c1"] }], matrix: { H1: { c1: "neutral" } },
  sections: [{ id: "narrative", text: "what happened", cites: ["c1"] }, { id: "sources", text: "- s: [c1]", cites: ["c1"] }, { id: "outlook", text: "calm, see c2", cites: [] }],
} as unknown as Product;

test("a part the revision leaves out is kept; one it gives replaces; an empty one removes", () => {
  const kept = carriedParts(previous, {}, [], decl, ["H1"]);
  expect(kept).toEqual({ claims: previous.claims!, judgments: previous.judgments!, hypotheses: previous.hypotheses!, matrix: previous.matrix!, sections: [previous.sections![0]!, previous.sections![2]!] });
  const given = carriedParts(previous, { claims: [{ claim_id: "CL-2", verdict: "rejected" }], judgments: [], matrix: {} }, [{ id: "outlook", text: "-", cites: [] }, { id: "narrative", text: "anew", cites: ["c3"] }], decl, ["H1"]);
  expect(given.claims).toEqual([{ claim_id: "CL-2", verdict: "rejected" }]);
  expect(Object.keys(given).sort()).toEqual(["claims", "hypotheses", "sections"]);
  expect(given.sections).toEqual([{ id: "narrative", text: "anew", cites: ["c3"] }]);
  // a plan with no hypotheses keeps no comparison; a first draft keeps nothing
  expect(carriedParts(previous, {}, [], decl, []).hypotheses).toBeUndefined();
  expect(carriedParts(null, {}, [], decl, ["H1"])).toEqual({ sections: [] });
});

test("a kept section that cites or names a card no longer live is named with it", () => {
  expect(staleSections(previous, decl, () => true)).toEqual([]);
  expect(staleSections(previous, decl, (id) => id !== "c2")).toEqual([{ id: "outlook", cards: ["c2"] }]);
  expect(staleSections(previous, decl, (id) => id !== "c1")).toEqual([{ id: "narrative", cards: ["c1"] }]);
});
