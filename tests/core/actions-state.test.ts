// Slice 25, task 4: the fold of an action's case entries and the shapes it reads. Every payload is exactly its shape (a numeric id, "A-1", a padded id, an unknown kind, an extra key, a hash that is not the request's are
// refused); the fold skips with a reason what the rules refuse (an id out of order, a second sign-off of a seat or by one signer, a second execution, a ninth request); a phase is computed from the ledger's order.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { ACTION_LIMITS, actionPayloadProblem, targetSpellingProblem, targetStateAfter, targetStateBefore } from "../../src/core/actions";
import { fullPayloadProblem, requestHashOf, signHashOf } from "../../src/core/actions-hash";
import { fold, phaseOf } from "../../src/core/state";
import type { Entry } from "../../src/core/types";
import { SimulatorConnector } from "../../src/modules/response/simulator";
import { actionCase, honest, HOST } from "../helpers/action-case";
import { scratchDir } from "../helpers/scratch";

let tmp: string;
beforeAll(() => { tmp = scratchDir("actions-state-"); });
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const HEX = (c: string): string => c.repeat(64);
const REQ = (over: Record<string, unknown> = {}): Record<string, unknown> => { const b = { id: "A-0001", kind: "isolate_host", target: HOST, reason: "contain it", ...over }; return { ...b, request_hash: requestHashOf(b as never) }; };
const person = (id: string) => ({ kind: "human", id });
let seq = 0;
const E = (type: string, payload: unknown, actor: unknown = person("analyst")): Entry => ({ seq: ++seq, ts: `2026-10-02T09:00:${String(seq % 60).padStart(2, "0")}.000Z`, case: "CASE-1", actor, type, payload, cause: null, run: null, stage: null, job: null, prev_hash: "", hash: "" }) as unknown as Entry;
const run = (...es: Entry[]) => { seq = 0; const base: Entry[] = [E("case.created", { id: "CASE-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" })]; return fold([...base, ...es.map((e, i) => ({ ...e, seq: i + 2 }))]); };
const SIGN = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ id: "A-0001", seat: "commander", request_hash: REQ().request_hash, ...over });
const EXEC = (signs: Record<string, unknown>[], over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "A-0001", request_hash: REQ().request_hash as string, sign_hashes: [...signs].sort((a, b) => ((a.seat as string) < (b.seat as string) ? -1 : 1)).map((p) => signHashOf(p)), connector: "simulator", result: "accepted", reason: null,
  before: "reachable", after: "isolated", world: { head: { seq: 1, hash: HEX("a") } }, ...over,
});

