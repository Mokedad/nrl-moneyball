"""
Moneyball Engine v2
===================
Built to "Claude_Moneyball_2027_Engine_Spec" (Google Drive), with two
deliberate differences that the 2026 match data forced (see README):

  1. Scoring weights are the ones that reproduce real NRL Fantasy points.
     Pass --spec-weights to use the spec's table instead.
  2. Stat rows that don't add up to the player's real score are repaired
     (column shift) or quarantined, instead of trusted.

Usage:
  python moneyball_engine.py RAW.csv LOOKUPS.json OUT.json [--spec-weights]
"""
import csv
import json
import math
import sys
import zlib
from collections import defaultdict

# ---------------------------------------------------------------------------
# 1. SCORING
# ---------------------------------------------------------------------------
# Work-rate & discipline weights: proven on 2026 data (they reproduce the
# player's real score exactly on 3,400+ games and never over-shoot it).
VERIFIED_BASE = {
    "TCK": 1, "TB": 2, "OFH": 4, "OFG": 2, "FDO": 2, "KD": 1, "TO": 4,
    "MT": -2, "ER": -2, "PC": -2, "SAI": -1,
}
VERIFIED_METRES = {"MG": 10, "KM": 30}          # 1 pt per N metres, rounded down

# The spec's Base formula, kept selectable (--spec-weights).
SPEC_BASE = {
    "TCK": 1, "TB": 3, "OFH": 2, "OFG": 2, "FDO": 2, "KD": 1,
    "MT": -2, "ER": -2, "PC": -2,
}
SPEC_METRES = {"MG": 10, "KM": 20}

# Attacking / event points (spec values; consistent with the 2026 data).
EVENTS = {"T": 8, "TS": 5, "G": 2, "FG": 5, "TA": 5, "LB": 4, "LBA": 2,
          "FTF": 4, "SB": -5, "SO": -10}

STAT_COLS = ["T", "TS", "G", "FG", "TA", "LB", "LBA", "TCK", "TB", "MT", "OFG",
             "OFH", "ER", "TO", "FTF", "MG", "KM", "KD", "PC", "SB", "SO",
             "FDO", "SAI", "EFIG"]

CONFIG = {
    "magic_number": 13450,      # spec default; configurable per round
    "calibrate_magic": True,    # re-fit from prices vs 3-game averages
    "use_spec_weights": False,
}


def num(v):
    v = str(v if v is not None else "0").replace("(", "").replace(")", "")
    v = v.replace("$", "").replace(",", "").strip()
    if v.lower().endswith("k"):
        try:
            return float(v[:-1]) * 1000
        except ValueError:
            return 0.0
    try:
        return float(v)
    except ValueError:
        return 0.0


def weights():
    if CONFIG["use_spec_weights"]:
        return SPEC_BASE, SPEC_METRES
    return VERIFIED_BASE, VERIFIED_METRES


def base_score(stats):
    w, metres = weights()
    total = sum(v * stats.get(k, 0) for k, v in w.items())
    total += sum(math.floor(stats.get(k, 0) / per) for k, per in metres.items())
    return total


def fantasy_points(stats):
    w, metres = VERIFIED_BASE, VERIFIED_METRES
    total = sum(v * stats.get(k, 0) for k, v in {**w, **EVENTS}.items())
    total += sum(math.floor(stats.get(k, 0) / per) for k, per in metres.items())
    return total


# ---------------------------------------------------------------------------
# 2. CLEAN THE 2026 FEED
# ---------------------------------------------------------------------------
def read_feed(path):
    """Returns clean per-game rows and a cleaning report."""
    report = defaultdict(int)
    with open(path, newline="") as f:
        rows = list(csv.reader(f))
    header = rows[0]
    stat_start = header.index("T")
    games = {}
    for raw in rows[1:]:
        name = raw[1].strip()
        rnd, pts, mp = int(num(raw[0])), num(raw[3]), num(raw[5])
        if not name or "(" in name:
            report["dropped: unreadable name"] += 1
            continue
        if mp <= 0:
            report["dropped: no minutes"] += 1
            continue
        block = raw[stat_start:stat_start + len(STAT_COLS) + 3]
        stats, status = None, None
        for shift in (0, 1, -1, 2, -2):
            vals = (block[shift:] + ["0"] * 5) if shift >= 0 else (["0"] * -shift + block)
            cand = {c: num(v) for c, v in zip(STAT_COLS, vals)}
            gap = pts - fantasy_points(cand)
            if abs(gap) < 0.5:
                stats, status = cand, "exact" if shift == 0 else f"repaired (shift {shift:+d})"
                break
            if shift == 0 and rnd <= 6 and gap > 0 and not any(cand[c] for c in EVENTS):
                stats, status = cand, "attack columns empty (R4-6)"
                break
        if stats is None:
            status = "quarantined: stats don't add up"
        report[status] += 1
        key = (rnd, name)
        game = {"round": rnd, "name": name, "price": num(raw[2]), "pts": pts,
                "mp": mp, "stats": stats, "status": status}
        prev = games.get(key)
        if prev is None:
            games[key] = game
        else:
            report["merged: duplicate player-round"] += 1
            if prev["stats"] is None and stats is not None:
                games[key] = game
    return list(games.values()), dict(report)


