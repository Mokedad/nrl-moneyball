"""
Coach's Eye layer: micro-numbers inside the 80 minutes, turned into the
symbol + 2 numbers + 1 note shown in the app.

Runs on the per-game rows from moneyball_engine.read_feed(). Rules marked
[2027] need jersey numbers from team lists and do nothing on 2026 data.
"""
from collections import defaultdict
import statistics

RULES = {
    "kick_share": 0.65,          # >= 65% of team kick metres -> Kicking Floor
    "rotation_ppm": 0.80,        # #15/#16 with base PPM >= 0.80 -> scripted rotation
    "bench_trap_mins": 25,       # #14 averaging < 25 mins over 3 -> Bench Trap
    "yardage_floor": 32,         # CTR/WFB: MG/10 + TB*3 + TCK per game
    "trust_eff": 0.85,           # tackle efficiency below 85% ...
    "trust_mins_drop": 0.85,     # ... together with minutes down 15%+
    "nerve_avg": 60,             # proven gun
    "nerve_form": 0.85,          # last-3 avg below 85% of season avg
    "nerve_rate": 0.90,          # but base-per-minute still >= 90% of season
    "rising_mins": 10,           # last-3 minutes >= earlier average + 10
    "rising_max_games": 40,      # "young": under 40 games in our history
}

# 2027 club moves confirmed by published sources (NRL.com signings tracker,
# NRL.com 2027 Round 1 fixture story). Everything else is detected
# automatically when a player's 2027 feed team differs from his 2026 team.
# Superseded by data/2027/moves_2027.json (Zero Tackle 2027 squads, 4 Dec 2026), read in build_app_json.py.
CONFIRMED_2027_MOVES = {
    "S. Drinkwater": "SGI", "P. Sami": "SGI", "K. Koloamatangi": "SGI", "L. Metcalf": "SGI",
    "J. Curran": "PER", "S. Sorensen": "PER", "S. Talakai": "PER",
}


def mean(xs):
    xs = list(xs)
    return sum(xs) / len(xs) if xs else 0.0


def team_kick_share(games, team_of):
    """Share of each player's team kick metres, per round, averaged over his games."""
    team_km = defaultdict(float)
    for g in games:
        t = team_of.get(g["name"])
        if t and g["stats"]:
            team_km[(t, g["round"])] += g["stats"]["KM"]
    share = defaultdict(list)
    for g in games:
        t = team_of.get(g["name"])
        if t and g["stats"] and team_km[(t, g["round"])] > 0:
            share[g["name"]].append(g["stats"]["KM"] / team_km[(t, g["round"])])
    return {n: mean(v) for n, v in share.items()}


def bench_role(jersey, mins_3g, base_ppm):  # [2027]
    if jersey == 14 and mins_3g < RULES["bench_trap_mins"]:
        return "BENCH TRAP"
    if jersey in (15, 16) and base_ppm >= RULES["rotation_ppm"]:
        return "SCRIPTED ROTATION"
    return None


