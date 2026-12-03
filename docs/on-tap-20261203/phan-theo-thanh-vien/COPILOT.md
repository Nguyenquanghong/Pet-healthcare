# Phiếu kiểm thử cho copilot

Copilot nhận phạm vi kiểm thử khi tham gia trở lại. Keng và Hồng chủ động hoàn tất phần ôn/trình bày chính. Phiếu này hướng dẫn cách hiểu hành vi cần kiểm và ghi bằng chứng kết quả.

**Luồng cần hiểu để kiểm:** chủ nuôi đặt lịch → nhân viên đổi trạng thái → bác sĩ ghi bệnh án → giao diện tải lại → chuyển invoice cho phần thanh toán của Hồng. Không gán copilot vai trò triển khai Clinic hoặc giao diện.

## Thứ tự đọc

1. [01 Hành trình](../01-hanh-trinh-phat-trien.md), hiểu vai trò ba service.
2. [05](../05-ham-booking-va-dong-thoi.md) mục 1–3 và 8–10: createOnce, tạo lịch, revision, action và branch scope.
3. [06](../06-ham-giao-dien-va-nghiep-vu.md) mục 1–5 và 9–10: hiểu hành vi API/query/paging, pending, bệnh án/ảnh để xác định expected result.
4. [07](../07-cau-hoi-bao-ve-va-bai-tap.md) câu C1–C6.

## Các nhóm kiểm thử cần nhận khi quay lại

- Booking: cùng key gửi lại không tạo lịch mới; cùng key đổi nội dung bị từ chối; slot hết chỗ trả conflict.
- Revision: hai nhân viên cùng phiên bản, thao tác thứ hai dựa trên revision cũ phải bị chặn.
- Phân quyền: owner khác, staff/bác sĩ ngoài branch, và dữ liệu `related` phải theo scope.
- Giao diện: đổi filter/phiên khi request đang chạy không hiển thị kết quả cũ; paging/total đúng contract.
- Bệnh án: ghi record và hoàn tất lịch đúng transaction; tác giả không lấy tùy ý từ form.
- Payment phối hợp Hồng: IPN lặp, sai tiền, Return chưa IPN, cash conflict và lỗi reconcile hiện đúng màn hình.

Mỗi case phải ghi điều kiện chuẩn bị, thao tác, kết quả mong đợi, kết quả thực tế và evidence. Có thể bắt đầu bằng một bộ nhỏ đã hiểu rõ, không nhận là hoàn thành toàn bộ kiểm thử chỉ vì chạy được giao diện.

## Cách báo cáo kiểm thử

Một lệnh test có trong package.json chưa có nghĩa đã chạy. Khi có lượt chạy thật, báo SHA, môi trường, lệnh, PASS/FAIL/SKIP và log. Không dùng mục tiêu kiểm thử hay test mock thay cho bằng chứng PostgreSQL/broker thật. Chương 03 và [nguồn và giới hạn](../09-kiem-dinh-va-nguon.md) giúp phân biệt phạm vi đó.
