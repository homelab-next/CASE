# NICE Framework components (reference data)

`v2-2-0_nf_components.json` is the NICE Workforce Framework for Cybersecurity (NIST SP 800-181 Rev. 1) components, version 2.2.0,
as published by NIST at <https://csrc.nist.gov/csrc/media/Projects/cprt/documents/nice/v2-2-0_nf_components.json>
(downloaded 2026-11-28, unchanged). SHA-256: `3ad1d9d7e0d6b32895cb569f86c3bc05af2937a68e96eab4d1c9b3d9fa6e575e`.
It is a work of the United States Government (NIST); see <https://www.nist.gov/oism/copyrights>.

It holds 5 categories, 42 work roles, 11 competency areas, and the tasks, knowledge and skills each role or area is linked to.
Version 2.0.0 removed the Cyberspace Intelligence and Cyberspace Effects categories; their roles are in the DoD Cyber Workforce
Framework, not here.

Read it with `src/reference/nice.ts`, or from the command line with `bun run roles` (`list`, `show`, `search`, `text`, `coverage`).

The 42 roles and their Markdown text live in LOADOUT now (`loadoutlib/data/reference/nice/` holds this same JSON, byte for byte, and its example
records hold each role as `role.nice-<id>@1.json` and `know.nice-<id>@1.json` with the text in `know.nice-<id>@1-body.md`). This copy stays in CASE
as validation data: `src/reference/nice.ts` reads it for `bun run roles list|show|search`, and `src/reference/roles.ts` checks `roles.yaml` against it.
CASE finds a role's text only when `CASE_LOADOUT_DIR` names the LOADOUT records folder; `bun run roles text <role-id>` prints it, and says plainly
that it is not there when the variable is unset or the file is missing. Nothing is fetched.

`roles.yaml` is the workbench's own index over those roles: for each of the 42, its skill (`know.nice-<id>`), the loops that perform it
(built, planned with a slice, or weak-fit), a proposed seat and the report kinds it produces and consumes. `src/reference/roles.ts`
checks it against this file and the loop manifests, and `bun run roles coverage` prints it. Its `skill` names the LOADOUT record that holds the role's text (`know.nice-<id>`; the role itself is `role.nice-<id>`).

To move to a newer release, add its file beside this one and change `NICE_FILE` in `src/reference/nice.ts`; the test pins the counts and
the hash. Then bring `roles.yaml` to the new roles (it refuses to load until it matches) and regenerate the LOADOUT records (`python3 -m loadoutlib.nice DEST`).
