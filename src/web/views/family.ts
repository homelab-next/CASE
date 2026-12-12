// The family screens: the Modules screen, a module's list and one item of it. They draw CASE's own text-only shape (src/family/wire.ts) with the
// page's `h()`: every string a module printed is a text node, no value becomes markup, an address, a class name or a command. A tier is one of four
// words and picks the tag kind from a fixed list. A module's text is never passed to the Markdown renderer, and a URL in it stays text.
import type { FamilyItemView, FamilyListView, FamilyModuleView, FamilyModulesView, Tier } from "../../family/wire";
import type { Screen, Shell } from "../app";
import { tag } from "../chips";
import type { TagKind } from "../chips";
import { clear } from "../dom";
import { MODES } from "./home";

const TIER_KIND: Record<Tier, TagKind> = { none: "human", draft: "attention", checked: "system", proven: "done" };
const when = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
const labelOf = (mode: string): string => MODES.find((m) => m.id === mode)?.label ?? mode;

/** The banner every screen carries while a module answers from the examples it ships. */
function examplesBanner(shell: Shell, name: string, key: string): HTMLElement {
  return shell.ui.h("p", { class: "banner say", role: "note", data: { banner: "examples" } },
    `These are the examples that ship with ${name}. They are not your data. To show your own, set a data folder under family.modules.${key}.data in the configuration.`);
}

/** The Modules screen: one row for every module the configuration names, and the module of each tile. */
export function modulesView(shell: Shell): Screen {
  const { ui } = shell;
  const h = ui.h;
  const el = h("main", { class: "top", data: { screen: "modules" }, tabindex: -1 }, h("h1", null, "Modules"));
  const body = h("div", { class: "family-body" });
  const from = h("p", { class: "from muted" });
  const again = h("button", { type: "button", data: { action: "ask-again" }, title: "Read every module again", on: { click: () => { void load(true); } } }, "Ask again");
  el.append(from, body);
  let destroyed = false;
  const draw = (v: FamilyModulesView): void => {
    clear(from);
    from.append(`Read from the configuration and from each module's describe at ${when(v.read_at)} · `, again, " ", tag(ui, "human", "read only", "Nothing here writes to a module or to a case"));
    clear(body);
    if (v.examples) body.append(h("p", { class: "banner say", role: "note", data: { banner: "examples" } }, "Some modules have no data folder set and answer from the examples they ship. Those are not your data."));
    const rows = v.modules.map((m: FamilyModuleView) => h("tr", { data: { module: m.token } },
      h("td", null, m.name), h("td", null, m.version ?? ""), h("td", null, m.contract === null ? "" : String(m.contract)),
      h("td", null, m.state === "not set up" ? "" : m.data === "set" ? "a folder is set" : "no folder set: examples"),
      h("td", null, tag(ui, m.state === "answering" ? "done" : "attention", m.state), m.changed === null ? null : h("span", { class: "muted" }, ` changed: ${m.changed}`), m.say === null ? null : h("div", { class: "say", role: "status" }, m.say)),
      h("td", null, m.tiles.map(labelOf).join(", "))));
    body.append(h("table", { name: "Modules" },
      h("thead", null, h("tr", null, ["Module", "Version", "Contract", "Data", "State", "Tile"].map((c) => h("th", null, c)))),
      h("tbody", null, rows)));
    if (v.modules.length === 0) body.append(h("p", { class: "muted" }, "No module is named in the configuration."));
    body.append(h("p", { class: "muted" }, "A module is found one way: the command the configuration names under family.modules. Nothing is searched for or guessed from the machine."));
  };
  const load = async (fresh: boolean): Promise<void> => {
    try {
      const v = await ui.api.familyModules(fresh);
      if (!destroyed) draw(v);
    } catch {
      if (!destroyed) { clear(body); body.append(h("p", { class: "say", role: "alert" }, "The server could not read the modules.")); }
    }
  };
  void load(false);
  return { el, update() {}, focus() { el.focus(); }, destroy() { destroyed = true; } };
}

