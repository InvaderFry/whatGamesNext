import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShelfPanel from "./ShelfPanel";
import { api } from "../api";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      shelf: vi.fn(),
      previewShelf: vi.fn(),
      importShelf: vi.fn(),
      restoreRemovedShelfGame: vi.fn(),
    },
  };
});

const shelf = vi.mocked(api.shelf);
const previewShelf = vi.mocked(api.previewShelf);
const importShelf = vi.mocked(api.importShelf);
const restoreRemoved = vi.mocked(api.restoreRemovedShelfGame);

const EMPTY = { borrowable: 0, borrowed: 0, removed: 0, removedGames: [] };

beforeEach(() => {
  shelf.mockReset();
  previewShelf.mockReset();
  importShelf.mockReset();
  restoreRemoved.mockReset();
  shelf.mockResolvedValue(EMPTY);
});

async function pasteAndPreview(text: string, console_ = "Wii") {
  const user = userEvent.setup();
  render(<ShelfPanel igdbConfigured={false} onAdded={vi.fn()} />);
  await user.selectOptions(screen.getByLabelText("Console"), console_);
  await user.type(screen.getByLabelText("Shelf titles, one per line"), text);
  await user.click(screen.getByRole("button", { name: "Preview" }));
  return user;
}

describe("ShelfPanel", () => {
  it("previews a paste before adding anything, then adds it", async () => {
    previewShelf.mockResolvedValue({
      platform: "gamecube",
      add: ["Metroid Prime", "Pikmin 2"],
      onShelf: ["Luigi's Mansion"],
      removed: [],
      ownedOnPc: [],
    });
    importShelf.mockResolvedValue({ added: 2, keptAlongsidePc: 0, skipped: 1 });
    const onAdded = vi.fn();
    const user = userEvent.setup();
    render(<ShelfPanel igdbConfigured={false} onAdded={onAdded} />);
    await user.selectOptions(screen.getByLabelText("Console"), "GameCube");
    await user.type(screen.getByLabelText("Shelf titles, one per line"), "Metroid Prime");
    await user.click(screen.getByRole("button", { name: "Preview" }));

    expect(await screen.findByText("Adds 2 GameCube games to the shelf.")).toBeInTheDocument();
    expect(screen.getByText("Already on the shelf: 1.")).toBeInTheDocument();
    expect(importShelf).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Add to shelf" }));
    expect(importShelf).toHaveBeenCalledWith("Metroid Prime", "gamecube", []);
    expect(await screen.findByText("Added 2 games to the shelf; skipped 1.")).toBeInTheDocument();
    expect(onAdded).toHaveBeenCalledWith(2);
  });

  it("skips games you own on PC unless you tick the console version", async () => {
    previewShelf.mockResolvedValue({
      platform: "wii",
      add: [],
      onShelf: [],
      removed: [],
      ownedOnPc: [{ title: "Resident Evil 4", owned: "Resident Evil 4" }],
    });
    importShelf.mockResolvedValue({ added: 1, keptAlongsidePc: 1, skipped: 0 });
    const user = await pasteAndPreview("Resident Evil 4");

    expect(await screen.findByText("Nothing new to add to the Wii shelf.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to shelf" })).toBeDisabled();

    await user.click(screen.getByLabelText("Keep the Wii version of Resident Evil 4"));
    expect(screen.getByText("Adds 1 Wii game to the shelf.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add to shelf" }));
    expect(importShelf).toHaveBeenCalledWith("Resident Evil 4", "wii", ["Resident Evil 4"]);
  });

  it("drops a preview once the text changes, so it never describes other titles", async () => {
    previewShelf.mockResolvedValue({
      platform: "wii",
      add: ["Wii Sports"],
      onShelf: [],
      removed: [],
      ownedOnPc: [],
    });
    const user = await pasteAndPreview("Wii Sports");
    await screen.findByRole("region", { name: "Shelf preview" });
    await user.type(screen.getByLabelText("Shelf titles, one per line"), "\nWii Fit");
    expect(screen.queryByRole("region", { name: "Shelf preview" })).toBeNull();
  });

  it("lists removed games and puts one back", async () => {
    const removed = { id: 7, title: "Wii Music", platform: "wii" as const, removed_at: "" };
    shelf.mockResolvedValue({ ...EMPTY, removed: 1, removedGames: [removed] });
    restoreRemoved.mockResolvedValue({
      ...EMPTY,
      borrowable: 1,
      game: {} as never,
    });
    const user = userEvent.setup();
    render(<ShelfPanel igdbConfigured={false} onAdded={vi.fn()} />);

    await user.click(await screen.findByText("Removed from the shelf (1)"));
    await user.click(screen.getByRole("button", { name: "Put Wii Music back on the shelf" }));
    expect(restoreRemoved).toHaveBeenCalledWith(7);
    expect(await screen.findByText("Wii Music is back on the shelf.")).toBeInTheDocument();
    expect(screen.queryByText(/Removed from the shelf/)).toBeNull();
  });
});
