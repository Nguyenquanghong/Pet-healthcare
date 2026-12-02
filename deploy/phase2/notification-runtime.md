# Notification: API, inbox, retry và import fixture

Notification sở hữu thông báo, trạng thái đọc/xóa, inbox/dedup và dữ liệu thu hồi phiên nhận qua event. Core chuyển /api/notifications đến Notification qua ServiceProxy; không fallback local writer khi downstream lỗi. Manual send xác minh quyền/recipient hiện tại qua Core private endpoint.

## Chạy kiểm trên hạ tầng thử

Theo [chuẩn bị chung](README.md), cần Node 24, service build, bốn container thử và Chromium nếu chạy UI. Suite cấp credential/RSA, chọn ports trống và quản lý các process của chính nó.

```powershell
npm run phase2:build
npm run phase2:up
npm run phase2:test:notification
npm run phase2:test:notification-runtime
npm exec -- playwright install chromium
npm run build -w frontend
npm run phase2:test:notification-ui
```

Notification unit/integration kiểm CRUD, inbox/manual-send, scope, duplicate, migration fixture và downstream outage. UI suite intercept API; muốn kiểm frontend với API/SQL/broker thật dùng `npm run phase2:test:e2e`.

## Runtime và cấu hình

Dùng [cấu hình strict](resilience-runtime.md), PHASE2_RUNTIME_REQUIRED=1 và các token riêng theo endpoint.

| Process | Cấu hình |
| --- | --- |
| Core API | DB Core, RSA signing config, NOTIFICATION_SERVICE_URL, CORE_NOTIFICATION_SEND_TOKEN |
| Notification API | DB Notification, JWT_PUBLIC_KEY/JWT_ISSUER/JWT_AUDIENCE/JWT_KEY_ID, CORE_SERVICE_URL, CORE_NOTIFICATION_SEND_TOKEN, PORT |
| Core relay | DB Core, BROKER_URL/BROKER_PREFIX; `npm run worker:notifications -w backend` |
| Notification consumer | DB Notification, BROKER_URL/BROKER_PREFIX; `npm run worker:built -w @nipopeto/notification` |

Notification không giữ JWT signing key. Service token dành riêng cho /internal/notifications/authorize-send; endpoint còn yêu cầu Bearer actor. Core kiểm tồn tại, role và dữ liệu recipient tại nguồn. Không mở private endpoint ra ingress public.

Trong Core composition, [currentAccount](../../backend/src/middleware/currentAccount.ts) xác minh tài khoản/role/passwordChangedAt trước request authenticated, kể cả trước gateway. Notification kiểm SessionRevocation local từ identity.sessions-revoked.v1. Đường đi thẳng tới Notification có độ trễ event và không thay thế mọi kiểm tài khoản hiện tại của Core ingress; không suy xác minh chữ ký thành thu hồi tức thì.

Core runtime relay và proof relay là hai process/schema khác nhau: `worker:notifications` dùng Core runtime outbox, `worker:built -w backend` dùng proof schema riêng. Không trộn client/connection string.

## Inbox và vòng đời sự kiện

- Producer commit nghiệp vụ cùng outbox; relay chỉ đánh published sau broker confirm.
- Consumer kiểm envelope/type, áp hiệu ứng và InboxEvent cùng transaction, ACK sau commit. Trùng eventId không tạo lại thông báo hoặc đưa read về sent.
- Lỗi permanent vào DLQ; transient dùng thang delay, không giữ consumer ngủ chặn message tiếp theo. Identity có queue/channel riêng để không chờ backlog notification.
- Category/type và branchId của thông báo dựa vào contracts; thông báo ở branch khác main giữ branch metadata tương ứng.
- Replay giữ nguyên eventId và phạm vi hữu hạn; xem [event/replay](README.md). Không dùng xóa inbox/purge queue để ép một lượt chạy đạt.

OUTBOX_CREATED_AFTER là filter dành cho suite Core worker trên DB thử giữ dữ liệu; worker chỉ nhận khi có PHASE2_TEST_CONFIRM=pet-phase2-p1-test và timestamp ISO UTC hợp lệ. Không dùng filter này để bỏ qua backlog trên deployment.

## Import Notification legacy trên fixture

[migrate-notifications.mjs](../../tools/phase2/migrate-notifications.mjs) chỉ nhận endpoint fixture định sẵn; không đọc .env hay nhận DB thật tùy ý. Suite runtime tạo legacy fixture có ID/read state/timestamps, kiểm export/import và collision.

```powershell
$env:PHASE2_TEST_CONFIRM = 'pet-phase2-p1-test'
$snapshot = 'test-results/phase2/notification-rehearsal-new.json'
node tools/phase2/migrate-notifications.mjs export $snapshot
node tools/phase2/migrate-notifications.mjs dry-run $snapshot
node tools/phase2/migrate-notifications.mjs import $snapshot
node tools/phase2/migrate-notifications.mjs verify $snapshot
```

Chọn tên output mới: export dùng exclusive create. CLI kiểm project, PostgreSQL 127.0.0.1:55432, database/role/schema và marker trước ghi. Dry-run kiểm field/hash/duplicate/collision; import row qua inbox+effect atomic với event ID xác định từ legacy ID. Cùng snapshot có thể resume sau lỗi; collision không bị overwrite. Verify cho phép chuyển sent→read và delete sau import, không phục sinh notice đã xóa.

Đây là rehearsal fixture, không quiesce writer thật hoặc cutover traffic. Chuyển ownership và rollback trước/sau mở ghi dùng [migration runbook](migration-runtime.md). Sau khi target có write mới, bật writer legacy lại không phải rollback an toàn.

```powershell
docker compose -f deploy/phase2/compose.test.yml stop
```

DB, volume và queue lỗi được giữ; artifact có fixture/token chỉ nằm trong test-results riêng. Một PostgreSQL/broker trên một host không tự chứng minh HA hoặc năng lực phục vụ.
