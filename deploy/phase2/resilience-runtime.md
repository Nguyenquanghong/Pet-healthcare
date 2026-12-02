# Cấu hình runtime, bảo vệ tải và chịu lỗi

Core, Clinic & Scheduling và Notification dùng package @nipopeto/runtime cho transport/admission/quan sát, không dùng chung repository hay Prisma client. [Hướng dẫn chạy](../../HUONG_DAN_CHAY.md) chọn topology Compose; runbook này mô tả env và hành vi runtime hiện tại.

## Cấu hình theo process

Bật PHASE2_RUNTIME_REQUIRED=1 cho API/worker đích. Factory tương thích trong proof suite không thay cấu hình deployment. Cấp env của đúng service, không nạp DATABASE_URL hoặc JWT private key của Core vào service khác.

| Process | Credential/JWT cần cấp |
| --- | --- |
| Core API | DB Core; JWT_PRIVATE_KEY/JWT_PUBLIC_KEY, JWT_ISSUER/JWT_AUDIENCE/JWT_KEY_ID; bốn token nghiệp vụ dưới đây; CLINIC_SERVICE_URL và NOTIFICATION_SERVICE_URL |
| Clinic API | DB Clinic; JWT public key/issuer/audience/kid; CORE_SERVICE_URL, CORE_DIRECTORY_TOKEN, CORE_BILLING_EVIDENCE_TOKEN, CLINIC_BILLING_TOKEN |
| Notification API | DB Notification; JWT public key/issuer/audience/kid; CORE_SERVICE_URL, CORE_NOTIFICATION_SEND_TOKEN |
| Core outbox worker | DB Core, BROKER_URL/BROKER_PREFIX; không cần signing key |
| Core billing worker | DB Core, RSA signing config, CLINIC_SERVICE_URL/CLINIC_BILLING_TOKEN |
| Clinic worker | DB Clinic, broker/prefix, CORE_SERVICE_URL/CORE_DIRECTORY_TOKEN; env BLOB_* khi dọn object |
| Notification worker | DB Notification, broker/prefix; không cần private key |

Các API cần REDIS_URL, RATE_LIMIT_NAMESPACE, RATE_LIMIT_KEY_SECRET và OBSERVABILITY_TOKEN. Token/limiter secret dài 32–512 ký tự. Namespace và HMAC secret đồng nhất giữa replica, ổn định qua restart. Token nội bộ phải khác nhau; strict startup từ chối dùng chung token.

| Token | Quyền |
| --- | --- |
| CORE_DIRECTORY_TOKEN | Core /internal/directory, gồm xác minh actor/pet và dữ liệu directory |
| CORE_BILLING_EVIDENCE_TOKEN | Core /internal/billing-operations/:id để xác minh terminal evidence |
| CLINIC_BILLING_TOKEN | Clinic /internal/billing-sources và /internal/billing-reservations |
| CORE_NOTIFICATION_SEND_TOKEN | Core /internal/notifications/authorize-send |
| OBSERVABILITY_TOKEN | /metrics; không cấp quyền nghiệp vụ |

Actor JWT vẫn cần ở endpoint yêu cầu actor. Service token không cấp quyền admin; projection không cấp quyền. Ingress public chặn /internal, /metrics và /health. Giá trị URL phải là HTTP(S) origin cố định, không path/query/userinfo.

## JWT, phiên và mật khẩu

Core ký RS256 với RSA ít nhất 2048 bit, cặp key khớp nhau. Clinic/Notification chỉ giữ public verifier; strict startup từ chối JWT_PRIVATE_KEY/JWT_SECRET. Verifier cố định algorithm, issuer/audience/kid, kiểm expiry, role/sub và token size. JWT_EXPIRES_IN mặc định 8 giờ; chưa có refresh token hoặc rotation nhiều key.

[Core currentAccount](../../backend/src/middleware/currentAccount.ts) kiểm tài khoản còn tồn tại, role hiện tại, passwordChangedAt và branch membership trước request authenticated. Token phát trước lần đổi mật khẩu bị từ chối theo iat. Clinic xác minh actor/ownership qua directory Core; Notification nhận identity.sessions-revoked.v1 vào SessionRevocation để kiểm local. Luồng event có độ trễ, nên đường ingress trực tiếp khác đường qua Core về mức cập nhật quyền. Rollout key/public verifier/issuer/audience/kid phải đồng bộ; token HS256 hoặc key cũ không tương thích cần đăng nhập lại.

