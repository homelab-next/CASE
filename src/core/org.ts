// The org model, pure and browser-safe: who holds which seat when, which seats sign which gate, separation of duties and the decision a
// gate's signers make. The sign-off commands, the fold, verify and the GUI all call this one file. It reads no file and no clock: the
// NICE roles index (seat kinds, work role → seat kind) is given by the caller, and every time is the entry's `ts`.
import { isPlainObject } from "./canonical";
import { isStr } from "./state/guards";

// ---------- constants ----------
export const SOD_CLAUSES = ["not-author", "not-requester", "not-same-team"] as const;
export type SodClause = (typeof SOD_CLAUSES)[number];
/** Reserved for the systems register (slice 21), refused until then. */
export const RESERVED_SOD = ["not-system-owner"] as const;
export const VIEWS = ["analyst", "requester", "leader"] as const;
export type View = (typeof VIEWS)[number];
/** The small-org default's one seat acts as every seat kind; refused in an org file. */
export const ALL_SEATS = "*";
export const SMALL_ORG_ID = "small-org";
/** The seat kind that may sign nothing. */
export const REQUESTER = "requester";
/** Seat kinds that sign but are no NICE work role's seat (slice 23): the HR partner of an insider inquiry and the white cell of an exercise; (slice 24) the custodian of evidence and the authorizer of a matter. A seat may act as one with no work role to justify it. */
export const NO_ROLE_SEAT_KINDS: readonly string[] = ["hr-partner", "white-cell", "custodian", "authorizer"];
export const ID_PATTERN = /^[a-z][a-z0-9-]{0,47}$/;
export const ORG_LIMITS = { units: 16, teams: 32, seats: 128, persons: 64, personas: 64, gates: 64, seats_per_rule: 8, acts_as: 8, holds: 16 } as const;
export const QUORUM_MAX = 5;
export const DECISION_LIMITS = { options_min: 2, options_max: 6, conditions: 8, condition_chars: 500, note_chars: 2000, expiry_min_days: 1, expiry_max_days: 1095 } as const;
export const OPTION_CONDITIONS = ["none", "allowed", "required"] as const;
export const OPTION_EXPIRY = ["none", "required"] as const;

// ---------- shapes ----------
export interface Signers { seats: string[]; quorum: number; sod: SodClause[]; each_seat?: true }
export interface DecisionOption { id: string; title: string; conditions: (typeof OPTION_CONDITIONS)[number]; expiry: (typeof OPTION_EXPIRY)[number] }
export interface OrgSeat { id: string; team: string; title: string; work_roles: string[]; acts_as: string[]; views: View[] }
export interface Org {
  id: string; title: string; version: number; synthetic: boolean;
  units: { id: string; title: string }[];
  teams: { id: string; unit: string | null; title: string }[];
  seats: OrgSeat[];
  persons: { id: string; holds: { seat: string; from: string | null; to: string | null }[] }[];
  personas: { id: string; seat: string; plays: string | null }[];
  gates: { id: string; loop: string; stage: string; signers: Partial<Signers> }[];
  policy: { single_signer_sod: boolean };
}
export type Signer = { person: string } | { persona: string };
export interface EffectiveRule {
  gate: "plan" | "publish" | "handoff"; stage: string; seats: string[]; quorum: number; sod: SodClause[]; options: DecisionOption[] | null; each_seat?: true;
  from: { stage: boolean; org: string[] };
}
/** Who requested the case and who authored it, from the case's own ledger (computed by the fold). The requester's team is judged at
 *  `requested_at` (the `case.created` time), or at the sign-off's time when it is not given. */
export interface SodContext { requester: Signer; requested_at?: string; authors: { signer: Signer; at: string }[] }
export interface SodFailure { clause: SodClause; about: Signer }
/** One sign-off as the decision sees it: a `gate.signed` entry's seq, actor and choice. */
export interface SignOff {
  seq: number; signer: Signer; seat: string; option?: string; conditions?: string[]; expiry?: string | null; simulated?: true; by_policy?: SodClause[];
}
export interface SignedBy { seq: number; seat: string; signer: Signer; simulated?: true; by_policy?: SodClause[] }
export interface Decision { option: string; conditions: string[]; expiry: string | null; signed_by: SignedBy[] }
export interface OrgContext { synthetic: boolean; seatKinds: ReadonlySet<string>; roleSeat: ReadonlyMap<string, string> }

type Problem = { problem: string };

// ---------- small helpers ----------
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
export const isInstant = (x: unknown): x is string => typeof x === "string" && ISO.test(x) && !Number.isNaN(Date.parse(x));
const ms = (x: string): number => Date.parse(x);
const DAY = 86_400_000;
const nonEmpty = (x: unknown): x is string => typeof x === "string" && x.trim().length > 0;
export const signerId = (s: Signer): string => ("person" in s ? s.person : s.persona);
export const signerKey = (s: Signer): string => ("person" in s ? `person:${s.person}` : `persona:${s.persona}`);
export const sameSigner = (a: Signer, b: Signer): boolean => signerKey(a) === signerKey(b);
const idProblem = (what: string, id: unknown): string | null =>
  isStr(id) && ID_PATTERN.test(id) ? null : `the ${what} id ${JSON.stringify(id)} does not match ${ID_PATTERN.source}`;
