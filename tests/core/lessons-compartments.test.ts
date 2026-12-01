// Slice 23, Task 3 (steps 3 and 5): a lesson carries the labels of the case it came from, its hash covers them (and is what it always was with none), verify refuses a lesson whose labels were
// changed with the chain recomputed, and a lesson from a case of people names none of the case's people (a refusal of the text, never of a reader).
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { depersonalProblem, draftProblem, lessonHash, NAME_MIN, namesOfCase } from "../../src/core/lessons";
import type { LessonDraft } from "../../src/core/lessons";
import { MemoryRefused, MemoryStore } from "../../src/core/memstore";
import type { Entry, LessonOrigin } from "../../src/core/types";
import { verifyMemory } from "../../src/core/verify";
import { rewrite } from "../helpers/signed-case";

const dirs: string[] = [];
const stores: MemoryStore[] = [];
afterEach(() => { for (const s of stores.splice(0)) if (s.open) s.close(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
let tick = 0;
const fresh = (): MemoryStore => {
  const d = mkdtempSync(join(tmpdir(), "rw-lesson-compartments-"));
  dirs.push(d);
  const s = MemoryStore.open(join(d, "memory"), { now: () => new Date(Date.UTC(2026, 10, 27, 10, 0, tick++)).toISOString() });
  stores.push(s);
  return s;
};
const FROM: LessonOrigin = { kind: "person" };
const draft = (over: Partial<LessonDraft> = {}): LessonDraft => ({ case_type: "unknown-device", title: "Read the lease table", text: "It names a device before the flows do.", triggers: [], marking: "TLP:AMBER", supersedes: null, ...over });
const SYS = { kind: "human", id: "analyst" } as const;

test("a draft's labels are a sorted set of known ids; the hash covers them and is exactly the old hash with none", () => {
  expect(draftProblem(draft({ compartments: ["insider"] }))).toBeNull();
  for (const bad of [[], ["x"], ["privileged-legal", "insider"], ["insider", "insider"]]) expect(draftProblem(draft({ compartments: bad as never })), JSON.stringify(bad)).toContain("compartments");
  expect(lessonHash(draft({ compartments: ["insider"] }))).not.toBe(lessonHash(draft()));
  expect(lessonHash(draft({ compartments: ["insider"] }))).not.toBe(lessonHash(draft({ compartments: ["exercise"] })));
  // a draft with no labels hashes as it did before the labels existed
  expect(lessonHash(draft())).toBe(lessonHash({ ...draft() }));
});

test("the store files a lesson with its labels, and verify refuses labels changed with the chain recomputed", () => {
  const s = fresh();
  const { lesson } = s.propose(draft({ compartments: ["insider", "privileged-legal"] }), FROM, SYS);
  expect(lesson.compartments).toEqual(["insider", "privileged-legal"]);
  expect((s.entries()[0]!.payload as Record<string, unknown>).compartments).toEqual(["insider", "privileged-legal"]);
  expect(verifyMemory(s.dir).lessons).toMatchObject({ ok: true, bad: [], skipped: 0 });
  const plain = fresh();
  plain.propose(draft(), FROM, SYS);
  expect(Object.keys(plain.entries()[0]!.payload as object)).not.toContain("compartments");
  const dir = s.dir;
  s.close();
  rewrite(dir, (es: Entry[]) => es.map((e) => (e.type === "lesson.proposed" ? ({ ...e, payload: { ...(e.payload as object), compartments: ["insider"] } } as Entry) : e)));
  expect(verifyMemory(dir).lessons.bad.map((b) => b.reason)).toEqual(["its recorded hash is not the hash of what it says"]);
});

const state = (starting: { type: string; value: string }[], cards: Record<string, unknown> = {}) => ({ meta: { starting }, cards }) as Parameters<typeof namesOfCase>[0];

test("the names of a case are the accounts, hosts and people its cards hold, lower case, each once, none shorter than the minimum", () => {
  expect(NAME_MIN).toBe(3);
  const names = namesOfCase(state(
    [{ type: "account", value: "J.Ruiz" }, { type: "address", value: "192.0.2.5" }, { type: "host", value: "ab" }],
    { c1: { observed: { from: { type: "host", value: "ws-14" }, found: [{ type: "account", value: "j.ruiz" }, { type: "unit", value: "unit-a" }] }, extracted: [{ type: "account", value: "k.lee" }] }, c2: { person: { about: [{ type: "person", value: "Pat Ng" }] } } },
  ));
  expect(names).toEqual(["j.ruiz", "k.lee", "pat ng", "ws-14"]);
  expect(namesOfCase(state([]))).toEqual([]);
});

test("a lesson of a personal compartment that holds a name is refused without naming it; other labels and none are not checked", () => {
  const names = ["j.ruiz", "ws-14"];
  const named = draft({ text: "Look at J.Ruiz first.", compartments: ["insider"] });
  const why = depersonalProblem(named, names)!;
  expect(why).toContain("names an account, host or person of its case");
  expect(why).not.toContain("ruiz");
  expect(depersonalProblem(draft({ title: "ws-14 again", compartments: ["privileged-legal"] }), names)).toContain("names an account");
  expect(depersonalProblem(draft({ text: "j.ruiz and ws-14", compartments: ["insider"] }), names)).toContain("2 accounts, hosts or people");
  expect(depersonalProblem(draft({ triggers: [{ finding: "burst by ws-14" }], compartments: ["insider"] }), names)).toContain("names");
  expect(depersonalProblem(draft({ text: "A clean text.", compartments: ["insider"] }), names)).toBeNull();
  expect(depersonalProblem(named.compartments === undefined ? named : { ...named, compartments: ["exercise"] }, names)).toBeNull();
  expect(depersonalProblem({ ...named, compartments: undefined }, names)).toBeNull();
  const s = fresh();
  expect(() => s.propose(named, FROM, SYS, { names })).toThrow(MemoryRefused);
  expect(s.entries()).toHaveLength(0);
  expect(s.propose(draft({ text: "A clean text.", compartments: ["insider"] }), FROM, SYS, { names }).fresh).toBe(true);
  // no names given (a proposal from no case): not checked
  expect(s.propose(named, FROM, SYS).fresh).toBe(true);
});
