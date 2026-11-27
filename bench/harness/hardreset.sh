#!/bin/bash
# Đặt lại "cứng" cho benchmark: xoá MỌI segment, MỌI identity override của csv_export_v2, bật flag, rồi reset state demo.
cd "$(dirname "$0")/ws-base"
curl -s -XPOST http://127.0.0.1:3000/api/reset >/dev/null
for id in $(./flagsmith.sh segment list --include-feature-specific --json | python3 -I -c "import json,sys;d=json.load(sys.stdin);d=d if isinstance(d,list) else d.get('results',[]);print(' '.join(str(s['id']) for s in d))"); do ./flagsmith.sh --yes segment delete "$id" >/dev/null; done
for u in $(python3 -I -c "import json;print(' '.join(c['identifier'] for c in json.load(open('customers.json'))))"); do ./flagsmith.sh --yes flag delete csv_export_v2 --identifier "$u" >/dev/null 2>&1; done
./flagsmith.sh --yes flag update csv_export_v2 --enable >/dev/null
curl -s http://127.0.0.1:3000/api/state | python3 -I -c "import json,sys;print('hardreset:',json.load(sys.stdin)['summary'])"
