import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RecapCard, { idleFor } from "./RecapCard";
import type { Recap } from "../api";

/** 7pm on a December day in the machine's own zone, which is how the card reads dates. */
const local = (day: number) => new Date(2026, 11, day, 19).toISOString();

const recap = (over: Partial<Recap> = {}): Recap => ({
  since: local(7),
  shownAt: local(15),
  earliest: local(8),
  minutes: 390,
  gamesPlayed: 2,
  played: [
    {
      key: "game:1",
      game_id: 1,
      title: "Hades",
      platform: "pc",
      minutes: 300,
      from: local(8),
      to: local(12),
    },
    {
      key: "game:2",
      game_id: 2,
      title: "Metroid Prime",
      platform: "gamecube",
      minutes: 90,
      from: null,
      to: local(14),
    },
  ],
  finished: [{ id: 3, title: "Inscryption", platform: "pc", finished_at: "2026-12-12" }],
  stalled: { id: 4, title: "Hollow Knight", last_played_at: "2026-08-01", days: 120 },
  pick: { id: 5, title: "Celeste", reason: "highly rated, fits your taste" },
  ...over,
});

describe("RecapCard", () => {
  it("says what was played, finished, stalled and picked", () => {
    render(<RecapCard recap={recap()} onDismiss={() => {}} onOpen={() => {}} />);
    const card = screen.getByRole("region", { name: "Since you were last here" });
    expect(within(card).getByText("Since 7 Dec.")).toBeInTheDocument();
    expect(within(card).getByText(/Played 6.5h across 2 games/)).toBeInTheDocument();
    expect(within(card).getByText("Metroid Prime (GameCube)")).toBeInTheDocument();
    expect(within(card).getByText("5h · between 8 and 12 Dec")).toBeInTheDocument();
    expect(card).not.toHaveTextContent("as early as");
    // Metroid Prime's hours include an entry with no known start.
    expect(within(card).getByText("1.5h · seen by 14 Dec")).toBeInTheDocument();
    expect(within(card).getByText("Inscryption")).toBeInTheDocument();
    expect(card).toHaveTextContent("Hollow Knight hasn’t been played for 4 months.");
    expect(card).toHaveTextContent("Celeste: highly rated, fits your taste.");
  });

  it("leaves out the lines it has nothing for", () => {
    render(
      <RecapCard
        recap={recap({ played: [], minutes: 0, gamesPlayed: 0, finished: [], stalled: null })}
        onDismiss={() => {}}
        onOpen={() => {}}
      />,
    );
    expect(screen.getByText("No playtime seen since then.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Finished" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Stalled" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See History" })).not.toBeInTheDocument();
  });

  it("says when some hours may come from before the visit", () => {
    render(
      <RecapCard recap={recap({ earliest: local(1) })} onDismiss={() => {}} onOpen={() => {}} />,
    );
    expect(screen.getByText(/some of these may be from as early as 1 Dec/)).toBeInTheDocument();
  });

  it("counts the games the list had no room for", () => {
    render(<RecapCard recap={recap({ gamesPlayed: 7 })} onDismiss={() => {}} onOpen={() => {}} />);
    expect(screen.getByText(/and 5 more\./)).toBeInTheDocument();
  });

  it("dismisses, and opens the page each line points to", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    const onOpen = vi.fn();
    render(<RecapCard recap={recap()} onDismiss={onDismiss} onOpen={onOpen} />);
    await user.click(screen.getByRole("button", { name: "Open Continue" }));
    await user.click(screen.getByRole("button", { name: "More picks" }));
    await user.click(screen.getByRole("button", { name: "Got it" }));
    expect(onOpen.mock.calls).toEqual([["continue"], ["recommend"]]);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("idleFor", () => {
  it("rounds to months, then weeks, then days", () => {
    expect(idleFor(120)).toBe("4 months");
    expect(idleFor(90)).toBe("3 months");
    expect(idleFor(21)).toBe("3 weeks");
    expect(idleFor(1)).toBe("1 day");
  });
});
