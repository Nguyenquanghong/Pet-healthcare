# Notification

API/worker Express/TypeScript có database và Prisma client riêng. Sở hữu hộp thư và xử lý sự kiện qua inbox; không đọc DB Core/Clinic. Public API được Core Gateway chuyển tiếp. Contract tại [`openapi.json`](openapi.json).

- `GET /api/notifications`: `items/pagination/counts/related`, filter `q/id/status/category`, page 1, mặc định 20, tối đa 100, thứ tự createdAt/id ổn định.
  `category` là tab hộp thư trong `@nipopeto/contracts` (`notificationCategories`): appointments, hotel, medical, billing, rescue, promo. `booking_status_updated` thuộc hotel khi có `relatedBookingId`, ngược lại thuộc appointments. `counts` có `category:<tab>` cho tab khác 0 và `category:all`; số đếm tab không phụ thuộc tab đang chọn.
- `GET /api/notifications/unread-count`: `{ unread, asOf }`; lỗi DB trả 503.
- `PATCH /api/notifications/read-all`, `PATCH /api/notifications/:id/read`, `DELETE /api/notifications/:id`.
- `POST /api/notifications/send`: staff/admin có quyền `notification.send`, body `{recipientOwnerId,title,message}`, header `Idempotency-Key` bắt buộc. Trả 201 sau transaction; key khác content trả 409. Kiểm actor/recipient hiện tại qua Core trước ghi mới; Core lỗi trả 503, không tạo dedup mồ côi. Retry đã commit trả response cũ, kể cả thông báo đã xóa.

Owner chỉ thấy hộp thư của `sub`; staff/doctor/admin dùng hộp thư admin theo scope quyền.
Query không thay scope. Inbox tồn tại sau delete; replay không hồi sinh thông báo.
Inbox/effect và manual send/dedup đều commit cùng transaction. Dedup chưa có TTL.

API cần `DATABASE_URL` chỉ DB Notification, `PORT` mặc định 5102,
`JWT_PUBLIC_KEY` PEM RSA >=2048 bit, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_KEY_ID`;
manual send cần `CORE_SERVICE_URL` là origin Core và `CORE_NOTIFICATION_SEND_TOKEN`
credential riêng dài 32–512 ký tự. Chỉ verify RS256 có exp/issuer/audience/role.
Không cấp private key hoặc HMAC signing secret cho Notification. Core có chế độ
RS256 tương thích; xem [runbook](../../deploy/phase2/notification-runtime.md).
API mặc định bind `127.0.0.1:5102`, đổi bằng `HOST`/`PORT`. Script workspace không tự đọc dotenv; cấp biến qua shell/Compose. Strict runtime cần Redis/broker và cấu hình quan sát, từ chối cấu hình không đủ.
Chế độ tương thích thiếu auth chỉ có health, protected API trả 503; cấu hình dở dang
làm startup thất bại. Readiness kiểm Notification/InboxEvent/RequestDedup.

Worker dùng `DATABASE_URL`, `BROKER_URL`, `BROKER_PREFIX` (mặc định `nipopeto.v1`),
không cần khóa ký/token actor. `npm run worker:built -w @nipopeto/notification`.
Durable queues, ACK sau commit, retry/DLQ/selected replay theo runbook. ID do
producer tạo; metadata/status/timestamps giữ nguyên, không FK DB khác.

Build rồi dùng `npm run phase2:up`, `npm run phase2:verify` và
`npm run phase2:test:notification-ui` (cần build frontend và Chromium Playwright).
Guard kiểm host/port/project/DB/role/marker trước migrations/writes. Giữ rows/volume;
không dùng seed/reset/down-v. UI tests intercept mọi API; HTTP/PG/broker tests dùng
runtime thật. Dùng [Docker ba service](../../README.md#chạy-local-ba-service-bằng-docker) cho local. Sau `npm ci` và `npm run phase2:build` tại root, API có thể chạy bằng `npm run start:built -w @nipopeto/notification`; worker riêng qua `worker:built` với cấu hình tương ứng.

Export/dry-run/import/verify legacy fixture có checksum và resume, giữ ID/read/time,
không overwrite collision. Đây là rehearsal riêng; dữ liệu đang dùng cần quy trình backup/restore, đối soát và cutover trong [runbook migration](../../deploy/phase2/migration-runtime.md).
