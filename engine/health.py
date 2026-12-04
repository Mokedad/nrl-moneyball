"""Health line: injury, the club's return estimate, and the engine's own call.

Sources (all free):
  * the casualty status in the Fantasy feed ("Knee (Round 13)")
  * NRL.com's weekly casualty ward  -> CasualtyWardAdapter (CSV today; the
    nrl.com page parser is locked in trials week, like the team-list one)
  * team lists (engine/team_lists.py) and news (engine/news_feed.py), which
    can clear or change a status between casualty-ward updates

Two rules learned from the 2026 data:
  * A status is STALE once the player has played after the feed's snapshot
    round. In the 2026 file most statuses were from about Round 11 but stayed
    attached all season (Payne Haas "Knee (Round 13)" while playing Round 26).
    Stale statuses are dropped, so nobody gets a SELL for a fit player.
  * First game back after missing 2+ rounds (backtest, 397 returns):
    20% had their minutes cut by a quarter or more, vs 12% in normal games;
    median points were unchanged. So the call is "wait one game", not "avoid".
"""
import csv
import re

RETURN_CUT_RISK = (0.20, 0.12)   # first game back vs normal, minutes down 25%+
LONG_TERM = {"ACL", "Achilles"}


def parse_status(s):
    """'Knee (Round 13)' -> dict. 'FIT' -> None."""
    if not s or s.strip().upper() == "FIT":
        return None
    m = re.match(r"\s*(.*?)\s*\((.*?)\)\s*$", s)
    what, when = (m.group(1), m.group(2)) if m else (s.strip(), "TBC")
    r = re.search(r"Round\s+(\d+)", when, re.I)
    kind = ("suspension" if what.lower().startswith("suspen") else
            "rested" if what.lower().startswith("rest") else "injury")
    return {"what": what, "eta_round": int(r.group(1)) if r else None,
            "eta_text": when, "kind": kind,
            "season": bool(re.search(r"season", when, re.I)) or what in LONG_TERM and not r}


def snapshot_round(statuses):
    """Earliest return round listed, minus one = the round the snapshot was taken."""
    etas = [p["eta_round"] for p in (parse_status(s) for s in statuses) if p and p["eta_round"]]
    return min(etas) - 1 if etas else None


def is_stale(parsed, last_played, snap):
    """The player has played since the snapshot (or since his own return round)."""
    if parsed is None or last_played is None:
        return False
    if parsed["eta_round"] and last_played >= parsed["eta_round"]:
        return True
    return snap is not None and last_played > snap


def health_line(parsed, now_round):
    if parsed is None:
        return {"status": "FIT", "line": "Fit · no club injury listed", "out_rounds": 0}
    w = "Suspended" if parsed["kind"] == "suspension" else "Rested" if parsed["kind"] == "rested" else parsed["what"]
    if parsed["season"]:
        return {"status": "OUT", "line": f"{w} · club says out for the season", "out_rounds": 99}
    if parsed["eta_round"]:
        out = max(0, parsed["eta_round"] - now_round)
        return {"status": "OUT" if out else "RETURNING",
                "line": f"{w} · club estimate: back R{parsed['eta_round']}", "out_rounds": out}
    return {"status": "OUT", "line": f"{w} · no return date yet", "out_rounds": None}


def engine_call(h, p):
    """p: player record (floor_tier, break_even, avg_3g, current_price)."""
    if h["status"] == "FIT":
        return None
    elite = str(p.get("floor_tier", "")).startswith("BLUE")
    if h["status"] == "RETURNING":
        a, b = RETURN_CUT_RISK
        return ("WAIT ONE GAME", f"1 in 5 players lose a quarter of their minutes in game one back "
                                 f"({a:.0%} vs {b:.0%} normally). Points usually hold, so buy after one clean game.")
    out = h["out_rounds"]
    if out == 99:
        return ("SELL", "Out for the season. Free the spot now.")
    if out is None:
        return ("SELL IF YOU NEED THE SPOT", "No return date. Every round he sits, his price can't move and the spot scores 0.")
    if out >= 3:
        return ("SELL", f"Out about {out} rounds. That's {out} zeros or a bench spot tied up.")
    if elite:
        return ("HOLD", f"Out about {out} round{'s' if out != 1 else ''}. Keepers are worth a short wait if your bench covers him.")
    return ("SELL", f"Out about {out} round{'s' if out != 1 else ''} and not a keeper. Use the trade.")


class CasualtyWardAdapter:
    """CSV: player,team,injury,expected_return  (e.g. 'Payne Haas,BRI,Knee,Round 13')."""

    def __init__(self, path):
        self.path = path

    def statuses(self):
        out = {}
        with open(self.path, newline="") as f:
            for row in csv.DictReader(f):
                out[row["player"].strip()] = f"{row['injury'].strip()} ({row['expected_return'].strip()})"
        return out


class NRLComCasualtyAdapter:
    def parse(self, html):
        raise NotImplementedError("Lock this against the real casualty ward page in trials week; "
                                  "until then load it through CasualtyWardAdapter.")
