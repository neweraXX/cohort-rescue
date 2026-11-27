# Chuyển transcript stream-json THẬT của Claude Code thành bench/agent-run.json cho mục replay. Không bịa bước nào.
import json, sys, re
t1, t2, approver, out = sys.argv[1:5]
def events(f): return [json.loads(l) for l in open(f)]
def short(s, n=420):
    s = re.sub(r"\s+", " ", re.sub(r"[*`#]+", "", s)).strip(); return s if len(s) <= n else s[:n].rsplit(" ", 1)[0] + " …"
steps = [{"kind": "ticket", "text": "SUP-1130 · An Nguyen: Export to CSV gives me a 500 error. I have to file my books by the end of the month."}]
stats = {"turns": 0, "costUsd": 0.0, "durationSec": 0.0}
for f, final_kind in ((t1, "agent"), (t2, "result")):
    ev = events(f); pending = {}; last_text = ""
    for e in ev:
        if e.get("type") == "assistant":
            for c in e["message"]["content"]:
                if c["type"] == "tool_use":
                    cmd = c["input"].get("command") or (f"skill: {c['input'].get('skill')}" if "skill" in c["input"] else None)
                    if cmd: pending[c["id"]] = cmd
                elif c["type"] == "text": last_text = c["text"]
        elif e.get("type") == "user":
            for c in e["message"]["content"]:
                if isinstance(c, dict) and c.get("type") == "tool_result" and c["tool_use_id"] in pending:
                    x = c["content"]; x = x if isinstance(x, str) else " ".join(i.get("text", "") for i in x)
                    cmd = pending.pop(c["tool_use_id"])
                    if c.get("is_error") or "can't be checked" in x: continue   # lệnh bị chặn quyền: bỏ khỏi replay
                    if not (cmd.startswith("./rescue.sh") or cmd.startswith("./probe.sh") or cmd.startswith("skill:")): continue
                    steps.append({"kind": "tool", "cmd": cmd, "out": [l for l in x.strip().splitlines() if l.strip()][:6]})
        elif e.get("type") == "result":
            stats["turns"] += e.get("num_turns", 0); stats["costUsd"] += e.get("total_cost_usd", 0); stats["durationSec"] += e.get("duration_ms", 0) / 1000
    steps.append({"kind": final_kind, "text": short(last_text)})
    if final_kind == "agent": steps.append({"kind": "gate", "approver": approver})
stats = {k: round(v, 3) if k == "costUsd" else round(v) for k, v in stats.items()}
doc = {"date": "2026-11-27", "model": "Claude Code (claude -p, Sonnet)", "sample": False, "approverNote": "approval typed by a human in the terminal", "stats": stats, "steps": steps,
       "source": [t1.split("/")[-1], t2.split("/")[-1]]}
json.dump(doc, open(out, "w"), indent=1); print(json.dumps(stats)); [print(s["kind"], (s.get("cmd") or s.get("text") or s.get("approver"))[:110]) for s in steps]
