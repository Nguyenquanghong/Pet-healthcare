# Backend

Express REST API dùng Prisma và PostgreSQL, chia tầng route → application/domain → infrastructure.

Chạy cùng frontend bằng Docker Compose theo [README ở thư mục gốc](../README.md#chạy-toàn-bộ-ứng-dụng-bằng-docker-compose-trên-máy-mới). Cấu hình trong `.env.docker` ở thư mục gốc; Compose chạy dịch vụ `migrate` trước khi khởi động `api`.

API mặc định ở `http://localhost:5000/api`; kiểm tra kết nối database tại `/api/health`, đặc tả OpenAPI tại `/api/openapi.json` và Swagger UI tại `/api/docs/`.
