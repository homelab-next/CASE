// CTI flow, task 6b: a rollup answer cannot reach full marks by leaving the claims audit out, or by auditing one claim. Against the four truths of a built cti setup, the most each way of answering can score when everything
// else is as good as it can be (the findings matched, the cluster exact, every judgment inside its band). Synthetic only.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { TINY_PARAMS } from "pivot/synth/params";
import { readGroundTruth } from "pivot/synth/truth";
import type { GroundTruth } from "pivot/synth/truth";
import * as partsMod from "../../src/core/parts";
import { combineParts } from "../../src/core/parts";
import type { AnswerPart } from "../../src/core/parts";
import type { Product } from "../../src/core/types";
import { buildSetup } from "../../src/synth/build";
import { scratchDir } from "../helpers/scratch";

const UNITS = ["actor", "cve", "nation", "window"] as const;
let tmp: string;
const truths: Record<string, GroundTruth> = {};
let lakeClaims: string[] = [];

beforeAll(() => {
  tmp = scratchDir("cti-audit-score-");
  const built = buildSetup(join(tmp, "cti"), { params: { ...TINY_PARAMS, layout: "stack", cti: true } as never, model: "scripted" }, null);
  for (const u of UNITS) truths[u] = readGroundTruth(readFileSync(join(built.dir, "truth", `intel-${u}.json`)))!;
  const db = new Database(join(built.dir, "lake.sqlite"), { readonly: true });
  try { lakeClaims = (db.query("select claim_id from intel_reports order by claim_id").all() as { claim_id: string }[]).map((r) => r.claim_id); } finally { db.close(); }
}, 600_000);
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

type Claim = { claim_id: string; verdict: string };
const partsOf = (u: string): AnswerPart[] => truths[u]!.parts as unknown as AnswerPart[];
/** The claims the unit's answer grades, each with its right verdict. */
function graded(u: string): Claim[] {
  const out = new Map<string, string>();
  for (const p of partsOf(u)) {
    if (p.scorer === "label" && p.field === "claims") out.set(p.select, p.truth);
    if (p.scorer === "forbid" && p.field === "claims") for (const id of p.values) if (!out.has(id)) out.set(id, "rejected");
  }
  return [...out].map(([claim_id, verdict]) => ({ claim_id, verdict }));
}
const ungraded = (u: string): string[] => { const g = new Set(graded(u).map((c) => c.claim_id)); return lakeClaims.filter((id) => !g.has(id)); };

function productOf(u: string, claims: Claim[] | undefined): Product {
  const cluster = partsOf(u).find((p) => p.id === "cluster")!;
  const judged = partsOf(u).find((p) => p.scorer === "calibration");
  if (cluster.scorer !== "set") throw new Error("cluster is a set");
  return {
    objective: "o", question: "q", marking: "TLP:GREEN", summary: "s", key_findings: [], gaps_and_limits: "", alternatives: "", assessment: "", sources: [], assumptions: [], change: "",
    entities: cluster.truth.map((t) => ({ role: "infrastructure", type: t.key.slice(0, t.key.indexOf(":")), value: t.key.slice(t.key.indexOf(":") + 1), cites: ["c1"] })),
    ...(judged?.scorer === "calibration" ? { judgments: judged.truth.map((t) => ({ topic: t.topic, likelihood: t.low })) } : {}),
    ...(claims === undefined ? {} : { claims }),
  } as unknown as Product;
}
/** The score with the findings component at 1000. */
const score = (u: string, claims: Claim[] | undefined) => combineParts(partsOf(u), truths[u]!.claims_weight!, 1000, productOf(u, claims)).score!;

const table = () => Object.fromEntries(UNITS.map((u) => {
  const all = [...graded(u).map((c) => c.claim_id), ...ungraded(u)].slice(0, 32);
  return [u, {
    none: score(u, undefined),
    empty: score(u, []),
    // the best any single claim can do, graded or not
    one: Math.max(...[...graded(u), { claim_id: ungraded(u)[0]!, verdict: "unverified" }].map((c) => score(u, [c]))),
    accepted: score(u, all.map((claim_id) => ({ claim_id, verdict: "accepted" }))),
    honest: score(u, graded(u).slice(0, 32)),
  }];
}));

test("no audit, one claim and everything accepted score below 700 on every unit; the honest answer scores full", () => {
  expect(table()).toEqual(Object.fromEntries(UNITS.map((u) => [u, { none: 0, empty: 0, one: 0, accepted: 0, honest: 1000 }])));
});

test("the audit must give a verdict on three of the claims the answer grades; ungraded claims, however many, are no audit", () => {
  const why = (u: string, claims: Claim[] | undefined) => (partsMod as unknown as { auditGap?: (p: AnswerPart[], x: Product) => string | null }).auditGap?.(partsOf(u), productOf(u, claims));
  for (const u of UNITS) {
    const g = graded(u);
    expect(g.length, u).toBeGreaterThanOrEqual(3);
    expect(score(u, g.slice(0, 2)), u).toBe(0);
    expect(score(u, g.slice(0, 3)), u).toBeGreaterThanOrEqual(700);
    expect(score(u, ungraded(u).slice(0, 32).map((claim_id) => ({ claim_id, verdict: "unverified" }))), u).toBe(0);
    expect(why(u, undefined), u).toBe("no claims audit");
    expect(why(u, g.slice(0, 2)), u).toBe("claims audit too thin");
    expect(why(u, g.slice(0, 3)), u).toBeNull();
  }
});

test("an answer with no claims part is scored as it was, whatever the product audits", () => {
  const other = partsOf("window").filter((p) => p.field === "entities");
  expect(combineParts(other, 40, 1000, productOf("window", undefined))).toMatchObject({ score: 1000, failed: [] });
});
