import { describe, expect, test } from "bun:test";
import {
  ALL_SEATS, DECISION_LIMITS, ID_PATTERN, ORG_LIMITS, SMALL_ORG_ID, SOD_CLAUSES, VIEWS,
  decisionOf, effectiveRule, orgOf, orgProblem, qualifies, quorumOf, seatsHeld, signingSeat, signoffProblem, smallOrg, sodFailures, sodVerdict,
} from "../../src/core/org";
import type { DecisionOption, EffectiveRule, Org, SignOff, Signer, SodClause, SodContext } from "../../src/core/org";

// Hand-built orgs, checked against a tiny stand-in for the NICE roles index (the caller reads the real one).
const roleSeat = new Map<string, string>([
  ["PD-WRL-001", "soc-analyst"], ["PD-WRL-003", "incident-commander"], ["PD-WRL-006", "threat-analyst"],
  ["OG-WRL-013", "authorizing-official"], ["OG-WRL-014", "security-manager"], ["DD-WRL-001", "security-architect"], ["DD-WRL-002", "enterprise-architect"],
]);
const seatKinds = new Set([...roleSeat.values(), "requester"]);
const real = { synthetic: false, seatKinds, roleSeat };
const synth = { synthetic: true, seatKinds, roleSeat };

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-02-01T00:00:00.000Z";
const T2 = "2026-03-01T00:00:00.000Z";

function body(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "org", id: "acme", title: "Acme", version: 1,
    units: [{ id: "security", title: "Security" }],
    teams: [{ id: "soc", unit: "security", title: "SOC" }, { id: "grc", unit: "security", title: "GRC" }, { id: "business", title: "Business" }],
    seats: [
      { id: "soc-l2", team: "soc", title: "SOC L2", work_roles: ["PD-WRL-001", "PD-WRL-003"], acts_as: ["soc-analyst", "incident-commander"], views: ["analyst"] },
      { id: "soc-l1", team: "soc", title: "SOC L1", work_roles: ["PD-WRL-001"], acts_as: ["soc-analyst"], views: ["analyst"] },
      { id: "ao", team: "grc", title: "AO", work_roles: ["OG-WRL-013"], acts_as: ["authorizing-official"], views: ["leader"] },
      { id: "system-owner", team: "business", title: "System owner", work_roles: [], acts_as: ["requester"], views: ["requester"] },
    ],
    persons: [
      { id: "synth-person", holds: [{ seat: "soc-l2" }] },
      { id: "synth-peer", holds: [{ seat: "soc-l1", from: T0, to: T1 }, { seat: "ao", from: T1 }] },
      { id: "synth-owner", holds: [{ seat: "system-owner" }] },
    ],
    gates: [{ id: "peer", loop: "investigation", stage: "publish", signers: { sod: ["not-author"] } }],
    ...over,
  };
}
const withPersonas = (over: Record<string, unknown> = {}) =>
  body({ synthetic: true, personas: [{ id: "persona-l1", seat: "soc-l1" }, { id: "persona-ao", seat: "ao", plays: "ao-voice" }], ...over });
const org = (b: Record<string, unknown> = body(), ctx = real): Org => {
  expect(orgProblem(b, ctx)).toBeNull();
  return orgOf(b);
};
const seats = (b: Record<string, unknown>) => b.seats as Record<string, unknown>[];
const persons = (b: Record<string, unknown>) => b.persons as Record<string, unknown>[];

describe("constants", () => {
  test("exact values", () => {
    expect([...SOD_CLAUSES]).toEqual(["not-author", "not-requester", "not-same-team"]);
    expect([...VIEWS]).toEqual(["analyst", "requester", "leader"]);
    expect(ALL_SEATS).toBe("*");
    expect(SMALL_ORG_ID).toBe("small-org");
    expect(ID_PATTERN.source).toBe("^[a-z][a-z0-9-]{0,47}$");
    expect(ORG_LIMITS).toEqual({ units: 16, teams: 32, seats: 128, persons: 64, personas: 64, gates: 64, seats_per_rule: 8, acts_as: 8, holds: 16 });
    expect(DECISION_LIMITS).toEqual({ options_min: 2, options_max: 6, conditions: 8, condition_chars: 500, note_chars: 2000, expiry_min_days: 1, expiry_max_days: 1095 });
  });
});

