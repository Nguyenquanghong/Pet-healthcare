# Runtime flows

Các luồng dưới đây mô tả hành vi trong code; giao thức đầy đủ và các invariant I01–I12 nằm ở [phase2-plan/02-contracts-and-consistency.md](../../phase2-plan/02-contracts-and-consistency.md).

## 1. Ghi nghiệp vụ → outbox → broker → inbox (at-least-once)

```mermaid
sequenceDiagram
  participant C as Client
  participant API as Clinic API
  participant DB as Clinic DB
  participant R as clinic-worker relay
  participant MQ as RabbitMQ
  participant W as Consumer (vd notification-worker)
  participant NDB as Notification DB
  C->>API: PATCH /api/appointments/:id/status (JWT, expectedRevision)
  API->>DB: BEGIN; lock appointment; kiểm revision/slot/reservation
  API->>DB: UPDATE appointment + BookingStatusEvent
  API->>DB: INSERT OutboxEvent (notification.requested.v1)
  API->>DB: COMMIT
  API-->>C: 200 (không chờ broker)
  R->>DB: claim batch FOR UPDATE SKIP LOCKED, lease 30s
  R->>MQ: publish persistent, mandatory, publisher confirm
  MQ-->>R: confirm
  R->>DB: publishedAt (chỉ chủ lease hiện hành)
  MQ->>W: deliver (manual ACK)
  W->>NDB: BEGIN; INSERT InboxEvent(consumer,eventId) unique; tác dụng nghiệp vụ; COMMIT
  W-->>MQ: ACK sau commit
```

| Lỗi                                                 | Hành vi                                                                                                                                                                                                                                        | Nguồn                                                                                                            |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Broker dừng                                         | API vẫn commit nghiệp vụ và outbox trong giới hạn backlog (admission 503 khi vượt); relay backoff tối đa 60s, rồi gửi lại                                                                                                                      | `services/clinic/src/infrastructure/messaging/relay.ts`, `packages/runtime/src/limitPolicy.ts` (backlog admission) |
| Crash sau confirm, trước khi đánh dấu `publishedAt` | Gửi lại; inbox chặn tác dụng trùng                                                                                                                                                                                                             | `packages/messaging/src/relay.ts`, inbox unique `(consumer, eventId)`                                                                   |
| Consumer lỗi tạm thời (P03)                         | Publish vào `<queue>.retry.<ms>ms` (TTL, dead-letter về `<queue>`), message kế tiếp chạy ngay; thang 1 s, 5 s, 30 s, 2 phút, 10 phút (`BROKER_RETRY_DELAYS_MS`), hết thang thì vào `<queue>.dlq`; chỉ ACK bản gốc sau khi bản mới được confirm | `packages/messaging/src/consumer.ts`, `packages/messaging/src/retry.ts`                                               |
| Lỗi vĩnh viễn, sai schema, loại không nhận          | Vào `<queue>.dlq` ngay lần đầu (`p2-failure=permanent`); mỗi service liệt kê mã vĩnh viễn, lỗi lạ được retry                                                                                                                                   | `services/notification/src/messagingErrors.ts`, `services/clinic/src/infrastructure/messaging/messagingErrors.ts`                                                                              |
| Sửa xong lỗi                                        | `replayEvent` phát lại **một** event từ DLQ; `replay-event.mjs <queue> --all [--max N]` phát lại theo thứ tự, dừng ở event hỏng hoặc lặp; giữ nguyên `eventId`                                                                                 | `packages/messaging/src/replay.ts`, `tools/phase2/replay-event.mjs`                                                                                       |

Clinic worker dùng kết nối relay persistent và batch mặc định 50, cấu hình qua `CLINIC_RELAY_BATCH` (1–500); mỗi event vẫn có publisher confirm/mandatory riêng. Outbox lease không biến delivery thành exactly-once. Sau business commit, consumer ACK; nếu chuyển message lỗi sang retry/DLQ, chỉ ACK bản gốc sau publish-confirm của bản chuyển. Confirm thất bại giữ bản gốc unacknowledged.

Kiểm crash/confirm/ACK/replay bằng [messaging package](../../packages/messaging), [broker proof](../../tools/phase2/proof.test.mjs) và [Notification proof](../../tools/phase2/notification.test.mjs). `proof.test.mjs` có kịch bản dừng broker; [billing proof](../../tools/phase2/billing.test.mjs) có kịch bản kill Core sau reservation HELD rồi reconciler tiếp tục operation. Chạy theo [runbook](../../deploy/phase2/README.md); không suy các kịch bản đã đạt nếu chưa có kết quả của lượt chạy.
## 2. Đường đọc danh sách lịch (authoritative, authorize trì hoãn)

