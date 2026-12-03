# Phiếu ôn của Nguyenquanghong

**Trọng tâm:** thanh toán và trải nghiệm thu ngân. Commit `71a9022` có bằng chứng trực tiếp về IPN khi tắt start, receipt và UI đối soát; đây là điểm nên dùng để trình bày thay đổi cụ thể của mình.

## Thứ tự đọc

1. [01 Hành trình](../01-hanh-trinh-phat-trien.md) và ownership để biết invoice ở Core, nguồn lịch ở Clinic.
2. [04](../04-ham-core-va-tich-hop.md) mục 6 để biết invoice được lập ra sao; không cần thuộc mọi nhánh reconciler.
3. [06](../06-ham-giao-dien-va-nghiep-vu.md) mục 6–7: `PaymentsService`, gateway `verify/query`, repository `prepare/confirm`, receipt và reconcileError.
4. [02](../02-bai-toan-va-quyet-dinh.md) phần thanh toán/idempotency và [07](../07-cau-hoi-bao-ve-va-bai-tap.md) câu H1–H6.

## Những biến phải giải thích được

`invoiceId` là khoản phải thu; `attempt.id` là reference gửi gateway; `amount` phải khớp attempt và invoice; `transactionNo` là mã giao dịch gateway. `paymentStatus` của invoice khác `status` của attempt. `conflict` quyết định cần review thay vì ghi đè khoản đã xác nhận.

## Sáu tình huống phải tự kể

- Browser Return hợp lệ mà chưa IPN: chưa tự ghi paid.
- IPN sai chữ ký/merchant/amount: nhánh nào từ chối trước khi đổi invoice?
- IPN hợp lệ gửi hai lần: lần hai không thêm receipt.
- Cash xác nhận trước rồi VNPay thành công muộn: attempt review, không ghi đè receipt cash.
- Tắt start nhưng còn merchant/key hợp lệ: kết quả pending vẫn có đường verify/settle.
- Reconcile lỗi ở trang danh sách: state lỗi và vùng alert phải hiện đúng nơi thao tác.

## Phần demo đề xuất

Dùng dữ liệu demo hoặc fixture đã chuẩn bị, trình bày invoice unpaid, attempt và kết quả xác nhận; chỉ rõ lịch sử ghi actor hệ thống VNPay. Nếu không có môi trường gateway hoạt động, dùng luồng fixture và nói đúng phạm vi, không coi mock là giao dịch sandbox đã hoàn tất. Không thu tiền thật để luyện bảo vệ.
