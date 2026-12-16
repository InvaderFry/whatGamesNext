import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import GameCard from "./GameCard";
import Toasts from "./Toasts";
import { api } from "../api";
import { makeGame } from "../test-utils";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      patchGame: vi.fn(),
      addToQueue: vi.fn(),
      removeFromQueue: vi.fn(),
      borrowGame: vi.fn(),
      returnGame: vi.fn(),
      removeFromShelf: vi.fn(),
    },
  };
});

const patchGame = vi.mocked(api.patchGame);
const addToQueue = vi.mocked(api.addToQueue);
const removeFromQueue = vi.mocked(api.removeFromQueue);
const borrowGame = vi.mocked(api.borrowGame);
const returnGame = vi.mocked(api.returnGame);
const removeFromShelf = vi.mocked(api.removeFromShelf);

beforeEach(() => {
  patchGame.mockReset();
  addToQueue.mockReset();
  removeFromQueue.mockReset();
  addToQueue.mockResolvedValue({ games: [] });
  removeFromQueue.mockResolvedValue({ games: [] });
});

describe("GameCard", () => {
  it("renders title, badges, and the score breakdown", () => {
    render(
      <GameCard
        game={makeGame()}
        reason="rated 93, never played"
        breakdown={{ rating: 0.5, unplayed: 0.3, lengthFit: 0.15, recency: 0.05, taste: 0 }}
      />,
    );
    expect(screen.getByText("Hades")).toBeInTheDocument();
    expect(screen.getByText("★ 93")).toBeInTheDocument();
    expect(screen.getByText("rated 93, never played")).toBeInTheDocument();
    expect(
      screen.getByText("why: rating 50% · untouched 30% · time fit 15% · recency 5%"),
    ).toBeInTheDocument();
  });

  it("patches status and notifies onChanged", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    patchGame.mockResolvedValue(makeGame({ status: "finished" }));

    render(<GameCard game={makeGame()} onChanged={onChanged} />);
    await user.selectOptions(screen.getByLabelText("Play status for Hades"), "finished");

    expect(patchGame).toHaveBeenCalledWith(1, { status: "finished" });
    expect(onChanged).toHaveBeenCalled();
    expect(screen.getByLabelText("Play status for Hades")).toHaveValue("finished");
  });

  it("shows an inline error when the patch fails and keeps the old value", async () => {
    const user = userEvent.setup();
    patchGame.mockRejectedValue(new Error("server exploded"));

    render(<GameCard game={makeGame()} />);
    await user.click(screen.getByRole("button", { name: "Hide Hades" }));

    expect(await screen.findByText("server exploded")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide Hades" })).toBeInTheDocument();
  });

  it("links to Steam when the game has an appid", () => {
    render(<GameCard game={makeGame()} />);

    expect(screen.getByLabelText("Launch Hades in Steam")).toHaveAttribute(
      "href",
      "steam://rungameid/1145360",
    );
    const store = screen.getByLabelText("Open Hades on the Steam store");
    expect(store).toHaveAttribute("href", "https://store.steampowered.com/app/1145360/");
    expect(store).toHaveAttribute("target", "_blank");
  });

  it("omits the Steam links when there is no appid to launch", () => {
    render(<GameCard game={makeGame({ title: "Control", store: "epic", steam_appid: null })} />);

    expect(screen.queryByLabelText("Launch Control in Steam")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Open Control on the Steam store")).not.toBeInTheDocument();
  });

  it("links a game owned on both stores, since the appid is what matters", () => {
    render(<GameCard game={makeGame({ store: "both" })} />);
    expect(screen.getByLabelText("Launch Hades in Steam")).toBeInTheDocument();
  });

  it("shortlists a game and flips the button without a reload", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    render(<GameCard game={makeGame()} onChanged={onChanged} />);

    const button = screen.getByRole("button", { name: "Add Hades to the shortlist" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    await user.click(button);
    expect(addToQueue).toHaveBeenCalledWith(1);
    expect(onChanged).toHaveBeenCalled();
    expect(
      await screen.findByRole("button", { name: "Remove Hades from the shortlist" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("takes a game back off the shortlist", async () => {
    const user = userEvent.setup();
    render(<GameCard game={makeGame({ queue_position: 2 })} />);

    await user.click(screen.getByRole("button", { name: "Remove Hades from the shortlist" }));
    expect(removeFromQueue).toHaveBeenCalledWith(1);
    expect(
      await screen.findByRole("button", { name: "Add Hades to the shortlist" }),
    ).toBeInTheDocument();
  });

  it("keeps the old state and shows the error when shortlisting fails", async () => {
    const user = userEvent.setup();
    addToQueue.mockRejectedValue(new Error("queue full"));
    render(<GameCard game={makeGame()} />);

    await user.click(screen.getByRole("button", { name: "Add Hades to the shortlist" }));
    expect(await screen.findByText("queue full")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Hades to the shortlist" })).toBeInTheDocument();
  });

  it("saves a rating from the take panel", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame({ personal_rating: 9 }));
    render(<GameCard game={makeGame()} />);

    await user.click(screen.getByRole("button", { name: "Your rating and notes for Hades" }));
    await user.selectOptions(screen.getByLabelText("Your rating for Hades"), "9");

    expect(patchGame).toHaveBeenCalledWith(1, { personal_rating: 9 });
    expect(await screen.findByText("♥ 9/10")).toBeInTheDocument();
  });

  it("shows your score instead of the critic score once you've given one", () => {
    render(<GameCard game={makeGame({ personal_rating: 4 })} />);
    expect(screen.getByText("♥ 4/10")).toBeInTheDocument();
    expect(screen.queryByText("★ 93")).not.toBeInTheDocument();
  });

  it("saves a note when the field loses focus, not on every keystroke", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame({ notes: "dropped at the swamp" }));
    render(<GameCard game={makeGame()} />);

    await user.click(screen.getByRole("button", { name: "Your rating and notes for Hades" }));
    await user.type(screen.getByLabelText("Notes on Hades"), "dropped at the swamp");
    expect(patchGame).not.toHaveBeenCalled();

    await user.tab();
    expect(patchGame).toHaveBeenCalledWith(1, { notes: "dropped at the swamp" });
  });

  it("doesn't save an unchanged note", async () => {
    const user = userEvent.setup();
    render(<GameCard game={makeGame({ notes: "already written" })} />);

    await user.click(screen.getByRole("button", { name: "Your rating and notes for Hades" }));
    await user.click(screen.getByLabelText("Notes on Hades"));
    await user.tab();
    expect(patchGame).not.toHaveBeenCalled();
  });

  it("shows an existing note on the card without opening the panel", () => {
    render(<GameCard game={makeGame({ notes: "stuck on the final boss" })} />);
    expect(screen.getByText("stuck on the final boss")).toBeInTheDocument();
    expect(screen.queryByLabelText("Notes on Hades")).not.toBeInTheDocument();
  });

  it("falls back to the title placeholder when the cover fails to load", () => {
    render(<GameCard game={makeGame()} />);
    fireEvent.error(screen.getByAltText("Hades cover art"));
    expect(screen.queryByAltText("Hades cover art")).not.toBeInTheDocument();
    expect(screen.getAllByText("Hades").length).toBeGreaterThan(1); // placeholder + title
  });

  describe("finish date", () => {
    const finished = makeGame({ status: "finished", finished_at: "2026-03-14T20:11:00.000Z" });

    it("shows when a finished game was finished, and lets you change it", async () => {
      const user = userEvent.setup();
      patchGame.mockResolvedValue({ ...finished, finished_at: "2019-05-01" });
      render(<GameCard game={finished} />);
      expect(screen.getByTitle("Finished on")).toHaveTextContent("2026-03-14");

      await user.click(screen.getByRole("button", { name: /rating and notes for Hades/ }));
      const input = screen.getByLabelText("Finish date for Hades");
      expect(input).toHaveValue("2026-03-14");

      fireEvent.change(input, { target: { value: "2019-05-01" } });
      expect(patchGame).toHaveBeenCalledWith(1, { finished_at: "2019-05-01" });
      expect(await screen.findByTitle("Finished on")).toHaveTextContent("2019-05-01");
    });

    it("clears the date when the field is emptied", async () => {
      const user = userEvent.setup();
      patchGame.mockResolvedValue({ ...finished, finished_at: null });
      render(<GameCard game={finished} />);
      await user.click(screen.getByRole("button", { name: /rating and notes for Hades/ }));
      fireEvent.change(screen.getByLabelText("Finish date for Hades"), { target: { value: "" } });
      expect(patchGame).toHaveBeenCalledWith(1, { finished_at: null });
    });

    it("doesn't send a half-typed year", async () => {
      const user = userEvent.setup();
      render(<GameCard game={finished} />);
      await user.click(screen.getByRole("button", { name: /rating and notes for Hades/ }));
      // Typing a year into a date field passes through 0002, 0020, 0201 first.
      fireEvent.change(screen.getByLabelText("Finish date for Hades"), {
        target: { value: "0201-05-01" },
      });
      expect(patchGame).not.toHaveBeenCalled();
    });

    it("has no date to edit on a game that isn't finished", async () => {
      const user = userEvent.setup();
      render(<GameCard game={makeGame({ status: "playing" })} />);
      await user.click(screen.getByRole("button", { name: /rating and notes for Hades/ }));
      expect(screen.queryByLabelText("Finish date for Hades")).not.toBeInTheDocument();
      expect(screen.queryByTitle("Finished on")).not.toBeInTheDocument();
    });
  });
});

describe("GameCard recommendation feedback", () => {
  const renderRec = (game = makeGame(), onChanged = vi.fn()) =>
    render(
      <>
        <GameCard game={game} feedback onChanged={onChanged} />
        <Toasts />
      </>,
    );

  it("offers feedback only on recommendation cards", () => {
    render(<GameCard game={makeGame()} />);
    expect(screen.queryByRole("button", { name: "Not tonight for Hades" })).toBeNull();
    expect(screen.queryByRole("button", { name: "More like Hades" })).toBeNull();
  });

  it("snoozes a game for tonight and refreshes the list", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    patchGame.mockResolvedValue(makeGame({ snoozed_until: "2099-01-01T04:00:00.000Z" }));
    renderRec(makeGame(), onChanged);

    await user.click(screen.getByRole("button", { name: "Not tonight for Hades" }));
    expect(patchGame).toHaveBeenCalledWith(1, { snooze: "tonight" });
    expect(onChanged).toHaveBeenCalled();
  });

  it("offers an undo once the card has gone", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    patchGame.mockResolvedValue(makeGame({ snoozed_until: "2099-01-01T04:00:00.000Z" }));
    renderRec(makeGame(), onChanged);

    await user.click(screen.getByRole("button", { name: "Not tonight for Hades" }));
    expect(await screen.findByText("Hades: not tonight.")).toBeInTheDocument();
    patchGame.mockResolvedValue(makeGame());
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(patchGame).toHaveBeenLastCalledWith(1, { snooze: null });
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("asks again after a chosen period", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame({ snoozed_until: "2099-01-01T04:00:00.000Z" }));
    renderRec();

    await user.selectOptions(screen.getByLabelText("Ask me later about Hades"), "month");
    expect(patchGame).toHaveBeenCalledWith(1, { snooze: "month" });
  });

  it("never recommends a game, with an undo", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame({ never_recommend: true }));
    renderRec();

    await user.click(screen.getByRole("button", { name: "Never recommend Hades" }));
    expect(patchGame).toHaveBeenCalledWith(1, { never_recommend: true });
    expect(await screen.findByText("Hades won't be recommended again.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(patchGame).toHaveBeenLastCalledWith(1, { never_recommend: false });
  });

  it("marks a game already completed, and undo puts the old status back", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame({ status: "finished" }));
    renderRec(makeGame({ status: "playing" }));

    await user.click(screen.getByRole("button", { name: "Already completed Hades" }));
    expect(patchGame).toHaveBeenCalledWith(1, { status: "finished" });
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(patchGame).toHaveBeenLastCalledWith(1, { status: "playing" });
  });

  it("toggles More like this, and a second click takes it back", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame({ taste_feedback: "more" }));
    renderRec();

    const more = screen.getByRole("button", { name: "More like Hades" });
    expect(more).toHaveAttribute("aria-pressed", "false");
    await user.click(more);
    expect(patchGame).toHaveBeenCalledWith(1, { taste_feedback: "more" });
    expect(screen.getByRole("button", { name: "More like Hades" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    patchGame.mockResolvedValue(makeGame({ taste_feedback: null }));
    await user.click(screen.getByRole("button", { name: "More like Hades" }));
    expect(patchGame).toHaveBeenLastCalledWith(1, { taste_feedback: null });
  });

  it("switches from More to Less like this in one click", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame({ taste_feedback: "less" }));
    renderRec(makeGame({ taste_feedback: "more" }));

    await user.click(screen.getByRole("button", { name: "Less like Hades" }));
    expect(patchGame).toHaveBeenCalledWith(1, { taste_feedback: "less" });
    expect(screen.getByRole("button", { name: "Less like Hades" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "More like Hades" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("shows a snooze on a Library card, with a way to end it", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame());
    render(<GameCard game={makeGame({ snoozed_until: "2099-03-13T21:30:00.000Z" })} />);

    expect(screen.getByText(/Snoozed until/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop snoozing Hades" }));
    expect(patchGame).toHaveBeenCalledWith(1, { snooze: null });
  });

  it("says nothing about a snooze that has already run out", () => {
    render(<GameCard game={makeGame({ snoozed_until: "2001-01-01T04:00:00.000Z" })} />);
    expect(screen.queryByText(/Snoozed/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop snoozing Hades" })).toBeNull();
  });

  it("shows Never recommend on a Library card, with a way to take it back", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame());
    render(<GameCard game={makeGame({ never_recommend: true })} />);

    expect(screen.getByText("Never recommended")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Recommend Hades again" }));
    expect(patchGame).toHaveBeenCalledWith(1, { never_recommend: false });
  });

  it("shows More like this on a Library card, with a way to clear it", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(makeGame());
    render(<GameCard game={makeGame({ taste_feedback: "more" })} />);

    expect(screen.getByText("More like this")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear More like this for Hades" }));
    expect(patchGame).toHaveBeenCalledWith(1, { taste_feedback: null });
  });
});

describe("GameCard on the borrowed shelf", () => {
  const disc = (over: Parameters<typeof makeGame>[0] = {}) =>
    makeGame({
      title: "Super Mario Galaxy",
      store: "shelf",
      platform: "wii",
      ownership: "borrowable",
      steam_appid: null,
      ...over,
    });

  beforeEach(() => {
    borrowGame.mockReset();
    returnGame.mockReset();
    removeFromShelf.mockReset();
  });

  it("says which console it is and that it's still on the shelf", () => {
    render(<GameCard game={disc()} />);
    expect(screen.getByText("Wii · on the shelf")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Steam/ })).toBeNull();
  });

  it("borrows without touching the play status, then offers to return it", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    borrowGame.mockResolvedValue(
      disc({ ownership: "borrowed", borrowed_at: new Date().toISOString() }),
    );
    render(<GameCard game={disc()} onChanged={onChanged} />);

    await user.click(screen.getByRole("button", { name: "Borrow Super Mario Galaxy" }));
    expect(borrowGame).toHaveBeenCalledWith(1);
    expect(patchGame).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
    expect(screen.getByText("Wii · borrowed")).toBeInTheDocument();
    expect(screen.getByText("borrowed today")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Return Super Mario Galaxy" })).toBeInTheDocument();
  });

  it("offers to return a borrowed disc once it's marked finished", async () => {
    const user = userEvent.setup();
    patchGame.mockResolvedValue(disc({ ownership: "borrowed", status: "finished" }));
    returnGame.mockResolvedValue(disc({ status: "finished" }));
    render(
      <>
        <GameCard game={disc({ ownership: "borrowed", status: "playing" })} />
        <Toasts />
      </>,
    );

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Play status for Super Mario Galaxy" }),
      "finished",
    );
    await user.click(await screen.findByRole("button", { name: "Return it" }));
    expect(returnGame).toHaveBeenCalledWith(1);
  });

  it("asks before removing a game the friend doesn't have", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    removeFromShelf.mockResolvedValue({ borrowable: 0, borrowed: 0, removed: 1, removedGames: [] });
    render(<GameCard game={disc({ notes: "world 3" })} />);

    const remove = screen.getByRole("button", {
      name: "Remove Super Mario Galaxy from the borrowed shelf",
    });
    await user.click(remove);
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/rating and notes go with it/));
    expect(removeFromShelf).not.toHaveBeenCalled();

    confirm.mockReturnValueOnce(true);
    await user.click(remove);
    expect(removeFromShelf).toHaveBeenCalledWith(1);
    confirm.mockRestore();
  });
});