```mermaid
sequenceDiagram
  participant UI
  participant Clinic
  participant Core
  UI->>Clinic: GET /api/appointments (qua gateway Core)
  Note over Clinic: breaker tới Core đóng và đường dẫn nằm trong 3 GET danh sách
  Clinic->>Clinic: SQL nguồn, snapshot RepeatableRead (1 batch)
  Clinic->>Core: authorize một lần kèm petId/ownerId của trang
  Core-->>Clinic: quyết định + snapshot tên (cùng một lần đọc)
  Clinic-->>UI: 200 (hoặc 401/403/503, không có dòng dữ liệu nào lọt ra)
```

- Danh sách lịch/bệnh án/ảnh đọc bảng nguồn; không dùng projection CQRS, read token hoặc projector. Nguồn: [authoritative lists](../../services/clinic/src/infrastructure/queries/authoritativeLists.ts) và [ADR-CQRS-06](../../phase2-plan/cqrs/evidence/adr-cqrs-06.md). DirectoryProjection tra cứu tên là cơ chế riêng, không phải projection danh sách lịch.
- `/appointments`, `/medical-records`, `/medical-records/images` đọc dữ liệu trước rồi gọi Core `authorize` **một** lần ([ADR-P12](../../phase2-plan/architecture-work/adr-p12-deferred-list-authorization.md)). Response 2xx mà Core chưa xác nhận thì đổi thành 503 (fail-closed). Đường ghi, route có id, `/calendar`, HEAD, và khi breaker không đóng thì vẫn hỏi Core trước khi chạm DB.
- Quyền luôn được kiểm tại nguồn, nên không có cache TTL và không bỏ bước kiểm thu hồi phiên ([ADR-05](07-adr-index.md)).

Kiểm số lời gọi Core và fail-closed bằng [directory-cache test](../../tools/phase2/directory-cache.test.mjs), [Clinic scope test](../../tools/phase2/clinic-scope.test.mjs) và [Clinic proof](../../tools/phase2/clinic.test.mjs). Core ngừng làm các GET danh sách Clinic trả 503 vì quyền luôn hỏi nguồn; đây là đánh đổi của [ADR-P13](../../phase2-plan/architecture-work/adr-p13-local-read-authorization.md). Thực thi nằm ở `services/clinic/src/http/scope.ts` và `services/clinic/src/infrastructure/core/directory.ts`.
## 3. Activity dashboard

`GET /api/dashboard/clinic/activity` chỉ admin có quyền hiện hành; route hỏi Core cả khi cache hit. `ClinicActivityQueries` dùng mode `source` mặc định (GROUP BY bảng nguồn, snapshot RepeatableRead read-only) hoặc `cached` (TTL tuyệt đối 5 giây từ khi bắt đầu snapshot). Query có from/to, groupBy, category và branchId tùy chọn; cache key gồm chi nhánh. Không có mode summary/control đang chạy.

Budget request 2.500 ms, SQL tối đa 1.500 ms, tối đa hai source read đồng thời mỗi API; cached mode giới hạn 128 entry, một compute và tổng tối đa bốn waiter/coalescer. Quá tải/lỗi nguồn trả 503, không số 0 giả; response no-store kèm metadata freshness. Nguồn: `services/clinic/src/infrastructure/queries/clinicActivity.ts`, [Clinic README](../../services/clinic/README.md), `npm run activity:test:unit` và `npm run activity:test:postgres -- --help`.

## 4. Lập hóa đơn cho lịch khám (giao dịch liên service không dùng 2PC)

Từ trang lịch hẹn, nhân viên có quyền `billing.manage` có thể mở **Hóa đơn / Thanh toán** cho lịch đã hoàn thành. Trang hóa đơn tra theo `appointmentId`: nếu đã có hóa đơn thì mở chi tiết; nếu chưa có thì chọn sẵn dịch vụ trong form chốt phí. Tra cứu thất bại sẽ chặn form và cho phép thử lại. Chi tiết hóa đơn chưa thanh toán bằng tiền mặt/chuyển khoản có nút xác nhận thu tiền; việc xác nhận vẫn yêu cầu nhân viên kiểm tra tiền thực nhận.

