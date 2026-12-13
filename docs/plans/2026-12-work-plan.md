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

| #   | Phase                    | Session                       | Status |
| --- | ------------------------ | ----------------------------- | ------ |
| 1   | 1 — Reliability          | Data safety (backup vs share) | todo   |
| 2   | 1 — Reliability          | Scoring correctness           | todo   |
| 3   | 1 — Reliability          | Time-budget modes             | todo   |
| 4   | 1 — Reliability          | Enrichment polish             | todo   |
| 5   | 2 — Recommendations      | Recommendation feedback       | todo   |
| 6   | 2 — Recommendations      | Moods + saved presets         | todo   |
| 7   | 3 — Continue playing     | Continue-playing dashboard    | todo   |
| 8   | 4 — Social discovery     | Co-op + library comparison    | todo   |
| 9+  | 5–7 — Expansion / review | Re-plan when we get here      | later  |

## Decisions made

- **Time budget means both things**, as explicit modes (session 3): _Play for_ (time available
  right now), _Finish within_ (complete a game within N hours) and _Start something new_ (happy to
  commit to something long).

## Open questions (answers change phases 4–7)

1. **Audience:** a personal tool, an open-source tool for other gamers, or something to
   commercialize eventually?
2. **Steam Deck:** is it a main device? If so, move Deck compatibility up from phase 5.
3. **AI in the app:** integrate optional AI recommendations directly, building on _Copy for AI_?
4. **Local and private:** keep everything local? This decides how friend comparison, mobile/PWA and
   sharing work.

---

## Session details

### 1. Data safety — backup vs shared export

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

### 8. Co-op and library comparison

Co-op/multiplayer filtering from the tags already stored. Then load a friend's _library export_ to
find shared games without importing their data. Needs stable game identifiers in the export (session
1 is a good moment to add them) and careful handling of ambiguous title matches.

### 9+. Later phases (re-plan before starting)

- **5 — Library expansion:** tracker imports, Steam Deck compatibility, metadata correction and
  confidence (show sources, last refresh, allow corrections).
- **6 — Long-term engagement:** activity snapshots (needed because cumulative playtime can't
  rebuild the past), history and annual review, on-launch weekly recap, achievements as supporting
  evidence.
- **7 — Optional:** wishlist / "buy or play" comparison, PWA, multiple profiles.

---

## Session notes

_Each session adds a short entry here: what landed, what surprised it, and anything the next one
needs._