test("the shape of each entry is exact: ids, kinds, targets, reasons, hashes, no extra key, no missing key", () => {
  expect(actionPayloadProblem("action.requested", REQ())).toBeNull();
  expect(actionPayloadProblem("action.signed", SIGN())).toBeNull();
  expect(actionPayloadProblem("action.executed", EXEC([SIGN()]))).toBeNull();
  for (const id of [1, "1", "A-1", "a-0001", "A-0001 ", " A-0001", "A-00001", "A-0001\n", "A-１２３４", null, ["A-0001"]]) {
    expect(actionPayloadProblem("action.requested", { ...REQ(), id }), JSON.stringify(id)).toContain("id");
    expect(actionPayloadProblem("action.signed", SIGN({ id })), JSON.stringify(id)).toContain("id");
    expect(actionPayloadProblem("action.executed", EXEC([SIGN()], { id })), JSON.stringify(id)).toContain("id");
  }
  for (const kind of ["ISOLATE_HOST", "isolate_host ", " isolate_host", "isolate-host", "Isolate_Host", "restart_host", "", null, 1]) expect(actionPayloadProblem("action.requested", REQ({ kind })), JSON.stringify(kind)).toContain("kind");
  for (const target of ["HOST-1", "srv-01.example.", "srv-01.example ", " srv-01.example", "192.0.2.10", "2001:db8::1", "corp\\srv-01", "srv-01@corp", "4242", "srv 01", "", "srv-01.exаmple", 5, null, "h".repeat(65)]) expect(actionPayloadProblem("action.requested", REQ({ target })), JSON.stringify(target)).toContain("target");
  for (const reason of ["", " x", "x ", "x".repeat(ACTION_LIMITS.reason_chars + 1), "a\u0000b", 3]) expect(actionPayloadProblem("action.requested", REQ({ reason })), JSON.stringify(reason)).toContain("reason");
  expect(actionPayloadProblem("action.requested", REQ({ reason: "x".repeat(ACTION_LIMITS.reason_chars) }))).toBeNull();
  // a recomputed request hash is a real check: a forger who edits the target and leaves the hash is caught, one who recomputes it passes the shape (the rest of verify catches him)
  expect(fullPayloadProblem("action.requested", { ...REQ(), target: "srv-02.example" })).toContain("request_hash");
  expect(actionPayloadProblem("action.requested", { ...REQ(), request_hash: HEX("A") })).toContain("request_hash");
  expect(fullPayloadProblem("action.requested", REQ())).toBeNull();
  for (const extra of ["note", "value", "host", "account", "simulated"]) expect(actionPayloadProblem("action.requested", { ...REQ(), [extra]: "x" }), extra).toContain(`no "${extra}"`);
  // `value`, `host` and `account` are not spellings of `target`
  const { target: _t, ...noTarget } = REQ();
  for (const alt of ["value", "host", "account"]) expect(actionPayloadProblem("action.requested", { ...noTarget, [alt]: HOST }), alt).not.toBeNull();
  for (const k of Object.keys(REQ())) { const { [k]: _g, ...rest } = REQ(); expect(actionPayloadProblem("action.requested", rest), `missing ${k}`).toContain(`needs "${k}"`); }
  // a sign-off: simulated and played_by together, true exactly
  expect(actionPayloadProblem("action.signed", SIGN({ simulated: true, played_by: "analyst" }))).toBeNull();
  for (const over of [{ simulated: true }, { played_by: "analyst" }, { simulated: "true", played_by: "a" }, { simulated: 1, played_by: "a" }, { simulated: true, played_by: " a" }, { simulated: true, played_by: "" }, { seat: "Commander" }, { seat: "" }, { seat: 5 }]) expect(actionPayloadProblem("action.signed", SIGN(over)), JSON.stringify(over)).not.toBeNull();
  // an execution: the connector is exactly "simulator"; accepted changes the state; refused has a sentence; sign_hashes are 1 to 4 distinct hashes; the world head is a head
  for (const over of [{ connector: "Simulator" }, { connector: "simulator " }, { connector: "lab" }, { result: "ACCEPTED" }, { reason: "x" }, { before: "isolated" }, { after: null }, { before: "Reachable" }, { sign_hashes: [] }, { sign_hashes: [HEX("a"), HEX("a")] }, { sign_hashes: [HEX("a"), HEX("b"), HEX("c"), HEX("d"), HEX("e")] }, { sign_hashes: ["x"] }, { world: { head: { seq: "1", hash: HEX("a") } } }, { world: { head: { seq: 1, hash: HEX("a") }, x: 1 } }, { world: { head: { seq: 0, hash: HEX("a") } } }, { world: { head: { seq: -1, hash: HEX("a") } } }, { world: { seq: 1, hash: HEX("a") } }]) {
    expect(actionPayloadProblem("action.executed", { ...EXEC([SIGN()]), ...over }), JSON.stringify(over)).not.toBeNull();
  }
  expect(actionPayloadProblem("action.executed", { ...EXEC([SIGN()]), result: "refused", reason: "already isolated", before: "isolated", after: "isolated" })).toBeNull();
  expect(actionPayloadProblem("action.executed", { ...EXEC([SIGN()]), result: "refused", reason: null, before: "isolated", after: "isolated" })).not.toBeNull();
  expect(actionPayloadProblem("action.executed", { ...EXEC([SIGN()]), world: { head: { seq: 0, hash: "0".repeat(64) } } })).toBeNull();
});

