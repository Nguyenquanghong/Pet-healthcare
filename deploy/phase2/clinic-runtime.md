# Clinic: chạy và kiểm transaction, directory, ảnh y tế

Clinic sở hữu appointment khám/Spa, medical record/image, billing reservation, lịch sử trạng thái và directory projection cho tìm kiếm. Core là gateway và nguồn xác minh tài khoản/pet; Clinic không dùng SQL/client để đọc DB Core. [Kiến trúc Clinic](../../docs/phase2-architecture/03-c4-components-clinic.md) mô tả các port/adapter.

## Chuẩn bị và chạy suite

Làm bước chuẩn bị trong [runbook thử](README.md): Node 24, Docker với bốn container thử, shared package và service đã build. Suite tạo RSA/credential/ports/fixture của riêng nó; không cần chép secret của deployment.

```powershell
npm run phase2:build
npm run phase2:up
npm run phase2:test:clinic
# Các ca branch scope chạy trong bộ kiểm kiến trúc:
npm run arch:check
```

Wrapper kiểm đúng project, endpoint, database/role/marker trước migrate/SQL. Clinic suite chạy nhiều process Clinic cùng DB, Core HTTP và worker thật. Mỗi lượt dùng UUID mới, giữ dữ liệu/volume và queue lỗi. Unit hoặc UI intercept không thay thế kiểm PostgreSQL/broker thật.

## Cấu hình runtime

Dùng bộ credential theo từng quyền trong [runtime/resilience](resilience-runtime.md), bật PHASE2_RUNTIME_REQUIRED=1. Core giữ JWT private/public key; Clinic chỉ giữ public key, issuer/audience/kid.

| Process | Cấu hình |
| --- | --- |
| Core API | DATABASE_URL Core, cấu hình ký JWT, CLINIC_SERVICE_URL, CLINIC_BILLING_TOKEN và token nội bộ theo scope |
| Clinic API | DATABASE_URL Clinic, JWT verifier-only, CORE_SERVICE_URL, CORE_DIRECTORY_TOKEN, CORE_BILLING_EVIDENCE_TOKEN, CLINIC_BILLING_TOKEN, PORT |
| Core outbox relay | DB Core, BROKER_URL/BROKER_PREFIX; `npm run worker:notifications -w backend` |
| Clinic worker | DB Clinic, broker/prefix, CORE_SERVICE_URL/CORE_DIRECTORY_TOKEN; `npm run worker:built -w @nipopeto/clinic` |
| Notification worker | DB Notification, broker/prefix; `npm run worker:built -w @nipopeto/notification` |

API và worker cần env của đúng process, không dùng chung connection string. Worker Clinic cần Core directory source; CLINIC_PROOF_ONLY=1 chỉ dùng cho transport fixture, không dùng cho deployment.

Để chạy API đã build sau khi áp migration bằng quy trình deploy:

```powershell
npm run start:built -w @nipopeto/clinic
```

Core chuyển request Clinic sang service khi đã cấu hình URL; downstream lỗi không fallback sang writer clinical legacy. Private directory/billing/bootstrap yêu cầu credential và actor khi endpoint cần actor; ingress public không mở /internal.

## Directory, scope và đường đọc

Core tăng directory_revision và ghi outbox cùng transaction với thay đổi User/Pet. Queue Clinic được khai trước export/backfill. [backfill.ts](../../services/clinic/src/infrastructure/messaging/backfill.ts) nhập theo page với stable inbox ID; worker hydrate dữ liệu tìm kiếm đầy đủ qua HTTP Core trước transaction inbox. Tombstone/sourceVersion ngăn event cũ làm sống lại dữ liệu đã xóa. Event wire chỉ mang trường cho phép, không password/token/medical notes.

Directory projection chỉ phục vụ tìm kiếm; lag có thể làm search tạm cũ. Quyền và related DTO được kiểm với Core hiện tại. Ba GET danh sách được [authorize trì hoãn](../../phase2-plan/architecture-work/adr-p12-deferred-list-authorization.md) sau khi biết trang dữ liệu, rồi fail-closed nếu Core không xác minh được. Đường ghi, route theo ID và calendar giữ scope của mình. Staff/doctor được giới hạn theo branch membership; admin/owner giữ policy tương ứng.

Danh sách/lịch đọc trực tiếp bảng nguồn; appointment read projection, projector và projected/shadow mode đã gỡ. Activity còn source/cached. Không đánh đồng directory projection tìm kiếm với read model CQRS đã ngừng dùng.

## Transaction, capacity và retry

- Clinic giữ các bất biến khám/Spa trong một DB: slot capacity theo branch/resource, chống trùng pet/bác sĩ, revision/history và khóa hàng cho lifecycle.
- Tạo bệnh án gắn appointment, completion/history và outbox cùng transaction. Revision cũ trả 409; authorship do server xác định. Gắn bệnh án không được hoàn tất lịch ngoài chi nhánh actor.
- HELD/INVOICED reservation chặn mutation xung đột. Billing dùng operation ở Core và reservation/terminal ở Clinic; xem [Billing](billing-runtime.md).
- Create có Idempotency-Key; hash nội dung normalize, kết quả, nghiệp vụ và outbox commit cùng nhau. Retry cùng key qua replica trả cùng resource; đổi nội dung cùng key trả 409. Timeout không chứng minh write rollback; giữ key và đọc lại trạng thái.
- Availability phải dùng capacity đúng branch ngay cả slot chưa có booking. Đổi capacity đồng thời với create/cancel/reschedule cần kiểm DB thật; test read-only không chứng minh bất biến này.

## Object storage và ảnh

Ảnh dùng Claim Check: metadata/audit trong Clinic DB, bytes trong bucket S3-compatible; đọc trả URL ký có hạn. Cấp BLOB_ENDPOINT, BLOB_PUBLIC_ENDPOINT, BLOB_BUCKET, BLOB_REGION, BLOB_ACCESS_KEY/BLOB_SECRET_KEY cho API/worker cần dùng bucket. BLOB_URL_TTL_SECONDS mặc định 300; MEDICAL_IMAGE_RETENTION_DAYS mặc định 30. Worker dọn object theo thời hạn giữ qua BLOB_CLEANUP_INTERVAL_MS.

Endpoint public của bucket phải đúng origin trình duyệt truy cập được, dùng TLS khi trang chạy HTTPS. Bucket lỗi làm thao tác ảnh không phục vụ được; không lấy disk cục bộ của một API replica làm nguồn ảnh chung. Xem [deployment](../../docs/phase2-architecture/06-deployment.md) và [ADR ảnh](../../phase2-plan/architecture-work/adr-aq09-image-retention.md).

## Migration và kết thúc

Migrate bằng deploy/suite đúng DB Clinic; không áp proof schema lên DB runtime. Sau khi Clinic nhận ghi, đổi route về writer cũ không phải rollback dữ liệu. Quy trình chuyển ownership, đối soát và xử lý sau mở ghi nằm ở [migration runbook](migration-runtime.md).

```powershell
docker compose -f deploy/phase2/compose.test.yml stop
```
