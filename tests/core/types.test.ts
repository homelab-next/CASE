// The entry vocabulary's runtime checks (slice 17, Task 2: the persona actor and the three entries of seats).
import { expect, test } from "bun:test";
import { BLOB_FIELDS, ENTRY_TYPES, isActor, isEntryType } from "../../src/core/types";

test("a persona is an actor with exactly a kind, an id and a seat", () => {
  expect(isActor({ kind: "persona", id: "persona-ao", seat: "ao" })).toBe(true);
  expect(isActor({ kind: "persona", id: "persona-ao", seat: "ao", played_by: "synth-person" })).toBe(false);
  expect(isActor({ kind: "persona", id: "persona-ao" })).toBe(false);
  expect(isActor({ kind: "persona", id: "persona-ao", seat: 3 })).toBe(false);
  expect(isActor({ kind: "persona", id: 1, seat: "ao" })).toBe(false);
  // a person and the workbench stay as they were: a seat makes neither a persona
  expect(isActor({ kind: "human", id: "synth-person" })).toBe(true);
  expect(isActor({ kind: "human", id: "synth-person", seat: "ao" })).toBe(false);
  expect(isActor({ kind: "system", id: "workbench", seat: "ao" })).toBe(false);
});

test("the three entries of seats are entry types, and org.bound's blob is a reference", () => {
  for (const t of ["org.bound", "gate.signed", "decision.recorded"]) expect(isEntryType(t)).toBe(true);
  // slice 24 added four evidence entries after them
  expect(ENTRY_TYPES.slice(-11, -8)).toEqual(["org.bound", "gate.signed", "decision.recorded"]);
  expect(ENTRY_TYPES.slice(-8, -4)).toEqual(["evidence.frozen", "exhibit.registered", "exhibit.verified", "exhibit.transferred"]);
  // and the legal hold's two (the droppable commit), then the CTI flow's loose-ends assessment (task 3) and its publication check (task 5)
  expect(ENTRY_TYPES.slice(-4, -2)).toEqual(["hold.placed", "hold.released"]);
  expect(ENTRY_TYPES.slice(-2)).toEqual(["looseends.assessed", "publish.validated"]);
  expect(BLOB_FIELDS["evidence.frozen"]).toEqual(["blob"]);
  expect(BLOB_FIELDS["org.bound"]).toEqual(["blob"]);
});
