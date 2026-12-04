---
kind: skill
id: cti-planning
title: Planning over open-source reporting
---
A "have" value is one you know now: a value the question or the case names. Never write a placeholder or a reference to another step ("the reports from step 1"). If a lookup needs a value that does not exist yet, do not make a sub-goal that starts from it.

To follow from one lookup to the next, use one sub-goal that starts from a known value and has a route of several pivots in order (for a reported operator: actor_to_reports then report_to_claims), or name a playbook. A route follows one value at each later hop; a playbook follows every value up to its limit.

Playbook for rolling up reporting, by the type the question starts from: cti-actor-reporting (actor), cti-cve-reporting (cve), cti-nation-reporting (nation). Give it as "playbook" with an empty route and the starting value in "have".

A playbook runs with no researcher, so nothing in it looks further. Also plan one route sub-goal from the same starting value (the one pivot that gets its reports, for example actor_to_reports): its researcher reads what came back and looks up the indicators named there. No pivot leads from a report or a claim to its indicators, so do not plan a route that tries to.

Two such sub-goals are usually enough. Never send a sub-goal with an empty "have", or with an empty "route" and no playbook.
