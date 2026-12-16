import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Shortlist, { toBorrowText } from "./Shortlist";
import { api } from "../api";
import { makeGame } from "../test-utils";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      queue: vi.fn(),
      moveInQueue: vi.fn(),
      removeFromQueue: vi.fn(),
      patchGame: vi.fn(),
      borrowGames: vi.fn(),
    },
  };
});

const queue = vi.mocked(api.queue);
const moveInQueue = vi.mocked(api.moveInQueue);
const removeFromQueue = vi.mocked(api.removeFromQueue);

const listed = [
  makeGame({ id: 1, title: "Hades", queue_position: 1 }),
  makeGame({ id: 2, title: "Celeste", queue_position: 2 }),
  makeGame({ id: 3, title: "Portal 2", queue_position: 3 }),
];

beforeEach(() => {
  queue.mockReset();
  moveInQueue.mockReset();
  removeFromQueue.mockReset();
  queue.mockResolvedValue({ games: listed });
});

describe("Shortlist", () => {
  it("lists the queue in order", async () => {
    render(<Shortlist />);
    await screen.findByText("Hades");
    expect(
      screen.getAllByRole("listitem").map((li) => li.querySelector(".title")?.textContent),
    ).toEqual(["Hades", "Celeste", "Portal 2"]);
  });

  it("points somewhere useful when nothing is queued", async () => {
    queue.mockResolvedValue({ games: [] });
    render(<Shortlist />);
    expect(await screen.findByText(/shortlist is empty/)).toBeInTheDocument();
  });

  it("reorders without a full reload, using the list the server returns", async () => {
    const user = userEvent.setup();
    moveInQueue.mockResolvedValue({
      games: [listed[1], listed[0], listed[2]].map((g, i) => ({ ...g, queue_position: i + 1 })),
    });
    render(<Shortlist />);
    await screen.findByText("Hades");

    await user.click(screen.getByRole("button", { name: "Move Celeste up" }));
    expect(moveInQueue).toHaveBeenCalledWith(2, "up");

    await waitFor(() =>
      expect(
        screen.getAllByRole("listitem").map((li) => li.querySelector(".title")?.textContent),
      ).toEqual(["Celeste", "Hades", "Portal 2"]),
    );
    expect(queue).toHaveBeenCalledTimes(1); // no refetch
  });

  it("disables the moves that would fall off the ends", async () => {
    render(<Shortlist />);
    await screen.findByText("Hades");

    expect(screen.getByRole("button", { name: "Move Hades up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Hades down" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Move Portal 2 down" })).toBeDisabled();
  });

  it("removes an entry", async () => {
    const user = userEvent.setup();
    removeFromQueue.mockResolvedValue({ games: [listed[1], listed[2]] });
    render(<Shortlist />);
    await screen.findByText("Hades");

    await user.click(screen.getByRole("button", { name: "Remove Hades from the shortlist" }));
    expect(removeFromQueue).toHaveBeenCalledWith(1);
    await waitFor(() => expect(screen.queryByText("Hades")).not.toBeInTheDocument());
  });

  it("shows an error rather than an empty list when the fetch fails", async () => {
    queue.mockRejectedValue(new Error("api down"));
    render(<Shortlist />);
    expect(await screen.findByText("api down")).toBeInTheDocument();
  });

  describe("To borrow", () => {
    const shelfDisc = (id: number, title: string, platform: "wii" | "gamecube", pos: number) =>
      makeGame({
        id,
        title,
        store: "shelf",
        platform,
        ownership: "borrowable",
        steam_appid: null,
        queue_position: pos,
      });
    const withShelf = [
      shelfDisc(4, "Metroid Prime", "gamecube", 1),
      makeGame({ id: 1, title: "Hades", queue_position: 2 }),
      shelfDisc(5, "Super Mario Galaxy", "wii", 3),
    ];

    it("lists shortlisted discs still on the shelf, with their consoles, in order", async () => {
      queue.mockResolvedValue({ games: withShelf });
      render(<Shortlist />);
      const section = await screen.findByRole("region", { name: /To borrow/ });
      expect(section).toHaveTextContent("To borrow 2");
      expect(toBorrowText(withShelf.filter((g) => g.ownership === "borrowable"))).toBe(
        "Metroid Prime (GameCube)\nSuper Mario Galaxy (Wii)",
      );
    });

    it("copies the list as plain text to send", async () => {
      queue.mockResolvedValue({ games: withShelf });
      const user = userEvent.setup();
      const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
      render(<Shortlist />);
      await user.click(await screen.findByRole("button", { name: "Copy list" }));
      expect(writeText).toHaveBeenCalledWith("Metroid Prime (GameCube)\nSuper Mario Galaxy (Wii)");
    });

    it("marks them all as borrowed and reloads", async () => {
      queue.mockResolvedValueOnce({ games: withShelf });
      queue.mockResolvedValueOnce({
        games: withShelf.map((g) =>
          g.store === "shelf" ? { ...g, ownership: "borrowed" as const } : g,
        ),
      });
      vi.mocked(api.borrowGames).mockResolvedValue({
        borrowable: 0,
        borrowed: 2,
        removed: 0,
        removedGames: [],
        newlyBorrowed: 2,
      });
      const user = userEvent.setup();
      render(<Shortlist />);
      await user.click(await screen.findByRole("button", { name: "Mark all as borrowed" }));
      expect(api.borrowGames).toHaveBeenCalledWith([4, 5]);
      await waitFor(() => expect(screen.queryByRole("region", { name: /To borrow/ })).toBeNull());
      // The cards catch up too: each disc now offers to go back, not to be borrowed.
      expect(screen.getByRole("button", { name: "Return Metroid Prime" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Borrow Metroid Prime" })).toBeNull();
    });

    it("leaves out a disc you finished and gave back, even while it's still shortlisted", async () => {
      queue.mockResolvedValue({
        games: [
          { ...shelfDisc(4, "Metroid Prime", "gamecube", 1), status: "finished" as const },
          shelfDisc(5, "Super Mario Galaxy", "wii", 2),
        ],
      });
      render(<Shortlist />);
      const section = await screen.findByRole("region", { name: /To borrow/ });
      expect(section).toHaveTextContent("To borrow 1");
      expect(section).not.toHaveTextContent("Metroid Prime");
    });

    it("isn't shown when nothing on the shortlist needs collecting", async () => {
      render(<Shortlist />);
      await screen.findByText("Hades");
      expect(screen.queryByRole("region", { name: /To borrow/ })).toBeNull();
    });
  });
});