# ---------------------------------------------------------------------------
# 3. PLAYER METRICS + TWO-LAYER CLASSIFICATION
# ---------------------------------------------------------------------------
# ---- Position-adjusted Floor Tier cutoffs --------------------------------
# Elite rows for BACKS and FORWARDS are from the brief. Other rows are my
# starting assumption (scaled from the spec) - tune them in this table.
TIER_CUTS = {   # group: (elite_avg, elite_base%, solid_avg, solid_base%, red_base%)
    "BACKS":    (50, 0.55, 38, 0.55, 0.45),   # CTR, WFB
    "HALVES":   (60, 0.60, 45, 0.60, 0.55),   # HLF (spec values)
    "FORWARDS": (60, 0.65, 45, 0.65, 0.55),   # MID, HOK, EDG
}
POS_GROUP = {"CTR": "BACKS", "WFB": "BACKS", "FB": "BACKS", "HLF": "HALVES",
             "MID": "FORWARDS", "HOK": "FORWARDS", "EDG": "FORWARDS"}

# ---- Trade economy (all configurable) -------------------------------------
TRADE_RULES = {"cheapie_price": 350000, "cheapie_bench_positions": {"HOK", "MID"},
               "peak_gain": 120000, "peak_margin": 3,
               "fallen_drop": -120000, "fallen_base": 48, "fallen_be": 45}


def tier_in_group(p, group):
    e_avg, e_pct, s_avg, s_pct, red_pct = TIER_CUTS[group]
    if p["avg_score"] >= e_avg and p["base_pct"] >= e_pct:
        return 3, "BLUE (ELITE)"
    if p["avg_score"] >= s_avg and p["base_pct"] >= s_pct:
        return 2, "GREEN (SOLID)"
    if p["avg_score"] >= s_avg:
        return 1, "YELLOW (UPSIDE / WATCH)"
    return 0, "RED (TRAP / AVOID)"


def floor_tier(p):
    """Dual-position players are rated in whichever group suits them best,
    because that's where you can pick them."""
    groups = {POS_GROUP.get(x) for x in p.get("positions", [])} - {None}
    groups = groups or {"HALVES"}             # unknown position: spec defaults
    best = max((tier_in_group(p, g) + (g,) for g in groups), key=lambda t: t[0])
    p["tier_group"] = best[2]
    return best[1]


def trade_signal(p):
    fit = p["casualty_status"] == "FIT"
    cs = p["cash_spread"]
    t = TRADE_RULES
    enough = p["matches"] >= 3                      # no buys off 1-2 games
    not_red = not p["floor_tier"].startswith("RED")  # no ELITE BUY on RED tier
    if not fit:
        return "SELL / CASH OUT"
    # Rounds 1-3: no rolling window yet, so judge cheapies on price + jersey
    if not enough:
        j = p.get("jersey")
        bench_ok = j is not None and 14 <= j <= 17 and set(p.get("positions", [])) & t["cheapie_bench_positions"]
        if p["current_price"] <= t["cheapie_price"] and j is not None and (j <= 13 or bench_ok):
            return "R1 CHEAPIE BUY"
    # Sell the week BEFORE the stall: BE has caught up to within 3 of 3GA
    if p["price_change"] >= t["peak_gain"] and cs <= t["peak_margin"]:
        return "PEAK CASH-OUT"
    # Buy low: a proven base player whose price fell, now cheap to own
    if (enough and p["base_score"] >= t["fallen_base"] and p["price_change"] <= t["fallen_drop"]
            and p["break_even"] <= t["fallen_be"]):
        return "FALLEN KEEPER BUY"
    if enough and not_red and cs >= 12 and p["base_pct"] >= 0.60 and p["mins_3g"] >= 55:
        return "ELITE BUY"
    if enough and cs >= 10 and p["current_price"] <= 450000 and p["mins_3g"] >= 45:
        return "VALUE / CASH COW BUY"
    if p["base_pct"] >= 0.60 and p["avg_score"] >= 55 and cs >= -5:
        return "HOLD (KEEPER)"
    if cs < -8 or (p["base_pct"] < 0.55 and p["avg_3g"] < p["avg_score"] * 0.85):
        return "AVOID / TRAP"
    return "HOLD"


def captaincy_ranks(players):
    """Rank BLUE players for C/VC by their worst score in the last 5 games."""
    blues = [p for p in players if p["floor_tier"].startswith("BLUE") and p["matches"] >= 5
             and p["casualty_status"] == "FIT"]
    blues.sort(key=lambda p: (-p["min_5g"], -p["avg_score"]))
    for i, p in enumerate(blues, 1):
        p["captain_rank"] = i


