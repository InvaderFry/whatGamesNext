# whatGamesNext

Decide what game to play next from your **Steam** and **Epic** libraries — plus anything you paste
in from GOG, itch.io, or elsewhere.

A local, cross-platform web app (Windows / macOS / Linux — anywhere Node runs). It imports your
libraries, enriches every game with ratings, completion times, and an estimated difficulty, then
ranks your backlog in several ways:

| Mode                    | What it does                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| **Play next**           | Weighted blend of rating, how untouched the game is, fit with your time budget, and recency      |
| **Tonight**             | Games you're already partway through, ranked by how much is _left_ rather than how good they are |
| **Quick wins**          | Short, highly rated games you haven't started                                                    |
| **Backlog shame**       | Acclaimed games (80+) you've barely played                                                       |
| **Hidden gems**         | ≥90% positive on Steam but with few reviews                                                      |
| **Classics you missed** | 8+ year old greats still unplayed                                                                |
| **Surprise me**         | One weighted-random pick, with a reroll button                                                   |

The time budget has three readings, picked beside the slider:

- **Play for**: the time you have right now. Games good to dip into (roguelikes, card games, sims
  and the like, by their tags and genres), or short enough to finish in the sitting, come first.
  Long story games sink at short sessions.
- **Finish within**: complete something in N hours, measured on what's _left_. A game played past
  its HowLongToBeat estimate has an unknown amount left, not zero.
- **Start something new**: no budget. Longer games you haven't started come first.

Play next and Surprise me use all three. Tonight and Quick wins use the first two, and the other
modes ignore the budget, so the slider is hidden there.

Every recommendation card has feedback buttons. **Not tonight** leaves the game out until 4am
tomorrow; **Ask me later** snoozes it for a week, a month or three months; **Never** keeps it out
of every mode for good but, unlike Hide, leaves it in the Library and Stats. **Completed** marks it
finished. Each of these takes the card away and offers an Undo. **👍 More** and **👎 Less** teach the
taste profile about that game's genres and tags, at half the weight of finishing or abandoning a
game. Your own rating, or finishing or abandoning the game, overrides the click. The Library's
**only set aside** filter lists every snoozed and never-recommended game, each with an × to take
it back.

A **mood** narrows any mode to games that fit how you feel. Pick one at a time: **Relaxing**,
**Story-driven**, **Challenging**, **Mindless**, **Explore a world**, **Short and satisfying** (six
hours or less left, rated 75+ or not rated yet), **Play with friends** or **Something completely
different**. Once Play with friends is on, a second row narrows it to **Online** or **On one
screen**; each takes only games whose tags say so (Steam's _Online Co-op_ or _Shared/Split Screen
Co-op_, for example), and a game tagged plain _Co-op_ stays under **Any way**. Moods read the genres, tags and difficulty estimate the app already has, so a game
with no genres or tags yet can't be matched to one. Something completely different looks at what
you actually play (games with two hours or more, or finished) and keeps games where most of the
genres and tags are ones you've barely touched, the least familiar first.

**Presets** save everything on the page under a name: mode, time reading and budget, weights,
filters and mood. Four come built in: **Weeknight** (play for an hour), **Weekend** (play for four),
**With friends** (Play with friends, two hours) and **Clear my backlog** (Tonight, finish within
10h). Built-ins can't be overwritten; deleting one hides it until **Restore built-ins**. Your own
presets are saved with **Save as preset**, and saving under a name you already use asks before
replacing it.

The **Library** page lets you sort by rating / Metacritic / Steam review % / length / difficulty /
playtime / release date, and filter by store, status, length bucket, genre, and tag. Each game can
be marked playing / finished / abandoned, hidden, or given a manual difficulty override. Filters,
sort and page are kept in the URL, so a view can be bookmarked or shared. Games synced from Steam
also get **Play** and **Store** links straight from the card.

A game with at least two hours on the clock is marked **playing** automatically on sync — stores
report playtime but never whether you consider a game started, so without this a game with 200
hours would sit at "unplayed" forever. Two hours is Steam's own refund window, and a fair line
between trying something and actually playing it. This only ever applies to games whose status you
haven't set yourself: once you change a status by hand, that game is yours and sync leaves it alone.

