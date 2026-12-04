"""Club-v-club Fantasy matchup rating. A Fantasy edge, not betting odds.

For every club and position we measure how many MORE (or fewer) points
opponents score against that club than they usually do:
    delta = player's points in the game - his own season average
averaged over every opposing player at that position, then shrunk toward 0
(SHRINK games of "nothing special" are mixed in) so small samples don't shout.

A player's matchup this week = the delta his opponent concedes at his position.
backtest() checks whether the first half of the season's deltas predict the
second half's, so we know how much weight the number deserves.

Run:  PYTHONPATH=engine python3 engine/matchups.py
"""
import json
from collections import defaultdict
from statistics import mean

from moneyball_engine import read_feed

NICK = {"BRI": "Broncos", "CAN": "Raiders", "CBY": "Bulldogs", "CRO": "Sharks", "DOL": "Dolphins",
        "GLD": "Titans", "MAN": "Sea Eagles", "MEL": "Storm", "NEW": "Knights", "NQL": "Cowboys",
        "PAR": "Eels", "PEN": "Panthers", "SGI": "Dragons", "SOU": "Rabbitohs", "SYD": "Roosters",
        "NZL": "Warriors", "WTI": "Tigers", "PER": "Bears"}
POS_NAME = {"HLF": "halves", "CTR": "centres", "WFB": "outside backs", "EDG": "edges",
            "MID": "middles", "HOK": "hooker"}
SHRINK = 15
MIN_MINS = 40
STRONG = 4.0   # points; a matchup this big gets a call-out


def opponents(fixtures):
    opp = {}
    for r, games in fixtures.items():
        for a, b in games:
            opp[(int(r), a)] = b
            opp[(int(r), b)] = a
    return opp


def conceded(games, team_of, pos_of, opp, rounds=None):
    season = defaultdict(list)
    for g in games:
        season[g["name"]].append(g["pts"])
    avg = {n: mean(v) for n, v in season.items() if len(v) >= 3}
    cell = defaultdict(list)
    for g in games:
        if rounds is not None and g["round"] not in rounds:
            continue
        n = g["name"]
        t, pos = team_of.get(n), pos_of.get(n)
        o = opp.get((g["round"], t))
        if not (t and pos and o and n in avg) or g["mp"] < MIN_MINS:
            continue
        cell[(o, pos)].append(g["pts"] - avg[n])
    return {k: {"delta": round(sum(v) / (len(v) + SHRINK), 1), "n": len(v)} for k, v in cell.items()}


def backtest(games, team_of, pos_of, opp):
    first = conceded(games, team_of, pos_of, opp, rounds=set(range(1, 14)))
    second = conceded(games, team_of, pos_of, opp, rounds=set(range(14, 28)))
    pairs = [(first[k]["delta"], second[k]["delta"]) for k in first if k in second]
    xs, ys = zip(*pairs)
    mx, my = mean(xs), mean(ys)
    cov = sum((x - mx) * (y - my) for x, y in pairs)
    r = cov / ((sum((x - mx) ** 2 for x in xs) * sum((y - my) ** 2 for y in ys)) ** 0.5)
    strong = [(x, y) for x, y in pairs if abs(x) >= STRONG]
    same_sign = mean((x > 0) == (y > 0) for x, y in strong) if strong else 0
    return {"cells": len(pairs), "r_first_vs_second_half": round(r, 2),
            "strong_cells": len(strong), "strong_same_direction": round(same_sign, 2)}


def game_card(home, away, table):
    """Biggest Fantasy edges each way for one game."""
    edges = []
    for att, dfn in ((home, away), (away, home)):
        for pos in POS_NAME:
            c = table.get((dfn, pos))
            if c:
                edges.append({"club": att, "vs": dfn, "pos": pos, "delta": c["delta"]})
    edges.sort(key=lambda e: -e["delta"])
    top = [e for e in edges if e["delta"] >= 2][:2]
    lines = [f"{NICK[e['club']]} {POS_NAME[e['pos']]} +{e['delta']:.0f} vs {NICK[e['vs']]}" for e in top]
    worst = min(edges, key=lambda e: e["delta"]) if edges else None
    if worst and worst["delta"] <= -2:
        lines.append(f"{NICK[worst['club']]} {POS_NAME[worst['pos']]} {worst['delta']:.0f} vs {NICK[worst['vs']]}")
    return {"home": home, "away": away, "title": f"{NICK[home]} v {NICK[away]}", "edges": lines}


def player_matchup(name, team, pos, rnd, opp, table):
    o = opp.get((rnd, team))
    c = table.get((o, pos)) if o else None
    if not c:
        return None
    d = c["delta"]
    r = round(d)
    word = "GOOD" if r >= STRONG else "TOUGH" if r <= -STRONG else "EVEN"
    return {"vs": o, "delta": d, "word": word,
            "text": f"{NICK[o]} concede {r:+d} pts a game to {POS_NAME[pos]} vs their usual"}


def load():
    games, _ = read_feed("data/2026/raw_2026.csv")
    fixtures = json.load(open("data/2026/fixtures_2026.json"))
    team_of = {("Terrel. May" if k == "Terrell May" else k): v
               for k, v in json.load(open("data/2026/teams_2026.json")).items()}
    lk = json.load(open("data/2026/lookups_2026.json"))["positions"]
    split = json.load(open("data/2026/position_split_2026.json"))
    pos_of = {}
    for n, v in lk.items():
        ps = [x.strip() for p in v for x in p.split(",") if x.strip() != "UNK"]
        if not ps:
            continue
        s = split.get(n)
        if s and s["shown"]:   # dual player: use the position he actually played most
            ps = sorted(s["positions"], key=lambda p: -s["split"][p].get("games", 0))
        pos_of[n] = ps[0]
    return games, fixtures, team_of, pos_of, opponents(fixtures)


if __name__ == "__main__":
    games, fixtures, team_of, pos_of, opp = load()
    table = conceded(games, team_of, pos_of, opp)
    print("backtest:", backtest(games, team_of, pos_of, opp))
    out = {f"{k[0]}|{k[1]}": v for k, v in table.items()}
    json.dump(out, open("data/2026/matchups_2026.json", "w"))
    worst = sorted(table.items(), key=lambda kv: -kv[1]["delta"])[:8]
    print("softest club/position:")
    for (club, pos), v in worst:
        print(f"  {NICK[club]:10s} concede {v['delta']:+.1f} to {POS_NAME[pos]} (n={v['n']})")
    print("R27 cards:")
    for a, b in fixtures["27"]:
        c = game_card(a, b, table)
        print(" ", c["title"], "|", " · ".join(c["edges"]))
