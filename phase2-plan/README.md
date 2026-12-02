# Tham chiếu ứng dụng và kiến trúc hiện hành

Thư mục giữ tên `phase2-plan` để các liên kết ADR, test và công cụ còn tương thích. Nội dung dùng chung ở đây gồm ranh giới hệ thống, hợp đồng, yêu cầu và cách kiểm chứng của mã hiện tại.

| Tài liệu | Nội dung |
| --- | --- |
| [Kiến trúc](01-architecture.md) | Ba service, đường request, quyền sở hữu và shared packages |
| [Contract và nhất quán](02-contracts-and-consistency.md) | OpenAPI, sự kiện, quyền truy cập và invariant I01–I12 |
| [Kiểm chứng và di trú](04-validation-and-cutover.md) | Các lệnh kiểm tra và runbook chuyển dữ liệu |
| [Yêu cầu FR/NFR](06-functional-nonfunctional-requirements.md) | Hành vi bắt buộc, mục tiêu định lượng và giới hạn |
| [Giao thức đo](07-benchmark-protocol.md) | Policy, workload, mẫu đo và cách đánh giá |
| [Danh mục ADR](../docs/phase2-architecture/07-adr-index.md) | Quyết định còn chi phối hệ thống; xem trạng thái từng ADR |

Mô tả chi tiết nằm ở [bộ kiến trúc](../docs/phase2-architecture/README.md), [chức năng và đa chi nhánh](../docs/phase2-architecture/11-application-behavior.md), [hướng dẫn chạy](../HUONG_DAN_CHAY.md) và [runbook vận hành](../deploy/phase2/README.md).

ADR lưu bối cảnh và hệ quả của quyết định; một số ADR có trạng thái superseded hoặc rejected. Chúng không mô tả một tính năng đang bật chỉ vì mã thử nghiệm từng tồn tại. Đặc biệt, runtime Clinic đọc bảng nguồn; projection CQRS đã được loại bỏ theo [ADR-CQRS-06](cqrs/evidence/adr-cqrs-06.md).

Các JSON policy, fixture và manifest mà công cụ đọc vẫn thuộc source. Các báo cáo thử nghiệm, nhật ký, kế hoạch công việc, handoff phiên, kinh nghiệm và tài liệu ôn bảo vệ được lưu ngoài repo. Kết quả của một lượt chạy chỉ có giá trị với đúng source, cấu hình và phạm vi được ghi trong artifact của lượt đó.
