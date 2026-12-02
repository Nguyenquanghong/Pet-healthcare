# Frontend theo màn hình và kiểm với ba service

Frontend React/TypeScript gọi Core /api làm gateway. Session giữ identity; dữ liệu nghiệp vụ được tải theo màn hình/query và scope. Hướng dẫn chạy ứng dụng nằm ở [HUONG_DAN_CHAY](../../HUONG_DAN_CHAY.md), [Frontend README](../../frontend/README.md).

## Chuẩn bị và chạy kiểm

Cần Node 24, Docker với [hạ tầng thử riêng](README.md), Chromium Playwright và nginx cho bộ runtime đầy đủ. Các backend/shared package phải build trước.

```powershell
npm run phase2:build
npm run phase2:up
npm exec -- playwright install chromium
# Windows: nginx pin trong test-results
npm run phase2:prepare:nginx
npm run phase2:test:e2e
# UI intercept: cần frontend build
npm run build -w frontend
npm run phase2:test:notification-ui
```

Linux dùng nginx đã cài; không chạy lệnh chuẩn bị Windows. Bộ đầy đủ là `npm run phase2:verify`.

Runner E2E build frontend với VITE_API_BASE_URL=/api cho proxy thử, xác minh project/DB/role/marker trước migrate/fixture. Browser proxy dùng 127.0.0.1:5189; cổng phải trống. Các process backend dùng ports được runner chọn. Browser chặn URL ngoài proxy thử. Không chạy đồng thời E2E, benchmark và bộ proof trên cùng project.

## Phạm vi từng loại kiểm

| Loại | Kiểm được | Giới hạn |
| --- | --- | --- |
| UI intercept | Loading/error/retry, thao tác form, branch selector, query/session và contract browser | Không chứng minh API/transaction hoặc broker thật |
| Phase 2 E2E | Login/hash/authorization qua API thật; Core/Clinic/Notification, SQL/broker, billing reconciliation | Fixture tổng hợp trên host thử |
| Kiểm tải | Latency/throughput/tài nguyên/đối soát theo workload | Chạy riêng theo [benchmark guide](../../benchmarks/phase2/README.md); E2E không chứng nhận capacity |

API helper/fixture của suite không phải tài khoản production. Limiter vẫn có hiệu lực; không reset quota hoặc restart giữa ca để che process loss. Suite theo dõi exit code/signal/drain của các child do nó tạo. Queue phải hết ready và unacknowledged trước teardown; queue lỗi làm runner thất bại và được giữ.

## Hành vi cần giữ

- SessionContext chỉ giữ identity/auth. Lỗi /auth/me tạm thời giữ token và cho retry; lỗi xác định phiên không hợp lệ xóa phiên. Epoch, abort và remount query/form ngăn response cũ xuất hiện sau logout/login.
- Mutation đang commit vẫn được server xử lý theo actor gốc. Đổi phiên không hủy giao dịch đã gửi và không đưa kết quả đó vào UI phiên mới.
- Dashboard gọi /dashboard/core và /dashboard/clinic theo vùng. Loading/error/retry độc lập; unknown dùng dấu —. Refresh lỗi có thể giữ dữ liệu trước đó kèm thời điểm; asOf của từng vùng không phải snapshot chung ba DB.
- Unread query dùng chung header/sidebar/inbox, polling có visible/online, jitter và backoff. Billing list và pending operation có cơ chế poll riêng. Không timer bootstrap toàn cục.
- List/detail/PagedSelect đọc theo page/filter/query; search debounce, abort request cũ và kiểm session/query/sequence trước cập nhật. Selection ở trang khác được lấy detail riêng; xóa dòng cuối dựa totalPages của server để clamp page.
- Mutation invalidate query liên quan đang mount. Notification lỗi không làm reload Clinic thất bại. Ghi thành công nhưng reload lỗi phải báo đã lưu; retry đọc không gửi lại POST.
- Create/billing giữ key/body/operationId theo phiên. HTTP 202 hiển thị đang xử lý, poll operation bounded và cho kiểm tra lại; đóng form không đồng nghĩa abort. Chỉ lỗi xác định mới cho tạo intent/key mới.
- Branch selector gửi branchId và dữ liệu UI theo quyền; staff/doctor không có quyền branch khác không được lộ list/count/related. Kiểm cả đổi branch khi request đang bay.
- Clinic trả directory source/projection version và searchReady cho trường hợp tìm kiếm chưa bắt kịp; projection không cấp quyền. Appointment read projection đã gỡ không phải lựa chọn của UI.
- Bootstrap còn là adapter cho caller tương thích; frontend hiện dùng query theo màn hình. Region unavailable/count unknown không được biến thành số 0 giả hoặc token hết hạn.

## Artifact và triển khai

Artifacts ở test-results/phase2 và test-results/phase2-e2e. Fixture chứa credential/token thử giữ riêng; network evidence chỉ lưu method/path/status/count, không header/body.

Triển khai contract Core/Clinic trước frontend phụ thuộc contract mới; build VITE_API_BASE_URL theo ingress. UI rollback phải còn API tương thích. Đổi writer/ownership DB theo [migration runbook](migration-runtime.md), không đổi route về writer cũ khi target đã nhận ghi.

```powershell
docker compose -f deploy/phase2/compose.test.yml stop
```

Suite đúng đắn/UI trên fixture không thay kiểm thanh toán/ngân hàng thật, restore đầy đủ hoặc đo hiệu năng trên môi trường phục vụ người dùng.
