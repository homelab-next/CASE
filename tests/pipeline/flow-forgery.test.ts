// CTI flow, task 1: verify holds every send-back and every budget to the BOUND loop version's lock. Each lie below is a ledger the chain accepts (the hashes are the ledger's own
// and recompute), so only the flow check can name it: an edge the loop does not declare, a send-back past the cap of the bound version, past the constant 3 when the version has no
// flow, a count carried over from another case, a cap written into an entry (ignored: caps come from the lock), and a budget set by a stage's actor.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { Ledger } from "../../src/core/ledger";
import { verifyCase, verifyFlow } from "../../src/core/verify";
import { scratchDir } from "../helpers/scratch";

const sys = { kind: "system", id: "engine" } as const;
const person = { kind: "human", id: "analyst" } as const;
const agent = { kind: "agent", id: "researcher", stage: "research", profile: "investigation", model: "m", effort: null, where: "machine" } as const;
const def = (id: string, gate: string | null = null) => ({ id, title: id, phase: null, runs: "script", gate, reviews: false, model: null });
const STAGES = ["frame", "plan", "research", "assemble", "checks", "evaluate", "challenge"].map((id) => def(id)).concat([def("publish", "publish")]);
const EDGES = { "research>plan": "replans", "assemble>research": "senior_data_requests", "challenge>research": "adversarial_routebacks", "challenge>assemble": "adversarial_routebacks", "checks>assemble": null, "publish>assemble": null };
const FLOW = (caps: Record<string, number>) => ({ caps, edges: EDGES });

