// A statement by the person: what they know, recorded as a card of theirs in Incoming (slice 8).
import { withCompartments } from "../core/compartments";
import type { Compartment } from "../core/compartments";
import { sha256Hex } from "../core/hash";
import { redactSecrets } from "../core/redact";
import { Refused } from "../core/refused";
import type { CaseSession } from "../core/session";
import { BASIS_TEXT } from "../core/state";
import { MARKINGS, strictest } from "../core/types";
import type { Actor, Card, Marking, Observable, PersonBasis } from "../core/types";
import { aboutProblem, MAX_ABOUT_VALUES } from "../modules/about";
import type { RunnerDeps } from "../modules/runner";

export class PersonRefused extends Refused {
  constructor(message: string) {
    super(message);
    this.name = "PersonRefused";
  }
}

export const MAX_STATEMENT = 4000;
export const MAX_DETAIL = 500;
export const MAX_ABOUT = MAX_ABOUT_VALUES;
const TITLE_CHARS = 80;

/** A statement's title: its first 80 characters on one line. */
export const statementTitle = (statement: string): string => `Statement: ${statement.replace(/\s+/g, " ").trim().slice(0, TITLE_CHARS)}`;

/** The card a statement becomes. Pure; the id is the caller's. why is BASIS_TEXT[basis], with ": <detail>" when there is one. */
export function personCard(id: string, input: { title: string; statement: string; basis: PersonBasis; detail: string; about: Observable[]; answers: string | null; marking: Marking; compartments?: readonly Compartment[] }): Card {
  return {
    id, title: input.title, body: input.statement, kind: "note", made_by: "human", query: null, columns: [], column_types: [], rows: [], row_count: 0,
    coverage: null, empty: null, marking: input.marking, ...withCompartments(input.compartments ?? []), source: null, step: null, subgoal: null,
    why: input.detail === "" ? BASIS_TEXT[input.basis] : `${BASIS_TEXT[input.basis]}: ${input.detail}`, event_time: null, quality_notes: [],
    person: { basis: input.basis, detail: input.detail, about: input.about.map((o) => ({ type: o.type, value: o.value })), answers: input.answers },
  };
}

/** The checks every statement passes, an answer's included: text, lengths, values the root knows, and a marking no lower than the case's. Returns the marking to write. */
export function checkStatement(session: CaseSession, deps: RunnerDeps, input: { actor: Actor; statement: string; detail: string; about: Observable[]; marking: Marking | null }, floor: Marking[] = []): Marking {
  if (input.actor.kind !== "human") throw new PersonRefused("only a person may add a statement");
  if (input.statement.trim() === "") throw new PersonRefused("a statement needs text");
  if (input.statement.length > MAX_STATEMENT) throw new PersonRefused(`a statement is at most ${MAX_STATEMENT} characters`);
  if (input.detail.length > MAX_DETAIL) throw new PersonRefused(`how they know is at most ${MAX_DETAIL} characters`);
  const problem = aboutProblem(deps.registry, deps.observables, input.about);
  if (problem !== null) throw new PersonRefused(problem);
  const caseMarking = session.state.meta?.marking ?? "TLP:RED";
  if (input.marking !== null && MARKINGS.indexOf(input.marking) < MARKINGS.indexOf(caseMarking)) {
    throw new PersonRefused(`a statement cannot be marked below the case's ${caseMarking}`);
  }
  return strictest(caseMarking, ...floor, ...(input.marking === null ? [] : [input.marking]));
}

/** A person's text as a statement card holds it: each secret value the workbench holds (`deps.secrets`) redacted. */
export const cleanText = (deps: RunnerDeps, text: string): string => (typeof text === "string" ? redactSecrets(text, deps.secrets?.() ?? []) : text);

/** Records what the person knows as a card in Incoming and returns its id. A secret value in the statement or the detail is written redacted. Throws PersonRefused. */
export function addStatement(session: CaseSession, deps: RunnerDeps, given: { actor: Actor; statement: string; basis: PersonBasis; detail: string; about: Observable[]; marking: Marking | null }): string {
  const input = { ...given, statement: cleanText(deps, given.statement), detail: cleanText(deps, given.detail) };
  const marking = checkStatement(session, deps, input);
  const detail = input.detail.trim();
  let id = "";
  session.commit((_s, ids) => {
    id = ids.next("card");
    const card = personCard(id, { title: statementTitle(input.statement), statement: input.statement, basis: input.basis, detail, about: input.about, answers: null, marking, compartments: session.state.meta?.compartments });
    return [{ type: "card.created", actor: input.actor, payload: { card } }];
  });
  return id;
}

