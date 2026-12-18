import { afterEach, beforeEach, expect, test } from "bun:test";
import type { CaseState } from "../../src/core/state";
import type { Actor } from "../../src/core/types";
import { ATTACK_VERSION, MAX_OPEN_TAG_PROPOSALS_PER_CARD, TECHNIQUES } from "../../src/core/attack";
import { proposeTag } from "../../src/core/tags";
import { served } from "../helpers/served";
import type { Served } from "../helpers/served";

let s: Served;
let id: string;
beforeEach(async () => { s = await served(); id = await s.newCase(); await s.toPublishGate(id); });
afterEach(async () => { expect(s.app.hub.read(id).state.skipped).toEqual([]); await s.close(); });

const state = (): Readonly<CaseState> => s.app.hub.read(id).state;
const cmd = (name: string, args: Record<string, unknown> = {}) => s.command(id, name, args);
const agent: Actor = { kind: "agent", id: "assistant", stage: "research", profile: "investigation", model: "m", effort: null, where: "machine" };
const types = (from: number): string[] => s.entries(id).slice(from).map((e) => e.type);
const techniquesOf = (card: string): string[] => (state().cards[card]!.techniques ?? []).map((t) => t.technique);
const card = (n = 0): string => state().incoming[n]!;

test("tag and untag write one entry each in the person's name, and the tag records the release", async () => {
  const c = card();
  const before = s.entries(id).length;
  expect((await cmd("tag", { card: c, technique: "T1078" })).status).toBe(200);
  expect((await cmd("tag", { card: c, technique: "T1059.001" })).status).toBe(200);
  expect(types(before)).toEqual(["card.tagged", "card.tagged"]);
  expect(s.entries(id).at(-1)!.actor.kind).toBe("human");
  expect(state().cards[c]!.techniques![0]).toMatchObject({ technique: "T1078", attack_version: ATTACK_VERSION });
  expect(techniquesOf(c)).toEqual(["T1078", "T1059.001"]);
  expect((await cmd("untag", { card: c, technique: "T1078", reason: "not this" })).status).toBe(200);
  expect(techniquesOf(c)).toEqual(["T1059.001"]);
  expect(s.entries(id).at(-1)).toMatchObject({ type: "card.untagged", payload: { card: c, technique: "T1078", reason: "not this" } });
});

test("undo takes back the newest tag, then the untag before it, and the state replays the same from the ledger", async () => {
  const c = card();
  await cmd("tag", { card: c, technique: "T1078" });
  await cmd("untag", { card: c, technique: "T1078", reason: "x" });
  expect(techniquesOf(c)).toEqual([]);
  expect((await cmd("undo")).status).toBe(200);
  expect(techniquesOf(c)).toEqual(["T1078"]);
  expect((await cmd("undo")).status).toBe(200);
  expect(techniquesOf(c)).toEqual([]);
  const { fold } = await import("../../src/core/state");
  expect(fold(s.entries(id))).toEqual(state());
});

test("a tag with an unknown, revoked, deprecated or misspelt id is refused with the reason, and writes nothing", async () => {
  const c = card();
  const before = s.entries(id).length;
  const revoked = TECHNIQUES.find((t) => t.revoked)!.id;
  const deprecated = TECHNIQUES.find((t) => t.deprecated && !t.revoked)!.id;
  const say = async (technique: string): Promise<string> => { const r = await cmd("tag", { card: c, technique }); expect(r.status).toBe(409); return JSON.stringify(r.body); };
  expect(await say("T9999")).toContain("is not in ATT&CK");
  expect(await say(revoked)).toContain("revoked");
  expect(await say(deprecated)).toContain("deprecated");
  expect(await say("persistence")).toContain("is not an ATT&CK technique id");
  expect((await cmd("tag", { card: "nope", technique: "T1078" })).status).toBe(409);
  await cmd("tag", { card: c, technique: "T1078" });
  expect(await say("T1078")).toContain("already carries");
  expect((await cmd("untag", { card: c, technique: "T1059" })).status).toBe(409);
  expect(s.entries(id).length).toBe(before + 1);
});

test("an agent's proposal writes nothing to the card until a person accepts; accepting tags it in the proposer's name and records both", async () => {
  const c = card();
  const p = proposeTag(s.app.hub.read(id), agent, { card: c, technique: "T1078", why: "the card shows a sign-in with a valid account" });
  expect(state().proposals[p]).toMatchObject({ kind: "technique_tag", status: "open", card: c, technique: "T1078", attack_version: ATTACK_VERSION });
  expect(techniquesOf(c)).toEqual([]);
  const before = s.entries(id).length;
  expect((await cmd("accept_proposal", { proposal: p })).status).toBe(200);
  expect(types(before)).toEqual(["card.tagged", "proposal.accepted"]);
  expect(state().cards[c]!.techniques![0]).toMatchObject({ technique: "T1078", by: "assistant", proposal: p });
  expect(state().proposals[p]!.status).toBe("accepted");
});

test("rejecting a tag proposal records the reason and the card is untouched", async () => {
  const c = card();
  const p = proposeTag(s.app.hub.read(id), agent, { card: c, technique: "T1078", why: "sign-in" });
  expect((await cmd("reject_proposal", { proposal: p, reason: "that is a service account" })).status).toBe(200);
  expect(state().proposals[p]).toMatchObject({ status: "rejected", reason: "that is a service account" });
  expect(techniquesOf(c)).toEqual([]);
});

test("an agent may have at most three tag proposals open on one card, may not repeat one, and must say why", async () => {
  const c = card();
  const session = s.app.hub.read(id);
  expect(MAX_OPEN_TAG_PROPOSALS_PER_CARD).toBe(3);
  for (const t of ["T1078", "T1059", "T1021"]) proposeTag(session, agent, { card: c, technique: t, why: "shown" });
  const before = s.entries(id).length;
  expect(() => proposeTag(session, agent, { card: c, technique: "T1566", why: "shown" })).toThrow("already has 3 tag proposals open");
  expect(() => proposeTag(session, agent, { card: card(1), technique: "T1566", why: "  " })).toThrow("say in one line");
  expect(() => proposeTag(session, agent, { card: c, technique: "T1078", why: "again" })).toThrow("already proposed");
  expect(() => proposeTag(session, agent, { card: card(1), technique: "T9999", why: "shown" })).toThrow("is not in ATT&CK");
  expect(s.entries(id).length).toBe(before);
});

test("a proposal made against another release is not accepted: nothing is retagged silently", async () => {
  const c = card();
  s.app.hub.read(id).commit((_st, ids) => [{ type: "proposal.created", actor: agent, payload: { proposal: { id: ids.next("proposal"), kind: "technique_tag", title: "old", by: "assistant", card: c, technique: "T1078", attack_version: "1.0", why: "old data" } } }]);
  const p = Object.keys(state().proposals).at(-1)!;
  const r = await cmd("accept_proposal", { proposal: p });
  expect(r.status).toBe(409);
  expect(JSON.stringify(r.body)).toContain("made against ATT&CK 1.0");
  expect(techniquesOf(c)).toEqual([]);
});
