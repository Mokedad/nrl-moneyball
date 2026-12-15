# Moneyball worker (Cloudflare)

One Worker, one file: `ask-worker.js`. It does three things:
- POST: answers Ask questions with Gemini (search on).
- GET /status: returns the player status file the app reads.
- Scheduled every 10 minutes: watches the pages in WATCH_URLS. It runs Gemini only when a page has changed and the run falls in a window (Tuesday 4pm to 7pm Sydney every run; 20 minutes before to 150 minutes after a kick-off every 20 minutes; otherwise hourly).

## Setup
1. Create a KV namespace called `moneyball-status` (Workers & Pages, KV, Create). In the worker, Settings, Bindings, add a KV binding named `STATUS` to it.
2. Settings, Variables and Secrets:
   - Secret `GEMINI_API_KEY`
   - Text `ALLOWED_ORIGIN` = `https://mokedad.github.io`
   - Text `WATCH_URLS` = comma-separated NRL page URLs (not chosen yet)
   - Optional text `GEMINI_MODEL`
3. Settings, Triggers, Cron Triggers: add `*/10 * * * *`.
4. Fixtures: in KV, key `fixtures`, value a JSON list of kick-offs in UTC, for example:
   `[{"kickoff":"2027-03-11T08:00:00Z","teams":["WTI","PAR"]}]`
   until a fixture feed is found.
5. Deploy.

Statuses are only changed when Gemini returns a valid status. "out" or "dropped" from a non-NRL host is saved as unconfirmed.

## Feedback log is private (Dec 2026)
`GET /feedback` now needs `?key=` matching the secret `FEEDBACK_KEY` (`wrangler secret put FEEDBACK_KEY`). Without the secret it answers 404 to everyone, because the log holds people's questions.
