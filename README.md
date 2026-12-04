# NRL Moneyball Engine

Turns NRL Fantasy match data into floor tiers, trade signals, role alerts and
captaincy picks, every round, without copy-paste.

## Layout
- `engine/moneyball_engine.py` – scoring, Base, 3GA, break-even, cash spread, position-adjusted floor tiers, trade signals (incl. R1 CHEAPIE, PEAK CASH-OUT, FALLEN KEEPER), captaincy floor
- `engine/role_tracker.py` – DROP RISK / ROTATION RISK / PROMOTION from minutes and discipline
- `engine/team_lists.py` – Tuesday 4pm + 1-hour-before team lists, role changes, late mail, Origin/bye depth chart, DPP INCOMING, KICKER BOOST
- `engine/backtest_trade_rules.py` – replays 2026 round by round
- `data/2026/` – 2026 raw feed, lookups, and the engine's output (`players_2027.json`)
- `.github/workflows/team_lists.yml` – runs every 15 min, Feb–Oct

## Run
    python engine/moneyball_engine.py data/2026/raw_2026.csv data/2026/lookups_2026.json data/2026/players_2027.json
    PYTHONPATH=engine python tests/test_team_lists.py
    PYTHONPATH=engine python tests/test_trade_rules.py

## Before Round 1, 2027
1. Lock `NRLComAdapter.parse()` against a real nrl.com match page (trials week).
2. Add `run_team_lists.py` (glue between the schedule and the adapter) and `data/fixtures_2027.json`.
3. Confirm the 2027 trade cap and DPP rounds in `TRADE_RULES` / `DPP_WINDOWS`.


## Added: health, matchups, dual positions, news (Dec 2026)

| Module | What it does | Checked against 2026 |
|---|---|---|
| `engine/health.py` | Health line (injury + club's return estimate) and the engine's call. Drops stale statuses. | 75 of 86 injury statuses in the feed were stale (snapshot ~R11, never cleared) and were forcing SELL on fit players, e.g. Payne Haas. First game back: 20% lose a quarter of their minutes (12% normally); points hold. |
| `engine/position_split.py` | Works out which position a dual-position player actually played each game from his stats, and splits his scoring. | Tells pairs apart: HLF/WFB 92%, CTR/HLF 85%, CTR/EDG 83%, HOK/MID 81%. CTR/WFB (74%) and EDG/MID (70%) are hidden as too close. |
| `engine/matchups.py` | Points each club concedes by position vs the scorer's usual; weekly game cards. A Fantasy edge, not betting odds. | Weak signal: first-half vs second-half r = 0.16. Treat as a tiebreaker. |
| `engine/news_feed.py` | Reads RSS, keeps only late outs, injuries, returns, suspensions, role and position changes; links to the source. | Unit-tested; feed URLs still to be verified (`FEEDS`). |
| `data/2026/fixtures_2026.json` | 2026 draw (from Wikipedia), checked against which clubs played each round: 0 contradictions. | |


## 2027 squads (Dec 2026)
`data/2027/moves_2027.json`: every club's 2027 ins and outs from Zero Tackle (published 4 Dec 2026).
129 moves: 84 to NRL clubs, 45 leaving the NRL (retired, Super League, rugby union, released).
The app moves each player to his 2027 club, tags NEW CLUB, and hides players leaving the NRL from
picks, trades and captaincy. The Manly and Newcastle pages couldn't be read, so their moves come
from the other clubs' lists; confirm those two in preseason.