test("targets are spelled as an inventory spells them: every alias is refused with a sentence", () => {
  expect(targetSpellingProblem("isolate_host", HOST)).toBeNull();
  expect(targetSpellingProblem("disable_account", "alice")).toBeNull();
  expect(targetSpellingProblem("disable_account", "svc-backup_2.a")).toBeNull();
  const hostAliases = ["SRV-01.EXAMPLE", "Srv-01.example", "srv-01.example.", ".srv-01.example", "srv-01..example", "-srv-01", "srv-01-", "192.0.2.10", "[2001:db8::1]", "host:22", "corp\\srv-01", "srv-01@corp.example", "123", " srv-01", "srv-01 ", "sr\tv", "srv_01.example"];
  for (const t of hostAliases) expect(targetSpellingProblem("isolate_host", t), JSON.stringify(t)).not.toBeNull();
  for (const t of ["ALICE", "Alice", "alice ", " alice", "corp\\alice", "alice@corp.example", "alice.", "1001", "198.51.100.7", "al ice", "аlice"]) expect(targetSpellingProblem("disable_account", t), JSON.stringify(t)).not.toBeNull();
});

test("the fold takes an honest request, approvals and execution, and skips with a reason every entry the rules refuse", () => {
  const s0 = SIGN(), s1 = SIGN({ seat: "sysadmin" });
  const ok = run(E("action.requested", REQ()), E("action.signed", s0), E("action.signed", s1, person("colleague")), E("action.executed", EXEC([s0, s1])));
  expect(ok.skipped).toEqual([]);
  expect(ok.actions!.order).toEqual(["A-0001"]);
  expect(ok.actions!.signs["A-0001"]!.map((x) => x.seat)).toEqual(["commander", "sysadmin"]);
  expect(ok.actions!.executed["A-0001"]!.payload.result).toBe("accepted");
  const why = (...es: Entry[]): string[] => run(...es).skipped.map((k) => k.reason);
  expect(why(E("action.requested", REQ(), { kind: "system", id: "engine" }))).toEqual(["an action is requested by a person"]);
  expect(why(E("action.requested", REQ({ id: "A-0002" })))).toEqual(["request A-0002 is not the next request of the case (A-0001)"]);
  expect(why(E("action.requested", REQ()), E("action.requested", REQ()))).toEqual(["request A-0001 is not the next request of the case (A-0002)"]);
  expect(why(E("action.requested", { ...REQ(), extra: 1 }))).toEqual(["malformed action.requested"]);
  expect(why(E("action.signed", SIGN()))).toEqual(["action.signed names A-0001, which was never requested"]);
  expect(why(E("action.requested", REQ()), E("action.signed", SIGN({ request_hash: HEX("c") })))).toEqual(["action.signed is for another request hash than A-0001's"]);
  expect(why(E("action.requested", REQ()), E("action.signed", s0), E("action.signed", s0, person("colleague")))).toEqual(["the commander has signed A-0001 already"]);
  expect(why(E("action.requested", REQ()), E("action.signed", s0), E("action.signed", s1))).toEqual(["one signer cannot sign two seats of an action"]);
  expect(why(E("action.requested", REQ()), E("action.signed", s0, { kind: "system", id: "engine" }))).toEqual(["an action is signed by a person, or by a persona in a synthetic setup"]);
  expect(why(E("action.requested", REQ()), E("action.executed", EXEC([s0])))).toEqual(["A-0001 is executed with no sign-off"]);
  expect(why(E("action.requested", REQ()), E("action.signed", s0), E("action.executed", EXEC([s0], { sign_hashes: [HEX("f"), HEX("e")] })))).toEqual(["A-0001's sign_hashes are not one for each of its 1 sign-offs"]);
  expect(why(E("action.requested", REQ()), E("action.signed", s0), E("action.executed", EXEC([s0]), { kind: "persona", id: "p", seat: "x" }))).toEqual(["an action is executed by a person's command"]);
  expect(why(E("action.requested", REQ()), E("action.signed", s0), E("action.executed", EXEC([s0])), E("action.executed", EXEC([s0])))).toEqual(["A-0001 is executed already"]);
  expect(why(E("action.requested", REQ()), E("action.signed", s0), E("action.executed", EXEC([s0])), E("action.signed", s1, person("colleague")))).toEqual(["A-0001 is executed already"]);
});

