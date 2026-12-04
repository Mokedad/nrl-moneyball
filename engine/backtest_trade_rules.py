"""Backtest PEAK CASH-OUT, FALLEN KEEPER and the captaincy floor on 2026,
re-computing every signal as it would have looked at each round."""
import sys, statistics
from collections import defaultdict
import moneyball_engine as m

games, _ = m.read_feed(sys.argv[1])
by = defaultdict(list)
for g in games:
    by[g["name"]].append(g)
M = 12327
T = m.TRADE_RULES
peak, peak_base, fallen, fallen_base = [], [], [], []
cap = defaultdict(list)   # round -> candidates
for name, gs in by.items():
    gs.sort(key=lambda g: g["round"])
    start = gs[0]["price"]
    for i in range(3, len(gs) - 3):
        hist = gs[: i + 1]
        price = hist[-1]["price"]
        a3 = sum(g["pts"] for g in hist[-3:]) / 3
        be = round(3 * price / M - (hist[-1]["pts"] + hist[-2]["pts"]))
        later = gs[i + 3]["price"] - price           # price move over next 3 games
        gain = price - start
        trusted = [m.base_score(g["stats"]) for g in hist if g["stats"]]
        base = sum(trusted) / len(trusted) if trusted else 0
        if gain >= T["peak_gain"]:
            (peak if a3 - be <= T["peak_margin"] else peak_base).append(later)
        if base >= T["fallen_base"] and len(hist) >= 3:
            (fallen if gain <= T["fallen_drop"] and be <= T["fallen_be"] else fallen_base).append(later)
        if len(hist) >= 5:
            avg = sum(g["pts"] for g in hist) / len(hist)
            if avg >= 60:
                cap[gs[i]["round"]].append((avg, min(g["pts"] for g in hist[-5:]), gs[i + 1]["pts"]))

def summ(label, xs):
    if not xs:
        print(f"{label}: no cases"); return
    print(f"{label}: {len(xs)} cases, median next-3-game price move ${statistics.median(xs)/1000:+.0f}k, "
          f"fell in {sum(x < 0 for x in xs)/len(xs):.0%}")
summ("PEAK CASH-OUT flagged      ", peak)
summ("Cheapies +$120k not flagged", peak_base)
summ("FALLEN KEEPER flagged      ", fallen)
summ("48+ base players not flagged", fallen_base)
by_avg, by_floor = [], []
for r, c in cap.items():
    if len(c) < 3: continue
    by_avg.append(max(c, key=lambda x: x[0])[2])
    by_floor.append(max(c, key=lambda x: (x[1], x[0]))[2])
for lab, xs in (("Captain = highest average   ", by_avg), ("Captain = best 5-game floor ", by_floor)):
    print(f"{lab}: {len(xs)} rounds, avg next score {statistics.mean(xs):.1f}, "
          f"under 50 in {sum(x < 50 for x in xs)/len(xs):.0%} of rounds")
