# Actions and effects (slice 25)

This guide covers containment actions in CASE: what they do, where they can run, and how the workbench checks that they took. Read it with `docs/seats.md` (the execute gate), `docs/known-answers.md` (the effect label) and `docs/triggers.md` (the follow-up event).

## Where acting is allowed

Acting is allowed only in **synthetic** setups, and only through a **simulator**. This is the owner's decision of 2026-12-03. A real lab may be connected later, behind the same human `execute` gate, but no real-system action path exists in the code. The one connector is the in-process simulator. It refuses any setup that is not synthetic: a setup without its `synth.json` marker, a lake whose catalog is not the synthetic-lake kind, an action store not stamped synthetic, a case without a simulated clock, or a setup that did not record `effects`. Forged markers and alias spellings of a marker are refused too.

The simulator reports only two things: the command was accepted or refused, and the target's connector state (isolated or enabled). It never says whether a beat of the storyline stopped. The analyst learns whether containment took only by querying later simulated time.

## Effects setups

Build a setup with `--effects` (stack layout only). Effects with the org is refused for now. A build whose lake is projected above 1.2 GB is refused, because an effects setup doubles the disk:

- PATH's pristine lake is kept in the truth folder as `truth/lake-base.sqlite`.
- The analyst's connector reads only the **world lake**. It is rebuilt from the pristine lake and the setup-level action store, so it always reflects every executed action.
- `rebuildWorld` is the only way the world is rebuilt from the store, and it takes the proof: an entry whose source case is missing or no longer proves its execution is kept out (and said). At start-up it completes a stop that happened between a store entry and its apply. The raw appliers are private to the world module (a fence test holds it).

## The store is the authority

Two workbenches (two processes) can share one setup and one action store. The in-process mutex around an execution is only a cheap first line; the **store's own transaction** is what keeps them apart. `enter` runs in one exclusive SQLite transaction on the store's file, and `execute` holds that write lock across the connector's answer, the case's record and the entry, so a second process waits and then sees the store as it is. Inside it the store re-reads its head, recomputes the target's state (a second entry for one kind and exact target is refused), verifies the SOURCE (the case's own ledger read now: the entry named by case, seq and hash is the accepted execution its fold holds, and the shared proof holds; a missing, skipped duplicate or failing source is refused with a sentence and nothing is written), and keeps a UNIQUE key on (kind, target) and on the executed entry. `verify` of the store runs the same proof on every stored entry.

## The effect rule

The rule is a pure function in code. It is never a model's decision and it reads no clock.

- An action takes only when its kind and its target match a stop of a beat exactly, and the action's instant is within that stop's `until`.
- Only rows strictly after the action's instant are affected.
- The same actions always give the same effect state, byte for byte. Replay equals live.

## The action store

Each setup has an action store. Every entry is hash-chained and time-ordered (an entry earlier than the one before it is refused). The source proof of an action (live execute, recovery, `verify`) rests on a chain-verified prefix: the case ledger's hash chain is recomputed from entry 1 through the execution, and an edited row with a stale hash, a gap, a swapped row or a stale prev link is a proof failure. A store transaction nested in a held one promotes its state only when the outermost commit stands. Caps, each tested at the limit and one over:

- 8 requests per case
- 4 signatures per action
- 200 characters of reason
- 64 characters of target
- 64 actions per setup
- 5000 world rows per action

A target is an exact member of the public inventory. Every alias (case change, padding, trailing dot, FQDN form, `domain\user`, `user@domain`, an address in place of a name, a unicode lookalike) is refused with a sentence.

## The `execute` stage

Acting is a human gate. The stage is `role: execute` with `runs: script`. Its signers are `{seats, quorum, each_seat: true}` with at least two seat kinds, and `each_seat` is set on every multi-seat gate. Verify recomputes the rule from the run's lock and the bound org.

- `action.signed` has one entry per org seat id. Each seat kind signs once, and no seat signs twice.
- Personas are allowed only in a synthetic org. They are recorded as simulated, with `played_by`, and are made only by `Engine.simulateApproveAction`.
- A person alone requests and executes, and must resume the paused run.
- A model can **propose** an action (a typed kind, the exact target and prose). It can never execute one.

## Commands

- `bun run synth action request|approve|execute` (`approve` takes `--as-persona` in a synthetic setup).
- `bun run verify actions <store> [--cases <dir>] [--strict]` checks the store and joins it to each case that made an entry.
- `bun run synth effects check --config <dir>/config.yaml` recomputes each executed action's effect state from the store and the table, and compares it with the world lake. It prints counts only.

`query.issued` carries `world: {head}` in effects setups. Verify recomputes the world head at the query's instant.

Pre and post phases (state before an action, state after it) are computed by verify from the ledgers. They are never a stored field. A verification product needs at least one POST card, its residual items must sit on POST cards, and no lookup may claim the action early.

## One proof, one lock

