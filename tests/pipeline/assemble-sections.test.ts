// flow.sections on the engine (a live draft always cites a card, since a finding must; a person's edit can remove every cite): a draft lacking a required section is refused live; an omitted optional one is recorded and shown (product.md, the case list, verify); code builds the sources section; a person's edit
// keeps the rule; verify holds a ledger whose hashes were recomputed to the same rule.
import { afterEach, expect, test } from "bun:test";
import { cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { canonical } from "../../src/core/canonical";
import type { Json } from "../../src/core/canonical";
import { sha256Hex } from "../../src/core/hash";
import { latestDraft } from "../../src/core/state";
import type { Entry, Product } from "../../src/core/types";
import { verifyCase, verifySections, sectionsLines } from "../../src/core/verify";
import { reviseDraft } from "../../src/pipeline/revise";
import { narrativeMarkdown } from "../../src/web/markdown";
import { calls, call, flowRig, FRAME, G1, G2, human, planOut, say } from "../helpers/flow-rig";
import type { FlowRig } from "../helpers/flow-rig";
import { scratchDir } from "../helpers/scratch";
import { rewrite } from "../helpers/signed-case";

let rig: FlowRig | null = null;
let tmp: string | null = null;
afterEach(() => { rig?.close(); rig = null; if (tmp !== null) rmSync(tmp, { recursive: true, force: true }); tmp = null; });

const finding = (claim: string, cites: string[]) =>
  call("propose_assessment", { claim, likelihood: "likely", confidence: "high", confidence_basis: "the record", cites, assumptions: [], reasoning: "matches" });
const text = (s: string, t: string, cites: string[] = []) => call("propose_narrative", { section: s, text: t, cites });
const out = (extra: Record<string, unknown>) => say({ done: true, change_kind: "first judgment", change_detail: "first", assumptions: ["the records are current"], note: "n", ...extra });
const BODY = [calls(finding("it is internal", ["c1"]), finding("it talks to the proxy", ["c2"]), text("summary", "all clear", ["c1"]), ...["gaps_and_limits", "alternatives", "assessment"].map((x) => text(x, "stated")))];
const FLOW = { caps: { token_budget: 600000 }, sections: { required: ["narrative", "sources"], optional: ["outlook", "ransomware"] } };
const NAR = { id: "narrative", text: "what happened", cites: ["c1"] };

async function toAssemble(analyst: unknown[], flow: Record<string, unknown> | null = FLOW) {
  rig?.close();
  rig = flowRig({ orchestrator: [say(FRAME)], planner: [say(planOut())], "researcher-g1": G1, "researcher-g2": G2, analyst: analyst as never }, flow);
  rig.engine.start(human);
  await rig.engine.advance();
  rig.engine.acceptPlan({ actor: human, budgets: { s3: 1 } });
  return rig.engine.advance();
}

test("a draft that leaves out a required section is refused with the missing ids and no draft is written", async () => {
  const at = await toAssemble([...BODY, out({ sections: [{ id: "outlook", text: "calm", cites: [] }] })]);
  expect(at.pause_reason).toBe("Assemble: the loop requires the sections narrative, sources, and this draft lacks narrative");
  expect(latestDraft(rig!.s.state)).toBeNull();
  const none = await toAssemble([...BODY, out({})]);
  expect(none.pause_reason).toBe("Assemble: the loop requires the sections narrative, sources, and this draft lacks narrative");
});

test("a whitespace text, a duplicate, a text one over the cap and a card that is not in the case are refused; an undeclared id, an unknown key and a typed sources section fail the schema", async () => {
  const stalls = async (sections: unknown[]) => (await toAssemble([...BODY, out({ sections }), out({ sections })])).pause_reason;
  expect(await stalls([{ ...NAR, text: "   " }])).toBe('Assemble: section "narrative" has no text');
  expect(await stalls([NAR, NAR])).toBe('Assemble: section "narrative" appears twice');
  expect(await stalls([{ ...NAR, text: "x".repeat(4001) }])).toBe('Assemble: section "narrative" is 4001 characters; the most is 4000');
  expect(await stalls([{ ...NAR, cites: ["c77"] }])).toBe('Assemble: section "narrative" cites c77, which is not a card of this case');
  expect(await stalls([NAR, { id: "appendix", text: "t", cites: [] }])).toContain("output failed its schema twice");
  expect(await stalls([{ ...NAR, title: "t" }])).toContain("output failed its schema twice");
  expect(await stalls([NAR, { id: "sources", text: "the lake", cites: [] }])).toContain("the sources section is built by code from the cited cards: leave it out");
  expect(latestDraft(rig!.s.state)).toBeNull();
});

test("a loop that declares no sections gives the answer schema it always had", async () => {
  const bad = out({ sections: [NAR] });
  const at = await toAssemble([...BODY, bad, bad], { caps: { token_budget: 600000 } });
  expect(at.pause_reason).toContain("output failed its schema twice");
});

test("omitted optional sections are recorded by code and shown; code builds sources from the cited cards; sections are in the declared order; verify agrees", async () => {
  await toAssemble([...BODY, out({ sections: [{ id: "ransomware", text: "none seen", cites: [] }, { ...NAR, cites: ["c3"] }] })]);
  const d = latestDraft(rig!.s.state)!;
  expect(d.product.sections!.map((x) => x.id)).toEqual(["narrative", "sources", "ransomware"]);
  expect(d.product.sections_omitted).toEqual(["outlook"]);
  expect(d.cited).toContain("c3");
  const sources = d.product.sections![1]!;
  expect(sources.cites).toEqual(["c1", "c2", "c3"]);
  for (const id of ["c1", "c2", "c3"]) expect(sources.text).toContain(`[${id}]`);
  expect(sources.text.split("\n").every((l) => l.startsWith("- "))).toBe(true);
  const md = narrativeMarkdown(rig!.s.state, { sources: [] } as never);
  expect(md).toContain("## Narrative\n\nwhat happened");
  expect(md).toContain("sections omitted: outlook");
  expect(md.indexOf("## Narrative")).toBeLessThan(md.indexOf("## Sources\n"));
  expect(md.indexOf("## Sources\n")).toBeLessThan(md.indexOf("## Ransomware"));
  expect(verifyCase(rig!.s.dir).ok).toBe(true);
  const v = verifySections(rig!.s.dir);
  expect(v).toMatchObject({ ok: true, checked: true, problems: [], omitted: ["outlook"] });
  expect(sectionsLines(v)).toEqual(["sections: ok, every draft holds the sections the loop this run bound declares", "sections omitted: outlook"]);
});

test("a person's edit keeps the rule: the sources section and the omitted list are rebuilt by code, and an emptied required section is refused", async () => {
  await toAssemble([...BODY, out({ sections: [NAR, { id: "outlook", text: "calm", cites: [] }] })]);
  const d = latestDraft(rig!.s.state)!;
  const edit = (product: Product) => reviseDraft(rig!.s, rig!.deps.loops!.current("flowed")!.pipeline, { product, reason: "edit", actor: human });
  expect(() => edit({ ...d.product, sections: d.product.sections!.map((x) => (x.id === "narrative" ? { ...x, text: " " } : x)) })).toThrow('section "narrative" has no text');
  expect(() => edit((({ sections: _gone, ...rest }) => rest)(d.product))).toThrow("lacks narrative");
  const bare = { ...d.product, summary: "all clear, said anew", key_findings: d.product.key_findings.map((f) => ({ ...f, cites: [] })), sections: d.product.sections!.map((x) => (x.id === "sources" ? x : { ...x, cites: [] })) };
  expect(() => edit(bare)).toThrow("the sources section lists the sources the product cites, and this draft cites no card");
  const made = edit({ ...d.product, sections: d.product.sections!.filter((x) => x.id !== "outlook").map((x) => (x.id === "sources" ? { ...x, text: "typed by the person" } : x)) });
  expect(made.product.sections!.map((x) => x.id)).toEqual(["narrative", "sources"]);
  expect(made.product.sections![1]).toEqual(d.product.sections![1]!);
  expect(made.product.sections_omitted).toEqual(["outlook", "ransomware"]);
  expect(verifySections(rig!.s.dir)).toMatchObject({ ok: true, omitted: ["outlook", "ransomware"] });
});

/** A copy of the case with the draft's product changed, every hash that named the old draft recomputed and the chain rebuilt: only the sections rule can name it. */
function forged(change: (p: Record<string, unknown>) => void): string {
  tmp ??= scratchDir("sections-forgery-");
  const dir = join(tmp, `c${Math.random().toString(36).slice(2)}`);
  cpSync(rig!.s.dir, dir, { recursive: true });
  rewrite(dir, (es) => {
    const d = es.findLast((e) => e.type === "draft.revised") as Extract<Entry, { type: "draft.revised" }>;
    const old = d.payload.draft.hash;
    change(d.payload.draft.product as unknown as Record<string, unknown>);
    const made = sha256Hex(canonical(d.payload.draft.product as unknown as Json));
    return JSON.parse(JSON.stringify(es).replaceAll(old, made)) as Entry[];
  });
  return dir;
}

test("verify names a forged product by the same rule, over a ledger whose hashes were recomputed", async () => {
  await toAssemble([...BODY, out({ sections: [NAR] })]);
  const first = (change: (p: Record<string, unknown>) => void): string => {
    const dir = forged(change);
    expect(verifyCase(dir).ok).toBe(true);
    const v = verifySections(dir);
    expect(v.ok).toBe(false);
    return v.problems[0]!.replace(/^entry \d+: draft \d+: /, "");
  };
  const sections = (p: Record<string, unknown>) => p.sections as { id: string; text: string; cites: string[] }[];
  expect(first((p) => { p.sections = sections(p).filter((x) => x.id !== "narrative"); })).toBe("the loop requires the sections narrative, sources, and this draft lacks narrative");
  expect(first((p) => { delete p.sections; delete p.sections_omitted; })).toContain("lacks narrative, sources");
  expect(first((p) => { delete p.sections_omitted; })).toBe("the product records sections omitted (none) and the draft omits (outlook, ransomware)");
  expect(first((p) => { sections(p)[0]!.text = "  "; })).toBe('section "narrative" has no text');
  expect(first((p) => { sections(p)[1]!.text += "\n- another source: [c1]"; })).toBe("the sources section is not the list code builds from the cards the product cites");
  expect(first((p) => { (sections(p)[0] as unknown as Record<string, unknown>).title = "t"; })).toContain('holds "title"');
  expect(first((p) => { sections(p).push({ id: "appendix", text: "t", cites: [] }); })).toContain('section "appendix" is not one this loop declares');
  expect(sectionsLines(verifySections(forged((p) => { delete p.sections_omitted; })))[0]).toStartWith("sections: BROKEN: ");
});

test("verify names sections in a product of a loop that declares none", async () => {
  await toAssemble([...BODY, out({})], { caps: { token_budget: 600000 } });
  expect(verifySections(rig!.s.dir)).toEqual({ ok: true, checked: false, problems: [], omitted: [] });
  expect(sectionsLines(verifySections(rig!.s.dir))).toEqual([]);
  const v = verifySections(forged((p) => { p.sections = [NAR]; }));
  expect(v.problems[0]).toContain("this loop declares no sections");
});

test("a card a text names but does not cite is refused live and in a person's edit", async () => {
  const at = await toAssemble([...BODY, out({ sections: [{ id: "narrative", text: "see [c99]", cites: [] }] })]);
  expect(at.pause_reason).toBe('Assemble: section "narrative" names c99, which is not a card of this case');
  expect(latestDraft(rig!.s.state)).toBeNull();
  await toAssemble([...BODY, out({ sections: [NAR] })]);
  const d = latestDraft(rig!.s.state)!;
  const edit = (product: Product) => reviseDraft(rig!.s, rig!.deps.loops!.current("flowed")!.pipeline, { product, reason: "edit", actor: human });
  expect(() => edit({ ...d.product, summary: "as [c99] shows" })).toThrow("summary names c99, which is not a card of this case");
  expect(() => edit({ ...d.product, sections: d.product.sections!.map((x) => (x.id === "narrative" ? { ...x, text: "\u200b" } : x)) })).toThrow('section "narrative" has no text');
});

test("verify names a card named and not cited, a lowered marking and an invisible text over recomputed hashes", async () => {
  await toAssemble([...BODY, out({ sections: [NAR] })]);
  const first = (change: (p: Record<string, unknown>) => void): string => {
    const dir = forged(change);
    expect(verifyCase(dir).ok).toBe(true);
    return (verifySections(dir).problems[0] ?? "ok").replace(/^entry \d+: draft \d+: /, "");
  };
  const narrative = (p: Record<string, unknown>) => (p.sections as { text: string }[])[0]!;
  expect(first((p) => { narrative(p).text = "see [c99]"; })).toBe('section "narrative" names c99, which is not a card of this case');
  expect(first((p) => { p.summary = "see [c99]"; })).toBe("summary names c99, which is not a card of this case");
  expect(first((p) => { p.marking = "TLP:CLEAR"; })).toContain("the product is marked TLP:CLEAR, which is less restrictive than c");
  expect(first((p) => { narrative(p).text = "\u200b"; })).toBe('section "narrative" has no text');
});

test("an optional section the answer gives with no text is left out and recorded as omitted, however often; a required one with none is still refused", async () => {
  const empty = (id: string, t = "") => ({ id, text: t, cites: [] });
  await toAssemble([...BODY, out({ sections: [NAR, empty("outlook"), empty("ransomware", "  "), empty("outlook")] })]);
  const d = latestDraft(rig!.s.state)!;
  expect(d.product.sections!.map((x) => x.id)).toEqual(["narrative", "sources"]);
  expect(d.product.sections_omitted).toEqual(["outlook", "ransomware"]);
  expect(verifySections(rig!.s.dir).problems).toEqual([]);
  const at = await toAssemble([...BODY, out({ sections: [empty("narrative")] }), out({ sections: [empty("narrative")] })]);
  expect(at.pause_reason).toBe('Assemble: section "narrative" has no text');
});

test("a named section proposed with propose_narrative is refused saying where it goes", async () => {
  await toAssemble([calls(text("narrative", "what happened", ["c1"]), text("nonsense", "x")), ...BODY, out({ sections: [NAR] })]);
  const said = rig!.ofType("tool.returned").map((e) => e.payload.summary).filter((x) => x.startsWith("refused"));
  expect(said[0]).toContain('the named sections (narrative, outlook, ransomware) are not set with this tool: give them in your final answer\'s "sections"');
  expect(latestDraft(rig!.s.state)!.product.sections!.map((x) => x.id)).toContain("narrative");
});
