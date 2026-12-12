# LOADOUT context fixtures

The records for CASE's agent context, copied unchanged from the LOADOUT example records (`loadoutlib/data/examples/records/`): the 14
personas (`persona.<id>`, `know.persona-<id>` and bodies), the skills (`skill.<id>`, `know.skill-<id>` and bodies), the procedures
(`know.procedure-<id>`), the rules (`know.rules-base-rules`) and the standard (`know.standard-icd203`). Tests point `CASE_LOADOUT_DIR` at this
folder, and `bun run context sync` must report every copy under `sample/context` as already the same. The profiles (`group.profile-*`) are not
copied: CASE does not sync them, it only checks that each persona and skill a profile names is here.
