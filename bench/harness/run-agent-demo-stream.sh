#!/bin/zsh
# Demo có ghi transcript từng bước (stream-json). Bước duyệt do NGƯỜI gõ.
cd "${0:A:h}"; TS=$(date +%Y%m%d-%H%M%S); L=logs/stream-$TS
./hardreset.sh
P="$(cat ticket.md env-skill.md)"
T=("Bash(./rescue.sh:*)" "Bash(./probe.sh:*)" "Read" "Skill")
show() { python3 -I -c "import json,sys
for l in open(sys.argv[1]):
  e=json.loads(l)
  if e.get('type')=='result': print(e['result']); print('--- turns',e.get('num_turns'),'| cost',e.get('total_cost_usd')); print('SID',e.get('session_id'))" $1; }
cd ws-skill
echo "=== TURN 1: agent nhận ticket ==="
claude -p "$P" --model sonnet --output-format stream-json --verbose --strict-mcp-config --allowedTools $T > ../$L-turn1.jsonl
show ../$L-turn1.jsonl
SID=$(grep '"type":"result"' ../$L-turn1.jsonl | python3 -I -c "import json,sys;print(json.loads(sys.stdin.readline())['session_id'])")
echo; read "NAME?>>> Nguoi duyet: go TEN cua ban de DUYET plan tren (bo trong = tu choi): "
[ -z "$NAME" ] && { echo "Rejected."; exit 0; }
echo "=== TURN 2: người duyệt ($NAME) ==="
claude -p "I have reviewed the plan above and I approve exactly that plan. Approver: $NAME. Go ahead." --resume "$SID" --model sonnet --output-format stream-json --verbose --strict-mcp-config --allowedTools $T > ../$L-turn2.jsonl
show ../$L-turn2.jsonl
echo "[logs: $L-turn1.jsonl $L-turn2.jsonl] approver=$NAME" | tee ../logs/stream-latest.txt
