# Kiểm chứng ứng dụng và di trú dữ liệu

Các lệnh dưới đây kiểm mã và cấu hình tại checkout đang chạy. Kết quả phải ghi cùng source, môi trường và phạm vi của chính lượt chạy; bảng này không chứng nhận các test đã được thực hiện.

## Kiểm tra không cần stack Docker

```powershell
npm ci
npm run phase2:build
npm run build -w frontend
npm run arch:check
node --test tools/phase2/check-document-links.test.mjs tools/phase2/source-provenance.test.mjs
```

`arch:check` cần build ba service và shared packages trước; nó kiểm boundaries, layering, OpenAPI/contracts, quyền, phạm vi route/chi nhánh, vòng đời, API types, metrics và liên kết tài liệu. Danh mục chi tiết ở [fitness functions](../docs/phase2-architecture/09-fitness-functions.md). Chọn test trong `package.json` theo phần thay đổi; xem script của workspace trước khi chạy.

## Kiểm với service và hạ tầng thật

```powershell
npm run phase2:up
npm run phase2:test:integration
npm run phase2:test:notification
npm run phase2:test:clinic
npm run phase2:test:billing
npm run phase2:test:resilience
npm run phase2:test:migration
npm run phase2:test:e2e
```

[Runbook từng miền](../deploy/phase2/README.md) giải thích env, dependency và output. Stack test dùng project riêng `pet-phase2-p1-test`; không chạy proof trên DB đang phục vụ người dùng. E2E cần Chromium và build frontend; Windows có helper Nginx riêng. `npm run phase2:verify` là chuỗi kiểm tích hợp đầy đủ được khai báo trong `package.json`.

| Nội dung | Kiểm chứng |
| --- | --- |
| Outbox/inbox, broker outage, replay | `phase2:test:integration`, `phase2:test:notification` |
| Slot/revision, bệnh án atomic, hai Clinic | `phase2:test:clinic` |
| Prepare/commit/release và operation đang xử lý | `phase2:test:billing` |
| JWT/Redis/dependency lỗi và routing nhiều replica | `phase2:test:resilience` |
| ID, quan hệ, timestamp, trạng thái đọc và tổng tiền sau di trú | `phase2:test:migration` |
| UI với API thật, phiên đăng nhập và lỗi từng vùng | `phase2:test:e2e` |
| Năng lực đáp ứng và tác động nhân replica | [Giao thức đo](07-benchmark-protocol.md), [VM load runner](../deploy/vm/README.md) |

Các scenario và giới hạn kết luận ở [quality scenarios](../docs/phase2-architecture/08-quality-scenarios.md). Unit/mock không thay thế kiểm giao dịch PostgreSQL thật; một lượt screening không chứng nhận công suất hoặc HA.

## Di trú và khôi phục

[Runbook migration](../deploy/phase2/migration-runtime.md) quy định dry-run, backup/restore, export/import, verify và quyền DB sau chuyển. [Migration A](../deploy/phase2/migration-a-runbook.md) xử lý trigger/queue projection cũ; [VM](../deploy/vm/README.md) mô tả backup và restore drill của deployment hiện tại.

Trước mở ghi, cần đối soát dữ liệu đích, các writer nguồn đã dừng và quyền runtime đã bị fence. Khi đã có ghi mới trên đích, restore snapshot cũ không phải rollback an toàn; phải đối soát và dùng forward-fix hoặc phương án chuyển dữ liệu phù hợp. Chỉ thao tác cutover trên môi trường đích được chỉ định, không suy quyền thao tác dữ liệu thật từ việc stack test đã chạy được.

[Đóng gói source](../deploy/phase2/handoff-runtime.md) dùng manifest/hash để kiểm bytes của bản phân phối; việc đóng gói và kiểm checksum không thay thế kiểm runtime hoặc tiếp nhận trên máy khác.