const unknownKey = (what: string, o: Record<string, unknown>, keys: readonly string[]): string | null => {
  const k = Object.keys(o).find((x) => !keys.includes(x));
  return k === undefined ? null : `${what} has an unknown key "${k}"`;
};
const firstDuplicate = (xs: readonly string[]): string | null => {
  const seen = new Set<string>();
  for (const x of xs) { if (seen.has(x)) return x; seen.add(x); }
  return null;
};
/** An optional list: [] when absent, null when present but not a list. */
const optList = (o: Record<string, unknown>, key: string): unknown[] | null => (o[key] === undefined ? [] : Array.isArray(o[key]) ? (o[key] as unknown[]) : null);

// ---------- the signers of a rule (an org rule's or a stage's) ----------
/** Checks a `signers` mapping; `seatKinds` is given when the caller can check kinds (an org file), else only the shape is checked. */
export function signersProblem(what: string, s: unknown, seatKinds: ReadonlySet<string> | null): string | null {
  if (!isPlainObject(s)) return `${what}: signers is a mapping of seats, quorum and sod`;
  const extra = unknownKey(`${what}: signers`, s, ["seats", "quorum", "sod", "each_seat"]);
  if (extra) return extra;
  if (s.seats !== undefined) {
    if (!Array.isArray(s.seats) || !s.seats.every(isStr)) return `${what}: seats is a list of seat kinds`;
    if (s.seats.length > ORG_LIMITS.seats_per_rule) return `${what} names ${s.seats.length} seats; a rule names at most ${ORG_LIMITS.seats_per_rule} seats`;
    for (const k of s.seats) {
      if (k === ALL_SEATS) return `${what} names "${ALL_SEATS}"; only the small-org default's seat acts as every seat kind`;
      if (k === REQUESTER) return `${what} names requester; requester signs nothing`;
      if (seatKinds !== null && !seatKinds.has(k)) return `${what} names ${JSON.stringify(k)}, which is not a seat kind`;
    }
    const dup = firstDuplicate(s.seats);
    if (dup) return `${what} names seat ${dup} twice`;
  }
  if (s.quorum !== undefined && !(Number.isInteger(s.quorum) && (s.quorum as number) >= 1 && (s.quorum as number) <= QUORUM_MAX)) {
    return `${what}: quorum is an integer from 1 to ${QUORUM_MAX}`;
  }
  if (s.each_seat !== undefined && s.each_seat !== true) return `${what}: each_seat is true or absent`;
  if (s.sod !== undefined) {
    if (!Array.isArray(s.sod)) return `${what}: sod is a list of separation-of-duties clauses`;
    for (const c of s.sod) {
      if ((RESERVED_SOD as readonly unknown[]).includes(c)) return `${what}: not-system-owner is reserved until the systems register (slice 21) says who owns a system`;
      if (!(SOD_CLAUSES as readonly unknown[]).includes(c)) return `${what}: ${JSON.stringify(c)} is not a separation-of-duties clause (${SOD_CLAUSES.join(", ")})`;
    }
    const dup = firstDuplicate(s.sod as string[]);
    if (dup) return `${what} names clause ${dup} twice`;
  }
  return null;
}

// ---------- orgProblem / orgOf ----------
const TOP_KEYS = ["kind", "id", "title", "about", "version", "synthetic", "units", "teams", "seats", "persons", "personas", "gates", "policy"];

