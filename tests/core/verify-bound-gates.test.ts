// Slice 17 final review, findings 2 and 5: verify recomputes every gate's rule from the run's bound stage manifest (its lock, and the bytes
// kept in the case) and the run's bound org, from the case alone, at every gate.passed as well as every gate.waiting. A run that bound a loop
// keeps each gated stage's manifest and names it on its gate.waiting (`manifest`), so a forged ledger cannot strip a rule together with the
// bytes it is read from. Here: the sample's investigation loop with its publish stage naming signers, under the small-org default (no org).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Json } from "../../src/core/canonical";
import { canonical } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { latestDraft } from "../../src/core/state";
import type { Actor, Entry, Product } from "../../src/core/types";
import { seatLines, verifyLedger, verifySeats } from "../../src/core/verify";
import { Workbench } from "../../src/core/workbench";
import { Providers } from "../../src/agents/providers";
import { ScriptedProvider } from "../../src/agents/providers/scripted";
import { compose } from "../../src/cli/compose";
import { loadConfig } from "../../src/modules/config";
import { Engine } from "../../src/pipeline/engine";
import type { StageEnd, StageRunner } from "../../src/pipeline/engine";
import type { Role } from "../../src/pipeline/manifests";
import { publishRunner } from "../../src/pipeline/stages/publish";
import { feedbackRunner } from "../../src/pipeline/stages/feedback";
import { PLAN, START, WINDOW } from "../helpers/tools-fixture";
import { sampleRoot } from "../helpers/sample-root";
import { readEntries, rewrite } from "../helpers/signed-case";

const human: Actor = { kind: "human", id: "analyst" };
const planner: Actor = { kind: "agent", id: "planner", stage: "plan", profile: "investigation", model: "m", effort: null, where: "machine" };
const PASS: Extract<StageEnd, { kind: "finished" }> = { kind: "finished", outcome: "pass", draft_hash: null, output: null, reason: null };
const TITLES = Array.from({ length: 8 }, (_, i) => ({ content: JSON.stringify({ title: `Title ${i + 1}`, note: `Note ${i + 1}` }) }));
const product: Product = {
  objective: "o", question: "q", marking: "TLP:AMBER", summary: "s", key_findings: [], gaps_and_limits: "gaps", alternatives: "alts", assessment: "assess",
  sources: [{ source: "assets", quality: "good" }], assumptions: ["a1"], change: "c",
};

