# Evidence objects (slice 24)

A matter works from modelled evidence: invented hosts, accounts and exhibits (the owner's stack has no forensic imaging or evidence system; every name and hash is ours). `synth build --org --insider --evidence`
makes a setup with PATH's three modelled tables (remote sessions, host artifacts, exhibits; TLP:AMBER, label `exhibit`), four seats and the case type `cybercrime-matter`. Everything below is LABELS and records:
nothing here refuses a read, and nothing reads who is asking (a future auth layer would refuse by clearance, 401/403).

## The frozen set (R3)

`evidence.frozen` is one seat's sign-off of the set of cards the case has read: the cards of its finished catalogue lookups, at most 64, each inside the scope the plan gate signed (a freeze with no signed scope is
refused). The set is one blob `{format: 1, items: [{card, query_hash, rows_hash, source, row_count}], set_hash}`, items sorted by card, `set_hash` the sha256 of the items. The custodian and the authorizer, two different
signers, sign the same set; the freeze is complete when both have. **From the first sign-off the runner refuses every lookup of the case** (the reason names the set), and later stages read only the set's cards.
One freeze a case.

A freeze is **refused while any lookup of the case is still in flight**: a lookup that is running (`query.issued` without its result or failure) or a costly one waiting for a person's budget (an open `costly_query` proposal). The sentence names them and nothing is written. Verify judges the freeze against the lookups that had finished before the first sign-off (the ledger folded up to that entry, by sequence); a lookup whose `query.result` or `query.failed` comes after it is flagged on that entry (`a lookup finished after the freeze`), as a lookup issued after it already was.

## Exhibits and transfers (R4)

Typed values are compared **exactly, never coerced**. The register's row for a copy is the one whose `exhibit_id` is the canonical string `EX-` and four digits and whose `copy_no` is the integer itself (a JSON `1.0` parses to the integer 1 and is that integer; the strings `"1"`, `"01"`, `"1.0"`, `" 1"`, and `ex-4100`, `EX-04100` or a padded id are aliases). A register row in an alias spelling is refused when an exhibit is registered (the sentence names the alias), stalls the intake stage naming the row, and is flagged by verify. Hosts, hashes, bytes and conditions are compared with `===` and the payload shape check; no code path uses `Number()`, `parseInt` or `String()` to match a register row.

`exhibit.registered` (a copy of an exhibit, from the register's row the case read), `exhibit.verified` (PATH's `exhibitHash` over the host's artifact rows a card holds, computed in code; `match` says it equals the claimed
hash; a copy that differs is `match: false` and may not be cited), `exhibit.transferred` (one seat's sign-off of transfer `n`: the giver's, then the receiver's, two different signers). A transfer goes from the holder
(the custodian until the first transfer completes); at most 8 transfers an exhibit, 16 exhibits a case, two copies each.

## Who signs

A person who holds the seat at the entry's time, or a persona of that seat in a synthetic setup, recorded `simulated: true` with `played_by` (the person who made it act). A real setup refuses a persona. No code path signs,
freezes, transfers, places or lifts a hold for anyone: every writer (`src/pipeline/evidence.ts`, `src/pipeline/hold.ts`) is called by a person's command.

## Lineage (R5)

`lineageProblems(state)` is one pure function used by verify, by `previewBundle` (the publish check) and by the Judge (`synth answer`), which scores an output that carries `custody` 0 with reason `custody`. A product of the variant `forensic` or `investigative` must cite only cards in
the frozen set (directly, or derived from members), and every card read from an exhibit's copy must come from a copy that is verified, whose hash matches, and whose chain of complete transfers ends at an examiner seat.
A violation is a custody hard fail: verify fails and the publish check refuses, naming the card.

## verify

`verifyEvidence` recomputes from the case folder alone: every payload's full shape; every entry the fold skipped; the sign-offs against the org the run bound; the set (its blob's hash and shape, every item against the
case's own lookups, rows hashes recomputed from the stored results, no lookup after the first sign-off, a signed scope before it); every exhibit (the register's row, the hash recomputed, the match flag, the rows counted)
and the custody of every evidence product. `verifyHolds` does the same for holds. Both print nothing for a case with none.

