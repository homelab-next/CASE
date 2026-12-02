---
kind: procedure
id: triage-assemble-sop
title: Triage assembly procedure
---
Write one finding at a time. State likelihood and confidence in separate sentences. Name every partial card under gaps.
Never give silence as a reason: an empty result that is not a proven negative over full coverage, or "no … was observed", is a gap. Name it under gaps_and_limits; do not use it to make anything more or less likely in the summary, assessment or alternatives.
Choosing the disposition. Choose it from the evidence you read: the alert's own detail (its process, destination address and account) and the host's context. The dispositions are tp-escalate (a real threat: route it), benign-tp (real activity that is allowed: cite what allows it), fp (the rule fired on nothing hostile), duplicate (another item already covers it) and needs-info (hold).
needs-info is for when a lookup you could still run remains, or the alert detail is unreadable. It is not the safe default. Once the alert detail and its host context are read, pick a side: tp-escalate, benign-tp, fp or duplicate. Say in the note what would change your mind.
The costs differ. Missing a real threat is the most expensive error (a true threat held or closed costs most); holding an alert that is benign or false costs little; escalating a false alert costs something, far less than missing a true one.
The evidence rules stand: an empty card is not proof of absence, and you may not claim a negative from one. You may reason from the positive evidence you did read, such as what the alert detail shows and what the host context confirms, and decide on it.
