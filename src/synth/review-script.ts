// The review loops of a synthetic setup (slice 17): what each is, the package it is given, and the scripted model's turns for its agent
// stages, made from the package's text alone (never a ground truth: a package has none). Frame reads the question as one goal over the
// case's window; the analyst lists the cards, states one finding that cites a part of the package, the four sections, and propose_options
// analysing every option of the loop's decision gate with a recommendation; the publisher gives a title and a note. No turn names a seat, a
// signer or who decides: the signers choose an option at the gate and code records the decision.
import type { SynthParams } from "pivot/synth/params";
import { splitDocument } from "../pipeline/person";
import type { TimeWindow } from "../core/types";
import { SYNTHETIC_PREFIX } from "./setup";

/** The scripted model a --scripted setup's review cases run on; written by `synth build` from the packages. */
export const REVIEW_SCRIPT = "synth-review";
/** The packages' version, as each is added with add_document. */
export const PACKAGE_VERSION = "v1";

/** One review loop: its id and title, its package (synth/documents/<document>.md), the question its case asks, its gate's option ids. */
export interface Review {
  loop: string; title: string; document: string; question: string; options: string[];
  /** The heading of the package's part the finding cites. */
  /** Each option's title, as the gate gives it. */
  titles: Record<string, string>;
  cites: string; claim: string; recommendation: string; analysis: Record<string, string>; summary: string; gaps: string; alternatives: string; assessment: string;
  /** A risk the record names, for a risk decision. */
  risk?: { statement: string; likelihood: string; impact: "low" | "moderate" | "high" };
}

export const REVIEWS: readonly Review[] = [
  {
    loop: "authorize-system", title: "Authorize a system", document: "authorize-system",
    question: "Should the payroll portal be authorized to operate, and on what conditions?",
    options: ["authorize", "authorize-with-conditions", "deny"],
    titles: { "authorize": "Authorize", "authorize-with-conditions": "Authorize with conditions", "deny": "Deny" },
    cites: "## The residual risk",
    claim: "the payroll portal's residual risk is moderate, most of it the unconfirmed bank detail change of finding F-7",
    recommendation: "authorize-with-conditions",
    analysis: {
      "authorize": "Authorizing as it stands accepts F-7 and F-8 with no date, though the package names a compensating control for F-7.",
      "authorize-with-conditions": "Authorizing on the conditions the owner proposes ties the moderate residual risk to F-7's compensating control and the plan of action's dates.",
      "deny": "Denying stops a system the package categorises low for availability, and leaves staff without the portal until the findings are closed.",
    },
    summary: "The package states a moderate residual risk, mostly from finding F-7, and proposes a compensating control for it.",
    gaps: "The package states the findings and the owner's plans; it does not show that the compensating control works.",
    alternatives: "The residual risk may be lower if the compensating control ships as proposed, or higher if F-8 hides misuse.",
    assessment: "The residual risk is the package's own; the conditions it proposes are what would lower it.",
  },
  {
    loop: "risk-decision", title: "Risk decision", document: "risk-decision",
    question: "Should the risk of the unpatched north site badge controller be accepted, mitigated, transferred or avoided?",
    options: ["accept", "mitigate", "transfer", "avoid"],
    titles: { accept: "Accept the risk", mitigate: "Mitigate it", transfer: "Transfer it", avoid: "Avoid it" },
    risk: { statement: "A caller on the facilities network runs commands on the badge controller through its web interface", likelihood: "unlikely", impact: "high" },
    cites: "## What the team proposes meanwhile",
    claim: "the facilities team proposes to keep the controller reachable from the badge server alone and to turn its web interface off between changes",
    recommendation: "mitigate",
    analysis: {
      "accept": "Accepting the risk as it stands leaves a public, critical vulnerability on a reachable interface until a replacement is funded.",
      "mitigate": "Mitigating with the team's proposals narrows who can reach the interface and for how long, at no cost the budget does not hold.",
      "transfer": "Transferring the risk to the vendor or an insurer is not offered by the request, and the vendor has published no patch.",
      "avoid": "Avoiding the risk means the north site's doors fall back to keys until a replacement is funded.",
    },
    summary: "The request asks for an exception for a critical, unpatched vulnerability and proposes how to narrow it meanwhile.",
    gaps: "The request does not say how the badge server is protected, who may change the firewall rule, or when the replacement comes.",
    alternatives: "The vulnerability may be harder to reach than the request says, or easier if the badge server is weakly protected.",
    assessment: "The proposals narrow the risk without removing it; the request's own gaps are what a decision would have to settle.",
  },
  {
    loop: "design-review", title: "Design review", document: "design-review",
    question: "Is the customer file exchange's design sound enough to build?",
    options: ["approve", "approve-with-conditions", "reject"],
    titles: { "approve": "Approve", "approve-with-conditions": "Approve with conditions", "reject": "Reject" },
    cites: "## Security decisions",
    claim: "the design serves its administration interface on the public front end and gives one non-expiring key the right to delete every file",
    recommendation: "approve-with-conditions",
    analysis: {
      "approve": "Approving as designed builds a public administration interface and a single key that can delete every customer file.",
      "approve-with-conditions": "Approving on conditions lets the build start while the administration interface, the key and the editable download log are changed first.",
      "reject": "Rejecting sends the design back, though its purpose and most of its components are sound.",
    },
    summary: "The design meets its purpose but makes security decisions a review would change before building.",
    gaps: "The document does not describe how customers' one-time links are protected or how the object store is monitored.",
    alternatives: "The public administration interface may be meant to sit behind the single sign-on, which the document does not say.",
    assessment: "Its flaws are in the stated security decisions, each of which can be changed without changing the design's purpose.",
  },
];

