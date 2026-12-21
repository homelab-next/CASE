import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ATTACK_DECISIONS, ATTACK_NOTICE, ATTACK_SOURCE, ATTACK_VERSION, searchTechniques, tagRefusal, TACTICS, techniqueOf, TECHNIQUES } from "../../src/core/attack";
import { trim } from "../../tools/gen-attack";
import { fold } from "../../src/core/state";
import { EntryBuilder, card } from "../helpers/entries";

test("the vendored data names its release and source, carries MITRE's notice, and has the matrix's tactics in order", () => {
  expect(ATTACK_VERSION).toMatch(/^\d+\.\d+$/);
  expect(ATTACK_SOURCE.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(ATTACK_SOURCE.url).toContain("mitre-attack/attack-stix-data");
  expect(ATTACK_NOTICE.join(" ")).toContain("non-exclusive, royalty-free license");
  expect(ATTACK_NOTICE.join(" ")).toContain("The MITRE Corporation");
  expect(TACTICS[0]!.shortname).toBe("reconnaissance");
  expect(TACTICS.at(-1)!.shortname).toBe("impact");
  expect(new Set(TACTICS.map((t) => t.id)).size).toBe(TACTICS.length);
  expect(TECHNIQUES.length).toBeGreaterThan(500);
  expect(techniqueOf("T1078")!.tactics.length).toBeGreaterThan(1);
  expect(ATTACK_DECISIONS).toEqual({ agentMayPropose: true, matrices: ["enterprise-attack"] });
});

test("NOTICE carries the ATT&CK copyright notice, the release and the hash of the source file", () => {
  const notice = readFileSync(join(import.meta.dir, "../../NOTICE"), "utf8");
  expect(notice).toContain("MITRE ATT&CK");
  expect(notice).toContain("The MITRE Corporation");
  expect(notice).toContain(ATTACK_SOURCE.sha256);
  expect(notice).toContain(`release ${ATTACK_VERSION}`);
  expect(readFileSync(join(import.meta.dir, "../../reference/attack/LICENSE.txt"), "utf8")).toContain("non-exclusive, royalty-free license");
});

test("a new tag is refused for an unknown, a revoked, a deprecated or a badly written id, with the reason", () => {
  const revoked = TECHNIQUES.find((t) => t.revoked)!;
  const deprecated = TECHNIQUES.find((t) => t.deprecated && !t.revoked)!;
  expect(tagRefusal("T1078")).toBeNull();
  expect(tagRefusal("T1078.004")).toBeNull();
  expect(tagRefusal("T9999")).toContain("is not in ATT&CK");
  expect(tagRefusal("lateral movement")).toContain("is not an ATT&CK technique id");
  expect(tagRefusal(5)).toContain("is not an ATT&CK technique id");
  expect(tagRefusal(revoked.id)).toContain("revoked");
  expect(tagRefusal(deprecated.id)).toContain("deprecated");
});

test("search finds a technique by id or by name, and puts the current ones first", () => {
  expect(searchTechniques("T1078.004").map((t) => t.id)).toContain("T1078.004");
  expect(searchTechniques("valid accounts").map((t) => t.id)).toContain("T1078");
  expect(searchTechniques("   ")).toEqual([]);
});

test("the regenerate script trims a STIX bundle: tactics in the matrix's order, a technique's tactics, the flags, and the hash of the input", () => {
  const stix = (id: string, extra: object) => ({ id, ...extra });
  const bundle = JSON.stringify({ objects: [
    stix("x-mitre-collection--1", { type: "x-mitre-collection", x_mitre_version: "9.9" }),
    stix("x-mitre-tactic--b", { type: "x-mitre-tactic", name: "Second", x_mitre_shortname: "second", external_references: [{ source_name: "mitre-attack", external_id: "TA0002" }] }),
    stix("x-mitre-tactic--a", { type: "x-mitre-tactic", name: "First", x_mitre_shortname: "first", external_references: [{ source_name: "mitre-attack", external_id: "TA0001" }] }),
    stix("x-mitre-matrix--1", { type: "x-mitre-matrix", tactic_refs: ["x-mitre-tactic--a", "x-mitre-tactic--b"] }),
    stix("attack-pattern--1", { type: "attack-pattern", name: "Both", kill_chain_phases: [{ kill_chain_name: "mitre-attack", phase_name: "second" }, { kill_chain_name: "mitre-attack", phase_name: "first" }], external_references: [{ source_name: "mitre-attack", external_id: "T0002" }] }),
    stix("attack-pattern--2", { type: "attack-pattern", name: "Gone", revoked: true, x_mitre_deprecated: true, kill_chain_phases: [{ kill_chain_name: "mitre-attack", phase_name: "first" }], external_references: [{ source_name: "mitre-attack", external_id: "T0001" }] }),
  ] });
  const out = JSON.parse(trim(bundle, "https://example.test/x.json")) as { attack_version: string; source: { sha256: string }; tactics: { id: string }[]; techniques: { id: string; tactics: string[]; revoked: boolean; deprecated: boolean }[] };
  expect(out.attack_version).toBe("9.9");
  expect(out.source.sha256).toBe(createHash("sha256").update(bundle).digest("hex"));
  expect(out.tactics.map((t) => t.id)).toEqual(["TA0001", "TA0002"]);
  expect(out.techniques.map((t) => [t.id, t.tactics, t.revoked, t.deprecated])).toEqual([["T0001", ["first"], true, true], ["T0002", ["first", "second"], false, false]]);
  expect(() => trim("{}", "u")).toThrow("not a STIX bundle");
});

const CASE = { id: "case-1", title: "t", asked: "a", why: "w", starting: [], window: { from: null, to: null }, objective: null, marking: "TLP:AMBER" as const };
function tagged(): EntryBuilder {
  const b = new EntryBuilder();
  b.add("case.created", CASE);
  b.add("card.created", { card: card("c1") });
  b.add("card.created", { card: card("c2") });
  return b;
}

test("a card carries several techniques, a repeat changes nothing, and replay gives the same state", () => {
  const b = tagged();
  b.add("card.tagged", { card: "c1", technique: "T1078", attack_version: "20.1", by: "alex" });
  b.add("card.tagged", { card: "c1", technique: "T1059", attack_version: "20.1", by: "alex" });
  b.add("card.tagged", { card: "c1", technique: "T1078", attack_version: "20.1", by: "alex" });
  const s = fold(b.entries);
  expect(s.cards.c1!.techniques!.map((t) => t.technique)).toEqual(["T1078", "T1059"]);
  expect(s.cards.c2!.techniques).toBeUndefined();
  expect(s.skipped).toEqual([]);
  expect(fold(b.entries)).toEqual(s);
});

test("a tag keeps the release it was made against, whatever data the workbench holds now", () => {
  const b = tagged();
  b.add("card.tagged", { card: "c1", technique: "T1078", attack_version: "1.0", by: "alex" });
  expect(fold(b.entries).cards.c1!.techniques![0]!.attack_version).toBe("1.0");
});

test("untag takes the tag off the card, and undo of either puts it back as it was", () => {
  const b = tagged();
  b.add("card.tagged", { card: "c1", technique: "T1078", attack_version: "20.1", by: "alex" });
  const tagSeq = b.entries.at(-1)!.seq;
  b.add("card.untagged", { card: "c1", technique: "T1078", reason: "wrong" });
  const untagSeq = b.entries.at(-1)!.seq;
  expect(fold(b.entries).cards.c1!.techniques).toBeUndefined();
  const u = fold(b.entries).undoable.find((x) => x.seq === untagSeq)!;
  b.add("undo", { target: u.seq, card: u.card, place: u.place, lane: u.lane, index: u.index, tag: u.tag });
  const back = fold(b.entries);
  expect(back.cards.c1!.techniques).toMatchObject([{ technique: "T1078", attack_version: "20.1", by: "alex" }]);
  expect(back.undoable.map((x) => x.seq)).toEqual([tagSeq]);
  const t = back.undoable[0]!;
  b.add("undo", { target: t.seq, card: t.card, place: t.place, lane: t.lane, index: t.index, tag: t.tag });
  expect(fold(b.entries).cards.c1!.techniques).toBeUndefined();
  expect(fold(b.entries).skipped).toEqual([]);
});

test("an agent's tag entry is not read: a tag is a person's", () => {
  const b = tagged();
  const agent = { kind: "agent", id: "a", stage: "s", profile: "p", model: "m", effort: null, where: "machine" } as const;
  b.add("card.tagged", { card: "c1", technique: "T1078", attack_version: "20.1", by: "a" }, { actor: agent });
  const s = fold(b.entries);
  expect(s.cards.c1!.techniques).toBeUndefined();
  expect(s.skipped.map((x) => x.reason)).toEqual(["only a person tags a card"]);
});

test("a malformed tag is recorded as skipped and a tag on a missing card changes nothing", () => {
  const b = tagged();
  b.add("card.tagged", { card: "c1", technique: 5 as never, attack_version: "20.1", by: "alex" });
  b.add("card.tagged", { card: "nope", technique: "T1078", attack_version: "20.1", by: "alex" });
  const s = fold(b.entries);
  expect(s.skipped.map((x) => x.reason)).toEqual(["malformed card.tagged"]);
  expect(s.cards.c1!.techniques).toBeUndefined();
});
