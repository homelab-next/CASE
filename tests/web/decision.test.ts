// Slice 17: a decision record as the person reads it: the options with their analysis, the recommendation, the package with its hashes, and,
// once code has recorded the decision, the option chosen, its conditions and expiry, and who signed (a simulated sign-off badged as such).
import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { Payloads, Product } from "../../src/core/types";
import { decisionRecordView } from "../../src/web/panels/decision";
import { testUi } from "../helpers/dom";

const win = new Window({ url: "http://127.0.0.1:1/" });
afterAll(async () => { await win.happyDOM.close(); });
const ui = testUi(win);
const chip = (id: string): Node => ui.h("span", { class: "card-chip" }, id);

const SHA = "ab".repeat(32);
const DR: Product = {
  objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "g", alternatives: "a", assessment: "x", sources: [], assumptions: [], change: "c",
  kind: "decision-record", variant: "authorization", recommendation: "authorize-with-conditions", authority_ref: "authorizing-official",
  options: [
    { id: "authorize", title: "Authorize", analysis: "The residual risk is low.", cites: ["c2"] },
    { id: "authorize-with-conditions", title: "Authorize with conditions", analysis: "Two findings stay open.", cites: ["c2", "c3"] },
    { id: "deny", title: "Deny", analysis: "Nothing calls for it.", cites: [] },
  ],
  package: [{ card: "c2", sha256: SHA }],
};
const DECIDED: Payloads["decision.recorded"] = {
  stage: "decide", draft_hash: "d".repeat(64), option: "authorize-with-conditions", conditions: ["patch the gateway by june"], expiry: "2027-06-01T00:00:00.000Z",
  authority: ["authorizing-official"], signed_by: [{ seq: 41, seat: "ao", signer: { persona: "persona-ao" }, simulated: true }, { seq: 40, seat: "assessor", signer: { person: "synth-person" } }],
};

test("a decision record shows its options with their analysis and citations, the recommendation, the package with its hashes and the authority", () => {
  const el = decisionRecordView(ui, DR, null, chip)!;
  expect(el.getAttribute("data-section")).toBe("decision-record");
  const rows = [...el.querySelectorAll("[data-option]")] as HTMLElement[];
  expect(rows.map((r) => r.dataset.option)).toEqual(["authorize", "authorize-with-conditions", "deny"]);
  expect(rows[1]!.textContent).toContain("Authorize with conditions");
  expect(rows[1]!.textContent).toContain("Two findings stay open.");
  expect(rows[1]!.querySelector(".recommended")!.textContent).toBe("recommended");
  expect(rows[0]!.querySelector(".recommended")).toBeNull();
  expect([...rows[1]!.querySelectorAll(".card-chip")].map((c) => c.textContent)).toEqual(["c2", "c3"]);
  expect(el.querySelector(".dr-package")!.textContent).toContain(`c2 · sha256 ${SHA}`);
  expect(el.querySelector(".dr-authority")!.textContent).toBe("Authority: authorizing-official");
  expect(el.querySelector(".dr-decision")!.textContent).toBe("Not decided yet: the signers choose an option at the gate.");
});

test("a published decision record shows the decision, its conditions and expiry, and its signers, a simulated one badged", () => {
  const el = decisionRecordView(ui, DR, DECIDED, chip)!;
  const d = el.querySelector(".dr-decision")!;
  expect(d.querySelector(".dr-option")!.textContent).toBe("Decision: Authorize with conditions (authorize-with-conditions)");
  expect([...d.querySelectorAll(".dr-conditions li")].map((x) => x.textContent)).toEqual(["patch the gateway by june"]);
  expect(d.querySelector(".dr-expiry")!.textContent).toBe("Expires 2027-06-01T00:00:00.000Z");
  const signers = [...d.querySelectorAll(".dr-signers li")] as HTMLElement[];
  expect(signers.map((s) => s.textContent)).toEqual(["persona persona-ao (ao) as ao simulated", "synth-person as assessor"]);
  expect(signers[0]!.querySelector(".tag-simulated")!.textContent).toBe("simulated");
  expect(signers[1]!.querySelector(".tag-simulated")).toBeNull();
});

test("a product that is no decision record has no such section", () => {
  const { kind: _k, options: _o, recommendation: _r, package: _p, authority_ref: _a, variant: _v, ...plain } = DR;
  expect(decisionRecordView(ui, plain, null, chip)).toBeNull();
});