The **Shortlist** page is an ordered "next up" queue. Star a game from anywhere to add it, then
reorder with the ↑/↓ buttons — so a pick you liked survives a refresh instead of being re-rolled
away.

Over time the app **learns what you actually stick with**. Every game you rate, finish or abandon is
evidence, and the genres and tags that stand out from your own average nudge the "Play next"
ranking — so if you finish RPGs and drop shooters, it stops suggesting shooters. Stats shows exactly
what it thinks it has learned, and the **Your taste** slider under Tune turns it down or off.

Two honest caveats. It only speaks up once there's enough history — before that it's inert and
changes nothing. And it is a feedback loop by construction: it will tend to surface more of what you
already play, which is the point but also worth knowing. The slider is there for when you want to be
surprised instead.

Every game takes **your own 1–10 score and a free-text note** ("dropped at the swamp"). Where you've
scored something, that score is what the recommendations rank it by — you've played it and a critic
hasn't played it for you.

The **Stats** page tracks your play history: backlog size and hours, games finished per year
(finish dates are recorded when you mark a game finished, and you can change one, or set it for a
game you finished long ago, under **✎ Rate** on its card), this year against last, hours by genre,
your own ratings, total playtime, and abandonment rate. Backlog hours include games of unknown
length, costed at the median of the lengths that are known — so the figure isn't quietly understated
by whatever HowLongToBeat had no entry for.

The UI follows your system light/dark preference, the recommendation modes are a keyboard-navigable
tab list (arrow keys, Home/End), and `prefers-reduced-motion` is respected.

## Data sources

- **Steam**: official Web API (owned games + playtime), plus two public store endpoints — the review
  summary and the store page details (Metacritic score, genres, co-op/multiplayer) — which need no
  key.