Consumer Clinic phân loại `BILLING_TERMINAL_CONFLICT` là lỗi permanent: sự kiện đi vào DLQ ngay để điều tra, thay vì thử lại toàn bộ thang retry. Lỗi tạm thời và `BILLING_RESERVATION_REQUIRED` vẫn được retry.

```mermaid
sequenceDiagram
  participant UI
  participant Core
  participant Clinic
  participant MQ as RabbitMQ
  UI->>Core: POST /api/invoices + Idempotency-Key
  Core->>Core: BillingOperation PREPARING (commit)
  Core->>Clinic: prepare(operationId, appointmentId, revision) — internal token
  Clinic->>Clinic: lock appointment; reservation HELD + snapshot
  Clinic-->>Core: snapshot
  Core->>Core: lock operation PREPARING → invoice + COMMITTED + outbox (1 transaction)
  Core-->>UI: 201 invoice (hoặc 202 + operationId nếu quá deadline)
  Core->>MQ: billing.invoice-issued.v1 (relay)
  MQ->>Clinic: finalize idempotent → INVOICED
```

| Trạng thái         | Quy tắc                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Core operation     | `PREPARING → COMMITTED` hoặc `PREPARING → ABORTED`; không hồi sinh. Abort và commit khóa cùng một hàng nên chỉ một bên thắng    |
| Clinic reservation | `HELD → INVOICED` hoặc `HELD → RELEASED`. Chỉ release sau khi Core đã ABORTED bền vững; timeout hay 404 không đủ làm bằng chứng |
| Phục hồi           | `core-billing` reconciler có lease/backoff; UI tra `GET /api/operations/:id` khi nhận 202                            |

Prepare cần service credential và ngữ cảnh actor; finalize qua HTTP hỏi Core terminal evidence bằng scope riêng, không tin trạng thái do caller gửi. Event terminal cũng reconcile idempotent. Invariant và test nguồn: [billing operation](../../backend/src/domain/billing/operation.ts), [Clinic billing HTTP](../../services/clinic/src/http/billingApi.ts), [billing proof](../../tools/phase2/billing.test.mjs) và [runbook](../../deploy/phase2/billing-runtime.md).

## 5. Directory projection (Clinic tra cứu owner/pet/staff)

- Core phát `directory.owner-upserted.v1`, `directory.pet-upserted.v1`, `directory.staff-upserted.v1` (có `sourceVersion`).
- Clinic inbox ghi `DirectoryProjection` theo `sourceVersion` tăng dần; thiếu dữ liệu thì hydrate qua Core directory API nội bộ.
- Projection chỉ dùng cho search/`related`. Quyền truy cập luôn kiểm theo dữ liệu nguồn và JWT ([ADR-05](07-adr-index.md)).

Nguồn: [directory sync](../../services/clinic/src/infrastructure/core/directorySync.ts), [Clinic inbox](../../services/clinic/src/infrastructure/messaging/inbox.ts) và [Clinic proof](../../tools/phase2/clinic.test.mjs).

## 6. Mã lỗi và admission

| Tình huống                                                                            | Trả về                                       | Vì sao                                                                                               |
| ------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Body bị parser từ chối                                                                | 4xx của parser (400, 413, 415), text cố định | Lỗi của bên gọi, không phải bug hay outage (`requestFault`)                                          |
| Dependency không trả lời, lỗi DB tạm thời, breaker đang từ chối                       | 503 kèm `Retry-After`                        | Gửi lại cùng request có thể thành công. SQLSTATE được phân loại ở `packages/runtime/src/failures.ts` |
| Không xác minh được điều kiện nhận lệnh ghi (Redis, DB, backlog), hoặc backlog đã đầy | 503 kèm `Retry-After` 2–5 s                  | Fail closed cho ghi (`packages/runtime/src/limitPolicy.ts`)                                                 |
| Vượt rate limit                                                                       | 429 kèm `Retry-After`                        | Theo cửa sổ của limiter                                                                              |
| Lỗi không lường trước                                                                 | 500 `INTERNAL_ERROR`                         | Là bug; log chỉ có tên lớp lỗi và mã                                                                 |

503 tính vào alert `Http5xxRatioHigh`, 4xx của parser không tính ([observability](10-observability.md)). Quy ước trên áp runtime tách; composition legacy khi tắt runtime có error handler tương thích riêng, không được dùng để suy hành vi strict. Nguồn: `services/clinic/src/http/errors.ts`, `packages/runtime/src/requestFault.ts`, `backend/src/legacy/app.ts` và [resilience runbook](../../deploy/phase2/resilience-runtime.md).
