# Data

`data/2026/` holds the 2026 NRL Fantasy feed export and lookups the engine reads,
plus the files it builds (`players_2027.json`, `players_2027_app.json`,
`position_split_2026.json`, `matchups_*.json`). `fixtures_2026.json` is the 2026 draw.

Rebuild:

    PYTHONPATH=engine python3 engine/moneyball_engine.py data/2026/raw_2026.csv data/2026/lookups_2026.json data/2026/players_2027.json
    PYTHONPATH=engine python3 engine/position_split.py
    PYTHONPATH=engine python3 engine/matchups.py
    PYTHONPATH=engine python3 engine/build_app_json.py
