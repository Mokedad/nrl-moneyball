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
