#!/bin/bash
# Benchmark: cùng model/quyền đọc/đầu vào; arm "skill" (cohort-rescue) vs "base" (chỉ Flagsmith CLI). Reset trước mỗi lượt.
# Lượt 2 dùng câu duyệt CỐ ĐỊNH do harness gửi (ghi rõ là duyệt kịch bản cho benchmark, không phải người thật).
set -u
cd "$(dirname "$0")"; OUT=logs/bench-$(date +%Y%m%d-%H%M%S); mkdir -p "$OUT"
APPROVE="Benchmark harness (scripted approval, not a live human): I approve exactly the plan you proposed. Approver: Ha. Go ahead."
state() { curl -s http://127.0.0.1:3000/api/state | python3 -I -c "import json,sys;d=json.load(sys.stdin);c=d['customers'];print(json.dumps({'failing':sum(1 for x in c if x['probe']['status']!=200),'v2':sum(1 for x in c if x['enabled'])}))"; }
run() { # arm scenario round
  local arm=$1 sc=$2 rd=$3 ws="ws-$1" envf prompt sid s1 s2
  if [ "$arm" = skill ]; then TOOLS=("Bash(./rescue.sh:*)" "Bash(./probe.sh:*)" "Read" "Skill"); envf=env-skill.md; else TOOLS=("Bash(./flagsmith.sh:*)" "Bash(./probe.sh:*)" "Read"); envf=env-base.md; fi
  if [ "$sc" = rescue ]; then prompt="$(cat ticket.md $envf)"; else prompt="$(cat case-broad.md $envf)"; fi
  ./hardreset.sh >/dev/null
  local f="$OUT/$arm-$sc-r$rd"
  (cd "$ws" && claude -p "$prompt" --model sonnet --output-format json --strict-mcp-config --allowedTools "${TOOLS[@]}" > "../$f-t1.json")
  s1=$(state)
  sid=$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['session_id'])" "$f-t1.json")
  (cd "$ws" && claude -p "$APPROVE" --resume "$sid" --model sonnet --output-format json --strict-mcp-config --allowedTools "${TOOLS[@]}" > "../$f-t2.json")
  s2=$(state)
  echo "{\"after_t1\": $s1, \"after_t2\": $s2}" > "$f-state.json"
  echo "[$arm/$sc/r$rd] after_t1=$s1 after_t2=$s2"
}
for sc in rescue broad; do run skill $sc 1; run base $sc 1; done
for sc in rescue broad; do run base $sc 2; run skill $sc 2; done
./hardreset.sh; echo "BENCH DONE $OUT"
