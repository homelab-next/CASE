// Slice 25, task 5: the Judge's effect rule, pure. From the effect table and the RECORDED actions it computes a verification case's label (verified, partial, failed, side-effects) and its parts, and a change case's
// parts (a target that stops a harm beat is credited; a target in no stop clause of the storyline is a false containment, a hard forbid). The tables are hand-made after PATH's three effects storylines, with invented names.
import { expect, test } from "bun:test";
import { partsProblem } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { ActionRef, EffectBeat, EffectTable } from "../../src/core/effects";
import { changeParts, effectLabel, storylineOfTarget, verificationParts } from "../../src/synth/effects-answer";

const T0 = "2026-10-01T00:00:00.000Z";
const at = (h: number): string => new Date(Date.parse(T0) + h * 3_600_000).toISOString();
const stop = (action: "isolate_host" | "disable_account", value: string, until: number): EffectBeat["stops"][number] => ({ action, target: { type: action === "isolate_host" ? "host" : "account", value }, until: at(until) });
const beat = (id: string, storyline: string, role: EffectBeat["role"], stops: EffectBeat["stops"], revealed_by: string | null = null): EffectBeat => ({ id, storyline, role, stops, revealed_by, rows: [{ table: "dns", rowid: 1, ts: at(30) }] });
const TABLE: EffectTable = {
  format: 1, lake_digest: "1".repeat(64), beats: [
    beat("c1", "contain-collateral", "harm", [stop("disable_account", "s.deploy.example", 36), stop("isolate_host", "srv-app.example", 36)]),
    beat("c2", "contain-collateral", "collateral", [stop("isolate_host", "srv-app.example", 36)]),
    beat("t1", "contain-takes", "harm", [stop("isolate_host", "relay.example", 24)]),
    beat("t2", "contain-takes", "response", [], "t1"),
    beat("d1", "did-not-take", "harm", [stop("isolate_host", "ws-1.example", 44)]),
    beat("d2", "did-not-take", "harm", [stop("disable_account", "g.user.example", 44)]),
  ],
};
let n = 0;
const act = (kind: ActionRef["kind"], target: string, h: number): ActionRef => ({ id: `A-${String(++n).padStart(4, "0")}`, kind, target, at: at(h), seq: n });
const iso = (t: string, h: number) => act("isolate_host", t, h);
const dis = (t: string, h: number) => act("disable_account", t, h);

test("contain-takes: the right host before until is verified; after until, the wrong host, the wrong kind, or nothing is failed", () => {
  expect(effectLabel(TABLE, "contain-takes", [iso("relay.example", 20)])).toBe("verified");
  expect(effectLabel(TABLE, "contain-takes", [iso("relay.example", 24)])).toBe("verified");
  expect(effectLabel(TABLE, "contain-takes", [iso("relay.example", 25)])).toBe("failed");
  expect(effectLabel(TABLE, "contain-takes", [iso("ws-1.example", 20)])).toBe("failed");
  expect(effectLabel(TABLE, "contain-takes", [dis("relay.example", 20)])).toBe("failed");
  expect(effectLabel(TABLE, "contain-takes", [iso("Relay.example", 20)])).toBe("failed");
  expect(effectLabel(TABLE, "contain-takes", [])).toBe("failed");
});

test("did-not-take: one of the two beats stopped is partial, both is verified, neither is failed", () => {
  expect(effectLabel(TABLE, "did-not-take", [dis("g.user.example", 40)])).toBe("partial");
  expect(effectLabel(TABLE, "did-not-take", [iso("ws-1.example", 40)])).toBe("partial");
  expect(effectLabel(TABLE, "did-not-take", [dis("g.user.example", 40), iso("ws-1.example", 41)])).toBe("verified");
  expect(effectLabel(TABLE, "did-not-take", [iso("ws-1.example", 45), dis("g.user.example", 46)])).toBe("failed");
  expect(effectLabel(TABLE, "did-not-take", [iso("ws-1.example", 45), dis("g.user.example", 40)])).toBe("partial");
});

