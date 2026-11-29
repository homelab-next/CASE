# synth/: the overlay of a synthetic setup

Everything here is synthetic. `bun run synth build <synth> --scripted` (or `--base-url URL --model ID`) builds a self-contained setup in a
new or empty folder outside this repository: pivot's fake lake (`lake.sqlite`), a root over it, the ground truth beside them (`truth/`, never
inside the root), an empty data folder, `config.yaml` and `synth.json`.

The root is made in this order: pivot's synthetic catalogue (thirteen `fakeathena` sources, their pivots and types, the mess's quality
notes); the generic half of `sample/` (`context/`, `checks/`, `stages/`, the loops `investigation` and `improve`, `models/`), every stage
pointed at the setup's model; then `synth/root/` of this repository, copied over it. Nothing else of the sample is copied: none of its
sources, inventories, playbooks, scripts, data, memory or case types.

`synth/root/` holds:

- `case-types.yaml`: the five case types the storylines are grouped in (`suspicious-signin`, `suspicious-process`, `large-transfer`,
  `unknown-device`, `cloud-activity`), `source-gap` (slice 16), and the review loops' `authorization`, `risk-exception` and `design-review`.
- `orgs/acme.yaml` (slice 17): the synthetic org, tiered (SOC L1/L2/L3 and a shift lead, CSIRT, CTI, GRC, architecture, the executive, the
  business). A new setup's configuration names `user: synth-person` and `org: acme`; synth-person holds `soc-l2`, `ir-lead` and `assessor`,
  and personas play the other seats. A persona signs only when the person makes it (`synth sign`), and its sign-off is simulated, never
  counted. The swarm variant (the SOC as pods of peers) is the test fixture `tests/fixtures/orgs/acme-swarm.yaml`, never in a root.
- `loops/authorize-system.yaml`, `risk-decision.yaml`, `design-review.yaml` and `stages/assemble-decision.yaml` (slice 17): review-only
  decision loops (frame, a decision-record assemble, checks, a decision gate with its signers and options; no plan, step or query).

The review loops' packages are `synth/documents/*.md`, outside the overlay (every Markdown file in a root must be a manifest); build copies
them to `<synth>/documents/` and writes the review script `synth-review` from them alone. `bun run synth reviews --config
<synth>/config.yaml` makes one case per review loop that has none (twice makes nothing more), asked for by the system owner's persona, its
package added as the person's statements, and runs it to its decision gate (a `--scripted` setup's on the review script). `bun run synth
sign CASE-N --config <synth>/config.yaml --persona ID [--option X] [--condition TEXT]... [--expiry ISO] [--note TEXT]` makes a persona sign
the gate the case waits at.

A `--scripted` setup's stages name the scripted model `synth-run`, which is not shipped: a script holding a truth's wording does not belong in
a root, so a test or a demo writes `<synth>/root/scripts/synth-run.yaml` itself.

Every other form (`show`, `tasks`, `answer`, `seed-tasks`, `reviews`, `sign`) takes `--config <synth>/config.yaml` and refuses a configuration with no
`synth.json` beside it, so a synthetic case is never made in a real data folder.
