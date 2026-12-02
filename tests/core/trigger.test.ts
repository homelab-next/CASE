// Slice 20, Task 2: the trigger vocabulary and the OnCalendar subset (UTC only), pure. Accepted forms give exact occurrences across a week and a month boundary;
// each refused form has its sentence.
import { expect, test } from "bun:test";
import { calendarProblem, occurrences, OCCURRENCES_MAX, SCHEDULE_SPAN_MAX_DAYS, spanMs, triggerProblem } from "../../src/core/trigger";

// 2026-11-30 is a Monday
const W = (from: string, to: string, spec: string): string[] => occurrences(spec, from, to);

test("daily and hourly across a month boundary", () => {
  expect(W("2026-11-29T00:00:00.000Z", "2026-12-02T00:00:00.000Z", "daily")).toEqual(["2026-11-30T00:00:00.000Z", "2026-12-01T00:00:00.000Z", "2026-12-02T00:00:00.000Z"]);
  expect(W("2026-11-30T22:00:00.000Z", "2026-12-01T01:00:00.000Z", "hourly")).toEqual(["2026-11-30T23:00:00.000Z", "2026-12-01T00:00:00.000Z", "2026-12-01T01:00:00.000Z"]);
});

test("weekly is Monday 00:00 over a week and a half-open window: after is exclusive, until inclusive", () => {
  expect(W("2026-11-30T00:00:00.000Z", "2026-12-21T00:00:00.000Z", "weekly")).toEqual(["2026-12-07T00:00:00.000Z", "2026-12-14T00:00:00.000Z", "2026-12-21T00:00:00.000Z"]);
  expect(W("2026-11-29T23:59:59.999Z", "2026-11-30T00:00:00.000Z", "weekly")).toEqual(["2026-11-30T00:00:00.000Z"]);
  expect(W("2026-11-30T00:00:00.000Z", "2026-12-06T23:59:59.999Z", "weekly")).toEqual([]);
});

test("a day list with a time: Mon,Wed at 09:30, and with seconds", () => {
  expect(W("2026-11-29T00:00:00.000Z", "2026-12-08T00:00:00.000Z", "Mon,Wed *-*-* 09:30")).toEqual(["2026-11-30T09:30:00.000Z", "2026-12-02T09:30:00.000Z", "2026-12-07T09:30:00.000Z"]);
  expect(W("2026-11-29T00:00:00.000Z", "2026-12-01T00:00:00.000Z", "*-*-* 23:59:30")).toEqual(["2026-11-29T23:59:30.000Z", "2026-11-30T23:59:30.000Z"]);
  expect(W("2026-12-04T00:00:00.000Z", "2026-12-13T00:00:00.000Z", "Sun *-*-* 00:00:00")).toEqual(["2026-12-06T00:00:00.000Z", "2026-12-13T00:00:00.000Z"]);
});

test("an empty or backwards range gives none, and one call returns at most the cap, sorted", () => {
  expect(W("2026-12-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z", "daily")).toEqual([]);
  const many = W("2020-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z", "hourly");
  expect(many).toHaveLength(OCCURRENCES_MAX);
  expect([...many].sort()).toEqual(many);
  expect(many[0]).toBe("2020-01-01T01:00:00.000Z");
});

test("each refused form has its sentence", () => {
  const table: [string, string][] = [
    ["monthly", "OnCalendar is hourly, daily, weekly, or [Dow,Dow ]*-*-* HH:MM[:SS]; not \"monthly\""],
    ["*-*-01 00:00", "OnCalendar is hourly, daily, weekly, or [Dow,Dow ]*-*-* HH:MM[:SS]; not \"*-*-01 00:00\""],
    ["Mon..Fri *-*-* 09:00", "OnCalendar is hourly, daily, weekly, or [Dow,Dow ]*-*-* HH:MM[:SS]; not \"Mon..Fri *-*-* 09:00\""],
    ["*-*-* 24:00", "OnCalendar time 24:00 is not a time of day (HH 00 to 23, MM and SS 00 to 59)"],
    ["*-*-* 09:60", "OnCalendar time 09:60 is not a time of day (HH 00 to 23, MM and SS 00 to 59)"],
    ["*-*-* 9:00", "OnCalendar is hourly, daily, weekly, or [Dow,Dow ]*-*-* HH:MM[:SS]; not \"*-*-* 9:00\""],
    ["Funday *-*-* 09:00", "OnCalendar day \"Funday\" is not Mon, Tue, Wed, Thu, Fri, Sat or Sun"],
    ["Mon,Mon *-*-* 09:00", "OnCalendar names the day Mon twice"],
    ["*-*-* 09:00 UTC", "OnCalendar is hourly, daily, weekly, or [Dow,Dow ]*-*-* HH:MM[:SS]; not \"*-*-* 09:00 UTC\""],
    ["", "OnCalendar is hourly, daily, weekly, or [Dow,Dow ]*-*-* HH:MM[:SS]; not \"\""],
  ];
  for (const [spec, why] of table) expect(calendarProblem(spec)).toBe(why);
  for (const ok of ["hourly", "daily", "weekly", "*-*-* 09:00", "Mon *-*-* 09:00:30", "Sat,Sun *-*-* 00:00"]) expect(calendarProblem(ok)).toBeNull();
});