def player_eye(name, gs, positions, kick_share, prior_games=0, team_now=None, team_before=None, start_price=None):
    """gs: this player's games, oldest first. Returns dict of findings."""
    trusted = [g for g in gs if g["stats"]]
    out = {"name": name}
    if not trusted:
        return out
    avg = lambda k: mean(g["stats"][k] for g in trusted)
    out["km"] = avg("KM")
    out["kick_share"] = kick_share.get(name, 0)
    out["yardage"] = mean(g["stats"]["MG"] / 10 + g["stats"]["TB"] * 3 + g["stats"]["TCK"] for g in trusted)
    out["mg"], out["tb"], out["tck"] = avg("MG"), avg("TB"), avg("TCK")
    last3 = trusted[-3:]
    tck, mt = sum(g["stats"]["TCK"] for g in last3), sum(g["stats"]["MT"] for g in last3)
    out["tackle_eff"] = tck / (tck + mt) if tck + mt else 1.0
    out["missed_3g"] = mt
    out["er_pc_3g"] = sum(g["stats"]["ER"] + g["stats"]["PC"] for g in last3)
    # minutes trend
    if len(gs) >= 4:
        early = mean(g["mp"] for g in gs[:-3])
        late = mean(g["mp"] for g in gs[-3:])
        out["mins_early"], out["mins_late"] = early, late
    # base per minute: season vs last 3
    import moneyball_engine as m
    rate = lambda games: (sum(m.base_score(g["stats"]) for g in games) /
                          max(1, sum(g["mp"] for g in games)))
    out["base_rate_season"], out["base_rate_3g"] = rate(trusted), rate(last3)
    out["avg"] = mean(g["pts"] for g in gs)
    out["avg_3g"] = mean(g["pts"] for g in gs[-3:])
    out["games_history"] = prior_games + len(gs)
    out["positions"] = positions
    out["start_price"] = start_price if start_price is not None else gs[0]["price"]
    out["new_club"] = team_now if (team_before and team_now and team_now != team_before) else None
    return out


def coach_call(e):
    """Returns (symbol, n1, n2, note, kind) for the strongest coach's-eye story, or None.
    Order: risk first, then the reasons a floor is real."""
    if not e or "tackle_eff" not in e:
        return None
    R = RULES
    falling = e.get("mins_late") is not None and e["mins_late"] <= R["trust_mins_drop"] * e["mins_early"]
    if e["tackle_eff"] < R["trust_eff"] and falling:
        return ("SIREN", f"{e['tackle_eff']*100:.0f}% TCK", f"{e['mins_late']:.0f} MINS",
                f"Missed {e['missed_3g']:.0f} tackles in his last 3 and his minutes have dropped to "
                f"{e['mins_late']:.0f}. The coach is losing trust.", "trust")
    if e.get("new_club"):
        return ("NEW CLUB", "NEW CLUB", f"{e['avg']:.0f} AVG",
                f"Starts 2027 at a new club. His {e['avg']:.0f} average was earned in a different "
                "system, so give it 3 rounds before you trust it.", "newclub")
    if (e["avg"] >= R["nerve_avg"] and e["avg_3g"] < R["nerve_form"] * e["avg"]
            and e["base_rate_3g"] >= R["nerve_rate"] * e["base_rate_season"]):
        return ("BRICK WALL", f"{e['avg_3g']:.0f} LAST 3", f"{e['avg']:.0f} AVG",
                f"Quiet patch ({e['avg_3g']:.0f} over his last 3), but his work rate per minute "
                "hasn't dropped. Hold your nerve.", "nerve")
    if (e.get("mins_late") is not None and e["mins_late"] >= e["mins_early"] + R["rising_mins"]
            and e["games_history"] < R["rising_max_games"] and e["start_price"] <= 350000):
        return ("ROCKET", f"{e['mins_late']:.0f} MINS", f"+{e['mins_late']-e['mins_early']:.0f} MINS UP",
                f"Minutes up from {e['mins_early']:.0f} to {e['mins_late']:.0f} over his last 3, "
                f"and he started at ${e['start_price']/1000:.0f}k. The coach is backing him.", "rising")
    if set(e["positions"]) & {"HLF", "HOK"} and e["kick_share"] >= R["kick_share"]:
        return ("BRICK WALL", f"{e['km']:.0f}M KICKS", f"{e['kick_share']*100:.0f}% SHARE",
                f"Takes {e['kick_share']*100:.0f}% of his team's kick metres, about "
                f"{e['km']/30:.0f} points a week before he touches the line.", "kick")
    if set(e["positions"]) & {"CTR", "WFB"} and e["yardage"] >= R["yardage_floor"]:
        return ("BRICK WALL", f"{e['mg']:.0f}M RUNS", f"{e['tb']:.1f} BUSTS",
                f"Averages {e['mg']:.0f} run metres and {e['tb']:.1f} tackle busts. "
                "Doesn't need the corner post to score.", "yardage")
    return None
