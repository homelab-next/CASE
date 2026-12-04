// Named product sections (`flow.sections`). ONE shared module: the loop parser, the assemble stage, a person's edit and verify judge a loop's declaration and a product's sections by these functions, so a rule
// that holds live holds in the ledger. A loop declares required and optional section ids; every required one is in the product exactly once with text; an optional one may be left out, and code records which
// were (never the model). The `sources` section is code's: the list of sources of the cards the product cites. Every id is compared exactly. Pure and browser safe: no clock, no model, no random draw.
import type { Schema } from "./schema";
import { cardRefs } from "./state/cites";
import { SOURCES_SECTION } from "./state/section-words";
import { isObj } from "./state/guards";
import { isMarking, SECTIONS, strictest } from "./types";

/** The most section ids a loop declares, required and optional together. */
export const SECTIONS_MAX = 16;
/** The most characters of a section's text, and of cards it names. The code-built `sources` section is under neither. */
export const SECTION_TEXT_MAX = 4000;
export const SECTION_CITES_MAX = 24;
const ID_MAX = 40;
const ID = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
export { omittedLine, sectionTitle, SOURCES_SECTION } from "./state/section-words";
const KEYS = ["id", "text", "cites"] as const;
const LISTS = ["required", "optional"] as const;

export interface SectionsDecl { required: string[]; optional: string[] }
export interface ProductSection { id: string; text: string; cites: string[] }
/** What the rule reads of a card of the case: null from SectionsCtx.card when it is not one. */
export interface SectionCard { live: boolean; source: string | null; person: boolean; marking?: string }
export interface SectionsCtx {
  /** The cards the product cites apart from its sources section (sourcesCited). */
  cited: readonly string[];
  card(id: string): SectionCard | null;
}

const shown = (v: unknown): string => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };
const named = (xs: readonly string[]): string => (xs.length === 0 ? "none" : xs.join(", "));
const byNumber = (a: string, b: string): number => a.localeCompare(b, "en", { numeric: true });

/** The declared ids in the declared order: the required ones, then the optional ones. */
export const declaredSections = (decl: SectionsDecl): string[] => [...decl.required, ...decl.optional];
/** The ids a model may write: every declared one but `sources`. */
export const writtenSections = (decl: SectionsDecl): string[] => declaredSections(decl).filter((id) => id !== SOURCES_SECTION);

/** A loop's `flow.sections` as written, or the sentence that refuses it. */
export function sectionsDeclProblem(raw: unknown): { sections: SectionsDecl } | string {
  if (!isObj(raw)) return "the loop's flow.sections must be a mapping of required and optional";
  const given = raw as Record<string, unknown>;
  for (const k of Object.keys(given)) if (!(LISTS as readonly string[]).includes(k)) return `the loop's flow.sections names ${shown(k)}, which is no part of it (${LISTS.join(", ")})`;
  const out: SectionsDecl = { required: [], optional: [] };
  for (const key of LISTS) {
    if (!Object.hasOwn(given, key)) continue;
    const list = given[key];
    if (!Array.isArray(list) || !list.every((x) => typeof x === "string")) return `the loop's flow.sections.${key} must be a list of section ids`;
    for (const id of list as string[]) {
      if (id.length > ID_MAX || !ID.test(id)) return `the loop's flow.sections.${key} names ${shown(id)}, which is not a section id: lower snake case, at most ${ID_MAX} characters`;
      if (out[key].includes(id)) return `the loop's flow.sections.${key} lists ${shown(id)} twice`;
      out[key].push(id);
    }
  }
  const both = out.required.find((id) => out.optional.includes(id));
  if (both !== undefined) return `the loop's flow.sections lists ${shown(both)} as both required and optional`;
  const n = out.required.length + out.optional.length;
  if (n === 0) return "the loop's flow.sections declares no section";
  if (n > SECTIONS_MAX) return `the loop's flow.sections declares ${n} ids; the most is ${SECTIONS_MAX}`;
  if (out.optional.includes(SOURCES_SECTION)) return `the loop's flow.sections.optional names ${shown(SOURCES_SECTION)}, which code builds from the cited cards: it can only be required`;
  return { sections: out };
}

/** A text a reader can see: at least one letter or digit once control, format and default-ignorable characters (invisible fillers among them) are taken out. */
const visible = (t: string): boolean => /[\p{L}\p{N}]/u.test(t.replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, ""));