test("spanMs reads 30m, 12h, 7d, 1w and refuses the rest", () => {
  expect(spanMs("12h")).toBe(43_200_000);
  expect(spanMs("7d")).toBe(604_800_000);
  expect(spanMs("1w")).toBe(604_800_000);
  for (const bad of ["0d", "7", "d", "1.5d", "7y", "-1d", ""]) expect(spanMs(bad)).toBeNull();
  expect(SCHEDULE_SPAN_MAX_DAYS).toBe(400);
});

const base = { id: "weekly-report", schedule: { oncalendar: "weekly" } };
test("triggerProblem: the valid forms", () => {
  expect(triggerProblem(base)).toBeNull();
  expect(triggerProblem({ ...base, schedule: { oncalendar: "Mon *-*-* 06:00", priority: "low", coalesce: false }, overlap: "allow", question: "What changed?", window: { last: "7d" }, marking: "TLP:AMBER", link: { baseline: "previous" } })).toBeNull();
  expect(triggerProblem({ id: "closed", event: "alert.item" })).toBeNull();
  expect(triggerProblem({ id: "now", manual: true, question: "Run it" })).toBeNull();
});

test("triggerProblem: each refusal has its sentence", () => {
  const table: [unknown, string][] = [
    ["x", "a trigger is a mapping"],
    [{ schedule: { oncalendar: "weekly" } }, "a trigger's id matches ^[a-z][a-z0-9-]{0,47}$"],
    [{ id: "t", schedule: { oncalendar: "weekly" }, cron: "0 0 * * 1" }, "trigger t has an unknown key \"cron\" (cron is not accepted; give schedule.oncalendar)"],
    [{ id: "t" }, "trigger t names exactly one of schedule, event, inbox or manual"],
    [{ id: "t", schedule: { oncalendar: "weekly" }, event: "alert.item" }, "trigger t names exactly one of schedule, event, inbox or manual"],
    [{ id: "t", inbox: "triage" }, "trigger t: CASE has no inbox lane"],
    [{ id: "t", manual: false }, "trigger t: manual is true"],
    [{ id: "t", event: "alert.closed" }, "trigger t: event is one of alert.item, product.published, register.expiry, register.claim, hr.leave, action.followup"],
    [{ id: "t", schedule: { oncalendar: "monthly" } }, "trigger t: OnCalendar is hourly, daily, weekly, or [Dow,Dow ]*-*-* HH:MM[:SS]; not \"monthly\""],
    [{ id: "t", schedule: {} }, "trigger t: schedule names an oncalendar"],
    [{ id: "t", schedule: { oncalendar: "weekly", cron: "x" } }, "trigger t: schedule has an unknown key \"cron\""],
    [{ id: "t", schedule: { oncalendar: "weekly", coalesce: "yes" } }, "trigger t: coalesce is true or false"],
    [{ id: "t", schedule: { oncalendar: "weekly", priority: 1 } }, "trigger t: priority is a string"],
    [{ ...base, overlap: "queue" }, "trigger weekly-report: overlap is skip or allow"],
    [{ ...base, window: { last: "forever" } }, "trigger weekly-report: window.last is a span like 12h or 7d (1 minute to 400 days)"],
    [{ ...base, window: { last: "401d" } }, "trigger weekly-report: window.last is a span like 12h or 7d (1 minute to 400 days)"],
    [{ id: "t", event: "alert.item", window: { last: "7d" } }, "trigger t: window is for a schedule or a manual trigger"],
    [{ ...base, marking: "TLP:PURPLE" }, "trigger weekly-report: marking is one of the TLP markings"],
    [{ ...base, link: { baseline: "first" } }, "trigger weekly-report: link.baseline is previous"],
    [{ ...base, question: "" }, "trigger weekly-report: question is a text of 1 to 2000 characters"],
  ];
  for (const [decl, why] of table) expect(triggerProblem(decl)).toBe(why);
  // slice 21: a manual trigger may name a window (a control test over the last week); a bad span is refused as for a schedule
  expect(triggerProblem({ id: "t", manual: true, window: { last: "7d" } })).toBeNull();
  expect(triggerProblem({ id: "t", manual: true, window: { last: "forever" } })).toBe("trigger t: window.last is a span like 12h or 7d (1 minute to 400 days)");
});
