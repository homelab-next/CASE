// ATT&CK technique tags on cards: what a person may write, and what an agent may only propose. Every refusal says why in a line.
// A tag is a recorded claim that a card is evidence of a technique (card.tagged); a proposal (kind technique_tag) writes nothing to the card until a person accepts it.
import { ATTACK_DECISIONS, ATTACK_VERSION, MAX_OPEN_TAG_PROPOSALS_PER_CARD, tagRefusal } from "./attack";
import { Refused } from "./refused";
import type { CaseSession } from "./session";
import type { Actor } from "./types";

const ATTACK_DOMAIN = "enterprise-attack";

function cardOf(session: CaseSession, card: string) {
  const c = Object.hasOwn(session.state.cards, card) ? session.state.cards[card]! : null;
  if (c === null) throw new Refused(`there is no card ${card}`);
  return c;
}
const hasTag = (c: { techniques?: { technique: string }[] }, technique: string): boolean => (c.techniques ?? []).some((t) => t.technique === technique);
function checkNew(session: CaseSession, card: string, technique: string): void {
  if (!ATTACK_DECISIONS.matrices.includes(ATTACK_DOMAIN)) throw new Refused("ATT&CK Enterprise is not turned on for tags");
  const c = cardOf(session, card);
  const bad = tagRefusal(technique);
  if (bad !== null) throw new Refused(bad);
  if (hasTag(c, technique)) throw new Refused(`card ${card} already carries ${technique}`);
}

/** A person tags a card as evidence of a technique. */
export function tagCard(session: CaseSession, actor: Actor, input: { card: string; technique: string }): void {
  session.commit(() => {
    checkNew(session, input.card, input.technique);
    return [{ type: "card.tagged", actor, payload: { card: input.card, technique: input.technique, attack_version: ATTACK_VERSION, by: actor.id } }];
  });
}

/** A person takes a tag off a card, with a reason; the tag stays in the record. */
export function untagCard(session: CaseSession, actor: Actor, input: { card: string; technique: string; reason: string }): void {
  session.commit(() => {
    const c = cardOf(session, input.card);
    if (!hasTag(c, input.technique)) throw new Refused(`card ${input.card} does not carry ${input.technique}`);
    return [{ type: "card.untagged", actor, payload: { card: input.card, technique: input.technique, reason: input.reason.trim() === "" ? "removed" : input.reason } }];
  });
}

/** The open tag proposals on a card. */
export const openTagProposals = (session: CaseSession, card: string) =>
  Object.values(session.state.proposals).filter((p) => p.kind === "technique_tag" && p.status === "open" && p.card === card);

/** An agent suggests a tag. Nothing is written to the card; at most MAX_OPEN_TAG_PROPOSALS_PER_CARD stay open on one card. Returns the proposal id. */
export function proposeTag(session: CaseSession, actor: Actor, input: { card: string; technique: string; why: string }): string {
  if (!ATTACK_DECISIONS.agentMayPropose) throw new Refused("tags are a person's to make; an agent may not propose one");
  let made = "";
  session.commit((_state, ids) => {
    checkNew(session, input.card, input.technique);
    const why = input.why.trim();
    if (why === "") throw new Refused("say in one line what in the card shows the behaviour");
    const open = openTagProposals(session, input.card);
    if (open.some((p) => p.kind === "technique_tag" && p.technique === input.technique)) throw new Refused(`${input.technique} is already proposed for card ${input.card}`);
    if (open.length >= MAX_OPEN_TAG_PROPOSALS_PER_CARD) throw new Refused(`card ${input.card} already has ${MAX_OPEN_TAG_PROPOSALS_PER_CARD} tag proposals open: propose another only after a person decides one`);
    made = ids.next("proposal");
    return [{ type: "proposal.created", actor, payload: { proposal: { id: made, kind: "technique_tag", title: `${input.technique} on ${input.card}`, by: actor.id, card: input.card, technique: input.technique, attack_version: ATTACK_VERSION, why } } }];
  });
  return made;
}

/** A person accepts a tag proposal: the tag is written in the proposer's name as the claim, and the proposal is recorded accepted. */
export function acceptTagProposal(session: CaseSession, actor: Actor, proposal: string): void {
  if (actor.kind !== "human") throw new Refused("only a person accepts a tag proposal");
  session.commit(() => {
    const p = Object.hasOwn(session.state.proposals, proposal) ? session.state.proposals[proposal]! : null;
    if (p === null) throw new Refused(`unknown proposal: ${proposal}`);
    if (p.kind !== "technique_tag") throw new Refused(`proposal ${proposal} is not a technique tag`);
    if (p.status !== "open") throw new Refused(`proposal ${proposal} is ${p.status}, not open`);
    // a tag is never moved to another release silently: a proposal made against another release is rejected and made again
    if (p.attack_version !== ATTACK_VERSION) throw new Refused(`proposal ${proposal} was made against ATT&CK ${p.attack_version}, and this workbench has ${ATTACK_VERSION}: reject it and tag again`);
    const c = cardOf(session, p.card);
    const run = session.state.run.id;
    const link = run === null ? {} : { run };
    if (hasTag(c, p.technique)) return [{ type: "proposal.accepted", actor, ...link, payload: { proposal, budget: null } }];
    const bad = tagRefusal(p.technique);
    if (bad !== null) throw new Refused(bad);
    return [
      { type: "card.tagged", actor, ...link, payload: { card: p.card, technique: p.technique, attack_version: p.attack_version, by: p.by, proposal } },
      { type: "proposal.accepted", actor, ...link, payload: { proposal, budget: null } },
    ];
  });
}
