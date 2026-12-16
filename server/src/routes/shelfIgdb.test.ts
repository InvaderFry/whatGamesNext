import { beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import request from "supertest";
import { getDb, setDbForTests } from "../db.js";
import { createApp } from "../app.js";
import { useTempDataDir } from "../test-data-dir.js";
import { forgetHeldCatalogue } from "../lib/shelfIgdb.js";
import { CATALOGUE } from "../lib/fixtures/igdbConsoleCatalogue.js";

useTempDataDir();

const igdb = vi.hoisted(() => ({
  configured: true,
  fetch: vi.fn(),
}));
vi.mock("../sources/igdb.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sources/igdb.js")>();
  return {
    ...actual,
    igdbConfigured: () => igdb.configured,
    fetchConsoleCatalogue: igdb.fetch,
  };
});

const app = createApp();

beforeEach(() => {
  setDbForTests(new Database(":memory:"));
  forgetHeldCatalogue();
  igdb.configured = true;
  igdb.fetch.mockReset();
  igdb.fetch.mockResolvedValue(CATALOGUE);
});

const shelfSize = () =>
  (getDb().prepare("SELECT COUNT(*) AS n FROM games WHERE store = 'shelf'").get() as { n: number })
    .n;

const fetchCatalogue = (minRating?: number) =>
  request(app)
    .post("/api/shelf/igdb/fetch")
    .send(minRating == null ? {} : { minRating });

describe("Fill from IGDB", () => {
  it("previews the whole catalogue at three stars without writing anything", async () => {
    const res = await fetchCatalogue();
    expect(res.status).toBe(200);
    expect(res.body.fetchId).toMatch(/^[0-9a-f]{16}$/);
    expect(res.body.plan).toMatchObject({
      minRating: 60,
      unrated: 1,
      worldwideOnly: 1,
      alreadyOnShelf: 0,
    });
    expect(res.body.plan.add).toHaveLength(8);
    expect(res.body.plan.needsReview).toHaveLength(1);
    expect(shelfSize()).toBe(0);
  });

  it("applies the preview, and a second run finds nothing to do", async () => {
    const { body } = await fetchCatalogue();
    const applied = await request(app).post("/api/shelf/igdb/apply").send({
      fetchId: body.fetchId,
      minRating: 60,
      fingerprint: body.plan.fingerprint,
    });
    expect(applied.status).toBe(200);
    expect(applied.body).toMatchObject({ added: 8, removed: 0, borrowable: 8 });

    const again = await fetchCatalogue();
    expect(again.body.plan).toMatchObject({ add: [], remove: [], alreadyOnShelf: 8 });
  });

  it("re-plans at another cutoff without asking IGDB again", async () => {
    const { body } = await fetchCatalogue();
    const res = await request(app)
      .post("/api/shelf/igdb/preview")
      .send({ fetchId: body.fetchId, minRating: 100 });
    expect(res.status).toBe(200);
    // Only the unrated game clears a five-star cutoff.
    expect(res.body.add.map((g: { title: string }) => g.title)).toEqual(["Cocoto Kart Racer"]);
    expect(igdb.fetch).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when the fetch fails part way", async () => {
    igdb.fetch.mockRejectedValue(new Error("IGDB API error 500"));
    const res = await fetchCatalogue();
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/Nothing changed/);
    expect(shelfSize()).toBe(0);
  });

  it("points to pasting when IGDB isn't set up", async () => {
    igdb.configured = false;
    const res = await fetchCatalogue();
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/paste titles/);
    expect(igdb.fetch).not.toHaveBeenCalled();
  });

  it("refuses a stale preview and sends the new one", async () => {
    const { body } = await fetchCatalogue();
    await request(app)
      .post("/api/shelf/import")
      .send({ text: "Super Mario Galaxy", platform: "wii" });
    const res = await request(app).post("/api/shelf/igdb/apply").send({
      fetchId: body.fetchId,
      minRating: 60,
      fingerprint: body.plan.fingerprint,
    });
    expect(res.status).toBe(409);
    expect(res.body.plan.alreadyOnShelf).toBe(1);
    expect(shelfSize()).toBe(1);
  });

  it("asks for a new fetch once the held one is gone", async () => {
    const { body } = await fetchCatalogue();
    forgetHeldCatalogue();
    const res = await request(app)
      .post("/api/shelf/igdb/preview")
      .send({ fetchId: body.fetchId, minRating: 60 });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Fetch the catalogue again/);
  });

  it("refuses a cutoff that isn't a half star", async () => {
    expect((await fetchCatalogue(65)).status).toBe(400);
    expect(igdb.fetch).not.toHaveBeenCalled();
  });

  it("leaves unrated games out when asked, and adds the ones you tick", async () => {
    const { body } = await request(app)
      .post("/api/shelf/igdb/fetch")
      .send({ minRating: 60, includeUnrated: false })
      .expect(200);
    expect(body.plan).toMatchObject({ includeUnrated: false, unrated: 0 });
    expect(body.plan.unratedLeftOut.map((g: { title: string }) => g.title)).toEqual([
      "Cocoto Kart Racer",
    ]);

    const applied = await request(app)
      .post("/api/shelf/igdb/apply")
      .send({
        fetchId: body.fetchId,
        minRating: 60,
        includeUnrated: false,
        fingerprint: body.plan.fingerprint,
        keepConsole: [body.plan.unratedLeftOut[0].key],
      })
      .expect(200);
    expect(applied.body).toMatchObject({ added: 8, keptUnrated: 1 });
  });

  it("refuses a switch that isn't true or false", async () => {
    const res = await request(app).post("/api/shelf/igdb/fetch").send({ includeUnrated: "no" });
    expect(res.status).toBe(400);
    expect(igdb.fetch).not.toHaveBeenCalled();
  });
});
