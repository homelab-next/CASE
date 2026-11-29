// A decision record (slice 17) as the person reads it: the gate's options with the analyst's analysis of each, the recommendation, the package
// of statements it rests on with their hashes, and the authority. The decision is never the draft's: once code has recorded it
// (`decision.recorded`), the option chosen, its conditions, its expiry and who signed are shown from that entry, a simulated sign-off badged.
import type { Payloads, Product } from "../../core/types";
import { tag } from "../chips";
import type { Child } from "../dom";
import { signerLabel } from "../describe";
import type { Ui } from "../ui";

/** The badge of a simulated sign-off or publication: a persona signed, in a synthetic setup; never counted with real sign-offs. */
export const simulatedTag = (ui: Ui): HTMLElement => tag(ui, "simulated", "simulated", "A persona signed, in a synthetic setup: recorded, never counted with real sign-offs");

/** The decision record section of a product; null for a product of another kind. `chip` draws a cited card. */
export function decisionRecordView(ui: Ui, p: Product, decided: Payloads["decision.recorded"] | null, chip: (card: string) => Node): HTMLElement | null {
  if (p.kind !== "decision-record" || p.options === undefined) return null;
  const { h } = ui;
  const cites = (ids: readonly string[]): Child[] => ids.flatMap((c, i) => (i === 0 ? [chip(c)] : [" ", chip(c)]));
  const recommended = (): HTMLElement => {
    const t = tag(ui, "attention", "recommended", "The analyst's recommendation; the signers choose");
    t.classList.add("recommended");
    return t;
  };
  const options = p.options.map((o) => h("li", { class: "dr-option-row", data: { option: o.id } },
    h("span", { class: "dr-option-title" }, `${o.title} (${o.id})`),
    o.id === p.recommendation ? [" ", recommended()] : null,
    h("p", { class: "dr-analysis" }, o.analysis),
    o.cites.length === 0 ? null : h("p", { class: "dr-cites" }, "Cites ", cites(o.cites))));
  const risks = p.risk === undefined || p.risk.length === 0 ? null : h("section", { class: "dr-risks" },
    h("p", { class: "label" }, "Risks"),
    h("ul", null, p.risk.map((r) => h("li", { data: { risk: r.id } }, `${r.id} · ${r.statement} · likelihood ${r.likelihood} · impact ${r.impact}`, r.cites.length === 0 ? null : [" · ", cites(r.cites)]))));
  const titleOf = (id: string): string => p.options!.find((o) => o.id === id)?.title ?? id;
  const decision = decided === null
    ? h("div", { class: "dr-decision" }, h("p", { class: "empty" }, "Not decided yet: the signers choose an option at the gate."))
    : h("div", { class: "dr-decision" },
      h("p", { class: "dr-option" }, `Decision: ${titleOf(decided.option)} (${decided.option})`),
      decided.conditions.length === 0 ? h("p", { class: "dr-no-conditions" }, "No conditions.") : h("ul", { class: "dr-conditions" }, decided.conditions.map((c) => h("li", null, c))),
      h("p", { class: "dr-expiry" }, decided.expiry === null ? "No expiry" : `Expires ${decided.expiry}`),
      h("ul", { class: "dr-signers" }, decided.signed_by.map((s) => {
        const simulated = s.simulated === true ? simulatedTag(ui) : null;
        return h("li", { data: { seq: String(s.seq) } }, `${signerLabel(s.signer, s.seat)} as ${s.seat}`, simulated === null ? null : [" ", simulated],
          s.by_policy === undefined || s.by_policy.length === 0 ? null : ` · by policy: ${s.by_policy.join(", ")}`);
      })));
  return h("section", { class: "narr-section decision-record", data: { section: "decision-record" } },
    h("h3", { class: "section-title" }, `Decision record${p.variant === undefined ? "" : ` (${p.variant})`}`),
    h("ul", { class: "dr-options" }, options),
    risks,
    h("section", { class: "dr-package" }, h("p", { class: "label" }, "Package"),
      h("ul", null, (p.package ?? []).map((x) => h("li", { data: { card: x.card } }, chip(x.card), ` · sha256 ${x.sha256}`)))),
    h("p", { class: "dr-authority" }, `Authority: ${p.authority_ref ?? ""}`),
    decision);
}