- **Epic**: the community [legendary](https://github.com/derrod/legendary) CLI, or manual paste
  (Epic has no official library API).
- **Other stores** (GOG, itch.io, Humble, physical…): paste titles in Settings → Other stores —
  one per line, or CSV with `title` and optional `playtime_hours` columns.
- **Borrowed shelf** (a friend's Wii and GameCube discs): Settings → Borrowed shelf. Paste titles,
  or with IGDB keys, **Fill from IGDB** with every retail disc released in North America above a
  star cutoff. It previews before writing, and a refresh never removes a game you pasted, borrowed
  or touched.
- **Ratings, genres and tags**: [IGDB](https://www.igdb.com/api) (owned by Twitch; free for
  personal use) is the main source — critic and user ratings, genres, themes, keywords and game
  modes. It also knows each game's Steam id, which is how **Epic and pasted games get Steam's
  review % and Metacritic score too**, not just games synced from Steam. Steam games are matched to
  IGDB exactly by their Steam id; everything else is matched by title.
- **RAWG (optional backup)**: [RAWG](https://rawg.io/apidocs) was the original ratings source but
  is often down for days at a time, so it's now only asked when IGDB isn't set up, errors, or has
  no match for a game. It's likely to be removed in a future version — you don't need a key.
- **Which rating a game shows**: the first one it has, in this order — your own 1–10 score,
  Metacritic, Steam review %, IGDB's critic average, RAWG, then IGDB's user rating.
- **Length**: [HowLongToBeat](https://howlongtobeat.com) (unofficial — fails soft if it changes).
- **Difficulty**: no public source exists, so it's estimated from genres/tags (souls-like, casual,
  roguelike, …) on a 1–5 scale, and you can override it per game. Tags nudge a genre baseline
  rather than replacing it — they're capped, so a game carrying four "hard" tags can't be pinned at
  5 regardless of what it actually is. Only tags that speak to _challenge_ count: "story rich" and
  "atmospheric" describe a game without saying whether it's hard. A game with nothing to go on shows
  **?** rather than a made-up "Moderate", so an un-enriched library doesn't look like it's been
  assessed when it hasn't. Treat the score as a rough sort key, not a verdict.

A game you own on more than one store is matched by title and kept as a single entry. Games are
matched on a store's own id first, though, so two different games that share a name — DOOM
(1993/2016), Prey (2006/2017) — stay separate as long as each came from a store that has ids. A
pasted list has no ids to go on, so those still match by title alone; any merge made on a title is
listed after the sync, in case one of them was really two different games.

**Where a value came from.** Every game card has an **ⓘ Sources** button. It lists each rating,
length, genre and tag list, play mode list, release date and cover with the source that supplied
it and how long ago that source last answered: "HowLongToBeat, 3 weeks ago, matched by title". A
source that fails or finds nothing on a refresh keeps its old date, so a value that's been kept for
months says so. Merged lists name every source in them ("IGDB + Steam"). A game matched by title to
a differently spelled name shows that name and how alike the two are, in amber, so a wrong match is
easy to spot. Data fetched before sources were tracked says "source unknown" until a refresh
replaces it. **Refresh this game** asks every source about that one game again, straight away, and
says which answered.

**Correcting a fact.** In the same panel, **✎ Correct** fixes a wrong length, release date, genre
or tag list, or play-mode list, and the fix sticks: a refresh never overwrites it, and recommendations,
filters, Stats and the Friends comparison all use it. The panel keeps showing what the sources say
underneath ("Sources say: Action, Co-op — Steam, yesterday"), and **Clear** goes back to the latest
of that, not to whatever it was when you made the correction. A play-mode correction replaces what
the tags imply, so you can mark a game single-player even if a store tags it co-op.

## Setup

Requires Node 20 through 26 — the range the native SQLite driver ships builds for.

```bash
npm install
npm run dev            # server on :3001, UI on http://localhost:5173
```

### Keys (all free)

Enter these in the app under **Settings → API keys** (stored in the local database), or put them in
a `.env` file (`cp .env.example .env`) — the Settings values win when both are set.

1. **Steam** (for your Steam library):
   1. Sign in at [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey). For the
      domain name, anything works — `localhost` is fine. Copy the key → **Steam API key** /
      `STEAM_API_KEY`.
   2. Find your SteamID64 (a 17-digit number) at [steamid.io](https://steamid.io) → **SteamID64** /
      `STEAM_ID`.
   3. In Steam, open your profile → **Edit Profile → Privacy Settings** and set **Game details** to
      **Public**. Otherwise the API can't list your games.
2. **IGDB** (ratings, genres and tags — about five minutes, and you only do it once). IGDB is run
   by Twitch, so you sign in with a Twitch account:
   1. If you don't have a Twitch account, sign up at [twitch.tv](https://www.twitch.tv/). Twitch
      requires **two-factor authentication** before it lets you register an app — turn it on under
      **Settings → Security and Privacy**.
   2. Go to the [Twitch developer console](https://dev.twitch.tv/console/apps) and click
      **Register Your Application**.
   3. Fill it in: **Name** — anything unique, e.g. `whatgamesnext-yourname`. **OAuth Redirect
      URLs** — `http://localhost` (IGDB doesn't use it, but the form requires one). **Category** —
      _Application Integration_. **Client Type** — **Confidential**. Click **Create**.
   4. Click **Manage** on the new app. Copy the **Client ID** → **IGDB Client ID** /
      `IGDB_CLIENT_ID`.
   5. Click **New Secret** and copy it → **IGDB Client Secret** / `IGDB_CLIENT_SECRET`. Twitch only
      shows the secret once; if you lose it, generate a new one (the old one stops working).

   The app logs in to IGDB with these itself and renews its login as needed — there's nothing else
   to do. IGDB is free for non-commercial use under the
   [Twitch Developer Agreement](https://www.twitch.tv/p/legal/developer-agreement/).

3. **Epic (optional)**: `pip install legendary-gl`, then `legendary auth` once. Or skip it and paste
   your titles in Settings → Epic.
4. **RAWG (optional backup — you can skip this)**: a key from
   [rawg.io/apidocs](https://rawg.io/apidocs) → **RAWG API key** / `RAWG_API_KEY`. Only used for
   games IGDB can't answer for. RAWG is frequently down, so don't worry if its site won't load.

### First run

1. Open **Settings**, click **Sync Steam library** (and Epic). It'll offer to enrich whatever it
   brought in.
2. Enrichment fetches ratings, lengths and review scores for every game. Each source is held to
   its own polite pace, but three games are worked at once so the sources are waited on in
   parallel. Steam's store-details endpoint is the slowest lane (about one request every 1.5
   seconds), so expect roughly 40 minutes for 1,500 games that have a Steam id. A progress bar and
   time estimate show while it runs.
   It's resumable: results are saved per game, so an interrupted run picks up where it stopped and
   already-enriched games are skipped. A game whose IGDB lookup failed — wrong credentials, a rate
   limit, an outage — stays pending rather than counting as enriched (RAWG fills in meanwhile if you
   set it up), so the next run retries it on its own. The same goes for a game IGDB can't find when
   you've set up RAWG and RAWG errors. If RAWG stays down, removing its key lets those games finish.
   If a source keeps failing, Settings says so instead of reporting a clean run.
   **Stop enrichment** ends a run after the games in progress; the rest stay queued for next time.
   HowLongToBeat is the flakiest source, so when lengths go missing, **Retry missing lengths** asks
   it again about just those games, without re-asking every other source.
   Already enriched with RAWG before IGDB was added? Click **Refresh game data** once to fetch IGDB
   and Steam data for the whole library. Nothing RAWG already saved is thrown away.
3. Go to **What next?** and pick a mode.

### Continue playing

Open **Continue** to see visible games marked Playing. Recent games come first, followed by
other games in progress and games last played at least 90 days ago. A missing date never puts
a game in Stalled. Use **Play** to launch a Steam game, or **Rate** / **Edit take** to leave a
note for next time.

Steam sync checks the last two weeks of activity. Even a short session can move an untouched
game to Playing. Your manual status choices win. If Steam withholds activity, ownership still
syncs. The date comes from Steam's last-played timestamp when available.

Choose a **Progress** percentage to estimate time left from the main story length. This also
updates recommendations. **Use playtime** clears the estimate. Setting 100% leaves the decision
to mark a game Finished up to you.

### Backup and restore

**Settings → Backup** downloads your statuses, 1–10 ratings, notes, manual progress, shortlist, finish dates, hidden
games, difficulty overrides and your corrections to fetched facts, Never recommend and More/Less like this, plus your own Recommend
presets (JSON only; built-ins ship with the app). Snoozes are left out: they last a few months at
most. Everything else — ratings, lengths, review scores, cover art,
playtime — comes back on its own by re-syncing and re-enriching, so it isn't in the file; games
carrying nothing you wrote are left out entirely. JSON round-trips exactly. CSV holds the same data
for a spreadsheet, quoted properly, so a note with commas or line breaks in it survives the trip.

**Activity history** is recorded from the first time this version opens your library: each sync
records the hours played since the last one (the first sync after that only notes where each
counter stands), and each status or progress change records what it was and what it became.
The **History** tab shows it week by week: what was played (each game's hours labelled by the
syncs either side, "between 3 and 10 Dec", since that's all a lifetime counter can say), started,
finished and abandoned. Stats opens with a **Year in review**: hours, games played and finished,
most played, hours by genre and the longest game you finished, saying plainly when recording only
began partway through the year. Finishes there and on History count by finish date, exactly as the
rest of Stats does. It's in JSON backups, since no sync can rebuild it, and restoring the same
file twice doesn't double it. CSV backups leave it out.

Restoring fills in games you already have and reports any it couldn't place rather than inventing
rows for them — sync first if you're restoring into an empty library. The file wins wherever it has
a value, and anything it has no value for is left as it is, so restoring onto a fresh sync is exact
and a hand-trimmed CSV is safe to paste.

Picking a file only previews it: you see each game it would change, field by field, and nothing is
written until you press **Apply restore**. Before applying, the app records each field it changes,
before and after, in `data/backups/before-restore-<time>-<id>.json` (the last 20 are kept), and
**Undo last restore** reverts exactly those fields. A field you've edited since the restore is left
as you have it, and the undo tells you which. You can also restore one of those files later to undo
an older restore.
The preview includes shortlist games a restored position pushes along, so undo puts the whole order
back. If the library changes between the preview and **Apply** (a sync, an edit in another tab),
nothing is applied and the preview refreshes to show the changes as they now stand.

Restore only takes backup files. A library export (below) is refused, so a friend's file can never
overwrite your statuses or notes, and so is a file with columns a backup doesn't have.

### Play together

Open **Friends** to search your visible games. **Multiplayer** includes co-op, competitive
and local play. **Co-op** looks for explicit cooperative tags. **Online co-op** and **Local
co-op** list only games whose tags say which, and a game tagged plain _Co-op_ appears under
**Co-op** alone: the app never guesses online or local from the platform. You can correct a
game's play modes from its **ⓘ Sources** panel. Games without tags still appear under **All
games**. Check cross-platform support before planning a session.

1. Choose **Save Friends JSON** in Friends or Settings. This file includes visible game titles,
   stores, game IDs, release years and play modes. It omits notes, ratings, status and playtime.
2. Ask your friend for the same file. Choose **Compare a friend’s file** in Friends. Regular
   whatGamesNext library exports in JSON or CSV with store ID columns also work. The file limit
   is 20 MB. Keep backups private.
3. **Confirmed matches** share a Steam or Epic ID. **Possible matches** have a unique matching
   title after normalization and need an edition check. The comparison skips ambiguous matches
   and conflicting store IDs. A title alone cannot resolve conflicting release years. Open
   **Skipped** to see why each one was skipped, with your friend's games it could have been.

Once a file is loaded, **What to play together** ranks two lists the way Play next would:

- **Online, you both own it:** games in both libraries whose tags say they play online.
  Title-only matches are marked _Tentative match_.
- **On one screen, your copy:** games tagged for local or split-screen play that you can play at
  your place, your friend's copy or not. Borrowed shelf discs count; ones still at your friend's
  say _Borrow first_.

Plain Co-op games could be either, so they're in neither list; filter Confirmed matches by Co-op to
find them. The ranking asks the server for your own multiplayer games only: nothing from your
friend's file is sent.

The browser reads the file locally. **Clear comparison** or leave Friends to discard it.
Your library stays unchanged. Play links use only your own Steam game IDs.

### Export your library

**Settings → Export library** is for reading your library somewhere else, not for restoring it.
It has every game you own and haven't hidden (borrowed shelf games are left out, borrowed or not),
with status, hours played, HowLongToBeat length, rating,
your own score, difficulty, release year, genres, tags and shortlist position. The CSV and JSON also
carry each game's Steam appid or Epic id, so two people's files can be matched game by game.

- **Copy for AI** puts a compact Markdown table on the clipboard, with a short header explaining
  each column, to paste into an AI chat and ask what to play next. Tags are cut to eight a game,
  co-op and multiplayer first, to keep it short.
- **Save as CSV** has every tag, for a spreadsheet: put yours next to a friend's to see what you
  both own.

Two checkboxes change it: only games you haven't finished or dropped, and whether to include your
notes. Notes are left out unless you tick the box, since the file is made to be shared. The same
data is at `/api/library-export?format=csv|md|json` (add `notes=1` for notes).

### Demo mode

Want to poke at the UI without any keys? Set `DEMO=1` in `.env` and start the app — the library is
seeded with ~20 sample games.

## Development

```bash
npm test           # server unit/API tests + web component tests (Vitest)
npm run typecheck  # server + web
npm run lint       # ESLint
npm run format     # Prettier
npm run build      # production build; then `npm start` serves UI + API on :3001
```

CI (GitHub Actions) runs typecheck, lint, format check, and tests on every push and PR.

Data lives in `data/games.db` (SQLite). Delete it to start over.

## A note on access

The server binds to `127.0.0.1` — it's reachable only from your own machine. There is no
authentication, and the API can both read and write your stored API keys, so only set
`HOST=0.0.0.0` (to reach the app from a phone or another PC) on a network you trust.

The key fields under **Settings → API keys** are masked, with a **Show** button on each. That's
cover for whoever is stood behind you and nothing more — the API still hands a preview of every key
to anything that can reach the port, so the localhost binding above is what's actually protecting
them. Your SteamID is left visible on purpose: it's the number in your own profile URL.
