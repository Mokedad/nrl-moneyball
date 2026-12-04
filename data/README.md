# Data

The engine reads the 2026 NRL Fantasy feed and lookups from `data/2026/`.
That folder is not in this repo: the feed data belongs to the NRL.
Put your own copies there to run the engine:

- `raw_2026.csv` (feed export), `lookups_2026.json` (positions, prices, injuries)
- `teams_2026.json`, `fixtures_2026.json`, `full_names.json`

Then:

    PYTHONPATH=engine python3 engine/moneyball_engine.py data/2026/raw_2026.csv data/2026/lookups_2026.json data/2026/players_2027.json
    PYTHONPATH=engine python3 engine/build_app_json.py
