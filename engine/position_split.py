"""Dual-position split: which position did a DPP player actually play each round,
and how do his numbers change between them?

The 2026 feed has no per-round position, so each game is classified from its
stat fingerprint. A centroid is learned for every position from single-position
players (stats per game, scaled), then each game of a dual player is matched to
the nearer of HIS two positions. Before a split is shown, the same test is run
on single-position players of those two positions (games whose answer we know):
if it can't tell the two apart at least SPLIT_MIN_ACC of the time, the split is
hidden and the app says the roles look the same in the stats.

Run:  PYTHONPATH=engine python3 engine/position_split.py data/2026/raw_2026.csv
"""
import json
import math
import sys
from collections import defaultdict
from statistics import mean

from moneyball_engine import base_score, read_feed

FEATURES = ["mp", "TCK", "MG", "KM", "KD", "TB", "OFL", "ATT", "MT"]
SPLIT_MIN_ACC = 0.75
MIN_GAMES_EACH = 2
LABEL = {"HLF": "halves", "CTR": "centres", "WFB": "back three", "EDG": "edge",
         "MID": "middle", "HOK": "hooker", "FB": "fullback"}
WHERE = {"HLF": "in the halves", "CTR": "in the centres", "WFB": "in the back three", "EDG": "on an edge",
         "MID": "through the middle", "HOK": "at hooker", "FB": "at fullback"}


def fingerprint(g):
    s = g["stats"]
    return {"mp": g["mp"], "TCK": s["TCK"], "MG": s["MG"], "KM": s["KM"], "KD": s["KD"],
            "TB": s["TB"], "OFL": s["OFG"] + s["OFH"],
            "ATT": s["T"] + s["TS"] + s["TA"] + s["LB"] + s["LBA"], "MT": s["MT"]}


def _scale(rows):
    sd = {}
    for f in FEATURES:
        vals = [r[f] for r in rows]
        m = mean(vals)
        sd[f] = math.sqrt(mean([(v - m) ** 2 for v in vals])) or 1.0
    return sd


def _dist(a, b, sd):
    return math.sqrt(sum(((a[f] - b[f]) / sd[f]) ** 2 for f in FEATURES))


def train(games, positions):
    """positions: name -> [pos,...]. Uses players with exactly one position."""
    by_pos = defaultdict(list)
    for g in games:
        pos = [p for p in positions.get(g["name"], []) if p != "UNK"]
        if len(pos) == 1 and g["stats"] is not None and g["mp"] >= 20:
            by_pos[pos[0]].append((g["name"], fingerprint(g)))
    allrows = [fp for rows in by_pos.values() for _, fp in rows]
    sd = _scale(allrows)
    cent = {p: {f: mean(fp[f] for _, fp in rows) for f in FEATURES} for p, rows in by_pos.items()}
    return cent, sd, by_pos


def pair_accuracy(a, b, cent, sd, by_pos):
    """How often single-position games of a and b are put back in the right one.
    Each player's own games are left out of the centroid he is tested against."""
    hits = total = 0
    for truth in (a, b):
        rows = by_pos.get(truth, [])
        for name, fp in rows:
            own = [r for n, r in rows if n == name]
            n_all = len(rows)
            if n_all - len(own) < 5:
                continue
            loo = {f: (cent[truth][f] * n_all - sum(r[f] for r in own)) / (n_all - len(own)) for f in FEATURES}
            other = b if truth == a else a
            guess = truth if _dist(fp, loo, sd) <= _dist(fp, cent[other], sd) else other
            hits += guess == truth
            total += 1
    return hits / total if total else 0.0


def split_player(name, gs, pos2, cent, sd):
    a, b = pos2
    out = {a: [], b: []}
    for g in gs:
        if g["stats"] is None or g["mp"] < 20:
            continue
        fp = fingerprint(g)
        out[a if _dist(fp, cent[a], sd) <= _dist(fp, cent[b], sd) else b].append(g)
    res = {}
    for p, rows in out.items():
        if not rows:
            res[p] = {"games": 0}
            continue
        res[p] = {"games": len(rows),
                  "rounds": [g["round"] for g in rows],
                  "avg": round(mean(g["pts"] for g in rows), 1),
                  "mins": round(mean(g["mp"] for g in rows)),
                  "base": round(mean(base_score(g["stats"]) for g in rows), 1),
                  "ppm": round(sum(g["pts"] for g in rows) / sum(g["mp"] for g in rows), 2),
                  "tck": round(mean(g["stats"]["TCK"] for g in rows), 1),
                  "run_m": round(mean(g["stats"]["MG"] for g in rows)),
                  "kick_m": round(mean(g["stats"]["KM"] for g in rows)),
                  "att": round(mean(fingerprint(g)["ATT"] for g in rows), 2)}
    return res


