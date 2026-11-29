// Slice 17: the signers of the gate the run waits at, beside its Approve or Accept. Everything shown is read: the rule, the sign-offs that count
// so far, how many more the gate needs, the seats the person may sign as, the clauses that stop them (in the server's words) come from
// GET /api/cases/:id/gate; the org and its synthetic flag from /api/me. Nothing here decides who may sign: the server checks every sign-off
// again. "Sign as persona" is offered only where /api/me says the setup is synthetic, and only at a publish gate.
import type { GateView } from "../../core/wire";
import { clear } from "../dom";
import { signerLabel } from "../describe";
import { refusalLine } from "../refusal";
import type { CaseStore } from "../store";
import { REPLAY_REFUSAL } from "../ui";
import type { Ui, View } from "../ui";
import { simulatedTag } from "./decision";

export interface SeatsPanel extends View {
  /** Whether the gate waiting is this panel's and has a rule: false, and the gate is today's gate, with nothing new sent. */
  active(): boolean;
  /** The sign-off fields the person chose, for accept_plan or approve; {} when the gate has no rule. */
  args(): Record<string, unknown>;
  /** Why the person cannot sign now, as the gate view says it; null when they may (or the gate has no rule). */
  stops(): string | null;
  /** The seat the sign-off will be in, when the view names one. */
  seat(): string | null;
  /** How many more signers the gate needs, as the view says; null before it is read. */
  needed(): number | null;
  /** Changes each time what the panel shows changes, for the lens's own repaint signature. */
  version(): number;
}

