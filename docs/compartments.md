# Compartment labels

Slice 23 records **compartment labels** on the things an insider inquiry, a legal review and an exercise deconfliction touch, and carries them along. They are LABELS: they are recorded,
propagated and recomputed by `verify`. **Nothing in this workbench refuses a read, hides a case or checks who is asking because of a label.** Who may see what is a future server-side
layer's to decide, request by request, against the caller's identity and clearance, and to refuse with 401 or 403. This page is the contract that layer reads.

`<repo>` is this repository, `<synth>` a synthetic setup's folder. The track as a whole is in [insider-legal.md](insider-legal.md).

## The labels

Three ids, a fixed list (`COMPARTMENTS` in `<repo>/src/core/compartments.ts`, PATH's own list in `pivot/catalogue/compartments`; a test keeps them equal):

| id | what it labels |
| --- | --- |
| `insider` | the people of an insider inquiry: badge, file-access and data-inventory rows, and the cases, cards, products and lessons made from them |
| `privileged-legal` | a lawyer's work: a legal review and what it was drafted from |
| `exercise` | the exercise register and the cases made to deconflict against it |
| `exhibit` | the modelled remote sessions, host artifacts and exhibits of a matter (slice 24, docs/evidence.md); a label only, enforcement is the owner's future access layer |

A list on any one item holds one to four ids, **sorted, each once** (a list that is not is refused by name; an item with no label holds no list at all, so every older item is written exactly as it was).

## Where a label is recorded

| item | field | set by |
| --- | --- | --- |
| a source | `compartment` in the manifest (PATH's field) | the manifest; the insider tables are `insider`, the exercise register `exercise` (and `TLP:RED`) |
| a loop | `compartments` in the loop file | the loop's author: a default every case made on the loop carries at least |
| a case | `compartments` on `case.created` (the case's `meta`) | the loop's default, what the case was handed (a link, a handoff, a given card) and the person's own |
| a card | `compartments` on the card | the source's labels for a result card; the union of the cards it read for a derived card (compare, criterion, status); the case's for a person's statement or a note the workbench wrote |
| a product | `compartments` in the envelope (no longer a reserved name) | the case's labels, the cited cards' and the previous draft's |
| a child's link | `compartments` on `subloop.child` | the parent's labels and those of the cards the child is given |
| a handoff | `compartments` on `handoff.made` and `handoff.received` | the sender case's labels and the product handed |
| a lesson | `compartments` on `lesson.proposed` (part of its hash); shown by the Memory page, and in a case's Memory lens for a lesson it was given or proposed | the labels of the case and product it was proposed from |
| a recorded loop output | `compartments` on the chain's `loop.output` (only when there are some) | the labels of the case that ran and of the value (a product's own, the union of the kept cards') |
| an improve case's task | `compartments` on `improve.task` | the task case's labels and its product's |

## How a label travels

An output carries **at least the union of its inputs' labels, never lowered in place**, exactly as a marking is (`strictest`). An improve case carries the labels of every task it was given (it reads their products and records): its products, notes, cards, lessons and handoffs carry them, and each probe child's link and own list do. A person's edit of a product keeps every label the previous draft, the case
and the cited cards carried (an edit that only dropped one is refused). A case is made with at least its link's, its handoff's and each given card's labels (refused otherwise, nothing written).

`verify` recomputes the union from the case's own ledger (with the parent's beside it, for a child) and fails: a list that is not a sorted set of known ids; a product below the case's labels or its cited cards';
a derived card below the cards it read; a note below the case's; a link below its parent's; a case below its link's or its handoff's; a handoff below the sender's labels or the product it carried. A case with no label prints nothing.
What no ledger alone proves: the labels of a source's own result cards (the source manifest is not in the case), and a rewrite that lowers a label everywhere with a consistent story.

## De-personalisation of lessons

A lesson proposed from a case whose labels include `insider` or `privileged-legal` is refused **at propose time** if its title, text or a finding trigger holds an account, host or person name that the case's cards hold (its
starting observables, what its cards observed and extracted, and what a statement is about; types `account`, `user`, `person`, `host`, `hostname`, `email`; names of fewer than three characters are not looked for). The refusal
does not say which name. The person edits the text and proposes again. This is a check of the text, not of a reader.

## What this page does not do

No hiding of a case's existence, no read refusal by TLP or compartment, no roster, no tenant. Those belong to the future access layer, which checks each request against the caller's identity and clearance and answers 401 or 403.
A test (`tests/server/compartments-reads.test.ts`) fails if a server read route answers a labelled case differently from an unlabelled copy, or if a refusal in `<repo>/src/server` mentions a compartment.
The exercise registry and the person-level tables are separated from blue-side loops by source lists, not by labels; a person with raw lake access can still read them until that layer exists. The registry is a static context file (`exercise-registry`, label `exercise`) derived by `synth build` from PATH's table, hash-bound into a deconfliction case like a baseline and read by the `match` stage only; its source (`exercise-register`) is in no loop's source list (a test keeps it out). This is a design boundary, not enforcement.

## The scope of an inquiry (what a case may query)

Separate from the labels, and in its own commit so the owner can drop it: a loop may declare `scope: required`. The case's **plan gate** then signs a **scope record** with the plan, written on `plan.accepted`
(`scope` and its sha256 `scope_hash`), by whoever signs that gate under the loop's rule:

```yaml
scope: { accounts: [j.ruiz], hosts: [ws-14], sources: [badge, file-audit], window: { from: "2026-10-01T00:00:00.000Z", to: "2026-10-31T00:00:00.000Z" }, query_cap: 40 }
```

Each list holds at most 32 values (each once), `sources` and one of `accounts`/`hosts` at least one, the window at most 90 days, `query_cap` 1 to 200. Until a record is signed **no lookup runs** in that case (the runner refuses, with
a sentence that names the missing scope). After it the runner refuses a lookup whose source is not listed, whose window (as asked, both ends) is not inside the scope's, whose bound value (an account or a host) is not listed, or that is
past `query_cap` (the first `query_cap` run, the next is refused); a refusal writes nothing. A new plan clears the record, so the next acceptance signs one again. What the guard sees: the source, the window asked, the bound value and the
count; it cannot read entities out of free query text, so a bound value, when there is one, must itself be listed. `verify` rescans every `query.issued` of the case (but a price estimate) by the same rule (`scope: ok, N lookups inside the
signed scope`), and recomputes the record's shape and hash. This governs what a CASE may ask of a source, never who may see a case: nothing here reads who is asking.

A plan is a person's to accept, so the person accepts it; the sign-offs of the plan gate are the loop's own rule. A plan gate may name more than one signer (an insider inquiry: counsel, HR partner and security manager, quorum 3): each sign-off carries `terms`, the hash of the accepted steps, their budgets and this scope's hash, so every signer signs the same scope, and personas (synthetic setups only) are recorded `simulated` and never accept the plan (docs/seats.md).