/** The cards each text of a product names (cardRefs, the product's one notion of a reference), by where: its text sections, its findings' words and its named sections apart from `sources`. */
function namedIn(product: Record<string, unknown>): { where: string; ids: string[] }[] {
  const out: { where: string; ids: string[] }[] = [];
  const add = (where: string, t: unknown): void => { if (typeof t === "string") out.push({ where, ids: cardRefs(t) }); };
  for (const k of SECTIONS) add(k, product[k]);
  for (const f of Array.isArray(product.key_findings) ? product.key_findings : []) {
    if (!isObj(f)) continue;
    const where = `finding ${String(f.id)}`;
    for (const t of [f.statement, f.confidence_basis, f.reasoning, ...(Array.isArray(f.assumptions) ? f.assumptions : [])]) add(where, t);
  }
  for (const s of Array.isArray(product.sections) ? product.sections : []) if (isObj(s) && s.id !== SOURCES_SECTION) add(`section ${shown(s.id)}`, s.text);
  return out;
}

/** Every card id the texts of a product name. */
export const namedCards = (product: Record<string, unknown>): string[] => [...new Set(namedIn(product).flatMap((x) => x.ids))];

/** Why a card a finding cites or any text names is not a live card of the case, or why the product's marking is under one it cites or names; null when neither. */
function cardsProblem(product: Record<string, unknown>, ctx: SectionsCtx): string | null {
  const why = (where: string, verb: string, id: string): string | null => {
    const c = ctx.card(id);
    return c === null ? `${where} ${verb} ${id}, which is not a card of this case` : c.live ? null : `${where} ${verb} ${id}, which was discarded`;
  };
  const findings = Array.isArray(product.key_findings) ? product.key_findings : [];
  for (const f of findings) if (isObj(f) && Array.isArray(f.cites)) for (const id of f.cites) { const w = why(`finding ${String(f.id)}`, "cites", String(id)); if (w !== null) return w; }
  for (const x of namedIn(product)) for (const id of x.ids) { const w = why(x.where, "names", id); if (w !== null) return w; }
  if (!isMarking(product.marking)) return null;
  for (const id of [...new Set([...ctx.cited, ...namedCards(product)])].sort(byNumber)) {
    const m = ctx.card(id)?.marking;
    if (m !== undefined && strictest(product.marking, m) !== product.marking) return `the product is marked ${product.marking}, which is less restrictive than ${id} (${m})`;
  }
  return null;
}

/**
 * The cards a product cites apart from its sources section: its findings', the cards any of its texts names, the cards its other sections cite, and those the draft records (`recorded`).
 * The sources section is left out, so that it can never be what puts a card on its own list.
 */
export function sourcesCited(product: Record<string, unknown>, recorded: readonly string[] = []): string[] {
  const ids = new Set<string>([...recorded, ...namedCards(product)]);
  for (const list of [product.key_findings, product.sections]) {
    for (const x of Array.isArray(list) ? list : []) if (isObj(x) && x.id !== SOURCES_SECTION && Array.isArray(x.cites)) for (const c of x.cites) if (typeof c === "string") ids.add(c);
  }
  return [...ids].sort(byNumber);
}

/** The `sources` section code builds: one line for each source of the cited cards, then the person's statements and the cards the workbench derived. Null when no card of the case is cited. */
export function sourcesSection(cited: readonly string[], card: SectionsCtx["card"]): ProductSection | null {
  const bySource = new Map<string, string[]>();
  const said: string[] = [];
  const derived: string[] = [];
  const all = [...new Set(cited)].sort(byNumber);
  const known: string[] = [];
  for (const id of all) {
    const c = card(id);
    if (c === null) continue;
    known.push(id);
    if (c.person) said.push(id);
    else if (c.source === null) derived.push(id);
    else bySource.set(c.source, [...(bySource.get(c.source) ?? []), id]);
  }
  if (known.length === 0) return null;
  const refs = (ids: string[]): string => ids.map((id) => `[${id}]`).join(", ");
  const lines = [
    ...[...bySource.keys()].sort().map((s) => `- ${s}: ${refs(bySource.get(s)!)}`),
    ...(said.length === 0 ? [] : [`- the person's statements (not data from a source): ${refs(said)}`]),
    ...(derived.length === 0 ? [] : [`- derived by the workbench: ${refs(derived)}`]),
  ];
  return { id: SOURCES_SECTION, text: lines.join("\n"), cites: known };
}

