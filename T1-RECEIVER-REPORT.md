# Báo cáo kiểm chứng độc lập T1 — Clinic và Billing

## Thông tin lượt chạy

- Ngày chạy: 2026-12-02 (Asia/Ho_Chi_Minh).
- Repository: `Nguyenquanghong/Pet-healthcare`.
- Branch: `ops/receiver-t1-t2-20261202`.
- `HEAD`: `91d8016` (origin/main hiện tại; khác `4b59911` được nêu trong hướng dẫn).
- OS: Microsoft Windows 11 Home Single Language, build 26200, x64.
- Node: 24.16.0; npm: 11.20.0.
- Docker Desktop: 4.101.0, cài per-user; Docker Engine: 29.10.1 (`linux`); Docker Compose: v5.8.1; WSL: 3.0.5.0.
- Stack kiểm thử: Compose project `pet-phase2-p1-test`, chỉ dùng dữ liệu/volume test. Không dùng DB dev/demo.

## Chuẩn bị và kiểm tra

| Lệnh / thao tác | Exit | Kết quả |
| --- | ---: | --- |
| `npm ci` | 0 | Cài 331 packages. Lệnh được gọi qua `npm.cmd` hệ thống (Node 26.13.1), npm 11.20.0. npm báo 11 audit findings (4 moderate, 7 high) và một số lifecycle scripts chưa được cho phép. |
| `npm test` (Node 24.16.0) | 0 | **336 PASS, 0 FAIL, 0 SKIP**. Output có hai log `TypeError: Cannot read properties of null (reading '_sum')` từ Core test; toàn bộ test runner vẫn kết thúc 0 lỗi. |
| `npm run phase2:build` | 0 | Build Runtime, Contracts, Messaging, Core, Clinic và Notification thành công; chạy bằng Node 24.16.0. |
| `npm exec -- playwright install chromium` | 0 | Chromium, headless shell và FFmpeg được cài. |
| `npm run phase2:prepare:nginx` | 1 | PowerShell execution policy chặn script. |
| `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\phase2\prepare-nginx.ps1` | 0 | Nginx 1.30.5 được chuẩn bị trong tooling test; hash pin được xác minh. |
| `winget download --id Docker.DockerDesktop --exact --source winget --version 4.101.0 ...` | Dừng thủ công | Không tạo dữ liệu tải trong staging; dừng sau khi không có tiến triển. |
| `curl.exe --fail --location --retry 2 --connect-timeout 30 --output ... https://desktop.docker.com/win/main/amd64/247714/Docker%20Desktop%20Installer.exe` | 0 | Tải 603,889,584 bytes; SHA256 `a0b3689ecab384bd17db0d34c1ae4c9ff84e3923a309473d42e1d4c7b930a492`, Authenticode `Valid`, signer `Docker Inc.`. |
| Docker Desktop installer 4.101.0, `install --user` | 0 | Cài per-user, không yêu cầu elevation. |
| `docker --version`; `docker compose version`; kiểm tra engine | 0 | Docker 29.10.1, Compose v5.8.1, `OSType=linux`. |

## T1 — kết quả proof

| Lệnh | Exit | PASS | FAIL | SKIP |
| --- | ---: | ---: | ---: | ---: |
| `npm run phase2:test:clinic` | 0 | **22** | 0 | 0 |
| `npm run phase2:test:billing` | 0 | **12** | 0 | 0 |

### Đối chiếu bốn checkbox trong Issue #2

1. [x] Clinic proof đạt: 22/22 PASS, 0 SKIP.
2. [x] Billing proof đạt: 12/12 PASS, 0 SKIP.
3. [x] Bằng chứng slot không trùng và các race `prepare`/`undo`, `commit`/`abort` giữ tối đa một invoice/reservation được bao phủ trong các proof Clinic/Billing ở trên.
4. [x] Không phát hiện lỗi tái hiện được trong `services/clinic`; lỗi RabbitMQ được ghi nhận là quyền trên volume test, không phải lỗi Clinic. Điều kiện mở PR/regression test không áp dụng.

Các bằng chứng chính trong suite:

- Clinic: slot khám/Spa duy nhất qua nhiều replica; kiểm tra capacity đồng thời, hủy và reschedule.
- Billing: cùng idempotency key chỉ tạo một invoice/reservation; kiểm tra hai thứ tự khóa `prepare`/`undo`, cạnh tranh `commit`/`abort`, rollback, late commit và release tin cậy.
- Crash/reconcile và broker recovery cũng chạy trong proof Billing.

## Lỗi/vướng mắc và cách xử lý

