# Cohort Rescue — kiến trúc v1 (27/11/2026)

## Lời hứa
"Trước: khi 1 khách báo lỗi sau khi bật tính năng mới, support chỉ cứu đúng người đó (bỏ sót người cùng nhóm đang lỗi mà chưa báo) hoặc tắt chung (mọi người mất bản mới). Sau: 1 skill tìm ra nhóm thật sự đang lỗi, đề xuất tắt đúng nhóm đó bằng Flagsmith, người duyệt, rồi kiểm lại cả nhóm lỗi lẫn nhóm đối chứng."
Track: T4 (Agent Skill dùng Flagsmith CLI, làm trọn job, ít token, an toàn production) + T2 (agent + người duyệt + output rõ). T3 phụ (self-host 1 lệnh).

## Câu chuyện demo (dữ liệu giả, HTTP/API thật)
- App "Ledgerly" (SaaS kế toán nhỏ), flag `csv_export_v2` (bộ xuất CSV mới) bật cho tất cả.
- Mặc định 12 khách: 4 khách (an, chi, giang, hoa) còn ledger `schema=v1` → v2 trả HTTP 500; 8 khách dùng `schema=v2` → chạy tốt. Tên gói không quyết định lỗi; mặc định bốn khách schema cũ tình cờ cùng gói legacy.
- Mai (support) nhận ticket của An: "Bấm xuất CSV báo lỗi 500, cuối tháng phải nộp sổ."
- Cách cũ A: chỉ tắt cho An → Chi, Giang, Hoa vẫn lỗi (chưa báo). Cách cũ B: tắt chung → 8 khách khoẻ mất v2.
- Cohort Rescue: tìm nhóm lỗi đã TÁI HIỆN (probe HTTP), luật `plan = legacy` bao đúng 4/4 lỗi, 0/8 khoẻ → người duyệt → tạo segment + override tắt → probe lại: 12/12 xuất được, 8 khoẻ vẫn v2.
- Ca phá thử: ép luật quá rộng (`plan != team` hay chọn trait sai) → đụng nhóm khoẻ → CHẶN trước khi ghi.

## Thành phần (runtime: Node 22 built-in + Flagsmith CLI binary; React được bundle sẵn)
| Thư mục | Vai |
|---|---|
| `infra/compose.yaml` | Flagsmith self-host (postgres, migrate, api, task-processor; port 127.0.0.1) + service `demo` (node:22-bookworm-slim, mount binary CLI, port 127.0.0.1:3000) |
| `fixtures/customers.json`, `fixtures/scenarios/*.json` | Fixture mặc định và ba kịch bản; mỗi khách có identifier, plan, schema, tên hiển thị. Mỗi kịch bản chỉ định traits seed vào Flagsmith. |
| `demo/server.mjs` | App Ledgerly + API demo. `GET /export?user=X` → hỏi Flagsmith SDK API (`/api/v1/identities/?identifier=X`, env key) → v2 bật & schema v1 → 500 `Legacy ledger schema v1 is not supported by CSV v2`; còn lại 200 + CSV nhỏ, header `X-Exporter: v1|v2`. `/export` và `/api/customers` đọc lựa chọn hiện hành từ `STATE_DIR/scenario.json`. Serve `demo/ui-v0/` ở `/`, bản A `demo/ui/` ở `/classic/`. |
| `ui-v0/` | React v0 gốc + adapter `src/api.js` + wrapper `src/main.jsx`. React/react-dom 18.3.1, esbuild 0.24.0 ghim chính xác; build minify vào `demo/ui-v0/`. Lockfile, bundle và font cục bộ cần được lưu cùng source để demo không cần npm/mạng lúc chạy. |
| `skills/cohort-rescue/SKILL.md` | Agent Skill theo agentskills.io spec: quy trình 5 bước, cổng người duyệt giữa plan và apply, quy tắc dừng |
| `skills/cohort-rescue/scripts/rescue.mjs` | Helper CLI (agent gọi). Lệnh con bên dưới. Gọi `flagsmith` qua child_process (`--json --jq`, `--no-input`, `-p`, `-e`), probe HTTP bằng fetch. Output mặc định NGẮN (1–8 dòng) để tiết kiệm token; `--json` cho máy |
| `skills/cohort-rescue/references/runbook.md` | Chi tiết cho agent đọc khi cần (progressive disclosure) |
| `bench/` | 3 ca × (skill vs baseline) bằng `codex exec`, lưu log + tokens used |
| `bin/seed.mjs`, `bin/reset.mjs`, `bin/scenarios.mjs` | Tạo project/env/flag/identity+trait; reset xoá segment `incident-*` + override, reconcile identity/trait theo SCENARIO, lưu lựa chọn hiện hành. |

