import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RecapCard, { idleFor } from "./RecapCard";
import type { Recap } from "../api";

const recap = (over: Partial<Recap> = {}): Recap => ({
  since: "2026-12-07T19:00:00.000Z",
  shownAt: "2026-12-15T19:00:00.000Z",
  earliest: "2026-12-08T19:00:00.000Z",
  minutes: 390,
  gamesPlayed: 2,
  played: [
    {
      key: "game:1",
      game_id: 1,
      title: "Hades",
      platform: "pc",
      minutes: 300,
      from: "2026-12-08T19:00:00.000Z",
      to: "2026-12-12T19:00:00.000Z",
    },
    {
      key: "game:2",
      game_id: 2,
      title: "Metroid Prime",
      platform: "gamecube",
      minutes: 90,
      from: null,
      to: "2026-12-14T19:00:00.000Z",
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
      <RecapCard
        recap={recap({ earliest: "2026-12-01T19:00:00.000Z" })}
        onDismiss={() => {}}
        onOpen={() => {}}
      />,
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