/**
 * The sections an answer states: an optional one given with no text a reader can see is not stated (it is then recorded as omitted); every other is kept as given, for the rule to judge.
 */
export const statedSections = <T extends { id: string; text: string }>(decl: SectionsDecl, given: readonly T[]): T[] => given.filter((s) => !(decl.optional.includes(s.id) && !visible(s.text)));

/** The declared optional sections a list of sections leaves out, in the declared order. */
export const omittedSections = (decl: SectionsDecl, present: readonly { id: unknown }[]): string[] => decl.optional.filter((id) => !present.some((s) => s.id === id));

/** Sections in the declared order (one that is not declared stays at the end, for the rule to name). */
export function orderSections<T extends { id: string }>(decl: SectionsDecl, sections: readonly T[]): T[] {
  const order = declaredSections(decl);
  const at = (id: string): number => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
  return [...sections].sort((a, b) => at(a.id) - at(b.id));
}

/**
 * What is wrong with a product's `sections` and `sections_omitted` against the loop's declaration, or null. With no declaration a product holds neither. Each section is exactly { id, text, cites } of a declared
 * id, once, with text within the cap and cites of live cards of this case; every required one is there; they are in the declared order; `sources` is what code builds from the cited cards; and
 * `sections_omitted` is exactly the declared optional ids that are missing, written only when there is one.
 */
export function productSectionsProblem(product: Record<string, unknown>, decl: SectionsDecl | null, ctx: SectionsCtx): string | null {
  if (decl === null) {
    for (const k of ["sections", "sections_omitted"]) if (Object.hasOwn(product, k)) return `this loop declares no sections, so a product may not hold ${shown(k)}`;
    return null;
  }
  const raw = product.sections ?? [];
  if (!Array.isArray(raw)) return "a product's sections must be a list";
  const declared = declaredSections(decl);
  const seen: string[] = [];
  for (const s of raw as unknown[]) {
    if (!isObj(s)) return "a section must be a mapping of id, text and cites";
    const o = s as Record<string, unknown>;
    if (typeof o.id !== "string" || !declared.includes(o.id)) return `section ${shown(o.id)} is not one this loop declares (${named(declared)})`;
    const name = `section ${shown(o.id)}`;
    if (seen.includes(o.id)) return `${name} appears twice`;
    seen.push(o.id);
    for (const k of Object.keys(o)) if (!(KEYS as readonly string[]).includes(k)) return `${name} holds ${shown(k)}, which is no part of a section (${KEYS.join(", ")})`;
    for (const k of KEYS) if (!Object.hasOwn(o, k)) return `${name} lacks ${shown(k)}`;
    if (typeof o.text !== "string" || !visible(o.text)) return `${name} has no text`;
    if (!Array.isArray(o.cites) || !o.cites.every((c) => typeof c === "string")) return `${name}'s cites must be a list of card ids`;
    if (o.id === SOURCES_SECTION) continue;
    if (o.text.length > SECTION_TEXT_MAX) return `${name} is ${o.text.length} characters; the most is ${SECTION_TEXT_MAX}`;
    if (o.cites.length > SECTION_CITES_MAX) return `${name} names ${o.cites.length} cards; the most is ${SECTION_CITES_MAX}`;
    for (const id of o.cites as string[]) {
      const c = ctx.card(id);
      if (c === null) return `${name} cites ${id}, which is not a card of this case`;
      if (!c.live) return `${name} cites ${id}, which was discarded`;
    }
  }
  const sources = decl.required.includes(SOURCES_SECTION) ? sourcesSection(ctx.cited, ctx.card) : null;
  if (decl.required.includes(SOURCES_SECTION) && sources === null) return "the sources section lists the sources the product cites, and this draft cites no card";
  const lacking = decl.required.filter((id) => !seen.includes(id));
  if (lacking.length > 0) return `the loop requires the sections ${named(decl.required)}, and this draft lacks ${named(lacking)}`;
  const sections = raw as ProductSection[];
  if (orderSections(decl, sections).some((s, i) => s !== sections[i])) return `the product's sections are not in the declared order (${named(declared)})`;
  if (sources !== null) {
    const held = sections.find((s) => s.id === SOURCES_SECTION)!;
    if (held.text !== sources.text || held.cites.length !== sources.cites.length || held.cites.some((c, i) => c !== sources.cites[i])) return "the sources section is not the list code builds from the cards the product cites";
  }
  const bad = cardsProblem(product, ctx);
  if (bad !== null) return bad;
  const omitted = omittedSections(decl, sections);
  const recorded = product.sections_omitted;
  if (omitted.length === 0) {
    if (!Object.hasOwn(product, "sections_omitted")) return null;
    return Array.isArray(recorded) && recorded.length === 0 ? "a product records sections_omitted only when it omits one" : `the product records sections omitted (${Array.isArray(recorded) ? named(recorded.map(String)) : shown(recorded)}) and the draft omits (none)`;
  }
  const same = Array.isArray(recorded) && recorded.length === omitted.length && recorded.every((x, i) => x === omitted[i]);
  return same ? null : `the product records sections omitted (${Array.isArray(recorded) ? named(recorded.map(String)) : "none"}) and the draft omits (${named(omitted)})`;
}