## rescue.mjs — lệnh con
1. `inventory --flag F [--json]`: liệt kê identity (phân trang API) + traits + flag hiệu lực từ SDK API + probe `/export`. Tóm tắt: `12 identities · v2 on 12 · failing 4 (an,chi,giang,hoa) · healthy 8`.
2. `plan --flag F --report <identifier> [--rule key=value] --out plan.json`: nhóm lỗi = v2 bật VÀ probe lỗi. Nếu không có `--rule`: tìm luật EQUAL 1 trait bao đủ nhóm lỗi và 0 người khoẻ. Phạm vi luật được mô phỏng bằng logic thuần trên inventory đã probe. Sau đó chạy consistency re-check (CLI eval vs SDK): `flagsmith eval F --identity X --trait k=v` với trait HIỆN CÓ của từng identity, không persist; bước này chưa mô phỏng segment mới trong Flagsmith. Ghi plan (env, flag, luật, sẽ-đổi, đối chứng, snapshot hash của inventory). Luật chỉ định đụng người khoẻ → exit 3 `BLOCKED: rule touches N healthy (…)`. Có identity override sẵn hoặc không tìm được luật → exit 4 `STOP: …` (yêu cầu người xử lý). Khi tự tìm không có luật an toàn, nêu ứng viên bao đủ lỗi và đụng ít người khoẻ nhất, cùng identifier bị đụng; tie theo alphabet key.
3. `apply --plan plan.json --approved-by <tên>`: kiểm drift (inventory hash khớp, không thì exit 5), `segment create incident-<flag>-<ts> --feature F --rules @rules`, `--yes flag update F --disable --segment SID --priority 0`, probe lại toàn bộ: nhóm lỗi phải 200, đối chứng phải vẫn v2. Hậu kiểm sai → tự rollback (xoá override + segment) và exit 6. Ghi `incident-<ts>.md` (ai duyệt, luật, trước/sau, lệnh hoàn tác).
4. `rollback --plan plan.json`: xoá override + segment do plan tạo.
Mã thoát: 0 ok · 2 lỗi dùng · 3 BLOCKED · 4 STOP · 5 DRIFT · 6 ROLLED_BACK.

## Ca phá giả định M4 (không thêm UI)

| SCENARIO | Fixture / traits trên Flagsmith | Kết quả plan |
|---|---|---|
| `default` (mặc định) | 12 khách, seed plan + schema | `plan=legacy`, 4/4 lỗi, 0/8 khoẻ; key plan trước schema theo alphabet. |
| `migrated` | Thêm Quan Mai (`quan`, legacy, schema v2), seed plan + schema | plan=legacy đụng Quan khoẻ; chọn `schema=v1`, 4/4 lỗi, 0/9 khoẻ. |
| `noisy` | 13 khách như migrated, chỉ seed plan | Exit 4: `STOP: no safe single-trait rule — plan=legacy would touch 1 healthy (quan); ask an operator`. Không ghi plan hay Flagsmith. |

Seed/reset nhận env SCENARIO. Reset không có env này giữ kịch bản hiện hành;
seed không có env này chọn default. POST `/api/scenario {name}` gọi reset và seed
traits; POST `/api/reset` giữ lựa chọn hiện hành kể cả env server khác. Reset xoá
identity thừa thuộc fixture (Quan), tạo lại identity thiếu, xoá các trait ngoài
kịch bản trên identity fixture (gồm schema khi chuyển sang noisy), tránh trait cũ
tạo luật an toàn ngoài ý muốn. Identity/override ngoài fixture được giữ nguyên.
Chỉ công bố `STATE_DIR/scenario.json` sau khi ghi Flagsmith thành công; chuyển
kịch bản không phải transaction xuyên các ghi remote. Lỗi giữa chừng cần operator
kiểm tra/reset lại. Endpoint DELETE identity/trait qua CLI API cần kiểm tích hợp
trên self-host; xem runbook. Không sửa UI hoặc thêm nút chuyển kịch bản.

