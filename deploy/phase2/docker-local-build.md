# Build image Docker trên máy phát triển

Chọn cấu hình chạy theo [HUONG_DAN_CHAY](../../HUONG_DAN_CHAY.md). Root Compose là cấu hình local tương thích; overlay docker-compose.phase2.yml bật đủ Core/Clinic/Notification. Image build không tự chứng minh migration/runtime hoạt động.

## Chuẩn bị và build

Cần Docker Desktop/Engine với Linux containers, Compose và đủ chỗ cho image/cache. Các helper chuẩn bị env/keys chạy trên local của đúng cấu hình; không chép env/credential sang Git.

```powershell
docker system df
# Chuẩn bị env/keys cho cấu hình ba service:
npm run docker:prepare-phase2
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.phase2.yml build
# Cấu hình local tương thích, nếu cần:
npm run docker:prepare-notifications
docker compose --env-file .env.docker build
```

Build không chạy migration. Bước up của Compose chạy service migrate theo env được chọn; kiểm DB/role và quy trình ownership trước khi đưa cấu hình vào dữ liệu đang dùng. Dựng stack thử bằng [runbook thử](README.md) nếu mục tiêu là integration trên fixture riêng.

Dockerfile frontend cần local patched braces trong build context; backend build shared packages và mang workspace dist vào runtime. .dockerignore loại node_modules, generated/build output, env thật và artifacts thử trên host. Các generated client được tạo lại trong build.

## Vị trí dữ liệu Docker Desktop

Di chuyển checkout không di chuyển Docker image/volume/cache. Nếu muốn đặt Docker disk trên ổ khác, dùng Docker Desktop → Settings → Resources → Advanced → Disk image location, chọn thư mục đích rồi Apply & Restart. Giữ dữ liệu hiện có; không reset/purge chỉ để đổi vị trí.

Không tự move/delete file VHD khi Docker đang chạy. Xóa build cache trong VM không bảo đảm VHD trên Windows co ngay. Cấu hình và vị trí thực tế phụ thuộc bản Docker Desktop; tham khảo [Docker WSL](https://docs.docker.com/desktop/features/wsl/).

## Kiểm sau build

Dùng hướng dẫn chạy của cấu hình đã chọn và kiểm health, ingress/API, worker/outbox, Notification, bucket ảnh. Core ký RSA; sau đổi cấu hình ký, token không tương thích cần đăng nhập lại. Writer legacy không được bật lại trên dữ liệu đã chuyển ownership; xem [migration runbook](migration-runtime.md).
