# Clinic & Scheduling

Express/TypeScript runtime riêng, Prisma schema/client/database riêng. Sở hữu
Appointment (khám và Spa), MedicalRecord, MedicalImage và appointment history.
Core sở hữu tài khoản/owner/pet, hotel và tài chính; Notification sở hữu inbox UI.

`src/index.ts` chạy API, `src/worker.ts` chạy outbox/inbox/directory sync.
`src/http/`, `src/application/`, `src/domain/` và `src/infrastructure/` tách HTTP, use case/quy tắc và adapter. `prisma/` giữ schema/migration riêng; [`openapi.json`](openapi.json) mô tả public API và endpoint nội bộ. Lịch khám/Spa có chi nhánh, sức chứa slot theo nhóm dịch vụ và availability; nhân viên/bác sĩ giới hạn chi nhánh chỉ thao tác trong scope được cấp.

Ảnh y tế dùng object storage S3 với metadata trong DB và URL ký có thời hạn. `BLOB_ENDPOINT`, `BLOB_PUBLIC_ENDPOINT`, `BLOB_BUCKET`, `BLOB_ACCESS_KEY`, `BLOB_SECRET_KEY` được cấp qua Compose/runbook. Lỗi bucket làm readiness/ảnh thất bại.

Chạy và kiểm chứng theo [runbook](../../deploy/phase2/clinic-runtime.md).
Không chạy migration với URL DB demo/đang dùng. Chọn proof tương ứng:

```powershell
npm run phase2:up
npm run phase2:build
npm run phase2:test:clinic
```

Hóa đơn dùng reservation HTTP/inbox tại Clinic và operation/reconciler tại Core.
Xem [billing runbook](../../deploy/phase2/billing-runtime.md), kiểm bằng
`npm run phase2:test:billing`. Chuyển dữ liệu đang dùng theo [runbook migration](../../deploy/phase2/migration-runtime.md).

## Cấu hình runtime

Dùng [Docker ba service](../../README.md#chạy-local-ba-service-bằng-docker) cho local. API mặc định bind `127.0.0.1:5101`, đổi bằng `HOST`/`PORT`. Script workspace không tự đọc dotenv; cấp biến môi trường qua shell/Compose. Strict runtime cần DB Clinic riêng, RSA public key/issuer/audience/key ID, `CORE_SERVICE_URL`, credential scope `CORE_DIRECTORY_TOKEN`, `CORE_BILLING_EVIDENCE_TOKEN`, `CLINIC_BILLING_TOKEN`, Redis/broker và cấu hình quan sát. Không cấp private signing key/JWT HMAC secret.

Từ root sau `npm ci`, `npm run phase2:build` generate/build client và service. API dùng `npm run start:built -w @nipopeto/clinic`; worker chạy riêng bằng `npm run worker:built -w @nipopeto/clinic`.

## Báo cáo hoạt động Clinic

`GET /api/dashboard/clinic/activity?from=2030-09-21&to=2030-10-20&groupBy=day&category=all`
chỉ cho admin hiện hành, qua Core directory ở mọi request kể cả cache hit.
Nhận from/to, groupBy=day|month, category=all|clinic|spa và branchId tùy chọn; tối đa 366 ngày.
Semantics ngày hẹn SQL DATE/trạng thái hiện tại, tỷ lệ dạng ratio hoặc null,
current/previous chung read-only RepeatableRead snapshot.

`CLINIC_ACTIVITY_MODE=source` mặc định; `cached` dùng absolute TTL5s từ snapshot,
max128 entries, một compute và tổng tối đa4 waiter/coalescer mỗi API instance.
Source tối đa2 concurrent, không queue; SQL1500ms, transaction budget2500ms.
Mode do server quyết định, không bật projected list; cache key bao gồm chi nhánh.
Response no-store, metadata source/cached; quá tải/lỗi source trả503, không số0 giả.

Từ repo root, `npm run activity:test:unit`, `npm run activity:test:ui` và
`node tools/phase2/cqrs/activity/manifest.mjs` kiểm local. `activity:build` tái dùng
generated clients tương ứng đã có, bỏ prebuild generate; fresh checkout cần
chuẩn bị client bằng quy trình generate/build chuẩn. PostgreSQL parity riêng:
`npm run activity:test:postgres -- --help`; chỉ chạy `--context` trên trial đã
guard/seed được giao, không là lệnh khởi tạo DB.
