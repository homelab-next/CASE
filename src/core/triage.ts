// The triage vocabulary (slice 18): what a triage note disposes, where it may route, and the limits of its fields. Browser-safe: no imports.
// A disposition and a route are the analyst's proposal; a person signs the publish gate, and the signed publish is the decision.

/** What an L1 triage says of an alert group. */
export const DISPOSITIONS = ["fp", "benign-tp", "tp-escalate", "duplicate", "needs-info"] as const;
export type Disposition = (typeof DISPOSITIONS)[number];
/** Where a disposed group goes next. */
export const ROUTES = ["close", "detection-engineering", "investigation", "incident-response", "insider-inquiry", "merge", "hold"] as const;
export type Route = (typeof ROUTES)[number];
/** The routes each disposition may take. */
export const ROUTE_ALLOWED: Readonly<Record<Disposition, readonly Route[]>> = {
  "fp": ["close", "detection-engineering"],
  "benign-tp": ["close", "detection-engineering"],
  "tp-escalate": ["investigation", "incident-response", "insider-inquiry"],
  "duplicate": ["merge"],
  "needs-info": ["hold"],
};
/** The observable type of an alert's id: a triage note disposes the starting values of this type. */
export const ALERT_TYPE = "alert";
/** The most alerts one triage note disposes. */
export const TN_ALERTS_MAX = 16;
/** The longest cause text, in characters. */
export const CAUSE_MAX = 600;
/** The cause of a false or benign alert: what the activity was, citing the cards that show it. */
export interface TnCause { text: string; cites: string[] }
