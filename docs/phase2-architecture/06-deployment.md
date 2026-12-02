# Deployment views

Hệ thống có deployment Compose local, deployment một VM và các harness kiểm thử riêng. Không có môi trường production/HA; một PostgreSQL server chứa nhiều DB vẫn dùng chung CPU/IO và là một điểm lỗi ([phase2-plan/06 §4](../../phase2-plan/06-functional-nonfunctional-requirements.md)).

## 1. Local Docker Compose (strict mode)

`docker compose -f docker-compose.yml -f docker-compose.phase2.yml`, chạy trên storage mới ([README gốc](../../README.md)).

```mermaid
flowchart LR
  subgraph host[Máy local — chỉ loopback]
    fe[frontend :5173→8080]
    api[api Core :5000 loopback]
    pg[(postgres Core :5432 loopback)]
    blob[(blob SeaweedFS S3 :8333 loopback)]
  end
  subgraph net[Docker network nội bộ — không publish]
    clinic[clinic-api :5101]
    cw[clinic-worker]
    cm[clinic-migrate one-shot]
    cpg[(clinic-postgres)]
    na[notification-api]
    nw[notification-worker]
    npg[(notification-postgres)]
    co[core-outbox]
    cb[core-billing]
    mq{{rabbitmq}}
    rd[(redis AOF)]
  end
  fe --> api
  fe -.->|URL GET đã ký, tải ảnh trực tiếp| blob
  api --> clinic & na
  cm --> cpg
  clinic & cw --> cpg
  clinic & cw --> blob
  na & nw --> npg
  api & co & cb --> pg
```

