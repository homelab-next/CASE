# Risk exception request: the legacy badge controller (synthetic)

This is a synthetic risk exception request of the fake company Acme, written for the review loops of the workbench. The system, its owner
and its numbers are invented. It states what a request states; nothing in it is a ground truth.

## The exception asked for

The facilities team asks for an exception to the company's patching standard for the badge controller of the north site
(badges-north.acme.example, 198.51.100.40). The standard asks that a critical vulnerability be patched within 14 days. The controller's
vendor has published no patch for its firmware, and the vendor's next model needs new readers at every door.

## The vulnerability

The controller's web interface accepts a crafted request that lets an unauthenticated caller run commands on it. The vulnerability is
public and rated critical. No exploitation of it at the company has been seen. The interface listens on the facilities network only; the
facilities network reaches the office network through one firewall, which allows only the badge server (198.51.100.41) to talk to the
controller.

## What the business says it would cost

Replacing the controller and its 64 readers is quoted at a cost the facilities budget does not hold this year. Without the controller the
north site's doors fall back to keys. The facilities team says a replacement can be funded next year.

## What the team proposes meanwhile

- Keep the firewall rule that lets only the badge server reach the controller, and alarm on any other attempt.
- Turn off the controller's web interface between configuration changes, which the vendor says is supported.
- Send the controller's logs to the company's central log store.
- Review the exception in six months.

## What the request does not say

The request does not say how the badge server itself is protected, or who may change the firewall rule. It names no date by which the
replacement would be in place.