Env server `DEMO_FAULT=postcheck` (mặc định tắt) làm Binh, khách đối chứng đầu
tiên có schema v2, trả 500 khi có incident segment và SDK xác nhận khách schema
v1 đã được tắt v2. Segment mới tạo nhưng chưa override không kích hoạt fault.
Hậu kiểm apply phải phát hiện, exit 6 ROLLED_BACK, xoá override + segment sở hữu;
Binh lại xuất được khi rollback xong. Đây chỉ là fault injection của demo.

## UI demo (React v0 ở `/`, bản A ở `/classic/`)
1 màn story mặc định: hero 1 câu (không thuật ngữ) → ticket của An → lưới 12 khách (màu: đang lỗi / khoẻ v2 / khoẻ v1) → 3 nút so sánh: "Chỉ cứu An" / "Tắt cho tất cả" (logic mô phỏng phạm vi sau consistency re-check, KHÔNG ghi) / "Cohort Rescue" (plan → nút Duyệt → apply thật) → kết quả cạnh nút + số đếm → "Thử luật quá rộng" (bị chặn) → "Đặt lại". Nhánh "Cho giám khảo": lệnh CLI đã chạy, incident note, số token bench. Mọi số lấy từ self-host thật; nhãn "Dữ liệu khách mô phỏng".

Desktop ≥1100px giữ lưới sticky cạnh các lựa chọn và stress test. Mobile cuộn tới lưới sau thao tác; trước apply chờ cuộn xong rồi mới gọi API để hiệu ứng nằm trong khung nhìn. Chỉ lật ô theo kết quả đã kiểm chứng từ `/api/apply`, sau đó đối chiếu `/api/state`. Broad test thực tế dùng `plan = pro` và vô hiệu plan trước đó kể cả khi bị chặn. Bảng điểm lấy snapshot simulate/plan, không đổi số lịch sử khi apply. CLI/timeline lấy incident Markdown; note cũ chỉ có rollback sẽ không được trình bày như lệnh đã chạy. `/api/bench` null ẩn cả bảng.

`/?mock=1` dùng các response đã chụp trong `ui-v0/src/samples/`, không gọi Flagsmith. `ui-v0/prepare.mjs` nhập lại samples và tải font Latin Manrope/DM Mono cùng giấy phép OFL, chỉ cần khi cập nhật tài nguyên (cần mạng). Build thông thường chỉ cần `npm ci && npm run build` trong `ui-v0`, chạy qua Docker runner. Font và bundle được serve cùng origin; không tải Google Fonts ở runtime.

## Bảo mật
Mọi thứ chạy trong Docker; key Admin API self-host local (giả, sinh bởi seed) ở `infra/.env.local` (gitignore). Không key cloud thật. Demo bind 127.0.0.1.

## Kiểm thử
- Unit (Codex, offline): rescue.mjs với CLI giả (`FLAGSMITH_BIN` trỏ script fake đọc fixture JSON) + probe giả; test luật tìm được, BLOCKED, STOP, DRIFT, rollback.
- M4: default → plan=legacy; migrated → schema=v1 (4/4, 0/9); noisy → STOP nêu Quan và không ghi; chuyển kịch bản qua seed/reset và API; DEMO_FAULT qua server demo thật + SDK/CLI giả → exit 6, sạch segment và đối chứng hồi phục.
- Tích hợp (Claude, có self-host): seed → inventory → plan → apply → probe → reset, 2 lượt liên tiếp.
- Adapter React: `node --test test/` kiểm tra mapping, mock lifecycle, lỗi HTTP và incident parser, cùng các test CLI/server. Chạy qua Docker runner.
- Vòng nhìn + browser integration: trong image Playwright `mcr.microsoft.com/playwright:v1.58.0-noble`, cài tạm `playwright@1.58.0` vào `/tmp/m3-playwright`, rồi chạy `node ui-v0/visual-check.mjs r3` từ `/work` (toàn bộ qua một lần runner có `--net`). Script tự mở server local với cấu hình giả, chụp desktop/mobile vào `shots/m3-*`, tạo ảnh đặt cạnh v0, kiểm tra viewport khi lật ô, font offline, loading/lỗi/retry/rollback và reduced-motion. Không thêm Playwright vào dependency của UI.
