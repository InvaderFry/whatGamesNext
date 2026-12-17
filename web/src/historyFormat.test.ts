import { describe, expect, it } from "vitest";
import { duration, periodLabel, shortDate } from "./historyFormat";

describe("history dates", () => {
  it("labels hours by the syncs either side, naming the month once when they share it", () => {
    expect(periodLabel("2025-12-03T12:00:00Z", "2025-12-10T12:00:00Z")).toBe(
      "between 3 and 10 Dec 2025",
    );
    expect(periodLabel("2025-11-28T12:00:00Z", "2025-12-03T12:00:00Z")).toBe(
      "between 28 Nov 2025 and 3 Dec 2025",
    );
    expect(periodLabel("2024-12-30T12:00:00Z", "2025-01-02T12:00:00Z")).toBe(
      "between 30 Dec 2024 and 2 Jan 2025",
    );
  });

  it("says when it only knows the day the hours were seen", () => {
    expect(periodLabel(null, "2025-12-10T12:00:00Z")).toBe("seen 10 Dec 2025");
    expect(periodLabel("2025-12-10T09:00:00Z", "2025-12-10T12:00:00Z")).toBe("on 10 Dec 2025");
  });

  it("leaves this year's year off", () => {
    const year = new Date().getFullYear();
    expect(shortDate(`${year}-03-05`)).toBe("5 Mar");
    expect(periodLabel(`${year}-03-05T12:00:00Z`, `${year}-03-09T12:00:00Z`)).toBe(
      "between 5 and 9 Mar",
    );
  });

  it("reads a typed finish date as that calendar day", () => {
    expect(shortDate("2019-06-01", true)).toBe("1 Jun 2019");
  });

  it("shows minutes under an hour, hours above", () => {
    expect(duration(20)).toBe("20m");
    expect(duration(150)).toBe("2.5h");
  });
});
