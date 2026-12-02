# Danh mục quyết định kiến trúc

ADR mô tả quyết định, bối cảnh, phương án và hệ quả. Trạng thái hiện hành phải đọc cùng mã nguồn; các thiết kế projection đã loại bỏ được đánh dấu riêng. Các số đo trong phần lý do của ADR chỉ áp dụng cho cấu hình/mốc source được nêu, không phải cam kết năng lực checkout hiện tại.

## Quyết định nền

| Mã | Quyết định còn áp dụng |
| --- | --- |
| ADR-01 | Ba service Core, Clinic & Scheduling, Notification dùng TypeScript/Express trong monorepo |
| ADR-02 | Clinic sở hữu mọi lịch khám/Spa và dữ liệu lâm sàng |
| ADR-03 | Transactional outbox + RabbitMQ + inbox, at-least-once |
| ADR-04 | Core billing operation phối hợp Clinic reservation bằng saga, không 2PC |
| ADR-05 | Directory projection phục vụ tra cứu; quyền được kiểm từ nguồn |
| ADR-06 | Di trú có write fence, verify và phương án phục hồi theo thời điểm mở ghi |
| ADR-07 | Identity nằm trong Core, service khác không giữ khóa ký JWT người dùng |

Mô tả đầy đủ ở [kiến trúc](../../phase2-plan/01-architecture.md), [contract/invariant](../../phase2-plan/02-contracts-and-consistency.md), [runtime flows](05-runtime-flows.md) và [migration](../../deploy/phase2/migration-runtime.md).

## Quyết định theo cơ chế

| ADR | Trạng thái |
| --- | --- |
| [ADR-AQ01 — Báo cứu hộ: giới hạn nhiều tầng và gộp báo trùng](../../phase2-plan/architecture-work/adr-aq01-rescue-throttling.md) | Đang áp dụng |
| [ADR-AQ05 — Phân quyền policy-as-code: một ma trận quyền cho mọi service](../../phase2-plan/architecture-work/adr-aq05-permission-matrix.md) | Đang áp dụng |
| [ADR-AQ07 — OpenAPI là nguồn duy nhất cho kiểu dữ liệu API của frontend](../../phase2-plan/architecture-work/adr-aq07-generated-api-types.md) | Đang áp dụng |
| [ADR-AQ09-R — Ảnh y tế: xóa có thời hạn giữ, khôi phục và nhật ký không sửa được](../../phase2-plan/architecture-work/adr-aq09-image-retention.md) | Đang áp dụng |
| [ADR-AQ10 — Hotel: sức chứa theo loại phòng mỗi đêm, do database giữ bất biến](../../phase2-plan/architecture-work/adr-aq10-hotel-capacity.md) | Đang áp dụng |
| [ADR-F7 — Mỗi consumer liệt kê từng event nó áp dụng; kết cục billing tường minh](../../phase2-plan/architecture-work/adr-f7-event-consumers.md) | Đang áp dụng |
| [Ghi chú kiến trúc: các cơ chế idempotency (29/10/2026)](../../phase2-plan/architecture-work/adr-idempotency-mechanisms.md) | Đang áp dụng |
| [ADR-P01 — Vòng đời đặt lịch là một bảng trong contracts (bản gọn)](../../phase2-plan/architecture-work/adr-p01-booking-lifecycle.md) | Đang áp dụng |
| [ADR-P02/P11 — Bệnh án: khóa lạc quan theo phiên bản, người lập do server quyết định](../../phase2-plan/architecture-work/adr-p02-p11-medical-record.md) | Đang áp dụng |
| [ADR-P03 — Retry qua delay queue, không chặn hàng đợi; thu hồi phiên có queue riêng](../../phase2-plan/architecture-work/adr-p03-messaging-retry.md) | Đang áp dụng |
| [ADR-P04: Clinic khai phạm vi kiểm quyền theo route](../../phase2-plan/architecture-work/adr-p04-clinic-route-scope.md) | Đang áp dụng |
| [ADR-P08A — Gateway Core chuyển tiếp qua một ServiceProxy có Circuit Breaker](../../phase2-plan/architecture-work/adr-p08a-service-proxy.md) | Đang áp dụng |
| [ADR-P08b: Core chia theo vai trò, một bảng route, bản đồ module có rule kiểm](../../phase2-plan/architecture-work/adr-p08b-core-structure.md) | Đang áp dụng |
| [ADR-P08c: Monolith Pha 1 nằm riêng ở `legacy/`, split mode không nạp code lâm sàng, code proof ra fixture](../../phase2-plan/architecture-work/adr-p08c-core-legacy.md) | Đang áp dụng |
| [ADR-P10 — Lịch hẹn theo tài nguyên: khung giờ, sức chứa theo slot, chống trùng pet và bác sĩ](../../phase2-plan/architecture-work/adr-p10-resource-scheduling.md) | Đang áp dụng |
| [ADR-P12 — Danh sách Clinic hỏi Core một lần, sau khi biết trang dữ liệu](../../phase2-plan/architecture-work/adr-p12-deferred-list-authorization.md) | Đang áp dụng |
| [ADR-P13: Clinic tự kiểm quyền đường đọc danh sách bằng event (HOÃN)](../../phase2-plan/architecture-work/adr-p13-local-read-authorization.md) | DEFERRED — chưa áp dụng |
| [ADR-P14: Giữ kiến trúc tách service dù đã đo được cái giá](../../phase2-plan/architecture-work/adr-p14-keep-service-split.md) | Đang áp dụng |
| [ADR-P15: Chu trình gọi đồng bộ Core ⇄ Clinic, Core ⇄ Notification là cái giá có chủ ý](../../phase2-plan/architecture-work/adr-p15-sync-call-cycles.md) | Đang áp dụng |
| [ADR-P16: Triển khai demo trên một VM, mở rộng bằng nhiều instance sau nginx, kèm TLS, giám sát và backup](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md) | Đang áp dụng |

## Query và ảnh y tế

| ADR | Hiệu lực hiện tại |
| --- | --- |
| [ADR-CQRS-06](../../phase2-plan/cqrs/evidence/adr-cqrs-06.md) | Danh sách dùng authoritative; projection/read worker và các mode projected/shadow/summary/control đã gỡ |
| [ADR ảnh AQ09](../../phase2-plan/cqrs/evidence/adr-aq09-medical-images.md) | Claim Check + Valet Key, metadata trong DB, object ở bucket |

Các ADR projection/activity trial đã bị thay thế được chuyển ra local; CQRS-06 giữ quyết định đọc nguồn hiện tại và điều kiện di trú. Nhật ký, bảng chạy, lesson learned và kết quả chi tiết nằm ngoài repo. Khi vận hành source hiện tại, dùng [pattern và đánh đổi](12-patterns-and-tradeoffs.md), [chức năng](11-application-behavior.md) và [deployment](06-deployment.md).