/** The panel for `gate` of the case `store` follows. `draftHash` names the draft a persona's sign-off is for; `changed` asks the lens to repaint. */
export function seatsPanel(ui: Ui, store: CaseStore, gate: "plan" | "publish", opts: { draftHash(): string | null; changed(): void }): SeatsPanel {
  const { h } = ui;
  const el = h("div", { class: "seats-panel" });
  let view: { seq: number; value: GateView | "failed" } | null = null;
  let asked = -1;
  let version = 0;
  let destroyed = false;
  let seat: string | null = null;
  let option = "";
  let conditions = "";
  let expiry = "";
  let note = "";
  let persona: string | null = null;
  let signing = false;
  let refused: string | undefined;
  let painted: unknown[] | null = null;

  const waiting = (): boolean => store.live.run.status === "waiting" && store.live.run.waiting === gate && store.live.org.wait !== null && store.live.org.wait.gate === gate;
  const current = (): GateView | null => (view !== null && view.seq === store.live.seq && view.value !== "failed" ? view.value : null);
  const ro = (): boolean => store.at !== null;
  const bump = (): void => { version++; opts.changed(); };

  const read = (): void => {
    const seq = store.live.seq;
    if (asked === seq) return;
    asked = seq;
    const done = (value: GateView | "failed"): void => {
      if (destroyed || asked !== seq) return;
      view = { seq, value };
      if (value !== "failed") {
        // the seat chosen stays while the view still offers it; else the first seat offered
        if (seat === null || !value.may_sign.includes(seat)) seat = value.may_sign[0] ?? null;
        const free = value.personas.filter((x) => x.may_sign);
        if (persona === null || !value.personas.some((x) => x.id === persona)) persona = free[0]?.id ?? value.personas[0]?.id ?? null;
      }
      paint(); bump();
    };
    ui.api.gate(store.id).then(done, () => done("failed"));
  };

  const optionOf = (v: GateView) => v.rule?.options?.find((o) => o.id === option) ?? null;
  const lines = (t: string): string[] => t.split("\n").map((l) => l.trim()).filter((l) => l !== "");

  /** The option, conditions, expiry and note typed, each only when given and when the gate takes it. */
  const choice = (v: GateView): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (gate === "publish" && v.rule?.options !== null && v.rule?.options !== undefined) {
      const o = optionOf(v);
      if (o !== null) {
        out.option = o.id;
        if (o.conditions !== "none" && lines(conditions).length > 0) out.conditions = lines(conditions);
        if (o.expiry === "required" && expiry.trim() !== "") out.expiry = expiry.trim();
      }
    }
    if (note.trim() !== "") out.note = note.trim();
    return out;
  };

  const stops = (): string | null => {
    if (!waiting()) return null;
    const v = current();
    if (v === null) return view?.value === "failed" ? "Who may sign this gate could not be read" : "Reading who may sign…";
    if (v.rule === null) return null;
    if (v.may_sign.length === 0) return `You hold no seat that acts as ${v.rule.seats.join(" or ")} now`;
    const unwaived = v.clauses.filter((c) => !v.by_policy.includes(c.clause));
    if (unwaived.length > 0) return `Separation of duties: ${unwaived.map((c) => c.text).join("; ")}`;
    if (gate === "publish" && v.rule.options !== null && optionOf(v) === null) return "Choose an option";
    return null;
  };

  const signPersona = (v: GateView): void => {
    const hash = opts.draftHash();
    if (signing || persona === null || hash === null) return;
    signing = true; refused = undefined; paint();
    void ui.send("simulate_sign", { persona, draft_hash: hash, ...choice(v) }, undefined, undefined, (why) => { refused = why; })
      .then((r) => {
        signing = false;
        if (r?.signed !== undefined) ui.toast(r.signed.message);
        painted = null; paint(); bump();
      });
  };

  const field = (label: string, input: HTMLElement): HTMLElement => h("label", { class: "edit-row" }, h("span", { class: "label" }, label), input);

  const build = (v: GateView): Node[] => {
    const rule = v.rule!;
    const out: Node[] = [];
    out.push(h("p", { class: "seats-rule" }, [
      `Signed by ${rule.seats.join(" or ")}`, `quorum ${rule.quorum}`, ...rule.sod, `${v.needed} more needed`,
    ].join(" · ")));
    out.push(v.signoffs.length === 0 ? h("p", { class: "seats-signoffs empty" }, "No sign-offs yet.")
      : h("ul", { class: "seats-signoffs" }, v.signoffs.map((s) => h("li", { data: { signer: "person" in s.signer ? s.signer.person : s.signer.persona, seq: String(s.seq) } },
        `${signerLabel(s.signer, s.seat)} as ${s.seat}`,
        s.option === undefined ? null : ` · ${s.option}`,
        s.conditions === undefined || s.conditions.length === 0 ? null : ` · conditions: ${s.conditions.join("; ")}`,
        s.expiry === undefined ? null : ` · expires ${s.expiry}`,
        s.by_policy === undefined || s.by_policy.length === 0 ? null : ` · by policy: ${s.by_policy.join(", ")}`,
        s.note === undefined ? null : ` · “${s.note}”`,
        s.simulated === true ? [" ", simulatedTag(ui), s.played_by === undefined ? null : ` played by ${s.played_by}`] : null))));
    if (v.clauses.length > 0) {
      out.push(h("div", { class: "seats-clauses" },
        h("p", { class: "label" }, v.by_policy.length > 0 ? "Separation of duties: these clauses fail for you; your org's single-signer policy waives them, and the sign-off records it" : "Separation of duties stops you here:"),
        h("ul", null, v.clauses.map((c) => h("li", { data: { clause: c.clause } }, c.text)))));
    }
    out.push(v.may_sign.length === 0
      ? h("p", { class: "seats-none tag tag-attention" }, `You hold no seat that acts as ${rule.seats.join(" or ")} now`)
      : field("Sign as seat", h("select", {
        name: "Sign as seat", disabled: ro(),
        on: { change: (e) => { seat = (e.target as HTMLSelectElement).value; bump(); } },
      }, v.may_sign.map((id) => { const o = h("option", { value: id }, id) as HTMLOptionElement; if (id === seat) o.selected = true; return o; }))));
    if (gate === "publish" && rule.options !== null) {
      const o = optionOf(v);
      const pick = h("select", {
        name: "Option", disabled: ro(),
        on: { change: (e) => { option = (e.target as HTMLSelectElement).value; painted = null; paint(); bump(); } },
      }, h("option", { value: "" }, "choose an option"), rule.options.map((x) => {
        const n = h("option", { value: x.id }, `${x.title} (${x.id})`) as HTMLOptionElement;
        if (x.id === option) n.selected = true;
        return n;
      }));
      out.push(field("Option", pick));
      if (o !== null && o.conditions !== "none") {
        out.push(field(o.conditions === "required" ? "Conditions, one per line (at least one)" : "Conditions, one per line (optional)", h("textarea", {
          name: "Conditions", value: conditions, disabled: ro(), on: { input: (e) => { conditions = (e.target as HTMLTextAreaElement).value; } },
        })));
      }
      if (o !== null && o.expiry === "required") {
        out.push(field("Expiry (an ISO instant)", h("input", {
          type: "text", name: "Expiry", placeholder: "2027-06-01T00:00:00.000Z", value: expiry, disabled: ro(), on: { input: (e) => { expiry = (e.target as HTMLInputElement).value; } },
        })));
      }
    }
    out.push(field("Note", h("input", { type: "text", name: "Note with the sign-off", value: note, disabled: ro(), on: { input: (e) => { note = (e.target as HTMLInputElement).value; } } })));
    // a synthetic setup only: the person makes a persona of the bound org sign, recorded simulated and never counted with real sign-offs
    if (gate === "publish" && ui.me.org?.synthetic === true && v.personas.length > 0) {
      const chosen = v.personas.find((x) => x.id === persona) ?? null;
      out.push(h("div", { class: "seats-personas" },
        h("p", { class: "label" }, "Sign as persona (synthetic setup: recorded simulated, never counted)"),
        h("select", {
          name: "Persona to sign", disabled: ro() || signing,
          on: { change: (e) => { persona = (e.target as HTMLSelectElement).value; painted = null; paint(); } },
        }, v.personas.map((x) => {
          const n = h("option", { value: x.id, disabled: !x.may_sign, title: x.why ?? undefined }, `persona ${x.id} (${x.seat})${x.why === null ? "" : `: ${x.why}`}`) as HTMLOptionElement;
          if (x.id === persona) n.selected = true;
          return n;
        })),
        " ",
        h("button", {
          type: "button", data: { action: "sign-as-persona" }, disabled: ro() || signing || chosen === null || !chosen.may_sign,
          title: ro() ? REPLAY_REFUSAL : chosen === null ? "Choose a persona" : chosen.why ?? `Make ${chosen.id} sign as ${chosen.seat}, with the option, conditions, expiry and note above`,
          on: { click: () => signPersona(v) },
        }, signing ? "Signing…" : "Sign as persona"),
        refusalLine(h, refused, "n:sign-as-persona")));
    }
    return out;
  };

  function paint(): void {
    if (destroyed) return;
    const on = waiting();
    const v = current();
    const sig = [on, v, view?.value === "failed", signing, refused, persona, option, ro(), ui.me.org?.synthetic];
    if (painted !== null && painted.length === sig.length && painted.every((x, i) => x === sig[i])) return;
    painted = sig;
    // what is typed survives a repaint (the fields are drawn again from what was kept); focus does not need to, a repaint follows a choice
    clear(el);
    el.hidden = !on;
    if (!on) return;
    if (v === null) { el.appendChild(h("p", { class: "seats-rule" }, view?.value === "failed" ? "Who may sign this gate could not be read." : "Reading who may sign…")); return; }
    if (v.rule === null) { el.hidden = true; return; }
    for (const n of build(v)) el.appendChild(n);
  }

  const update = (): void => {
    if (destroyed) return;
    if (waiting()) read();
    paint();
  };

  return {
    el, update,
    destroy: () => { destroyed = true; },
    active: waiting,
    args: () => {
      const v = current();
      if (!waiting() || v === null || v.rule === null) return {};
      return { ...(seat === null ? {} : { seat }), ...choice(v) };
    },
    stops, seat: () => seat,
    needed: () => current()?.needed ?? null,
    version: () => version,
  };
}