- **Thứ tự khởi động:** `migrate` hoàn tất → `core-db-roles` hoàn tất (chặn dữ liệu lâm sàng cũ, tạo role `core_app` và cấp quyền P7) và `clinic-migrate` hoàn tất → `clinic-api` healthy → `api` healthy → `clinic-worker`, `core-billing`. Healthcheck gọi `/health/ready`; readiness chỉ phụ thuộc DB của chính service ([10](10-observability.md)).
- **Credential:** mỗi kênh có biến riêng, sinh bằng `tools/docker/prepare-phase2.mjs`. Core runtime (`api`, `core-outbox`, `core-billing`) nối DB bằng role `core_app` (`CORE_RUNTIME_DB_PASSWORD`), chỉ `migrate` và `core-db-roles` dùng owner; kiểm bằng `npm run test:docker:phase2`.
  - JWT RS256: Core giữ `JWT_PRIVATE_KEY`; service khác chỉ có `JWT_PUBLIC_KEY`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_KEY_ID`.
  - Token nội bộ theo phạm vi: `CORE_DIRECTORY_TOKEN`, `CORE_BILLING_EVIDENCE_TOKEN`, `CLINIC_BILLING_TOKEN`, `CORE_NOTIFICATION_SEND_TOKEN`, `CORE_NOTIFICATION_SEND_TOKEN`, `CORE_NOTIFICATION_SEND_TOKEN`. `CLINIC_BOOTSTRAP_TOKEN` đã gỡ khỏi compose và môi trường test ở `d505faa`; riêng harness `stack.mjs` cố ý giữ vì cấu hình H0 của benchmark cần nó.
  - Khác: `RATE_LIMIT_KEY_SECRET`, `OBSERVABILITY_TOKEN`, `BROKER_PASSWORD`, `BLOB_ACCESS_KEY` và `BLOB_SECRET_KEY` (khóa S3 của Clinic, cũng do `prepare-phase2.mjs` sinh; cấu hình dở dang một nửa bị từ chối với `PARTIAL_BLOB_CONFIGURATION`).
  - Strict mode từ chối chạy khi hai token trùng nhau (`DISTINCT_SERVICE_CREDENTIALS_REQUIRED`).
- **Rate limit (`packages/runtime/src/http.ts` `policy`):** có hai nơi đếm.

  - **Trong bộ nhớ từng instance :** GET/HEAD trừ các đường `/auth`, `/public`. Không gọi Redis, Redis chết không ảnh hưởng. Ngưỡng tính riêng từng instance, nên N replica cho phép tối đa N lần ngưỡng; chấp nhận được vì GET không phải điểm bị lạm dụng. Bộ nhớ có trần `LOCAL_LIMITER_MAX_ENTRIES` (mặc định 10000).
  - **Redis, dùng chung giữa replica:** đăng nhập, đường `/auth`, `/public` và mọi request ghi.

  Ngưỡng đọc từ env, giá trị sai (≤0, không phải số nguyên) → request bị từ chối 503, không tắt limiter. `POST /api/public/pets/:token/rescue-reports` có nhóm riêng `public-rescue`: `RESCUE_REPORT_IP_LIMIT` (mặc định 20) và `RESCUE_REPORT_TOKEN_LIMIT` (mặc định 5) mỗi 15 phút; có thêm `RESCUE_REPORT_TOKEN_DAILY_LIMIT` (mặc định 20) mỗi 24 giờ cho mỗi token; vượt ngưỡng → 429 kèm `Retry-After`. Ghi bị fail closed khi Redis mất; GET ở `/auth`, `/public` chuyển sang đếm cục bộ kèm `X-Service-Degraded: redis` ([ADR rescue](../../phase2-plan/architecture-work/adr-aq01-rescue-throttling.md)). Cùng người báo (cùng số điện thoại) báo lại một pet trong 10 phút được gộp: không thêm dòng, không gửi thêm thông báo cho chủ (AQ-01).

- **Object storage cho ảnh y tế (AQ-09, Claim Check + Valet Key):** service `blob` trong `docker-compose.phase2.yml` là SeaweedFS 3.97 với S3 API, một node, volume `phase2_blob`, cổng `127.0.0.1:8333` (loopback). Ảnh y tế không còn là base64 trong PostgreSQL của Clinic; dòng DB chỉ giữ claim (`storage_key`, `size_bytes`, `sha256`, `mime_type`). Nguồn: [ADR-AQ09](../../phase2-plan/cqrs/evidence/adr-aq09-medical-images.md), [blob adapter](../../services/clinic/src/infrastructure/blob/blobStore.ts), [pattern và đánh đổi](12-patterns-and-tradeoffs.md).
  - **Ai nói chuyện với bucket:** chỉ `clinic-api` và `clinic-worker` (cả hai nhận `BLOB_ENDPOINT=http://blob:8333`, `BLOB_BUCKET=medical-images`, khóa S3). Core và Notification không có khóa này. Quyền S3 của danh tính `clinic` chỉ gồm `Admin/Read/Write/List` trên bucket `medical-images`; bucket khác trả 403. Clinic tự tạo bucket qua S3 API lúc khởi động (và tạo lại một lần nếu ghi gặp bucket thiếu).
  - **Ghi:** upload đi qua API Clinic, không dùng URL PUT ký, để Clinic còn kiểm chữ ký file (png/jpeg/gif/webp) và giới hạn 7 MB. Thứ tự: ghi object rồi ghi dòng; ghi dòng lỗi thì xóa object.
  - **Đọc (Valet Key):** Clinic kiểm quyền như trước (directory Core, owner chỉ thấy pet của mình) rồi ký URL GET SigV4 (`BLOB_URL_TTL_SECONDS`, 30–900, mặc định 300 s). Danh sách trả metadata kèm `url` và `urlExpiresAt`, **không** trả byte ảnh; trình duyệt tải ảnh trực tiếp từ bucket, không qua Clinic hay gateway. Vì vậy `BLOB_PUBLIC_ENDPOINT` (mặc định `http://127.0.0.1:8333`) phải truy cập được từ trình duyệt, và nginx mẫu ở mục 3 không có route cho bucket. URL ký là bearer trong thời gian còn hạn.
  - **Hỏng bucket không kéo sập Clinic:** bucket **không** nằm trong `/health/ready` (bulkhead). Bucket lỗi hoặc không cấu hình `BLOB_ENDPOINT` thì thao tác ảnh trả 503, lịch hẹn và bệnh án vẫn phục vụ; dòng ảnh legacy vẫn liệt kê được với `url: null`. `clinic-api` khởi động sau khi `blob` healthy (`depends_on`).
  - **Dọn dẹp:** `clinic-worker` chạy vòng blob-cleanup (`BLOB_CLEANUP_INTERVAL_MS`, mặc định 30 s) để xóa object của ảnh đã hết hạn giữ; bucket lỗi thì thử lại với backoff.
  - **Chuyển dữ liệu cũ:** `tools/phase2/migrate-medical-images.mjs` (`--dry-run`, `--run`, `--orphans`) chỉ chạy trên DB thử có marker; bước contract `deploy/phase2/medical-images-contract.sql` chỉ chạy khi `--check-contract` báo `contractReady=true`, có backup (chi tiết trong ADR-AQ09).
- **Ảnh y tế đã xóa (AQ-09 retention):** `MEDICAL_IMAGE_RETENTION_DAYS` (mặc định 30, 1–3650; giá trị sai → Clinic dừng khi khởi động). Trong thời hạn ảnh là tombstone, admin khôi phục bằng `POST /api/medical-records/images/{id}/restore`; hết hạn worker blob-cleanup xóa dòng rồi object. Migration `20261023000300_medical_image_retention` (thêm cột, bảng nhật ký, trigger) phải áp cùng bản Clinic này ([ADR-AQ09-R](../../phase2-plan/architecture-work/adr-aq09-image-retention.md)).
- **Dữ liệu cũ:** không dùng lệnh này để chuyển dữ liệu đang dùng. Phải đi qua [runbook P7](../../deploy/phase2/migration-runtime.md) (backup/restore, import, đối soát, grant fence).
- **Migration A (gỡ móc CQRS):** deploy lúc Clinic đã drain, vì `DROP TRIGGER` cần khóa ACCESS EXCLUSIVE trên 16 bảng; sau đó dọn queue cũ bằng `tools/phase2/retire-clinic-read-queues.mjs` (`--dry-run`, `--apply`, chỉ xóa queue rỗng). Các bước đầy đủ: [runbook migration A](../../deploy/phase2/migration-a-runbook.md).
- **Stack cũ của Core:** ở split mode, mọi prefix trong `clinicPrefixes` đi qua `serviceProxy`, route lịch hẹn và bệnh án cũ không bắt được request (`691b526`). Code route cũ vẫn còn cho monolith Pha 1.