- The case-side proof of an execution (`src/core/action-proof.ts`) is one function: the rule recomputed from the loop and the org the run bound, one signer per seat kind (each_seat), a person holding the seat or a persona only in a synthetic org, each sign-off's request hash and recomputed hash, instants in order, no freeze before it, the target's spelling and scope. The live `execute` command runs it before the connector is asked, start-up recovery runs it before an execution a stop cut short is entered or applied, and verify runs it again; they cannot diverge.
- Separation of duties applies to an action's approvals. The execute stage's `signers.sod` (or the org's rule for that loop and stage, merged as a gate's are) names clauses from the org grammar: `not-requester` (here the requester is whoever wrote `action.requested`, not the case's), `not-author` (the case's authors, a plan gate's signers among them) and `not-same-team`. The same function (`actionSodProblem`, called by the live approval, the live execute, start-up recovery and verify) judges every approval; a persona is judged as itself and as the person who made it act (`played_by`), and a spelling that reads as the requester (case, padding, width, a look-alike letter) is the requester. With no clause nothing changes. The shipped stack-effects stage and org declare none: its synthetic setup has one person who requests and plays every persona, so `not-requester` could never be met there; an org with two or more people that wants it writes `sod: [not-requester]`.
- An execution that fails it at start-up is not entered in the store and is not applied to the world; it is said, once, in the start-up problems (`actions: ...`), and verify names it. The world lake at start-up is made only from store entries whose source case still proves them (a missing case or a failing proof is said and kept out).
- The connector's state check, the case's `action.executed` and the store's entry are one critical section per action store (`ActionHost.exclusive`): two cases executing the same kind and target at once get one `accepted` and one `refused` (`already isolated`). The lock is in-process (one workbench per store).

## No gap between the check and the act (fourth review)

- The proof reads only the case entries BEFORE the execution's own sequence number (`executionProblems`, `storedExecutionProblem`, and the fold `executionSourceProblem` runs). A case ledger is append-only, so those entries are fixed for good: a check made now and a check made after any later write give the same verdict, and nothing any process appends later (a stale session's approval of the same request, say) can change the verdict of an execution already recorded. So the store's source check needs no lock on the case ledger (no lock-ordering between the case ledger and the store): between the check and the entry the only things that can change are entries after the execution, which the proof does not read. An approval of a request after its execution is refused live (a session first reads what other processes wrote, and its builder refuses again if the execution slipped in between; nothing is written), and, if one is on the ledger anyway, the fold skips it and verify flags it on its own entry; neither touches the execution.
- `ActionStore.enter` takes its source check as a required argument (a type error without it, and refused at run time). The one proof-free check, `NO_CHECK`, is a tests/helpers file and nothing in `src/` can import from `tests/` (a test holds it). `rebuildWorld` takes no verdict: its callback only says where a case's folder is, and it runs the shared source proof itself on each store entry's case, so no caller can apply an unproved source to the world.
- What a transaction appends is staged. The store's in-memory state, the ledger's subscribers and the world's application see an entry only through the outermost transaction: the memory is changed after it commits, and a rollback (the world's application throwing inside `enter`) drops it, so the next `enter` or read is consistent without reopening the store.

## The Judge

`src/synth/effects-answer.ts` is, with `src/modules/effects-world.ts`, the only reader of the effect table. A fence test and planted-bypass tests hold that no stage, tool, route, verify or discipline code imports either of them.

- **Effect label** on a `verification` assessment: `verified`, `partial`, `failed` or `side-effects`. The label is scored from the table and the case's recorded actions, not from the model's words.
- **Parts**: the residual items (targets that still show harm after the action), the collateral items, and the change parts for a change case.

## Loops

- **#50 change-request** (`change-request`): a change decision, then approval, then the `execute` stage, then publication at a publish gate. It is started manually from an action request. Its `execute` stage is the human gate above.
- **#51 effect-verify** (`effect-verify`): fired by the event `action.followup` 24 hours after an action (occurrence `<action id>/24h`, once per occurrence). It opens a case and never signs or executes. Its first gate is a plan gate that signs the scope of the action's target.

## Discipline facts

The discipline sheet reads ledgers only. It reports: actions without a signed gate (`without_gate`), actions outside scope (`outside_scope`), actions before their request's instant (`before_request`), queries that saw a stale world (`stale_lookups`), and simulated approvals.

## The first effects month

The acceptance test builds a small setup (stack plus effects only) and runs three actions. Their labels are `verified`, `side-effects` and `partial`. It checks that every ledger and the store verify, that the base lake hash is unchanged, and that every discipline fact is 0.

## What is cut or limited

- #13 deploy-and-watch (rule deployment into the alert writer) is cut. The alert queue is a truth-folder file, not a lake table, so the world lake cannot reach it.
- #51 has no `scope: required` plan-gate scope.
- #50's edge from the incident-response assessment is cut. A change request is started by hand.
- The +7 day follow-up is cut. Only +24 hours is built.
- No scripted analyst product exists, so label scoring against a published verification is not exercised in the month. The month runs a test-local frame-plus-execute loop. The real #50 and #51 are covered by load, seat and trigger tests only.
- The `failed` label is covered by the pure matrix only.
- No change-script drafting and no undo or rollback action. An action is a typed kind, an exact target and prose.

## What no ledger proves

The ledgers prove the sequence of requests, approvals, executions and queries, and that the hashes hold. They do not prove that a containment worked in the real world. Only a later query of simulated time shows what the effect was, and only in the simulator.

## Overview

In a synthetic `--effects` setup a person can request, approve and execute a containment action (isolate a host, disable an account). The one connector is a simulator: it reports only accepted or refused and the target's state, and an analyst learns whether containment took only by querying later simulated time. Acting is refused in any real setup. See `docs/effects.md`, and `docs/seats.md` for the execute gate.