/** The first reason an org file's body does not load, or null. */
export function orgProblem(body: unknown, ctx: OrgContext): string | null {
  if (!isPlainObject(body)) return "an org is a mapping";
  const extra = unknownKey("the org", body, TOP_KEYS);
  if (extra) return extra;
  if (body.kind !== undefined && body.kind !== "org") return `the org's kind is org, not ${JSON.stringify(body.kind)}`;
  const idp = idProblem("org", body.id);
  if (idp) return idp;
  if (body.id === SMALL_ORG_ID) return `${SMALL_ORG_ID} is the default's id; an org file takes another`;
  if (!nonEmpty(body.title)) return `org ${body.id as string} has no title`;
  if (body.about !== undefined && !isStr(body.about)) return "the org's about is text";
  if (!(Number.isInteger(body.version) && (body.version as number) >= 1)) return "the org's version is a positive integer";
  if (body.synthetic !== undefined && typeof body.synthetic !== "boolean") return "synthetic is true or false";
  const synthetic = body.synthetic === true;
  if (synthetic && !ctx.synthetic) return `org ${body.id as string} is synthetic; a synthetic org loads only in a synthetic setup`;

  // units
  const units = optList(body, "units");
  if (units === null) return "units is a list";
  if (units.length > ORG_LIMITS.units) return `the org lists ${units.length} units; at most ${ORG_LIMITS.units}`;
  for (const u of units) {
    if (!isPlainObject(u)) return "each unit is a mapping of id and title";
    const p = unknownKey(`unit ${String(u.id)}`, u, ["id", "title"]) ?? idProblem("unit", u.id) ?? (nonEmpty(u.title) ? null : `unit ${String(u.id)} has no title`);
    if (p) return p;
  }
  const unitIds = units.map((u) => (u as { id: string }).id);
  const du = firstDuplicate(unitIds);
  if (du) return `duplicate unit id ${du}`;

  // teams
  const teams = body.teams;
  if (!Array.isArray(teams)) return "teams is a list";
  if (teams.length > ORG_LIMITS.teams) return `the org lists ${teams.length} teams; at most ${ORG_LIMITS.teams}`;
  for (const t of teams) {
    if (!isPlainObject(t)) return "each team is a mapping of id, unit and title";
    const p = unknownKey(`team ${String(t.id)}`, t, ["id", "unit", "title"]) ?? idProblem("team", t.id) ?? (nonEmpty(t.title) ? null : `team ${String(t.id)} has no title`);
    if (p) return p;
    if (t.unit !== undefined && t.unit !== null && !unitIds.includes(t.unit as string)) return `team ${t.id as string} is in unit ${String(t.unit)}, which the org does not list`;
  }
  const teamIds = teams.map((t) => (t as { id: string }).id);
  const dt = firstDuplicate(teamIds);
  if (dt) return `duplicate team id ${dt}`;

  // seats
  const seats = body.seats;
  if (!Array.isArray(seats)) return "seats is a list";
  if (seats.length > ORG_LIMITS.seats) return `the org lists ${seats.length} seats; at most ${ORG_LIMITS.seats}`;
  for (const s of seats) {
    if (!isPlainObject(s)) return "each seat is a mapping of id, team, title, work_roles, acts_as and views";
    const id = String(s.id);
    const p = unknownKey(`seat ${id}`, s, ["id", "team", "title", "work_roles", "acts_as", "views"]) ?? idProblem("seat", s.id) ?? (nonEmpty(s.title) ? null : `seat ${id} has no title`);
    if (p) return p;
    if (!teamIds.includes(s.team as string)) return `seat ${id} is in team ${String(s.team)}, which the org does not list`;
    if (!Array.isArray(s.work_roles) || !s.work_roles.every(isStr)) return `seat ${id}: work_roles is a list of NICE work role ids`;
    for (const w of s.work_roles) if (!ctx.roleSeat.has(w)) return `seat ${id} names work role ${w}, which is not a NICE v2.2.0 work role`;
    const dw = firstDuplicate(s.work_roles);
    if (dw) return `seat ${id} names work role ${dw} twice`;
    if (!Array.isArray(s.acts_as) || !s.acts_as.every(isStr) || s.acts_as.length === 0) return `seat ${id}: acts_as is a list of one or more seat kinds`;
    if (s.acts_as.length > ORG_LIMITS.acts_as) return `seat ${id} acts as ${s.acts_as.length} seat kinds; at most ${ORG_LIMITS.acts_as}`;
    const roles = s.work_roles;
    for (const k of s.acts_as) {
      if (k === ALL_SEATS) return `seat ${id} acts as "${ALL_SEATS}"; only the small-org default's seat acts as every seat kind`;
      if (k !== REQUESTER && !ctx.seatKinds.has(k)) return `seat ${id} acts as ${JSON.stringify(k)}, which is not a seat kind`;
      if (k !== REQUESTER && !NO_ROLE_SEAT_KINDS.includes(k) && !roles.some((w) => ctx.roleSeat.get(w) === k)) {
        return `seat ${id} acts as ${k}, which none of its work roles (${roles.join(", ") || "none"}) justifies`;
      }
    }
    const da = firstDuplicate(s.acts_as);
    if (da) return `seat ${id} acts as ${da} twice`;
    if (!Array.isArray(s.views) || !s.views.every((v) => (VIEWS as readonly unknown[]).includes(v))) return `seat ${id}: views is a list of ${VIEWS.join(", ")} (got ${JSON.stringify(s.views)})`;
    const dv = firstDuplicate(s.views as string[]);
    if (dv) return `seat ${id} names view ${dv} twice`;
  }
  const seatIds = seats.map((s) => (s as { id: string }).id);
  const ds = firstDuplicate(seatIds);
  if (ds) return `duplicate seat id ${ds}`;

  // persons
  const persons = body.persons;
  if (!Array.isArray(persons)) return "persons is a list";
  if (persons.length > ORG_LIMITS.persons) return `the org lists ${persons.length} persons; at most ${ORG_LIMITS.persons}`;
  for (const p of persons) {
    if (!isPlainObject(p)) return "each person is a mapping of id and holds";
    const id = String(p.id);
    const q = unknownKey(`person ${id}`, p, ["id", "holds"]) ?? idProblem("person", p.id);
    if (q) return q;
    if (!Array.isArray(p.holds)) return `person ${id}: holds is a list`;
    if (p.holds.length > ORG_LIMITS.holds) return `person ${id} has ${p.holds.length} holds; at most ${ORG_LIMITS.holds}`;
    for (const h of p.holds) {
      if (!isPlainObject(h)) return `person ${id}: each hold is a mapping of seat, from and to`;
      const r = unknownKey(`person ${id}'s hold`, h, ["seat", "from", "to"]);
      if (r) return r;
      if (!seatIds.includes(h.seat as string)) return `person ${id} holds seat ${String(h.seat)}, which the org does not list`;
      for (const k of ["from", "to"] as const) if (h[k] !== undefined && h[k] !== null && !isInstant(h[k])) return `person ${id}'s hold of ${h.seat as string}: ${k} is not an ISO instant`;
      if (isInstant(h.from) && isInstant(h.to) && ms(h.to) <= ms(h.from)) return `person ${id}'s hold of ${h.seat as string}: its window ends before it starts`;
    }
  }
  const personIds = persons.map((p) => (p as { id: string }).id);
  const dp = firstDuplicate(personIds);
  if (dp) return `duplicate person id ${dp}`;

  // personas
  const personas = optList(body, "personas");
  if (personas === null) return "personas is a list";
  if (personas.length > 0 && !synthetic) return "a real org lists no personas; personas play seats only in a synthetic org";
  if (personas.length > ORG_LIMITS.personas) return `the org lists ${personas.length} personas; at most ${ORG_LIMITS.personas}`;
  for (const p of personas) {
    if (!isPlainObject(p)) return "each persona is a mapping of id, seat and plays";
    const id = String(p.id);
    const q = unknownKey(`persona ${id}`, p, ["id", "seat", "plays"]) ?? idProblem("persona", p.id);
    if (q) return q;
    if (personIds.includes(id)) return `persona ${id} has the id of a person; a signer's id names one of them`;
    if (!seatIds.includes(p.seat as string)) return `persona ${id} plays seat ${String(p.seat)}, which the org does not list`;
    const pp = p.plays === undefined || p.plays === null ? null : idProblem("plays", p.plays);
    if (pp) return pp;
  }
  const dpp = firstDuplicate(personas.map((p) => (p as { id: string }).id));
  if (dpp) return `duplicate persona id ${dpp}`;

  // gate rules
  const gates = optList(body, "gates");
  if (gates === null) return "gates is a list";
  if (gates.length > ORG_LIMITS.gates) return `the org lists ${gates.length} gate rules; at most ${ORG_LIMITS.gates}`;
  const byPlace = new Map<string, string>();
  for (const g of gates) {
    if (!isPlainObject(g)) return "each gate rule is a mapping of id, loop, stage and signers";
    const id = String(g.id);
    const q = unknownKey(`rule ${id}`, g, ["id", "loop", "stage", "signers"]) ?? idProblem("rule", g.id) ?? idProblem("loop", g.loop) ?? idProblem("stage", g.stage);
    if (q) return q;
    const sp = signersProblem(`rule ${id}`, g.signers, ctx.seatKinds);
    if (sp) return sp;
    const s = g.signers as Record<string, unknown>;
    if (s.seats === undefined && s.quorum === undefined && s.sod === undefined) return `rule ${id} names no seats, quorum or clause`;
    if (Array.isArray(s.seats) && s.seats.length === 0) return `rule ${id} names no seats; leave seats out to keep the stage's`;
    const place = `${g.loop as string}/${g.stage as string}`;
    const other = byPlace.get(place);
    if (other !== undefined) return `rules ${other} and ${id} both name ${place}; an org has at most one rule per loop and stage`;
    byPlace.set(place, id);
  }
  const dg = firstDuplicate(gates.map((g) => (g as { id: string }).id));
  if (dg) return `duplicate rule id ${dg}`;

  // policy
  if (body.policy !== undefined) {
    if (!isPlainObject(body.policy)) return "policy is a mapping";
    const q = unknownKey("policy", body.policy, ["single_signer_sod"]);
    if (q) return q;
    const s = body.policy.single_signer_sod;
    if (s !== undefined && typeof s !== "boolean") return "policy.single_signer_sod is true or false";
    if (s === true && (persons.length !== 1 || personas.length > 0)) return "single_signer_sod is allowed only in an org of one person and no persona";
  }
  return null;
}