## 2. Project kiểm thử cô lập (`pet-phase2-p1-test`)

[`deploy/phase2/compose.test.yml`](../../deploy/phase2/compose.test.yml) và [README](../../deploy/phase2/README.md):

- **Hạ tầng:** PostgreSQL `127.0.0.1:55432`, RabbitMQ `5679`, Redis `6389`, bucket S3 SeaweedFS `127.0.0.1:55333` (khóa fixture trong `blob-test-s3.json`, volume `p2_blob_test`). Ba DB có credential không phải superuser riêng; `PUBLIC CONNECT` bị thu hồi.
- **Bảo vệ:** runner kiểm label project và marker DB trước mọi migration hoặc ghi. Mỗi run dùng schema/role/queue riêng; không reset/truncate/`down -v`.
- **Dùng cho:** integration, billing, resilience, migration, UI/E2E và kiểm activity; xem scripts hiện tại trong `package.json`.

## 3. Gateway nhiều replica (mẫu)

[`deploy/phase2/nginx.split.conf.example`](../../deploy/phase2/nginx.split.conf.example):

- Định tuyến `/api/(appointments|medical-records|dashboard/clinic)` → upstream `clinic` (2 replica), `/api/notifications` → notification, còn lại → core.
- `/internal`, `/metrics`, `/health` trả 404 ra ngoài.
- Mẫu này **không** proxy bucket ảnh: trình duyệt tải ảnh y tế bằng URL ký trỏ thẳng tới `BLOB_PUBLIC_ENDPOINT`. Triển khai thật cần một endpoint công khai cho bucket (hoặc route riêng) và đặt `BLOB_PUBLIC_ENDPOINT` cho khớp.
- Timeout 1s connect, 12s read. `proxy_next_upstream` không retry request non-idempotent; client tự retry bằng Idempotency-Key.



## 4. Deployment một VM Linux

[Gói VM](../../deploy/vm/README.md) ghép `docker-compose.yml`, `docker-compose.phase2.yml` và overlay VM. Frontend Nginx publish web/HTTPS cùng endpoint ảnh ký; API, broker, Redis và bucket nằm sau mạng nội bộ. Core và Clinic có thể chạy nhiều instance qua upstream; TLS, Prometheus/Grafana và backup/restore drill có script riêng. Xem [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md) về lựa chọn và giới hạn.

Đa chi nhánh dùng cùng stack, database tách theo service; không tạo DB hay deployment riêng cho từng chi nhánh. Tính năng chi nhánh và phân quyền được mô tả ở [11](11-application-behavior.md).

## 5. Môi trường đo và giới hạn mở rộng

[Harness Kaggle/native](../../benchmarks/phase2/kaggle/README.md) có cấu hình process/routing riêng cho đo tải. Nó không phải deployment web. Harness không cấu hình bucket thì thao tác ảnh trả 503; không suy kết quả của workload đó cho đường tải ảnh. Profile hardware, source, topology và tài nguyên phải được ghi trong report của từng lượt, không ghim cấu hình một máy đo cũ vào mô tả triển khai hiện tại.

- Idempotency, revision, uniqueness và reservation nằm trong DB nên có hiệu lực giữa replica.
- GET thông thường đếm limiter theo instance, các nhóm Redis dùng bộ đếm chung; nhân instance có thể đổi ngưỡng GET hữu hiệu và tổng DB pool.
- Thêm replica chỉ có ích khi giải quyết đúng điểm nghẽn. So sánh cần cùng source/workload/ngân sách và phải tính tải của generator.
- Một PostgreSQL server, một broker, Redis và bucket một node vẫn là các điểm lỗi chung. Chưa có HA đa vùng, autoscaling hoặc mức công suất được chứng nhận cho mọi môi trường.
- URL ký còn hiệu lực là bearer; endpoint bucket công khai phải chỉ cho phép đường cần thiết. Health/readiness của API không chứng minh bucket/broker luôn khả dụng.

[Quality scenarios](08-quality-scenarios.md), [giao thức đo](../../phase2-plan/07-benchmark-protocol.md) và [observability](10-observability.md) mô tả cách kiểm các giới hạn này.
