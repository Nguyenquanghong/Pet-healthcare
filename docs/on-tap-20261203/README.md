# Ôn bảo vệ Pet Healthcare — phân công ngày 03/12/2026

Bộ tài liệu dùng chung để mỗi thành viên biết phần cần học, cách lần theo mã nguồn và kết quả cần chuẩn bị. Bắt đầu bằng [phân công](00-phan-cong-va-trong-tam.md), rồi mở phiếu của mình.

Để vào kiểm thử, đọc [cách vào web, chạy test local và báo kết quả](10-cach-vao-test.md). Keng xác nhận môi trường và gửi tài khoản ứng dụng riêng trước buổi test web.

| Thành viên | Phần nhận ôn | Phiếu riêng |
| --- | --- | --- |
| Keng / luongkien25 | Kiến trúc, Core và tích hợp | [Keng](phan-theo-thanh-vien/KENG.md) |
| Nguyenquanghong | Thanh toán và trải nghiệm thu ngân | [Hồng](phan-theo-thanh-vien/NGUYENQUANGHONG.md) |
| copilothero002-ops | Kiểm thử, nhận khi tham gia trở lại | [Copilot](phan-theo-thanh-vien/COPILOT.md) |

Keng và Hồng chuẩn bị đủ nội dung và demo chính. Phân công học không thay thế xác nhận đóng góp thực tế. Tiến độ, câu hỏi còn vướng và bằng chứng hoàn thành được cập nhật trong issue cá nhân.

## Các chương

| Chương | Nội dung |
| --- | --- |
| [00 Phân công và trọng tâm](00-phan-cong-va-trong-tam.md) | Phần chung, phần riêng, đầu ra và diễn tập |
| [01 Hành trình phát triển](01-hanh-trinh-phat-trien.md) | Vì sao dự án thay đổi qua các giai đoạn |
| [02 Bài toán và quyết định](02-bai-toan-va-quyet-dinh.md) | Tính đúng, đồng thời, quyền và giao dịch |
| [03 CQRS, hiệu năng và vận hành](03-cqrs-hieu-nang-va-van-hanh.md) | Quyết định bằng số đo và giới hạn |
| [04 Hàm Core và tích hợp](04-ham-core-va-tich-hop.md) | Gateway, auth, billing, messaging |
| [05 Hàm booking và đồng thời](05-ham-booking-va-dong-thoi.md) | Dedup, lifecycle, capacity, revision và branch |
| [06 Giao diện và nghiệp vụ](06-ham-giao-dien-va-nghiep-vu.md) | UI, payment, bệnh án, ảnh và thông báo |
| [07 Câu hỏi và bài tập](07-cau-hoi-bao-ve-va-bai-tap.md) | K1–K12, H1–H6, C1–C6 và diễn tập |
| [08 Bản đồ hàm và thuật ngữ](08-ban-do-ham-va-thuat-ngu.md) | Tra tên hàm, biến và thuật ngữ |
| [09 Nguồn và giới hạn](09-kiem-dinh-va-nguon.md) | Phiên bản, nguồn đối chiếu và phạm vi kết luận |
| [10 Cách vào test](10-cach-vao-test.md) | Web chung, tài khoản, lệnh local và mẫu báo cáo trong issue |

Có thể đọc/in [bản ghép các chương 00–09](TOAN-BO-TAI-LIEU.md). Phiếu riêng vẫn là điểm bắt đầu để biết phần cần học; hướng dẫn vào test nằm ở chương 10 riêng.

## Cách học

Mỗi người đọc chương 01 và ownership trước. Sau đó theo thứ tự trong phiếu cá nhân, mở source và tự giải thích sáu ý: **ai gọi, nhận gì, biến quan trọng nghĩa gì, gọi tiếp ai, ghi dữ liệu gì, lỗi ở giữa thì sao**. Chuẩn bị phần nói 3–5 phút và một tình huống lỗi/gửi lặp/đồng thời.

## Phiên bản và liên kết

Nội dung học đối chiếu commit [`d6214d2`](https://github.com/Nguyenquanghong/Pet-healthcare/commit/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18) ngày 02/12/2026; bản chia sẻ chuẩn bị ngày 03/12. Link source và báo cáo được ghim vào commit để mở trực tiếp trên GitHub. Các chương liên kết tương đối trong repo. Khi cần hiện trạng mới nhất, xem [kiến trúc hiện hành](../phase2-architecture/README.md) và đối chiếu SHA thực tế trước khi dùng số liệu hoặc chạy test.
