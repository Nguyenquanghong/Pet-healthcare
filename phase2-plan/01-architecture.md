# Kiến trúc hệ thống hiện hành

Pet Healthcare / NIPOPETO dùng React, TypeScript, Express, Prisma và PostgreSQL. Bản triển khai tách gồm Core, Clinic & Scheduling và Notification; RabbitMQ, Redis và bucket S3 là hạ tầng. [C4 containers](../docs/phase2-architecture/02-c4-containers.md) và [deployment](../docs/phase2-architecture/06-deployment.md) mô tả từng process và môi trường.

```mermaid
flowchart LR
  Browser[React] --> Edge[Nginx frontend]
  Edge --> Core[Core API / gateway]
  Core --> Clinic[Clinic API]
  Core --> Notification[Notification API]
  Clinic -->|directory authorization / billing status| Core
  Notification -->|kiểm tra tài khoản cho thao tác cần thiết| Core
  Core --> CoreDB[(Core DB)]
  Clinic --> ClinicDB[(Clinic DB)]
  Notification --> NotificationDB[(Notification DB)]
  CoreDB --> CoreRelay[Core relay]
  ClinicDB --> ClinicRelay[Clinic relay]
  CoreRelay --> Broker[RabbitMQ]
  ClinicRelay --> Broker
  Broker --> Workers[Clinic / Notification consumers]
  Clinic --> Bucket[S3-compatible bucket]
  Browser -->|URL GET ký hạn dùng| Bucket
  Core --> Redis[(Redis limiter)]
  Clinic --> Redis
  Notification --> Redis
```

Đường web trong Compose và VM đi qua Core. Một số harness có gateway trực tiếp để kiểm thử; không lấy topology của harness thay cho deployment. Các cạnh gọi đồng bộ được khai báo trong `deploy/phase2/service-calls.json`; endpoint nội bộ của Core không gọi ngược Clinic để tạo vòng request. Xem [ADR-P15](architecture-work/adr-p15-sync-call-cycles.md).

| Thành phần | Sở hữu và trách nhiệm |
| --- | --- |
| Core | Tài khoản, chủ nuôi/thú cưng, chi nhánh, hotel, hóa đơn/thanh toán, QR/cứu hộ; ký JWT RS256 và làm gateway |
| Clinic | Lịch khám/Spa, sức chứa lịch theo chi nhánh, bệnh án, metadata ảnh, billing reservation và thống kê hoạt động khám |
| Notification | Hộp thư, trạng thái đọc/xóa, mẫu thông báo, inbox và worker xử lý sự kiện |
| `packages/contracts` | Kiểu và quy tắc contract, ma trận quyền, vòng đời lịch, định danh chi nhánh, event schemas và bảng route gateway |
| `packages/runtime` | HTTP runtime, xác minh JWT, limiter, circuit breaker, metrics và shutdown |
| `packages/messaging` | Envelope, transactional outbox relay, inbox deduplication, retry/DLQ |

Mỗi service có Prisma schema, migrations, client và role riêng; runtime không SQL sang DB khác. Một PostgreSQL server có thể chứa cả ba database và vẫn là điểm lỗi chung. Clinic kiểm quyền qua Core; Core lỗi có thể làm Clinic trả 503. Notification hoặc bucket lỗi chỉ ảnh hưởng những phần phụ thuộc tương ứng. [Data ownership](../docs/phase2-architecture/04-data-ownership.md) nêu từng entity; [runtime flows](../docs/phase2-architecture/05-runtime-flows.md) nêu transaction và saga.

Core tách composition, routes, application, domain và infrastructure; mã lâm sàng monolith nằm ở `backend/src/legacy/` và không mount khi `CLINIC_SERVICE_URL` được cấu hình. Clinic tách HTTP, application, domain và infrastructure. Notification có API và consumer/worker trong cùng workspace. [Fitness functions](../docs/phase2-architecture/09-fitness-functions.md) kiểm các ranh giới này.

Danh sách lịch đọc SQL nguồn qua query port với snapshot nhất quán; activity dùng `source` hoặc `cached`. Runtime không có projector/read worker CQRS. [ADR-CQRS-06](cqrs/evidence/adr-cqrs-06.md) và [migration A](../deploy/phase2/migration-a-runbook.md) ghi quyết định và cách nâng cấp dữ liệu còn dấu vết projection.

Ứng dụng hỗ trợ nhiều chi nhánh trong cùng hệ thống; chưa triển khai database hay vùng địa lý riêng cho mỗi chi nhánh. Chi tiết ở [chức năng và phạm vi chi nhánh](../docs/phase2-architecture/11-application-behavior.md).