describe("orgProblem", () => {
  test("a well-formed org loads, with defaults filled", () => {
    const o = org();
    expect(o.synthetic).toBe(false);
    expect(o.personas).toEqual([]);
    expect(o.policy).toEqual({ single_signer_sod: false });
    expect(o.teams.find((t) => t.id === "business")!.unit).toBeNull();
    expect(o.persons[0]!.holds).toEqual([{ seat: "soc-l2", from: null, to: null }]);
    expect(o.gates).toEqual([{ id: "peer", loop: "investigation", stage: "publish", signers: { sod: ["not-author"] } }]);
    expect(org(withPersonas(), synth).personas).toEqual([{ id: "persona-l1", seat: "soc-l1", plays: null }, { id: "persona-ao", seat: "ao", plays: "ao-voice" }]);
  });

  const refusals: [string, Record<string, unknown>, RegExp, typeof real?][] = [
    ["not an object", [] as unknown as Record<string, unknown>, /an org is a mapping/],
    ["an unknown key", body({ boss: "x" }), /unknown key "boss"/],
    ["a kind other than org", body({ kind: "loop" }), /kind/],
    ["an unknown seat kind in acts_as", body({ seats: [{ ...seats(body())[0]!, acts_as: ["soc-analyst", "wizard"] }, ...seats(body()).slice(1)] }), /seat soc-l2 acts as "wizard", which is not a seat kind/],
    ["an acts_as kind no work role justifies", body({ seats: [{ ...seats(body())[0]!, acts_as: ["authorizing-official"] }, ...seats(body()).slice(1)] }), /seat soc-l2 acts as authorizing-official, which none of its work roles \(PD-WRL-001, PD-WRL-003\) justifies/],
    ["a NICE id not in the file", body({ seats: [{ ...seats(body())[0]!, work_roles: ["PD-WRL-001", "XX-WRL-999"] }, ...seats(body()).slice(1)] }), /seat soc-l2 names work role XX-WRL-999, which is not a NICE v2.2.0 work role/],
    ["* in an org file", body({ seats: [{ ...seats(body())[0]!, acts_as: ["*"] }, ...seats(body()).slice(1)] }), /acts as "\*".*only the small-org default/],
    ["a persona in a real org", body({ personas: [{ id: "persona-l1", seat: "soc-l1" }] }), /a real org lists no personas/],
    ["a synthetic org when the setup is not synthetic", withPersonas(), /synthetic org loads only in a synthetic setup/],
    ["single_signer_sod with two persons", body({ policy: { single_signer_sod: true } }), /single_signer_sod is allowed only in an org of one person and no persona/],
    ["single_signer_sod with a persona", withPersonas({ policy: { single_signer_sod: true }, persons: [{ id: "synth-person", holds: [{ seat: "soc-l2" }] }] }), /single_signer_sod is allowed only in an org of one person and no persona/, synth],
    ["duplicate seat ids", body({ seats: [...seats(body()), seats(body())[1]] }), /duplicate seat id soc-l1/],
    ["duplicate team ids", body({ teams: [...(body().teams as unknown[]), { id: "soc", title: "again" }] }), /duplicate team id soc/],
    ["a persona sharing a person's id", withPersonas({ personas: [{ id: "synth-person", seat: "soc-l1" }] }), /persona synth-person has the id of a person/, synth],
    ["a hold naming no seat", body({ persons: [{ id: "synth-person", holds: [{ seat: "nowhere" }] }] }), /person synth-person holds seat nowhere, which the org does not list/],
    ["a hold whose window ends before it starts", body({ persons: [{ id: "synth-person", holds: [{ seat: "soc-l2", from: T1, to: T0 }] }] }), /window ends before it starts/],
    ["a hold window that is not an instant", body({ persons: [{ id: "synth-person", holds: [{ seat: "soc-l2", from: "yesterday" }] }] }), /from is not an ISO instant/],
    ["a team naming no unit", body({ teams: [{ id: "soc", unit: "nowhere", title: "SOC" }] }), /team soc is in unit nowhere, which the org does not list/],
    ["a seat naming no team", body({ seats: [{ ...seats(body())[0]!, team: "nowhere" }] }), /seat soc-l2 is in team nowhere, which the org does not list/],
    ["a persona naming no seat", withPersonas({ personas: [{ id: "persona-x", seat: "nowhere" }] }), /persona persona-x plays seat nowhere, which the org does not list/, synth],
    ["an unknown view", body({ seats: [{ ...seats(body())[0]!, views: ["boss"] }] }), /views.*boss/],
    ["two rules for one loop and stage", body({ gates: [{ id: "a", loop: "investigation", stage: "publish", signers: { quorum: 2 } }, { id: "b", loop: "investigation", stage: "publish", signers: { quorum: 3 } }] }), /rules a and b both name investigation\/publish/],
    ["a rule naming requester", body({ gates: [{ id: "a", loop: "l", stage: "s", signers: { seats: ["requester"] } }] }), /requester signs nothing/],
    ["a rule naming an unknown seat kind", body({ gates: [{ id: "a", loop: "l", stage: "s", signers: { seats: ["wizard"] } }] }), /rule a names "wizard", which is not a seat kind/],
    ["a rule with not-system-owner", body({ gates: [{ id: "a", loop: "l", stage: "s", signers: { sod: ["not-system-owner"] } }] }), /not-system-owner is reserved/],
    ["a rule with an unknown clause", body({ gates: [{ id: "a", loop: "l", stage: "s", signers: { sod: ["not-friend"] } }] }), /"not-friend" is not a separation-of-duties clause/],
    ["a rule with quorum 6", body({ gates: [{ id: "a", loop: "l", stage: "s", signers: { quorum: 6 } }] }), /quorum is an integer from 1 to 5/],
    ["a rule naming nothing", body({ gates: [{ id: "a", loop: "l", stage: "s", signers: {} }] }), /rule a names no seats, quorum or clause/],
    ["an id breaking the pattern", body({ id: "Acme" }), /org id "Acme" does not match/],
    ["a person id breaking the pattern", body({ persons: [{ id: "synth_person", holds: [] }] }), /person id "synth_person" does not match/],
    ["the small-org id", body({ id: "small-org" }), /small-org is the default's id/],
    ["a version that is not a positive integer", body({ version: 0 }), /version is a positive integer/],
  ];
  for (const [name, b, re, ctx] of refusals) {
    test(`refuses ${name}`, () => {
      const p = orgProblem(b, ctx ?? real);
      expect(p).not.toBeNull();
      expect(p!).toMatch(re);
    });
  }

  const many = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
  const id = (p: string, i: number) => `${p}${String.fromCharCode(97 + (i % 26))}${Math.floor(i / 26)}`;
  const atLimit: [string, (n: number) => Record<string, unknown>, number, typeof real?][] = [
    ["units", (n) => body({ units: many(n, (i) => ({ id: id("u", i), title: "u" })), teams: [{ id: "soc", title: "SOC" }, { id: "grc", title: "GRC" }, { id: "business", title: "B" }] }), ORG_LIMITS.units],
    ["teams", (n) => body({ teams: [...many(n - 3, (i) => ({ id: id("t", i), title: "t" })), ...(body().teams as unknown[])] }), ORG_LIMITS.teams],
    ["seats", (n) => body({ seats: [...seats(body()), ...many(n - 4, (i) => ({ id: id("s", i), team: "soc", title: "s", work_roles: ["PD-WRL-001"], acts_as: ["soc-analyst"], views: [] }))] }), ORG_LIMITS.seats],
    ["persons", (n) => body({ persons: [...persons(body()), ...many(n - 3, (i) => ({ id: id("p", i), holds: [] }))] }), ORG_LIMITS.persons],
    ["personas", (n) => withPersonas({ personas: many(n, (i) => ({ id: id("persona-", i), seat: "soc-l1" })) }), ORG_LIMITS.personas, synth],
    ["gate rules", (n) => body({ gates: many(n, (i) => ({ id: id("g", i), loop: "l", stage: id("s", i), signers: { quorum: 2 } })) }), ORG_LIMITS.gates],
    ["seats per rule", (n) => body({ gates: [{ id: "g", loop: "l", stage: "s", signers: { seats: many(n, (i) => [...roleSeat.values()][i % 7]) } }] }), ORG_LIMITS.seats_per_rule],
    ["acts_as", (n) => body({ seats: [{ ...seats(body())[0]!, acts_as: many(n, () => "soc-analyst") }, ...seats(body()).slice(1)] }), ORG_LIMITS.acts_as],
    ["holds per person", (n) => body({ persons: [{ id: "synth-person", holds: many(n, () => ({ seat: "soc-l2" })) }] }), ORG_LIMITS.holds],
  ];
  for (const [name, make, limit, ctx] of atLimit) {
    test(`${name}: ${limit} is accepted (but for duplicates), ${limit + 1} is refused`, () => {
      const at = orgProblem(make(limit), ctx ?? real);
      // seats per rule and acts_as at their limit repeat a kind; that is a duplicate, not a limit
      if (at !== null) expect(at).toMatch(/duplicate|twice/);
      expect(orgProblem(make(limit + 1), ctx ?? real)!).toMatch(new RegExp(`at most ${limit}`));
    });
  }
});

describe("smallOrg", () => {
  const small = smallOrg("synth-person");
  test("its exact shape", () => {
    expect(small).toEqual({
      id: "small-org", title: "Small org", version: 1, synthetic: false, units: [],
      teams: [{ id: "me", unit: null, title: "Me" }],
      seats: [{ id: "me", team: "me", title: "Me", work_roles: [], acts_as: ["*"], views: ["analyst", "requester", "leader"] }],
      persons: [{ id: "synth-person", holds: [{ seat: "me", from: null, to: null }] }],
      personas: [], gates: [], policy: { single_signer_sod: false },
    });
  });
  test("lets any human sign any seat's gate at any time", () => {
    const rule = effectiveRule({ gate: "publish", signers: { seats: ["authorizing-official", "leader"], quorum: 1 } }, small, "l", "s") as EffectiveRule;
    for (const who of ["synth-person", "someone-else"]) {
      expect(seatsHeld(small, { person: who }, "1999-01-01T00:00:00.000Z").map((s) => s.id)).toEqual(["me"]);
      expect(qualifies(small, rule, { person: who }, "me", T2)).toBeNull();
      expect(signingSeat(small, rule, { person: who }, T2)).toEqual({ seat: "me" });
    }
  });
});

describe("seatsHeld, qualifies, signingSeat", () => {
  const o = org();
  test("a person's holds over windows, end exclusive", () => {
    expect(seatsHeld(o, { person: "synth-peer" }, T0).map((s) => s.id)).toEqual(["soc-l1"]);
    expect(seatsHeld(o, { person: "synth-peer" }, T1).map((s) => s.id)).toEqual(["ao"]);
    expect(seatsHeld(o, { person: "synth-peer" }, "2025-12-31T23:59:59.000Z")).toEqual([]);
    expect(seatsHeld(o, { person: "nobody" }, T0)).toEqual([]);
  });
  test("a persona plays its one seat", () => {
    const s = org(withPersonas(), synth);
    expect(seatsHeld(s, { persona: "persona-ao" }, T0).map((x) => x.id)).toEqual(["ao"]);
  });
  const rule = effectiveRule({ gate: "publish", signers: { seats: ["soc-analyst"] } }, o, "triage", "publish") as EffectiveRule;
  test("qualifies names why not", () => {
    expect(qualifies(o, rule, { person: "synth-person" }, "soc-l2", T0)).toBeNull();
    expect(qualifies(o, rule, { person: "synth-person" }, "soc-l1", T0)).toMatch(/synth-person does not hold seat soc-l1 at 2026-01-01/);
    expect(qualifies(o, rule, { person: "synth-peer" }, "ao", T1)).toMatch(/seat ao acts as authorizing-official; this gate needs soc-analyst/);
    expect(qualifies(o, rule, { person: "synth-person" }, "nowhere", T0)).toMatch(/no seat nowhere/);
    const s = org(withPersonas(), synth);
    expect(qualifies(s, rule, { persona: "persona-l1" }, "soc-l1", T0)).toBeNull();
    expect(qualifies(s, rule, { persona: "persona-l1" }, "soc-l2", T0)).toMatch(/persona-l1 does not hold seat soc-l2/);
  });
  test("signingSeat: the one qualifying seat, or the candidates named", () => {
    expect(signingSeat(o, rule, { person: "synth-person" }, T0)).toEqual({ seat: "soc-l2" });
    expect((signingSeat(o, rule, { person: "synth-peer" }, T1) as { problem: string }).problem).toMatch(/synth-peer holds no seat this gate accepts \(soc-analyst\)/);
    const two = orgOf(body({ persons: [{ id: "synth-person", holds: [{ seat: "soc-l2" }, { seat: "soc-l1" }] }] }));
    expect((signingSeat(two, rule, { person: "synth-person" }, T0) as { problem: string }).problem).toMatch(/name the seat: soc-l2, soc-l1/);
    expect(signingSeat(two, rule, { person: "synth-person" }, T0, "soc-l1")).toEqual({ seat: "soc-l1" });
  });
});

describe("effectiveRule", () => {
  const o = org(body({
    gates: [
      { id: "peer", loop: "investigation", stage: "publish", signers: { sod: ["not-requester"], quorum: 2 } },
      { id: "narrow", loop: "risk", stage: "decide", signers: { seats: ["authorizing-official"] } },
      { id: "wide", loop: "risk2", stage: "decide", signers: { seats: ["soc-analyst"] } },
      { id: "lower", loop: "board", stage: "decide", signers: { quorum: 1 } },
      { id: "ungated", loop: "investigation", stage: "frame", signers: { quorum: 2 } },
      { id: "adopt", loop: "improve", stage: "adopt", signers: { quorum: 2 } },
      { id: "planq", loop: "investigation", stage: "plan", signers: { quorum: 2 } },
      { id: "onlyorg", loop: "triage", stage: "publish", signers: { seats: ["soc-analyst"] } },
    ],
  }));
  const pub = (signers?: Record<string, unknown>) => ({ gate: "publish" as const, ...(signers ? { signers } : {}) });
  test("no stage signers and no org rule: no rule (today's gate)", () => {
    expect(effectiveRule(pub(), o, "other", "publish")).toBeNull();
    expect(effectiveRule({ gate: "plan" }, null, "investigation", "plan")).toBeNull();
    expect(effectiveRule({ gate: null }, null, "x", "y")).toBeNull();
  });
  test("defaults: quorum 1, no clauses, from the stage", () => {
    expect(effectiveRule(pub({ seats: ["soc-analyst"] }), null, "x", "publish")).toEqual({
      gate: "publish", stage: "publish", seats: ["soc-analyst"], quorum: 1, sod: [], options: null, from: { stage: true, org: [] },
    });
  });
  test("union of sod in SOD_CLAUSES order, the larger quorum", () => {
    expect(effectiveRule(pub({ seats: ["soc-analyst"], sod: ["not-same-team", "not-author"] }), o, "investigation", "publish")).toEqual({
      gate: "publish", stage: "publish", seats: ["soc-analyst"], quorum: 2, sod: ["not-author", "not-requester", "not-same-team"], options: null, from: { stage: true, org: ["peer"] },
    });
  });
  test("org seats that are a subset of the stage's narrow it; a superset is refused", () => {
    expect((effectiveRule(pub({ seats: ["security-manager", "authorizing-official"] }), o, "risk", "decide") as EffectiveRule).seats).toEqual(["authorizing-official"]);
    expect((effectiveRule(pub({ seats: ["security-manager"] }), o, "risk2", "decide") as { problem: string }).problem).toMatch(/org rule wide would widen the seats of risk2\/decide \(soc-analyst is not one of security-manager\)/);
  });
  test("an org rule alone may name the seats", () => {
    expect(effectiveRule(pub(), o, "triage", "publish")).toEqual({
      gate: "publish", stage: "publish", seats: ["soc-analyst"], quorum: 1, sod: [], options: null, from: { stage: false, org: ["onlyorg"] },
    });
    expect((effectiveRule(pub(), o, "investigation", "publish") as { problem: string }).problem).toMatch(/names no seats/);
  });
  test("an org rule may not lower a quorum", () => {
    expect((effectiveRule(pub({ seats: ["security-architect"], quorum: 2 }), o, "board", "decide") as { problem: string }).problem).toMatch(/org rule lower would lower the quorum of board\/decide from 2 to 1/);
  });
  test("an org rule on an ungated stage gives null", () => {
    expect(effectiveRule({ gate: null }, o, "investigation", "frame")).toBeNull();
  });
  test("signers on an ungated stage are refused", () => {
    expect((effectiveRule({ gate: null, signers: { seats: ["soc-analyst"] } }, null, "l", "s") as { problem: string }).problem).toMatch(/only a plan or publish gate names signers/);
  });
  test("the adopt gate takes no signers, from the stage or the org", () => {
    expect((effectiveRule({ gate: "adopt", signers: { seats: ["leader"] } }, null, "improve", "adopt") as { problem: string }).problem).toMatch(/adopt gate takes no signers/);
    expect((effectiveRule({ gate: "adopt" }, o, "improve", "adopt") as { problem: string }).problem).toMatch(/adopt gate takes no signers/);
    expect(effectiveRule({ gate: "adopt" }, null, "improve", "adopt")).toBeNull();
  });
  test("a plan gate at quorum 2 is refused, from the stage or the org", () => {
    expect((effectiveRule({ gate: "plan", signers: { seats: ["soc-analyst"], quorum: 2 } }, null, "l", "plan") as { problem: string }).problem).toMatch(/plan gate is signed by exactly one signer/);
    expect((effectiveRule({ gate: "plan", signers: { seats: ["soc-analyst"] } }, o, "investigation", "plan") as { problem: string }).problem).toMatch(/plan gate is signed by exactly one signer/);
  });
  test("not-system-owner, unknown clauses, requester, * and bad quorums are refused", () => {
    const p = (s: Record<string, unknown>) => (effectiveRule(pub(s), null, "l", "s") as { problem: string }).problem;
    expect(p({ seats: ["leader"], sod: ["not-system-owner"] })).toMatch(/not-system-owner is reserved/);
    expect(p({ seats: ["leader"], sod: ["nope"] })).toMatch(/"nope" is not a separation-of-duties clause/);
    expect(p({ seats: ["requester"] })).toMatch(/requester signs nothing/);
    expect(p({ seats: ["*"] })).toMatch(/"\*"/);
    expect(p({ seats: ["leader"], quorum: 0 })).toMatch(/quorum is an integer from 1 to 5/);
    expect(p({ seats: ["leader"], quorum: 1.5 })).toMatch(/quorum is an integer from 1 to 5/);
    expect(p({ seats: [] })).toMatch(/names no seats/);
    expect(p({ seats: Array.from({ length: 9 }, (_, i) => `s${String.fromCharCode(97 + i)}`) })).toMatch(/at most 8 seats/);
  });
  const options: DecisionOption[] = [
    { id: "authorize", title: "Authorize", conditions: "none", expiry: "required" },
    { id: "authorize-with-conditions", title: "Authorize with conditions", conditions: "required", expiry: "required" },
    { id: "deny", title: "Deny", conditions: "none", expiry: "none" },
  ];
  test("a decision gate carries its options; only a publish gate with signers has one", () => {
    expect((effectiveRule({ gate: "publish", signers: { seats: ["authorizing-official"] }, decision: { variant: "authorization", options } }, null, "a", "decide") as EffectiveRule).options).toEqual(options);
    expect((effectiveRule({ gate: "plan", signers: { seats: ["leader"] }, decision: { variant: "authorization", options } }, null, "a", "plan") as { problem: string }).problem).toMatch(/only a publish gate offers options/);
    expect((effectiveRule({ gate: "publish", decision: { variant: "authorization", options } }, null, "a", "decide") as { problem: string }).problem).toMatch(/names no seats/);
    const bad = (opts: unknown[]) => (effectiveRule({ gate: "publish", signers: { seats: ["leader"] }, decision: { variant: "risk", options: opts as DecisionOption[] } }, null, "a", "d") as { problem: string }).problem;
    expect(bad(options.slice(0, 1))).toMatch(/from 2 to 6 options/);
    expect(bad([...options, ...options.map((o2) => ({ ...o2, id: `${o2.id}-b` })), { ...options[0]!, id: "x" }])).toMatch(/from 2 to 6 options/);
    expect(bad([options[0], options[0]])).toMatch(/duplicate option id authorize/);
    expect(bad([options[0], { ...options[2]!, conditions: "sometimes" }])).toMatch(/conditions is none, allowed or required/);
    expect(bad([options[0], { ...options[2]!, expiry: "allowed" }])).toMatch(/expiry is none or required/);
    expect(bad([options[0], { ...options[2]!, id: "Deny" }])).toMatch(/option id "Deny" does not match/);
  });
});

describe("sodFailures and sodVerdict", () => {
  const o = org();
  const rule = (sod: SodClause[]) => effectiveRule({ gate: "publish", signers: { seats: ["soc-analyst", "authorizing-official"], sod } }, o, "x", "publish") as EffectiveRule;
  const me: Signer = { person: "synth-person" };
  const peer: Signer = { person: "synth-peer" };
  const owner: Signer = { person: "synth-owner" };
  test("not-author: the signer wrote an author's entry", () => {
    const ctx: SodContext = { requester: owner, authors: [{ signer: me, at: T0 }] };
    expect(sodFailures(o, rule(["not-author"]), me, T2, ctx)).toEqual([{ clause: "not-author", about: me }]);
    expect(sodFailures(o, rule(["not-author"]), peer, T2, ctx)).toEqual([]);
  });
  test("not-requester: the signer requested the case", () => {
    const ctx: SodContext = { requester: me, authors: [] };
    expect(sodFailures(o, rule(["not-requester"]), me, T2, ctx)).toEqual([{ clause: "not-requester", about: me }]);
    expect(sodFailures(o, rule(["not-requester"]), peer, T2, ctx)).toEqual([]);
  });
  test("not-same-team: a team of the signer now that an author held at the author's time, even after that hold ended", () => {
    // synth-peer held soc-l1 (team soc) until T1; synth-person holds soc-l2 (team soc) always
    const ctx: SodContext = { requester: owner, authors: [{ signer: peer, at: T0 }] };
    expect(sodFailures(o, rule(["not-same-team"]), me, T2, ctx)).toEqual([{ clause: "not-same-team", about: peer }]);
    // the same author at T1 sat in grc, so no failure
    expect(sodFailures(o, rule(["not-same-team"]), me, T2, { requester: owner, authors: [{ signer: peer, at: T1 }] })).toEqual([]);
    // the requester's team, at the requester's time
    expect(sodFailures(o, rule(["not-same-team"]), me, T2, { requester: peer, requested_at: T0, authors: [] })).toEqual([{ clause: "not-same-team", about: peer }]);
    expect(sodFailures(o, rule(["not-same-team"]), me, T2, { requester: peer, requested_at: T1, authors: [] })).toEqual([]);
  });
  test("each failing clause in SOD_CLAUSES order, each about named once", () => {
    const ctx: SodContext = { requester: me, authors: [{ signer: me, at: T0 }, { signer: me, at: T1 }] };
    expect(sodFailures(o, rule(["not-same-team", "not-requester", "not-author"]), me, T2, ctx)).toEqual([
      { clause: "not-author", about: me }, { clause: "not-requester", about: me }, { clause: "not-same-team", about: me },
    ]);
  });
  test("a person and a persona of the same id are different signers", () => {
    const ctx: SodContext = { requester: owner, authors: [{ signer: { persona: "synth-person" }, at: T0 }] };
    expect(sodFailures(o, rule(["not-author"]), me, T2, ctx)).toEqual([]);
  });
  test("sodVerdict: refused naming each clause, unless the single-signer policy waives them for a person", () => {
    const ctx: SodContext = { requester: me, authors: [{ signer: me, at: T0 }] };
    const v = sodVerdict(o, rule(["not-author", "not-requester"]), me, T2, ctx);
    expect("problem" in v && v.problem).toMatch(/not-author: synth-person.*not-requester: synth-person/);
    expect(sodVerdict(o, rule(["not-author"]), peer, T2, ctx)).toEqual({ by_policy: [] });
    const solo = org(body({ persons: [{ id: "synth-person", holds: [{ seat: "soc-l2" }] }], policy: { single_signer_sod: true } }));
    const r = effectiveRule({ gate: "publish", signers: { seats: ["soc-analyst"], sod: ["not-author", "not-requester"] } }, solo, "x", "publish") as EffectiveRule;
    expect(sodVerdict(solo, r, me, T2, ctx)).toEqual({ by_policy: ["not-author", "not-requester"] });
  });
  test("sodVerdict: the small org refuses the sole person and names the policy", () => {
    const small = smallOrg("synth-person");
    const r = effectiveRule({ gate: "publish", signers: { seats: ["soc-analyst"], sod: ["not-author"] } }, small, "x", "publish") as EffectiveRule;
    const v = sodVerdict(small, r, me, T2, { requester: me, authors: [{ signer: me, at: T0 }] });
    expect("problem" in v && v.problem).toMatch(/single_signer_sod: true/);
  });
  test("sodVerdict: never waives for a persona", () => {
    const s = orgOf({ ...withPersonas(), persons: [{ id: "synth-person", holds: [{ seat: "soc-l2" }] }], personas: [{ id: "persona-l1", seat: "soc-l1" }], policy: { single_signer_sod: true } });
    const r = effectiveRule({ gate: "publish", signers: { seats: ["soc-analyst"], sod: ["not-author"] } }, s, "x", "publish") as EffectiveRule;
    const v = sodVerdict(s, r, { persona: "persona-l1" }, T2, { requester: me, authors: [{ signer: { persona: "persona-l1" }, at: T0 }] });
    expect("problem" in v).toBe(true);
  });
});

describe("signoffProblem", () => {
  const authorize: DecisionOption = { id: "authorize", title: "Authorize", conditions: "none", expiry: "required" };
  const withConds: DecisionOption = { id: "authorize-with-conditions", title: "Authorize with conditions", conditions: "required", expiry: "required" };
  const transfer: DecisionOption = { id: "transfer", title: "Transfer", conditions: "allowed", expiry: "none" };
  const deny: DecisionOption = { id: "deny", title: "Deny", conditions: "none", expiry: "none" };
  const in30 = "2026-03-31T00:00:00.000Z";
  test("the option's rules", () => {
    expect(signoffProblem(authorize, [], in30, T2)).toBeNull();
    expect(signoffProblem(authorize, [], null, T2)).toMatch(/authorize needs an expiry/);
    expect(signoffProblem(authorize, ["c"], in30, T2)).toMatch(/authorize takes no conditions/);
    expect(signoffProblem(withConds, [], in30, T2)).toMatch(/authorize-with-conditions needs at least one condition/);
    expect(signoffProblem(withConds, ["patch within 30 days"], in30, T2)).toBeNull();
    expect(signoffProblem(deny, [], in30, T2)).toMatch(/deny takes no expiry/);
    expect(signoffProblem(deny, [], null, T2)).toBeNull();
    expect(signoffProblem(transfer, [], null, T2)).toBeNull();
    expect(signoffProblem(transfer, ["insurer"], null, T2)).toBeNull();
  });
  test("conditions: at most 8, each 1..500 characters", () => {
    expect(signoffProblem(withConds, Array.from({ length: 8 }, (_, i) => `c${i}`), in30, T2)).toBeNull();
    expect(signoffProblem(withConds, Array.from({ length: 9 }, (_, i) => `c${i}`), in30, T2)).toMatch(/at most 8 conditions/);
    expect(signoffProblem(withConds, [""], in30, T2)).toMatch(/from 1 to 500 characters/);
    expect(signoffProblem(withConds, ["x".repeat(500)], in30, T2)).toBeNull();
    expect(signoffProblem(withConds, ["x".repeat(501)], in30, T2)).toMatch(/from 1 to 500 characters/);
  });
  test("expiry: an ISO instant 1..1095 days after the sign-off", () => {
    expect(signoffProblem(authorize, [], "next year", T2)).toMatch(/expiry is not an ISO instant/);
    expect(signoffProblem(authorize, [], "2026-03-01T12:00:00.000Z", T2)).toMatch(/from 1 to 1095 days after/);
    expect(signoffProblem(authorize, [], "2026-03-02T00:00:00.000Z", T2)).toBeNull();
    expect(signoffProblem(authorize, [], "2029-02-28T00:00:00.000Z", T2)).toBeNull(); // 1095 days
    expect(signoffProblem(authorize, [], "2029-03-01T00:00:00.000Z", T2)).toMatch(/from 1 to 1095 days after/);
    expect(signoffProblem(authorize, [], "2026-01-01T00:00:00.000Z", T2)).toMatch(/from 1 to 1095 days after/);
  });
  test("a note of at most 2000 characters", () => {
    expect(signoffProblem(deny, [], null, T2, "x".repeat(2000))).toBeNull();
    expect(signoffProblem(deny, [], null, T2, "x".repeat(2001))).toMatch(/note is at most 2000 characters/);
  });
});

describe("quorumOf and decisionOf", () => {
  const options: DecisionOption[] = [
    { id: "approve", title: "Approve", conditions: "none", expiry: "none" },
    { id: "approve-with-conditions", title: "Approve with conditions", conditions: "required", expiry: "none" },
    { id: "accept", title: "Accept", conditions: "allowed", expiry: "required" },
    { id: "reject", title: "Reject", conditions: "none", expiry: "none" },
  ];
  const rule = (quorum: number, opts: DecisionOption[] | null = options): EffectiveRule =>
    ({ gate: "publish", stage: "decide", seats: ["security-architect"], quorum, sod: [], options: opts, from: { stage: true, org: [] } });
  const so = (seq: number, signer: Signer, over: Partial<SignOff> = {}): SignOff => ({ seq, signer, seat: "architect", ...over });
  const a: Signer = { persona: "persona-architect" };
  const b: Signer = { persona: "persona-ea" };
  const p: Signer = { person: "synth-person" };

  test("quorum counts distinct signers by their latest sign-off", () => {
    expect(quorumOf(rule(2, null), [so(1, p), so(2, p, { seat: "other" })])).toEqual({ met: false, counted: [so(2, p, { seat: "other" })] });
    expect(quorumOf(rule(2, null), [so(1, p), so(2, a)]).met).toBe(true);
    expect(quorumOf(rule(1, null), []).met).toBe(false);
  });
  test("quorum 1: the one signer's option", () => {
    expect(decisionOf(rule(1), [so(4, a, { option: "approve" })])).toEqual({
      option: "approve", conditions: [], expiry: null, signed_by: [{ seq: 4, seat: "architect", signer: a }],
    });
  });
  test("no option named yet, or not enough signers: null", () => {
    expect(decisionOf(rule(1), [])).toBeNull();
    expect(decisionOf(rule(2), [so(4, a, { option: "approve" })])).toBeNull();
  });
  test("quorum 2: disagreement waits; a change of mind by the latest sign-off decides", () => {
    expect(decisionOf(rule(2), [so(4, a, { option: "approve" }), so(5, b, { option: "reject" })])).toBeNull();
    expect(decisionOf(rule(2), [so(4, a, { option: "approve" }), so(5, b, { option: "reject" }), so(6, b, { option: "approve", simulated: true })])).toEqual({
      option: "approve", conditions: [], expiry: null, signed_by: [{ seq: 4, seat: "architect", signer: a }, { seq: 6, seat: "architect", signer: b, simulated: true }],
    });
  });
  test("one signer twice does not make a quorum of two", () => {
    expect(decisionOf(rule(2), [so(4, p, { option: "approve" }), so(5, p, { option: "approve" })])).toBeNull();
  });
  test("conditions: the sorted, deduplicated union; nine refused", () => {
    const d = decisionOf(rule(2), [
      so(4, a, { option: "approve-with-conditions", conditions: ["zeta", "alpha"] }),
      so(5, p, { option: "approve-with-conditions", conditions: ["alpha", "mu"], by_policy: ["not-author"] }),
    ]);
    expect(d).toEqual({
      option: "approve-with-conditions", conditions: ["alpha", "mu", "zeta"], expiry: null,
      signed_by: [{ seq: 4, seat: "architect", signer: a }, { seq: 5, seat: "architect", signer: p, by_policy: ["not-author"] }],
    });
    const nine = decisionOf(rule(2), [
      so(4, a, { option: "approve-with-conditions", conditions: ["c1", "c2", "c3", "c4", "c5"] }),
      so(5, b, { option: "approve-with-conditions", conditions: ["c5", "c6", "c7", "c8", "c9"] }),
    ]);
    expect((nine as { problem: string }).problem).toMatch(/9 conditions; a decision holds at most 8/);
  });
  test("expiry: the earliest of the signers'", () => {
    const d = decisionOf(rule(2), [
      so(4, a, { option: "accept", expiry: "2027-01-01T00:00:00.000Z" }),
      so(5, b, { option: "accept", expiry: "2026-06-01T00:00:00.000Z" }),
    ]);
    expect(d && "option" in d && d.expiry).toBe("2026-06-01T00:00:00.000Z");
  });
  test("the option's required and none rules hold on the decision", () => {
    expect((decisionOf(rule(1), [so(4, a, { option: "approve-with-conditions" })]) as { problem: string }).problem).toMatch(/approve-with-conditions needs at least one condition/);
    expect((decisionOf(rule(1), [so(4, a, { option: "accept" })]) as { problem: string }).problem).toMatch(/accept needs an expiry/);
    expect((decisionOf(rule(1), [so(4, a, { option: "reject", expiry: "2027-01-01T00:00:00.000Z" })]) as { problem: string }).problem).toMatch(/reject takes no expiry/);
    expect((decisionOf(rule(1), [so(4, a, { option: "approve", conditions: ["x"] })]) as { problem: string }).problem).toMatch(/approve takes no conditions/);
    expect((decisionOf(rule(1), [so(4, a, { option: "maybe" })]) as { problem: string }).problem).toMatch(/maybe is not an option of this gate/);
  });
  test("a gate with no options has no decision", () => {
    expect((decisionOf(rule(1, null), [so(4, a)]) as { problem: string }).problem).toMatch(/offers no options/);
  });
});

test("org.ts is browser-safe: it imports only from src/core and bundles for the browser", async () => {
  const file = `${import.meta.dir}/../../src/core/org.ts`;
  const text = await Bun.file(file).text();
  const specs = [...text.matchAll(/^import[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]);
  expect(specs).toEqual(["./canonical", "./state/guards"]);
  const result = await Bun.build({ entrypoints: [file], target: "browser", throw: false });
  expect(result.success).toBe(true);
});
