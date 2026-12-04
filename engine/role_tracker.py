"""
Role Tracker module: Drop-Risk, Rotation-Risk and Promotion alerts.
Runs on the per-game rows that moneyball_engine.read_feed() produces.

2026 backtest version: statistical signals only (no jerseys/teams in the feed).
Definitions (from the brief):
  DROP RISK      latest minutes >= 20% below the previous 3 games' minutes,
                 OR 3-game discipline loss 2*(MT+ER+PC) >= 10 pts/game together
                 with falling minutes or rising errors (last 3 games' errors
                 >= previous 3 games' errors + 2)
  ROTATION RISK  std dev of the last 3 games' minutes > 15
  PROMOTION      latest minutes >= previous 3 games' minutes + 15
                 AND base points per minute (last 3 trusted games) >= 0.75
"Previous 3 games" excludes the latest game, so a sudden change isn't
watered down by itself.
"""
import statistics
from collections import defaultdict

import moneyball_engine as eng


def discipline_loss(stats):
    return 2 * (stats.get("MT", 0) + stats.get("ER", 0) + stats.get("PC", 0))


def alerts_for(history):
    """history: one player's games so far, oldest first. Returns alerts dict."""
    if len(history) < 4:
        return None
    latest, prev3 = history[-1], history[-4:-1]
    prev_mins = sum(g["mp"] for g in prev3) / 3
    last3_mins = [g["mp"] for g in history[-3:]]
    trusted = [g for g in history if g["stats"] is not None][-3:]
    out = {"round": latest["round"], "mins": latest["mp"], "prev_3gm": round(prev_mins, 1),
           "mins_sd": round(statistics.pstdev(last3_mins), 1), "reasons": []}
    if len(trusted) == 3:
        loss = sum(discipline_loss(g["stats"]) for g in trusted) / 3
        base = sum(eng.base_score(g["stats"]) for g in trusted)
        mins = sum(g["mp"] for g in trusted)
        out["discipline_loss_3g"] = round(loss, 1)
        out["base_ppm_3g"] = round(base / mins, 2) if mins else 0.0
    else:
        loss, out["base_ppm_3g"] = None, None
    drop = []
    mins_falling = prev_mins > 0 and latest["mp"] <= 0.8 * prev_mins
    trusted6 = [g for g in history if g["stats"] is not None][-6:]
    errors_rising = (len(trusted6) == 6 and
                     sum(g["stats"].get("ER", 0) for g in trusted6[3:]) >=
                     sum(g["stats"].get("ER", 0) for g in trusted6[:3]) + 2)
    out["errors_rising"] = errors_rising
    if mins_falling:
        drop.append(f"minutes {latest['mp']:.0f} vs {prev_mins:.0f} avg")
    # Discipline alone didn't predict anything in 2026 (18% = no-alert rate),
    # so it only counts alongside falling minutes or a rising error trend.
    if loss is not None and loss >= 10 and (mins_falling or errors_rising):
        drop.append(f"discipline costing {loss:.1f} pts/game"
                    + (" with errors rising" if errors_rising else ""))
    out["drop_risk"] = bool(drop)
    out["rotation_risk"] = out["mins_sd"] > 15
    out["promotion"] = (latest["mp"] >= prev_mins + 15
                        and (out["base_ppm_3g"] or 0) >= 0.75)
    out["reasons"] = drop
    return out


def run(games):
    """Returns {player: [alerts per round]} computed as-of each round."""
    by_player = defaultdict(list)
    for g in sorted(games, key=lambda g: g["round"]):
        by_player[g["name"]].append(g)
    timeline = {}
    for name, gs in by_player.items():
        rows = []
        for i in range(len(gs)):
            a = alerts_for(gs[: i + 1])
            if a:
                rows.append(a)
        timeline[name] = rows
    return timeline, by_player


def backtest(timeline, by_player, last_round=26):
    """Did the alert come true in the player's NEXT appearance window?
    Drop came true = next game's minutes fell 20%+ below prev 3GM,
                     or he didn't play again within 3 rounds.
    Promotion came true = next game kept minutes >= prev 3GM + 10."""
    res = {"drop": [0, 0], "no_alert": [0, 0], "promo": [0, 0]}
    for name, rows in timeline.items():
        gs = by_player[name]
        rounds = [g["round"] for g in gs]
        for a in rows:
            r = a["round"]
            if r > last_round - 3:
                continue
            i = rounds.index(r)
            nxt = gs[i + 1] if i + 1 < len(gs) else None
            gone = nxt is None or nxt["round"] > r + 3
            fell = gone or nxt["mp"] <= 0.8 * a["prev_3gm"]
            key = "drop" if a["drop_risk"] else "no_alert"
            res[key][0] += 1
            res[key][1] += fell
            if a["promotion"]:
                res["promo"][0] += 1
                res["promo"][1] += (not gone) and nxt["mp"] >= a["prev_3gm"] + 10
    return {k: {"alerts": n, "came_true": hit, "rate": round(hit / n, 3) if n else None}
            for k, (n, hit) in res.items()}
