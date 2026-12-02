# Chức năng ứng dụng và phạm vi đa chi nhánh

## Tác nhân và nghiệp vụ

Chủ nuôi quản lý hồ sơ/thú cưng, đặt lịch khám/Spa/hotel, xem bệnh án, hóa đơn và thông báo của mình. Nhân viên tiếp nhận khách tại quầy, xử lý lịch/hotel và nghiệp vụ được phân quyền; bác sĩ/admin quản lý bệnh án; admin quản lý cấu hình và chi nhánh. Quyền chính xác theo thao tác nằm ở `packages/contracts/src/permissions.ts`, không suy quyền chỉ từ tên vai trò. Người chưa đăng nhập có thể mở QR công khai và gửi báo tìm thấy thú cưng trong phạm vi token QR/rate limit.

| Miền | Hành vi và dữ liệu |
| --- | --- |
| Tài khoản | Đăng ký/đăng nhập, cập nhật hồ sơ, đổi mật khẩu; kích hoạt tài khoản khách tại quầy bằng token một lần, có hạn/revoke |
| Thú cưng | Hồ sơ theo owner, QR token có thể thay/thu hồi, cấu hình dữ liệu công khai và báo cứu hộ |
| Lịch khám/Spa | Tạo, tra cứu/lọc, đổi trạng thái, hủy/undo theo lifecycle; kiểm revision, slot pet/bác sĩ và sức chứa |
| Bệnh án/ảnh | Tạo bệnh án gắn lịch, hoàn tất lịch atomic, sửa theo revision; ghi tác giả từ phiên; ảnh qua S3 và URL ký, audit/retention |
| Hotel | Đặt phòng theo chi nhánh/loại phòng/đêm, theo dõi lưu trú, ghi chú chăm sóc và checkout theo điều kiện thanh toán |
| Billing | Invoice theo nguồn, số tiền VND do backend tính; appointment dùng saga, UI tra operation pending; thanh toán/replay không ghi thu hai lần |
| Thông báo | Sự kiện hoặc gửi theo quyền; phân trang, unread count, đọc/đọc tất cả/xóa; giao lặp không hồi sinh dữ liệu |
| Dashboard | Bootstrap và tổng hợp theo miền, owner và phạm vi chi nhánh; dữ liệu phân trang không dùng thay tổng toàn bộ |

API chi tiết ở [Core](../../backend/openapi.json), [Clinic](../../services/clinic/openapi.json) và [Notification](../../services/notification/openapi.json). VNPay sandbox chỉ hoạt động khi được cấu hình/bật; xem [hướng dẫn thanh toán](../../VNPAY_SANDBOX.md). Không có tích hợp email/SMS hay ngân hàng thật được mặc nhiên bảo đảm từ luồng demo.

## Chi nhánh và phân quyền dữ liệu

Core sở hữu danh mục chi nhánh và phân công nhân viên/bác sĩ; lịch ở Clinic, hotel và hóa đơn ở Core lưu `branchId`. Định danh là slug 2–40 ký tự thường, số hoặc dấu `-`; nhánh mặc định là `main`. Nguồn quy tắc: `packages/contracts/src/branches.ts`, [Core branches](../../backend/src/application/services/branches.ts), [API chi nhánh](../../backend/src/routes/branches.ts).

Admin có phạm vi toàn chuỗi; owner bị giới hạn bởi quyền sở hữu dữ liệu. Staff/doctor có `branchIds` được giới hạn vào các chi nhánh đó; không có danh sách giới hạn thì phạm vi toàn chuỗi. Bộ lọc `branchId` chỉ thu hẹp phạm vi đã được cấp. Kiểm này áp dụng ở backend cho lịch, hotel, hóa đơn và dashboard tương ứng, gồm danh sách, chi tiết và thao tác ghi; không dựa vào dropdown frontend. Hộp thư Notification quản trị cũng giới hạn theo chi nhánh: proxy của Core ký phạm vi của nhân viên/bác sĩ vào header `X-Branch-Scope` (token RS256 sống 30 s, đọc lại phân công ở mỗi request), Notification kiểm chữ ký rồi giới hạn danh sách, số chưa đọc, đọc, đọc tất cả và xóa; `branchId` chỉ thu hẹp phạm vi này. Thiếu hoặc sai bằng chứng thì nhân viên/bác sĩ nhận 403, không bao giờ thấy toàn chuỗi. Vì vậy hộp thư của nhân viên/bác sĩ cần đi qua Core: topology `direct` (nginx tới thẳng Notification) trả 403 cho họ. Nguồn: `backend/src/domain/branchScope.ts`, `services/clinic/src/http/scope.ts`, `backend/src/composition/notificationScope.ts`, `services/notification/src/branchScope.ts`.

| Quy tắc | Hiệu lực |
| --- | --- |
| Chi nhánh ngừng hoạt động | Từ chối nhận lịch mới; dữ liệu lịch sử vẫn có thể được tra cứu theo quyền |
| Sức chứa lịch | Cấu hình riêng theo chi nhánh/resource group; không có cấu hình riêng thì dùng mặc định chung |
| Slot chưa có booking | Availability vẫn dùng sức chứa đã cấu hình cho chi nhánh |
| Sức chứa khách sạn | Theo chi nhánh, loại phòng và từng đêm; không được hạ thấp hơn số chỗ đã giữ |
| Pet và bác sĩ | Chặn lịch active chồng slot trên toàn chuỗi, kể cả khác chi nhánh |
| Chi nhánh của lịch | Không đổi `branchId` của appointment sau khi tạo |
| Bệnh án | Không được hoàn tất lịch nằm ngoài chi nhánh mà actor được truy cập |
| Thông báo/hóa đơn | Snapshot và payload mang ngữ cảnh chi nhánh; nhánh mặc định có quy tắc tương thích contract cũ |

Nguồn sức chứa: `services/clinic/src/infrastructure/persistence/appointmentRepository.ts`, `backend/src/infrastructure/persistence/hotelCapacityRepository.ts` và migrations trong [Clinic](../../services/clinic/prisma/migrations) / [Core](../../backend/prisma/migrations). Các guard hiện hành bao gồm [dashboard](../../tools/phase2/clinic-dashboard-branch.test.mjs), [bệnh án](../../tools/phase2/medical-branch-scope.test.mjs), [availability](../../tools/phase2/availability-branch-capacity.test.mjs) và [notification](../../tools/phase2/notification-branch.test.mjs).

## Trạng thái giao diện và giới hạn kiến trúc

Frontend tải theo màn hình, phân biệt đang tải/lỗi/dữ liệu cũ và kết quả ghi thành công nhưng tải lại lỗi. Billing 202 hiển thị đang xử lý và tra lại operation; đổi tài khoản không nhận response của phiên cũ. Notification lỗi không được biến thành số unread bằng 0 giả hoặc chặn một thao tác Clinic vẫn khả dụng.

Đa chi nhánh đang dùng chung deployment và database theo service. Chi nhánh không phải tenant có hạ tầng hoặc DB riêng. Hệ thống chưa có module nhân sự/kho thuốc, HA đa vùng hay năng lực phục vụ được chứng nhận cho một số người dùng cố định. Xem [deployment](06-deployment.md), [chất lượng](08-quality-scenarios.md) và [đánh đổi hiện hành](12-patterns-and-tradeoffs.md).