test("the caps: eight requests a case (the ninth is skipped), four sign-offs an action (the fifth is skipped)", () => {
  const reqs = Array.from({ length: 9 }, (_, i) => { const id = `A-${String(i + 1).padStart(4, "0")}`; const b = { id, kind: "isolate_host", target: `srv-0${i + 1}.example`, reason: "r" }; return E("action.requested", { ...b, request_hash: requestHashOf(b as never) }); });
  const s = run(...reqs);
  expect(s.actions!.order).toHaveLength(ACTION_LIMITS.per_case);
  expect(s.skipped.map((k) => k.reason)).toEqual([`a case makes at most ${ACTION_LIMITS.per_case} action requests`]);
  const four = ["a", "b", "c", "d", "e"].map((seat, i) => E("action.signed", SIGN({ seat }), person(`p${i}`)));
  const t = run(E("action.requested", REQ()), ...four);
  expect(t.actions!.signs["A-0001"]).toHaveLength(ACTION_LIMITS.signs_per_action);
  expect(t.skipped.map((k) => k.reason)).toEqual([`an action has at most ${ACTION_LIMITS.signs_per_action} sign-offs`]);
});

test("a sign-off's hash is the hash of its own payload, in the fold as in verify; persona sign-offs are flagged simulated", () => {
  const sim = SIGN({ simulated: true, played_by: "analyst" });
  const s = run(E("action.requested", REQ()), E("action.signed", sim, { kind: "persona", id: "persona-commander", seat: "commander" }));
  expect(s.actions!.signs["A-0001"]![0]).toMatchObject({ simulated: true, signer: { persona: "persona-commander" } });
});

test("a phase is computed from the ledger's order and never stored: a card whose lookup finished before the execution is PRE, after is POST, no execution is none", async () => {
  const c = await honest(tmp, "phase");
  const entries = c.session.entries();
  const st = c.session.state;
  expect(phaseOf(entries, st, c.cards.before)).toBe("pre");
  expect(phaseOf(entries, st, c.cards.after)).toBe("post");
  expect(phaseOf(entries, st, "c-nothing")).toBe("none");
  expect(phaseOf(entries, st, c.cards.before, "A-0009")).toBe("none");
  const bare = actionCase(tmp, "phase2");
  expect(phaseOf(bare.session.entries(), bare.session.state, "c1")).toBe("none");
  // a claim on the card (a stage's, a product's) changes nothing: the phase reads only the order
  expect(Object.keys(st.cards[c.cards.before]!)).not.toContain("phase");
  bare.done();
  c.done();
});

test("the connector's state rule is the simulator's own: the pure fold in core equals the connector's answer", async () => {
  const sim = new SimulatorConnector();
  const entries = [{ kind: "isolate_host", target: HOST }, { kind: "disable_account", target: "alice" }] as never[];
  const store = { state: { entries } } as unknown as { state: Parameters<SimulatorConnector["targetState"]>[2] };
  for (const [kind, target] of [["isolate_host", HOST], ["isolate_host", "relay-01.example"], ["disable_account", "alice"], ["disable_account", "bob"]] as const) {
    expect(targetStateBefore(kind, target, entries), `${kind} ${target}`).toBe(sim.targetState(kind, target, store.state));
  }
  expect(targetStateAfter("isolate_host")).toBe("isolated");
  expect(targetStateAfter("disable_account")).toBe("disabled");
});

test("old ledgers fold as they did: with no action entry the state has no `actions` key at all, and verify prints nothing", () => {
  const s = run();
  expect(Object.keys(s).includes("actions")).toBe(false);
  expect(s.skipped).toEqual([]);
});