def note_for(pos2, res, acc):
    a, b = pos2
    ra, rb = res[a], res[b]
    if acc < SPLIT_MIN_ACC:
        return (f"{LABEL.get(a, a).capitalize()} and {LABEL.get(b, b)} games look the same in the stats, "
                f"so there's no split to read here.")
    if ra["games"] < MIN_GAMES_EACH or rb["games"] < MIN_GAMES_EACH:
        main, other = (a, b) if ra["games"] >= rb["games"] else (b, a)
        n, tot = res[main]["games"], ra["games"] + rb["games"]
        return (f"Played {WHERE.get(main, main)} in {n} of {tot} games in 2026; the {other} tag is cover. "
                f"Score him as {'an' if LABEL.get(main, main)[0] in 'aeiou' else 'a'} {LABEL.get(main, main)} player.")
    hi, lo = (a, b) if ra["avg"] >= rb["avg"] else (b, a)
    h, l = res[hi], res[lo]
    why = []
    if abs(h["kick_m"] - l["kick_m"]) >= 60:
        why.append(f"{h['kick_m']} kick metres vs {l['kick_m']}")
    if abs(h["run_m"] - l["run_m"]) >= 25:
        why.append(f"{h['run_m']} run metres vs {l['run_m']}")
    if abs(h["tck"] - l["tck"]) >= 6:
        why.append(f"{h['tck']:.0f} tackles vs {l['tck']:.0f}")
    if abs(h["mins"] - l["mins"]) >= 8:
        why.append(f"{h['mins']} minutes vs {l['mins']}")
    tail = f" ({'; '.join(why[:2])})" if why else ""
    if h["avg"] - l["avg"] < 5:
        return (f"Scores about the same {WHERE.get(a, a)} ({ra['avg']:.0f}) and {WHERE.get(b, b)} ({rb['avg']:.0f}), "
                f"so the move doesn't cost you.")
    return (f"Averages {h['avg']:.0f} {WHERE.get(hi, hi)} but {l['avg']:.0f} {WHERE.get(lo, lo)}{tail}. "
            f"Check Tuesday's team list for his jersey before you buy.")


def run(feed_path, lookups_path):
    games, _ = read_feed(feed_path)
    lk = json.load(open(lookups_path))
    positions = {n: [x.strip() for p in v for x in p.split(",")] for n, v in lk["positions"].items()}
    cent, sd, by_pos = train(games, positions)
    acc_cache, out = {}, {}
    by_name = defaultdict(list)
    for g in games:
        by_name[g["name"]].append(g)
    for name, pos in positions.items():
        pos = [p for p in pos if p != "UNK" and p in cent]
        if len(pos) < 2 or name not in by_name:
            continue
        pos2 = tuple(pos[:2])
        key = tuple(sorted(pos2))
        if key not in acc_cache:
            acc_cache[key] = pair_accuracy(key[0], key[1], cent, sd, by_pos)
        res = split_player(name, sorted(by_name[name], key=lambda g: g["round"]), pos2, cent, sd)
        acc = acc_cache[key]
        out[name] = {"positions": list(pos2), "pair_accuracy": round(acc, 2),
                     "shown": acc >= SPLIT_MIN_ACC, "split": res, "note": note_for(pos2, res, acc)}
    return out, {"/".join(k): round(v, 2) for k, v in acc_cache.items()}


if __name__ == "__main__":
    feed = sys.argv[1] if len(sys.argv) > 1 else "data/2026/raw_2026.csv"
    out, acc = run(feed, "data/2026/lookups_2026.json")
    print("How well the stats tell each pair apart (single-position test games):")
    for k, v in sorted(acc.items(), key=lambda x: -x[1]):
        print(f"  {k:8s} {v:.0%}")
    json.dump(out, open("data/2026/position_split_2026.json", "w"), indent=1)
    for n in ["J. Purdue", "K. Capewell", "E. Aitken", "B. Steep"]:
        if n in out:
            print(n, out[n]["note"])
