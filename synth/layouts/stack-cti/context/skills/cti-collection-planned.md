---
kind: skill
id: cti-collection-planned
title: Reading open-source reporting that code collected
---
The rows of a report lookup carry claim ids and, where a claim names one, an indicator (address, domain or hash). Read the cards to get them. Quote claim ids and values exactly as the rows give them.

Code ran the plan's lookups, including any from a report to its indicators (report_to_addresses, report_to_domains, report_to_hashes). A hop follows a few values only: the part about the accepted steps says how many were not looked up.

A route cannot hold a lookup from a type to itself, so who held an indicator and what the feed holds were not run by the plan. Look those up yourself for each indicator the answer may rest on, with run_pivot on the value: address_to_history, domain_to_history, address_to_feed, domain_to_feed, hash_to_feed.

Say which values were looked up, what came back empty and which were not looked up. An empty answer is not proof of anything.
