"""Replay 2026 round by round: did each coach's-eye call come true?"""
import json, sys
from collections import defaultdict
import moneyball_engine as m, coach_eye as ce

games, _ = m.read_feed(sys.argv[1])
team_of = json.load(open(sys.argv[2]))
pos = json.load(open(sys.argv[3]))["positions"]
share = ce.team_kick_share(games, team_of)
by = defaultdict(list)
for g in games:
    by[g["name"]].append(g)
res = defaultdict(lambda: [0, 0])
base = defaultdict(lambda: [0, 0])
for name, gs in by.items():
    gs.sort(key=lambda g: g["round"])
    ps = sorted({x.strip() for s in pos.get(name, []) for x in s.split(",")})
    for i in range(4, len(gs) - 3):
        hist, fut = gs[: i + 1], gs[i + 1: i + 4]
        e = ce.player_eye(name, hist, ps, share)
        call = ce.coach_call(e)
        kind = call[4] if call else None
        fa = sum(g["pts"] for g in fut) / 3
        fm = sum(g["mp"] for g in fut) / 3
        gone = fut[0]["round"] > hist[-1]["round"] + 3
        if kind == "trust":
            res["trust"][0] += 1; res["trust"][1] += gone or fm <= 0.85 * e["mins_early"]
        if kind == "nerve":
            res["nerve"][0] += 1; res["nerve"][1] += fa >= 0.95 * e["avg"]
        if kind == "rising":
            res["rising"][0] += 1; res["rising"][1] += (not gone) and fm >= e["mins_early"] + 5
        # baselines
        if e.get("mins_late") is not None:
            base["any player: mins fell 15%+ next 3"][0] += 1
            base["any player: mins fell 15%+ next 3"][1] += gone or fm <= 0.85 * e["mins_early"]
        if e["avg"] >= 60 and e["avg_3g"] < 0.85 * e["avg"] and kind != "nerve":
            base["guns in a dip, work rate also down: bounced back"][0] += 1
            base["guns in a dip, work rate also down: bounced back"][1] += fa >= 0.95 * e["avg"]
for k, (n, h) in list(res.items()) + list(base.items()):
    print(f"{k}: {n} calls, came true {h/n:.0%}" if n else f"{k}: no calls")
