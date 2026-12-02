# Core API

Express/TypeScript/Prisma/PostgreSQL workspace của NIPOPETO. Core sở hữu tài khoản, chủ nuôi/thú cưng, chi nhánh/phân công, Hotel, hóa đơn/thanh toán và outbox của miền mình; ký JWT, cung cấp directory nội bộ và Gateway tới Clinic/Notification.

## Cấu trúc

| Đường dẫn | Trách nhiệm |
| --- | --- |
| `src/index.ts`, `src/composition/` | Khởi động, wiring domain, middleware/runtime và route tách service |
| `src/routes/` | HTTP, DTO và endpoint nội bộ có credential riêng |
| `src/application/`, `src/domain/` | Hợp đồng repository, nghiệp vụ và quy tắc độc lập với Express/Prisma |
| `src/infrastructure/` | Repository Prisma, transaction và tích hợp |
| `src/gateway/serviceProxy.ts` | Proxy Clinic/Notification, deadline và Circuit Breaker |
| `src/workers/` | Relay outbox và reconciler saga hóa đơn |
| `src/legacy/` | Runtime/nguồn dữ liệu tương thích cho kiểm thử và đối chứng |
| `prisma/`, `prisma/phase2/` | Schema/migration Core và outbox hỗ trợ runtime tách |
| `openapi.json`, `tests/` | Hợp đồng public API và kiểm thử |

Khi có `CLINIC_SERVICE_URL`, Core không lắp repository/route lâm sàng cũ. Core không đọc DB Clinic/Notification. Hóa đơn liên quan lịch khám dùng prepare/commit/release và worker billing đối soát.

## Chạy và cấu hình

Dùng [Docker ba service](../README.md#chạy-local-ba-service-bằng-docker) hoặc [runbook từng miền](../deploy/phase2/README.md). Với Node.js 24, chạy `npm ci` tại root, chuẩn bị cấu hình/DB rồi dùng:

```powershell
npm run phase2:build
npm run dev:backend
```

Entry point đọc dotenv theo working directory; mẫu phát triển tại `.env.example` trong workspace backend. Dev chỉ chạy Core, không dựng phụ thuộc. Strict runtime cần URL hai service, khóa RSA, credential theo scope, Redis/broker và cấu hình quan sát trong Compose/runbook. API mặc định bind `127.0.0.1:5000`, đổi bằng `HOST`/`PORT`.

Private key chỉ cấp Core. Credential `CORE_DIRECTORY_TOKEN`, `CORE_BILLING_EVIDENCE_TOKEN`, `CLINIC_BILLING_TOKEN`, `CORE_NOTIFICATION_SEND_TOKEN` phải tách biệt. `CORS_ORIGIN` nhận origin cách nhau dấu phẩy. API strict dùng runtime role ít quyền.

`npm run db:generate -w backend` sinh client mặc định; prebuild còn generate `prisma/phase2/schema.prisma`. Chạy migration đúng DB trước khởi động. Seed `prisma/seed.ts` là legacy; stack tách dùng [dev seed](../README.md#dữ-liệu-demo-và-phát-triển). Dữ liệu đang dùng chuyển theo [runbook migration](../deploy/phase2/migration-runtime.md).

API có `/api/health`, `/api/openapi.json`, `/api/docs/`. Runtime strict thêm health/quan sát nội bộ bị Nginx public chặn. Collection nghiệp vụ trả `items/pagination/counts/related`; danh mục/tổng hợp/lịch sử có schema riêng.

## Kiểm tra

Tại root sau khi build:

```powershell
npm run test:unit -w backend
npm run test:architecture -w backend
npm run test:openapi -w backend
npm run phase2:test:architecture
```

`npm run test:integration -w backend` cần DB PostgreSQL local riêng tên kết thúc `_test` qua `PG_TEST_DATABASE_URL`, đã migrate. Các proof dùng [stack thử](../deploy/phase2/README.md). VNPay tùy chọn tại [VNPAY_SANDBOX.md](../VNPAY_SANDBOX.md), mặc định tắt.
