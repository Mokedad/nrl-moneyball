# Moneyball: project notes (read this first in a new session)

## What's live
- App: docs/index.html on GitHub Pages (https://mokedad.github.io/nrl-moneyball/). Last pushed commit: 322ba38.
- Local, NOT pushed yet: Ask rewrite (replacement questions, sources under answers), clear-all-players (once, before R1), salary row layout, ASK_URL set to https://raspy-mountain-c302.clupomoke.workers.dev/

## Worker (worker/ask-worker.js, one file, paste into Cloudflare)
- POST: Ask questions via Gemini with Google Search. Secret GEMINI_API_KEY. Var ALLOWED_ORIGIN, optional GEMINI_MODEL (default gemini-3.5-flash-lite, unverified for free tier).
- GET /status: status file for the app (not yet read by the app).
- Scheduled: ONE trigger `*/15 * * * *`. The code decides each run (Sydney time):
  - Tuesday 4pm-7pm: every run.
  - 20 min before to 150 min after a kick-off (from `fixtures`): at least 20 min apart.
  - Otherwise hourly (minute 0).
  - Gemini only when a watched page's text fingerprint changed.
- KV binding name: STATUS. Keys: fixtures (JSON, UTC kick-offs, hand-entered for now), status, changes (last 50), hash:<url>, lastGameRun.
- Vars: WATCH_URLS = https://www.nrl.com/news/topic/injuries/ (set by user in dashboard). Team-lists index URL still to confirm.

## Decisions made
- Background job must not change the user's saved team (it lives in the phone's browser storage; the Worker can't reach it).
- Status values fixed: fit, doubtful, out, suspended, dropped, rested, returning. "out"/"dropped" from non-NRL hosts saved as unconfirmed.
- Don't copy NRL Fantasy or SuperCoach data (prices, scores, averages) into the app; their terms not yet checked. Calculate our own numbers or enter them by hand.
- NRL draw page loads fixtures by script: not usable from the Worker. Team-list and injury pages not linked from it.
- Social posting: undecided. Recommendation: drafts the user approves, never auto-publish. Session has vidIQ tools (Instagram/social publish); connection not checked.
- Daylight saving: Sydney moves to AEST in April; no cron UTC hours to change now (single trigger).

## Open questions for the user
1. Team-lists index URL to add to WATCH_URLS (injuries topic page is the start).
1b. Watcher only sees headlines on the topic page; following article links for detail is a v2 item.
2. Fixture source for kick-off times (or keep manual `fixtures` key).
3. Social posts: drafts you approve (recommended) or other?
4. Check NRL Fantasy and SuperCoach terms before any data use?

## Not yet done
- App reads /status and shows badges and "changed since last visit".
- Gemini free-tier daily limit for the chosen model not confirmed.
- Worker not tested end to end (sandbox cannot reach workers.dev).

## Updates (5 Dec 2026)
- App renamed to Forty20. Domain: forty20.au (www.forty20.au is the main address; forty20.au redirects). GitHub Pages custom domain set in repo settings.
- Home-screen icon is now 40/20 (docs/icon-*.png). Header brand text reads FORTY20.
- Engine tab: every titled section collapses (chevron). 2027 prep and 2026 season views now also show the full All players list with search and filters.
- Bottom nav and Ask bar hide on scroll down and return on scroll up. Horizontal swipes unchanged.
- Ask: a second tap while an answer is pending is ignored. Scroll-hide is paused for a moment after each redraw.
- Worker: hourly Outta Their League breakevens job (stored as be:data, served at /breakevens). Partial SuperCoach estimate (zt:points.sc) beside fantasy points. ALLOWED_ORIGIN must be a single origin (www.forty20.au).
- WATCH_URLS: owner chose to keep extra sites in the list. Non-NRL statuses are saved as confirmed; check /status for odd entries. Fixtures key deleted until the 2027 draw (with kickoff times and type) is available.
- Open: ZeroTackle permission for SuperCoach, 2027 scoring weights, full SuperCoach values (goals, 40/20, errors, penalties), NRL-2027 sheet (Fantasy and SuperCoach tabs) for per-round data, trade mark and ASIC checks, Apple/Google developer accounts after passport.

## SuperCoach data (5 Dec 2026)
- Source: nrlsupercoachstats.com table JSON (`stats.php?year=YYYY&grid_id=list1`, filtered by `Rd`). robots.txt allows all; no terms found. Credited in the app.
- Worker job `runSupercoach` (hourly at minute 30): stores one round per season per run in KV `sc:<year>:r:<rd>`, rebuilds `sc:<year>:summary`, state in `sc:<year>:state`. Re-reads the newest round for 4 days because rounds fill in game by game. 2026 backfills in about a day.
- Category columns are SuperCoach points; counts = points / unit (SC_UNIT). Estimated Fantasy = fitted weights (FAN_FROM_SC), hold-out error about 3 points a game on 2026.
- App: `/supercoach` loads into `SCD`; in SuperCoach mode `applyGame()` swaps price, scores, BE, history; positions and notes stay Fantasy's. Players not on the site keep Fantasy numbers.
- Unknown: whether the site blocks Cloudflare Worker requests. Check `sc:log` in KV and `/supercoach` after deploy.

## Ask rebuild (5 Dec 2026, evening)
- Model: Ask uses `ASK_MODEL` (default `gemini-3.5-flash`, free tier). Background jobs keep `GEMINI_MODEL` (flash-lite).
- Tool calling: search_players, get_players, get_my_team, get_rules (data comes from the app's request), plus google_search when allowed. Free tier: Google Search is not available for 3.5 Flash, so that mode fails and falls through.
- Fallback order: tools+search, tools, tools without thinking, legacy (full list in prompt) with and without search, legacy on flash-lite. The mode that works is kept in KV `ask:mode` for a day. A 429 stops the chain (reply `busy`).
- App sends `context` (team, cash, trades, rules sheet from FORMATS), 6 turns of history. Thumbs up/down POST /feedback, read with GET /feedback (KV `fb:log`, last 300).
- Test set: open www.forty20.au/#asktest (20 questions, uses Ask quota).
- Not done: streaming answers.

## Monetisation decision (5 Dec 2026)
- Forty20 stays free for now. Sponsor plan to be worked out later (weekly feature sponsor, sponsored Forty20 league, tip button). No betting ads.
- Before opening Ask to the public: per-user daily cap (about 3 a day on Flash-Lite), a global daily cap in the Worker, engine answers simple filter questions without AI, Google Cloud budget alert. Optional Season Pass later (bigger model, fair-use cap ~30 a day, A$29-39).
- Cost estimates (unmeasured): ~1.3 US cents per question on Flash-Lite, ~4.5 US cents on the bigger Flash at 2027 prices.

## New season switch (salary caps)
- `SEASON` in docs/index.html: `{year:2027,fantasy:{cap:0},supercoach:{cap:0}}`. Caps are in $k (11950 = $11.95m). 0 = off.
- Once a cap is set and pushed, each saved team is checked once (`T.season`): cap applied, trades reset, notice shown.
- Over the cap: "Fix it for me" removes the fewest players needed (one player who clears the gap if possible, worst $/point first), with Undo. "I'll do it myself" leaves a red banner with a Fix it button until under.
- Fantasy prices come from players.json (manual). SuperCoach check waits until the Worker's SuperCoach data is loaded.

## SuperCoach 2027 starting prices (22 Dec 2026)
- nrlsupercoachstats.com now has the 2027 table: 468 players, each one row with Rd "Totals", Price/StartPrice, club and positions, no games yet.
- The Worker only read rounds 01-27, so it missed these. New `runScPreseason` (inside `runSupercoach`, minute 30): while the new season has no round 1, it reads the "Totals" rows and writes `sc:2027:summary` = 2026 scores and history + 2027 club, positions and starting price (`preseason: true`, `priceYear: 2027`, `year` stays 2026 so the app's Fantasy history is untouched). KV `sc:2027:pre` (rows) and `sc:2027:pre:hash`. Players not in the 2027 game are dropped; players new to SuperCoach have `g: 0`, `isNew: true`. Round 1 replaces the summary as before.
- App: SuperCoach note and Engine banner say "2027 prices, 2026 scores" in preseason; players with no 2026 SuperCoach games use their 2027 price (`sc_new`) instead of the Fantasy price.
- Test: `node worker/tests/supercoach-preseason.test.mjs`.
- Still not hand-copied: prices come from the source, as before.

## App rebuild: closer to the real fantasy apps (22 Dec 2026)
- docs/index.html is rewritten (still one file, no build step). Same four screens, menu and swipe order; every screen is laid out to fit the phone upright and sideways (`fitField` sizes the field).
- SuperCoach mode now uses SuperCoach's own positions, prices, scores, notes and signals. A player with no SuperCoach line shows dashes, never Fantasy numbers (`toSC`). Feed order: Worker, then the last feed this phone saw (`mb-sc-feed`), then `docs/supercoach.json` if one is there (not in the repo on purpose: prices come from the source), else dashes and a Try again button. Names are matched in `scLink` (`SC_ALIAS`); B. Burns, B. Smith, S. Fainu, M. Feagai and S. Su'a have no SuperCoach numbers because the feed line mixes two people or isn't there.
- Opponents: `matchups.json` has `dates2027` (round dates) and `conceded` (points each club gave up to each position in 2026 against normal), both written by engine/build_app_json.py.
- Estimated scores (`est`): (games x average + 2 x position mean) / (games + 2) + 0.44 x conceded (x 1.35 in SuperCoach). On 2026 Fantasy it misses by about 12 points a player a game. Always labelled as an estimate; "How it works" is on the EST tile.
- Drafts: several teams per game. `mb-teams-<game>` is the list, `mb-team-<game>` stays Draft 1 (old saves open), others are `mb-team-<game>-<id>`. A backup link opens as its own draft.
- Ask: ten tiles answered on the phone from the app's own numbers (`ANS`), typed questions go to the Worker as before. If the Worker can't be reached, `local()` answers comparisons, one player and lists. The app sends five-eighth as "5-8" because the Worker splits positions on "/". No Worker change needed.
- Once a season: set `ROUND_NOW`, `SEASON` caps and `FAN_YEAR`.
- Streak pill and daily goal removed; only the pick sounds and the squad-complete card stay.
