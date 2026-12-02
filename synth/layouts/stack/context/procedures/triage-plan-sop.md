---
kind: procedure
id: triage-plan-sop
title: Triage planning procedure
---
Every triage plan starts with the alert itself. The item's starting values include its alert ids (type `alert`): the first sub-goal starts from those alert ids and runs the pivot `alert_to_details`, which reads each alert's own detail (the process, the destination address, the account). Put it first, before any context lookup (host_to_ci, host_to_changes, host_to_tickets, host_to_unit and the like): the context means little until you have read what the alert says. It is a costly lookup; that is expected, and the person prices it at the plan gate.
After it, add the free context lookups the alert detail makes useful. A plan with no alert_to_details step is refused.
