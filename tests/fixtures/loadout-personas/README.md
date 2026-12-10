# LOADOUT persona fixtures

The 14 personas' records (`persona.<id>@1.json`), their knowledge records (`know.persona-<id>@1.json`) and Markdown bodies
(`know.persona-<id>@1-body.md`), copied unchanged from the LOADOUT example records (`loadoutlib/data/examples/records/`). Tests point
`CASE_LOADOUT_DIR` at this folder, and `bun run personas sync` must write `sample/context/personas/*.md` byte for byte from it.