let tmp: string;
let n = 0;
beforeAll(() => { tmp = scratchDir("flow-forgery-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

type Item = { type: string; payload: unknown; actor?: unknown };
const back = (edge: string, count: number, extra: Record<string, unknown> = {}, actor: unknown = sys): Item => {
  const [from, to] = edge.split(">");
  return { type: "stage.sent_back", actor, payload: { from, to, reason: "r", count, ...extra } };
};

function make(entries: Item[], flow: unknown | null, opts: { unmarked?: boolean; marked?: boolean } = {}): string {
  const { unmarked = false, marked = false } = opts;
  const caseId = "CASE-1";
  n += 1;
  const dir = join(tmp, `r${n}`, caseId);
  mkdirSync(dir, { recursive: true });
  const blobs = new BlobStore(join(dir, "blobs"));
  let tick = 0;
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), caseId, { now: () => new Date(Date.UTC(2026, 9, 1, 0, 0, tick++)).toISOString() });
  const lock = blobs.put(JSON.stringify({ loop: "cti", items: [], ...(flow === null ? {} : { flow }) }), "application/json");
  ledger.append({ type: "case.created", payload: { id: caseId, title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" }, actor: sys } as never);
  ledger.append({ type: "loop.bound", payload: { loop: "cti", version: 1, hash: "b".repeat(64), lock }, actor: sys } as never);
  ledger.append({ type: "run.started", payload: { run: "run-1", pipeline: "cti", pipeline_hash: "b".repeat(64), stages: STAGES, ...(flow === null || unmarked ? {} : { flow: true }), ...(flow === null && marked ? { flow: true } : {}) }, actor: sys } as never);
  for (const e of entries) ledger.append({ actor: sys, ...e } as never);
  ledger.close();
  return dir;
}
const problems = (dir: string): string[] => verifyFlow(dir).problems;

test("an honest case: send-backs inside the caps of the bound version verify, and the chain is intact", () => {
  const dir = make([back("research>plan", 1), back("research>plan", 2), back("checks>assemble", 1)], FLOW({ replans: 2, total_backedges: 6 }));
  expect(verifyCase(dir).ok).toBe(true);
  expect(verifyFlow(dir)).toEqual({ ok: true, checked: true, problems: [] });
});

test("an edge the bound loop does not declare is named", () => {
  const dir = make([back("assemble>frame", 1)], FLOW({ replans: 2 }));
  expect(verifyCase(dir).ok).toBe(true);
  expect(problems(dir)).toEqual(["entry 4: stage.sent_back assemble>frame is an edge the loop this run bound does not declare"]);
});

test("one send-back past the cap of the bound version is named; at the cap it is not", () => {
  const at = make([back("research>plan", 1), back("research>plan", 2)], FLOW({ replans: 2 }));
  expect(problems(at)).toEqual([]);
  const over = make([back("research>plan", 1), back("research>plan", 2), back("research>plan", 3)], FLOW({ replans: 2 }));
  expect(verifyCase(over).ok).toBe(true);
  expect(problems(over)).toEqual(["entry 6: the send-back research>plan is the 3rd on replans, and the loop this run bound caps it at 2"]);
  const total = make([back("research>plan", 1), back("checks>assemble", 1), back("publish>assemble", 1, {}, person), back("assemble>research", 1)], FLOW({ total_backedges: 3 }));
  expect(problems(total)).toEqual(["entry 7: the send-back assemble>research is the 4th of the run, and the loop this run bound caps the run at 3"]);
  const group = make([back("challenge>research", 1), back("challenge>assemble", 1), back("challenge>assemble", 2)], FLOW({ adversarial_routebacks: 2 }));
  expect(problems(group)).toEqual(["entry 6: the send-back challenge>assemble is the 3rd on adversarial_routebacks, and the loop this run bound caps it at 2"]);
});

test("a cap above the constant 3 in the bound version is still held to 3", () => {
  const dir = make([1, 2, 3, 4].map((c) => back("research>plan", c)), FLOW({ replans: 9 }));
  expect(problems(dir)).toEqual(["entry 7: the send-back research>plan is the 4th on replans, and the loop this run bound caps it at 3"]);
});

test("a person's resume at a pause sets the allowance aside, as it does live", () => {
  const dir = make([
    back("research>plan", 1), back("research>plan", 2),
    { type: "run.paused", payload: { reason: "x", hold: { kind: "send_back", edge: "research>plan" } } },
    { type: "run.resumed", actor: person, payload: {} },
    back("research>plan", 3), back("research>plan", 4),
  ], FLOW({ replans: 2 }));
  expect(problems(dir)).toEqual([]);
});

test("a bound version with no flow: the constant 3 per edge applies, and a person's gate send-backs are not held to it", () => {
  const fourth = make([1, 2, 3, 4].map((c) => back("checks>assemble", c)), null);
  expect(verifyCase(fourth).ok).toBe(true);
  expect(problems(fourth)).toEqual(["entry 7: the send-back checks>assemble is the 4th on its edge, and a loop with no flow caps an edge at 3"]);
  const three = make([1, 2, 3].map((c) => back("checks>assemble", c)), null);
  expect(problems(three)).toEqual([]);
  const gate = make([1, 2, 3, 4, 5].map((c) => back("publish>assemble", c, {}, person)), null);
  expect(problems(gate)).toEqual([]);
});

test("entries copied from another case: a count that is not this run's own next number is named", () => {
  const dir = make([back("research>plan", 3)], FLOW({ replans: 3 }));
  expect(verifyCase(dir).ok).toBe(true);
  expect(problems(dir)).toEqual(["entry 4: the send-back research>plan carries the count 3, and this run had 0 before it: a counter is the ledger's, never carried"]);
  const skipped = make([back("research>plan", 1), back("research>plan", 1)], FLOW({ replans: 3 }));
  expect(problems(skipped)).toEqual(["entry 5: the send-back research>plan carries the count 1, and this run had 1 before it: a counter is the ledger's, never carried"]);
});

test("a cap carried by an entry is named, and it does not raise the lock's cap", () => {
  const dir = make([back("research>plan", 1), back("research>plan", 2, { cap: 99 })], FLOW({ replans: 1 }));
  expect(problems(dir)).toEqual([
    'entry 5: stage.sent_back carries "cap"; its keys are from, to, reason and count, and a cap comes from the lock of the version the run bound',
    "entry 5: the send-back research>plan is the 2nd on replans, and the loop this run bound caps it at 1",
  ]);
});

test("a budget.set written by a stage's actor is named; a person's and the engine's are not", () => {
  const forged = make([{ type: "budget.set", actor: agent, payload: { tokens: 999999999 } }], FLOW({ token_budget: 1000 }));
  expect(verifyCase(forged).ok).toBe(true);
  expect(problems(forged)).toEqual(["entry 4: budget.set was written by the agent researcher; only a person or the workbench's engine sets a run's budget"]);
  const persona = make([{ type: "budget.set", actor: { kind: "persona", id: "p", seat: "s" }, payload: { tokens: 5 } }], null);
  expect(problems(persona)).toEqual(["entry 4: budget.set was written by the persona p; only a person or the workbench's engine sets a run's budget"]);
  const honest = make([{ type: "budget.set", actor: sys, payload: { tokens: 1000 } }, { type: "budget.set", actor: person, payload: { tokens: 5000 } }], FLOW({ token_budget: 1000 }));
  expect(problems(honest)).toEqual([]);
  const other = make([{ type: "budget.set", actor: { kind: "system", id: "researcher" }, payload: { tokens: 1 } }], null);
  expect(problems(other)).toEqual(["entry 4: budget.set was written by the system researcher; only a person or the workbench's engine sets a run's budget"]);
});

test("a case with no flow, no send-back and no budget is not checked and prints nothing", () => {
  const dir = make([], null);
  expect(verifyFlow(dir)).toEqual({ ok: true, checked: false, problems: [] });
});

test("run.started must mark the flow the bound lock declares, and mark none it does not", () => {
  const unmarked = make([], FLOW({ replans: 1 }), { unmarked: true });
  expect(problems(unmarked)).toEqual(["entry 3: run.started does not mark the flow the loop it bound declares"]);
  const stray = make([], null, { marked: true });
  expect(problems(stray)).toEqual(["entry 3: run.started marks a flow, and the loop it bound declares none"]);
});
