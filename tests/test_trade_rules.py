"""R1 CHEAPIE BUY needs a jersey, which 2026 doesn't have - test with made-up players."""
import moneyball_engine as m
def p(**kw):
    d = dict(casualty_status="FIT", cash_spread=0, matches=1, floor_tier="RED (TRAP / AVOID)",
             current_price=230000, price_change=0, base_score=30, break_even=50, base_pct=0.9,
             mins_3g=60, avg_score=40, avg_3g=40, positions=["CTR"], jersey=4)
    d.update(kw); return d
assert m.trade_signal(p()) == "R1 CHEAPIE BUY"
assert m.trade_signal(p(jersey=15)) != "R1 CHEAPIE BUY"                       # bench CTR
assert m.trade_signal(p(jersey=15, positions=["MID"])) == "R1 CHEAPIE BUY"     # bench MID ok
assert m.trade_signal(p(current_price=400000)) != "R1 CHEAPIE BUY"
assert m.trade_signal(p(jersey=None)) != "R1 CHEAPIE BUY"
assert m.trade_signal(p(matches=3)) != "R1 CHEAPIE BUY"
assert m.trade_signal(p(matches=6, price_change=150000, cash_spread=2)) == "PEAK CASH-OUT"
assert m.trade_signal(p(matches=6, base_score=55, price_change=-130000, break_even=40,
                        cash_spread=0, floor_tier="BLUE (ELITE)")) == "FALLEN KEEPER BUY"
print("trade-rule tests passed")
import coach_eye as ce
assert ce.bench_role(14, 16, 0.9) == "BENCH TRAP"
assert ce.bench_role(15, 45, 0.85) == "SCRIPTED ROTATION"
assert ce.bench_role(15, 45, 0.6) is None and ce.bench_role(9, 80, 1.0) is None
print("bench-role tests passed")