/** A module's list: the rows the reader gave, a filter, and each row opening the item. */
export function familyListView(shell: Shell, module: string): Screen {
  const { ui, nav } = shell;
  const h = ui.h;
  const label = labelOf(module);
  const filter = h("input", { type: "text", name: "Filter", placeholder: "Search by ID or title" }) as HTMLInputElement;
  const body = h("div", { class: "family-body" });
  const el = h("main", { class: "top", data: { screen: "family", module }, tabindex: -1 }, h("h1", null, `${label}: which plan?`), body);
  let destroyed = false;
  let view: FamilyListView | null = null;
  const from = (v: FamilyListView): HTMLElement => h("p", { class: "from muted" },
    `From ${v.name} ${v.version}`, v.hash8 === null ? "" : ` · catalogue ${v.hash8}…`, ` · read ${when(v.read_at)} · ${v.private ? "private" : "public content"} · `,
    tag(ui, "human", "read only", "Nothing here writes to a module or to a case"));
  const draw = (lead: HTMLElement[] = []): void => {
    clear(body);
    body.append(...lead);
    const v = view;
    if (v === null) return;
    if (v.examples) body.append(examplesBanner(shell, v.name, v.token));
    body.append(from(v));
    const found = h("span", { class: "muted", role: "status" });
    const table = h("tbody", null);
    const head = h("thead", null, h("tr", null, ["ID", ...v.columns].map((c) => h("th", null, c))));
    const paint = (): void => {
      const q = filter.value.trim().toLowerCase();
      const shown = v.rows.filter((r) => q === "" || r.id.toLowerCase().includes(q) || (r.cells[0]?.text ?? "").toLowerCase().includes(q));
      clear(table);
      for (const r of shown) {
        table.append(h("tr", { data: { id: r.id } },
          h("td", null, h("button", { type: "button", class: "link-button", name: `Open ${r.id}`, title: `Open ${r.id}`, on: { click: () => nav.go({ screen: "family", module: v.token, id: r.id }) } }, r.id)),
          // the first cell is the title and the last says what the plan does; the ones between are a status word each, drawn as a tag with its tier
          r.cells.map((c, i) => h("td", null, i === 0 || i === r.cells.length - 1 || c.text === "" ? c.text : tag(ui, TIER_KIND[c.tier], c.text)))));
      }
      found.textContent = `${v.rows.length + v.more} ${v.unit} · showing ${shown.length}`;
    };
    body.append(h("p", null, filter, " ", found));
    if (v.notes.length > 0) body.append(h("ul", { class: "say", role: "status" }, v.notes.map((n) => h("li", null, n))));
    body.append(h("table", { name: label }, head, table));
    if (v.meanings.length > 0) {
      body.append(h("details", null, h("summary", null, "What the status words mean"),
        h("ul", null, v.meanings.map((m) => h("li", null, tag(ui, TIER_KIND[m.tier], m.word), ` ${m.means}`)))));
    }
    paint();
    filter.addEventListener("input", paint);
  };
  const load = async (): Promise<void> => {
    try {
      const a = await ui.api.familyList(module);
      if (destroyed) return;
      if (a.ok) { view = a.view; draw(); return; }
      const said = [h("p", { class: "say", role: "alert", data: { state: a.state } }, `${a.name}: ${a.state}. ${a.say}`)];
      if (a.last_good === null) { clear(body); body.append(...said); return; }
      view = a.last_good;
      draw([...said, h("p", { class: "muted" }, `The last good list is shown, from ${when(a.last_good.from_memory ?? a.last_good.read_at)}.`)]);
    } catch {
      if (!destroyed) { clear(body); body.append(h("p", { class: "say", role: "alert" }, "The server could not read the module.")); }
    }
  };
  void load();
  return { el, update() {}, focus() { filter.focus(); }, destroy() { destroyed = true; } };
}

/** One item: its sections and platforms as the module listed them, the trust line first, then the section's text, preformatted. */
export function familyItemView(shell: Shell, module: string, id: string, section: string | null, platform: string | null): Screen {
  const { ui, nav } = shell;
  const h = ui.h;
  const body = h("div", { class: "family-body" });
  const el = h("main", { class: "top", data: { screen: "family-item", module }, tabindex: -1 }, h("h1", null, id), body);
  let destroyed = false;
  const go = (s: string | null, p: string | null): void => nav.go({ screen: "family", module, id, ...(s === null ? {} : { section: s }), ...(p === null ? {} : { platform: p }) });
  const draw = (v: FamilyItemView): void => {
    clear(body);
    el.querySelector("h1")!.textContent = `${v.id} ${v.title}`;
    if (v.examples) body.append(examplesBanner(shell, v.name, v.token));
    body.append(h("p", { class: "from muted" }, `From ${v.name} ${v.version} · read ${when(v.read_at)} · ${v.private ? "private" : "public content"} · `, tag(ui, "human", "read only", "Nothing here writes to a module or to a case"),
      v.plan_hash8 === null ? "" : ` · plan ${v.plan_hash8}…`));
    body.append(h("div", { class: "chips", role: "group", name: "Sections" }, v.sections.map((s) =>
      h("button", { type: "button", class: s.name === v.section ? "chip current" : "chip", current: s.name === v.section, title: s.title, on: { click: () => go(s.name, v.platform) } }, s.title))));
    body.append(h("div", { class: "chips", role: "group", name: "Platforms" },
      h("button", { type: "button", class: v.platform === null ? "chip current" : "chip", current: v.platform === null, on: { click: () => go(v.section, null) } }, "All platforms"),
      v.platforms.map((p) => h("button", { type: "button", class: p === v.platform ? "chip current" : "chip", current: p === v.platform, on: { click: () => go(v.section, p) } }, p))));
    body.append(h("p", { class: "trust" }, v.trust_line, " ", v.statuses.map((s) => [tag(ui, TIER_KIND[s.tier], `${s.platform}: ${s.word}`), " "])));
    if (v.notes.length > 0) body.append(h("ul", { class: "say", role: "status" }, v.notes.map((n) => h("li", null, n))));
    if (v.missing.length > 0) body.append(h("p", { class: "muted" }, `Missing: ${v.missing.join(", ")}`));
    body.append(h("pre", { class: "bytes", name: "Text as the module printed it" }, v.text));
    body.append(h("p", { class: "muted" }, "The text is shown as plain text, exactly as the module printed it. Nothing in it is a link, a button or an instruction to the workbench."));
  };
  const load = async (): Promise<void> => {
    try {
      const a = await ui.api.familyItem(module, id, section, platform);
      if (destroyed) return;
      if (a.ok) draw(a.view);
      else { clear(body); body.append(h("p", { class: "say", role: "alert", data: { state: a.state } }, `${a.name}: ${a.state}. ${a.say}`)); }
    } catch {
      if (!destroyed) { clear(body); body.append(h("p", { class: "say", role: "alert" }, "The server could not read the module.")); }
    }
  };
  void load();
  return { el, update() {}, focus() { el.focus(); }, destroy() { destroyed = true; } };
}
