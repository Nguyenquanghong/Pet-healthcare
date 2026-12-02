# Chạy và kiểm thử ba service trên hạ tầng thử riêng

Các runbook trong thư mục này hướng dẫn kiểm Core, Clinic & Scheduling và Notification bằng source hiện tại. Cách chạy ứng dụng bằng Compose nằm ở [HUONG_DAN_CHAY](../../HUONG_DAN_CHAY.md); triển khai Linux nằm ở [VM runbook](../vm/README.md). Hạ tầng dưới đây là project thử riêng, không phải cấu hình đưa traffic hoặc dữ liệu đang dùng sang deployment mới.

## Chuẩn bị

Cần Node 24/npm 11, Docker/Compose với Linux containers. Suite browser cần Chromium Playwright; suite resilience/migration cần nginx. Windows dùng `npm run phase2:prepare:nginx` để lấy executable pin/hash vào test-results; Linux dùng nginx đã cài và có thể đặt P6_NGINX_BINARY.

[compose.test.yml](compose.test.yml) tạo project **pet-phase2-p1-test** gồm bốn container:

| Hạ tầng | Endpoint trên host |
| --- | --- |
| PostgreSQL 16 | 127.0.0.1:55432 |
| RabbitMQ | 127.0.0.1:5679 |
| Redis | 127.0.0.1:6389 |
| Bucket ảnh S3-compatible | 127.0.0.1:55333 |

Các cổng này phải trống. [test-project.mjs](../../tools/phase2/test-project.mjs) kiểm đủ bốn container, label project và endpoint DB trước khi suite mở client/ghi dữ liệu. Suite tiếp tục kiểm database, role và marker; không nạp connection string của DB ứng dụng đang dùng.

```powershell
npm ci
npm run phase2:build
npm run phase2:up
npm run phase2:test:contracts
npm run phase2:test:architecture
npm run phase2:test:integration
```

Sau khi chuẩn bị Chromium/nginx, `npm run phase2:verify` chạy bộ build/contracts/boundaries và các suite integration, Notification, Clinic, Billing, runtime, resilience, migration, E2E. Chạy các suite/build tuần tự trên Windows để tránh Prisma DLL đang được process khác dùng.

## Chọn runbook và suite

| Mục đích | Hướng dẫn | Lệnh tại root |
| --- | --- | --- |
| Cấu hình JWT, credential, limiter, health, pool và metrics | [Runtime/resilience](resilience-runtime.md) | `npm run phase2:test:resilience` |
| Directory, appointment, medical record và transaction Clinic | [Clinic](clinic-runtime.md) | `npm run phase2:test:clinic` |
| Inbox, manual send, retry/replay và legacy import fixture | [Notification](notification-runtime.md) | `npm run phase2:test:notification-runtime` |
| Reservation, operation, reconciler và 202 pending | [Billing](billing-runtime.md) | `npm run phase2:test:billing` |
| UI theo màn hình và kiểm với API thật | [Frontend](frontend-runtime.md) | `npm run phase2:test:e2e` |
| Migration, đối soát, backup/restore và rollback rehearsal | [Migration](migration-runtime.md) | `npm run phase2:test:migration` |
| Gỡ trigger/queue của projection đã ngừng dùng | [Migration A](migration-a-runbook.md) | Theo runbook trên đúng stack đích |
| Gói source có hash và kiểm bản giải nén | [Source package](handoff-runtime.md) | `npm run phase2:handoff:package` |
| Build image trên máy phát triển | [Docker build](docker-local-build.md) | Chọn Compose theo hướng dẫn chạy |

Các schema/client trong backend/prisma/phase2 là proof fixture riêng. `npm run worker:built -w backend` chạy proof relay; Core runtime dùng `worker:notifications` và `worker:billing`. Không trộn proof schema/client với runtime app. Cấu hình từng process và lệnh worker nằm trong runbook tương ứng.

## Event, artifact và kết thúc

Core/Clinic sở hữu outbox riêng; Notification sở hữu inbox và dữ liệu thông báo. Broker confirm khác consumer ACK: inbox/effect commit rồi mới ACK. Thang retry mặc định hiện tại là 1 giây, 5 giây, 30 giây, 2 phút, 10 phút; lỗi permanent hoặc hết thang vào DLQ. Xem [ADR-P03](../../phase2-plan/architecture-work/adr-p03-messaging-retry.md).

Replay bằng broker URL/prefix và queue được chọn rõ ràng:

```powershell
node tools/phase2/replay-event.mjs <consumer-queue> <eventId>
# Hoặc một nhóm hữu hạn, theo thứ tự đầu DLQ:
node tools/phase2/replay-event.mjs <consumer-queue> --all --max 100
```

Script yêu cầu BROKER_URL từ environment; giữ eventId, kiểm envelope và confirm trước ACK. Đầu DLQ không hợp lệ được giữ để xử lý.

Test dùng UUID fixture/namespace, giữ dữ liệu và volume; chỉ xóa queue của run khi cả ready và unacknowledged bằng 0. Queue lỗi, DB/dump và raw log nằm trong test-results riêng của lượt chạy. Giữ log/exit code của child bất thường để điều tra; một lượt chạy lại không thay kết quả lỗi trước đó.

Khi không còn suite dùng hạ tầng:

```powershell
docker compose -f deploy/phase2/compose.test.yml stop
```

Lệnh stop giữ volume/dữ liệu. Một PostgreSQL host, broker và VM chung vẫn chia sẻ tài nguyên/điểm lỗi. Kiểm đúng đắn không tự chứng nhận HA, khả năng chịu tải hoặc live cutover; dùng [ma trận kiểm chứng](../../phase2-plan/04-validation-and-cutover.md) và artifact của từng lượt để xác định phạm vi.
