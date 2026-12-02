// Compartment labels (slice 23): a fixed list of ids that a source, a loop, a case, a card, a product, a note, a lesson, a link or a handoff may carry. They are LABELS only: recorded,
// propagated (an output carries at least the union of its inputs' labels, never lowered in place, as a marking is) and recomputed by verify. Nothing here, and nothing in the server, refuses a
// read because of one: who may see what is a future server-side layer's to decide, request by request, against the caller's identity (docs/compartments.md).
// PATH's list (pivot/catalogue/compartments) is the same; a test keeps them equal. Browser-safe: no imports.

/** The compartments that exist: the insider inquiries' people, a lawyer's privileged work, the exercise registry, and (slice 24) the modelled exhibits and their artifacts. */
export const COMPARTMENTS = ["insider", "privileged-legal", "exercise", "exhibit"] as const;
export type Compartment = (typeof COMPARTMENTS)[number];
/** At most this many compartments on any one item. */
export const MAX_COMPARTMENTS = 4;

const known = (x: unknown): x is Compartment => (COMPARTMENTS as readonly unknown[]).includes(x);

/**
 * The sentence that refuses a list that is not a set of one to MAX_COMPARTMENTS known ids, each once and in sorted order (the form every item stores them in); null when it is one.
 * An item with no label has no list at all: an empty list is refused, so a written entry says one way that an item has none.
 */
export function compartmentsProblem(x: unknown): string | null {
  if (!Array.isArray(x) || x.length === 0) return `compartments is a list of one to ${MAX_COMPARTMENTS} ids from ${COMPARTMENTS.join(", ")}`;
  if (x.length > MAX_COMPARTMENTS) return `compartments holds more than ${MAX_COMPARTMENTS} ids`;
  for (const id of x) if (!known(id)) return `compartments names ${JSON.stringify(id)}, which is not one of ${COMPARTMENTS.join(", ")}`;
  if (new Set(x).size !== x.length) return "compartments names an id twice (each once)";
  for (let i = 1; i < x.length; i++) if ((x[i - 1] as string) > (x[i] as string)) return "compartments is stored sorted";
  return null;
}

export const isCompartments = (x: unknown): x is Compartment[] => compartmentsProblem(x) === null;

/** The labels of every list given, sorted and without repeats; an absent list holds none. */
export function unionCompartments(...lists: (readonly Compartment[] | null | undefined)[]): Compartment[] {
  const out = new Set<Compartment>();
  for (const l of lists) for (const c of l ?? []) out.add(c);
  return [...out].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The labels in `need` that `have` does not hold, in order. */
export const lacking = (have: readonly Compartment[] | null | undefined, need: readonly Compartment[] | null | undefined): Compartment[] => {
  const h = new Set(have ?? []);
  return (need ?? []).filter((c) => !h.has(c));
};

/** `{ compartments }` for a non-empty list and `{}` for none, so an item with no label is written exactly as it was before the labels existed. */
export const withCompartments = (list: readonly Compartment[]): { compartments?: Compartment[] } => (list.length === 0 ? {} : { compartments: [...list] });

/**
 * The labels a loop's output value carries (slice 23): a product's or an object's own `compartments`, or for a list (kept cards) the union of its elements' own. A list that is not a valid set of labels
 * counts for none, so a forged value cannot make a record claim one.
 */
export function labelsOfOutput(value: unknown): Compartment[] {
  const own = (x: unknown): Compartment[] => (typeof x === "object" && x !== null && !Array.isArray(x) && isCompartments((x as { compartments?: unknown }).compartments) ? [...(x as { compartments: Compartment[] }).compartments] : []);
  return Array.isArray(value) ? unionCompartments(...value.map(own)) : own(value);
}
