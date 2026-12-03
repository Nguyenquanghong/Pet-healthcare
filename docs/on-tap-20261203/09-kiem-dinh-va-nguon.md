# Nguồn, phiên bản và giới hạn của bộ ôn

Bản chia sẻ được chuẩn bị ngày 03/12/2026 từ bộ ôn ngày 02/12. Mã nguồn được đối chiếu ở commit [`d6214d2`](https://github.com/Nguyenquanghong/Pet-healthcare/commit/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18). Liên kết source và báo cáo trong các chương được ghim vào mốc này để cả nhóm đọc cùng phiên bản. Khi chạy ứng dụng hoặc test trên phiên bản khác, ghi lại SHA thực tế.

## Phạm vi

Các chương 01–08 giải thích hành trình, bài toán, hàm/biến và cách tự hỏi. Chương 00 cùng phiếu cá nhân giao phần học. Nội dung lịch sử và kết quả đo là tư liệu tại mốc đã ghi; việc xuất bản bộ ôn không tạo thêm một lượt chạy test, sandbox, database, Docker hay benchmark mới.

## Các điều phải phân biệt khi trình bày

- Appointment CQRS projection từng được tắt mặc định ngày 23/10 rồi gỡ runtime ngày 28/10. DirectoryProjection còn tồn tại phục vụ mục đích khác. Không mô tả projector cũ như runtime hiện hành chỉ cần bật flag.
- Prototype local-read authorization ADR-P18 và thử resize drain là các thử nghiệm có phạm vi riêng. Có runner hoặc báo cáo trên main không đồng nghĩa runtime thử nghiệm đã được gộp.
- Timeout billing chưa xác định kết quả; không tự thả reservation hoặc tạo ý định mới khi chưa tra/reconcile operation cũ.
- Chữ ký payment đúng chưa đủ: vẫn phải kiểm reference, merchant, số tiền và trạng thái. Return không tự ghi invoice paid.
- Mỗi số đo phải đi cùng phiên bản, môi trường, workload và giới hạn. Quan sát thu hồi 146 ms không phải SLA; nhiều replica trên một VM chưa phải HA đa-node.
- Ví dụ minh họa, fixture và test mock phải được gọi đúng tên; chỉ báo PASS/FAIL/SKIP cho lượt chạy đã có bằng chứng.

## Nguồn dùng để kiểm lại

| Mục đích | Nguồn |
| --- | --- |
| Kiến trúc cập nhật của repo | [Mục lục kiến trúc](../phase2-architecture/README.md) |
| Sơ đồ và ownership tại mốc học | [Data ownership](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/04-data-ownership.md), [runtime flows](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/05-runtime-flows.md) |
| Giao dịch và bất biến | [Contracts and consistency](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/02-contracts-and-consistency.md) |
| Quyết định còn chi phối hệ thống | [ADR index](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/07-adr-index.md) |
| CQRS | [ADR-CQRS-06](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/cqrs/evidence/adr-cqrs-06.md), [chốt CQRS](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/cqrs/FINAL-CQRS-20261023.md) |
| VM, Core hop và prototype | [ADR-P16](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [hỏi đáp](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/14-bao-ve-hoi-dap.md) |
| Tìm hàm và biến | [Bản đồ hàm và thuật ngữ](08-ban-do-ham-va-thuat-ngu.md) |

Ưu tiên source và contract đúng phiên bản, rồi ADR/báo cáo có ngày và SHA tương ứng. Một finding audit cũ hoặc ghi chú lịch sử không tự chứng minh lỗi vẫn tồn tại trên bản đang chạy.
