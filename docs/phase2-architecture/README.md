# Kiến trúc hiện hành — Pet Healthcare / NIPOPETO

Bộ tài liệu mô tả ứng dụng trong source hiện tại: Core, Clinic & Scheduling, Notification; database/role riêng theo service; RabbitMQ outbox/inbox, Redis limiter và object storage cho ảnh y tế. Bản web Compose/VM đi qua Core gateway. Clinic đọc bảng nguồn; không còn projection/read worker CQRS.

| Tài liệu | Nội dung |
| --- | --- |
| [01 — System context](01-c4-context.md) | Tác nhân, hệ thống và ranh giới tin cậy |
| [02 — Containers](02-c4-containers.md) | API/worker, database, broker, gateway và cache |
| [03 — Components Clinic](03-c4-components-clinic.md) | Phân tầng, query port, authorization và ảnh y tế |
| [04 — Data ownership](04-data-ownership.md) | Entity, DB/role, bản sao và tham chiếu chéo |
| [05 — Runtime flows](05-runtime-flows.md) | Transaction, outbox/inbox, read path và billing saga |
| [06 — Deployment](06-deployment.md) | Compose, VM, cổng, storage, limiter và giới hạn |
| [07 — ADR index](07-adr-index.md) | Quyết định còn áp dụng hoặc đã bị thay thế |
| [08 — Quality scenarios](08-quality-scenarios.md) | Điều kiện chất lượng, cách kiểm và giới hạn kết luận |
| [09 — Fitness functions](09-fitness-functions.md) | Architecture guards, commands, ratchet và cấu hình |
| [10 — Observability](10-observability.md) | IDs, log, metric, alert và health |
| [11 — Chức năng và đa chi nhánh](11-application-behavior.md) | Nghiệp vụ, phân quyền, sức chứa, billing và phạm vi chi nhánh |
| [12 — Pattern và đánh đổi](12-patterns-and-tradeoffs.md) | Cơ chế đang dùng, chi phí và lý do giữ |
| [14 — Hỏi đáp bảo vệ](14-bao-ve-hoi-dap.md) | 21 câu phản biện, số đo có phạm vi và giới hạn kết luận |
| [15 — Kịch bản bảo vệ](15-kich-ban-bao-ve.md) | Bài nói 10 phút, trình tự demo, chuẩn bị và phương án dự phòng |
| [16 — Pattern trong mã nguồn](16-pattern-trong-ma-nguon.md) | 21 pattern kiến trúc với file:dòng, ký hiệu và giới hạn của từng pattern |
| [Dữ liệu biểu đồ](data/README.md) | CSV từ số đo đã ghi trong repo, nguồn và giới hạn của từng phép đo |

[Hướng dẫn chạy](../../HUONG_DAN_CHAY.md), [runbook từng miền](../../deploy/phase2/README.md), [VM](../../deploy/vm/README.md), [contract/invariant](../../phase2-plan/02-contracts-and-consistency.md) và [yêu cầu FR/NFR](../../phase2-plan/06-functional-nonfunctional-requirements.md) là các tham chiếu vận hành liên quan.

Tài liệu dùng chung phải mô tả hành vi đang có, nguồn kiểm chứng, cấu hình và giới hạn. Nhật ký phát triển, bài học, prompt, kế hoạch công việc, báo cáo phiên và kết quả thử nghiệm chi tiết được lưu ở workspace local ngoài repo. ADR được giữ vì giải thích quyết định chi phối kiến trúc; trạng thái rejected/superseded không có nghĩa runtime vẫn chứa cơ chế cũ.

Mục tiêu hiệu năng là tiêu chí để kiểm, không phải khẳng định hệ thống đã đạt. Kết quả thực thi chỉ có giá trị với source và môi trường được ghi trong report của lượt chạy.