// Documents as statements (slice 17): a package the person gives (an authorization package, a risk-exception request, a design document)
// enters the case as their statements, part by part, each naming the document, its version and the whole text's sha256.

export const MAX_DOCUMENT_PARTS = 32;
export const MAX_DOCUMENT_LABEL = 120;

const HEADING = /^#{1,6}[ \t]/gm;
const BLANK_LINE = /\n[ \t]*\r?\n/g;

/** Where a cut at `at` lands without splitting a surrogate pair. */
const safeCut = (text: string, at: number): number => {
  const code = text.charCodeAt(at - 1);
  return code >= 0xd800 && code <= 0xdbff ? at - 1 : at;
};

/**
 * A document's parts, each at most MAX_STATEMENT characters: cut at every Markdown heading, then a section that is too long at the last blank
 * line that keeps the part within the limit, then hard at the limit. Each part is trimmed and blank parts are dropped. Pure; it does not count.
 */
export function splitDocument(text: string): string[] {
  const starts = [0, ...[...text.matchAll(HEADING)].map((m) => m.index!).filter((i) => i > 0), text.length];
  const breaks = [...text.matchAll(BLANK_LINE)].map((m) => m.index! + m[0].length);
  const parts: string[] = [];
  for (let k = 0; k + 1 < starts.length; k++) {
    let pos = starts[k]!;
    const end = starts[k + 1]!;
    while (pos < end) {
      let cut = end;
      if (end - pos > MAX_STATEMENT) {
        const fits = breaks.filter((b) => b > pos && b - pos <= MAX_STATEMENT);
        cut = fits.length > 0 ? fits[fits.length - 1]! : safeCut(text, pos + MAX_STATEMENT);
      }
      const part = text.slice(pos, cut).trim();
      if (part !== "") parts.push(part);
      pos = cut;
    }
  }
  return parts;
}

/** A document's name or version: one line of 1 to 120 characters, with no control character. */
const labelOk = (label: string): boolean =>
  typeof label === "string" && label.trim() !== "" && label.length <= MAX_DOCUMENT_LABEL && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(label);

/**
 * Records a document the person gives as their statements, one card per part, all in one commit, and returns the cards' ids in order. A
 * secret value in the text, name or version is redacted first: the text is split and hashed after redaction, so the sha256 in each detail is
 * of the whole text as the cards hold it (the parts joined back at their cuts), never of a value the workbench does not write. Each part passes
 * checkStatement (a person, its length, a marking no lower than the case's). Throws PersonRefused, before anything is written.
 */
export function addDocument(session: CaseSession, deps: RunnerDeps, given: { actor: Actor; name: string; version: string; text: string; marking: Marking | null }): string[] {
  const name = cleanText(deps, given.name);
  const version = cleanText(deps, given.version);
  const text = cleanText(deps, given.text);
  if (given.actor.kind !== "human") throw new PersonRefused("only a person may add a statement");
  if (!labelOk(name)) throw new PersonRefused(`a document's name is one line of 1 to ${MAX_DOCUMENT_LABEL} characters`);
  if (!labelOk(version)) throw new PersonRefused(`a document's version is one line of 1 to ${MAX_DOCUMENT_LABEL} characters`);
  if (typeof text !== "string" || text.trim() === "") throw new PersonRefused("a document needs text");
  const parts = splitDocument(text);
  if (parts.length > MAX_DOCUMENT_PARTS) {
    throw new PersonRefused(`a document is at most ${MAX_DOCUMENT_PARTS} parts of ${MAX_STATEMENT} characters; this one is ${parts.length}`);
  }
  const sha = sha256Hex(text);
  const n = parts.length;
  const planned = parts.map((statement, i) => {
    const detail = `document ${name.trim()} ${version.trim()} part ${i + 1} of ${n}, sha256 ${sha}`;
    const marking = checkStatement(session, deps, { actor: given.actor, statement, detail, about: [], marking: given.marking });
    return { statement, detail, marking, title: `Document: ${name.trim()} ${version.trim()}, part ${i + 1} of ${n}` };
  });
  const ids: string[] = [];
  session.commit((_s, next) => planned.map((p) => {
    const id = next.next("card");
    ids.push(id);
    const card = personCard(id, { title: p.title, statement: p.statement, basis: "told", detail: p.detail, about: [], answers: null, marking: p.marking, compartments: session.state.meta?.compartments });
    return { type: "card.created", actor: given.actor, payload: { card } };
  }));
  return ids;
}
