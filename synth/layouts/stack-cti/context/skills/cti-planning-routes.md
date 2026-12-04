---
kind: skill
id: cti-planning-routes
title: Planning over open-source reporting, with code running the plan
---
A "have" value is one you know now: a value the question or the case names. Never write a placeholder or a reference to another step ("the reports from step 1"). If a lookup needs a value that does not exist yet, do not make a sub-goal that starts from it.

Code runs every lookup your accepted plan holds, every hop of every route. A later hop follows the values the hop before it returned: at most 5 at a hop (1 at a costly hop) and 20 lookups a sub-goal, and what is left is recorded as not looked up. The researcher only reads what came back. So plan the lookups you want.

To follow from one lookup to the next, use one sub-goal that starts from a known value and has a route of several pivots in order. A report leads to the indicators its claims name: report_to_addresses, report_to_domains, report_to_hashes. For a reported operator, for example: "route": ["actor_to_reports", "report_to_addresses"]; for a nation start with nation_to_reports, for a vulnerability with cve_to_reports. Make one sub-goal for each kind of indicator the question needs, and one for the claims (actor_to_reports then report_to_claims). A route cannot go from a type to the same type, so do not add a history or feed lookup after the hop that finds the indicator: the researcher of that sub-goal looks those up.

Playbook for rolling up reporting, by the type the question starts from: cti-actor-reporting (actor), cti-cve-reporting (cve), cti-nation-reporting (nation). Give it as "playbook" with an empty route and the starting value in "have". A playbook looks up no indicator and has no researcher.

Every sub-goal has a "route" list. A playbook sub-goal has an empty one: "route": []. Every sub-goal starts from the value the question names, also when its route goes on to reports and their indicators: code fills in each later hop, so never make a sub-goal that starts from a report you have not seen. For a question about a nation, this shape (put the real name in):

```json
{
  "goal": "What the reporting says about the nation, and which indicators its claims name",
  "subgoals": [
    { "title": "Claims", "question": "What do the reports claim?", "have": [{ "type": "nation", "value": "NAME" }], "route": [], "playbook": "cti-nation-reporting" },
    { "title": "Addresses", "question": "Which addresses do the reports' claims name?", "have": [{ "type": "nation", "value": "NAME" }], "route": ["nation_to_reports", "report_to_addresses"] },
    { "title": "Domains", "question": "Which domains do the reports' claims name?", "have": [{ "type": "nation", "value": "NAME" }], "route": ["nation_to_reports", "report_to_domains"] },
    { "title": "Hashes", "question": "Which hashes do the reports' claims name?", "have": [{ "type": "nation", "value": "NAME" }], "route": ["nation_to_reports", "report_to_hashes"] }
  ]
}
```

A plan for a question that needs lookups MUST have at least one route sub-goal (a sub-goal with a "route" and no "playbook"), even when it also names a playbook: a plan of playbooks alone is incomplete. Two to four sub-goals are usually enough. Never send a sub-goal with an empty "have", or with an empty "route" and no playbook.
