# NICE Framework components (reference data)

`v2-2-0_nf_components.json` is the NICE Workforce Framework for Cybersecurity (NIST SP 800-181 Rev. 1) components, version 2.2.0,
as published by NIST at <https://csrc.nist.gov/csrc/media/Projects/cprt/documents/nice/v2-2-0_nf_components.json>
(downloaded 2026-11-28, unchanged). SHA-256: `3ad1d9d7e0d6b32895cb569f86c3bc05af2937a68e96eab4d1c9b3d9fa6e575e`.
It is a work of the United States Government (NIST); see <https://www.nist.gov/oism/copyrights>.

It holds 5 categories, 42 work roles, 11 competency areas, and the tasks, knowledge and skills each role or area is linked to.
Version 2.0.0 removed the Cyberspace Intelligence and Cyberspace Effects categories; their roles are in the DoD Cyber Workforce
Framework, not here.

Read it with `src/reference/nice.ts`, or from the command line with `bun run roles` (`list`, `show`, `search`, `skill`). To move to a
newer release, add its file beside this one and change `NICE_FILE` in `src/reference/nice.ts`; the test pins the counts and the hash.
