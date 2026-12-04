"""
Step 4: Team-list ingestion + Role Tracker (jerseys) + Origin/Bye depth chart.

Two snapshots per match, every round from Round 1:
  TUESDAY  - published Tuesday 4pm Sydney time, jerseys 1-22 (17 + reserves)
  FINAL    - 1 hour before kick-off, the run-on 1-17 ("late mail")

Normalised snapshot format (what every source adapter must produce):
  {"round": 1, "match_id": "2027-R1-BRI-SOU", "team": "Broncos",
   "kind": "tuesday" | "final", "captured_at": "2027-03-02T16:05+11:00",
   "kickoff": "2027-03-05T19:50+11:00",
   "players": [{"player_id": 504812, "name": "Reece Walsh", "jersey": 1}, ...]}

Sources:
  * NRLComAdapter  - the live source; runs inside the scheduled job (GitHub
    Actions), which can reach nrl.com. Its page parser must be locked against
    a real captured page on the first run (this workspace can't reach nrl.com).
  * CSVAdapter     - manual fallback: round,team,kind,jersey,player_id,name
"""
import csv
import json
from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

SYD = ZoneInfo("Australia/Sydney")   # handles AEDT -> AEST switch in April

ROLE_BY_JERSEY = {1: "WFB", 2: "WFB", 3: "CTR", 4: "CTR", 5: "WFB", 6: "HLF",
                  7: "HLF", 8: "MID", 9: "HOK", 10: "MID", 11: "EDG", 12: "EDG",
                  13: "MID"}


def slot(jersey):
    if jersey is None:
        return "NOT NAMED"
    if 1 <= jersey <= 13:
        return "STARTER"
    if 14 <= jersey <= 17:
        return "BENCH"
    return "RESERVE"


def field_role(jersey):
    return ROLE_BY_JERSEY.get(jersey, slot(jersey))


# ---------------------------------------------------------------------------
# Scheduling: which captures are due right now?
# ---------------------------------------------------------------------------
def due_jobs(now, fixtures, captured):
    """fixtures: [{"round", "match_id", "kickoff" (ISO)}]; captured: set of
    (match_id, kind). Run this every 15 minutes in season."""
    now = now.astimezone(SYD)
    jobs = []
    for fx in fixtures:
        ko = datetime.fromisoformat(fx["kickoff"]).astimezone(SYD)
        # Tuesday of that round's week, 4pm Sydney (lists name the week's games)
        tuesday = (ko - timedelta(days=(ko.weekday() - 1) % 7)).replace(
            hour=16, minute=0, second=0, microsecond=0)
        if tuesday <= now < ko and (fx["match_id"], "tuesday") not in captured:
            jobs.append((fx["match_id"], "tuesday"))
        if ko - timedelta(minutes=60) <= now < ko and (fx["match_id"], "final") not in captured:
            jobs.append((fx["match_id"], "final"))
    return jobs


# ---------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------
class CSVAdapter:
    def __init__(self, path):
        self.path = path

    def snapshots(self):
        groups = defaultdict(list)
        with open(self.path, newline="") as f:
            for r in csv.DictReader(f):
                key = (int(r["round"]), r["team"], r["kind"])
                groups[key].append({"player_id": int(r["player_id"]), "name": r["name"],
                                    "jersey": int(r["jersey"])})
        return [{"round": k[0], "team": k[1], "kind": k[2], "players": v}
                for k, v in sorted(groups.items())]


class NRLComAdapter:
    """Fetches a match page from nrl.com inside the scheduled job and returns a
    normalised snapshot. parse() is deliberately strict: if the page layout
    isn't what we locked against, it raises instead of guessing, and the job
    logs it so the parser gets fixed the same day."""

    def fetch(self, match_url):
        import urllib.request
        with urllib.request.urlopen(match_url, timeout=20) as resp:
            return resp.read().decode("utf-8")

    def parse(self, html, round_no, kind):
        raise NotImplementedError(
            "Lock this parser against a real nrl.com match page on the first "
            "scheduled run (pre-season trial week), then remove this line.")


# ---------------------------------------------------------------------------
# Role tracker: compare snapshots
# ---------------------------------------------------------------------------
def jersey_map(snapshot, max_jersey):
    return {p["player_id"]: p for p in snapshot["players"] if p["jersey"] <= max_jersey}


def role_events(prev_final, tuesday, final=None):
    """prev_final: last round's final 1-17 for this team (or None in Round 1).
    tuesday: this round's 1-22.  final: this round's final 1-17 (late mail)."""
    events = []
    now = jersey_map(final or tuesday, 17 if final else 22)
    before = jersey_map(prev_final, 17) if prev_final else {}
    for pid, p in now.items():
        j, old = p["jersey"], before.get(pid, {}).get("jersey")
        s_new, s_old = slot(j), slot(old)
        if old is None and s_new in ("STARTER", "BENCH"):
            events.append(("IN TO 17", p["name"], f"named {j}"))
        elif s_old in ("BENCH", "RESERVE") and s_new == "STARTER":
            events.append(("PROMOTED TO START", p["name"], f"{old} -> {j}"))
        elif s_old == "STARTER" and s_new == "BENCH":
            events.append(("DEMOTED TO BENCH", p["name"], f"{old} -> {j}"))
        elif s_old == "STARTER" and s_new == "STARTER" and field_role(old) != field_role(j):
            events.append(("POSITION CHANGE", p["name"],
                           f"{field_role(old)} -> {field_role(j)} (#{old} -> #{j})"))
        elif s_new == "RESERVE" and s_old in ("STARTER", "BENCH"):
            events.append(("DROPPED TO RESERVES", p["name"], f"{old} -> {j}"))
    for pid, p in before.items():
        if pid not in now:
            events.append(("DROPPED / OUT", p["name"], f"was {p['jersey']}"))
    if final:
        t17 = jersey_map(tuesday, 17)
        t22 = jersey_map(tuesday, 22)
        for pid, p in jersey_map(final, 17).items():
            tj = t22.get(pid, {}).get("jersey")
            if pid not in t17:
                events.append(("LATE MAIL: IN", p["name"],
                               f"{'reserve ' + str(tj) if tj else 'not in Tuesday list'} -> {p['jersey']}"))
            elif tj != p["jersey"]:
                events.append(("LATE MAIL: JERSEY SWAP", p["name"], f"{tj} -> {p['jersey']}"))
        for pid, p in t17.items():
            if pid not in jersey_map(final, 17):
                events.append(("LATE MAIL: OUT", p["name"], f"was {p['jersey']}"))
    return events


