# The person

You know things no source holds, and you can go and look. The workbench records what you say as yours, keeps it apart from what a source returned, and labels every finding that rests on it.

Each finding is labelled with its id (f1, f5 …) wherever it appears, since reviewers, checks and the controller name findings by id. A refused command of yours (an answer, an overrule, a ruling, a statement, a send-back) says "Refused:" and the server's reason beside the control that sent it.

Where to act: answer a question in **Questions for you**, first under the brief on the case screen (and at the top of the Narrative lens); overrule a finding with the **Overrule** button under it in the Narrative lens, or beside it in the list of findings under Questions for you at the publish gate. The publish gate's box names the questions still open and the overrules in force next to Approve. None of these passes a gate.

## A statement

"Add what you know" in the Incoming column (or `state <text>` in the command bar) records a statement: your text (at most 4000 characters), how you know it (saw it myself, did it myself, was told, or did not say how; the command bar records "did not say how"), an optional detail (at most 500 characters), up to 20 values it is about, and a marking no lower than the case's. It is a card made by you, with no query, no source and no rows. It is shown as "your statement", never as "nothing found".

An agent is shown it as "Source: the person (…). A statement by the person running the investigation, not data from a source." and may cite it like any card. When a draft cites a statement, the workbench (not the analyst) writes a sources entry "the person" naming each statement, how you know it and which findings cite it. Each such finding in `product.md` gets a line "Rests on the person's statement: [c5] (did it myself). A statement, not data from a source.", and the provenance has a `person` block. Check 5 fails a finding that cites a statement when the sources do not say so.

## Overruling a finding

In the Narrative lens, each finding has an Overrule button that opens its form in place: a likelihood, a confidence, whether it must stay or be dropped, and a note, which is required. Your latest overrule of a finding replaces the earlier one; setting nothing withdraws it. Overrules hold for the whole case, not one run.

Code holds every draft to your overrule, not the analyst's prompt: Assemble's builder sets the likelihood (and words the statement again), the confidence, or restores or drops the finding in each draft it makes. Neither reviewer may move it back: a point that would do so is refused or not sent back, and a draft that does not hold an overrule cannot be published. An overrule made while a run is in progress, off the publish gate, sends the work back to Assemble when the current stage ends, with your overrule as the reason, so the analyst rewrites the finding's confidence basis and reasoning to rest on your note. At the publish gate nothing goes back by itself: see "Your changes at the publish gate" below. A reviewer's point about the overruled finding's reasoning or wording still goes back to the analyst; only a point that asks for another value is held. The published product says under the finding which value you set, with your note, and the provenance lists your overrules.

## Revising a ruling

When Evaluate and Challenge disagree on a finding, the run waits for your ruling. You can change a ruling while its run is in progress ("Change the ruling" in the Narrative lens). The latest ruling is the one that holds; the earlier ones are kept and shown as replaced. A ruling changed at the publish gate waits with your other changes (below). Between a ruling and an overrule of the same finding, the later one holds: an overrule made after a ruling takes its place, and a ruling that keeps a value, made after an overrule, takes the overrule's place.

## Your changes at the publish gate

At the publish gate an overrule, a revised ruling or an answer does not send the draft back by itself, so you can make several against the draft on screen. The gate box lists them under "Your changes" (each with its finding's id) beside Approve, with one button, "Send back to Assemble with my changes": it records a send-back in your name with all of their reasons together (`send_back_changes`, or the button), and the run goes on from Assemble. While changes are unsent, Approve reads "Approve without my changes" and the box says the draft does not hold them; Approve stays the gate's own button, and a draft that does not hold an overrule still cannot be published.

## Questions

Plan, Research and Assemble may put a question to you with `ask_person` (the sample gives those three stages the skill `ask-the-person`; the reviewers may not ask). A question says why it matters and which cards and values it is about. It appears in Questions for you, under the brief and at the top of the Narrative lens, and the brief counts the questions waiting for you; once answered it folds to one line with its answer card. Answer it there, or with `answer ask-1 <text>` in the command bar. The answer is a card, a statement that answers the question, marked at least as strictly as the case and as the model request that wrote the question. A question takes one answer; to correct one, add a statement.

At most `questions.max_open` questions (default 3) may be unanswered in a run; `0` turns asking off:

```yaml
questions: { max_open: 3 }
```

A stage may mark its question blocking when its result would be wrong without the answer. The stage finishes its pass, and the run then pauses before the next stage, waiting for your answer. Answering resumes the run by itself. Resuming without an answer goes on without it: the question is recorded as gone on without, that stage's later questions do not block, and every draft names it under "Questions the person has not answered:" in its gaps and limits. Check 8 fails a draft whose gaps do not name an open question.

## Editing the plan in the explorer

At the plan gate the Steps lens has an **Edit in explorer** button, from PATH's explorer (v0.8.0; PATH's pure modules only, drawn here by the workbench's own page). It opens already filled from the plan the model proposed: the starts it began from, the goals each sub-goal wants and the route it chose, marked as the agent's. You can add a start (a type or a column, always with a value), add goals (a type or a column), ask the route finder for routes from the starts to a goal, and pick one route per goal. You can also pick a single hop as a waypoint. Every hop you pick, waypoint or not, becomes a step of the plan; nothing you add is dropped. A playbook step the planner chose is shown locked and kept as it is. Costly and unconfirmed hops are marked, and the summary names the hops that need a budget.

Two buttons finish it. **Accept edited plan** writes your plan (a new `plan.proposed` in your name, by the same stage) and its acceptance in one commit, under every rule `accept_plan` has: only a person, the seat and its sign-off where the plan gate names signers, separation of duties, and a budget for each costly pivot you want to run (the explorer takes budgets by pivot, since the steps do not exist until the plan is built). **Propose only** writes your plan and leaves it for you, or another seat, to accept with `accept_plan`. A pick is sent as identifiers only (starts with values, goal keys, pivot ids); the server rebuilds every hop from the loaded registry, checks each route is one the route finder offers for those starts, goals, limits and window, and never trusts evidence, cost or gate from the page. It is refused, writing nothing, when the plan changed since you opened the explorer, in a probe child (whose free-steps plan gate is passed by code and stays the one exception), or for an agent. A plan made this way carries two optional fields, `explorer` (basis, starts, goals, summary) and `via` on each step (its columns, evidence, cost class and gate); a plan the model made carries neither, and old ledgers are unchanged. The three read routes (`GET /api/cases/:id/explorer/graph` and `/prefill`, `POST /api/cases/:id/explorer/explore`) write nothing.