/** A review case's window: the setup's days, from its start. */
export function reviewWindow(params: Pick<SynthParams, "start" | "days">): TimeWindow {
  const from = new Date(`${params.start}T00:00:00.000Z`);
  return { from: from.toISOString(), to: new Date(from.getTime() + params.days * 86_400_000).toISOString() };
}

/** The title addDocument gives part `i` (from 1) of `n` of a document. */
export const partTitle = (name: string, i: number, n: number): string => `Document: ${name} ${PACKAGE_VERSION}, part ${i} of ${n}`;

type Reply = { content: string } | { tool_calls: { tool: string; args: Record<string, unknown> }[] };
interface Turn { actor: string; when: string[]; reply: Reply }

function turns(r: Review, text: string, window: TimeWindow): Turn[] {
  const parts = splitDocument(text);
  const at = parts.findIndex((p) => p.includes(r.cites));
  if (at < 0) throw new Error(`the package ${r.document} has no part with the heading "${r.cites}"`);
  const card = `{{card:${partTitle(r.document, at + 1, parts.length)}}}`;
  const when = [r.question];
  const content = (x: unknown): Reply => ({ content: JSON.stringify(x) });
  const narrative = (section: string, why: string, t: string) => ({ tool: "propose_narrative", args: { why, section, text: t, cites: [card] } });
  return [
    {
      actor: "orchestrator", when,
      reply: content({
        goals: [{ title: r.title, question: r.question, want: "decision" }],
        window, limits: { allow_unconfirmed: false, max_weight: null },
        notes: "A review-only case: the package is the person's statements, and nothing is looked up.",
      }),
    },
    { actor: "analyst", when, reply: { tool_calls: [{ tool: "list_cards", args: { why: "See the package's parts." } }] } },
    {
      actor: "analyst", when,
      reply: {
        tool_calls: [
          {
            tool: "propose_assessment",
            args: {
              why: "State what the package says the decision turns on.",
              claim: r.claim, likelihood: "almost certain", confidence: "moderate",
              confidence_basis: "The package states it; nothing was looked up to confirm it.",
              cites: [card], assumptions: ["The package is current."],
              reasoning: "The cited part of the package says so in its own words.",
            },
          },
          narrative("summary", "Summarise the record.", r.summary),
          narrative("gaps_and_limits", "Say what the package does not show.", r.gaps),
          narrative("alternatives", "Say what else could be so.", r.alternatives),
          narrative("assessment", "Set out the reasoning.", r.assessment),
          {
            tool: "propose_options",
            args: {
              why: "Analyse each option the gate offers and recommend one.",
              options: r.options.map((id) => ({ id, title: r.titles[id]!, analysis: r.analysis[id]!, cites: [card] })),
              recommendation: r.recommendation, cites: [card],
              ...(r.risk === undefined ? {} : { risk: [{ id: "r1", ...r.risk, cites: [card] }] }),
            },
          },
        ],
      },
    },
    {
      actor: "analyst", when,
      reply: content({ done: true, change_kind: "first judgment", change_detail: "on this request", assumptions: ["The package is current."], note: "A first decision record, from the package alone." }),
    },
    { actor: "publisher", when, reply: content({ title: `${SYNTHETIC_PREFIX}${r.title}`, note: "A synthetic review's decision record." }) },
  ];
}

/**
 * The scripted model's script for the review loops: each review's turns, each turn only for a request that holds the review's question.
 * Reads nothing but the packages' text and the setup's window. Every turn is written as JSON, which YAML reads as it is.
 */
export function reviewScript(packages: readonly (Review & { text: string })[], params: Pick<SynthParams, "start" | "days">): string {
  const window = reviewWindow(params);
  return [
    "kind: script",
    `id: ${REVIEW_SCRIPT}`,
    "title: Scripted runs of a synthetic setup's review loops",
    "# Synthetic. Written by `bun run synth build` from the review packages alone (synth/documents): a frame, a decision record that",
    "# analyses each option and recommends one, and a title. Each turn carries its review's question in `when`.",
    "turns:",
    ...packages.flatMap((p) => turns(p, p.text, window)).map((t) => `  - ${JSON.stringify(t)}`),
    "",
  ].join("\n");
}