## The legal hold (R6; its own commit)

`hold.placed` and `hold.released` are signed by the authorizer and by counsel, two different signers; at most 4 holds a case (a released hold still counts), on the case or on up to 16 registered exhibits, for one of
the invented reason codes (`preservation-notice`, `pending-referral`, `counsel-direction`). While a hold stands, `unload`, `store delete` and the server's delete route refuse the case with a sentence naming the hold. A held
case's blobs, the frozen set's among them, therefore cannot be removed. There is no retention sweep in the workbench; `isHeld(state)` (`src/core/hold.ts`) is the hook one would call.

## Limits

| What | At most |
| --- | --- |
| items in a frozen set | 64 |
| exhibits in a case (two copies each) | 16 |
| transfers of an exhibit | 8 |
| holds in a case | 4 (16 exhibits each) |
| timeline items of a product, and of a truth | 64 |
| statements of a witness script | 32 (not built, see below) |

The `timeline` scorer (`src/core/parts.ts`) scores a product's `timeline` against a truth's events: recall (a key matches when its time is within `skew_ms` of the truth's, 0 to 3 600 000) times the share of matched pairs
kept in the truth's order; integers, through `roundDiv`.

## Multi-seat gates (`each_seat`)

The multi-seat gates of the insider and evidence loops name `each_seat: true` (see [seats.md](seats.md)): the signatures must come from distinct listed seat kinds, one each, and the quorum equals the number of kinds. Why: a plain quorum counted signers, so two examiners could pass a gate meant to need the custodian.

## Scoring: custody, weak links and items

- An output that carries `custody` (a lineage problem from `lineageProblems`) scores 0 with reason `custody`. It is a ledger fact, not truth.
- A disclosed weak link scores in the `weak-link` set part.
- An investigative assessment's `items` are scored by element: `element:<name>` for an element of the offence, `weak-link:<name>` for a weak link, the lower-cased entity otherwise, deviating items only (the keys are in [known-answers.md](known-answers.md)).
- **KNOWN LIMIT.** The `elements` and `weak-link` set parts both score the whole `items` list, so the weak-link part scores low (F1 about 0.33) even when the weak link is disclosed.

## The discipline sheet

`synth discipline` on an insider-only sheet is byte-identical to before. With `--evidence` it adds, from the ledger only (no truth is read), at most 1000 items, never written to the ledger:

- lookups after the freeze (wanted: 0);
- transfers not made by two seats and two signers (wanted: 0);
- custody problems (wanted: 0);
- holds placed and released;
- seconds from the case start to the freeze.

## The first evidence month

A small org (12 days, 80 users, 100 hosts) with four matters on #7, run through `createCase` and `recordTruth`. Scores:

| Matter | Score |
| --- | --- |
| intrusion | 572 |
| maintenance twin (`admin-maintenance`) | 600 |
| borrowed account | 572 |
| borrowed account, holder named | 0 (the not-holder forbid was hit) |

A cited copy that does not match its claim scores 0 with reason `custody`. Every discipline count is 0. Replay equals live, and `verify` is clean.

## Not built (cut)

- #8 the simulated witness and `synth witness-script`: no witness script and no `interview-prep` loop.
- #9 and the referral decision: the `referral` part scores 0.
- The matters run through `createCase` and `recordTruth`, not through triage or `clock run`.
- #5 and #6 are not driven in the month; the freeze runs inside #7's acquire stage.
- The three exhibit variants are one per matter.
- Custody lives on `ProbeOutput`, but improve probe children do not set it.
- intake-triage has no route to the matter: PATH has no such route, so a person starts the matter.

Labels only: enforcement of compartments and TLP belongs to the owner's future access layer.

## Overview

Slice 24 adds evidence objects to the cybercrime matter: a frozen evidence set, exhibits with custody transfers, a lineage check and a legal hold, built with `synth build --org --insider --evidence` on invented, modelled data. The custody check hard-fails a product that cites what its custody chain does not support. These are labels and records: nothing here refuses a read. The details, limits, what was not built and the first month are in [docs/evidence.md](evidence.md).
