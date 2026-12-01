// Slice 23, Task 3 (step 3): compartment labels. The list is PATH's; a list is a sorted set of one to four known ids (at and one over the cap); the fold keeps a good list on a case, a card, a
// link and a handoff and skips an entry whose list is bad; a product's envelope defines it; a loop file may declare its default; a source's labels reach its cards; and a case and its labels are
// written exactly as before when there are none. LABELS only: nothing here refuses a read.
import { labelsOfOutput } from "../../src/core/compartments";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMPARTMENTS as PATH_COMPARTMENTS, compartmentProblem as pathProblem, MAX_COMPARTMENTS as PATH_MAX } from "pivot/catalogue/compartments";
import { COMPARTMENTS, compartmentsProblem, isCompartments, lacking, MAX_COMPARTMENTS, unionCompartments, withCompartments } from "../../src/core/compartments";
import { RESERVED_ENVELOPE, envelopeProblem } from "../../src/core/envelope";
import { fold } from "../../src/core/state";
import type { Entry, Product } from "../../src/core/types";
import { EntryBuilder, card } from "../helpers/entries";
import { scratchDir } from "../helpers/scratch";
import { loadRegistry } from "../../src/modules/registry-record";
import { parseLoop } from "../../src/pipeline/loops";
import type { LoadedManifest } from "../../src/modules/manifests";

const CASE = { id: "case-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" as const };
const base: Product = { objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "" };

test("the list is PATH's, in PATH's order, and the cap is PATH's", () => {
  expect([...COMPARTMENTS]).toEqual([...PATH_COMPARTMENTS]);
  expect(MAX_COMPARTMENTS).toBe(PATH_MAX);
  for (const x of [[], ["insider"], ["insider", "privileged-legal"], ["exercise", "insider", "privileged-legal"], ["insider", "bogus"], ["insider", "insider"], ["a", "b", "c", "d", "e"], "insider", null]) {
    expect(compartmentsProblem(x) === null, JSON.stringify(x)).toBe(pathProblem(x) === null && (!Array.isArray(x) || x.every((v, i) => i === 0 || (x[i - 1] as string) <= (v as string))));
  }
});

test("a list is a sorted set of one to four known ids: at the cap it is read, one over it is refused", () => {
  expect(compartmentsProblem(["exercise", "insider", "privileged-legal"])).toBeNull();
  expect(isCompartments(["insider"])).toBe(true);
  // the cap is four; only three ids exist, so four is a repeat and five is over
  expect(compartmentsProblem(["exercise", "insider", "insider", "privileged-legal"])).toContain("twice");
  expect(compartmentsProblem(["exercise", "insider", "insider", "privileged-legal", "privileged-legal"])).toContain("more than 4");
  expect(compartmentsProblem([])).toContain("one to 4");
  expect(compartmentsProblem(["privileged-legal", "insider"])).toContain("sorted");
  expect(compartmentsProblem(["secret"])).toContain("not one of");
  expect(compartmentsProblem("insider")).toContain("one to 4");
});

test("union, lacking and withCompartments: sorted, each once, nothing lowered; none is written as nothing", () => {
  expect(unionCompartments(["privileged-legal"], undefined, ["exercise", "privileged-legal"], null)).toEqual(["exercise", "privileged-legal"]);
  expect(unionCompartments()).toEqual([]);
  expect(lacking(["insider"], ["exercise", "insider"])).toEqual(["exercise"]);
  expect(lacking(undefined, undefined)).toEqual([]);
  expect(withCompartments([])).toEqual({});
  expect(withCompartments(["insider"])).toEqual({ compartments: ["insider"] });
});

test("the envelope defines compartments (no longer reserved): a good list passes, a bad one is named", () => {
  expect((RESERVED_ENVELOPE as readonly string[]).includes("compartments")).toBe(false);
  expect(envelopeProblem({ ...base, compartments: ["insider"] })).toBeNull();
  expect(envelopeProblem(base)).toBeNull();
  for (const bad of [[], ["x"], ["privileged-legal", "insider"], "insider", null, ["insider", "insider"]]) expect(envelopeProblem({ ...base, compartments: bad } as unknown as Product), JSON.stringify(bad)).toContain("compartments");
});

const fed = (build: (b: EntryBuilder) => void): ReturnType<typeof fold> => { const b = new EntryBuilder(); build(b); return fold(b.entries); };