type Raw = Record<string, unknown>;
const raws = (x: unknown): Raw[] => (Array.isArray(x) ? (x as Raw[]) : []);
const strs = (x: unknown): string[] => (Array.isArray(x) ? [...(x as string[])] : []);
const orNull = (x: unknown): string | null => (typeof x === "string" ? x : null);

/** The org a body that `orgProblem` passed describes, with every default filled. */
export function orgOf(body: unknown): Org {
  const b = body as Raw;
  const policy = isPlainObject(b.policy) ? b.policy : {};
  return {
    id: b.id as string, title: b.title as string, version: b.version as number, synthetic: b.synthetic === true,
    units: raws(b.units).map((u) => ({ id: u.id as string, title: u.title as string })),
    teams: raws(b.teams).map((t) => ({ id: t.id as string, unit: orNull(t.unit), title: t.title as string })),
    seats: raws(b.seats).map((s) => ({
      id: s.id as string, team: s.team as string, title: s.title as string, work_roles: strs(s.work_roles), acts_as: strs(s.acts_as), views: strs(s.views) as View[],
    })),
    persons: raws(b.persons).map((p) => ({ id: p.id as string, holds: raws(p.holds).map((h) => ({ seat: h.seat as string, from: orNull(h.from), to: orNull(h.to) })) })),
    personas: raws(b.personas).map((p) => ({ id: p.id as string, seat: p.seat as string, plays: orNull(p.plays) })),
    gates: raws(b.gates).map((g) => {
      const s = g.signers as Raw;
      return {
        id: g.id as string, loop: g.loop as string, stage: g.stage as string,
        signers: {
          ...(s.seats !== undefined ? { seats: strs(s.seats) } : {}),
          ...(s.quorum !== undefined ? { quorum: s.quorum as number } : {}),
          ...(s.sod !== undefined ? { sod: strs(s.sod) as SodClause[] } : {}),
          ...(s.each_seat === true ? { each_seat: true as const } : {}),
        },
      };
    }),
    policy: { single_signer_sod: policy.single_signer_sod === true },
  };
}

