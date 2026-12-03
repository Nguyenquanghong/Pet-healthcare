# Phân công ôn bảo vệ

Phân công ngày 03/12/2026: **Keng / luongkien25** phụ trách kiến trúc, Core và tích hợp; **Nguyenquanghong** phụ trách thanh toán và trải nghiệm thu ngân; **copilothero002-ops** chỉ nhận phần kiểm thử khi tham gia trở lại. Keng và Hồng chủ động chuẩn bị đủ nội dung và demo chính.

Đây là phân công học và kiểm chứng. Khi trình bày đóng góp, mỗi người nói rõ phần trực tiếp thực hiện và phần phối hợp.

## Phần chung

Tất cả đọc [01 Hành trình phát triển](01-hanh-trinh-phat-trien.md) và hiểu luồng đặt lịch → khám → hóa đơn → thanh toán → thông báo. Phải chỉ được dữ liệu nào thuộc Core, Clinic, Notification; ai được xem dữ liệu; vì sao thông báo có thể đến muộn; vì sao timeout chưa xác nhận nghiệp vụ thất bại.

## Phần riêng và kết quả cần chuẩn bị

| Người | Nội dung học sâu | Tài liệu | Kết quả cần chuẩn bị |
| --- | --- | --- | --- |
| Keng / luongkien25 | Ranh giới service; billing Core–Clinic; booking/capacity và đồng thời; quyền; outbox/inbox; CQRS và scale | Chương 02–05, 06 mục 1/4/5/11, 07 câu K1–K12; [phiếu Keng](phan-theo-thanh-vien/KENG.md) | Sơ đồ ba service/DB; một race chỗ cuối; một lỗi billing giữa chừng và đường phục hồi; giải thích quyết định CQRS cùng giới hạn số đo |
| Nguyenquanghong | Invoice/attempt; start, Return, IPN, query; confirm; cash conflict/review; receipt và lỗi đối soát trên UI | Chương 04 mục 6, 06 mục 6–7, 02 phần payment, 07 câu H1–H6; [phiếu Hồng](phan-theo-thanh-vien/NGUYENQUANGHONG.md) | Trình bày luồng 5 phút; bảng Return chưa IPN, sai tiền/chữ ký, IPN lặp, cash conflict, tắt start, lỗi reconcile; demo hoặc fixture ghi rõ phạm vi |
| copilothero002-ops, khi quay lại | Hiểu expected result của booking, revision, quyền/branch, UI, bệnh án và payment để kiểm thử | Chương 05 mục 1–3/8–10, 06 mục 1–5/9–10, 07 câu C1–C6; [phiếu kiểm thử](phan-theo-thanh-vien/COPILOT.md) | Bảng test có điều kiện, bước, expected/actual, bằng chứng; báo SHA, môi trường, lệnh, PASS/FAIL/SKIP khi chạy thật |

## Cách học và báo tiến độ

1. Đọc phần chung, sau đó đọc phiếu cá nhân và chương được giao.
2. Mở mã nguồn của luồng chính; giải thích ai gọi, nhận gì, biến quan trọng, gọi tiếp ai, ghi gì, lỗi ở giữa thì sao.
3. Tự trình bày 3–5 phút và trả lời tình huống gửi lặp, đồng thời hoặc lỗi giữa chừng thuộc phần mình.
4. Báo tiến độ trong issue cá nhân: đã học phần nào, link bản tóm tắt/demo/kết quả test, câu nào còn vướng. Chỉ tick khi đã tự thực hiện hoặc giải thích được.
5. Keng và Hồng hỏi chéo, diễn tập luồng nối Clinic → invoice → payment. Phiếu kiểm thử chờ copilot quay lại; không dùng việc đó làm điều kiện để chốt demo chính.

## Diễn tập 15 phút đề xuất

| Thời lượng | Người | Nội dung |
| --- | --- | --- |
| 0–2 phút | Keng | Bài toán và ranh giới hệ thống |
| 2–6 phút | Keng | Race capacity và billing sau crash, mở hàm/biến chính |
| 6–8 phút | Keng | Quyết định CQRS, coupling và giới hạn scale |
| 8–12 phút | Hồng | Luồng payment, Return/IPN, lặp/xung đột, receipt |
| 12–15 phút | Keng và Hồng | Demo nối luồng và trả lời câu hỏi |

Đọc [nguồn và giới hạn](09-kiem-dinh-va-nguon.md) trước khi đưa số liệu vào slide. Thời lượng này là gợi ý diễn tập; hạn hoàn thành sẽ được nhóm chốt trong issue.
