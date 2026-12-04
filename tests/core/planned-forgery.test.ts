// verify recomputes planned research from the ledger: each lie below is a ledger whose chain and blobs verify (the entries are appended again, so every hash is the ledger's own), so only the planned check can name it.
// The honest ledgers are real runs on the synthetic sample.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { BlobStore } from "../../src/core/blobs";
import { Ledger } from "../../src/core/ledger";
import { entriesOf, plannedLines, verifyCase, verifyPlanned } from "../../src/core/verify";
import { fanPlan, PLANNED_FLOW, runPlanned } from "../helpers/planned-rig";
import { scratchDir } from "../helpers/scratch";

type E = { seq: number; ts: string; case: string; actor: unknown; type: string; payload: any; cause: number | null; run: string | null; stage: string | null; job: string | null };

let tmp: string;
let n = 0;
let honest: string;
let fan: string;
let plain: string;
const keep = async (opts: Parameters<typeof runPlanned>[0], name: string): Promise<string> => {
  const rig = await runPlanned(opts);
  const dir = join(tmp, name, basename(rig.s.dir));
  cpSync(rig.s.dir, dir, { recursive: true });
  rig.close();
  return dir;
};
beforeAll(async () => {
  tmp = scratchDir("planned-forgery-");
  honest = await keep({}, "honest");
  fan = await keep({ plan: fanPlan("www.example.com") }, "fan");
  plain = await keep({ flow: { caps: { token_budget: PLANNED_FLOW.caps.token_budget } } }, "plain");
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

/** The case again with its entries changed by `change`, appended to a new ledger: causes follow the entries they named. */
function forge(from: string, change: (entries: E[], blobs: BlobStore) => E[]): string {
  const dir = join(tmp, `f${++n}`, basename(from));
  mkdirSync(dir, { recursive: true });
  cpSync(join(from, "blobs"), join(dir, "blobs"), { recursive: true });
  const was = entriesOf(join(from, "ledger.sqlite")) as unknown as E[];
  const entries = change(structuredClone(was), new BlobStore(join(dir, "blobs")));
  let i = 0;
  const ledger = Ledger.open(join(dir, "ledger.sqlite"), was[0]!.case, { now: () => entries[i++]!.ts });
  const seqs = new Map<number, number>();
  for (const [at, e] of entries.entries()) {
    seqs.set(e.seq, seqs.get(e.seq) ?? at + 1);
    ledger.append({ type: e.type, payload: e.payload, actor: e.actor, cause: e.cause === null ? null : seqs.get(e.cause) ?? null, run: e.run, stage: e.stage, job: e.job } as never);
  }
  ledger.close();
  return dir;
}
const problems = (dir: string): string[] => {
  expect(verifyCase(dir).ok, "the forged chain itself verifies").toBe(true);
  return verifyPlanned(dir).problems;
};
const finishedOf = (es: E[], step: string): E => es.find((e) => e.type === "step.finished" && e.payload.step === step)!;
const issuedOf = (es: E[], step: string): E => es.find((e) => e.type === "query.issued" && e.payload.step === step)!;
const named = (found: string[], what: RegExp): void => { expect(found.join("\n")).toMatch(what); };

test("the honest ledgers verify, appended again unchanged too; a run with no planned research is not checked", () => {
  for (const dir of [honest, fan]) expect(verifyPlanned(forge(dir, (es) => es))).toEqual({ ok: true, checked: true, problems: [] });
  expect(verifyPlanned(plain)).toEqual({ ok: true, checked: false, problems: [] });
});

test("a code-run query beyond what the step recorded is extra", () => {
  const dir = forge(honest, (es) => {
    const at = es.findIndex((e) => e === issuedOf(es, "s2"));
    const extra = structuredClone(es[at]!);
    extra.seq = 10_000; extra.payload.query = "query-99"; extra.payload.bound.value = "ws-12.example.net";
    es.splice(at, 0, extra);
    return es;
  });
  named(problems(dir), /query-99: .*step s2.*not .*(derived|of its values|recorded)/);
});

test("a code-run query of a step the accepted plan does not hold is extra", () => {
  const dir = forge(honest, (es) => { issuedOf(es, "s2").payload.step = "s9"; return es; });
  named(problems(dir), /s9, which is not an accepted step of the accepted plan/);
});

test("a code-run query on another pivot, another window or another value than the step's is named", () => {
  named(problems(forge(honest, (es) => { issuedOf(es, "s1").payload.pivot = "address_to_asset_by_lease"; return es; })), /address_to_asset_by_lease.*address_to_asset/);
  named(problems(forge(honest, (es) => { issuedOf(es, "s2").payload.window = { from: "2026-01-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" }; return es; })), /window/);
  named(problems(forge(honest, (es) => { issuedOf(es, "s1").payload.bound.value = "192.0.2.18"; return es; })), /192\.0\.2\.18/);
});

test("a value the earlier hop did not return cannot be claimed as followed", () => {
  const dir = forge(honest, (es) => {
    finishedOf(es, "s2").payload.planned.lookups[0].value = "ws-12.example.net";
    issuedOf(es, "s2").payload.bound.value = "ws-12.example.net";
    return es;
  });
  named(problems(dir), /ws-12\.example\.net.*not .*step s1/);
});

test("a step's given value cannot be swapped", () => {
  const dir = forge(honest, (es) => {
    finishedOf(es, "s1").payload.planned.lookups[0].value = "192.0.2.18";
    issuedOf(es, "s1").payload.bound.value = "192.0.2.18";
    return es;
  });
  named(problems(dir), /s1.*192\.0\.2\.18/);
});

test("a lookup left out of a fan-out is missing, and a truncation below the cap is not allowed", () => {
  const dropped = forge(fan, (es) => { finishedOf(es, "s2").payload.planned.lookups.splice(1, 1); return es; });
  named(problems(dropped), /s2.*(values|recorded)/);
  const short = forge(fan, (es) => {
    const p = finishedOf(es, "s2").payload.planned;
    p.lookups.splice(4, 1); p.left += 1;
    return es;
  });
  named(problems(short), /s2.*left .*under the cap|s2.*fewer than the cap/);
  named(problems(forge(fan, (es) => { finishedOf(es, "s2").payload.planned.left = 0; return es; })), /s2.*left|s2.*values/);
});

test("a value claimed unrun with nothing to follow, when the earlier hop returned some, is named", () => {
  const dir = forge(honest, (es) => {
    const p = finishedOf(es, "s2").payload;
    p.outcome = "blocked"; p.cards = []; p.planned.lookups = []; p.planned.unrun = "no-values";
    return es.filter((e) => !(e.type === "query.issued" && e.payload.step === "s2"));
  });
  named(problems(dir), /s2.*returned/);
});

test("an accepted step the research stage finished without is missing", () => {
  const dir = forge(honest, (es) => es.filter((e) => !((e.type === "step.finished" || e.type === "step.started") && e.payload.step === "s3")));
  named(problems(dir), /s3.*(never run|missing|no record)/);
  const bare = forge(honest, (es) => { delete finishedOf(es, "s1").payload.planned; return es; });
  named(problems(bare), /s1.*no record/);
});

test("a listed lookup whose query does not carry the plan's mark is named, and so is a step lookup sent unmarked", () => {
  const dir = forge(honest, (es) => { delete issuedOf(es, "s2").payload.planned; return es; });
  named(problems(dir), /s2.*(mark|run by code)/);
});

test("a lookup listed as run with no query behind it is named", () => {
  const dir = forge(honest, (es) => { finishedOf(es, "s1").payload.planned.lookups[0].query = "query-77"; return es; });
  named(problems(dir), /s1.*query-77/);
});

test("a code-run query or record in a loop that did not opt in is flagged", () => {
  const mark = forge(plain, (es) => { issuedOf(es, "s1").payload.planned = { plan: "plan-1" }; return es; });
  named(problems(mark), /did not (opt in|declare)/);
  const record = forge(plain, (es) => { finishedOf(es, "s1").payload.planned = { plan: "plan-1", from: null, lookups: [], skipped: 0, left: 0, unrun: "refused" }; return es; });
  named(problems(record), /did not (opt in|declare)/);
  // the same honest planned run under a lock that never declared it
  const lock = forge(honest, (es, blobs) => {
    const bound = es.find((e) => e.type === "loop.bound")!;
    const doc = JSON.parse(blobs.text(bound.payload.lock.blob));
    delete doc.flow.research;
    bound.payload.lock = blobs.put(JSON.stringify(doc), "application/json");
    return es;
  });
  named(verifyPlanned(lock).problems, /did not (opt in|declare)/);
  expect(plannedLines(verifyPlanned(lock))[0]).toStartWith("planned research: BROKEN");
});

test("a mark naming another plan than the accepted one is named", () => {
  named(problems(forge(honest, (es) => { issuedOf(es, "s1").payload.planned = { plan: "plan-7" }; return es; })), /plan-7/);
});

test("a card followed is judged as it was when the step started: discarded before is named, discarded while the step ran is not", () => {
  const discardAt = (before: "step.started" | "step.finished") => forge(honest, (es) => {
    const card = finishedOf(es, "s1").payload.cards[0];
    const at = es.findIndex((e) => e.type === before && e.payload.step === "s2");
    es.splice(at, 0, { ...structuredClone(es[at]!), seq: 20_000, type: "card.discarded", payload: { card }, actor: { kind: "human", id: "analyst" }, cause: null });
    return es;
  });
  expect(problems(discardAt("step.finished"))).toEqual([]);
  named(problems(discardAt("step.started")), /s2: it follows card .*discarded/);
});

/** The case under a lock whose plan-wide caps are changed. */
const capped = (from: string, caps: Record<string, number | undefined>): string => forge(from, (es, blobs) => {
  const bound = es.find((e) => e.type === "loop.bound")!;
  const doc = JSON.parse(blobs.text(bound.payload.lock.blob));
  doc.flow.caps = { ...doc.flow.caps, ...caps };
  bound.payload.lock = blobs.put(JSON.stringify(doc), "application/json");
  return es;
});

test("a ledger at the plan-wide caps verifies; one lookup or one sub-goal over is named", () => {
  const es = entriesOf(join(honest, "ledger.sqlite")) as unknown as E[];
  const lookups = es.reduce((n, e) => n + (e.type === "step.finished" ? e.payload.planned.lookups.length : 0), 0);
  expect(lookups).toBe(3);
  expect(verifyPlanned(capped(honest, { planned_lookups: 3, plan_subgoals: 2 })).problems).toEqual([]);
  named(verifyPlanned(capped(honest, { planned_lookups: 2 })).problems, /3 lookups, over the cap of 2 a plan/);
  named(verifyPlanned(capped(honest, { plan_subgoals: 1 })).problems, /plan-1 has 2 sub-goals, over the cap of 1/);
  named(verifyPlanned(capped(honest, { planned_lookups: undefined })).problems, /names no cap/);
});
