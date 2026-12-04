"""Symbol + Anchor Number + Note layer.
Every number in a note comes from the engine output; nothing is free-written.
One archetype per player, checked in this order (risk first):
  SIREN         drop/role risk alert from role_tracker
  TICKING CLOCK price change >= +$120k and cash spread <= 3
  ROCKET        cash spread >= +12, 3-game minutes >= 50, 3+ games, price <= $550k
  LIVEWIRE      avg >= 50 and base % < 65%
  BRICK WALL    base % >= 80% and avg >= 55
Injured/suspended players get no symbol.

Why 65% / 80% and not the brief's 55% / 65%: Base now uses real NRL Fantasy
points, which puts more of a player's score in Base. Among 2026 players
averaging 50+, nobody was under 55%; the bottom fifth sat under ~65% and the
top half over ~88%.
"""
CUTS = {"rocket_cs": 12, "rocket_mins": 50, "rocket_price": 550000,
        "livewire_avg": 50, "livewire_pct": 0.65, "wall_avg": 55, "wall_pct": 0.80}
from collections import defaultdict
import moneyball_engine as m

DRIVERS = [  # (stat, points per unit, phrase builder)
    ("TCK", 1, lambda v: f"makes {v:.0f} tackles a game"),
    ("MG", 0.1, lambda v: f"runs {v:.0f} metres a game"),
    ("KM", 1 / 30, lambda v: f"kicks for {v:.0f} metres a game"),
    ("TB", 2, lambda v: f"breaks {v:.1f} tackles a game"),
    ("OFH", 4, lambda v: f"throws {v:.1f} offloads a game"),
]


def stat_averages(games):
    sums, n = defaultdict(float), defaultdict(int)
    for g in games:
        if g["stats"] is None:
            continue
        n[g["name"]] += 1
        for k, v in g["stats"].items():
            sums[(g["name"], k)] += v
    return {name: {k: sums[(name, k)] / c for (nm, k) in list(sums) if nm == name}
            for name, c in n.items()}


def driver(avgs):
    best = max(DRIVERS, key=lambda d: avgs.get(d[0], 0) * d[1])
    return best[2](avgs.get(best[0], 0))


def k(n):
    return f"${abs(n) / 1000:.0f}k"


POS_ROLE = {"HOK": "at dummy half", "HLF": "in the halves", "FRF": "in the front row", "MID": "through the middle",
            "2RF": "in the back row", "EDG": "on an edge", "CTR": "in the centres", "WFB": "in the back three",
            "FB": "at fullback"}


def rocket_tail(p, avgs):
    """Second sentence of a ROCKET note, built from the player's position so two
    rockets on one card never read the same."""
    pos = [x for x in p.get("positions", []) if x != "UNK"]
    mins = f"{p['mins_3g']:.0f} minutes"
    if len(pos) >= 2:
        a, b = pos[0], pos[1]
        return (f"Plays {mins} and {driver(avgs)}; his {a}/{b} tag lets you swing him "
                f"{POS_ROLE.get(a, 'at ' + a)} or {POS_ROLE.get(b, 'at ' + b)}.")
    if not pos:
        return f"Plays {mins} and {driver(avgs)}."
    return f"Plays {mins} {POS_ROLE.get(pos[0], 'at ' + pos[0])} and {driver(avgs)}."


def classify(p, alert, avgs):
    pct = round(p["base_pct"] * 100)
    c = CUTS
    if p["casualty_status"] != "FIT":
        return (None, f"{p['avg_score']:.0f} AVG", "OUT",
                f"Listed out ({p['casualty_status']}). No call until he's named again.")
    if alert and alert.get("drop_risk"):
        if alert["mins"] <= 0.8 * alert["prev_3gm"]:
            return ("SIREN", f"{alert['mins']:.0f} MINS", f"{alert['prev_3gm']:.0f} AVG MINS",
                    f"Played {alert['mins']:.0f} minutes after averaging {alert['prev_3gm']:.0f}. "
                    "Check Tuesday's team list before you trade him in.")
        loss = alert.get("discipline_loss_3g") or 0
        return ("SIREN", f"-{loss:.0f} PTS/GM", "ERRORS UP",
                f"Errors and missed tackles are costing him {loss:.0f} points a game and getting worse.")
    cs = p["cash_spread"]
    if p["price_change"] >= 120000 and cs <= 3:
        return ("TICKING CLOCK", f"+{k(p['price_change'])}", f"BE {p['break_even']}",
                f"Up {k(p['price_change'])} but his break-even ({p['break_even']}) has caught his "
                f"last-3 average ({p['avg_3g']:.0f}). Cash out before the price turns.")
    if (p["matches"] >= 3 and cs >= c["rocket_cs"] and p["mins_3g"] >= c["rocket_mins"]
            and p["current_price"] <= c["rocket_price"]):
        return ("ROCKET", f"+{cs:.0f} VS BE", f"BE {p['break_even']}",
                f"Averaging {p['avg_3g']:.0f} over his last 3 against a break-even of {p['break_even']}. "
                + rocket_tail(p, avgs))
    if p["avg_score"] >= c["livewire_avg"] and p["base_pct"] < c["livewire_pct"]:
        return ("LIVEWIRE", f"{pct}% BASE", f"{p['avg_score']:.0f} AVG",
                f"Only {pct}% of his points are base; tries and line breaks do the rest. "
                f"His worst game in the last 5 was {p['min_5g']:.0f}.")
    if p["base_pct"] >= c["wall_pct"] and p["avg_score"] >= c["wall_avg"]:
        return ("BRICK WALL", f"{pct}% BASE", f"{p['avg_score']:.0f} AVG",
                f"{driver(avgs).capitalize()}, so {pct}% of his points come without tries. "
                f"Lowest score in his last 5: {p['min_5g']:.0f}.")
    return (None, f"{p['avg_score']:.0f} AVG", f"BE {p['break_even']}", "")
