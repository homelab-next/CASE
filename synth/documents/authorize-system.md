# Authorization package: the payroll portal (synthetic)

This is a synthetic authorization package of the fake company Acme, written for the review loops of the workbench. The system, its owner,
its hosts and its findings are invented. It states what a package states; nothing in it is a ground truth.

## The system and its boundary

The payroll portal (payroll.acme.example) lets the company's staff read their payslips and change their bank details. It runs on two web
hosts, 192.0.2.21 and 192.0.2.22, behind a load balancer at 192.0.2.20, and one database host, 192.0.2.30, in the company's main site. Its
boundary is those four hosts, the portal's code and its service accounts. Staff sign in through the company's single sign-on
(sso.acme.example), with a second factor. The payroll provider's file transfer, sftp.payroll-provider.example, is outside the boundary.

The system owner is the head of payroll. The portal holds personal data of every member of staff: names, addresses, bank account numbers
and salaries. It is categorised moderate for confidentiality and integrity, and low for availability: a day without it is an inconvenience,
not a loss.

## The controls assessed

The assessment covered access control, audit and accountability, configuration management, identification and authentication, system and
communications protection, and contingency planning, against the company's control baseline for a moderate system. Of 112 controls in
scope, 104 were found implemented as described, 6 partly implemented and 2 not implemented.

## The open findings

- F-1 (moderate): the portal's administration pages are reachable from the company's whole internal network, not only from the payroll
  team's subnet. A plan of action names a fix by the end of the next quarter.
- F-2 (moderate): the database host's audit log is kept for 30 days; the baseline asks for 90. More storage is ordered.
- F-3 (low): two service accounts have passwords older than a year. The owner has asked for them to be rotated.
- F-4 (low): the contingency plan has not been tested this year. A test is planned for the next quarter.
- F-5 (low): the web hosts' TLS configuration still offers one cipher suite the baseline deprecates.
- F-6 (low): the portal's dependency list was last reviewed eight months ago.
- F-7 (high, not implemented): bank detail changes are not confirmed to the member of staff by a second channel, so a stolen session could
  redirect a salary without the member of staff knowing until payday.
- F-8 (moderate, not implemented): the load balancer's logs are not sent to the company's central log store.

## The residual risk

The assessor's view is that the residual risk is moderate. The largest part of it is F-7: an attacker with a member of staff's session
could change their bank details and redirect one salary payment. The owner proposes to email every bank detail change to the member of
staff's work address within the hour, from the next release, as a compensating control until a second channel is built. F-8 means a
misuse of the load balancer would not be seen centrally.

## What the owner asks

The owner asks for an authorization to operate for twelve months, on the condition that F-7's compensating control ships within thirty
days and F-1 and F-8 are closed within the plan of action's dates.
