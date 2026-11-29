import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { addDocument, addStatement, MAX_ABOUT, MAX_DETAIL, MAX_DOCUMENT_PARTS, MAX_STATEMENT, PersonRefused, personCard, splitDocument } from "../../src/pipeline/person";
import { aboutProblem } from "../../src/modules/about";
import { agent, fixture, person } from "../helpers/tools-fixture";
import type { Fixture } from "../helpers/tools-fixture";

let f: Fixture;
beforeEach(() => { f = fixture(); });
afterEach(() => {
  try { expect(f.s.state.skipped).toEqual([]); } finally { f.close(); }
});

const TV = "The device at 192.0.2.17 is the meeting-room TV.";
const base = { actor: person, statement: TV, basis: "did" as const, detail: "I installed it", about: [{ type: "address", value: "192.0.2.17" }], marking: null };
const refusal = (fn: () => unknown): string => {
  try { fn(); } catch (e) {
    expect(e).toBeInstanceOf(PersonRefused);
    return (e as Error).message;
  }
  throw new Error("not refused");
};

test("addStatement records one card.created in the person's name: a note with no rows, the case's marking, and how they know", () => {
  const before = f.s.entries().length;
  const id = addStatement(f.s, f.sample.deps, base);
  const written = f.s.entries().slice(before);
  expect(written.map((e) => e.type)).toEqual(["card.created"]);
  expect(written[0]!.actor).toEqual(person);
  expect(f.s.state.cards[id]).toMatchObject({
    kind: "note", made_by: "human", title: "Statement: The device at 192.0.2.17 is the meeting-room TV.", body: TV, row_count: 0, query: null, source: null,
    marking: "TLP:GREEN", why: "did it myself: I installed it", place: "incoming",
    person: { basis: "did", detail: "I installed it", about: [{ type: "address", value: "192.0.2.17" }], answers: null },
  });
  expect(f.s.state.cards[id]!.rows).toEqual([]);
  expect(f.s.state.incoming).toContain(id);
});

test("a title is the statement's first 80 characters on one line", () => {
  const long = `First line\nsecond   line ${"x".repeat(100)}`;
  const id = addStatement(f.s, f.sample.deps, { ...base, statement: long });
  const title = f.s.state.cards[id]!.title;
  expect(title).toBe(`Statement: ${`First line second line ${"x".repeat(100)}`.slice(0, 80)}`);
  expect(title.includes("\n")).toBe(false);
  expect(f.s.state.cards[id]!.body).toBe(long);
  // with no detail, why is how they know alone
  const plain = addStatement(f.s, f.sample.deps, { ...base, basis: "told", detail: "" });
  expect(f.s.state.cards[plain]!.why).toBe("was told");
});

test("a stricter marking is taken; one below the case's is refused", () => {
  const id = addStatement(f.s, f.sample.deps, { ...base, marking: "TLP:AMBER" });
  expect(f.s.state.cards[id]!.marking).toBe("TLP:AMBER");
  const n = f.s.entries().length;
  expect(refusal(() => addStatement(f.s, f.sample.deps, { ...base, marking: "TLP:CLEAR" }))).toBe("a statement cannot be marked below the case's TLP:GREEN");
  expect(f.s.entries().length).toBe(n);
});

