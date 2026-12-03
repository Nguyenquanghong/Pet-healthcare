# Tài liệu ứng dụng và kiến trúc NIPOPETO

Repo mô tả chức năng, contract, kiến trúc và cách chạy/kiểm tra hệ thống hiện tại. Nhật ký triển khai, lesson learned, báo cáo từng đợt, prompt và kế hoạch cá nhân được lưu ngoài repo trong workspace local.

| Nội dung | Tài liệu |
| --- | --- |
| Ôn bảo vệ và phân công học ngày 03/12 | [Bộ ôn và phiếu theo thành viên](on-tap-20261203/README.md) |
| Ứng dụng, vai trò, cấu trúc và chạy nhanh | [README gốc](../README.md) |
| C4, data ownership, runtime, deployment, ADR và quan sát | [Kiến trúc chi tiết](phase2-architecture/README.md) |
| Tổng quan hệ thống | [kien-truc.md](../kien-truc.md) |
| Yêu cầu, contract, consistency và ADR | [Mục lục đặc tả](../phase2-plan/README.md) |
| Chạy local bằng Docker | [HUONG_DAN_CHAY.md](../HUONG_DAN_CHAY.md) |
| Chạy/kiểm tra từng miền trên stack thử | [Runbook](../deploy/phase2/README.md) |
| Triển khai/vận hành VM | [Runbook VM](../deploy/vm/README.md) |
| Core, frontend và service | [Core](../backend/README.md), [frontend](../frontend/README.md), [Clinic](../services/clinic/README.md), [Notification](../services/notification/README.md) |
| Contract REST | [Core OpenAPI](../backend/openapi.json), [Clinic OpenAPI](../services/clinic/openapi.json), [Notification OpenAPI](../services/notification/openapi.json) |
| Kiểm tra thủ công | [Checklist](../MANUAL_TEST_CHECKLIST.md) |
| Đo tải và công cụ benchmark | [Hướng dẫn](../benchmarks/phase2/README.md) |

Quyết định kiến trúc còn hiệu lực được giữ cùng lý do, tradeoff và giới hạn kỹ thuật. Kết quả kiểm thử/benchmark cũ chỉ xác nhận phiên bản đã đo; dùng công cụ/check hiện có để xác minh phiên bản đang chạy.
