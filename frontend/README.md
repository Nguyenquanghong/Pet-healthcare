# Frontend

Giao diện React, TypeScript và Vite cho NIPOPETO.

Chạy toàn bộ ứng dụng bằng Docker Compose theo [README ở thư mục gốc](../README.md#chạy-toàn-bộ-ứng-dụng-bằng-docker-compose-trên-máy-mới). `Dockerfile.frontend` build giao diện với `VITE_API_BASE_URL=/api`; Nginx phục vụ giao diện và chuyển tiếp `/api/` tới backend. Cổng mặc định là `http://localhost:5173`, có thể đổi bằng `FRONTEND_PORT` trong `.env.docker`.

Dữ liệu nghiệp vụ được tải từ REST API; token đăng nhập được lưu trong `sessionStorage` của trình duyệt.
