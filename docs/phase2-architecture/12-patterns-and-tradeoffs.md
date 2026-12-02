# Pattern và đánh đổi của kiến trúc hiện hành

Bảng này mô tả lựa chọn đang có trong runtime, chi phí đi kèm và quyết định còn áp dụng. Số đo của những lượt thử nghiệm không được dùng như cam kết công suất cho checkout hiện tại.

| Cơ chế | Hành vi và đánh đổi | Quyết định/tham chiếu |
| --- | --- | --- |
| Ba service, DB/role riêng | Cứng hóa quyền sở hữu, build/scale theo service; thêm HTTP, credential, migration và vận hành | [ADR-P14](../../phase2-plan/architecture-work/adr-p14-keep-service-split.md), [ownership](04-data-ownership.md) |
| Core gateway | Một ingress cho web và kiểm tài khoản chung; Core vẫn là điểm phụ thuộc và nơi cần theo dõi tải | [ADR-P15](../../phase2-plan/architecture-work/adr-p15-sync-call-cycles.md), [deployment](06-deployment.md) |
| JWT RS256 + kiểm quyền hiện tại | Service xác minh chữ ký cục bộ; Clinic hỏi Core nên từ chối khi không xác nhận được quyền | [ADR-P13](../../phase2-plan/architecture-work/adr-p13-local-read-authorization.md) |
| Deferred directory authorization | Đọc trang nguồn trước, gộp kiểm quyền và dữ liệu directory trong một lời gọi; vẫn kiểm cả trang rỗng | [ADR-P12](../../phase2-plan/architecture-work/adr-p12-deferred-list-authorization.md) |
| Outbox/inbox | Commit nghiệp vụ không chờ broker; giao at-least-once cần inbox/dedup và giám sát backlog | [Runtime flows](05-runtime-flows.md) |
| Delay/retry/DLQ, queue thu hồi riêng | Lỗi tạm thời có thể phục hồi mà không chặn phiên thu hồi sau backlog thường; thêm queue và công cụ replay | [ADR-P03](../../phase2-plan/architecture-work/adr-p03-messaging-retry.md) |
| Idempotency HTTP/message/domain | Retry không nhân đôi tác dụng; các lớp bảo vệ cần lưu trạng thái và constraint riêng | [ADR idempotency](../../phase2-plan/architecture-work/adr-idempotency-mechanisms.md) |
| Circuit breaker | Hạn chế tiếp tục gọi dependency đang lỗi; cần cấu hình timeout, lỗi phân loại và metrics đúng | [ADR-P08a](../../phase2-plan/architecture-work/adr-p08a-service-proxy.md) |
| Limiter | GET thông thường dùng bộ đếm cục bộ mỗi instance; auth/public/ghi dùng Redis theo policy, có fail/degraded rõ ràng | [Deployment](06-deployment.md), [observability](10-observability.md) |
| Đọc authoritative và activity source/cached | Không duy trì projection appointments riêng; cache có TTL/budget và ngữ nghĩa dữ liệu cũ cần công bố | [ADR-CQRS-06](../../phase2-plan/cqrs/evidence/adr-cqrs-06.md) |
| Revision và lifecycle contract | Chặn ghi đè lỗi thời, quy tắc chuyển trạng thái dùng chung; client cần xử lý 409 và tải lại | [ADR-P01](../../phase2-plan/architecture-work/adr-p01-booking-lifecycle.md), [ADR-P02/P11](../../phase2-plan/architecture-work/adr-p02-p11-medical-record.md) |
| Trigger sức chứa/khóa DB | Bảo vệ slot, pet/bác sĩ và phòng/đêm dưới tải đồng thời; có lock/CPU cost, cấu hình sức chứa phải theo đúng chi nhánh | [ADR-P10](../../phase2-plan/architecture-work/adr-p10-resource-scheduling.md), [ADR-AQ10](../../phase2-plan/architecture-work/adr-aq10-hotel-capacity.md) |
| Claim Check + Valet Key | Ảnh không qua payload danh sách hay gateway khi tải; cần bucket và bảo vệ URL ký như bearer trong thời hạn | [ADR ảnh](../../phase2-plan/cqrs/evidence/adr-aq09-medical-images.md), [retention](../../phase2-plan/architecture-work/adr-aq09-image-retention.md) |
| Billing saga | Tách DB vẫn giữ invariant hóa đơn; phải xử lý pending, retry, reconciler và tranh chấp undo | [Runtime billing](05-runtime-flows.md), [runbook](../../deploy/phase2/billing-runtime.md) |
| Permission matrix + branch scope | Quyền theo role dùng chung; ownership và chi nhánh vẫn do service kiểm trên dữ liệu thật | [ADR-AQ05](../../phase2-plan/architecture-work/adr-aq05-permission-matrix.md), [chức năng](11-application-behavior.md) |
| Architecture checks + observability | Guard ranh giới và phát hiện sai cấu hình; không thay kiểm giao dịch/hạ tầng thật hoặc benchmark | [Fitness functions](09-fitness-functions.md), [observability](10-observability.md) |

Core không khả dụng có thể làm cả thao tác Core và Clinic thất bại vì gateway/directory authorization. Notification hoặc bucket không khả dụng có phạm vi ảnh hưởng hẹp hơn. Đây là giới hạn cụ thể của thiết kế; không suy rằng tách service tự tạo HA hoặc tự tăng throughput.

Mở rộng Core/Clinic/worker phải giữ tổng tài nguyên, DB pool, routing, limiter và workload rõ ràng khi so sánh. Quyết định giữ ba service và điều kiện xem xét lại nằm ở ADR-P14; lựa chọn một VM Compose cùng giới hạn HA/backup nằm ở [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md).
