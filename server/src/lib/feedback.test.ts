import { describe, expect, it } from "vitest";
import type { GameRow } from "../db.js";
import { isSetAside, snoozeUntil } from "./feedback.js";

/** A local time, so the 4am cut-off reads the same in any time zone the suite runs in. */
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

describe("snoozeUntil", () => {
  it("ends Not tonight at 4am tomorrow for an evening click", () => {
    expect(snoozeUntil("tonight", local(2026, 12, 13, 21, 30))).toEqual(local(2026, 12, 14, 4));
  });

  it("ends Not tonight at 4am the same morning for a click after midnight", () => {
    // Half past one is still the same night; the game is back once it's over.
    expect(snoozeUntil("tonight", local(2026, 12, 14, 1, 30))).toEqual(local(2026, 12, 14, 4));
  });

  it("ends Not tonight a day later for a click at 4am sharp", () => {
    expect(snoozeUntil("tonight", local(2026, 12, 14, 4))).toEqual(local(2026, 12, 15, 4));
  });

  it("crosses a month and a year end", () => {
    expect(snoozeUntil("tonight", local(2026, 12, 31, 22))).toEqual(local(2027, 1, 1, 4));
  });

  it("snoozes for a week, a month or three months", () => {
    const now = local(2026, 12, 13, 21, 30);
    expect(snoozeUntil("week", now)).toEqual(local(2026, 12, 20, 21, 30));
    expect(snoozeUntil("month", now)).toEqual(local(2027, 1, 12, 21, 30));
    expect(snoozeUntil("quarter", now)).toEqual(local(2027, 3, 13, 21, 30));
  });
});

describe("isSetAside", () => {
  const now = new Date("2026-12-13T20:00:00Z");
  const g = (over: Partial<GameRow>) =>
    ({ snoozed_until: null, never_recommend: 0, ...over }) as GameRow;

  it("sets aside a game snoozed until later", () => {
    expect(isSetAside(g({ snoozed_until: "2026-12-14T04:00:00.000Z" }), now)).toBe(true);
  });

  it("lets a snooze lapse on its own", () => {
    expect(isSetAside(g({ snoozed_until: "2026-12-13T19:59:59.000Z" }), now)).toBe(false);
  });

  it("sets aside a game you never want recommended", () => {
    expect(isSetAside(g({ never_recommend: 1 }), now)).toBe(true);
  });

  it("leaves an ordinary game alone", () => {
    expect(isSetAside(g({}), now)).toBe(false);
  });
});