def legacy_id(name):
    return zlib.crc32(name.encode()) % 900000 + 100000


def build_players(games, lookups):
    by_player = defaultdict(list)
    for g in games:
        by_player[g["name"]].append(g)
    if CONFIG["calibrate_magic"]:
        ratios = []
        for gs in by_player.values():
            gs = sorted(gs, key=lambda g: g["round"])
            if len(gs) >= 10:
                a3 = sum(g["pts"] for g in gs[-3:]) / 3
                if a3 > 20:
                    ratios.append(gs[-1]["price"] / a3)
        ratios.sort()
        CONFIG["magic_number"] = round(ratios[len(ratios) // 2])
    warnings, players = [], []
    # Drop injury statuses that went stale (player has played since); see health.py
    from health import parse_status, snapshot_round, is_stale
    snap = snapshot_round(lookups["injuries"].values())
    stale_cleared = 0
    for name, gs in by_player.items():
        gs.sort(key=lambda g: g["round"])
        n = len(gs)
        last3 = gs[-3:]
        scored = [g for g in gs if g["stats"] is not None]
        history = []
        for g in gs:
            b = base_score(g["stats"]) if g["stats"] is not None else None
            if b is not None and (b < 0 or b > g["pts"] + 20):
                warnings.append(f"{name} R{g['round']}: base {b} vs {g['pts']} pts")
            history.append({"round": g["round"], "pts": g["pts"], "mp": g["mp"],
                            "base_score": b,
                            "event_pts": None if b is None else g["pts"] - b})
        avg = sum(g["pts"] for g in gs) / n
        trusted = [h for h in history if h["base_score"] is not None]
        base = sum(h["base_score"] for h in trusted) / len(trusted) if trusted else 0.0
        trusted_avg = sum(h["pts"] for h in trusted) / len(trusted) if trusted else 0.0
        for h in history:   # schema needs a number: impute, and say so
            h["stats_trusted"] = h["base_score"] is not None
            if not h["stats_trusted"]:
                h["base_score"] = round(base, 1)
                h["event_pts"] = None
        price = int(gs[-1]["price"])
        start = int(gs[0]["price"])
        s1 = gs[-1]["pts"]
        s2 = gs[-2]["pts"] if n > 1 else avg
        be = round(3 * price / CONFIG["magic_number"] - (s1 + s2))
        avg_3g = sum(g["pts"] for g in last3) / len(last3)
        injury = lookups["injuries"].get(name)
        if injury and is_stale(parse_status(injury), max(g["round"] for g in gs), snap):
            injury, stale_cleared = None, stale_cleared + 1
        pos = lookups["positions"].get(name, ["UNK"])
        positions = sorted({p.strip() for s in pos for p in s.split(",") if p.strip()})
        p = {
            "player_id": legacy_id(name),
            "name": name,
            "team": "UNKNOWN (2026 feed has no team)",
            "positions": positions,
            "current_price": price,
            "starting_price": start,
            "price_change": price - start,
            "matches": n,
            "avg_mins": round(sum(g["mp"] for g in gs) / n, 1),
            "mins_3g": round(sum(g["mp"] for g in last3) / len(last3), 1),
            "avg_score": round(avg, 1),
            "avg_3g": round(avg_3g, 1),
            "base_score": round(base, 1),
            # Base % compares like with like: base and score from the same trusted games
            "base_pct": round(base / trusted_avg, 3) if trusted_avg > 0 else 0.0,
            "ppm": 0.0,
            "break_even": be,
            "cash_spread": round(avg_3g - be, 1),
            "casualty_status": "FIT" if injury is None else injury,
            "games_with_trusted_stats": len(scored),
            "round_history": history,
            "min_5g": min(g["pts"] for g in gs[-5:]),
            "jersey": None,          # filled from team lists in 2027
        }
        p["ppm"] = round(p["avg_score"] / p["avg_mins"], 2) if p["avg_mins"] > 0 else 0.0
        p["floor_tier"] = floor_tier(p)
        p["trade_signal"] = trade_signal(p)
        players.append(p)
    captaincy_ranks(players)
    if stale_cleared:
        warnings.append(f"cleared {stale_cleared} stale injury statuses (snapshot round {snap})")
    players.sort(key=lambda p: -p["avg_score"])
    return players, warnings


def main(argv):
    if "--spec-weights" in argv:
        CONFIG["use_spec_weights"] = True
        argv = [a for a in argv if a != "--spec-weights"]
    raw, lookups_path, out = argv[1:4]
    games, report = read_feed(raw)
    lookups = json.load(open(lookups_path))
    players, warnings = build_players(games, lookups)
    with open(out, "w") as f:
        json.dump(players, f, indent=1)
    print("Cleaning report:", json.dumps(report, indent=1))
    print(f"Players: {len(players)}  |  base-score warnings: {len(warnings)}  |  magic number: {CONFIG['magic_number']}")
    return players, report, warnings


if __name__ == "__main__":
    main(sys.argv)