let tmp: string;
let made = "";
beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "verify-bound-"));
  const dir = join(tmp, "work");
  const sample = sampleRoot(dir);
  appendFileSync(join(sample.root, "stages", "publish.yaml"), "signers:\n  seats: [soc-analyst]\n  quorum: 2\n  sod: []\n");
  const base = loadConfig({ env: {}, home: dir, repoRoot: dir });
  const config = { ...base, data_dir: join(dir, "wb"), roots: [{ path: sample.root, trusted: true, credentials: [] }], loops: { ...base.loops, store: join(dir, "wb", "loops"), imports: join(dir, "wb", "imported") } };
  let t = Date.parse("2026-11-20T10:00:00.000Z");
  const wb = Workbench.open(config.data_dir, { onError: () => {}, now: () => new Date((t += 1000)).toISOString() });
  const composed = compose(config, wb);
  try {
    if (composed.problems.length > 0) throw new Error(composed.problems.join("; "));
    const s = wb.createCase({ title: "t", asked: "a", why: "w", starting: [{ type: "address", value: START }], window: WINDOW, objective: null, marking: "TLP:GREEN" }, human);
    const pass = (): StageEnd => ({ ...PASS, draft_hash: latestDraft(s.state)?.hash ?? null });
    const runners: Partial<Record<Role, StageRunner>> = {
      frame: async () => PASS,
      plan: async () => { s.commit((_st, ids) => [{ type: "plan.proposed", actor: planner, payload: { plan: PLAN(ids.next("plan")) } }]); return PASS; },
      research: async () => PASS,
      assemble: async () => {
        const hash = sha256Hex(canonical(product as unknown as Json));
        s.commit((st) => [{ type: "draft.revised", actor: planner, payload: { draft: { n: st.drafts.length + 1, hash, author: planner, product, reason: "r" } } }]);
        return { ...PASS, draft_hash: hash };
      },
      checks: async () => pass(), evaluate: async () => pass(), challenge: async () => pass(), publish: publishRunner, feedback: feedbackRunner,
    };
    const deps = { ...composed.deps, providers: new Providers([new ScriptedProvider({ id: "scripted", scripts: [{ id: "sample-run", turns: TITLES.map((reply) => ({ actor: "publisher", reply })) }] })]) };
    const engine = Engine.open(s, deps, { runners });
    try {
      engine.start(human);
      await engine.advance();
      engine.acceptPlan({ actor: human, steps: ["s1"] });
      const at = await engine.advance();
      if (at.waiting !== "publish") throw new Error(`not at the publish gate: ${JSON.stringify(at)}`);
      engine.approve({ actor: human });
      engine.approve({ actor: { kind: "human", id: "second" } });
      await engine.advance();
      if (s.state.skipped.length > 0) throw new Error(JSON.stringify(s.state.skipped));
    } finally {
      engine.close();
    }
    made = join(tmp, "made");
    cpSync(s.dir, made, { recursive: true });
  } finally {
    composed.close();
    wb.close();
    sample.close();
  }
}, 120_000);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
const copy = (): string => {
  const to = join(tmp, `edit-${++n}`);
  cpSync(made, to, { recursive: true });
  return to;
};
const waitingAt = (es: Entry[], gate: string): Entry => es.find((e) => e.type === "gate.waiting" && (e.payload as { gate: string }).gate === gate)!;
/** The hash of the publish stage's manifest, as the run's lock names it. */
const publishStageHash = (dir: string): string => {
  const bound = readEntries(dir).find((e) => e.type === "loop.bound")!;
  const lock = JSON.parse(readFileSync(join(dir, "blobs", (bound.payload as { lock: { blob: string } }).lock.blob), "utf8")) as { items: { kind: string; id: string; hash: string }[] };
  return lock.items.find((i) => i.kind === "stage" && i.id === "publish")!.hash;
};
/** Drops every gate.signed, and the cause that named one. */
const unsigned = (xs: Entry[]): Entry[] => {
  const signed = new Set(xs.filter((x) => x.type === "gate.signed").map((x) => x.seq));
  return xs.filter((x) => !signed.has(x.seq)).map((x) => (x.cause !== null && signed.has(x.cause) ? { ...x, cause: null } : x));
};
const broken = (dir: string): string => {
  const r = verifySeats(dir);
  expect(r.ok).toBe(false);
  return r.problem!.reason;
};

test("the live run: each gate.waiting names its stage's kept manifest, the bytes are in the case, and it verifies", () => {
  const es = readEntries(made);
  const hash = publishStageHash(made);
  expect((waitingAt(es, "publish").payload as { manifest?: { blob: string } }).manifest?.blob).toBe(hash);
  expect((waitingAt(es, "plan").payload as { manifest?: unknown }).manifest).toBeDefined();
  expect(existsSync(join(made, "blobs", hash))).toBe(true);
  expect(seatLines(verifySeats(made))).toEqual(["seats: ok, 1 gate signed by seat (2 real, 0 simulated and not counted, 0 by policy)"]);
});

test("final review 5: the rule stripped from gate.waiting and its stage's bytes deleted, the sign-offs dropped, does not verify", () => {
  const dir = copy();
  rewrite(dir, (xs) => unsigned(xs).map((x) => {
    if (x.type !== "gate.waiting" || (x.payload as { gate: string }).gate !== "publish") return x;
    const { signers: _s, ...payload } = x.payload as Record<string, unknown>;
    return { ...x, payload } as Entry;
  }));
  rmSync(join(dir, "blobs", publishStageHash(dir)));
  expect(broken(dir)).toContain("the stage manifest of publish its run bound");
  expect(verifyLedger(join(dir, "ledger.sqlite"), join(dir, "blobs")).ok).toBe(false);
  // the manifest it names taken out too: the case's earlier gate named its own, so this one must
  const bare = copy();
  rewrite(bare, (xs) => unsigned(xs).map((x) => {
    if (x.type !== "gate.waiting" || (x.payload as { gate: string }).gate !== "publish") return x;
    const { signers: _s, manifest: _m, ...payload } = x.payload as Record<string, unknown>;
    return { ...x, payload } as Entry;
  }));
  rmSync(join(bare, "blobs", publishStageHash(bare)));
  expect(broken(bare)).toContain("a gate.waiting names no kept stage manifest, after this case's gates named theirs");
});

test("final review 2: a gate with a rule passed with no gate.waiting that records it, and no sign-off, does not verify", () => {
  const dir = copy();
  rewrite(dir, (xs) => unsigned(xs).filter((x) => x !== waitingAt(xs, "publish")));
  expect(broken(dir)).toContain("the publish gate's rule (soc-analyst, quorum 2) was passed with no wait that records it and no sign-off");
});