1. Trước khi cài Docker, `npm run phase2:up` kết thúc exit 1 vì không tìm thấy lệnh `docker`.
2. Lần `phase2:up` đầu sau khi cài Docker cũng exit 1: RabbitMQ không đọc được `/var/lib/rabbitmq/.erlang.cookie` (`eacces`). Kiểm tra volume test mới cho thấy cookie là `root:root`, mode `400`, trong khi RabbitMQ chạy UID/GID `100:101`. Lệnh sửa quyền cho đúng file trong volume `pet-phase2-p1-test_p2_rabbit_test` (`chown 100:101` và `chmod 400`) exit 0; không xóa volume hay dữ liệu.
3. Lần `npm run phase2:up` sau sửa quyền exit 0; PostgreSQL, RabbitMQ, Redis và blob đều healthy.
4. `node tools/phase2/stop-test.mjs` kết thúc exit 1 với `P7_CHECKPOINT_CONTAINER_COUNT`: helper đòi 3 container trong khi Compose hiện có 4 service. Sau đó `docker compose -f deploy/phase2/compose.test.yml stop` exit 0 và dừng toàn bộ service, không dùng `down -v`.
5. Sau khi dừng: PostgreSQL, RabbitMQ và Redis exit 0; blob exit 137, `OOMKilled=false`; log blob ghi nhận đang chờ shutdown 10 giây. Ghi nhận đây là bất thường khi dừng container, không coi là PASS. Tất cả container đã dừng; ba volume test (PostgreSQL, RabbitMQ, blob) được giữ lại. Docker Engine vẫn hoạt động.

## Kết luận

Các checklist kiểm thử T1 đã đạt: Clinic 22/22 và Billing 12/12, 0 skip. Các lỗi môi trường ban đầu và bất thường khi dừng stack được ghi rõ ở trên; không có thay đổi code/schema/migration/package lock trong lượt này.

## T2 — Kiểm chứng Notification / UI (Replay & Outage)

### Kết quả chạy

| Lệnh | Exit | PASS | FAIL | SKIP | Ghi chú |
| --- | ---: | ---: | ---: | ---: | --- |
| `npm run phase2:test:notification-runtime` | 0 | **16** | 0 | 0 | Các proof runtime đều đạt. |
| `npm run phase2:test:notification-ui` | 1 | **55** | **1** | 0 | Bộ lệnh hiện chạy 56 test, không phải 9 như checklist cũ. Test fail: `activity.spec.ts:29`, mong alert “Chưa cập nhật được” nhưng alert không xuất hiện. Không chạy lại để che lỗi. |
| `npm run phase2:test:e2e` | 1 | **17** | **1** | 0 | 18 test chạy trong 5.6 phút. Test fail: `journeys.spec.ts:79`, “P5 request evidence for the same real dashboard and appointments flows”. |

### Đối chiếu checklist T2