test("the fold keeps a good list on a case, a card and a link, and skips each entry whose list is bad", () => {
  const ok = fed((b) => {
    b.add("case.created", { ...CASE, compartments: ["insider"] });
    b.add("card.created", { card: card("c1", { compartments: ["insider", "privileged-legal"] }) });
    b.add("subloop.child", { parent: "CASE-1", run: "run-1", stage: "s", attempt: 1, loop: "l", input_hash: "h", depth: 1, floor: "TLP:AMBER", compartments: ["insider"] });
  });
  expect(ok.skipped).toEqual([]);
  expect(ok.meta?.compartments).toEqual(["insider"]);
  expect(ok.cards.c1!.compartments).toEqual(["insider", "privileged-legal"]);
  expect(ok.loop.parent?.compartments).toEqual(["insider"]);
  for (const bad of [[], ["bogus"], ["privileged-legal", "insider"], ["insider", "insider"], "insider"]) {
    const s = fed((b) => {
      b.add("case.created", { ...CASE, compartments: bad } as never);
    });
    expect(s.meta, JSON.stringify(bad)).toBeNull();
    expect(s.skipped.map((x) => x.type)).toEqual(["case.created"]);
    const c = fed((b) => {
      b.add("case.created", CASE);
      b.add("card.created", { card: card("c1", { compartments: bad as never }) });
    });
    expect(Object.keys(c.cards), JSON.stringify(bad)).toEqual([]);
    expect(c.skipped.map((x) => x.type)).toEqual(["card.created"]);
  }
});

test("a case and a card with no label fold to exactly the state they always did", () => {
  const s = fed((b) => { b.add("case.created", CASE); b.add("card.created", { card: card("c1") }); });
  expect(Object.keys(s.meta!)).not.toContain("compartments");
  expect(Object.keys(s.cards.c1!)).not.toContain("compartments");
});

let tmp: string;
beforeAll(() => { tmp = scratchDir("compartments-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("a source manifest's compartment (PATH's field) is read by the registry, sorted", () => {
  const root = join(tmp, "root");
  mkdirSync(join(root, "sources"), { recursive: true });
  writeFileSync(join(root, "sources", "badge.yaml"), "kind: source\nid: badge-test\ntitle: Badge\nconnector: files\nlocation: ./data\nmarking: TLP:AMBER\nwhere: machine\nconfirmed: true\ncompartment: [insider]\ntables: []\nquality: modelled\n");
  const registry = loadRegistry([{ path: root, trusted: true, credentials: [] }]);
  const s = registry.source("badge-test");
  expect(registry.problems.map((p) => p.error)).toEqual([]);
  expect(s?.compartment).toEqual(["insider"]);
});

const loopBody = (extra: Record<string, unknown>): LoadedManifest => ({
  kind: "loop", id: "lp", title: "Lp", hash: "h".repeat(64), root: "", path: "lp.yaml", dir: "", body: { kind: "loop", id: "lp", title: "Lp", version: 1, profile: "p", entry: "s1", stages: ["s1"], ...extra },
} as unknown as LoadedManifest);

test("a loop file may declare compartments, a sorted set of known ids; the manifest carries it only when declared", () => {
  const ok = parseLoop(loopBody({ compartments: ["insider", "privileged-legal"] }));
  expect(typeof ok).toBe("object");
  expect((ok as { compartments?: string[] }).compartments).toEqual(["insider", "privileged-legal"]);
  expect(Object.keys(parseLoop(loopBody({})) as object)).not.toContain("compartments");
  for (const bad of [[], ["x"], ["privileged-legal", "insider"], ["insider", "insider"], ["exercise", "insider", "privileged-legal", "exercise", "insider"]]) {
    expect(typeof parseLoop(loopBody({ compartments: bad })), JSON.stringify(bad)).toBe("string");
  }
});

export type { Entry };

// ---------- slice 23, task 4a (c): a recorded loop output carries the labels of its value ----------
test("the labels of a loop output's value: a product's own, the union of a list of cards', none for anything else", () => {
  expect(labelsOfOutput({ marking: "TLP:AMBER", compartments: ["insider", "privileged-legal"] })).toEqual(["insider", "privileged-legal"]);
  expect(labelsOfOutput([{ id: "c1", compartments: ["privileged-legal"] }, { id: "c2" }, { id: "c3", compartments: ["exercise", "insider"] }])).toEqual(["exercise", "insider", "privileged-legal"]);
  for (const none of [null, "text", 3, [], {}, { compartments: [] }, { compartments: ["nonsense"] }, { compartments: ["insider", "insider"] }, [{ compartments: "insider" }]]) expect(labelsOfOutput(none), JSON.stringify(none)).toEqual([]);
});
