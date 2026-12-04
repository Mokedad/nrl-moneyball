"""Tests with made-up players (no real team data available in this workspace)."""
from datetime import datetime
from team_lists import role_events, depth_chart, due_jobs, dpp_watch, infer_kickers, kicker_boost, SYD

def snap(rnd, kind, pairs):
    return {"round": rnd, "team": "TEST", "kind": kind,
            "players": [{"player_id": i, "name": n, "jersey": j} for i, n, j in pairs]}

base = [(i, f"P{i}", i) for i in range(1, 18)]                 # P1..P17 in own jerseys
r1 = snap(1, "final", base)
# Round 2 Tuesday: P14 promoted to start at 6, P6 to bench, P3 moves 3 -> 12,
# P12 dropped to reserves (19), new player P30 named at 17, P17 out
tue = snap(2, "tuesday", [(1,"P1",1),(2,"P2",2),(4,"P4",4),(5,"P5",5),(14,"P14",6),(7,"P7",7),
    (8,"P8",8),(9,"P9",9),(10,"P10",10),(11,"P11",11),(3,"P3",12),(13,"P13",13),
    (6,"P6",14),(15,"P15",15),(16,"P16",16),(30,"P30",17),(12,"P12",19),(31,"P31",18)])
# Final: P31 (reserve 18) comes in at 3? no - late mail: P31 replaces P4 at 4
fin = snap(2, "final", [(p["player_id"], p["name"], p["jersey"]) for p in tue["players"]
                         if p["jersey"] <= 17 and p["player_id"] != 4] + [(31, "P31", 4)])
ev = role_events(r1, tue)
kinds = {(e[0], e[1]) for e in ev}
assert ("PROMOTED TO START", "P14") in kinds
assert ("DEMOTED TO BENCH", "P6") in kinds
assert ("POSITION CHANGE", "P3") in kinds
assert ("DROPPED TO RESERVES", "P12") in kinds
assert ("IN TO 17", "P30") in kinds
assert ("DROPPED / OUT", "P17") in kinds
ev2 = role_events(r1, tue, fin)
k2 = {(e[0], e[1]) for e in ev2}
assert ("LATE MAIL: IN", "P31") in k2 and ("LATE MAIL: OUT", "P4") in k2

# Depth chart: P7 holds #7 for 3 rounds, missing in round 4 (Origin) -> P20 at 7
hist = [snap(r, "final", base) for r in (1, 2, 3)]
hist.append(snap(4, "final", [b for b in base if b[0] != 7] + [(20, "P20", 7)]))
dc = depth_chart(hist, {7: 80.0})
assert dc and dc[0]["replacement"] == "P20" and dc[0]["expected_minutes"] == 80.0

# Scheduling: Friday 7:50pm kickoff in March (AEDT) and in June (AEST)
fx = [{"match_id": "M1", "kickoff": "2027-03-05T19:50:00+11:00"},
      {"match_id": "M2", "kickoff": "2027-06-11T19:50:00+10:00"}]
assert due_jobs(datetime(2027,3,2,15,59,tzinfo=SYD), fx[:1], set()) == []
assert due_jobs(datetime(2027,3,2,16,5,tzinfo=SYD), fx[:1], set()) == [("M1","tuesday")]
assert ("M1","final") in due_jobs(datetime(2027,3,5,18,55,tzinfo=SYD), fx[:1], {("M1","tuesday")})
assert due_jobs(datetime(2027,6,8,16,0,tzinfo=SYD), fx[1:], set()) == [("M2","tuesday")]
# DPP: listed CTR, started at 12 (EDG) in R3, R4, R5 -> flag before R7 window
d = dpp_watch({50: [(3, 12), (4, 12), (5, 12)], 51: [(3, 12), (4, 3)]},
              {50: ["CTR"], 51: ["CTR"]}, current_round=5)
assert d == [{"player_id": 50, "new_position": "EDG", "starts": 3, "next_window": 7, "alert": "DPP INCOMING"}]
assert dpp_watch({50: [(15, 12)] * 3}, {50: ["CTR"]}, current_round=22) == []
# Kickers: P7 kicks most recently, P1 is backup; P7 missing on Tuesday -> P1 boosted
k = infer_kickers([("TEST", 1, 7, 4), ("TEST", 2, 7, 3), ("TEST", 3, 7, 5), ("TEST", 1, 1, 1)])
assert k["TEST"] == {"primary": 7, "backup": 1}
tue_no7 = snap(4, "tuesday", [b for b in base if b[0] != 7] + [(20, "P20", 7)])
assert kicker_boost(tue_no7, k)["name"] == "P1"
assert kicker_boost(snap(4, "tuesday", base), k) is None
print("all team-list tests passed")
for e in ev2: print(" ", e)