test("an empty statement, one past 4000 characters, an unknown type and a value that is not of its type are refused, and nothing is written", () => {
  const n = f.s.entries().length;
  const deps = f.sample.deps;
  expect(refusal(() => addStatement(f.s, deps, { ...base, statement: "  \n " }))).toBe("a statement needs text");
  expect(refusal(() => addStatement(f.s, deps, { ...base, statement: "x".repeat(MAX_STATEMENT + 1) }))).toBe("a statement is at most 4000 characters");
  expect(refusal(() => addStatement(f.s, deps, { ...base, detail: "x".repeat(MAX_DETAIL + 1) }))).toBe("how they know is at most 500 characters");
  expect(refusal(() => addStatement(f.s, deps, { ...base, about: [{ type: "colour", value: "red" }] }))).toBe("there is no type colour");
  expect(refusal(() => addStatement(f.s, deps, { ...base, about: [{ type: "address", value: "not-an-address" }] }))).toBe("not-an-address is not of the type address");
  const many = Array.from({ length: MAX_ABOUT + 1 }, (_, i) => ({ type: "address", value: `192.0.2.${i}` }));
  expect(refusal(() => addStatement(f.s, deps, { ...base, about: many }))).toBe("at most 20 values");
  expect(f.s.entries().length).toBe(n);
  // the full length is allowed
  addStatement(f.s, deps, { ...base, statement: "x".repeat(MAX_STATEMENT) });
});

test("only a person may add a statement", () => {
  const n = f.s.entries().length;
  expect(refusal(() => addStatement(f.s, f.sample.deps, { ...base, actor: agent }))).toBe("only a person may add a statement");
  expect(f.s.entries().length).toBe(n);
});

test("aboutProblem is null for values the root knows", () => {
  expect(aboutProblem(f.sample.deps.registry, f.sample.deps.observables, [{ type: "address", value: "192.0.2.17" }])).toBeNull();
  expect(aboutProblem(f.sample.deps.registry, f.sample.deps.observables, [])).toBeNull();
});

test("personCard is pure: the same input gives the same card, with a fresh about list", () => {
  const about = [{ type: "address", value: "192.0.2.17" }];
  const input = { title: "Statement: x", statement: "x", basis: "saw" as const, detail: "", about, answers: "ask-1", marking: "TLP:GREEN" as const };
  const a = personCard("c9", input);
  expect(a).toEqual(personCard("c9", input));
  expect(a.person!.about).not.toBe(about);
  expect(a).toMatchObject({ id: "c9", why: "saw it myself", person: { basis: "saw", detail: "", answers: "ask-1" } });
});

// Documents as statements (slice 17): a package given by the person, part by part, each naming the document, version and hash.
const hex = (t: string): string => createHash("sha256").update(t, "utf8").digest("hex");
const para = (ch: string, n: number): string => ch.repeat(n);
const ONE = `# One\n\n${para("a", 2100)}`;
const TWO_P1 = `## Two\n\n${para("b", 3000)}`;
const TWO_P2 = para("c", 2400);
const THREE = `# Three\n\n${para("d", 1500)}`;
const DOC = `${ONE}\n\n${TWO_P1}\n\n${TWO_P2}\n\n${THREE}\n`;
const docInput = { actor: person, name: "ATO package", version: "v1.2", text: DOC, marking: null };

test("splitDocument cuts at headings, then at blank lines, then hard at 4000 characters; no part is past 4000", () => {
  expect(DOC.length).toBeGreaterThan(9000);
  expect(splitDocument(DOC)).toEqual([ONE, TWO_P1, TWO_P2, THREE]);
  // a heading that fits keeps its section whole
  expect(splitDocument("intro\n\n# A\nx\n\ny\n# B\nz")).toEqual(["intro", "# A\nx\n\ny", "# B\nz"]);
  // one paragraph past the limit is cut hard
  const long = para("e", 9000);
  expect(splitDocument(long)).toEqual([para("e", 4000), para("e", 4000), para("e", 1000)]);
  for (const part of splitDocument(`${DOC}\n${long}`)) expect(part.length).toBeLessThanOrEqual(MAX_STATEMENT);
  // a hard cut never splits a surrogate pair
  const emoji = `${"x".repeat(3999)}\u{1F600}tail`;
  expect(splitDocument(emoji)).toEqual(["x".repeat(3999), "\u{1F600}tail"]);
});

