# Evidence objects (slice 24, task 3)

A matter works from modelled evidence: invented hosts, accounts and exhibits (the owner's stack has no forensic imaging or evidence system; every name and hash is ours). `synth build --org --insider --evidence`
makes a setup with PATH's three modelled tables (remote sessions, host artifacts, exhibits; TLP:AMBER, label `exhibit`), four seats and the case type `cybercrime-matter`. Everything below is LABELS and records:
nothing here refuses a read, and nothing reads who is asking (a future auth layer would refuse by clearance, 401/403).

## The frozen set (R3)

`evidence.frozen` is one seat's sign-off of the set of cards the case has read: the cards of its finished catalogue lookups, at most 64, each inside the scope the plan gate signed (a freeze with no signed scope is
refused). The set is one blob `{format: 1, items: [{card, query_hash, rows_hash, source, row_count}], set_hash}`, items sorted by card, `set_hash` the sha256 of the items. The custodian and the authorizer, two different
signers, sign the same set; the freeze is complete when both have. **From the first sign-off the runner refuses every lookup of the case** (the reason names the set), and later stages read only the set's cards.
One freeze a case.

## Exhibits and transfers (R4)

`exhibit.registered` (a copy of an exhibit, from the register's row the case read), `exhibit.verified` (PATH's `exhibitHash` over the host's artifact rows a card holds, computed in code; `match` says it equals the claimed
hash; a copy that differs is `match: false` and may not be cited), `exhibit.transferred` (one seat's sign-off of transfer `n`: the giver's, then the receiver's, two different signers). A transfer goes from the holder
(the custodian until the first transfer completes); at most 8 transfers an exhibit, 16 exhibits a case, two copies each.

## Who signs

A person who holds the seat at the entry's time, or a persona of that seat in a synthetic setup, recorded `simulated: true` with `played_by` (the person who made it act). A real setup refuses a persona. No code path signs,
freezes, transfers, places or lifts a hold for anyone: every writer (`src/pipeline/evidence.ts`, `src/pipeline/hold.ts`) is called by a person's command.

## Lineage (R5)

`lineageProblems(state)` is one pure function used by verify, by `previewBundle` (the publish check) and, in a later task, by the scorer. A product of the variant `forensic` or `investigative` must cite only cards in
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
| statements of a witness script (a later task) | 32 |

The `timeline` scorer (`src/core/parts.ts`) scores a product's `timeline` against a truth's events: recall (a key matches when its time is within `skew_ms` of the truth's, 0 to 3 600 000) times the share of matched pairs
kept in the truth's order; integers, through `roundDiv`.
