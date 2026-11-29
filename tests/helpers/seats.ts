// Slice 17: a sample root whose gates name signers, and a small org over it, for the server's and the CLI's sign-off tests.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The person every seats test runs as. */
export const SIGNER = "synth-person";

/**
 * A small org in the root (`orgs.yaml`): `synth-person` holds `soc-l2` (team soc) and `ao` (team grc); in a synthetic org, `persona-pod`
 * holds `pod` (team peers, a soc-analyst) and `persona-ao` holds `ao`. A real org lists no persona.
 */
export function writeOrg(root: string, opts: { synthetic: boolean; id?: string }): string {
  const id = opts.id ?? "acme-test";
  const lines = [
    "kind: org", `id: ${id}`, "title: Acme (test)", "version: 1", ...(opts.synthetic ? ["synthetic: true"] : []),
    "teams: [{ id: soc, title: SOC }, { id: peers, title: Peers }, { id: grc, title: GRC }]",
    "seats:",
    "  - { id: soc-l2, team: soc, title: SOC L2, work_roles: [PD-WRL-001], acts_as: [soc-analyst], views: [analyst] }",
    "  - { id: pod, team: peers, title: Pod, work_roles: [PD-WRL-001], acts_as: [soc-analyst], views: [analyst] }",
    "  - { id: ao, team: grc, title: Authorizing official, work_roles: [OG-WRL-013], acts_as: [authorizing-official], views: [analyst] }",
    `persons: [{ id: ${SIGNER}, holds: [{ seat: soc-l2 }, { seat: ao }] }]`,
    ...(opts.synthetic ? ["personas: [{ id: persona-pod, seat: pod }, { id: persona-ao, seat: ao }]"] : []),
    "",
  ];
  writeFileSync(join(root, "orgs.yaml"), lines.join("\n"));
  return id;
}

/** Adds `signers` (YAML flow text) to the sample stage `stage` (plan or publish). */
export function signStage(root: string, stage: "plan" | "publish", signers: string): void {
  const file = join(root, "stages", `${stage}.yaml`);
  const text = readFileSync(file, "utf8");
  const gate = `gate: ${stage}\n`;
  if (!text.includes(gate)) throw new Error(`the sample's ${stage} stage is not the one this helper edits`);
  writeFileSync(file, text.replace(gate, `${gate}signers: ${signers}\n`));
}

/** A setup's synth.json of the current format, in `dir`: enough for setupOf to read it as a setup. */
export function writeSetupFile(dir: string): void {
  const setup = {
    format: 1, params: { seed: 15, start: "2026-10-01", days: 4, users: 12, hosts: 16, sites: 2, volume: 0.05, scale: 50000 }, pivot: "0.4.1", workbench: "0.16.0",
    digest: "d", storylines: [], left_out: [], model: "scripted",
  };
  writeFileSync(join(dir, "synth.json"), `${JSON.stringify(setup)}\n`);
}