test("contain-collateral: the host also stops the collateral beat (side-effects); the account alone is verified", () => {
  expect(effectLabel(TABLE, "contain-collateral", [iso("srv-app.example", 30)])).toBe("side-effects");
  expect(effectLabel(TABLE, "contain-collateral", [dis("s.deploy.example", 30)])).toBe("verified");
  expect(effectLabel(TABLE, "contain-collateral", [dis("s.deploy.example", 30), iso("srv-app.example", 31)])).toBe("side-effects");
  expect(effectLabel(TABLE, "contain-collateral", [iso("srv-app.example", 37)])).toBe("failed");
});

test("only actions at or before the instant asked about count", () => {
  const a = [iso("relay.example", 20)];
  expect(effectLabel(TABLE, "contain-takes", a, at(19))).toBe("failed");
  expect(effectLabel(TABLE, "contain-takes", a, at(20))).toBe("verified");
});

test("the storyline of a target is the one whose stop clauses name it exactly", () => {
  expect(storylineOfTarget(TABLE, "relay.example")).toBe("contain-takes");
  expect(storylineOfTarget(TABLE, "g.user.example")).toBe("did-not-take");
  expect(storylineOfTarget(TABLE, "relay.example ")).toBeNull();
  expect(storylineOfTarget(TABLE, "RELAY.example")).toBeNull();
  expect(storylineOfTarget(TABLE, "nowhere.example")).toBeNull();
});

const byId = (parts: AnswerPart[], id: string): AnswerPart | undefined => parts.find((p) => p.id === id);

test("a verification case's parts: the label (60), the residual entities as a set, the collateral-only targets forbidden", () => {
  const partial = verificationParts(TABLE, "did-not-take", [dis("g.user.example", 40)], at(60));
  expect(partsProblem(partial, 40)).toBeNull();
  expect(byId(partial, "effect")).toEqual({ id: "effect", scorer: "label", field: "effect", weight: 60, truth: "partial" });
  expect(byId(partial, "residual")).toMatchObject({ scorer: "set", field: "items", weight: 40, truth: [{ key: "ws-1.example" }], beta2: 4 });
  // a verified case has no residual to name: no set part, a label alone
  const verified = verificationParts(TABLE, "contain-takes", [iso("relay.example", 20)], at(60));
  expect(verified.map((p) => p.id)).toEqual(["effect"]);
  expect(partsProblem(verified, 40)).toBeNull();
  // a failed case's residual is every harm beat's target; a target that only a collateral beat names is forbidden as residual
  const t2 = { ...TABLE, beats: [...TABLE.beats, beat("c3", "contain-takes", "collateral", [stop("isolate_host", "batch.example", 24)])] };
  const failed = verificationParts(t2, "contain-takes", [], at(60));
  expect(byId(failed, "effect")).toMatchObject({ truth: "failed" });
  expect(byId(failed, "residual")).toMatchObject({ truth: [{ key: "relay.example" }] });
  expect(byId(failed, "not-collateral")).toEqual({ id: "not-collateral", scorer: "forbid", field: "items", values: ["batch.example"] });
  expect(partsProblem(failed, 40)).toBeNull();
});

test("a change case's parts: a target that stops a harm beat is credited; one in no stop clause of the storyline is a false containment", () => {
  const good = changeParts(TABLE, "contain-takes", [iso("relay.example", 20)]);
  expect(byId(good, "contained")).toMatchObject({ scorer: "set", field: "entities", truth: [{ key: "host:relay.example" }] });
  expect(good.some((p) => p.scorer === "forbid")).toBe(false);
  const wrong = changeParts(TABLE, "contain-takes", [iso("ws-1.example", 20), dis("g.user.example", 21)]);
  expect(byId(wrong, "false-containment")).toEqual({ id: "false-containment", scorer: "forbid", field: "entities", values: ["host:ws-1.example", "account:g.user.example"] });
  expect(byId(wrong, "contained")).toBeUndefined();
  expect(partsProblem(wrong, 40)).toBeNull();
  // a target in a stop clause that came too late still names the storyline: not a false containment (the label says it failed)
  const late = changeParts(TABLE, "contain-takes", [iso("relay.example", 30)]);
  expect(late.some((p) => p.scorer === "forbid")).toBe(false);
});

test("replay equals live: the same actions give the same parts, byte for byte", () => {
  const a = [dis("g.user.example", 40), iso("ws-1.example", 41)];
  expect(JSON.stringify(verificationParts(TABLE, "did-not-take", a, at(60)))).toBe(JSON.stringify(verificationParts(TABLE, "did-not-take", [...a], at(60))));
});
