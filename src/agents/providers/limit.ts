// A process-wide limit of the requests in flight to one provider (a model manifest's `max_concurrent`): the throughput of a model host is shared, so more calls at once finish no sooner,
// and a hub running several cases would otherwise multiply `research.parallel`. First come, first served; a call that throws frees its slot. The limit is the process's, not an
// instance's: a reload that builds the provider again takes the same queue, so calls in flight across the reload still count.
import type { ModelInfo, Provider, TurnRequest, TurnResult } from "./types";

class Gate {
  limit: number;
  #active = 0;
  readonly #queue: (() => void)[] = [];
  constructor(limit: number) { this.limit = limit; }
  async through<T>(work: () => Promise<T>): Promise<T> {
    if (this.#active >= this.limit) await new Promise<void>((resume) => this.#queue.push(resume));
    else this.#active++;
    try {
      return await work();
    } finally {
      // the slot goes to the next in line (still counted active), or is freed; a lowered limit lets the queue drain before it hands a slot on
      const next = this.#active > this.limit ? undefined : this.#queue.shift();
      if (next === undefined) this.#active--;
      else next();
    }
  }
}
const gates = new Map<string, Gate>();

/** The provider with its requests limited to `max` in flight in this process, together with every other provider of its id. */
export function limitProvider(provider: Provider, max: number): Provider {
  let gate = gates.get(provider.id);
  if (gate === undefined) { gate = new Gate(max); gates.set(provider.id, gate); }
  else gate.limit = max;
  const shared = gate;
  return {
    get id() { return provider.id; },
    get kind() { return provider.kind; },
    get where() { return provider.where; },
    get max_output_tokens() { return provider.max_output_tokens; },
    get sampling() { return provider.sampling; },
    get structured_output() { return provider.structured_output; },
    models: (): Promise<ModelInfo[]> => provider.models(),
    body: (req: TurnRequest): Uint8Array => provider.body(req),
    turn: (req: TurnRequest): Promise<TurnResult> => shared.through(() => provider.turn(req)),
  };
}
