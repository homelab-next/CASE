// The one reader of an org build's truth (slice 22): <setup>/truth/org/{routing,populations,variants}.json, through PATH's strict reader, and nothing else. Only the person's
// commands import this module (answer, route-score, discriminate); a test fails if any other module does, or names PATH's reader.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readOrgTruth } from "pivot/synth/org/truth";
import type { AccessItem, ControlItem, RoutingItem, VariantItem } from "pivot/synth/org/truth";
import { SynthRefused } from "./setup";

export type { AccessItem, ControlItem, RoutingItem, VariantItem };
interface Items { routing: RoutingItem[]; populations: (ControlItem | AccessItem)[]; variants: VariantItem[] }

/** The items of one org truth file; a refusal sentence (SynthRefused) when the setup has none or the file is not an org truth of that kind. */
export function readOrg<K extends keyof Items>(dir: string, kind: K): Items[K] {
  const file = join(dir, "truth", "org", `${kind}.json`);
  if (!existsSync(file)) throw new SynthRefused(`this setup has no org truth (${kind}); build it with --org`);
  const truth = readOrgTruth(new Uint8Array(readFileSync(file)));
  if (truth === null || truth.kind !== kind) throw new SynthRefused(`${file} is not the org truth of ${kind}`);
  return truth.items as Items[K];
}
