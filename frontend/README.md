# Frontend

Giao diện React/TypeScript/Vite của NIPOPETO, dùng React Router, Tailwind CSS và REST API qua Core Gateway.

`src/App.tsx` khai báo route/lazy load màn hình. `src/routes/owner/` phục vụ chủ nuôi; `src/routes/admin/` phục vụ quản trị viên/nhân viên/bác sĩ theo permission; `src/routes/auth/` và `src/routes/public/` chứa đăng nhập, kích hoạt và QR cứu hộ.

- `src/services/apiClient.ts`: HTTP JSON, Bearer token, deadline và hủy request khi phiên đổi.
- `src/store/SessionContext.tsx`: danh tính, xác minh `/auth/me`, quyền/chi nhánh; không tải toàn bộ dữ liệu nghiệp vụ.
- `src/components/`, `src/hooks/`, `src/types/`: giao diện, tải dữ liệu theo màn hình và kiểu dữ liệu.

Token lưu trong `sessionStorage` theo tab. Đổi phiên hủy request cũ và bỏ response muộn. Permission UI dùng để hiển thị hành động; API kiểm tra từng request. Collection nghiệp vụ đọc `items/pagination/counts/related`, tải/lọc theo màn hình.

## Phát triển

Dùng Node.js 24, cài dependency bằng `npm ci` tại root:

```powershell
npm run dev:frontend
npm run build -w frontend
npm run preview -w frontend
```

Vite dev ở `http://localhost:5173`. `VITE_API_BASE_URL` mặc định dev là `http://localhost:5000/api`; đặt trong `frontend/.env` theo `.env.example`. Chọn `/api` dùng Vite proxy tới Core 5000. Khi gọi khác origin, backend cần cho phép origin frontend qua `CORS_ORIGIN`. `VITE_*` được nhúng vào build, không chứa secret.

[Docker ba service](../README.md#chạy-local-ba-service-bằng-docker) build với `VITE_API_BASE_URL=/api`; Nginx phục vụ SPA và proxy API. Cổng 5173 đổi bằng `FRONTEND_PORT` trong `.env.docker`; container không đọc `frontend/.env` lúc chạy. Ảnh y tế lấy qua URL S3 ký do Clinic cấp.

## Kiểm tra

`npm run build -w frontend` kiểm TypeScript/bundle; `npm run test:e2e` dùng Playwright root. Các suite theo miền: `phase2:test:notification-ui`, `activity:test:ui`, `phase2:test:e2e`. Xem [runbook frontend](../deploy/phase2/frontend-runtime.md) về build, Chromium và stack thử. Test có cả API mock/API thật, cần chọn đúng cấu hình.

Xem [tiếp nhận/kích hoạt](../README.md#nhân-viên-tạo-thú-cưng-và-đặt-dịch-vụ-tại-quầy), [lưu trú/thanh toán](../README.md#lưu-trú-và-thanh-toán) và [kiến trúc runtime](../docs/phase2-architecture/README.md).