/** The answer's part of a sections declaration, as the model sees it: only the ids it may write. */
export function sectionsAskSentence(decl: SectionsDecl): string {
  const mine = (xs: readonly string[]): string => named(xs.filter((id) => id !== SOURCES_SECTION));
  return `This loop's draft has named sections, given in your answer's "sections" as { id, text, cites }, each id once with these exact ids: required ${mine(decl.required)}; optional ${mine(decl.optional)} (leave out any you cannot support; propose_narrative sets none of these). Each text is at most ${SECTION_TEXT_MAX} characters.${decl.required.includes(SOURCES_SECTION) ? " Code builds the sources section from the cards the draft cites: do not write it, and cite at least one card." : ""}`;
}

/** The same for a loop with flow.drafting batch, where propose_narrative sets them. */
export function sectionsToolSentence(decl: SectionsDecl): string {
  const mine = (xs: readonly string[]): string => named(xs.filter((id) => id !== SOURCES_SECTION));
  return `This loop's draft has named sections, set with propose_narrative like the others, each id once with these exact ids: required ${mine(decl.required)}; optional ${mine(decl.optional)} (leave out any you cannot support). Each text is at most ${SECTION_TEXT_MAX} characters. Your answer holds no sections.${decl.required.includes(SOURCES_SECTION) ? " Code builds the sources section from the cards the draft cites: do not write it, and cite at least one card." : ""}`;
}

/** The product schema the checks are given, with a loop's two section fields admitted; the rule itself is productSectionsProblem's. */
export function sectionedSchema(schema: Schema, decl: SectionsDecl): Schema {
  const text: Schema = { type: "string" };
  return {
    ...schema,
    properties: {
      ...(schema.properties ?? {}),
      sections: { type: "array", items: { type: "object", additionalProperties: false, required: [...KEYS], properties: { id: { type: "string", enum: declaredSections(decl) }, text: { type: "string", minLength: 1 }, cites: { type: "array", items: text } } } },
      sections_omitted: { type: "array", items: { type: "string", enum: [...decl.optional] } },
    },
  };
}

/** The cards of a case as the rule reads them. */
export const sectionCards = (cards: Readonly<Record<string, { place: string; source: string | null; person?: unknown; marking: string }>>) => (id: string): SectionCard | null => {
  if (!Object.hasOwn(cards, id)) return null;
  const c = cards[id]!;
  return { live: c.place !== "discarded", source: c.source, person: c.person !== undefined, marking: c.marking };
};

/**
 * Code's part of a product with sections: the `sources` section built from the cards `recorded` and the product cite (one given is replaced), the sections in the declared order and `sections_omitted` derived.
 * Returns a new product; whether it holds to the rule is productSectionsProblem's.
 */
export function withSections<P extends { sections?: ProductSection[]; sections_omitted?: string[] }>(product: P, decl: SectionsDecl, given: readonly ProductSection[], recorded: readonly string[], card: SectionsCtx["card"]): P {
  const mine = given.filter((s) => s.id !== SOURCES_SECTION);
  const { sections: _was, sections_omitted: _omitted, ...rest } = product;
  const cited = sourcesCited({ ...rest, sections: mine }, recorded);
  const sources = decl.required.includes(SOURCES_SECTION) ? sourcesSection(cited, card) : null;
  const sections = orderSections(decl, sources === null ? mine : [...mine, sources]);
  const omitted = omittedSections(decl, sections);
  return { ...rest, sections, ...(omitted.length === 0 ? {} : { sections_omitted: omitted }) } as P;
}