Password dùng PBKDF2 SHA-256 210.000 vòng, giữ format hash/salt. Admission mặc định mỗi Core 2 hash đang chạy, 16 đang chờ, queue timeout 1.250 ms. HASH_CONCURRENCY, HASH_PENDING_LIMIT, HASH_QUEUE_TIMEOUT_MS điều chỉnh trong bounds; đầy queue/hết hạn trả 503. Hash đang chạy giữ slot đến khi xong dù HTTP đã timeout. Không hạ iterations để tăng số đo tải.

## Limiter và Redis

Nguồn policy: [Core limitRules](../../backend/src/composition/limitRules.ts), [shared limitPolicy](../../packages/runtime/src/limitPolicy.ts) và [limiter](../../packages/runtime/src/limiter.ts). Redis Lua kiểm mọi dimension trước khi tăng counter; key HMAC không chứa email/IP thô. TRUST_PROXY_CIDRS phải chỉ gồm proxy tin cậy; mặc định không tin X-Forwarded-For.

| Nhóm | Mặc định | Nơi đếm / khi Redis lỗi |
| --- | --- | --- |
| Owner/admin login | 1.000/IP + 30/account mỗi 15 phút | Redis; lỗi trả 503, Retry-After |
| Register | 300/IP mỗi 15 phút | Redis; lỗi trả 503 |
| Activation/inspect write | 300/IP mỗi 15 phút | Redis; lỗi trả 503 |
| Đổi mật khẩu | 10/actor + 200/IP mỗi 15 phút | Redis; lỗi trả 503 |
| Public rescue report | 20/IP + 5/token mỗi 15 phút, 20/token mỗi ngày | Redis; lỗi trả 503 |
| Domain GET/HEAD | 3.000/IP + 600/actor mỗi phút, mỗi service | Bộ nhớ từng instance; không round trip Redis |
| GET/HEAD thuộc auth/public, gồm /auth/me | 3.000/IP + 600/actor mỗi phút | Redis; lỗi dùng giới hạn local 300/IP + 60/actor mỗi phút, X-Service-Degraded: redis |
| Domain write | 1.000/IP + 120/actor mỗi phút, mỗi service | Redis; lỗi trả 503 |

429 có Retry-After; /me không dùng quota login. API_READ_*, API_WRITE_*, AUTH_* và RESCUE_REPORT_* là các ngưỡng cấu hình được source sử dụng. Policy phải được giữ nhất quán khi so tải.

Domain read quota là per-instance, nên tổng quota tăng theo số replica. MemoryWindows có giới hạn số entry và loại cửa sổ cũ khi đầy; đây không phải shared quota. Fallback read khi Redis lỗi có map tối đa 4.096 keys và từ chối khi đầy. Redis client không dùng offline queue, command queue tối đa 256, timeout mặc định 350 ms. Write không fallback sang limiter bộ nhớ.

## Health, backlog, deadline và shutdown

- /health/live phản ánh process. /health/ready kiểm DB riêng/migration mà probe yêu cầu; Redis/broker lỗi có thể báo degraded thay vì loại bỏ API vẫn đọc hoặc ghi outbox được.
- Probe refresh nền và timeout SQL hữu hạn; API không tự migrate/seed tại startup. Admission từ chối write khi evidence DB/backlog thiếu, lỗi hoặc cũ từ 6 giây.
- Outbox soft mặc định 10.000 báo degraded, hard 20.000 từ chối write bằng 503. OUTBOX_* có bounds, soft nhỏ hơn hard. In-flight/cache có thể vượt ngưỡng; đây là admission, không phải constraint dung lượng tuyệt đối. Không tự xóa backlog hoặc release HELD theo tuổi.
- DB_POOL_LIMIT mặc định 4/process, bounds 1–32; pool wait mặc định 2 giây và connect timeout 2 giây. HTTP deadline mặc định 10 giây; Node request/header/keepalive lần lượt 15/10/5 giây. Timeout nội bộ riêng nằm ở [service-calls.json](service-calls.json).
- Deadline 503/Retry-After không chứng minh SQL/PBKDF2 đã hủy hoặc write đã rollback. Create/billing phải giữ durable key, tra operation/trạng thái trước khi gửi intent khác.
- SIGTERM/SIGINT ngừng nhận request, drain rồi disconnect DB. Worker drain SQL/ACK và đóng channel. Forced kill không chạy drain; lease/inbox/retry bảo vệ phục hồi. Test Windows có parent IPC riêng, không có HTTP debug/shutdown endpoint.

