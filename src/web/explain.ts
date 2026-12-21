// What each thing in the Orbit view is, in words: ONE table, so a new kind of node with no words is a type error (the way describe.ts keeps one row per entry type).
// These sentences are a first draft, taken from the mockup; the maintainer reads and rewrites them here, and nothing else changes.

/** Every kind of thing the Orbit view draws or selects. */
export const NODE_KINDS = ["hub", "lane", "newlane", "card", "incoming", "value", "prop", "question", "more", "morelanes", "morecards", "leftout"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export interface Words {
  /** What the thing is called, as the tooltip and the explain box open with it. */
  name: string;
  /** What it is and what can be done with it. */
  says: string;
  /** The one key that acts on it, as the keys card writes it; null when no key does. */
  key: string | null;
}

export const EXPLAIN: Record<NodeKind, Words> = {
  hub: { name: "The case", says: "Everything orbits it. The ring of short arcs is the run: each arc is a stage, the lit one is where the run is now. Click it again, or press Escape, to close everything that is not pinned open.", key: "Esc" },
  lane: { name: "A lane", says: "Cards you keep go into a lane. When the plan has a hypothesis behind it, the lane says what would support it and what would refute it. The lane marked target is where Space keeps cards.", key: "Enter" },
  newlane: { name: "New lane", says: "A slot for a lane of your own. Name it in the panel and it joins the ring.", key: null },
  card: { name: "A kept card", says: "One result you decided matters, filed in this lane. Open it to fan out the values on it, or move it to another lane by dragging it.", key: "Enter" },
  incoming: { name: "An incoming card", says: "A result nobody has looked at yet. It stays dashed until you keep it (Space, or drag it onto a lane) or discard it (X).", key: "Space" },
  value: { name: "A value", says: "Something seen on a card, such as an address or an account. Solid means the case already knows it; dashed means it is new to the case. Pivot from it to look it up somewhere else.", key: "Shift+V" },
  prop: { name: "An agent proposal", says: "Agents never write to the case; they propose. Nothing changes until you accept it, and you can reject it.", key: null },
  question: { name: "A question for you", says: "The run needs something only a person knows. Your answer goes into Incoming as your statement, so it is never read as \"nothing found\".", key: null },
  more: { name: "More incoming cards", says: "There are more incoming cards than fit on the arc. The list on the left shows every one of them, and Enter here opens the Incoming list.", key: "Enter" },
  morelanes: { name: "More lanes", says: "There are more lanes than fit on the ring. The list on the left shows every one of them.", key: "Enter" },
  morecards: { name: "More cards in this lane", says: "The lane holds more cards than the orbit draws. Open it as a list in the panel.", key: "Enter" },
  leftout: { name: "A set lane left out", says: "The loop's lane set offered this lane and the plan left it out; the reason is in the panel. It stays here, dimmed and small, so the gap reads as a gap. Add it as a lane if the case needs it after all.", key: null },
};

/** The words of the lane-set marks. The mark is plain text in a lane's header and in the Orbit panel; the dimmed slot is a set lane that has no card and no hypothesis yet. */
export const SET_WORDS = {
  mark: (title: string): string => `from ${title} set`,
  markSays: "This lane came from the lane set the loop starts a case with. The set is where the plan starts: you can rename or remove the lane like any other.",
  slotSays: "A small dimmed slot: a lane from the loop's lane set that holds no card and no hypothesis yet. Open it, or keep a card into it, and it is drawn in full.",
  gate: { fromSet: "From the set", added: "Added by the agent", leftOut: "Left out of the set" },
} as const;

/** One line under a lens's title when Explain is on. A lens with no entry says nothing. */
export const LENS_WORDS: Record<string, string> = {
  agent: "Ask the case agent a question. Its answers arrive as proposals you accept or reject.",
  steps: "The run, stage by stage: what each stage does and where it stands.",
  narrative: "The draft answer, built from the cards you cite. Every claim points at a card.",
  timeline: "When things happened in the world, card by card, on one time axis. Click a row to select the card.",
  graph: "The values the cards observed, and the pivots that linked one to another.",
  worklog: "Every action taken on this case, by people, agents and the system, newest first.",
  memory: "What this case was given from earlier cases, and the notes it keeps.",
  discarded: "Cards you set aside. Nothing is lost; restore sends a card back to Incoming.",
  jobs: "Lookups the case ran or is running, with what each cost.",
  pipeline: "The run's stages, and what each one read and wrote.",
  improve: "The loop being improved: its candidates, the probes and the choice.",
  attack: "Techniques with evidence in this case, set out by ATT&CK tactic. A solid cell is a technique a person tagged on cards; a dashed one is only suggested. It is not an attack path.",
  replay: "Step back through the case entry by entry; nothing here changes the case.",
};

/** What the Legend (L) shows: a swatch class from style.css, and what it means. */
export const LEGEND: readonly { swatch: string; says: string }[] = [
  { swatch: "lg-case", says: "The case, in the centre" },
  { swatch: "lg-open", says: "A lane or hypothesis whose result is open" },
  { swatch: "lg-done", says: "Supported, or a proven negative" },
  { swatch: "lg-refuted", says: "Refuted" },
  { swatch: "lg-partial", says: "Partial: the lookup could not see everything" },
  { swatch: "lg-agent", says: "Made or proposed by an agent" },
  { swatch: "lg-dashed", says: "Dashed: not kept yet, proposed, or new to the case" },
  { swatch: "lg-solid", says: "Solid: kept, or known to the case" },
  { swatch: "lg-pin", says: "Pinned open in this view: it stays open and in place" },
  { swatch: "lg-link", says: "A line from a card to what it grew out of: the card or value a pivot ran on" },
];

/** What the ATT&CK tags and the ATT&CK lens mean, in words: the lens's legend and the tooltip on a card's chips. */
export const TECH_WORDS = {
  chips: "A technique chip is a person's claim that this card is evidence of that ATT&CK technique. Dashed means an agent suggested it and nobody has decided.",
  solid: "Solid: a person tagged cards with this technique. The number is how many cards.",
  dashed: "Dashed: only suggested, by an agent. Nothing is on a card until a person accepts it. The number is how many suggestions.",
  empty: "A thin column is a tactic with no tagged evidence in this case. It is a gap in what has been looked at, not a finding that it did not happen.",
  scope: "Techniques with evidence in this case. This is not an attack path: it does not say what happened in what order, or that nothing else did.",
} as const;