# ---------------------------------------------------------------------------
# Origin / bye depth chart: who fills a regular's spot, and for how long
# ---------------------------------------------------------------------------
def depth_chart(final_history, minutes_3g, regular_games=3):
    """final_history: this team's final snapshots, oldest first.
    minutes_3g: {player_id: 3-game minutes} from the engine.
    A 'regular' started the same jersey in each of the last `regular_games`
    rounds. If he's missing this round, whoever wears his jersey gets an
    OPPORTUNITY alert with the regular's minutes as the expected workload."""
    if len(final_history) <= regular_games:
        return []
    *past, latest = final_history
    recent = past[-regular_games:]
    holders = [{p["jersey"]: p for p in s["players"]} for s in recent]
    now_by_jersey = {p["jersey"]: p for p in latest["players"]}
    now_ids = {p["player_id"] for p in latest["players"]}
    out = []
    for j in range(1, 14):
        ids = {h.get(j, {}).get("player_id") for h in holders}
        if len(ids) == 1 and None not in ids:
            reg_id = ids.pop()
            regular = holders[-1][j]
            if reg_id not in now_ids and j in now_by_jersey:
                sub = now_by_jersey[j]
                out.append({"jersey": j, "role": field_role(j),
                            "regular": regular["name"], "replacement": sub["name"],
                            "replacement_id": sub["player_id"],
                            "expected_minutes": minutes_3g.get(reg_id),
                            "alert": "OPPORTUNITY"})
    return out


def merge_roles(players, latest_jerseys, events_by_player, opportunities):
    """Adds role fields to the engine's player records (players_2027.json)."""
    opp = {o["replacement_id"]: o for o in opportunities}
    for p in players:
        j = latest_jerseys.get(p["player_id"])
        p["jersey"] = j
        p["role_slot"] = slot(j)
        p["role_events"] = events_by_player.get(p["name"], [])
        if p["player_id"] in opp:
            p["opportunity"] = opp[p["player_id"]]
    return players


# ---------------------------------------------------------------------------
# DPP INCOMING: starts at a new position ahead of the Dual-Position windows
# ---------------------------------------------------------------------------
DPP_WINDOWS = (7, 14, 21)      # configurable; Round 1 positions come pre-season


def dpp_watch(starts, listed_positions, current_round, min_starts=3):
    """starts: {player_id: [(round, jersey), ...]} from final team lists.
    listed_positions: {player_id: ["CTR", ...]} as the game currently lists.
    Flags a player with 3+ starts at a position the game doesn't list yet,
    naming the next DPP window."""
    upcoming = [w for w in DPP_WINDOWS if w > current_round]
    if not upcoming:
        return []
    out = []
    for pid, rows in starts.items():
        counts = defaultdict(int)
        for rnd, j in rows:
            if 1 <= j <= 13:
                counts[field_role(j)] += 1
        for pos, n in counts.items():
            if n >= min_starts and pos not in listed_positions.get(pid, []):
                out.append({"player_id": pid, "new_position": pos, "starts": n,
                            "next_window": upcoming[0], "alert": "DPP INCOMING"})
    return out


# ---------------------------------------------------------------------------
# KICKER BOOST: backup goal-kicker named when the primary is out
# ---------------------------------------------------------------------------
def infer_kickers(goal_rows, last_n=3):
    """goal_rows: [(team, round, player_id, goals)] from the 2027 feed.
    Primary = most goals over the team's last 3 rounds; backup = next most over
    the season. Override by hand in kickers.json when you know better."""
    by_team = defaultdict(list)
    for team, rnd, pid, goals in goal_rows:
        by_team[team].append((rnd, pid, goals))
    kickers = {}
    for team, rows in by_team.items():
        rounds = sorted({r for r, _, _ in rows})[-last_n:]
        recent, season = defaultdict(int), defaultdict(int)
        for r, pid, gl in rows:
            season[pid] += gl
            if r in rounds:
                recent[pid] += gl
        if not recent:
            continue
        primary = max(recent, key=recent.get)
        rest = [p for p in sorted(season, key=season.get, reverse=True) if p != primary and season[p] > 0]
        kickers[team] = {"primary": primary, "backup": rest[0] if rest else None}
    return kickers


def kicker_boost(snapshot, kickers, boost=8):
    k = kickers.get(snapshot["team"])
    if not k or not k.get("backup"):
        return None
    named = {p["player_id"]: p for p in snapshot["players"] if p["jersey"] <= 17}
    if k["primary"] not in named and k["backup"] in named:
        b = named[k["backup"]]
        return {"player_id": b["player_id"], "name": b["name"], "team": snapshot["team"],
                "alert": f"KICKER BOOST (+{boost} PPG)"}
    return None
