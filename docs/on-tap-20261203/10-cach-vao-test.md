# Cách vào test và báo kết quả

Phân công ngày 03/12/2026: **test chức năng và diễn tập trên web chung; chạy bộ test, sửa code và tái hiện lỗi trên local riêng**. Keng giữ vận hành VM. Thành viên bắt đầu bằng bộ tài khoản ứng dụng được giao.

## 1. Điều kiện để bắt đầu trên web

URL demo theo bàn giao: **https://85-155-21-228.sslip.io**. Đây là địa chỉ dự kiến dùng cho buổi test; hướng dẫn này chưa xác nhận VM đang bật hoặc deployment đang sẵn sàng.

Keng cập nhật [issue #8](https://github.com/Nguyenquanghong/Pet-healthcare/issues/8) khi đã chuẩn bị xong:

```text
Trạng thái: SẴN SÀNG / CHƯA SẴN SÀNG
URL thực tế:
Khung giờ VM hoạt động (giờ Việt Nam):
Phiên bản code đã deploy (SHA hoặc dấu vết gói triển khai):
Chi nhánh và dữ liệu thử dành cho từng người:
VNPay: tắt / sandbox đã cấu hình và kiểm tra
Tài khoản: đã gửi riêng cho ai, gồm những role nào
```

Trước thông báo sẵn sàng, mọi người có thể đọc tài liệu và lập bảng case. Nếu không truy cập được web, ghi thời điểm/triệu chứng và hỏi Keng trong issue; chưa kết luận đó là lỗi ứng dụng khi VM chưa được xác nhận đang bật.

## 2. Người nhận và tài khoản ứng dụng

| Người | Tài khoản/dữ liệu cần nhận | Việc thực hiện |
| --- | --- | --- |
| Keng | Admin ứng dụng; quyền vận hành VM do Keng giữ | Bật VM, kiểm web/API/ảnh, xác nhận phiên bản, chuẩn bị tài khoản/dữ liệu và khung giờ test |
| Hồng | Staff/thu ngân và owner thử thuộc phạm vi hóa đơn được giao | Xem/lập hóa đơn từ dịch vụ đủ điều kiện; thanh toán tại quầy, xem receipt, kiểm lỗi UI và đối soát; phối hợp Keng cho luồng Clinic → invoice → payment |
| Copilot, khi quay lại | Hai owner khác nhau; staff/doctor có scope chi nhánh để so sánh quyền | Kiểm booking, revision, bệnh án, quyền dữ liệu và UI; phối hợp Hồng cho payment |

Keng gửi thông tin đăng nhập riêng cho người nhận, rồi ghi trong issue rằng đã bàn giao. Issue lưu tên dữ liệu thử, role và kết quả; mật khẩu, JWT, khóa merchant, khóa SSH và file môi trường giữ ngoài issue/repo. Việc giao test hiện tại không gồm cấp tài khoản quản trị FPT hoặc SSH cho các thành viên.

## 3. Test chức năng trên web

### Hồng — [issue #9](https://github.com/Nguyenquanghong/Pet-healthcare/issues/9)

1. Đăng nhập staff, xác nhận đúng chi nhánh và bộ dữ liệu được giao.
2. Lập/xem hóa đơn từ dịch vụ đã hoàn tất, ghi invoice ID/code.
3. Kiểm hóa đơn chưa thanh toán, thanh toán tại quầy và lịch sử/receipt; dùng dữ liệu mới cho từng case thay đổi trạng thái.
4. Đăng nhập owner ở cửa sổ/phiên riêng, kiểm chỉ thấy hóa đơn của owner đó.
5. Kiểm thông báo lỗi và thao tác retry/đối soát trên đúng màn hình khi có điều kiện tái hiện.
6. Chỉ chạy luồng VNPay đầu cuối khi Keng xác nhận sandbox, Return/IPN và dữ liệu thử đã sẵn sàng. Nếu VNPay đang tắt/chưa cấu hình thì ghi **CHƯA CHẠY — thiếu cấu hình sandbox**, tiếp tục phần cash/UI và test local.

Các case IPN sai chữ ký/sai tiền/gửi lặp, cash conflict và tắt start được học/kiểm bằng bộ test hoặc fixture local trước. Chỉ gọi kết quả là sandbox đầu cuối khi đã có lượt chạy thật tương ứng. Không gửi callback tự tạo vào web chung để thay cho test local. Xem [hướng dẫn VNPay](../../VNPAY_SANDBOX.md).

### Copilot — [issue #10](https://github.com/Nguyenquanghong/Pet-healthcare/issues/10)

Khi quay lại, xác nhận nhận việc trong issue rồi kiểm theo phiếu:

1. Owner A đặt lịch; owner B không xem/sửa được dữ liệu riêng của A.
2. Staff/doctor giới hạn chi nhánh chỉ xem/thao tác trong scope; kiểm cả dữ liệu related.
3. Hai phiên cùng mở một lịch: sau thao tác hợp lệ thứ nhất, thao tác dựa trên revision cũ phải bị chặn theo contract.
4. Đổi filter/phiên, kiểm phân trang/total và kết quả cũ trên UI; kiểm luồng bệnh án với đúng role.
5. Phối hợp Hồng xác nhận hành vi invoice/payment và bằng chứng UI.

Case hết chỗ, gửi lại cùng key/khác payload, race hoặc lỗi giữa chừng dùng fixture/local nếu dữ liệu chung không phù hợp. Keng và Hồng vẫn chốt nội dung/demo chính trong lúc chờ copilot quay lại.

Trên web chung, dùng dữ liệu thử được phân công; reset/seed, dừng service, đo tải và thử phục hồi chuyển sang môi trường riêng do Keng bố trí.

## 4. Chạy test tự động trên máy cá nhân

Lấy mã repo và đọc [runbook hạ tầng thử](../../deploy/phase2/README.md). Chạy từ root repo; ghi SHA thực tế bằng `git rev-parse HEAD`. Dùng cùng phiên bản nhóm đã thống nhất. Nhánh tài liệu thêm hướng dẫn, không yêu cầu deploy lại ứng dụng để đọc.

Cần Node 24/npm 11. Các suite integration/E2E cần Docker/Compose với Linux containers và các cổng thử còn trống. Project test riêng là `pet-phase2-p1-test`; bộ test dùng cấu hình/fixture riêng, không lấy connection string của VM chung.

Chuẩn bị mã build:

```powershell
npm ci
npm run phase2:build
```

**Hồng:** chạy test payment tập trung (mock/fixture, chưa phải sandbox ngân hàng):

```powershell
node --test backend/tests/payments.test.mjs
```

Sau đó, nếu có Docker, chạy proof billing Core–Clinic trên hạ tầng thử thật. Suite này dùng dữ liệu thanh toán tổng hợp, không gọi VNPay:

```powershell
npm run phase2:up
npm run phase2:test:billing
```

**Copilot khi nhận việc:** sau bước build, chạy tuần tự các suite trên hạ tầng thử:

```powershell
npm run phase2:up
npm run phase2:test:clinic
npm run phase2:test:notification-runtime
npm exec -- playwright install chromium
# Windows: chuẩn bị nginx đã ghim phiên bản/hash
npm run phase2:prepare:nginx
npm run phase2:test:e2e
```

Linux dùng nginx đã cài theo runbook frontend, bỏ bước chuẩn bị nginx dành cho Windows. Xem [frontend runtime](../../deploy/phase2/frontend-runtime.md) và [billing runtime](../../deploy/phase2/billing-runtime.md) khi thiếu điều kiện chạy. Chạy từng suite trên cùng project thử, giữ log khi lỗi; PASS/FAIL/SKIP lấy từ lượt chạy thực tế.

Khi hết phiên test local, dừng và giữ dữ liệu:

```powershell
docker compose -f deploy/phase2/compose.test.yml stop
```

## 5. Báo kết quả trong issue cá nhân

Mỗi case cần ghi:

```text
Case ID / tên:
Ngày giờ (Việt Nam):
Môi trường: web chung / local mock / local integration / VNPay sandbox
Phiên bản code và URL nếu dùng web:
Role, chi nhánh, dữ liệu thử (không kèm mật khẩu/token):
Điều kiện chuẩn bị:
Bước thực hiện hoặc lệnh:
Kết quả mong đợi:
Kết quả thực tế:
Kết luận: PASS / FAIL / CHƯA CHẠY (lý do); SKIP theo log runner nếu có
Bằng chứng: ảnh/video/log đã bỏ thông tin bí mật
Câu hỏi hoặc lỗi cần xử lý:
```

Hồng báo ở #9; copilot báo ở #10. Keng báo môi trường, tài khoản đã bàn giao, dữ liệu và diễn tập tích hợp ở #8. Chỉ tick mục đã tự thực hiện hoặc giải thích được; việc xuất bản hướng dẫn không phải bằng chứng các ca đã chạy.