/** The small-org default: one team `me`, one seat `me` acting as every seat kind with every view; every human holds it at every time. */
export function smallOrg(user: string): Org {
  return {
    id: SMALL_ORG_ID, title: "Small org", version: 1, synthetic: false, units: [],
    teams: [{ id: "me", unit: null, title: "Me" }],
    seats: [{ id: "me", team: "me", title: "Me", work_roles: [], acts_as: [ALL_SEATS], views: [...VIEWS] }],
    persons: [{ id: user, holds: [{ seat: "me", from: null, to: null }] }],
    personas: [], gates: [], policy: { single_signer_sod: false },
  };
}

// ---------- who holds what ----------
const covers = (h: { from: string | null; to: string | null }, at: string): boolean =>
  (h.from === null || ms(h.from) <= ms(at)) && (h.to === null || ms(at) < ms(h.to));

/** The seats a signer holds at `at`: a person's holds whose window covers it (`to` exclusive), a persona's one seat. A seat acting as
 *  every kind (only the small-org default's) is held by every person at every time. */
export function seatsHeld(org: Org, who: Signer, at: string): OrgSeat[] {
  if ("persona" in who) {
    const p = org.personas.find((x) => x.id === who.persona);
    return p ? org.seats.filter((s) => s.id === p.seat) : [];
  }
  const ids = new Set<string>();
  for (const s of org.seats) if (s.acts_as.includes(ALL_SEATS)) ids.add(s.id);
  for (const h of org.persons.find((p) => p.id === who.person)?.holds ?? []) if (covers(h, at)) ids.add(h.seat);
  return org.seats.filter((s) => ids.has(s.id));
}

const seatAccepts = (seat: OrgSeat, rule: EffectiveRule): boolean =>
  seat.acts_as.includes(ALL_SEATS) || seat.acts_as.some((k) => k !== REQUESTER && rule.seats.includes(k));

/** Why `signer` may not sign `rule`'s gate as `seat` at `at`, or null. */
export function qualifies(org: Org, rule: EffectiveRule, signer: Signer, seat: string, at: string): string | null {
  const s = org.seats.find((x) => x.id === seat);
  if (!s) return `org ${org.id} has no seat ${seat}`;
  if (!seatsHeld(org, signer, at).some((x) => x.id === seat)) return `${signerId(signer)} does not hold seat ${seat} at ${at}`;
  if (!seatAccepts(s, rule)) return `seat ${seat} acts as ${s.acts_as.join(", ")}; this gate needs ${rule.seats.join(" or ")}`;
  return null;
}

/** The seat a sign-off is in: the one named (when it qualifies), else the only seat held at `at` that the rule accepts. */
export function signingSeat(org: Org, rule: EffectiveRule, signer: Signer, at: string, seat?: string): { seat: string } | Problem {
  if (seat !== undefined) {
    const p = qualifies(org, rule, signer, seat, at);
    return p === null ? { seat } : { problem: p };
  }
  const ok = seatsHeld(org, signer, at).filter((s) => seatAccepts(s, rule)).map((s) => s.id);
  if (ok.length === 1) return { seat: ok[0]! };
  if (ok.length === 0) return { problem: `${signerId(signer)} holds no seat this gate accepts (${rule.seats.join(", ")}) at ${at}` };
  return { problem: `${signerId(signer)} holds ${ok.length} seats this gate accepts; name the seat: ${ok.join(", ")}` };
}

// ---------- the effective rule ----------
export interface StageGate {
  gate: "plan" | "publish" | "adopt" | null;
  signers?: Partial<Signers>;
  decision?: { variant: string; options: DecisionOption[] };
}

