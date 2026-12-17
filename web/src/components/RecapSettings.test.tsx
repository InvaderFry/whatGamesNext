import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RecapSettings from "./RecapSettings";
import { api } from "../api";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    api: { ...actual.api, recapSettings: vi.fn(), saveRecapSettings: vi.fn() },
  };
});

beforeEach(() => {
  vi.mocked(api.recapSettings)
    .mockReset()
    .mockResolvedValue({ gapDays: 7, lastVisit: new Date(2026, 11, 10, 18).toISOString() });
  vi.mocked(api.saveRecapSettings).mockReset().mockResolvedValue({ gapDays: 0, lastVisit: null });
});

describe("RecapSettings", () => {
  it("shows the gap and when the recap was last shown", async () => {
    render(<RecapSettings />);
    await waitFor(() => expect(screen.getByLabelText("Show it")).toHaveValue("7"));
    expect(screen.getByText(/Last shown 10 Dec 2026\./)).toBeInTheDocument();
  });

  it("turns the recap off", async () => {
    const user = userEvent.setup();
    render(<RecapSettings />);
    await waitFor(() => expect(screen.getByLabelText("Show it")).toBeEnabled());
    await user.selectOptions(screen.getByLabelText("Show it"), "Never");
    expect(api.saveRecapSettings).toHaveBeenCalledWith(0);
  });

  it("puts the choice back if it couldn't be saved", async () => {
    vi.mocked(api.saveRecapSettings).mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    render(<RecapSettings />);
    await waitFor(() => expect(screen.getByLabelText("Show it")).toBeEnabled());
    await user.selectOptions(screen.getByLabelText("Show it"), "After 3 days away");
    await waitFor(() => expect(screen.getByLabelText("Show it")).toHaveValue("7"));
  });
});
