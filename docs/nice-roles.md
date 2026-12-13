# NICE work roles

The workbench reads the NICE Workforce Framework v2.2.0 (NIST SP 800-181 Rev. 1) from `reference/nice/`. A work role, as the workbench
means it, is four things: its **skill** (the role's NICE tasks, knowledge and skills, written as a skill manifest), the **loops** that
perform it, the **seat** that holds it (the seat kind an org's seats act as; see [docs/seats.md](seats.md)), and the **report kinds** it produces and
consumes (ten kinds, from `triage-note` to `advisory`).

`reference/nice/roles.yaml` is that index, one entry for each of the 42 roles. Its ids, titles and categories are the NICE file's, and
`src/reference/roles.ts` refuses it if they differ, if a role is missing or listed twice, or if a loop it calls built is not a loop
manifest in `sample/` or `synth/root/`. Each loop is `built` (it runs today), `planned` (with the build slice it is planned for, when it
has one) or `weak-fit`. The CI and CE roles that v2.0.0 moved to the DoD Cyber Workforce Framework are outside the index.

```bash
bun run roles list [--category PD]        # the roles
bun run roles show PD-WRL-006             # a role with its tasks, knowledge and skills
bun run roles search incident response    # the roles whose words match best
bun run roles coverage [--category PD]    # per role: loops built, loops planned (slice), seat
bun run roles text <role-id>              # the role's Markdown text, read from the LOADOUT folder in CASE_LOADOUT_DIR
```

**Coverage today:** 5 of the 42 roles have a built loop: Defensive Cybersecurity (triage, investigation, device-check, unknown-device,
source-health), Incident Response and Threat Analysis (investigation), Infrastructure Support and Data Analysis (source-health, in part).
The other 37 have planned loops; none has only weak-fit loops or nothing. `improve` and `synth-seed` serve the workbench itself, not a role.

The roles' Markdown text lives in LOADOUT (`role.nice-<id>` and `know.nice-<id>` records), not here. Set `CASE_LOADOUT_DIR` to a LOADOUT
records folder and `bun run roles text PD-WRL-006` prints a role's text; with it unset, or the file missing, CASE says so and carries on.
The index `reference/nice/roles.yaml` names each role's LOADOUT record as its `skill`.

**The 14 personas** (`sample/context/personas/`, the ones a loop's stages are run as) are LOADOUT's too (`persona.<id>` and `know.persona-<id>`), but loops
load a persona by id, so CASE keeps a copy and LOADOUT is where it is edited. With `CASE_LOADOUT_DIR` set to a LOADOUT records folder, a run still
reads the copy, because the ledger records the hash of the file loaded; one plain note names a persona LOADOUT lacks or whose text differs from the copy
(`run bun run personas sync`). `bun run personas sync`
rewrites the copies from LOADOUT, front matter and body, and refuses with a sentence when the setting is unset; it writes nothing for a persona LOADOUT
lacks and lists it. Edit in LOADOUT, then run the sync.

**The skills, procedures, rules and standard** (`sample/context/skills/`, `procedures/`, `rules.md`, `standards/icd203.yaml`) are LOADOUT's text the same
way (`know.skill-<id>`, `know.procedure-<id>`, `know.rules-base-rules`, `know.standard-icd203`): a run reads CASE's copy, with one plain note when a copy
differs from LOADOUT or LOADOUT lacks it. `bun run context sync` (`bun run personas sync` is the same command) rewrites the copies: a Markdown file keeps
its own front matter and takes LOADOUT's body, the standard is the body whole. The profiles (`*.yaml`) are not synced (LOADOUT holds them as groups);
a plain note says when one names a persona or skill LOADOUT lacks. `objective.yaml`, `framework.yaml` and `schemas/` are CASE's own.