function optionsProblem(where: string, options: unknown): string | null {
  if (!Array.isArray(options) || options.length < DECISION_LIMITS.options_min || options.length > DECISION_LIMITS.options_max) {
    return `${where}: a decision gate offers from ${DECISION_LIMITS.options_min} to ${DECISION_LIMITS.options_max} options`;
  }
  for (const o of options) {
    if (!isPlainObject(o)) return `${where}: each option is a mapping of id, title, conditions and expiry`;
    const p = unknownKey(`option ${String(o.id)}`, o, ["id", "title", "conditions", "expiry"]) ?? idProblem("option", o.id);
    if (p) return `${where}: ${p}`;
    if (!nonEmpty(o.title)) return `${where}: option ${o.id as string} has no title`;
    if (!(OPTION_CONDITIONS as readonly unknown[]).includes(o.conditions)) return `${where}: option ${o.id as string}: conditions is none, allowed or required`;
    if (!(OPTION_EXPIRY as readonly unknown[]).includes(o.expiry)) return `${where}: option ${o.id as string}: expiry is none or required`;
  }
  const dup = firstDuplicate(options.map((o) => (o as { id: string }).id));
  return dup ? `${where}: duplicate option id ${dup}` : null;
}

/** The rule a gated stage's sign-offs follow: the stage's signers strengthened by the org's rule for this loop and stage. Null for a gate
 *  that names no signers anywhere (today's gate); a problem for a rule that cannot be used. An org can narrow the seats, raise the quorum
 *  and add clauses; widening the seats or lowering the quorum is refused. */
export function effectiveRule(stage: StageGate, org: Org | null, loop: string, stageId: string): EffectiveRule | null | Problem {
  const where = `${loop}/${stageId}`;
  const orgRule = org?.gates.find((g) => g.loop === loop && g.stage === stageId) ?? null;
  if (stage.gate === null) {
    if (stage.signers !== undefined) return { problem: `${where}: only a plan or publish gate names signers` };
    if (stage.decision !== undefined) return { problem: `${where}: only a publish gate offers options` };
    return null;
  }
  if (stage.gate === "adopt") {
    if (stage.signers !== undefined || stage.decision !== undefined || orgRule !== null) return { problem: `${where}: the adopt gate takes no signers in this slice` };
    return null;
  }
  if (stage.signers === undefined && stage.decision === undefined && orgRule === null) return null;
  if (stage.decision !== undefined && stage.gate !== "publish") return { problem: `${where}: only a publish gate offers options` };
  const sp = stage.signers === undefined ? null : signersProblem(where, stage.signers, null);
  if (sp) return { problem: sp };
  const op = orgRule === null ? null : signersProblem(`${where}: org rule ${orgRule.id}`, orgRule.signers, null);
  if (op) return { problem: op };

  const stageSeats = stage.signers?.seats ?? [];
  const orgSeats = orgRule?.signers.seats ?? [];
  if (stageSeats.length > 0 && orgSeats.length > 0) {
    const wide = orgSeats.find((k) => !stageSeats.includes(k));
    if (wide !== undefined) return { problem: `org rule ${orgRule!.id} would widen the seats of ${where} (${wide} is not one of ${stageSeats.join(", ")})` };
  }
  const seats = orgSeats.length > 0 ? [...orgSeats] : [...stageSeats];
  if (seats.length === 0) return { problem: `${where}: the gate names no seats; its stage or the org's rule names who signs` };
  const stageQuorum = stage.signers?.quorum ?? 1;
  const orgQuorum = orgRule?.signers.quorum;
  if (orgQuorum !== undefined && orgQuorum < stageQuorum) return { problem: `org rule ${orgRule!.id} would lower the quorum of ${where} from ${stageQuorum} to ${orgQuorum}` };
  const quorum = Math.max(stageQuorum, orgQuorum ?? 1);
  const eachSeat = stage.signers?.each_seat === true || orgRule?.signers.each_seat === true;
  if (eachSeat && quorum !== seats.length) return { problem: `${where}: each_seat needs one signer from each of the ${seats.length} seats named; its quorum is ${quorum}, and it must be ${seats.length}` };
  if (eachSeat && seats.length < 2) return { problem: `${where}: each_seat names at least two seat kinds` };
  const named = new Set<string>([...(stage.signers?.sod ?? []), ...(orgRule?.signers.sod ?? [])]);
  const sod = SOD_CLAUSES.filter((c) => named.has(c));
  let options: DecisionOption[] | null = null;
  if (stage.decision !== undefined) {
    const p = optionsProblem(where, stage.decision.options);
    if (p) return { problem: p };
    options = stage.decision.options.map((o) => ({ id: o.id, title: o.title, conditions: o.conditions, expiry: o.expiry }));
  }
  return { gate: stage.gate, stage: stageId, seats, quorum, sod, options, ...(eachSeat ? { each_seat: true as const } : {}), from: { stage: stage.signers !== undefined, org: orgRule ? [orgRule.id] : [] } };
}

/**
 * The rule the approvals of an action follow (slice 25): the execute stage's declared signers (each_seat, one signer from each seat kind) strengthened by the org's rule for this loop and stage, as a gate's are.
 * An execute stage is no gate (it signs nothing itself), so the rule is made as a publish gate's and read for its seats, quorum and each_seat only. A problem when the stage names none or is not each_seat.
 */