1. [x] Notification runtime: 16/16 PASS, 0 SKIP.
2. [ ] Notification UI: **55/56 PASS**, có 1 FAIL ở activity dashboard; không thể xác nhận yêu cầu 9/9 theo checklist.
3. [ ] E2E: **17/18 PASS**, có 1 FAIL; không thể xác nhận yêu cầu 18/18 theo checklist.
4. [x] Các kiểm tra chức năng Notification liên quan đều có bằng chứng đạt trong runtime/E2E:
   - Runtime proof bao phủ retry/replay sau read/delete và không hồi sinh hoặc nhân đôi thông báo.
   - E2E resilience test “real Notification API outage preserves session, unknown unread and Clinic writes” PASS (test #10, 20.1 giây): outage không làm logout, không xóa trạng thái unread chưa biết và không chặn Clinic writes.
   - Runtime test kiểm tra không lộ raw ORM payload; log quan sát được chỉ chứa metadata sự kiện như service, event/correlation ID, event type, status và latency, không có payload/secret.

### Chẩn đoán lỗi và dừng stack

- E2E test #9 thất bại tại assertion kiểm tra mọi request kết thúc với HTTP 200 hoặc là session request `/api/auth/me` bị hủy hợp lệ. Bằng chứng `test-results/phase2/p5-network-after.json` ghi nhận một `GET /api/dashboard/core` vẫn `pending` ở thời điểm kiểm tra; request đó không có status cuối nên assertion báo `Expected: true`, `Received: false`. Đây là FAIL được giữ nguyên, không chạy lại để đổi kết quả.
- UI FAIL là test `activity.spec.ts:29`: thiếu alert “Chưa cập nhật được”; ghi nhận là lỗi riêng trong suite hiện tại, không đánh đồng với chức năng Notification.
- Dừng bằng `docker compose -f deploy/phase2/compose.test.yml stop --timeout 30` (exit 0), không dùng `down -v`. Cả PostgreSQL, RabbitMQ, Redis và blob đều `Exited (0)`; ba volume test PostgreSQL, RabbitMQ và blob vẫn được giữ lại.

**Kết luận T2:** bằng chứng runtime và các kiểm tra chức năng Notification/outage đều đạt, nhưng checklist tổng thể chưa đạt do UI có 1 FAIL và E2E có 1 FAIL. Cả hai lỗi được ghi nhận rõ ràng, không skip hoặc retry để báo xanh.

## Mục 2 — P8 cross-check (T4) và diễn tập demo (T5)

### T4 — Đối soát P8 / QS-10

- Đối soát báo cáo benchmark VM v2 hiện có tại [phase2-plan/bridge/README-20261028.md](phase2-plan/bridge/README-20261028.md), thay vì giả lập một lượt tải mới. H3 product source là `b02350d` (ancestor của checkout hiện tại `91d8016`); run `bridge-vm-v2-20261111T175835Z`, bundle SHA được report ghi dạng prefix `e03f9803…6268`.
- Manifest/tải trong báo cáo: 34 members; 100–800 users; 30 giây warmup + 300 giây steady mỗi member; 2 repeats/cấu hình; 3.761.800 requests; 8 vCPU/16 GB VM, ghim 7 vCPU cho server và 1 CPU cho generator. Workload PCN dùng fixture tổng hợp có sẵn, không phát sinh request `/api/auth` login/register; có đọc Clinic/Hotel/Billing nhưng không đo hành trình đăng ký hay checkout invoice.
- Kết luận QS-10 là **SCREENING / chưa nghiệm thu**, không phải PASS: yêu cầu hiện hành cần ít nhất 3 lượt/cấu hình và 1.000 success/operation/lượt; benchmark chỉ có 2 repeats, không báo đủ p99 từng operation, và 11/34 members có write reconciliation `REVIEW_REQUIRED`. Báo cáo cũng không đo đăng ký hoặc checkout invoice trong tải PCN. `capacity_accepted=false`.
- Kiểm tra harness: `python -m unittest discover -s benchmarks/phase2/kaggle -p test_benchmark.py -v` exit 0 (**14 tests PASS**). Đây chỉ là unit test cho benchmark tooling, không phải kết quả đo tải mới.
- Không chạy benchmark Kaggle/native mới: WSL Ubuntu hiện thiếu Node.js, PostgreSQL, RabbitMQ, Redis và Nginx; không cài thêm stack đo dài trong lượt đối soát này. Kết quả historical được giữ đúng provenance và giới hạn, không suy rộng sang năng lực production.

### T5 — Diễn tập trên demo

- Đã rà soát [deploy/vm/README.md](deploy/vm/README.md) và tham chiếu [docs/phase2-architecture/13-demo-10-phut.md](docs/phase2-architecture/13-demo-10-phut.md). Runbook xác định demo chạy trên VM riêng, dữ liệu được seed trên VM và không được seed/reset/xóa volume nếu chưa hỏi người giữ VM.
- Ngày 2026-12-02, chạy bản demo Docker cô lập `pet-t5-local` tại `http://localhost:18080`; chỉ bind loopback, không public/tunnel. Dữ liệu seed tổng hợp và volume riêng, không dùng stack/DB T1–T2. UI trả HTTP 200.
- Chạy 1 hành trình Playwright trên UI (Node 26.13.1): đăng nhập chủ nuôi, mở hồ sơ thú cưng Bi, đặt lịch khám tổng quát ngày 2026-12-10 lúc 10:30 (POST appointment 201); admin xác nhận, check-in, bắt đầu khám và lưu bệnh án (POST medical record 201); admin lập hóa đơn (POST invoice 201, mã `INV-137300d3-bf89-4498-916b-2469230b4e60`).
- Đăng nhập lại vai trò chủ nuôi: hóa đơn hiển thị ở trạng thái chờ thanh toán; thông báo chứa mã hóa đơn xuất hiện trong hộp thư. Reload `/owner/notifications` vẫn giữ thông báo và 18 thẻ thông báo. Không thực hiện/ghi nhận thanh toán.
- **Kết quả T5: PASS — 1 hành trình, 0 FAIL, 0 SKIP.** Không đưa mật khẩu/token/secret vào báo cáo; URL chỉ dùng trên máy này.

**Kết luận mục 2:** T4 đã được đối soát và QS-10 được cập nhật minh bạch thành SCREENING (chưa nghiệm thu); T5 diễn tập UI local đạt PASS.

## Mục 3 — Đồng bộ bằng chứng với QS

- Ngày 2026-12-02, đồng bộ ghi chú phạm vi T1/T2/T4 tại [docs/phase2-architecture/08-quality-scenarios.md](docs/phase2-architecture/08-quality-scenarios.md), trên branch `ops/receiver-t1-t2-20261202`, checkout `82b9ef6`. T1 Clinic 22/22 và Billing 12/12; T2 Notification runtime 16/16, nhưng UI 55/56 và E2E 17/18 nên không tuyên bố nghiệm thu toàn phần QS-15. QS-10 giữ nguyên SCREENING.
- **QS-30 vẫn PARTIAL:** lượt này chọn phương án đồng bộ tài liệu thay vì chạy restore drill. Chưa kiểm chứng mới grants `core_app`, bucket ảnh được phục vụ lại và khởi động lại toàn stack sau restore; không nâng trạng thái QS-30.
- Kiểm tra liên kết tài liệu sau cập nhật: `node --test tools/phase2/check-document-links.test.mjs`, exit 0 (**14 PASS, 0 FAIL, 0 SKIP**).
