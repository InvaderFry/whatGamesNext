# Work plan — December 2026

The active plan for this round of work. It comes from an external review of `main` at `8075f0d`
(rated 4/5 overall; 357 tests green). Long-term ideas, coding conventions and the shipped log stay
in [`ROADMAP.md`](../../ROADMAP.md). Read its "How this codebase likes to be worked on" section
before writing code.

**The question the work aims at:** _given how I feel, how much time I have and what I already own,
what should I play right now?_

## How to use this file

- One session = one row below = one branch and one PR. Don't start the next row in the same
  session.
- Starting a session: read this file and `ROADMAP.md`, then do the first row whose status is
  `todo`.
- Finishing a session: set the row to `done (PR #n)`, write anything the next session needs under
  "Session notes", and move finished items into `ROADMAP.md`'s shipped table.
- CI must stay green: `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`.

## Sessions

| #    | Phase                | Session                       | Status        |
| ---- | -------------------- | ----------------------------- | ------------- |
| 1    | 1 — Reliability      | Data safety (backup vs share) | done (PR #17) |
| 2    | 1 — Reliability      | Scoring correctness           | done (PR #18) |
| 3    | 1 — Reliability      | Time-budget modes             | done (PR #18) |
| 4    | 1 — Reliability      | Enrichment polish             | done (PR #19) |
| 5    | 2 — Recommendations  | Recommendation feedback       | done (PR #20) |
| 6    | 2 — Recommendations  | Moods + saved presets         | done (PR #21) |
| 7    | 3 — Continue playing | Continue-playing dashboard    | done (PR #22) |
| 8a   | 4 — Social discovery | Borrowed shelf: foundations   | done (PR #24) |
| 8a.1 | 4 — Social discovery | Shelf integration fixes       | done (PR #25) |
| 8b   | 4 — Social discovery | Borrowed shelf: IGDB import   | done (PR #26) |
| 8c   | 4 — Social discovery | Borrowed shelf: borrowing UX  | done (PR #27) |
| 8b.1 | 4 — Social discovery | Shelf fill: worldwide dates   | done (PR #28) |
| 8b.2 | 4 — Social discovery | Shelf fill: unrated switch    | done (PR #29) |
| 9    | 4 — Social discovery | Co-op + library comparison    | done (PR #23) |
| 10   | 5 — Health check     | Review and clean-up of `main` | done (PR #31) |
| 11   | 6 — History          | Activity snapshots            | done (PR #32) |
| 12   | 7 — Metadata trust   | Sources and last refresh      | done (PR #33) |
| 13   | 7 — Metadata trust   | Corrections that stick        | done (PR #34) |
| 14   | 8 — Friends, more    | Online vs local co-op         | done (PR #35) |
| 15   | 8 — Friends, more    | Play together                 | done (PR #36) |
| 16   | 6 — History          | History and year in review    | done (PR #37) |
| 17   | 6 — History          | Since you were last here      | done (PR #38) |
| 18   | 9 — Couch            | Installable and offline (PWA) | todo          |
| 19   | 9 — Couch            | Couch-sized controls          | todo          |

_On 2026-12-16 the borrowed shelf (8a–8c) was put ahead of co-op and library comparison, which
moved to 9. Notes from earlier sessions that pointed at "session 8" for library comparison now say
session 9. Session 9 had already been built in parallel and merged first (PR #23), so the next
session is 8b._

_Also on 2026-12-16, with every row up to 9 done, the old "10+" placeholder was re-planned into
sessions 10–19 (see "Re-plan, 2026-12-16" under "Decisions made"). Phase numbers were reassigned
then, so they no longer match the old 5–7 labels. The next session is 10._

## Decisions made

- **Time budget means both things**, as explicit modes (session 3): _Play for_ (time available
  right now), _Finish within_ (complete a game within N hours) and _Start something new_ (happy to
  commit to something long).
- **Audience:** a personal tool that may be open-sourced later. Keep setup simple and don't commit
  personal data or keys; nothing needs to scale past one user.
- **Steam Deck:** the owner doesn't have one. Deck compatibility stays a possible feature for after
  everything else is done.
- **AI:** _Copy for AI_ is enough. No AI calls from inside the app and no MCP server.
- **Local and private:** everything stays local. Friend comparison works by exchanging export files
  by hand, with no accounts, no hosted service and no public-profile scraping. Shared exports
  should leak as little as possible by default.
- **Borrowed shelf** (sessions 8a–8c): the owner can borrow a friend's Wii and GameCube discs.
  These are games the owner _can get_, not games they own, so they stay out of recommendations
  unless a switch is on. Wii and GameCube are one choice in the filters, _Wii + GameCube_, because
  the owner plays on a Wii, which runs both; each game still records its own console. There's one
  shelf, called the borrowed shelf, and the friend's name is never stored in the repository.
  Physical retail discs only, US/North American titles.
- **Re-plan, 2026-12-16** (sessions 10–19). The owner picked, in no particular order: more for
  friends and co-op, metadata they can trust, and history with a recap. A PWA with couch-sized
  controls comes after those. The order below is mine and has reasons:
  - **A health check first.** Eight sessions on the borrowed shelf (8a–8c, plus 8a.1, 8b.1 and
    8b.2) added a lot of surface, and the suite has more than doubled since the external review
    (357 → 767 tests). Paying that down before building more is cheaper now than later.
  - **Snapshots early, their pages late.** Cumulative playtime can't rebuild the past, so history
    only exists from the day recording starts. Start recording in session 11 so that by session 16
    there's real data to show.
  - **Metadata trust before more friends features.** Co-op filters and Play together depend on
    tags and play modes being right; session 9's notes already pointed this way.
  - **The PWA last.** It's the most self-contained work and doesn't change what the app knows.
- **After review of the re-plan (PR #30), 2026-12-17:** _Play together_ splits by mode: online needs
  both to own the game, local needs only the owner's copy (borrowed or borrowable discs count,
  labelled). The PWA supports the host machine only; installing it on a phone over HTTPS is later.
  Activity events go in JSON backups. Session briefs 11–19 now carry the rules the review asked
  for.
- **Not in this round** (left in `ROADMAP.md` as ideas): Steam achievements, tracker imports,
  wishlist / buy-or-play, shelf accessory requirements, live Steam friend lookup, Steam Deck
  compatibility and multiple profiles. Deck and profiles stay out because the owner has no Deck and
  the app has one user.

---

## Session details

### 1. Data safety — backup vs shared export

**Done in PR #17.** See "Session notes" for what shipped; the brief below is kept for the record.

**Bug (high):** the restore path (`server/src/lib/backup.ts`, roughly L166–255) accepts the new
_library export_ files (CSV and JSON) even though the UI says they can't be restored. Applying a
friend's export changed a game from Playing → Finished, replaced "My notes" with the friend's notes,
and left the finish date empty. That's an inconsistent record and lost notes.

- Give backups and shared exports explicit, distinct file kinds, and have restore reject anything
  that isn't a backup, with a clear message.
- Show a preview (what changes, per game) before a restore is applied.
- Write an automatic recovery backup before applying a restore.
- Make personal notes **opt-in** in shared exports (off by default).
- Tests: cross-feature tests that feed each export format to restore and expect rejection, plus
  preview and recovery-backup tests.

### 2. Scoring correctness

All in `server/src/lib/score.ts` (Quick wins around L191–215) and stats unless noted.

- **Quick wins goes negative past 40h**, which inverts the ranking. Reproduced at a 60h budget: Game
  A (rated 70, 50h) scored −0.175 and Game B (rated 95, 50h) scored −0.2375, so the worse game won.
- **"rated 40" shown for unrated games.** 40 is an internal neutral fallback and must never appear
  in a reason string.
- **All-zero scoring weights** should be handled gracefully, not divide by zero or produce NaN.
- **Median in backlog stats** is wrong for even-sized samples.
- **Surprise me rerolls** can return the same game twice in a row when alternatives exist.
- **Hide the time slider** in modes that ignore it.
- Tests: scoring across a range of budgets (30 min, 1h, 5h, 60h) asserting that a higher rating never
  loses to a lower one at the same length.

### 3. Time-budget modes

What the review saw with a 30-minute budget on the demo library: Play next put Baldur's Gate 3 (72h)
first; Tonight put Stardew Valley first, already played past its estimated length; Quick wins
returned nothing. The app only understands total game length.

- Add the three modes from "Decisions made". _Play for_ needs a notion of session length and
  "good to dip into" games. _Finish within_ uses remaining time (length minus playtime, handled sanely
  once playtime exceeds the estimate). _Start something new_ favours unstarted, longer games.
- Make sure the demo library shows each mode working, and check it in a real browser.

### 4. Enrichment polish

- **Cancel a running enrichment:** a flag the workers check between games (see `ROADMAP.md`).
- **Retry missing HowLongToBeat data** on its own, without re-running everything.
- **Edit historical completion dates.**
- If there's room: **preview ambiguous title matches** during Epic/manual imports.

### 5. Recommendation feedback

Per-recommendation actions: _Not tonight_ (temporary suppress), _Ask me later_ (snooze for a chosen
period), _Never recommend_, _Already completed_ (sets status), _More like this_ / _Less like this_
(feed the taste model). Today a disliked recommendation teaches the model nothing.

### 6. Moods and saved presets

- Moods: Relaxing, Story-driven, Challenging, Mindless, Explore a world, Short and satisfying, Play
  with friends, Something completely different. Map them onto the existing genre, tag and difficulty
  data.
- Presets save a recommendation configuration (e.g. Weeknight, Weekend, Steam Deck, With friends,
  Clear my backlog). Built on the existing tuning controls.

### 7. Continue-playing dashboard

Games under way: recently played, estimated time left, last played where known, notes, manual
progress estimate, one-click Steam launch, and games stalled for months. Includes Steam
`GetRecentlyPlayedGames` (split out from achievements; see `ROADMAP.md` #1).

### 8. Borrowed shelf (Wii + GameCube) — overview

A friend owns nearly every GameCube and Wii game and lends them out. Bring those games into the
app as a **borrowed shelf**: games the owner can get, kept apart from the ones they own. The
single `store` column can't hold two facts this needs: what the game runs on, and whether the
owner has it.

Split into three sessions, each its own branch and PR, in this order:

- **8a** builds the shelf so it's usable from day one by pasting titles. It also ships everything
  that keeps shelf games from distorting the rest of the app.
- **8b** fills the shelf from IGDB.
- **8c** makes borrowing pleasant: the to-borrow list, the Borrowed group, recommendation wording
  and the Console night preset.

How the three kinds of game behave, across all three sessions:

| Game state                          | Owned | Borrowable | Borrowed |
| ----------------------------------- | :---: | :--------: | :------: |
| Can be played right now             |  yes  |     no     |   yes    |
| Recommended with the switch off     |  yes  |     no     |   yes    |
| Counts in backlog stats             |  yes  |     no     |   yes    |
| In shared library exports (default) |  yes  |     no     |    no    |
| Small recommendation boost (8c)     |  no   |     no     |   yes    |

### 8a. Borrowed shelf — foundations

**Data model.** Keep it light; don't build a per-copy table yet.

- `platform`: `pc` (the default, for every existing row), `wii` or `gamecube`. The console is kept
  so a card can show a badge. The filters only offer **Wii + GameCube** as one choice, which
  matches both.
- `ownership`: `owned` (the default), `borrowable` (on the friend's shelf) or `borrowed` (the disc
  is at the owner's place now).
- `borrowed_at`: set when a game is borrowed and cleared when it's returned.
- `shelf_source`: `igdb` or `pasted`, null for owned games. 8b's refresh only removes `igdb`
  games, and only if they're unprotected (see 8b).
- A `shelf` value for `store`, so the existing store filter and import code keep working. Adding it
  changes the `CHECK` constraint, which means a `rebuildGamesTable` migration (see `db.ts`).
- **Removed from shelf** is remembered by IGDB id when there is one, otherwise by normalized
  title, so neither a refresh nor a re-paste brings the game back. Settings can list and restore
  these.

**Paste a list.** Settings → Borrowed shelf → _Paste titles_. Same parser as the manual import
(`parseImportText`), one title per line, with a Wii or GameCube choice for the batch. Games come
in as `borrowable`, `shelf_source = 'pasted'`, status `unplayed`. Pasting the same list twice
changes nothing. This is also the fallback for 8b when IGDB keys aren't set or IGDB is down.

**Duplicates.** A pasted title that matches a game already in the library on the **same
platform** is skipped. A match against an owned **PC** game is listed in the import preview,
skipped by default, with a _Keep the console version too_ checkbox per game (for example, to play
_Resident Evil 4_ with Wii controls).

**Borrowing lifecycle.** Borrowing and playing are separate decisions.

| Action        | Ownership  | Play status                        |
| ------------- | ---------- | ---------------------------------- |
| Import        | borrowable | unplayed                           |
| Borrow it     | borrowed   | unchanged                          |
| Start playing | borrowed   | playing (the existing status menu) |
| Finish        | borrowed   | finished                           |
| Return it     | borrowable | unchanged; progress kept           |
| Borrow again  | borrowed   | unchanged; progress kept           |

- Card actions: _Borrow it_, _Return it_, _Remove from shelf_. Marking a borrowed game Finished
  or Abandoned offers _Return it too?_
- A returned game that was still `playing` leaves Continue playing (it isn't in the house) but
  keeps its status, progress and notes for next time.

**Filters.** Library and Recommend get **Platform** (_Any_, _PC_, _Wii + GameCube_). Library also
gets **Availability** (_All_, _Owned_, _Borrowable_, _Borrowed_), because the shelf can run to
hundreds of games.

**Recommend switch.** **Include borrowed shelf**, **off by default**, stored in the preset config.
With it off, `borrowable` games never appear; `borrowed` ones do, because the disc is in the
house. If Platform is _Wii + GameCube_, the switch is off and nothing is borrowed, the empty state
says so and offers to turn the switch on.

**Stats, backups and exports.** These ship with the data, not later.

- `borrowable` games are left out of backlog stats, library counts and backlog shame.
- Backups carry the new columns and the removed-from-shelf list (bump the backup version). A
  backup made before the shelf existed restores as before.
- Library exports leave out `borrowable` and `borrowed` games by default: they describe the
  friend's collection. Session 9's comparison should ignore them too.

**Enrichment.** Shelf games use the normal queue (IGDB details, HowLongToBeat), after owned games.
No Steam lookups for shelf games.

**Demo library.** A few fictional shelf games (no IGDB ids, in keeping with "never fabricate
data"), one of them `borrowed`, so the switch, filters and lifecycle can be checked in a real
browser.

**Tests.** Migration from a database without the new columns. Paste import, including a repeat
paste and a same-platform duplicate. A PC match kept as a console copy when asked. Borrow without
starting; return an unfinished game and borrow it again with progress intact; return a finished
game with its history intact. Removing a pasted game (no IGDB id) is remembered. Recommend with
the switch off and on, and the Wii + GameCube empty state. Stats exclude `borrowable`. Backup
round trip, and a pre-shelf backup restoring. A library export without shelf games.

### 8b. Borrowed shelf — fill from IGDB

Settings → Borrowed shelf → _Fill from IGDB_. Needs the IGDB keys from Settings; without them the
panel points to _Paste titles_.

**What counts as a shelf game.**

- On GameCube or Wii (`platforms` 21 and 5; confirm against the API docs).
- A physical retail game. Main games, **ports**, remakes, remasters and expanded editions are in;
  DLC, bundles, mods, episodes and updates are out (`game_type`, and the older `category` field).
  Many good Wii and GameCube discs are ports, so they must not be excluded.
- WiiWare and Virtual Console are out. **The first job of the session** is to record real IGDB
  responses for a sample (a WiiWare game, a Virtual Console game, a retail port, a Japan-only
  game, a game with several editions) and work out from them how IGDB marks these. Write down the
  result in the session notes.
- A **North American release on that console** (`release_dates` with both the platform and the
  region). A North American release on some other platform doesn't count.
- Use the North American title where IGDB has one (`game_localizations` / `alternative_names`).
- A game IGDB can't place with confidence (no release data for the console, or it can't tell disc
  from download) goes to **Needs review**, not in and not silently dropped.

**Rating cutoff.** IGDB rates on 0–100. Use the critic score (`aggregated_rating`) when there is
one, else the player score (`rating`), the same order as `effectiveRating` in `lib/score.ts`.
Shown as stars: **default 3★ = 60**, adjustable in half-star steps (1★–5★ = 20–100). **Unrated
games are imported.**

**Preview before anything is written.** For example:

```text
Fill borrowed shelf from IGDB         Minimum rating ★★★☆☆

Will be added             412   (37 unrated)
Will be removed            18   (no longer meet the cutoff)
Kept despite the cutoff     7   (borrowed, pasted, or with your activity)
Already on the shelf      301
Already owned               9   (3 on PC: keep the console version?)
Previously removed         14
Below the cutoff          186
Needs review               23   [Review]

[Apply]
```

**Refresh safety.**

- Fetch the whole catalogue first. Only if every page arrived does anything get reconciled; a
  failed or partial fetch changes nothing and can be retried.
- Removals are shown in the preview and need _Apply_. Running it again with the same settings
  changes nothing.
- A game is **protected** from removal if it was pasted, is or was borrowed, or has any activity:
  a status other than unplayed, playtime, progress, notes, a personal rating, a finish date, or a
  place on the shortlist.
- Metadata missing for a game already on the shelf leaves the game alone.

**Tests.** Against recorded fixtures: DLC, WiiWare, Virtual Console and Japan-only entries
rejected; a retail port accepted; a North American release on the wrong console doesn't count;
unrated accepted; the cutoff at 59, 60 and 61. A failed page fetch removes nothing. A repeat run
changes nothing. A higher cutoff removes unprotected `igdb` games only. Needs-review games are
listed, not imported.

**Can't confirm here:** IGDB has answered from the sandbox only some of the time (see
`ROADMAP.md`). If it answers, record the real responses as fixtures; if not, build against
hand-written fixtures and say so in the PR.

### 8c. Borrowed shelf — borrowing experience

- **Games to borrow.** Reuse the existing shortlist (`lib/queue.ts`) instead of a second list: a
  borrowable game can go on the shortlist like any other. A _To borrow_ view shows the shortlisted
  borrowable games, with _Copy list_ (plain text, with the console, to send to the friend) and
  _Mark all as borrowed_.
- **Borrowed group on Continue playing.** Every borrowed game, whatever its status: _"Playing ·
  borrowed 12 days ago"_, _"Not started · borrowed 5 days ago"_, _"Finished · ready to return"_.
  No due dates.
- **Scoring.** The borrowed boost is a small bonus, about the size of a tie-breaker. It must never
  beat mood, time fit or rating. Write a test that a borrowed game with a worse fit loses to an
  owned game with a better one.
- **Reason lines:** _"Borrowed: ready to play"_, _"On the borrowed shelf: needs collecting"_,
  _"Borrowed 3 weeks ago"_.
- **Console night** built-in preset: Platform _Wii + GameCube_, shelf switch on.
- Check it in a real browser on the demo library, including at 390px.
- **Later, not now:** controller and accessory requirements (Nunchuk, MotionPlus, Balance Board,
  GameCube controller). IGDB doesn't hold this reliably, so it needs its own data source.

### 9. Co-op and library comparison

**Done in PR #23.** See "Session notes" for what shipped; the brief below is kept for the record.

Co-op/multiplayer filtering from the tags already stored. Then load a friend's _library export_ to
find shared games without importing their data. Needs stable game identifiers in the export (session
1 is a good moment to add them) and careful handling of ambiguous title matches.

### 10. Health check — review and clean-up of `main`

A review pass over `main` as it stands, the way the external review that started this plan looked
at `8075f0d`. Fix what it finds; don't add features.

- Read through the shelf code (`lib/shelf.ts`, `lib/shelfIgdb.ts`, the shelf parts of
  `lib/library.ts`, `lib/backup.ts` and the Library and Settings pages) for duplication, dead
  branches and rules written in more than one place. The `ownership` rules in particular (what's
  recommended, counted and exported) should each live in one helper. Those callers deliberately
  include different sets of games, so **pin the current behaviour first**: add tests for what
  Recommend, Stats and the exports include for each ownership state, then consolidate.
- Look for slow tests and fixtures that have drifted from the schema.
- Check `README.md` and `ROADMAP.md` still describe the app as it is.
- Keep it bounded: one PR, no schema changes. Write a short list of anything left for later in the
  session notes rather than fixing it all.

Done when CI is green, nothing visible to the user has changed (unless it was a bug) and the
session notes list what was cleaned and what was left.

### 11. Activity snapshots

Record what changes between syncs so history can be shown later. Nothing user-facing beyond a line
in Settings saying recording is on and since when. Sessions 16 and 17 can only report totals as
trustworthy as the rules below, so settle them here, while the schema is easy to change.

- **What an event is.** A new `activity` table. Steam reports lifetime playtime, so the first time a
  game is seen after recording starts is a **baseline**, not an event: it records the counter and
  no hours. After that, a sync that sees a higher counter records the difference, dated when the
  sync **observed** it (a sync after a week away puts the whole week on that day, and session 16
  labels it that way). Status changes (by hand or by the sync's automatic promotion to Playing) and
  progress changes are events too, with what they changed from and to.
- **Odd counters.** A counter lower than the last one (refunds, family sharing, a bad response)
  records nothing and becomes the new baseline. A finish date set by hand in the past keeps the
  date it was observed and carries the finish date the owner gave; session 16 counts finishes by
  `finished_at`, the same field Stats already uses.
- **Atomic.** Each event is written in the same transaction as the game update that caused it
  (the sync already runs in one, `lib/library.ts`).
- **Surviving the game row.** A shelf removal deletes the `games` row (`removeFromShelf` in
  `lib/shelf.ts`). Events copy the title and platform and don't cascade, so a returned and removed
  borrowed game keeps its history. Borrowable shelf games aren't recorded; borrowed ones are.
- **Backups.** Events aren't re-derivable, so they go in the JSON backup (a new backup version).
  Each has a stable key, so restoring the same backup twice doesn't double the history. CSV
  backups leave them out and say so.
- Written by the sync and by the status and progress routes; there's no background job.

Done when tests show: a first sync leaves baselines only; a repeat sync with no changes leaves
nothing; a higher counter leaves one event with the right difference; a lower counter leaves none
and resets the baseline; a status change by hand leaves one; removing a borrowed game keeps its
events; and restoring the same backup twice leaves the history unchanged.

### 12. Metadata trust — sources and last refresh

Show where each fact on a game came from and how old it is, so a wrong tag or time can be traced.
The labels must describe the values actually shown, which takes care because enrichment merges and
keeps data (`lib/enrich.ts`): genres and tags are the union of IGDB, Steam and RAWG, and a
partial refresh keeps what was stored.

- Record, per game and field group (ratings, HLTB times, genres and tags, play modes, release date,
  cover), **every source that contributed** and when each last answered. A small table keyed by
  game, group and source, not new columns on `games`.
- **Only a source that answered moves its timestamp.** A refresh that failed or kept the old value
  leaves the old date in place, so "kept from 3 months ago" shows as that.
- Merged groups name all their sources ("IGDB + Steam"). Data stored before tracking starts shows
  as "source unknown" until a refresh replaces it; nothing is back-filled by guessing.
- Show it on the game's detail view: "HLTB, 3 weeks ago", "IGDB, matched by title". Show match
  confidence where a game was matched by title rather than store id, and let the owner re-run
  enrichment for one game.

Done when every enriched field on a game's detail view says where it came from and when; a test
shows a failed IGDB refresh leaves IGDB's date unchanged; and an old row shows "source unknown".

### 13. Metadata trust — corrections that stick

Let the owner fix a wrong fact and keep it fixed. `difficulty_override` is the existing pattern.

- Overrides for HLTB times, genres and tags, play modes and release date. Provider values keep
  being refreshed underneath; the override is stored beside them, not over them.
- Enrichment never overwrites an override; the detail view shows the override and the provider
  value it hides, with a way to clear it. **Clearing shows the latest provider value**, not the one
  from when the override was set.
- **If the session grows, ship overrides first.** "This is the wrong game" (re-matching against IGDB,
  HLTB or RAWG) has its own identity and stale-data rules, so it's a stretch goal: if it ships,
  list exactly which provider fields a rematch replaces and which it keeps. Otherwise it goes under
  "Later".
- Overrides are authored data, so they go in backups (new backup version) and in the refresh
  protection for shelf games.

Done when a corrected tag survives a full re-enrichment and a backup round trip, the co-op filters
pick it up, and clearing it after a refresh shows the refreshed provider value (each tested).

### 14. Friends, more — online vs local co-op

Split co-op into online and local wherever the data can tell them apart.

- Steam's _Online Co-op_ and _Shared/Split Screen Co-op_ categories already carry this for many
  games. Add the split to `lib/playModes.ts`, the Friends filters and the Play with friends mood;
  keep plain "Co-op" for games where only that is known. Never guess local or online from the
  platform.
- IGDB's query (`sources/igdb.ts`) reads only the generic `game_modes`. Its per-platform
  `multiplayer_modes` (online and offline co-op) would cover Wii and GameCube, but coverage is
  unknown: prove it with recorded fixtures before relying on it, and fall back to generic Co-op.
- The comparison file gains the split (a new comparison export version; older files still load).
- **Explain skipped comparison matches.** Each skipped candidate says why: an ambiguous title (with
  the candidates) or a store id conflict. Games that are simply in one library and not the other
  aren't "skipped" and stay out of that list.

Done when a game tagged only for split-screen doesn't show under online co-op, a game with only
generic co-op data stays under plain Co-op, and every skipped comparison row has a reason.

### 15. Friends, more — Play together

Suggest what the owner and a friend could play together, from a loaded comparison file.

- **Which games qualify** (decided 2026-12-17): **online** co-op or multiplayer needs both to own the
  game, so it lists the intersection of the two libraries. **Local** co-op needs one copy, so it
  lists local co-op games the owner can play at home: their own and borrowed discs, plus
  borrowable discs labelled _borrow first_. A friend's export never contains shelf games, so
  shelf discs only ever qualify through the local list.
- **Where scoring happens.** Recommend scores on the server and cuts the list to a page
  (`routes/recommend.ts`). Play together needs the whole eligible set: the browser asks for the
  owner's multiplayer candidates scored by the existing ranking, without the page cap, then
  intersects with the friend's file and sorts locally. Nothing derived from the friend's file is
  sent to the server, and nothing about the friend is stored.
- **Match confidence shows.** A title-only match from session 9's comparison stays visibly
  _tentative_; ambiguous matches aren't listed.
- Uses session 14's online and local split.

Done when tests show: a shared online game ranked below the normal recommendation page still
appears; an ambiguous title match doesn't; a borrowable local co-op disc appears labelled
_borrow first_; and no request to the server carries anything from the friend's file.

### 16. History and year in review

The first pages that read session 11's snapshots.

- A History view: what was played, started, finished and abandoned, week by week. Hours are
  labelled by the sync that observed them ("between 3 and 10 Dec"), since that's all the
  snapshots know (session 11).
- Finishes count by `finished_at`, as Stats already does, so the two pages never disagree.
- A year in review on Stats: hours, games finished, most played, genres, longest backlog game
  finally finished. It says plainly when data only starts partway through the year.

Done when a year with snapshots shows a review whose totals match the snapshots, and a year without
any says so instead of showing zeros.

### 17. Since you were last here

The weekly digest idea from `ROADMAP.md`, reframed as something shown on launch, because the app
doesn't run in the background.

- On opening the app after a gap (a week by default), show a short recap: what was played since,
  what was finished, a game that's been stalled, and tonight's top pick.
- **A visit** is recorded on the server (the app may be opened in several tabs or on more than one
  device), as the time the recap was last shown or dismissed. Opening a second tab within the gap
  doesn't show it again.
- Dismissing it is stored, so a reload doesn't bring it back. It can be turned off in Settings.

Done when the recap appears after a gap, not within one, not again after dismissing and reloading,
and never on a first run with no history.

### 18. Couch — installable and offline (PWA)

The PWA half of `ROADMAP.md` item 6. The responsive layout already exists.

- **Supported setup: the host machine** (decided 2026-12-17). A service worker needs a secure
  context; `localhost` is one, but a phone reaching the host's network address over plain HTTP
  isn't, so it can't install or work offline. Phone installation is a later item. `README.md`
  lists the HTTPS options (Tailscale serve, mkcert, a reverse proxy) without supporting one, and
  the server still binds to `127.0.0.1` by default.
- A web app manifest, a service worker and an install prompt.
- **Offline scope.** The service worker caches the app shell and the last successful read-only
  responses for the Library, Continue and Recommend views (with the query that produced them).
  Nothing that writes is queued. Offline, a banner says so and shows the cached data's age
  ("Library from 2 hours ago"); syncs and enrichment say they need the server. Settings has a
  _Clear offline data_ button.

Done when the app installs in Chromium on the host and, with the server stopped, shows the last
library and the last recommendations with their age, and _Clear offline data_ empties the cache.

### 19. Couch — couch-sized controls

A design pass for picking a game from a sofa on a phone or tablet: bigger targets, fewer controls
on screen, the mood and time budget first.

- Start with a short design note in the session notes, with screenshots at 390px and tablet width,
  before changing CSS.
- No new features; this is layout and interaction.

Done when one flow works at 390px and at tablet width (Playwright in Chromium): choose a mood and a
time budget, open a recommendation, then go to Continue and resume a game, with every target at
least 44px and no horizontal scrolling.

### Later (not planned)

Ideas kept in `ROADMAP.md`, to re-plan after session 19: Steam achievements as taste evidence,
tracker imports (Backloggd, HLTB, GOG Galaxy), wishlist / buy-or-play, shelf controller and
accessory requirements, live Steam friend lookup, Steam Deck compatibility and multiple profiles.
Also, from the session 11–18 decisions: installing the PWA on a phone over HTTPS, and provider
re-matching ("this is the wrong game"), which session 13 left for later: overrides shipped alone.

---

## Session notes

_Each session adds a short entry here: what landed, what surprised it, and anything the next one
needs._

### Session 10 — Health check (PR #31)

A bounded review of `main` after the shelf sessions. No schema changes; nothing visible changed.

- **Ownership rules are pinned.** `routes/ownership.test.ts` checks what Recommend (switch off and
  on), the Library, Stats, Continue, the Library and Friends exports and backups include for owned,
  borrowable and borrowed games, with the rules as a table at its top. Change that file only on
  purpose. Every Stats query is covered: removing `MINE_SQL` from any one of them
  fails a test (checked by hand in review). The taste profile is the one Stats figure built from
  every game, and has its own row.
- **Both rules live in `lib/library.ts`:** `MINE_SQL` (owned or borrowed: Stats, default
  recommendations) and `OWN_GAMES_SQL` (never a shelf game: the exports).
- **Docs fixed:** the README export section (it leaves out shelf games), ROADMAP's co-op credit
  (session 9, not 8) and a misleading Continue comment.
- **Tests are fast** (slowest web file 2.7s, server 1.1s) and no fixtures have drifted from the
  schema, so nothing needed doing there.

Left for later:

- **Needs owner input: a finished game leaves Stats when its disc goes back.** Returning makes it
  borrowable, and Stats count only owned and borrowed games, so its finish, rating and status stop
  counting. Session 8c chose `MINE_SQL` for every Stats query; the test pins that. If history
  figures (finishes, ratings) should count any game you played, session 16's year in review is the
  natural place to decide, since it reads the same history.
- The taste profile learns from every game, borrowable included, so a rating on a returned game
  teaches the model without showing in Stats.
- Three INSERTs create shelf rows (`lib/shelf.ts` twice, `lib/shelfIgdb.ts` once), each with
  different columns. Small enough to leave.

Next: session 11, activity snapshots.

### Session 17 — Since you were last here (PR #38)

A recap above the page when the app opens after a gap.

- **Server** (`server/src/lib/recap.ts`, `routes/recap.ts`): `POST /api/recap/open` decides and
  records in one immediate transaction, so two tabs opened together can't both get it.
  `POST /api/recap/dismiss` records the dismissal against the recap it names. `GET`/`PUT /api/recap/settings` read and set the
  gap: 3, 7 (default) or 14 days, or 0 for off. Both live in `sync_meta` (`recap_visit`,
  `recap_gap_days`), not in backups: they describe this machine's visits, not your library.
- **A visit is when the recap was last shown**, not every launch.
  Opening the app daily therefore still gives one recap a week, covering the week; that's the
  weekly digest it started as. Moving the visit on every launch would mean a daily user never sees
  one. A launch within the gap leaves the visit alone.
- **First run:** no visit yet, so one is recorded and nothing shows. With nothing at all to say (an
  empty library) the visit stays put, so the first real recap covers the stretch.
- **What it says:** playtime entries observed after the visit (top five, plus a total and a count),
  finishes by `finished_at` with `MINE_SQL` as Stats and History count them (a hand-typed date
  counts from the visit's own local day), the stalled game played most recently, and tonight's
  pick.
- **Tonight's pick is the Recommend page's first card**: Play next, your library, and the page's
  default Finish within 20 hours. Without the budget the two disagreed in the demo (Baldur's Gate 3
  against Lorelei). A test compares it with `/api/recommend`; `Recommend.tsx`'s default and
  `RECOMMEND_PAGE_BUDGET` carry comments to keep them in step.
- **Stalled** is Continue's own rule, moved to `server/src/lib/continue.ts` so both read it.
- **Web:** `RecapCard` above `<main>`'s page, opened from `App.tsx` once per load (a ref stops
  StrictMode's double effect from asking twice, which would get nothing the second time). Its links
  (Open Continue, More picks, See History) dismiss it and switch tabs. `RecapSettings` is a card on
  Settings under Library.
- **Demo:** the visit is backdated ten days, so a fresh demo opens on a recap. The demo has no
  stalled game (no demo game has a last-played date), so that line doesn't show there; it's covered
  by tests.
- Checked in Chromium on the built app: recap shows, a second tab gets none, dismiss and reload
  shows none, no horizontal scroll at 390px.

For the owner: a reload before reading the recap loses it, since showing it counts as the visit.
That's what keeps a second tab quiet. If it bites, a "Show the last recap" link in Settings is
the cheap fix.

- **Review of #38:**
  - A sync after the visit reports everything since the sync before it, which can be before the
    visit. Each line now carries its sync period, as History's do ("5h · between 3 and 10 Dec"),
    and the card says when some hours may be older than the visit.
  - A dismissal from an old tab moved the shared cutoff past a newer recap shown elsewhere. It now
    names its recap (`shownAt`) and is ignored unless that's still the latest. Going further than
    the review asked, a dismissal never moves the cutoff: the next recap starts when this one was
    shown, so nothing played while the card sat open is skipped. This departs from the brief's
    "shown or dismissed"; showing already keeps a reload from bringing it back.
  - Unlinked same-titled entries (two restored DOOMs) were merged. Lines are grouped by History's
    `GAME_KEY_SQL`, now exported. Note that `activity` has its own `key` column, so a `GROUP BY key`
    alias silently groups by that instead: use `game_key`.

- **Second review of #38:**
  - `MIN(since_at)` skips nulls, so a game whose entries included one with no known start got a
    range that excluded those hours. Such a line now has no start and reads "seen by 12 Dec".
  - The card's date tests used UTC fixtures and failed in far-off zones (Auckland). Fixtures are
    local calendar dates now; the component tests pass under `TZ=Pacific/Auckland` and
    `TZ=America/Los_Angeles`.

Suite: 987 tests (716 server, 271 web).

Next: session 18, the PWA.

### Session 16 — History and year in review (PR #37)

The first pages that read session 11's activity.

- **History tab** (`web/src/pages/History.tsx`, `GET /api/history?offset=`): weeks newest first,
  eight a page, each with Played (one line per game, its hours and the syncs either side), Started
  (a sync's promotion says _inferred from Steam playtime_), Finished and Abandoned. Weeks start on
  Monday in the server's local time, which is the owner's machine.
- **Year in review** (`web/src/components/YearInReview.tsx`, `GET /api/stats/year?year=`) is the
  first card on Stats: hours and games played, started, finished, abandoned, most played, hours by
  genre (through the game's corrected genres; a removed disc's hours count in the total only) and
  the longest finish. A year picker appears once there's more than one year. A year before
  recording with no finishes says so; one with finishes shows only those.
- **Two sources, on purpose** (`server/src/lib/history.ts`): played, started and abandoned come
  from activity, which outlives the game row; finishes come from `games.finished_at` with
  `MINE_SQL`, the same query Stats uses, and years are read with `substr(…, 1, 4)` as Stats does.
  A test checks the two pages' finish counts agree.
- **`since_at` on playtime entries** (new column, and backup **version 10**): when the sync before
  last saw the game. The baseline's `observed_at` now updates on every sighting, not only when the
  counter moves, so a week of daily syncs labels Friday's hours "between Thu and Fri". Entries
  recorded before this have no `since_at` and are labelled "seen 10 Dec".
- **Demo:** six weeks of syncs every three days for the eight games with 90+ minutes, written
  through `recordPlaytime`, plus two new games: Inscryption (finished 9 days ago) and Spiritfarer
  (abandoned 23 days ago). `activity_since` is set to the start of that history.
- `BarList` moved to `web/src/components/BarList.tsx`; date and duration formatting is in
  `web/src/historyFormat.ts` (English month names, day first, year only when it isn't this one).

- **Review of #37:**
  - Restoring a backup into a newer library called the backup's years unrecorded, because the
    recording start wasn't in the file. Backups now carry `activitySince`. A restore moves the
    start back to the earlier of that and its earliest entry, and undo puts it back. History also
    reads the start as the earliest entry if one is older, which covers files from before this.
  - Two same-titled games a restore couldn't link were merged into one line. Entries are now
    grouped by game row, then Steam, Epic or IGDB id, then title and console (`GAME_KEY_SQL`).
    History rows carry that `key`.
  - The year picker could offer a year the route capped away near midnight UTC. Years are UTC
    throughout (`currentYear()`), and the page lets the server choose the default year.

- **Second review of #37:**
  - A restore that only moved the history start (a newer backup after an older one, every entry
    already here) was called "already matches" by Settings. The start move is now counted, listed
    in the preview ("History starts: 1 Dec 2026 → 1 Feb 2025") and reported after applying or
    undoing (`activitySince` in the restore summary).
  - A finish date may be a day ahead of UTC, so on 31 December the year list can hold next year.
    The route now serves up to the UTC year plus one.

Decisions made here that the owner may want to revisit:

- **Session 10's open question, answered for now:** a finished game whose disc went back still
  leaves Stats and the year in review's finish count, because both use `MINE_SQL` and the brief
  says the two must agree. Its hours stay in History and the year's hours, because activity is
  what happened. Changing this means changing Stats' finish queries too.
- **"Longest backlog game finally finished"** is read as the year's finish with the longest main
  story. There's no "added to library" date to measure time in the backlog by; if that's wanted,
  it needs a new column, set from the first sync that sees a game.

For session 17: `historyPage()` and `yearInReview()` are the readers to reuse for the recap;
"what was played since" is the playtime entries with `observed_at` after the last visit.

### Session 15 — Play together (PR #36)

Loading a friend's file on Friends now shows **What to play together**: two ranked lists above the
match lists.

- **Online, you both own it:** your owned games that session 9's comparison matched (confirmed or
  tentative, never skipped) and whose labels say online (`isOnline`: online co-op, online PvP,
  MMOs). A confirmed match unions both files' labels; a tentative one uses only yours and shows a
  _Tentative match_ badge. Shelf discs never qualify, even when the friend owns that title.
- **On one screen, your copy:** every candidate with an `isLocal` label, owned or shelf, whatever
  the friend has. Borrowable discs say _Borrow first_, borrowed ones _Borrowed_. LAN stays out.
- Plain _Co-op_ / _Multiplayer_ is in neither list, as session 14 decided. The online list's empty
  state points to Confirmed matches for those. In the demo that leaves out Portal 2 (plain Co-op,
  title-only match), which is right by the rule but worth knowing if the owner asks.
- **Server:** `GET /api/recommend/together` (`routes/recommend.ts`) takes no parameters and returns
  every owned game and every labelled shelf disc, ranked by Play next with no page cap and no mood
  phrase (see the review note below). `routes/together.test.ts` covers it; `ownership.test.ts` gained a
  row.
- **Browser:** `web/src/together.ts` (`playTogether`) maps the server's candidates onto the
  comparison's pairs by `[store, steam_appid, epic_app_name, title]`, the fields your Friends export
  and `Game` share. `Game` in `api.ts` gained `epic_app_name` (the API always sent it).
- **Privacy is tested at `fetch`:** `Friends.test.tsx` uploads a file with a friend-only title and
  ID and checks no request URL or body contains them, and every request is a GET.
- **Demo:** Cuphead and Super Mario Galaxy gained _Local Co-Op_ (both really have it: Cuphead's
  two-player mode, Galaxy's Co-Star), so the local list shows an owned game, a _Borrow first_ disc
  and Wii Sports as _Borrowed_.

- **Review of #36:** a confirmed match whose friend's copy alone said _Online Co-op_ never showed,
  because the route sent only games with multiplayer labels of their own. It now sends every
  owned game that could be played (shelf discs still need their own labels, since they only reach
  the local list), and only the fields the lists use: 296 KB for 1,500 games, down from 2.2 MB
  with full rows. `TogetherCandidate` in `api.ts` is that shape.
- **Second review of #36:** a game you corrected to single-player (play modes corrected to none,
  stored as `[]`) was sent like an untagged one, and a friend's _Online Co-op_ put it in the online
  list. The route now leaves those out and flags any other play-mode correction
  (`play_modes_corrected`), and the browser doesn't add a friend's labels to a corrected game.
  Left as it was: the Friends page's Confirmed matches filters (session 14) still merge both files'
  labels, correction or not. Your export carries the corrected list but not the fact that it's a
  correction, so fixing that means a new Friends file field.

For session 16: nothing here touches history. The together route reuses Play next's ranking, so
any change to `score.ts` shows here too.

### Session 14 — Online vs local co-op (PR #35)

Co-op splits into online and local wherever a label says which, and every skipped comparison match
says why.

- **The rule** (`lib/playModes.ts`): `isOnline` / `isLocal` read only labels that say so outright:
  Steam's _Online Co-op_, _Online PvP_, _Shared/Split Screen (Co-op/PvP)_, its _Local Co-Op_,
  _Local Multiplayer_ and _Split Screen_ tags, IGDB's _Split screen_ mode, and MMOs (online by
  definition). Plain _Co-op_, _Multiplayer_, IGDB's _Co-operative_ and **LAN** stay unsplit. LAN
  needs a machine each, so it isn't one-copy local, and it isn't online either; session 15 should
  keep it out of the local list. `coopWays` gives a game's `online` / `local` co-op; _Split Screen_
  alone is local but not local _co-op_ (it could be versus). Nothing reads the platform.
- **Play with friends** gained two moods, `friends-online` and `friends-local`, shown as a second
  row (_Any way · Online · On one screen_) under the Play with friends chip, which stays lit.
  They're moods rather than a new parameter so presets, the URL and validation carry them for
  free. Online and On one screen are about multiplayer generally (co-op or versus); the Friends
  filters below are co-op only.
- **Friends filters:** _All games · Multiplayer · Co-op · Online co-op · Local co-op_ ("Co-op
  only" became "Co-op"). A confirmed match unions both files' ways; a title-only match uses yours.
- **Friends file version 2** adds `version: 2` and, per game, `coop: ["online", "local"]`
  worked out by the sender, beside `tags`. The reader unions it with what it reads from the tags
  itself, so a sender with a newer label list still counts. A file without `coop` (older Friends
  files, plain library exports) has it read from its labels. An unknown `coop` value is refused.
- **Skipped matches** (`web/src/comparison.ts`): `skipped` is now a list of `{ mine, reason,
candidates }`, shown folded under _Skipped_ on Friends. Reasons: more than one friend's game
  with the title (with them), store IDs pointing to several of their games, a store ID shared by
  two games in either file, store IDs that disagree, their copy's ID belonging to another of your
  games, a duplicate title in your own library, and release years that differ. A game in only one
  library never appears there. Matching itself didn't change.
- **IGDB `multiplayer_modes` isn't used.** The brief asked for recorded fixtures proving its
  coverage first; this sandbox has no IGDB credentials (the API answers 401), so nothing could be
  recorded, and Wii/GameCube games keep IGDB's generic modes (_Co-operative_, _Split screen_).
  A corrected play mode (_Online Co-op_, _Local Co-op_) is the way to split one by hand meanwhile.
  To pick this up: add `multiplayer_modes.*` to `FIELDS` in `sources/igdb.ts`, record a few real
  responses for Wii and GameCube co-op games, and map `onlinecoop` → _Online Co-op_ and
  `offlinecoop` → _Local Co-op_ only for the game's own platform.
- **Review of #35:**
  - A version 2 file's `coop` way that the reader can't see in the tags (a label only the sender
    knows) now adds the standard label, _Online Co-op_ or _Local Co-op_, to the game's tags. Before,
    the game showed under Online co-op but not under Co-op or Multiplayer, with a "No multiplayer
    tags" badge.
  - Steam's store details dropped the generic _Shared/Split Screen_ category (and _LAN PvP_), so a
    game with only that couldn't reach On one screen. The category allowlist in `sources/steam.ts`
    is now Single-player plus whatever `isMultiplayer` reads, so the two can't drift apart. Games
    enriched before this need a refresh (ⓘ Sources → Refresh this game, or a re-enrich) to pick it up.
- **Demo:** Deep Rock Galactic is tagged _Online Co-op_ so each way shows something (Portal 2 stays
  plain _Co-op_, the borrowed Wii Sports is _Local Multiplayer_).

For session 15:

- Online list: games where `coopWays` includes `online`, or `isOnline` for versus, from a
  confirmed or tentative match. Local list: `isLocal` labels on your own and shelf games, LAN
  excluded. The Friends file's `coop` is already there to read.

### Session 13 — Corrections that stick

Each correctable row in a card's **ⓘ Sources** panel has **✎ Correct**: main story, main + extras
and completionist lengths, genres, tags, play modes and release date. A correction shows above what
the sources say ("Sources say: Action, Co-op — Steam, yesterday"), with **Clear** beside it.
Overrides shipped; re-matching ("this is the wrong game") didn't, and is under "Later".

- **Storage** (`db.ts`): seven `<field>_override` columns on `games`, beside the provider columns,
  like `difficulty_override`. Null means no correction; for the lists (JSON text), `[]` is a
  correction ("no tags", "single-player only"). Columns rather than a table because every
  filter and sort reads these in SQL, and a `COALESCE` is cheaper to get right than a join in each.
- **One place to read through** (`lib/overrides.ts`): `effective(row)` puts corrections in place
  of provider values and `EFFECTIVE_SQL` does the same in queries. `listGames` and `listQueue`
  return effective rows, so scoring, moods, the taste model, facets, Continue and the cards all
  get corrections without knowing about them. The Library's length, genre and tag filters, the
  length and release sorts, and the Stats backlog and genre figures use `EFFECTIVE_SQL`. Writers
  (enrichment, syncs, the shelf fill, backups) keep working on the raw row, which is why
  enrichment can't overwrite a correction: it never writes those columns.
- **Play modes** are still read from tags and genres, unless `play_modes_override` is set, which
  replaces them outright (`gamePlayModes`). A corrected tag list feeds the derived modes, and the
  panel says so ("from your corrected tags"). The Friends mood, the library export (new
  `play_modes` field, JSON and CSV) and the Friends file all read `gamePlayModes`. The web
  comparison prefers an export's `play_modes` when it has one.
- **Choices for a play-mode correction:** Online Co-op, Local Co-op, Online PvP, Local multiplayer
  and MMO, plus any mode the game already has. The server only takes labels `isMultiplayer`
  knows, so a correction is always one the filters read. Online and local are split for session 14.
- **Difficulty** is stored, so it's worked out again (`rederiveDifficulty`) whenever a genres or
  tags correction is set, cleared or restored, and enrichment works it out from the corrected
  lists rather than the fetched ones.
- **Rules:** lengths from 0.1 to 1,000 hours, rounded to 0.1 before they're checked (review of
  #34: 0.01 used to round to 0, save, and then make the backup unrestorable); a real `YYYY-MM-DD` date from
  1950 on (future dates allowed: announced games); lists trimmed, one entry per label however it's
  capitalised, at most 30 (the tag cap), 60 characters each. A request with one bad field writes
  nothing. `PATCH /api/games/:id/overrides` takes `{ field: value | null }` and answers like
  `GET .../sources`, which now also returns `provider` (the values under any correction).
- **Backups:** version 9 adds the seven columns to games, in JSON and CSV, as the database stores
  them (lists as JSON text), so a restore compares field by field and restoring twice changes
  nothing. A hand-written JSON list is accepted and tidied. They're in `AUTHORED_FILTER`, so a game
  with only a correction is backed up, and an IGDB shelf refresh won't remove it.
- **Play with friends** reads play modes before the "no genres or tags, can't judge" guard the
  other moods have, so a game whose only multiplayer information is a correction counts (review
  of #34).
- **Copy for AI** has a Modes column (review of #34). A play-mode correction to none reads
  "single-player" rather than blank, and the multiplayer tags it overruled are dropped from that
  game's Tags. The export's JSON carries `play_modes_corrected` to tell the two apart; CSV doesn't.
- **Found in the browser, not in tests:** opening the length editor crashed the page (the form
  read a number as a play-mode list). There's a test for it now.

For session 14:

- Online vs local co-op can lean on corrections: `Online Co-op` and `Local Co-op` are already the
  correction choices, so a game the stores tag only "Co-op" can be fixed by hand.
- Anything new that reads lengths, dates, genres, tags or play modes must go through `effective`,
  `EFFECTIVE_SQL` or `gamePlayModes`, not the raw columns.

Left as it is:

- A correction hides provider changes to that field until it's cleared, by design: a tag
  correction is the whole list, not a diff against the sources.
- Library export CSV gained a `play_modes` column.

Next: session 14, online vs local co-op.

### Session 12 — Metadata sources and last refresh (PR #33)

Every game card has an **ⓘ Sources** button that opens a panel (`components/GameSources.tsx`)
listing each enriched value, the source that supplied it, how long ago it last answered and how it
found the game, with **Refresh this game** underneath.

- **Table** (`db.ts`): `metadata_sources`, one row per game, field and source, with
  `answered_at` and the match (`matched_by`, `matched_name`, `match_similarity`). Not backed up:
  a refresh re-derives it. Rows go when a shelf removal or an IGDB fill deletes the game
  (`forgetSources`); ids are AUTOINCREMENT, so nothing could inherit a stale row anyway.
- **One field per value that's updated on its own** (`lib/provenance.ts`, `FIELDS`), finer than
  the brief's groups. Every column is COALESCEd separately, so a HowLongToBeat answer with only
  the main-story length keeps the old completionist time, and that time keeps its old date (review
  of #33). The fields are `igdb_critic`, `igdb_user`, `metacritic` (Steam or RAWG),
  `steam_reviews`, `rawg_rating`, `hltb_main`, `hltb_extra`, `hltb_completionist`,
  `release_date`, `cover`, `genres`, `tags` and `play_modes`. The panel gives each its own row.
- **Rules.** A single value has one source: whoever wrote it, which replaces any other claim.
  A source that failed or found nothing leaves the old row and date alone. A list row stores the
  entries it's credited with (`entries`), so when the 30-tag cap pushes out a source's last entry,
  its credit goes too (review of #33). Stored entries nobody is credited with predate tracking and
  go to an `unknown` row. A source answers a list only if something it sent is in it: IGDB sending
  a rating but no tags leaves its old tags at their old date and match. One that does answer
  during a partial merge is credited with its surviving older entries as well as its fresh ones,
  at the new date, since it has only one row; only Steam can do that, during an IGDB outage. A value with no row at all reads "source
  unknown", worked out when read and never guessed.
- **Merges read the row as it is now**, inside the write's transaction, not the copy the queue
  started with, so a write that landed meanwhile isn't undone.
- **Covers** are never replaced, so they're credited only to the write that filled the gap: the
  Steam sync, or enrichment (Steam, RAWG or IGDB art).
- **Who records:** enrichment (in the same transaction as its update), the lengths-only run, the
  Steam sync (covers), the IGDB shelf fill (ratings and date, by IGDB id) and the demo seed, which
  credits everything to `demo` rather than pretending IGDB said it.
- **Matches.** `lookupIgdb`, `lookupHltb` and `lookupRawg` now return `match` (`SourceMatch` in
  `lib/match.ts`): by IGDB id, by Steam id, or by title with the matched name and its similarity.
  Steam's own data is by Steam id when you own the game there, otherwise "via IGDB's Steam link".
  A title match below 100% shows the matched name in amber.
- **Refresh one game:** `POST /api/games/:id/refresh` runs `refreshGame` and waits for it (a few
  seconds). It closes the breakers first, since someone pressing it wants the sources asked again,
  and answers with which sources stored something and which failed and why. One guard covers both
  directions: a refresh is refused (409) while a run is going or the same game is already
  refreshing, and a run won't start while a refresh is in flight (the Settings buttons get a 409
  saying so). `GET /api/games/:id/sources` returns the game's values with their sources, from one
  read, and the panel renders only from that, updating the card too, so an old score is never shown
  beside a new source.
- **Steam's keyless helpers throw on HTTP errors** (`sources/steam.ts`), so a 429 is reported as a
  failure rather than as "Steam had nothing". It still doesn't hold a game pending, but it now
  keeps the stored genres and tags, as an IGDB error does, so a rate limit can't drop a Steam-only
  "Online Co-op" tag out of the co-op filters. That loss predates this session.
- **Refresh all** and **Retry failed** are refused before they requeue anything while a single game
  is refreshing, so a 409 leaves the library as it was.
- Checked in Chromium at 1280px and 390px with no horizontal scroll. A live refresh here hit
  HowLongToBeat's 403 and left its old date in place, as the rules say it should.

For session 13:

- The panel is where overrides go: each row already shows the provider value and its source, so an
  override can sit beside it, with the provider row still visible underneath.
- Play modes are read from tags and genres, not stored, so a play-mode override is its own stored
  list, not an edit to the tags.

Left as it is:

- Epic and pasted games get no cover from a sync, so their cover is credited to enrichment or reads
  "source unknown".

Next: session 13, corrections that stick.

### Session 11 — Activity snapshots (PR #32)

Recording only; nothing reads it yet besides a line in Settings → Backup.

- **Tables** (`db.ts`): `activity` holds events: `playtime` (minutes since the last sync),
  `status` and `progress` (from and to as text, plus `finished_at` on a change to Finished), each
  with a `source` of `sync` or `manual` and an `observed_at`. It copies the title, normalized
  title and platform and has no foreign key, so a removed shelf game keeps its history.
  `activity_baseline` holds the last lifetime counter seen per game; it isn't history and isn't
  backed up. `sync_meta.activity_since` is when recording started.
- **Rules** (`lib/activity.ts`): as the brief says. The first sighting is a baseline with no hours;
  a higher counter records the difference on the day it's seen; a lower one records nothing and
  resets the baseline. Borrowable shelf games are skipped.
- **Steam syncs run one at a time** (`routes/sync.ts`), from fetch to write. Overlapping ones
  could save an older counter after a newer one, and 130 → 100 → 130 would count the same half
  hour twice. A second sync waits its turn, then fetches afresh (review of #32).
- **Writers:** the Steam sync (playtime, and its two promotions to Playing, which now use
  `RETURNING id`), `promoteStartedGames` (also after a pasted import and the demo seed, so the demo
  starts with four entries), and the PATCH route for status and progress, wrapped in one
  transaction with its update.
- **Not recorded, on purpose:** Epic syncs and pasted imports (no playtime counter to measure;
  a pasted figure is a one-off total). Changes made by a backup restore or undo are restoring
  state, not activity. Editing only the finish date of a game that's already finished records
  nothing; session 16 reads finishes from `games.finished_at` anyway.
- **Backups:** version 8 adds `activity` (JSON only), using the removed-list pattern: a backup adds
  the entries the library doesn't have, by `key` (a random UUID), and an undo takes out what its
  restore added. Entries carry the game's `steam_appid`, `epic_app_name` and `igdb_id`. A restored
  entry links to its game by store id; an IGDB id falls back to the title if no game has it yet;
  the title alone links only when exactly one game on that console fits it. Otherwise it stays
  unlinked, keeping its title and console, rather than landing on the wrong DOOM. The preview sends
  activity as counts, and the restore limit is now 50 MB (`RESTORE_LIMIT_MB`), tested with a
  30,000-entry history past the old 10 MB.

For session 16:

- Hours are as observed: one entry per sync, dated the sync. Label periods by the syncs that
  bound them.
- The first sync after this ships sets every baseline, so the earliest real playtime entry is from
  the second sync.
- Status entries from `sync` are inferred promotions; `manual` ones are yours.

Found in passing, not fixed: demo mode seeds its borrowed disc with `was_borrowed = 0`, so
restoring a demo backup onto the demo changes that one field.

### Session 1: data safety (InvaderFry/whatGamesNext#17, merged)

What landed:

- Backups now say `kind: "whatgamesnext-backup"`, and library exports say
  `kind: "whatgamesnext-library"`. Restore refuses library exports in JSON, CSV and Markdown, and
  that includes exports made before `kind` existed. It also refuses any column a backup doesn't
  have. The old behaviour of silently dropping unknown columns is how a friend's export got
  through.
- `POST /api/import/preview` returns the change plan (`planRestore`) without writing anything.
  Settings shows it field by field, with Apply and Cancel.
- Before writing, a restore saves a recovery file to
  `data/backups/before-restore-<time>-<hex>.json` (`kind: "whatgamesnext-recovery"`, newest 20
  kept). It holds `revert: { field: { from, to } }` for each field the restore changed, including
  shortlist positions it moved by renumbering. Undo reverts a field only while it still holds
  `to`, and reports a conflict otherwise (details under the review fixes below).
  `POST /api/import/undo {file}` accepts a file name only, never a path. Settings shows "Undo last
  restore".
- Library export notes are opt-in (`notes=1`; unticked in the UI). CSV and JSON exports now carry
  `steam_appid` and `epic_app_name`, ready for library comparison in session 9.
- Server tests now run against a temporary `DATA_DIR`. Test files that write to disk call
  `useTempDataDir()` (`server/src/test-data-dir.ts`) themselves, because running Vitest from the
  repo root skips `server/vitest.config.ts` and its setup file. The recovery-file cleanup also
  refuses to delete anything outside that temp folder.

Fixed after PR review (InvaderFry/whatGamesNext#17):

- **Undo lost the shortlist order.** `compactQueue` renumbers games the file never named, and
  they weren't in the plan or the recovery file. `planRestore` now runs the same ranking (position,
  then id) over the whole shortlist, so the preview shows every move and the recovery file holds
  every moved game.
- **Stale preview.** The preview returns a `fingerprint` of its plan, and Apply sends it back. If
  the recalculated plan differs, the server answers 409 with the new preview, nothing is written,
  and the UI shows the updated list.
- **Undo overwrote later edits** (second review round). Recovery files used to snapshot every
  authored field of each affected game. They now hold `revert: { field: { from, to } }` for
  changed fields only. Undo sets a field back only while it still equals `to`, and reports any
  other value as a conflict, leaving it alone. Undo writes its own recovery file, so undoing an
  undo works the same way.
- **Same-millisecond recovery files overwrote each other.** Names now end in a random 8-hex
  suffix and are written with `flag: "wx"`, retried on `EEXIST`.
- **"Already matches" for a file that matched nothing.** Missing titles are now named, with
  "sync first" guidance, both when nothing matched and inside the preview.

Left alone, on purpose:

- A restored status keeps the file's `status_changed_at`. A hand-typed CSV that changes a status
  without one leaves the status unprotected, as before. Playtime inference only promotes
  `unplayed` games, so the gap is small.
- A backup's `status` is applied even when the backup row never marked it as authored (it has no
  `status_changed_at`). This predates the change and fixes itself on the next sync.
- Success and error notices still appear at the top of Settings, away from the Backup card.
  That's an existing pattern across the page.
- When two shortlist games want the same position, `compactQueue` breaks the tie by row id, so
  restoring a game to position 1 can leave it at 2. The preview shows the outcome, so nothing
  happens unseen.

Useful for later sessions:

- **Test isolation:** a server test file that makes the app write to disk must call
  `useTempDataDir()` at its top.
- **Session 9 (library comparison)** should read the library export's JSON or CSV
  (`kind: "whatgamesnext-library"`, with `steam_appid` / `epic_app_name`). Never route it through
  restore, which refuses it on purpose.

### Session 2: scoring correctness (InvaderFry/whatGamesNext#18)

What landed (each bug got a failing test first, and each test failed before its fix):

- **Quick wins no longer goes negative.** Length is now measured against the mode's own cap (the
  budget, or 12h with none) rather than a fixed 40h, so the shortness factor stays in [0.5, 1]. A
  higher rating always beats a lower one at the same length. Tests cover 30m, 1h, 5h and 60h budgets
  at several lengths across Play next, Quick wins and Tonight, plus the review's 60h/50h repro. A
  zero budget now means "no budget" in Quick wins too, as it already did in `lengthFitScore`.
- **No more "rated 40".** Unrated Quick wins say "not rated yet". The 40 is now a named internal
  constant (`QUICK_WIN_UNRATED_SCORE`) that only feeds the score.
- **All-zero weights** rank on `DEFAULT_WEIGHTS` (the owner chose this over equal weights or an
  empty list). `/api/recommend` returns `weightsFallback: true`, and Tune shows "All weights are
  off… using the default weights" under the sliders.
- **Backlog median** averages the two middle values for an even count, rounded to one decimal so
  Stats never prints "12.75h".
- **Surprise reroll** sends `exclude=<id of the game on screen>`. The server leaves that game out
  unless it's the only candidate. Only the Reroll button sends it; a card edit's refetch doesn't
  force a new pick. If every candidate scores 0, the pick is uniform rather than always the first.
- **Time slider hidden** in Backlog shame, Hidden gems and Classics you missed, and `budget` isn't
  sent there. Reroll and Tune stay in that row.

Checked in Chromium against the demo library: 15 rerolls in a row with no repeats, the slider gone
in Backlog shame, the zero-weights notice visible, and no page errors.

Fixed after PR review (InvaderFry/whatGamesNext#18):

- **Unrated games could outrank rated ones in Quick wins.** Once length could take away up to half
  a score, a 1h unrated game (stand-in 40) beat a 12h game rated 70. Quick wins now sorts every
  rated game ahead of every unrated one, then by score within each group.
- **Rounding the median before the estimate made the estimate worse.** The rounding error was
  multiplied by every unsized game: 12.7h and 12.8h known, plus 100 unsized, gave 1,306h instead
  of 1,301h. The estimate now uses the exact median, and only the reported `medianLength` is
  rounded.
- **`weightsFallback` was set in fixed-ranking modes**, which never read the weights. It's now
  true only in Play next and Surprise me.

Left alone, on purpose:

- **Play next with the Length fit weight at 0 still shows the slider**, which then does nothing.
  Hiding it per weight felt like UI churn for little gain. Session 3 reworks the budget controls
  anyway.
- **Quick wins at a 30m or 1h budget still returns nothing** on the demo, because the filter caps
  total length at the budget. That's session 3's _Play for_ / _Finish within_ question, so the
  filter is unchanged.
- **A card edit in Surprise me still refetches** and so rerolls at random, as before.

For session 3: `RecommendOptions` now has `excludeId`, and `BUDGET_MODES` in
`web/src/pages/Recommend.tsx` lists the modes that show the time controls. Update it when the new
modes land.

### Session 3: time-budget modes (InvaderFry/whatGamesNext#18, with session 2)

The owner asked for this on the same branch and PR as session 2, rather than a branch of its own.

Decisions the owner made at the start (the plan didn't settle them):

- **UI:** a three-way toggle on the time row, not three more mode chips. It changes how the budget
  is read in Play next, Surprise me, Tonight and Quick wins.
- **Good to dip into** = a session-based tag or genre (`DIP_IN_MARKERS` in `lib/time.ts`), or
  short enough to finish in the sitting. There's no per-game flag.
- **Past the estimate** = time left unknown, scored neutral, never "0h left".

What landed:

- `server/src/lib/time.ts` holds `TimeMode`, `remainingHours` (null past the estimate),
  `isDipFriendly` (null when a game has no genres or tags, rather than guessing "story game"),
  `timeFit` and `describeTime`. `lengthFitScore` moved there too.
- `/api/recommend?time=play-for|finish-within|start-new`. Leaving it out means finish-within,
  which for an unstarted game is exactly the old total-length fit. An unknown value gets a 400.
  start-new ignores `budget`.
- **Play for:** dip-in games or games finishable in the sitting score 1. Other games with known
  tags score `session / 2h`, capped at 1, so a 30m session costs a story game three quarters of
  its time fit and a 2h+ session costs it nothing. In Quick wins, Play for keeps the 12h length
  cap and scales the score by 0.5–1 for session fit. Like the shortness factor, that never
  inverts ratings.
- **Finish within** fits on what's left. In Tonight, a game past its estimate is now neutral
  (Stardew went from 0.98 to 0.58) and says "past the 52h estimate — time left unknown".
- **Start something new** only considers unstarted games (not `playing` and under 2h). Fit is
  `length / 40h`, capped at 1.
- **UI:** Play for has its own stops (30m–8h, default 1h). Finish within keeps the old ones
  (default 20h), and each mode remembers its own position. Start something new is disabled in
  Tonight and Quick wins, and they show Finish within while you're there. Your choice comes back
  when you leave. The "I have about" checkbox is gone: Start something new is the no-budget
  option now. Quick wins under Finish within, with nothing that fits, says so and points at Play
  for. The weight is now labelled "Time fit" (the key is still `lengthFit`).
- The demo tests replay the review's 30-minute walk for each mode.

Checked in Chromium on the demo library, wide and at 390px. Play for 30m leads with Hades, A Short
Hike and Vampire Survivors; Start something new leads with Baldur's Gate 3. That check caught a
real bug the tests missed: the toggle group's accessible name ("How to read the time budget")
contained the slider's name. Playwright's `getByLabel` matches substrings, so they collided. The
group is now "Time mode".

Left alone, on purpose:

- **Deep Rock Galactic doesn't count as dip-in.** Its demo tags (Co-op, Mining, Funny) say nothing
  about sessions. Adding "Co-op" would make Portal 2 dip-in too. A per-game override is the fix if
  it's wanted later (session 5's feedback could carry it).
- **Plain "Puzzle" isn't a dip-in marker**, because in practice it means story-puzzle games
  (Portal 2, Obra Dinn, Lorelei).
- **Tonight under Finish within at 30m ties the unknowns** (Stardew, Slay the Spire, Deep Rock) at
  neutral, and rating breaks the tie. Nothing in progress can be finished in 30 minutes, so that's
  the honest answer. Play for is the mode that gives a useful order there.
- The time mode isn't in the URL. Recommend never used URL state, and adding it is its own change.

Fixed after PR review (second round on InvaderFry/whatGamesNext#18):

- **Quick wins under Finish within fitted on total length.** It dropped a 2h game 90 minutes in,
  even with 30 minutes left, and kept a 30m game played for an hour, whose time left is unknown. It
  now uses `remainingHours` for the filter and for shortness, and leaves out games past their
  estimate. Play for still caps the whole game at 12h.
- **Float rounding broke exact fits.** 1.1h − 36m is 0.5000000000000001h, which missed a 30m
  budget, so the fit dropped from 1 to 0.25. Every hours comparison in `time.ts` (and the Quick
  wins filter) now goes through `fitsWithin`, which allows 1e-6h of slack.
- **A repeated `time` (or `mode`) parameter skipped validation.** Express hands a repeated
  parameter over as an array, and that read as "absent", so it got the default. Now the default
  applies only when the parameter really is absent, and anything else must be one valid string or
  the request gets a 400. `mode` had the same flaw, which the review didn't mention.

For session 4 and later: `remainingHours` and `isDipFriendly` are the helpers to reuse. Session 6's
"Short and satisfying" and "Mindless" moods map closely onto `isDipFriendly`.

### Session 4: enrichment polish (InvaderFry/whatGamesNext#19)

Started from `main` after #18 merged. Each item got a failing test first. For the route and card
tests, I also checked they failed with the change stashed.

What landed:

- **Stop enrichment.** `cancelEnrichment()` sets `progress.cancelling`, and each worker checks it
  before taking its next game, never mid-game, so no game is left with half its sources applied.
  The rest keep their status, so the next run picks them up. The last run records
  `cancelled: true`, and Settings says "stopped after 5 of 22 games … N still pending". A stop is
  not reported as an interrupted run. The time-left estimate is hidden while a run is stopping.
  `POST /api/sync/enrich/cancel`.
- **Retry missing lengths.** `startLengthsRetry()` runs HowLongToBeat only, over
  `MISSING_LENGTH_WHERE` (no length, not hidden, not finished or abandoned). It never touches
  `enrich_status`: an HLTB error mustn't mark a game failed when its other data is fine. Lengths
  are COALESCEd as in a full run. Both kinds of run share `startRun`, so a lengths retry also
  resets the HLTB breaker, can be stopped, and records `kind: "lengths"` and `lengthsFound`.
  `/api/sync/status` reports `missing_length`, so Settings only shows "Retry N missing lengths"
  when there are some. The HLTB outage warning now points there instead of to a full refresh.
  `POST /api/sync/enrich/lengths`.
- **Edit finish dates.** `PATCH /api/games/:id` takes `finished_at` as `YYYY-MM-DD` or null. It
  must be a real date (2019-02-30 is refused), not before 1970, and not after tomorrow (a day of
  time-zone slack). It's only accepted for a finished game, and it can be sent along with
  `status: "finished"`, in which case it replaces "now". A plain date, not an invented midnight,
  is stored, which Stats' `substr(finished_at, 1, 4)` reads as before. On the card: a "✓ date"
  badge on finished games, and a date field in the ✎ Rate panel. The field ignores the half-typed
  years (0002, 0201) that a date input emits while you type.

Checked in Chromium on the demo library (scratch `DATA_DIR`):

- Retry missing lengths ran for Deep Rock Galactic and reported "found 0 of 1, 1 failed", because
  HLTB answers 403 from this sandbox.
- Refresh, then Stop, reported "stopped after 5 of 22 games".
- Setting Portal 2 to finished on 2019-05-01 moved Stats' per-year chart to 2019.

The browser check also caught the stale ETA during a stop, which is now hidden.

Left alone, on purpose:

- **Previewing ambiguous title matches during Epic/manual imports** (the plan's "if there's
  room"). It needs a dry-run import path and a confirm step in Settings, which is its own feature.
  Syncs already list every cross-store merge afterwards, so nothing merges unseen. A good fit
  for session 9, which needs careful title matching for library comparison anyway.
- **The HLTB "keeps failing" warning outlives the run** that raised it, until the next run resets
  it. That's existing behaviour, and the wording now points at the lengths retry.
- **Moving a finished game back to playing keeps its old finish date** (hidden, and back if it's
  finished again). The date is only refused for a game that isn't finished.

For session 5: `startRun(kind, games, work, onError)` in `lib/enrich.ts` is the place for any new
kind of background run.

### Session 5: recommendation feedback (InvaderFry/whatGamesNext#20)

Started from `main` at `67bbdd0`. Each behaviour got a failing test first, and I watched each new
test fail before writing its change. The tests that only guard priorities (a rating beats a
click, a version 1 backup still restores) passed from the start, as they should.

Decisions the owner made at the start (the plan didn't settle them):

- **Not tonight** lasts until the next 4am, local time. A click after midnight ends at 4am that
  morning, so it covers the same night.
- **Ask me later** offers 1 week, 1 month or 3 months, counted as 7, 30 and 90 calendar days.
- **Never recommend** keeps the game out of every mode for good. It stays in the Library and
  Stats, which is how it differs from Hide, and it teaches the taste model nothing. Less like this
  is the click that does that.
- **More / Less like this** count ±0.5, half of finishing or abandoning a game, or the same as a
  rating of 7.75 / 3.25. A personal rating wins over the click, and so does a finished or abandoned
  status.

What landed:

- Three columns on `games`: `snoozed_until` (ISO time, written by both Not tonight and Ask me
  later), `never_recommend` (0/1), `taste_feedback` (1 / -1 / null). Older databases get them by
  `ALTER`.
- `server/src/lib/feedback.ts`: `snoozeUntil(period, now)`, `isSetAside`, `SET_ASIDE_SQL` and
  `feedbackForApi`. The API speaks `never_recommend: boolean` and
  `taste_feedback: "more" | "less" | null`, not the stored numbers.
- `recommend()`'s `playable()` drops set-aside games, so every mode, Surprise me included, leaves
  them out without each mode having to remember to. `RecommendOptions.now` pins the clock in tests.
  A snooze lapses by itself, so nothing ever clears the column.
- `PATCH /api/games/:id` takes `snooze: "tonight" | "week" | "month" | "quarter" | null`, and the
  server works out the time. It also takes `never_recommend: boolean` (strict, like `hidden`) and
  `taste_feedback: "more" | "less" | null`. Already completed is plain `status: "finished"`.
- `/api/recommend` returns `setAside`: how many games the filters would offer that feedback is
  keeping out. `/api/games?setAside=1` lists them.
- Taste: `verdict()` is now rating, then finished/abandoned, then feedback × 0.5.
- Backups are now version 2, adding `never_recommend` and `taste_feedback`. Snoozes are left out on
  purpose, because one restored weeks later has either lapsed or hides a game nobody remembers
  snoozing. Version 1 files still restore. The library export (for sharing) carries none of it,
  and a test checks that.
- UI: recommendation cards (`GameCard feedback`) get a row of Not tonight, an Ask me later select,
  Never, Completed (not shown on finished games), and 👍 More / 👎 Less as `aria-pressed` toggles.
  The four that remove the card show a toast with **Undo**. `toast()` now takes an optional
  action, and the undo talks to the API directly, because the card has already gone. Every card,
  wherever it's shown, carries a badge for an active snooze ("Not tonight" under 24h, otherwise
  "Snoozed until …"), for Never recommended, and (outside Recommend) for More/Less like this, each
  with an × to undo. Recommend shows "N games set aside … See them in the Library" under the grid,
  which links to the Library's new **only set aside** filter (`setAside=1` in the URL).
- The restore preview in Settings labels the two new fields.

Checked in Chromium on the demo library (scratch `DATA_DIR`, wide and at 390px): Not tonight
removed the card and showed the toast, and Undo brought the card back. Ask me later (a month)
showed "Snoozed until Jan 12, 2027" in the Library. Never kept Celeste out of Play next, Quick
wins, Backlog shame and Surprise me. More showed pressed. The set-aside note counted 2 and its link
opened the Library filtered to exactly those two games. There were no page errors.

Left alone, on purpose:

- **Not tonight uses the server's clock.** That's the user's clock, because the app binds to
  127.0.0.1. A server in another time zone would end the night at its own 4am.
- **Already completed doesn't ask for a rating.** It's the same as picking Finished, and the ✎ Rate
  panel is one click away in the Library. Undo puts the old status back but, as with any
  finished → playing change, leaves the stale `finished_at` (session 4's note).
- **More/Less like this doesn't touch the game's own reason string.** The change shows up as the
  "your taste" share in the breakdown, which already explains it.
- **The set-aside note sits under the grid**, so a long list pushes it down. Putting it above the
  results would push every recommendation down for a line that only matters now and then.
- **A per-game "good to dip into" override** (session 3's Deep Rock Galactic note) isn't here. It's
  a time-mode flag, not feedback on a recommendation, and session 6's moods are a better home.

For session 6 (moods and presets): presets should probably not store feedback. Snoozes and Never
are per game and apply to every preset already. The `feedback` prop on `GameCard` is the switch
for the recommendation-only buttons.

### Session 6: moods and saved presets (InvaderFry/whatGamesNext#21)

Started from `main` at `6f21026`. Each behaviour got a failing test first, and I watched each
new test fail before writing its change. The version 2 / CSV backup test and the library-export
test passed from the start, as guards should.

Decisions the owner made at the start (the plan didn't settle them):

- **One mood at a time, as a hard filter** on top of any mode, not a score boost. A game with no
  genres or tags can't be judged, so tag-based moods leave it out, as the genre filter does.
- **The mapping** (all in `server/src/lib/mood.ts`, matched case-insensitively on genres and tags):
  Relaxing = a cozy/casual/walking-sim/farming tag or difficulty ≤ 2, never a souls-like, Difficult,
  horror or bullet hell game. Story-driven = Story Rich, Visual Novel, Narrative, Detective,
  Choices Matter. Challenging = difficulty ≥ 4 or a hard tag (Roguelike, not roguelite). Mindless =
  session 3's dip-in markers, difficulty ≤ 3, and no Story Rich/Puzzle/Detective/Mystery. Explore a
  world = Open World, Exploration, Sandbox, Space, Metroidvania, Survival. Short and satisfying =
  ≤ 6h _left_ (`remainingHours`) and rated 75+ or unrated. Play with friends = co-op, multiplayer,
  PvP, split screen, party, MMO tags. Your difficulty override wins over the estimate.
- **Something completely different = unlike what you play.** Familiarity comes from playtime, not
  taste: a genre or tag is familiar once it's on 10% of the games you've played (2h+, or finished
  or abandoned), with a floor of one game. A game qualifies when a strict majority of its genres
  and tags are unfamiliar. Within the mood, results group by novelty (most unfamiliar first) and
  keep the mode's own order inside each group, the way Quick wins groups rated before unrated.
- **Presets save the whole page** (mode, time mode, budget, weights, genre, tag, max difficulty,
  mood), not feedback. They're stored in the database (`presets` table) and go in JSON backups.
- **Four built-ins:** Weeknight (Play next, play for 1h), Weekend (play for 4h), With friends (play
  for 2h, Play with friends) and Clear my backlog (Tonight, finish within 10h). No Steam Deck
  preset, since the owner has no Deck. Built-ins are read-only, and their names are reserved even
  when hidden. Deleting one hides it (`sync_meta` key `presets:hidden_builtins`) until Restore
  built-ins. Your own presets can be saved, replaced (after a 409 and a "Replace it" click) and
  deleted.

What landed:

- `lib/mood.ts`: `MOODS`, `fitsMood`, `computeFamiliarity`, `novelty`, `MOOD_PHRASES`.
  `recommend()` filters the pool by mood before any mode ranks it, so Surprise me picks inside the
  mood. Each reason ends with the mood's phrase ("…, relaxing").
- `/api/recommend?mood=` takes one of the eight, or empty for none. An unknown or repeated value
  gets a 400. The response echoes `mood`, and the set-aside count covers only games in the mood.
  `RECOMMEND_MODES` now lives in `score.ts`, shared by the route and the preset parser.
- `lib/presets.ts` and `routes/presets.ts`: `GET /api/presets`, `POST /api/presets {name, config,
replace?}` (201 created, 200 replaced, 409 taken, 400 for a built-in name or bad config),
  `DELETE /api/presets/:name` (404 when unknown) and `POST /api/presets/restore-builtins`. Each
  returns the whole list. A stored config is refused rather than clamped when it's out of range.
  Missing fields take the defaults, so a preset saved by an older build still loads.
- Backups are now version 3, with `presets` (your own only). Restore follows the game rules: the
  file wins for every preset it names, and never deletes one it doesn't name. The plan and preview
  list each preset as added or replaced. The recovery file records `{name, from, to}`, and undo
  puts a preset back only while it still equals `to`, reporting `presetConflicts` otherwise. CSV
  backups carry no presets. Version 2 files still restore.
- UI: a Presets row above the mode tabs (applying one sets every control; it shows as pressed while
  the page still matches it), Save as preset with an inline name form, Delete preset for the one
  that's on, and Restore built-ins when any are hidden. A Mood row (Any mood plus the eight) sits
  under the mode description. The empty state names the mood when a mood is set. The Settings
  restore preview lists preset changes, and the undo message names preset conflicts.

Checked in Chromium on the demo library (scratch `DATA_DIR`, wide and at 390px). Relaxing gave
A Short Hike, Vampire Survivors, Disco Elysium, Untitled Goose Game, Firewatch and Stardew. With
friends gave Portal 2 and Deep Rock Galactic. Something completely different gave Celeste,
Cuphead, Sekiro, Vampire Survivors, Outer Wilds, Goose and Dark Souls III. Saving, the name-clash
prompt, Replace, deleting a built-in, Restore built-ins and a reload all worked. A real export
carried the preset, and its preview listed it. The only console error was the expected 409. The
check caught the save form rendering as a bare unstyled input (the shared styles key on
`type="text"`) and a lone "Delete" button that didn't say what it deleted. Both are fixed.

Left alone, on purpose:

- **Disco Elysium counts as Relaxing** through its Easy difficulty estimate (Point and Click),
  as the agreed mapping says. Vampire Survivors gets in on its Casual tag. A per-game mood override
  would be the fix if that grates, and it's the same per-game flag session 3 wanted for "good to
  dip into".
- **Obra Dinn and Lorelei aren't "completely different"** on the demo: exactly half their tags
  are unfamiliar, and the rule is a strict majority.
- **Hidden built-ins aren't in backups.** After a fresh start, a built-in you deleted comes back.
  It costs one click to delete again, and leaving it out kept the restore plan to your own presets.
- **The phone layout is tall before the first card**: presets, modes and moods each wrap to two or
  three rows at 390px. Everything fits and nothing clips. Collapsing moods into a select on narrow
  screens is a possible follow-up.
- **Presets aren't in the URL**, for the same reason the time mode isn't (session 3).

For session 7 (continue-playing dashboard): `remainingHours` and `fitsMood(…, "short")` already
answer "what's nearly done". For session 9 (co-op and library comparison), the Play with friends
mood is the co-op filter the plan asks for. Its tag list is `FRIENDS` in `lib/mood.ts`, so session 9
should reuse it rather than start a second list.

### Session 7 — Continue playing (PR #22)

- `?view=continue` reads `GET /api/continue`. Visible Playing games are grouped by activity.
  Recent uses Steam’s two-week window. Stalled requires a known last play at least 90 days ago.
  A game seen on Steam’s recent list without a date is labelled as such. After two weeks it
  moves to In progress unless another sync provides fresher evidence.
- Steam sync reads `rtime_last_played` from owned games and makes one optional
  `GetRecentlyPlayedGames` request. A recent game can become Playing below the usual playtime
  threshold. Manual statuses still win. Steam responses were tested with fixtures.
- Manual progress is independent of status. It takes precedence in `remainingHours`, including
  for recommendations. JSON and CSV backups carry progress from version 4. Last-played data
  comes from sync. Achievements remain separate work.
- Next is session 8a, the borrowed shelf. Co-op filtering and comparison with a friend's library
  export moved to session 9 (it shipped first, in PR #23; notes below).

### Session 9 — Co-op and library comparison (PR #23)

Built in parallel with the borrowed shelf and merged before session 8a.

- `?view=friends` filters visible games by play mode. The Friends page and Play with friends
  mood share Steam and IGDB labels in `server/src/lib/playModes.ts`. Tags cannot guarantee
  online play or cross-platform support.
- Friends and Settings offer a minimal JSON download via `/api/library-export?format=json&comparison=1`.
  Only visible titles, stores, store IDs, release years and play modes are shared.
- The browser compares Friends JSON and regular JSON or CSV library exports locally. Store
  IDs must agree both ways. Unique normalized title matches are tentative. Conflicts and
  ambiguous candidates are skipped. No friend rows are written or uploaded.
- Metadata correction is a useful candidate for session 10+, because the new filters depend on
  accurate tags.

### Session 8a — Borrowed shelf: foundations (PR #24)

What landed:

- **Schema.** `games` gains `platform` (`pc`/`wii`/`gamecube`), `ownership`
  (`owned`/`borrowable`/`borrowed`), `borrowed_at` and `shelf_source` (`igdb`/`pasted`), and
  `store` gains `shelf`. The new store value forces `rebuildGamesTable`, which also puts the
  CHECKs on the new columns. A `shelf_removed` table remembers games taken off the shelf.
- **Platform is part of a game's identity.** `findExistingGame` takes a `platform` (default
  `pc`) and only matches rows on it. Without this a Steam sync of _Resident Evil 4_ folded into
  the Wii disc on the shelf. Every store sync and pasted import is PC, so nothing else changed.
  8b's import should go through the same rule.
- **Paste import** (`lib/shelf.ts`, `routes/shelf.ts`): preview, then import. The preview
  splits titles into new, already on the shelf, removed before, and owned on PC (skipped unless
  ticked). A repeat paste adds nothing.
- **Lifecycle:** `POST /api/games/:id/borrow` and `/return` change ownership only, never status.
  `DELETE /api/shelf/games/:id` deletes the row and records it in `shelf_removed` (by IGDB id
  and by title + console); Settings can put one back.
- **Filters:** `listGames` takes `platform` (`pc`/`console`) and `availability`
  (`mine`/`all`/`owned`/`borrowable`/`borrowed`). Recommend uses `mine` unless `shelf=1`, and
  Continue playing always uses `mine`. Presets carry `platform` and `includeShelf`.
- **Stats** use `MINE_SQL` in every query. **Library exports** leave out all shelf games.
  **Sync status** counts the shelf on its own. **Enrichment** queues shelf games last and never
  asks Steam about a console game.
- **Backups** are version 5: `platform` is part of the identity, `ownership` and `borrowed_at`
  are restored, and JSON carries `shelfRemoved` (undo takes out what a restore added).
- **UI:** shelf badge and _Borrow it_ / _Return it_ / _Friend doesn't have it_ on cards; a
  _Return it_ toast after marking a borrowed game finished or abandoned; Platform and
  Availability filters in the Library; Platform and _Include borrowed shelf_ on Recommend, with
  an empty state that offers the switch; Settings → Borrowed shelf. The shelf controls only
  appear once a shelf exists. Checked in Chromium at 1280px and 390px on the demo library.
- **Demo:** four real Wii/GameCube titles, Wii Sports borrowed.

Decided in the session:

- **The Library opens on _My games_ (owned + borrowed), not _Everything_.** A few hundred shelf
  discs would otherwise bury your own games. The plan said _All_.
- **A backup still doesn't create games.** It restores borrowing and notes onto shelf rows that
  exist and keeps the removed list, but after deleting `games.db` the shelf has to be pasted (or,
  after 8b, fetched) again before a restore can attach to it. Same rule as every other game.
- **_Completed_ on a recommendation card** keeps its Undo toast, so a borrowed game marked that
  way says to return it from the Library rather than offering a second action.

For session 8b:

- **IGDB lookups for console games match by title only**, so a shelf game can pick up the PC
  entry's ratings, genres and cover. 8b's platform-aware query should feed enrichment too
  (pass the platform into `lookupIgdb`).
- Reuse the `ShelfImportPlan` shape and the Settings panel's preview for _Fill from IGDB_; set
  `shelf_source = 'igdb'` and `igdb_id` on insert so the removed list can match by id.
- The protection rule for a refresh (pasted, ever borrowed, any activity) isn't written yet;
  `borrowed_at` is cleared on return, so "ever borrowed" needs its own evidence (status, notes,
  rating, progress or `queue_position` already cover most of it).

Suite after merging session 9 (PR #23): 654 tests (469 server, 185 web).

### Session 8a.1 — Shelf integration fixes (PR #25)

A post-merge review of PRs #23 and #24 found three places where older features hadn't learned
about the shelf. All three reproduced, and each has a test that fails without its fix.

- **Removing a shelf game left a gap in the shortlist.** Reordering swaps neighbours, so the game
  below the gap couldn't move up. `removeFromShelf` now runs `compactQueue` in its transaction.
  It is the only place that deletes a game row.
- **A restore could put a disc back on the shelf with its borrowed date still set.** A backup
  never clears with a null, and an on-the-shelf game carries no date. `planRestore` now clears
  `borrowed_at` whenever the result isn't `borrowed`. The change is in the plan, so the preview
  shows it and undo puts the date back.
- **Settings ignored removed-from-shelf entries in a restore.** A backup holding only those
  said "nothing to restore" and couldn't be applied, and other previews didn't list them. The
  preview, its count, the apply summary and the undo message now include them.

Not done, on purpose:

- **Keeping the row when a game is removed from the shelf (soft delete).** _Friend doesn't have
  it_ is for a disc that was never there, so there's rarely anything of yours on it: playing it
  meant borrowing it, which means the friend has it. The button already asks first. A hidden row
  would also have to be left out of every query, sync match and backup. Revisit if a real case
  turns up.
- The borrowing shortlist and the _Currently borrowed_ group the review suggested are already in
  the 8c brief.

Suite: 657 tests (471 server, 186 web).

- Next is session 8b, the IGDB import for the borrowed shelf.

### Session 8b — Borrowed shelf: fill from IGDB (PR #26)

**Built without a live IGDB response.** `api.igdb.com` answered from the sandbox (401 without a
token), but there were no IGDB keys, so the plan's first job (record real responses for a WiiWare
game, a Virtual Console game, a retail port, a Japan-only game and one with several editions)
couldn't be done. The rules rest on IGDB's documentation and on hand-written fixtures in
`server/src/lib/fixtures/igdbConsoleCatalogue.ts`, which say so at the top. **The first run with
real keys should check the rules below against the Needs review list and a sample of what was
added and left out, then replace the fixtures with recorded responses.**

What the docs confirmed: `game_type` replaced `category` (same 0–14 list: main game … update);
`version_parent`, `game_localizations` (name, region) and `alternative_names` (name, comment)
exist; 4 requests a second. What they didn't show (the page was cut off for the fetch tool):
platform ids, the release region ids and the page size. The code assumes Wii 5, GameCube 21,
region 2 = North America, 8 = worldwide, and 500 a page.

How IGDB is read (`lib/shelfIgdb.ts`, `classifyCatalogue`), per console, so a game on both is
judged twice:

- **Type:** main game, port, remake, remaster, expanded game and standalone expansion are in.
  DLC, expansion, bundle, mod, episode, season, pack and update are out. A fork, or no type at
  all, goes to Needs review. The newer `game_type.type` name is read first, then the number.
- **Never released** (cancelled or rumoured): out.
- **WiiWare / Virtual Console:** IGDB has no platform for either; both are filed as Wii. A
  keyword matching "WiiWare" or "Virtual Console" rules a game out. So does a Wii release on an
  entry that first came out before the Wii launched on a pre-GameCube system (NES, SNES, N64,
  Mega Drive, Master System, TurboGrafx-16, Neo Geo, arcade, C64, MSX, Famicom), because a VC
  release is a date on the original game's entry, while retail compilations get their own.
  **This is the rule most likely to be wrong**, especially for WiiWare without the keyword. IGDB
  has a `game_release_format` (physical or digital) on external games that might be a better
  signal; check it on the first real run.
- **North America:** a release date with that console and region 2. A date only for other
  regions rules it out (Japan-only, or North America only on another console). Only a
  worldwide date, or no date for the console, goes to Needs review.
- **Title:** a North American localization, else an alternative name labelled American/US/North
  American, else IGDB's name. IGDB's own name is kept as a second spelling for matching pasted
  games.
- **Rating:** critic, else player, rounded. Unrated games are added.

What landed:

- `fetchConsoleCatalogue` (sources/igdb.ts) pages `platforms = (5,21) & version_parent = null`
  by id, 500 at a time, 300ms apart, retrying a 429 twice. Any failed page throws, and the route
  answers 502 "Nothing changed".
- `POST /api/shelf/igdb/fetch {minRating}` fetches, classifies and holds the catalogue in memory
  (one at a time, by `fetchId`), and returns the plan. `/preview {fetchId, minRating}` re-plans
  without asking IGDB again. `/apply {fetchId, minRating, fingerprint, keepConsole}` re-plans and
  refuses with 409 and the new plan if the fingerprint moved. An expired `fetchId` is a 409 too.
- **Plan:** added (with the unrated count), removed, kept despite the cutoff, already on the
  shelf, owned on PC (keep the console version per game, keyed `platform:igdbId`), previously
  removed, below the cutoff and Needs review, as in the brief. A game is matched to the shelf by
  IGDB id and console, then by title on that console, so a pasted game is never added twice.
- **Removal** only touches `shelf_source = 'igdb'` rows that are in the fetched catalogue, below
  the new cutoff and unprotected. A game missing from the catalogue, or now classified
  differently, is left alone. A cutoff removal isn't written to `shelf_removed`, so lowering the
  cutoff brings the game back; _Friend doesn't have it_ still is.
- **Protection:** pasted, borrowed now, `was_borrowed` (a new column, set on borrow and never
  cleared; the migration sets it for discs borrowed at the time), status other than unplayed,
  playtime, progress, notes, personal rating, finish date or a shortlist place.
- **Inserts** carry the IGDB id, both ratings and the North American release date, so a new disc
  shows its rating at once. Enrichment then looks a console game up by its IGDB id, or by title
  on its own console only (`lookupIgdb`'s third argument), never as the PC entry.
- **UI:** Settings → Borrowed shelf → Fill from IGDB, above Paste titles: a 1★–5★ half-star
  cutoff (default 3★ = 60), Fetch from IGDB, the count table, sample titles, keep-console
  checkboxes, a collapsible Needs review list with reasons, Apply and Cancel. Without keys it
  points to pasting.

Checked in Chromium on the demo library, 1280px and 390px, with the three IGDB endpoints
answered in the browser by plans the real server code computed from the fixtures against the
demo database: the unconfigured state, the fetching message, the preview, Needs review open, a
cutoff change, and no console errors. The check moved the "add keys" hint from "under Settings"
(you're already there) to "under API keys".

Left alone, on purpose:

- **One entry per console.** Twilight Princess comes in twice, once for each disc. That's what
  the 8a model says (platform is part of a game's identity); merging them is a display question
  for 8c if it grates.
- **Needs review has no actions.** Pasting the title adds a disc the owner knows is there.
- **The held catalogue lives in memory.** A restart between preview and Apply asks for a new
  fetch.

Fixed after PR review (InvaderFry/whatGamesNext#26). Each fix has a test that fails without it:

- **A refresh could delete a game you'd hidden, marked Never recommend, given More/Less like
  this, a difficulty override or a snooze.** Protection now includes everything a backup keeps
  (`AUTHORED_FILTER`, exported from `lib/backup.ts` so the two lists can't drift), plus status,
  playtime and a snooze. A preview made before you touched the game is refused at Apply, since
  the game moves from removed to kept.
- **Two IGDB entries that normalize alike could add and delete each other on alternate runs**
  (_Example_ rated 40 and _Example: Deluxe Edition_ rated 90). A title now only claims a row
  without an IGDB identity of its own (a pasted game, or one with no id), and removal needs the
  same IGDB id. Two entries that spell the same are two games. Three identical runs, in either
  order, settle after the first.
- **A cutoff change whose preview failed left Apply on the old cutoff** while the select showed
  the new one. Apply is now disabled until the preview matches the select, with a _Preview at
  2★_ retry.
- **A WiiWare or Virtual Console keyword ruled out the GameCube release too.** Those keywords
  only apply to the Wii now.
- **Pasted discs trusted an IGDB id from an old, unrestricted title search.** Enrichment only
  looks up by id for `shelf_source = 'igdb'`; a pasted disc is searched again on its console,
  and the new id replaces the old one.
- **`was_borrowed` is in backups now** (version 6). A restore never clears it, and restoring a
  borrowed disc sets it. Only undo takes it back off, because undo reverses a restore.
- **Every removal is listed** in the preview, with its rating, not sampled.
- **The preview counts what was left out, by reason**, to read the first real fetch against.
- **The panel no longer promises "every retail disc"**: it says IGDB's data isn't perfect, and
  points to Needs review and pasting.
- **`igdb_id` is indexed.** The reviewer asked for a benchmark: planning 5,000 entries against
  a shelf of 4,400 took 798ms without the index (one table scan per entry) and 26ms with it.
  Apply plans twice, so it went from about 0.7s to 25ms.

Pushed back on, from the same review:

- **Recording real IGDB responses** still needs IGDB keys, which this environment doesn't have.
  It stays the first job for whoever runs it with keys. The left-out counts are there to help.
- **Positive proof of a physical release.** IGDB's `game_release_format` might give one, but
  without a real response there's no telling which entries carry it. Guessing at its values
  would be worse than the documented keyword and pre-GameCube rules.
- **A "keep selected games" control in the removal list.** Shortlisting, borrowing or rating a
  game already protects it, and the list says so. A second way to protect a game would be a
  second flag to back up and explain.
- **A benchmark as a test.** Timing tests are flaky on shared CI runners. The measurement is
  recorded here, and the index carries a comment saying why it exists.

For session 8c: `ShelfFillPlan` and `ShelfIgdbFill` are self-contained; the to-borrow list
doesn't need them. `was_borrowed` is there if a reason line wants "borrowed before".

Suite: 724 tests (529 server, 195 web).

- Next is session 8c, the borrowing experience. Before it, or alongside it, a run of Fill from
  IGDB with real keys should confirm the rules above.

### Session 8c — Borrowed shelf: borrowing experience (PR #27)

Started from `main` at `aafd686`, after #26 merged. Each behaviour got a failing test first.

Decided in the session:

- **The borrowed boost is a tie-breaker in the sort, not points on the score.** The brief says it
  must never beat mood, time fit or rating. Any bonus added to the score could beat a one-point
  rating difference once the rating weight is turned down far enough, so a borrowed disc goes
  first only when its score is exactly equal (`byScore` in `lib/score.ts`). Exact ties are common
  in practice: unenriched games all score the same neutral values. Every mode sorts this way.
  Tests check that a borrowed disc loses to a better rating in Play next, Quick wins and Backlog
  shame, and to a better fit in Play next and Tonight.
- **A borrowed game appears once on Continue playing**, in Borrowed, not also in Recent or In
  progress. Its card says "Playing · borrowed 12 days ago" and keeps the time left and progress
  control; a not-started disc says "Not started · borrowed 5 days ago"; a finished or abandoned
  one says "… · ready to return". Order: playing, not started, ready to return, longest-held
  disc first within each (it was newest first until review). The group sits after In progress
  and before Stalled.
- **Reason lines** are lower-case, at the end of the mode's reason and before the mood:
  "borrowed: ready to play" under two weeks, then "borrowed 3 weeks ago" or "borrowed 2 months
  ago", and "on the borrowed shelf: needs collecting" for a disc still at the friend's. Surprise
  me says it once.
- **Console night** is Play for 2h on Wii + GameCube with the shelf switch on. The brief gave only
  the platform and the switch, but a built-in without a budget never shows as pressed (the page
  always sends one outside Start something new). The browser check caught that; a test now
  checks every built-in for it.

What landed:

- **To borrow** on the Shortlist page: the shortlisted discs still on the shelf, in shortlist
  order, as the plain text _Copy list_ copies ("Metroid Prime (GameCube)", one per line), plus
  _Mark all as borrowed_. `POST /api/shelf/borrow {ids}` borrows them all or none (a game that
  isn't on the shelf is a 400, an id with no game a 404), skips discs already here without touching their dates, and returns the
  shelf counts with `newlyBorrowed`. Marked discs stay on the shortlist, since that's the play
  order.
- `/api/continue` adds every borrowed, visible game with `activity: "borrowed"`; the activity
  groups now list owned games only.
- **Demo:** Metroid Prime and Super Mario Galaxy are on the shortlist, so To borrow has something
  to show. Wii Sports is still the borrowed one.

Checked in Chromium on the demo library at 1280px and 390px: To borrow listed both discs, _Copy
list_ put exactly "Metroid Prime (GameCube)\nSuper Mario Galaxy (Wii)" on the clipboard, _Mark all
as borrowed_ emptied the section and Borrowed on Continue went to 3. Console night showed all four
discs with their shelf phrases and showed as pressed. No console errors and no horizontal
overflow. The check also caught the two To borrow buttons touching.

Left alone, on purpose:

- **Controller and accessory requirements** stay for later, as the brief says.
- **The card badge "borrowed 5d ago" and the reason "borrowed: ready to play" overlap** on a
  recommendation card. The badge is on every card everywhere; the reason line is the
  recommendation's own explanation, which the brief asked for.
- **No undo for _Mark all as borrowed_.** Each disc has _Return it_ on its card, and borrowing
  changes no status.

Review of #27, fixed:

- **A preset you saved as "Console night" before this release** used to collide with the new
  built-in: your own backup wouldn't restore, and deleting it hid the built-in instead. A stored
  preset a built-in shadows is now renamed "Console night (custom)" (then "(custom 2)"…) before
  presets are read or written, and a backup's preset gets the same name on the way in, so a
  backup made before the release lands on the renamed preset rather than a second copy. A backup
  no longer refuses a built-in's name (that check is gone). Stable built-in ids, which the review
  suggested for the longer term, aren't needed for this.
- **Shortlist cards stayed stale after _Mark all as borrowed_**: each card keeps its own copy of
  the game, so it still offered _Borrow it_. The cards are now keyed by id and ownership, so they
  remount; the test checks that _Return Metroid Prime_ appears.
- **Docs said any bad id was a 400**; an id with no game is a 404, which is right. Tests now cover
  that the 404 borrows nothing, and that an id listed twice counts once.
- **A finished disc you gave back came back into To borrow**, because finishing doesn't take a
  game off the shortlist. To borrow now leaves out finished and abandoned discs. This handles the
  review's "prompt when returning a finished shortlisted game" without a new prompt.
- **Borrowed cards on Continue said the date twice** (the line and the badge); the badge is gone
  there.

Review of #27, pushed back on:

- **Choosing which discs you collected** before _Mark all_: each disc's card, right below the
  list, already has _Borrow it_.
- **Bulk return**: each card has _Return it_, and returns happen a disc or two at a time.

Checked again in Chromium on the demo: after _Mark all as borrowed_ no shortlist card offered
_Borrow_ and _Return Metroid Prime_ was there; the Borrowed group showed no date badges; no
console errors.

Suite: 750 tests (548 server, 202 web).

- Next is row 10+: re-plan phases 5–7 before starting. Fill from IGDB still wants a run with real
  keys to check its rules (see the 8b notes).

### Session 8b.1 — Shelf fill: worldwide release dates (PR #28)

The first run of Fill from IGDB with real keys, at three stars, previewed 833 to add, 250 below
the cutoff, and 939 in Needs review, with 2,073 left out. North America had roughly 1,250 retail
Wii and 550 GameCube discs, so half the catalogue wasn't being placed. The Left out reasons looked
right (718 Virtual Console, 439 WiiWare, 415 with no North American release, then mods, bundles
and so on).

Nearly all of Needs review had the same reason: "IGDB only gives a worldwide release, not a North
American one". Most of those were real North American discs: Madden NFL 2004, Spider-Man 2, Tony
Hawk's Pro Skater 3, Rock Band 3, WWE Day of Reckoning. A few were Japan-only (Bleach GC),
Europe-only (AFL, We Sing Deutsche Hits, Taxi 3) or homebrew (Xeno Crisis, 240p Test Suite,
SuperTux Wii).
About 25 had no date for the console, and a handful were pack add-ons (bonus discs).

Decided:

- **A worldwide date inside the console's retail years counts as a North American release.** The
  years run from the Japanese launch (a worldwide date is often the first release anywhere) to a
  year past the last North American retail disc: GameCube 14 Sept 2001 to the end of 2008, Wii 19
  Nov 2006 to the end of 2020. A worldwide date after that is rejected as homebrew, before it as
  "released worldwide before the console came out". A worldwide release with no date stays in
  Needs review.
- **The few European and Japanese discs that come in with them aren't filtered.** IGDB gives
  nothing to tell them apart, and a wrong one costs a click (_Friend doesn't have it_, which also
  stops a refresh bringing it back). The preview counts them ("N dated worldwide only") and the
  hint says so.
- No dates and pack add-ons stay in Needs review: there are few of them, and guessing would be
  worse.

Not checked here: the new numbers against IGDB. This sandbox still has no keys, so the next
real run should show the Needs review count drop from 939 to a few dozen, and Will be added rise
by the rated-above-cutoff share of the rest.

The real run after #28 merged: 1,464 to add (634 unrated, 631 dated worldwide only), 471 below
the cutoff, 75 in Needs review, 8 rejected as homebrew and 4 as dated before the console came
out. About 1,950 placed against roughly 1,800 North American discs, the difference being the
European and Japanese discs dated worldwide. Most of the 75 that recognisably aren't real discs
(Super Meat Boy and Gray Matter on the Wii were cancelled) have a worldwide release with no
date, so leaving those in review was right.

### Session 8b.2 — Shelf fill: Include unrated games (PR #29)

Asked for after the run above: 634 of the 1,464 had no rating at all, mostly budget titles, and
unrated games were always added whatever the cutoff. You wanted them in only as a safety net, so
a good game IGDB failed to rate isn't lost.

Decided:

- **An _Include unrated games_ switch, off by default on the page.** Off, an unrated game counts
  as below the cutoff: not added, and on a refresh, taken off if Fill added it and you haven't
  touched it. The API treats a request without the field as on, as before.
- **The safety net is a list, not a guess.** With the switch off, the preview lists every unrated
  game left out (Unrated, left out), by title, each with a checkbox. A ticked game is added as
  your own pick (`shelf_source = 'pasted'`), so a refresh with the switch off keeps it. This uses
  the same `keepConsole` keys as keeping a console version of a game owned on PC. (Changed in
  review, below: a ticked game keeps `shelf_source = 'igdb'` and gets `shelf_kept = 1`.)
- **The preview and Apply carry the switch**, so its fingerprint changes with it, and a failed
  re-preview after flipping it disables Apply the way a failed cutoff change does.

Review of #29, fixed:

- **Marking a ticked game `pasted` broke its identity.** `shelf_source` also decides whether
  enrichment trusts the stored IGDB id (only `igdb` rows are looked up by id), and a `pasted` row
  can claim any catalogue entry that spells the same. So a ticked game was searched for by title
  again, and ticking "Example: Deluxe Edition" made "Example" vanish from the list. A ticked game
  now keeps `shelf_source = 'igdb'` and its exact id, and a new `shelf_kept` column protects it.
  `shelf_kept` is in `AUTHORED_FILTER`, so the refresh protection and backups both pick it up:
  backup version 7. A restore only finds a picked disc that is on the shelf, like every shelf
  game, so after a fresh start you fill with unrated games included, restore, then switch them off.
- **Ticks were cleared by every re-preview.** They now survive a cutoff change and switching
  unrated games on and off again; only the ticks the current preview offers are counted and sent.
- **A ticked game was counted as both added and left out.** The Unrated, left out row now shows
  what's still left out, plus "N ticked to add".
- **A title filter** above the unrated list, since it runs to hundreds. Ticks hidden by the filter
  stay ticked.
- The enrich test file's IGDB mock lacked `IGDB_PLATFORM`, which importing `lib/shelfIgdb.ts`
  needs: a test there now fills the shelf, and the whole file failed to load until the mock
  passed the real ids through.

Review of #29, pushed back on:

- **Console filter chips and a "Selected only" view**: the title filter and the ticked count
  cover finding and reviewing picks at this size.
- **A reorganised summary**: the rows already say what Apply does; the ticked count was the gap.
- **Keep checkboxes on proposed removals**: shortlisting, borrowing or rating a game already keeps
  it, and the removal list says so. `shelf_kept` would make it easy to add later.

Suite: 767 tests (560 server, 207 web).