export function executeRule(stage: { signers?: Partial<Signers> }, org: Org | null, loop: string, stageId: string): EffectiveRule | Problem {
  if (stage.signers === undefined) return { problem: `${loop}/${stageId}: an execute stage names the seats that approve an action` };
  const r = effectiveRule({ gate: "publish", signers: stage.signers }, org, loop, stageId);
  if (r === null) return { problem: `${loop}/${stageId}: an execute stage names the seats that approve an action` };
  if ("problem" in r) return r;
  if (r.each_seat !== true) return { problem: `${loop}/${stageId}: the approvals of an action are each_seat: one signer from each of its seats` };
  return r;
}

/**
 * The rule a handoff's acceptance follows (slice 19): its declared signers strengthened by the org's rule for the stage key `handoff-<id>`, as a stage's
 * are. Null for a handoff that names none (a spawn, a notify); a problem when the rule cannot be used. Quorum is 1, and the only clause is not-requester.
 */
export function handoffRule(signers: Partial<Signers> | undefined, org: Org | null, loop: string, handoffId: string): EffectiveRule | null | Problem {
  if (signers === undefined) return null;
  const r = effectiveRule({ gate: "publish", signers }, org, loop, `handoff-${handoffId}`);
  if (r === null || "problem" in r) return r;
  if (r.quorum !== 1) return { problem: `${loop}/handoff-${handoffId}: a handoff is accepted by one signer (quorum 1)` };
  return { ...r, gate: "handoff" };
}

// ---------- each_seat (slice 24, C9) ----------
/** The rule's seat kinds a seat of the org can sign as: what it acts as that the rule names (a seat acting as every kind covers all of them). */
function kindsFor(org: Org, rule: EffectiveRule, seatId: string): string[] {
  const seat = org.seats.find((x) => x.id === seatId);
  if (seat === undefined) return [];
  return seat.acts_as.includes(ALL_SEATS) ? [...rule.seats] : rule.seats.filter((k) => seat.acts_as.includes(k));
}
/** Why the signers (the latest of each, with the seat each signs as) cannot sit at an each_seat gate: they must cover DISTINCT seat kinds the rule names, one each.
 *  Null for a rule without each_seat, and while the signers so far still can. */
export function eachSeatProblem(org: Org, rule: EffectiveRule, signoffs: readonly { signer: Signer; seat: string }[]): string | null {
  if (rule.each_seat !== true) return null;
  const latest = new Map<string, { signer: Signer; seat: string }>();
  for (const s of signoffs) latest.set(signerKey(s.signer), s);
  const people = [...latest.values()];
  const options = people.map((p) => kindsFor(org, rule, p.seat));
  const taken = new Map<string, number>();
  const place = (i: number, seen: Set<string>): boolean => {
    for (const k of options[i]!) {
      if (seen.has(k)) continue;
      seen.add(k);
      const holder = taken.get(k);
      if (holder === undefined || place(holder, seen)) { taken.set(k, i); return true; }
    }
    return false;
  };
  for (let i = 0; i < people.length; i++) {
    if (!place(i, new Set())) {
      const p = people[i]!;
      return `this gate needs one signer from each of its seats (${rule.seats.join(", ")}), each kind once; ${signerId(p.signer)} signs as ${p.seat}, and ${options[i]!.length === 0 ? "that seat covers none of them" : `every kind it covers (${options[i]!.join(", ")}) is already covered by another signer`}`;
    }
  }
  return null;
}

// ---------- separation of duties ----------
const teamsOf = (org: Org, who: Signer, at: string): Set<string> => new Set(seatsHeld(org, who, at).map((s) => s.team));

/** Each clause of the rule the signer fails at `at`, in SOD_CLAUSES order, with whom it is about (each about once per clause). A team is
 *  judged at each one's own time: the signer's at `at`, an author's at their entry, the requester's at `requested_at`. */
export function sodFailures(org: Org, rule: EffectiveRule, signer: Signer, at: string, ctx: SodContext): SodFailure[] {
  const out: SodFailure[] = [];
  for (const clause of rule.sod) {
    if (clause === "not-author") {
      if (ctx.authors.some((a) => sameSigner(a.signer, signer))) out.push({ clause, about: signer });
    } else if (clause === "not-requester") {
      if (sameSigner(ctx.requester, signer)) out.push({ clause, about: ctx.requester });
    } else {
      const mine = teamsOf(org, signer, at);
      const seen = new Set<string>();
      for (const o of [{ signer: ctx.requester, at: ctx.requested_at ?? at }, ...ctx.authors]) {
        const key = signerKey(o.signer);
        if (seen.has(key)) continue;
        if ([...teamsOf(org, o.signer, o.at)].some((t) => mine.has(t))) { seen.add(key); out.push({ clause, about: o.signer }); }
      }
    }
  }
  return out;
}

/** Whether a signer passes the rule's clauses: refused naming each failing clause and whom it is about, or passed with the clauses the
 *  single-signer policy waived (a person only, in an org whose policy says so). */
