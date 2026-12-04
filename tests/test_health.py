from health import parse_status, is_stale, health_line, engine_call, snapshot_round

p = parse_status("Knee (Round 13)")
assert p["what"] == "Knee" and p["eta_round"] == 13 and p["kind"] == "injury"
assert parse_status("FIT") is None
assert parse_status("Suspension (Round 12)")["kind"] == "suspension"
assert parse_status("ACL (Next Season)")["season"]
assert parse_status("Hamstring (TBC)")["eta_round"] is None

assert snapshot_round(["Knee (Round 13)", "Calf (Round 12)", "FIT", "Back (TBC)"]) == 11
assert is_stale(p, last_played=26, snap=11)          # Haas: played on, status is old
assert not is_stale(p, last_played=10, snap=11)
assert not is_stale(parse_status("Back (TBC)"), last_played=9, snap=11)

h = health_line(p, now_round=10)
assert h["status"] == "OUT" and h["out_rounds"] == 3 and "back R13" in h["line"]
assert engine_call(h, {"floor_tier": "BLUE (ELITE)"})[0] == "SELL"
h1 = health_line(parse_status("Knee (Round 12)"), now_round=11)
assert engine_call(h1, {"floor_tier": "BLUE (ELITE)"})[0] == "HOLD"
assert engine_call(h1, {"floor_tier": "GREEN"})[0] == "SELL"
assert engine_call(health_line(p, now_round=13), {})[0] == "WAIT ONE GAME"
assert health_line(None, 5)["status"] == "FIT"
print("health tests passed")
