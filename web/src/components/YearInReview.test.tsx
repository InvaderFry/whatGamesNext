import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import YearInReview from "./YearInReview";
import { api, type YearInReview as Review } from "../api";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return { ...actual, api: { ...actual.api, yearInReview: vi.fn() } };
});

const yearInReview = vi.mocked(api.yearInReview);
const thisYear = new Date().getFullYear();

function review(overrides: Partial<Review> = {}): Review {
  return {
    year: thisYear,
    years: [thisYear],
    since: `${thisYear}-01-01T00:00:00.000Z`,
    beforeRecording: false,
    partial: false,
    empty: false,
    hours: 42.5,
    gamesPlayed: 6,
    mostPlayed: [{ title: "Hades", platform: "pc", hours: 20 }],
    genres: [{ genre: "Roguelike", hours: 20 }],
    finished: 3,
    longestFinished: { id: 1, title: "Hades", hours: 21 },
    started: 4,
    abandoned: 1,
    ...overrides,
  };
}

beforeEach(() => {
  yearInReview.mockReset();
});

describe("Year in review", () => {
  it("shows the year's hours, finishes and most played", async () => {
    yearInReview.mockResolvedValue(review());
    render(<YearInReview />);
    expect(await screen.findByText("42.5h")).toBeInTheDocument();
    expect(screen.getByText("played, across 6 games")).toBeInTheDocument();
    expect(screen.getByText(/The longest game you finished/)).toHaveTextContent(
      "Hades, 21h of main story",
    );
    expect(screen.getByText("Most played")).toBeInTheDocument();
  });

  it("says when recording started partway through the year", async () => {
    yearInReview.mockResolvedValue(
      review({ partial: true, since: `${thisYear}-11-05T10:00:00.000Z` }),
    );
    render(<YearInReview />);
    expect(
      await screen.findByText(new RegExp(`Recording started on 5 Nov ${thisYear}`)),
    ).toBeInTheDocument();
  });

  it("says a year before recording has nothing, instead of showing zeros", async () => {
    yearInReview
      .mockResolvedValueOnce(review({ years: [thisYear, thisYear - 1] }))
      .mockResolvedValueOnce(
        review({
          year: thisYear - 1,
          years: [thisYear, thisYear - 1],
          beforeRecording: true,
          empty: true,
          hours: 0,
          gamesPlayed: 0,
          finished: 0,
          mostPlayed: [],
          genres: [],
          longestFinished: null,
        }),
      );
    render(<YearInReview />);
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Year" }), [
      String(thisYear - 1),
    ]);
    expect(await screen.findByText(/Nothing to review for/)).toBeInTheDocument();
    // The first request leaves the year to the server; the picker asks for one.
    expect(yearInReview).toHaveBeenNthCalledWith(1, null, expect.anything());
    expect(yearInReview).toHaveBeenLastCalledWith(thisYear - 1, expect.anything());
    expect(screen.queryByText("0h")).not.toBeInTheDocument();
  });

  it("shows only finishes for a year before recording that has some", async () => {
    yearInReview.mockResolvedValue(
      review({ beforeRecording: true, hours: 0, gamesPlayed: 0, mostPlayed: [], genres: [] }),
    );
    render(<YearInReview />);
    expect(await screen.findByText(/only finishes are here/)).toBeInTheDocument();
    expect(screen.getByText("finished")).toBeInTheDocument();
    expect(screen.queryByText("started")).not.toBeInTheDocument();
  });
});
