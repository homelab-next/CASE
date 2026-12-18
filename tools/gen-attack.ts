// SPDX-License-Identifier: Apache-2.0
// Regenerates reference/attack/enterprise-attack.json, the small file of MITRE ATT&CK Enterprise data the card tags and the ATT&CK lens read.
// It runs by hand on a file you downloaded yourself; nothing in CASE fetches ATT&CK at run time, and updating the data is a reviewed commit.
//
//   bun tools/gen-attack.ts <enterprise-attack.json> --url <where it came from> [--out reference/attack/enterprise-attack.json]
//
// The input is MITRE's STIX bundle for one tagged release of github.com/mitre-attack/attack-stix-data (its enterprise-attack/enterprise-attack.json).
// It is read as data only. What is kept: the tactics in the matrix's own order, and for every technique and sub-technique its id, its name, the tactics it
// belongs to and whether it is deprecated or revoked. The ATT&CK version is read from the bundle; the sha256 is of the input file as given.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/** MITRE's licence and copyright notice, which the terms ask every copy to carry. The same text is in NOTICE. */
export const ATTACK_NOTICE = [
  "MITRE ATT&CK(R) data, reproduced under MITRE's ATT&CK Terms of Use (https://attack.mitre.org/resources/legal-and-branding/terms-of-use/).",
  "The MITRE Corporation (MITRE) hereby grants you a non-exclusive, royalty-free license to use ATT&CK(R) for research, development, and commercial purposes.",
  "Any copy you make for such purposes is authorized provided that you reproduce MITRE's copyright designation and this license in any such copy.",
  "\"(C) 2026 The MITRE Corporation. This work is reproduced and distributed with the permission of The MITRE Corporation.\"",
  "MITRE does not claim ATT&CK enumerates all possibilities for the types of actions and behaviors documented as part of its adversary model and framework of techniques.",
  "ALL DOCUMENTS AND THE INFORMATION CONTAINED THEREIN ARE PROVIDED ON AN \"AS IS\" BASIS AND THE CONTRIBUTOR, THE ORGANIZATION HE/SHE REPRESENTS OR IS SPONSORED BY (IF ANY), THE MITRE CORPORATION, ITS BOARD OF TRUSTEES, OFFICERS, AGENTS, AND EMPLOYEES, DISCLAIM ALL WARRANTIES, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTY THAT THE USE OF THE INFORMATION THEREIN WILL NOT INFRINGE ANY RIGHTS OR ANY IMPLIED WARRANTIES OF MERCHANTABILITY OR FITNESS FOR A PARTICULAR PURPOSE.",
];

interface Stix { type: string; id: string; name?: string; revoked?: boolean; x_mitre_deprecated?: boolean; x_mitre_shortname?: string; x_mitre_version?: string;
  tactic_refs?: string[]; kill_chain_phases?: { kill_chain_name: string; phase_name: string }[]; external_references?: { source_name: string; external_id?: string }[] }

const attackId = (o: Stix): string | null => o.external_references?.find((r) => r.source_name === "mitre-attack" && typeof r.external_id === "string")?.external_id ?? null;

/** The trimmed data for one STIX bundle, as the text of the file to write. Throws a plain message when the bundle is not what it expects. */
export function trim(bundleText: string, url: string): string {
  const bundle = JSON.parse(bundleText) as { objects?: Stix[] };
  if (!Array.isArray(bundle.objects)) throw new Error("the file is not a STIX bundle: it has no objects list");
  const objects = bundle.objects;
  const collection = objects.find((o) => o.type === "x-mitre-collection");
  if (collection?.x_mitre_version === undefined) throw new Error("the bundle names no ATT&CK version (no x-mitre-collection)");
  const matrix = objects.find((o) => o.type === "x-mitre-matrix");
  if (matrix?.tactic_refs === undefined) throw new Error("the bundle has no matrix with a tactic list");
  const byId = new Map(objects.map((o) => [o.id, o]));
  const tactics = matrix.tactic_refs.map((ref) => {
    const t = byId.get(ref);
    const id = t === undefined ? null : attackId(t);
    if (t === undefined || id === null || t.x_mitre_shortname === undefined || t.name === undefined) throw new Error(`the matrix lists a tactic that is not in the bundle: ${ref}`);
    return { id, shortname: t.x_mitre_shortname, name: t.name };
  });
  const known = new Set(tactics.map((t) => t.shortname));
  const techniques = objects.filter((o) => o.type === "attack-pattern").map((o) => {
    const id = attackId(o);
    if (id === null || o.name === undefined) throw new Error(`a technique has no ATT&CK id or no name: ${o.id}`);
    const phases = (o.kill_chain_phases ?? []).filter((p) => p.kill_chain_name === "mitre-attack").map((p) => p.phase_name);
    for (const p of phases) if (!known.has(p)) throw new Error(`${id} names a tactic the matrix does not have: ${p}`);
    return { id, name: o.name, tactics: tactics.map((t) => t.shortname).filter((s) => phases.includes(s)), deprecated: o.x_mitre_deprecated === true, revoked: o.revoked === true };
  }).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (new Set(techniques.map((t) => t.id)).size !== techniques.length) throw new Error("two techniques share an id");
  const head = {
    domain: "enterprise-attack", attack_version: collection.x_mitre_version,
    source: { url, sha256: createHash("sha256").update(bundleText).digest("hex") },
    notice: ATTACK_NOTICE,
  };
  // one line a tactic and one a technique, so a change of release reads as a diff
  const lines = [
    "{",
    ...Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`),
    "  \"tactics\": [", tactics.map((t) => `    ${JSON.stringify(t)}`).join(",\n"), "  ],",
    "  \"techniques\": [", techniques.map((t) => `    ${JSON.stringify(t)}`).join(",\n"), "  ]",
    "}", "",
  ];
  return lines.join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (name: string): string | null => { const i = args.indexOf(name); return i < 0 ? null : (args[i + 1] ?? null); };
  const input = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1]!.startsWith("--")));
  const url = flag("--url");
  const out = resolve(flag("--out") ?? "reference/attack/enterprise-attack.json");
  if (input === undefined || url === null) { console.error("usage: bun tools/gen-attack.ts <enterprise-attack.json> --url <source url> [--out <file>]"); process.exit(2); }
  const text = readFileSync(input, "utf8");
  writeFileSync(out, trim(text, url));
  console.log(`wrote ${out}`);
}
