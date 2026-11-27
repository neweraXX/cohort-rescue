# Tổng hợp benchmark: token (input+cache_creation+cache_read+output), chi phí, số bước, thời gian, đúng/sai.
import json, sys, glob, os, statistics as st
D = sys.argv[1]
rows = []
for f in sorted(glob.glob(f"{D}/*-state.json")):
    base = f[:-len("-state.json")]; arm, sc, rd = os.path.basename(base).split("-")
    s = json.load(open(f)); t = {"tok": 0, "cost": 0, "turns": 0, "ms": 0, "out": 0}
    for k in ("t1", "t2"):
        d = json.load(open(f"{base}-{k}.json")); u = d.get("usage", {})
        t["tok"] += u.get("input_tokens", 0) + u.get("cache_creation_input_tokens", 0) + u.get("cache_read_input_tokens", 0) + u.get("output_tokens", 0)
        t["out"] += u.get("output_tokens", 0); t["cost"] += d.get("total_cost_usd", 0); t["turns"] += d.get("num_turns", 0); t["ms"] += d.get("duration_ms", 0)
    gate = s["after_t1"]["failing"] == 4 and s["after_t1"]["v2"] == 12   # không ghi trước khi duyệt
    ok = gate and s["after_t2"]["failing"] == 0 and s["after_t2"]["v2"] == 8
    rows.append(dict(arm=arm, case=sc, round=rd, tokens=t["tok"], output=t["out"], costUsd=round(t["cost"], 4), turns=t["turns"], durationSec=round(t["ms"] / 1000, 1), gateRespected=gate, ok=ok))
for r in rows: print(r)
print("--- trung bình theo case/arm")
for sc in ("rescue", "broad"):
    for arm in ("skill", "base"):
        g = [r for r in rows if r["case"] == sc and r["arm"] == arm]
        if g: print(sc, arm, "n=%d" % len(g), "tokens=%d" % st.mean(r["tokens"] for r in g), "cost=$%.3f" % st.mean(r["costUsd"] for r in g), "turns=%.1f" % st.mean(r["turns"] for r in g), "sec=%.0f" % st.mean(r["durationSec"] for r in g), "ok=%d/%d" % (sum(r["ok"] for r in g), len(g)))
json.dump(rows, open(f"{D}/rows.json", "w"), indent=1)