test("addDocument writes one card per part in one commit, the person's, basis told, the detail naming the document, version, part and the whole text's sha256", () => {
  const before = f.s.entries().length;
  const ids = addDocument(f.s, f.sample.deps, docInput);
  const written = f.s.entries().slice(before);
  expect(written.map((e) => e.type)).toEqual(["card.created", "card.created", "card.created", "card.created"]);
  expect(new Set(written.map((e) => e.seq)).size).toBe(4);
  expect(new Set(written.map((e) => e.ts)).size).toBe(1);
  for (const e of written) expect(e.actor).toEqual(person);
  const sha = hex(DOC);
  const parts = [ONE, TWO_P1, TWO_P2, THREE];
  expect(ids.length).toBe(4);
  ids.forEach((id, i) => {
    const detail = `document ATO package v1.2 part ${i + 1} of 4, sha256 ${sha}`;
    expect(f.s.state.cards[id]).toMatchObject({
      kind: "note", made_by: "human", body: parts[i], marking: "TLP:GREEN", place: "incoming", title: `Document: ATO package v1.2, part ${i + 1} of 4`,
      why: `was told: ${detail}`, person: { basis: "told", detail, about: [], answers: null },
    });
  });
});

test("a 33-part document is refused and nothing is written; 32 parts are allowed", () => {
  const sections = (n: number): string => Array.from({ length: n }, (_, i) => `# S${i}\n${para("x", 3990)}`).join("\n");
  const n = f.s.entries().length;
  expect(MAX_DOCUMENT_PARTS).toBe(32);
  expect(refusal(() => addDocument(f.s, f.sample.deps, { ...docInput, text: sections(33) }))).toBe("a document is at most 32 parts of 4000 characters; this one is 33");
  expect(f.s.entries().length).toBe(n);
  expect(addDocument(f.s, f.sample.deps, { ...docInput, text: sections(32) }).length).toBe(32);
});

test("a document from a non-person, marked below the case, with no text, or with a bad name or version is refused, and nothing is written", () => {
  const n = f.s.entries().length;
  const deps = f.sample.deps;
  expect(refusal(() => addDocument(f.s, deps, { ...docInput, actor: agent }))).toBe("only a person may add a statement");
  expect(refusal(() => addDocument(f.s, deps, { ...docInput, marking: "TLP:CLEAR" }))).toBe("a statement cannot be marked below the case's TLP:GREEN");
  expect(refusal(() => addDocument(f.s, deps, { ...docInput, text: " \n\n " }))).toBe("a document needs text");
  expect(refusal(() => addDocument(f.s, deps, { ...docInput, name: "" }))).toBe("a document's name is one line of 1 to 120 characters");
  expect(refusal(() => addDocument(f.s, deps, { ...docInput, name: "a\nb" }))).toBe("a document's name is one line of 1 to 120 characters");
  expect(refusal(() => addDocument(f.s, deps, { ...docInput, name: "x".repeat(121) }))).toBe("a document's name is one line of 1 to 120 characters");
  expect(refusal(() => addDocument(f.s, deps, { ...docInput, version: "v\u00071" }))).toBe("a document's version is one line of 1 to 120 characters");
  expect(f.s.entries().length).toBe(n);
  // a stricter marking is taken by every part
  const ids = addDocument(f.s, deps, { ...docInput, marking: "TLP:AMBER" });
  expect(ids.every((id) => f.s.state.cards[id]!.marking === "TLP:AMBER")).toBe(true);
});

test("a secret value in the document is redacted before it is split and hashed, so the hash is of the text as written", () => {
  const secret = "hunter2-very-secret";
  const deps = { ...f.sample.deps, secrets: () => [secret] };
  const ids = addDocument(f.s, deps, { ...docInput, text: `# Creds\nthe password is ${secret}` });
  const card = f.s.state.cards[ids[0]!]!;
  expect(card.body).toBe("# Creds\nthe password is [redacted secret]");
  expect(card.person!.detail).toBe(`document ATO package v1.2 part 1 of 1, sha256 ${hex("# Creds\nthe password is [redacted secret]")}`);
});