## Proxy, ảnh và ngân sách tài nguyên

Compose/VM dùng Core ingress; [nginx.split.conf.example](nginx.split.conf.example) là topology tham khảo đi thẳng service, cần tự đánh giá kiểm quyền khi dùng. GET có thể failover giữa replica; không bật non_idempotent retry. POST không rõ kết quả phải được client tra/retry bằng durable key. Private endpoint vẫn kiểm token/actor dù listener chỉ nằm mạng private.

Ảnh dùng bucket S3-compatible và metadata/audit trong Clinic DB. Cấu hình BLOB_ENDPOINT/BLOB_PUBLIC_ENDPOINT, BLOB_BUCKET/BLOB_REGION, BLOB_ACCESS_KEY/BLOB_SECRET_KEY, BLOB_URL_TTL_SECONDS và MEDICAL_IMAGE_RETENTION_DAYS theo [Clinic runbook](clinic-runtime.md). Mọi replica phải truy cập cùng bucket; không dùng disk cục bộ API làm nguồn ảnh chung. Bucket lỗi không được biến thành thành công giả ở API ảnh.

| Ví dụ deployment, DB_POOL_LIMIT=4 | Trần pool ứng dụng |
| --- | --- |
| 2 Core API + outbox worker + billing worker | 16 Core |
| 2 Clinic API + worker | 12 Clinic |
| 1 Notification API + worker | 8 Notification |
| Tổng | 36, cộng migration/admin/control/headroom |

Đây là phép tính cấu hình, không phải benchmark capacity. Nhân replica vừa thêm event loop vừa có thể tăng pool; muốn đo scale-out cùng ngân sách cần giữ tổng tài nguyên/pool tương đương. Một host DB/broker/Redis hoặc một VM vẫn là điểm lỗi chung.

## Quan sát và chạy kiểm

/metrics cần X-Service-Token=OBSERVABILITY_TOKEN trên mạng private. Metric gồm HTTP histogram theo route/status, hash queue, Redis/local/degraded/reject, DB availability/own-role lock waits, outbox age/retry, billing pending, queue/DLQ/retry, CPU/RSS/event loop. Giá trị queue không biết là -1. Request ID đi qua HTTP/envelope/log; eventId/operationId là dữ liệu log, không metric label.

```promql
histogram_quantile(0.95, sum by (service, route, le) (rate(pet_http_duration_seconds_bucket[5m])))
```

[Observability](../../docs/phase2-architecture/10-observability.md) và [alerts.json](alerts.json) định nghĩa cách đọc/cảnh báo. VM có hướng dẫn Prometheus/Grafana ở [VM runbook](../vm/README.md); sự có mặt dashboard chưa chứng minh mọi target đang scrape đúng.

```powershell
npm ci
npm run phase2:build
# Windows:
npm run phase2:prepare:nginx
npm run phase2:up
npm run phase2:test:resilience
# Hoặc toàn bộ:
npm run phase2:verify
```

Linux dùng nginx đã cài, P6_NGINX_BINARY có thể chọn executable. Hạ tầng thử có bốn container theo [runbook chung](README.md). Suite tự cấp key/credential/namespace; chỉ dừng/restart process/container thuộc run. Không reset dữ liệu/quota hoặc restart để che child exit; giữ raw log và exit/signal cùng source/config của lượt chạy.

[braces PATCH-NOTES](../../tools/vendor/braces/PATCH-NOTES.md) mô tả local dependency patch và regression. Build/test hoặc audit không thay đánh giá bảo mật deployment, HA, long load, ngân hàng/mail thật hay live cutover.