export function sodVerdict(org: Org, rule: EffectiveRule, signer: Signer, at: string, ctx: SodContext): { by_policy: SodClause[] } | (Problem & { failures: SodFailure[] }) {
  const failures = sodFailures(org, rule, signer, at, ctx);
  if (failures.length === 0) return { by_policy: [] };
  if (org.policy.single_signer_sod && "person" in signer) return { by_policy: SOD_CLAUSES.filter((c) => failures.some((f) => f.clause === c)) };
  const named = failures.map((f) => `${f.clause}: ${signerId(f.about)}`).join("; ");
  const hint = "person" in signer && org.personas.length === 0
    ? "; another person signs, or an org of one person sets policy single_signer_sod: true"
    : "";
  return { problem: `separation of duties: ${named}${hint}`, failures };
}

// ---------- sign-offs and the decision ----------
/** Why one sign-off's choice breaks the option's rules or the limits, or null. `at` is the sign-off's time. */
export function signoffProblem(option: DecisionOption, conditions: readonly string[], expiry: string | null, at: string, note?: string): string | null {
  if (conditions.length > DECISION_LIMITS.conditions) return `a sign-off gives at most ${DECISION_LIMITS.conditions} conditions`;
  for (const c of conditions) {
    if (!isStr(c) || c.length < 1 || c.length > DECISION_LIMITS.condition_chars) return `each condition is from 1 to ${DECISION_LIMITS.condition_chars} characters`;
  }
  if (option.conditions === "none" && conditions.length > 0) return `${option.id} takes no conditions`;
  if (option.conditions === "required" && conditions.length === 0) return `${option.id} needs at least one condition`;
  if (option.expiry === "none" && expiry !== null) return `${option.id} takes no expiry`;
  if (option.expiry === "required" && expiry === null) return `${option.id} needs an expiry`;
  if (expiry !== null) {
    if (!isInstant(expiry)) return "the expiry is not an ISO instant";
    const days = (ms(expiry) - ms(at)) / DAY;
    if (days < DECISION_LIMITS.expiry_min_days || days > DECISION_LIMITS.expiry_max_days) {
      return `the expiry is from ${DECISION_LIMITS.expiry_min_days} to ${DECISION_LIMITS.expiry_max_days} days after the sign-off`;
    }
  }
  if (note !== undefined && note.length > DECISION_LIMITS.note_chars) return `a note is at most ${DECISION_LIMITS.note_chars} characters`;
  return null;
}

/** The latest sign-off of each distinct signer, in seq order. The caller gives only the sign-offs of the current wait (and draft). */
export function latestSignOffs(signoffs: readonly SignOff[]): SignOff[] {
  const latest = new Map<string, SignOff>();
  for (const s of signoffs) {
    const k = signerKey(s.signer);
    const prev = latest.get(k);
    if (prev === undefined || s.seq > prev.seq) latest.set(k, s);
  }
  return [...latest.values()].sort((a, b) => a.seq - b.seq);
}

/** Whether the distinct signers reach the rule's quorum (for a gate with no options). */
export function quorumOf(rule: EffectiveRule, signoffs: readonly SignOff[]): { met: boolean; counted: SignOff[] } {
  const counted = latestSignOffs(signoffs);
  return { met: counted.length >= rule.quorum, counted };
}

const signedBy = (s: SignOff): SignedBy => ({
  seq: s.seq, seat: s.seat, signer: s.signer,
  ...(s.simulated ? { simulated: true as const } : {}),
  ...(s.by_policy && s.by_policy.length > 0 ? { by_policy: [...s.by_policy] } : {}),
});

/** The decision code computes from the signers' latest sign-offs: the option `quorum` of them name, the sorted deduplicated union of
 *  their conditions and the earliest of their expiries. Null while no option has its quorum, or more than one has (they disagree). */
export function decisionOf(rule: EffectiveRule, signoffs: readonly SignOff[]): Decision | null | Problem {
  if (rule.options === null) return { problem: "this gate offers no options; it has no decision" };
  const options = rule.options;
  const latest = latestSignOffs(signoffs);
  const stray = latest.find((s) => s.option !== undefined && !options.some((o) => o.id === s.option));
  if (stray) return { problem: `${stray.option!} is not an option of this gate (${options.map((o) => o.id).join(", ")})` };
  const reached = options.filter((o) => latest.filter((s) => s.option === o.id).length >= rule.quorum);
  if (reached.length !== 1) return null;
  const option = reached[0]!;
  const by = latest.filter((s) => s.option === option.id);
  const conditions = [...new Set(by.flatMap((s) => s.conditions ?? []))].sort();
  if (conditions.length > DECISION_LIMITS.conditions) return { problem: `the signers give ${conditions.length} conditions; a decision holds at most ${DECISION_LIMITS.conditions}` };
  const expiries = by.map((s) => s.expiry ?? null).filter((e): e is string => e !== null).sort((a, b) => ms(a) - ms(b));
  const expiry = expiries[0] ?? null;
  if (option.conditions === "none" && conditions.length > 0) return { problem: `${option.id} takes no conditions` };
  if (option.conditions === "required" && conditions.length === 0) return { problem: `${option.id} needs at least one condition` };
  if (option.expiry === "none" && expiry !== null) return { problem: `${option.id} takes no expiry` };
  if (option.expiry === "required" && expiry === null) return { problem: `${option.id} needs an expiry` };
  return { option: option.id, conditions, expiry, signed_by: by.map(signedBy) };
}
