# Phiếu ôn của Keng

**Vai trò:** Core và tích hợp. Ưu tiên ranh giới service, billing hai service, tài nguyên đồng thời, messaging, quyền, CQRS và scale theo [phân công chung](../00-phan-cong-va-trong-tam.md). Keng và Hồng chủ động chuẩn bị đủ demo chính.

## Thứ tự đọc

1. [01 Hành trình](../01-hanh-trinh-phat-trien.md) để kể được vì sao đổi kiến trúc.
2. [02 Bài toán](../02-bai-toan-va-quyet-dinh.md) và [03 Đo và quyết định](../03-cqrs-hieu-nang-va-van-hanh.md).
3. [04 Hàm Core](../04-ham-core-va-tich-hop.md) và [05 Hàm booking](../05-ham-booking-va-dong-thoi.md), mở source theo từng link.
4. [06](../06-ham-giao-dien-va-nghiep-vu.md) mục 1, 4, 5, 11 để nối client và Notification.
5. [07 Câu hỏi](../07-cau-hoi-bao-ve-va-bai-tap.md), ưu tiên K1–K12.

## Đầu ra phải tự làm được

- Vẽ ba DB và chỉ transaction cũ bị tách tại đâu.
- Kể `begin → resume → prepare → terminal → finalize/reconcile`, giải thích `expectedRevision`, `snapshot`, `state`, `finalizedAt`, `leaseUntil`.
- Vẽ hai booking tranh slot cuối và booking tranh với admin đổi capacity; chỉ khác nhau giữa row lock và shared/exclusive advisory lock.
- Đặt crash sau publish confirm và sau consumer commit, giải thích vì sao có thể lặp message nhưng effect được dedup.
- Mở `9934ede` và `70e4d57`, kể lỗi trước/sau theo thứ tự chạy cụ thể.
- Nêu được số CQRS gắn gate và trạng thái gỡ runtime; phân biệt Core hop với local-read prototype.

## Cách nói về đóng góp

Giới thiệu phạm vi Core/tích hợp theo phân công và nêu các thay đổi cụ thể có tên Git của mình. Với VNPay do Hồng sửa, nói phần tích hợp/kiểm soát ranh giới của mình và để Hồng giải thích adapter/confirm sâu.

## Khi nào đã hiểu đủ

Nhờ thành viên cùng diễn tập hỏi ngẫu nhiên một hàm. Trong khoảng hai phút, nói được input, biến, nhánh lỗi, ghi DB và người gọi tiếp; sau đó trả lời thêm “crash ở đây thì sao?”. Nếu chỉ đọc lại tên pattern, quay về ví dụ nghiệp vụ của chương đó.
