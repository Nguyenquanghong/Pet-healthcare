# Pet Healthcare (NIPOPETO)

Ứng dụng quản lý thú cưng, lịch khám/Spa, bệnh án và ảnh y tế, lưu trú khách sạn, hóa đơn/thanh toán và thông báo. Frontend dùng React/TypeScript/Vite; API dùng Express/TypeScript, Prisma và PostgreSQL. Hệ thống hiện tại có ba service Core, Clinic & Scheduling và Notification, mỗi service sở hữu database/client riêng.

## Chạy local ba service bằng Docker

`docker-compose.phase2.yml` bổ sung Clinic API/worker/DB/migration, worker hóa đơn Core và Redis vào Compose gốc; bật strict runtime và scoped credentials. Đây là chế độ local trên **storage mới**. Không dùng lệnh này để chuyển dữ liệu đang dùng: cần backup/restore, nhập dữ liệu và đối soát theo [runbook P7](deploy/phase2/migration-runtime.md). Entry point từ chối nếu Core còn notification, lịch, bệnh án, ảnh hoặc lịch sử appointment cũ; không xóa dữ liệu để vượt chốt.

Cần Docker Desktop/Linux containers và Docker Compose hỗ trợ `!override`. Thực hiện ở thư mục gốc repo. Sao chép `.env.docker.example` thành `.env.docker` nếu chưa có; điền `POSTGRES_PASSWORD`, `DATABASE_URL=postgresql://nipopeto:<mật-khẩu-URL-encoded>@postgres:5432/nipopeto?schema=public` và `JWT_SECRET` ngẫu nhiên ít nhất 32 ký tự (cấu hình tương thích). Stack tách dùng RSA do helper tạo, không đưa file môi trường vào Git.

Với Node.js 24 trên host:

```powershell
node tools/docker/prepare-phase2.mjs .env.docker
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.phase2.yml config --quiet
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.phase2.yml up --build -d
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.phase2.yml ps -a
```

Ở chế độ này Core không chạy bằng tài khoản owner của DB: job một lần `core-db-roles` chạy sau `migrate`, chặn DB còn dữ liệu lâm sàng cũ (`LOCAL_*_MIGRATION_REQUIRED`), rồi tạo role `core_app` (không superuser, không DDL) theo `deploy/phase2/db-roles/core.sql`. `api`, `core-outbox`, `core-billing` nối DB bằng `core_app`, không đọc hay ghi được bảng lâm sàng cũ; `migrate` vẫn dùng owner. Helper sinh `CORE_RUNTIME_DB_PASSWORD` nếu còn thiếu, giữ nguyên khóa RSA/mật khẩu DB có sẵn, từ chối nhóm cấu hình dở dang và không đọc/ghi database. Nếu chưa cài Node, thay lệnh helper bằng:

```powershell
docker run --rm --mount "type=bind,source=$((Get-Location).Path),target=/work" --workdir /work node:24-bookworm-slim node tools/docker/prepare-phase2.mjs .env.docker
```

Helper không cần `npm install`. API Core mở loopback; Clinic/Notification/Redis/broker không publish cổng. Frontend đi qua Core adapter. Compose cấu hình CIDR tin cậy: Core tin frontend Nginx, Clinic/Notification tin các proxy Core; client không được tự chọn bucket bằng header. Ba DB local có tài khoản bootstrap trên ba PostgreSQL riêng; cấu hình production cần runtime role ít quyền theo runbook triển khai.

Kiểm toàn bộ wiring trên project UUID riêng, không đọc `.env.docker`:

```powershell
npm run test:docker:phase2
```

Test build image với cache, chạy migration trên volume mới, kiểm ownership, directory/outbox/inbox, hóa đơn/reservation, idempotency, quyền và guard cutover; tự stop project và giữ evidence/volume. Không chạy seed legacy trong chế độ này. Notebook tải: [hướng dẫn](benchmarks/phase2/README.md). Contract và quyết định kiến trúc: [mục lục đặc tả](phase2-plan/README.md).

## Chia sẻ bản demo và nhận VNPay IPN bằng ngrok trong Docker

Sau khi chuẩn bị `.env.docker` và ba service theo phần trên, điền thêm hai giá trị của người chạy demo:

```dotenv
NGROK_DOMAIN=your-assigned-name.ngrok-free.dev
NGROK_AUTHTOKEN=<authtoken của tài khoản ngrok trên máy này>
```

Thay hostname minh họa bằng dev domain ngrok cấp cho tài khoản; chỉ nhập hostname, không thêm `https://`, cổng hoặc đường dẫn. Token đã lưu bởi ngrok CLI trên Windows không tự chuyển vào container; điền token vào `.env.docker`. Người nhận chỉ cần Docker, không cần cài ngrok trên hệ điều hành.

```powershell
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.phase2.yml -f docker-compose.ngrok.yml config --quiet
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.phase2.yml -f docker-compose.ngrok.yml up --build -d
docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.phase2.yml -f docker-compose.ngrok.yml logs --tail 50 ngrok
```

Máy đã có stack phải giữ cùng tên project Compose đang dùng (`-p` hoặc `COMPOSE_PROJECT_NAME`) để dùng đúng containers/volumes hiện tại. Nếu agent ngrok trên Windows đang dùng cùng domain, dừng agent đó trước khi bật container ngrok.

Luồng: HTTPS ngrok → `frontend:8080` (Nginx) → `/api/` tới Core. Ngrok chờ frontend healthy, không cần publish thêm cổng và không mở web inspector. Overlay tự đặt CORS cho origin local và domain ngrok, đồng thời đặt Return URL thành `https://<NGROK_DOMAIN>/owner/billing`. Giá trị `VNPAY_RETURN_URL`/`CORS_ORIGIN` trong `.env.docker` được overlay thay thế khi dùng file này. VNPay vẫn tắt cho tới khi người chạy đặt `VNPAY_ENABLED=true` và điền TmnCode/HashSecret.

Khai Website là `https://<NGROK_DOMAIN>` và IPN là `https://<NGROK_DOMAIN>/api/payments/vnpay/ipn` với VNPay. Kiểm thử đầu cuối theo [VNPAY_SANDBOX.md](VNPAY_SANDBOX.md). HTTPS IPN phải nhận được JSON của backend thay vì trang HTML/cảnh báo truy cập.

Dừng riêng tunnel bằng cùng các tham số Compose và `stop ngrok`; ứng dụng/DB vẫn chạy. Chạy local không tunnel bằng hai file Compose đầu như trước. Dữ liệu DB nằm trong volume của từng máy, không tự đi theo mã nguồn. Ảnh bệnh án hiện dùng S3 presigned URL qua `BLOB_PUBLIC_ENDPOINT` loopback; muốn xem ảnh từ máy khác cần cấu hình public endpoint S3 riêng, tunnel web này chưa cung cấp đường đó. Máy chạy demo phải bật Docker và có Internet trong lúc dùng link công khai.

Image/CLI theo [hướng dẫn Docker chính thức của ngrok](https://ngrok.com/docs/using-ngrok-with/docker).

## Phạm vi và kiến trúc hiện tại

| Thành phần | Sở hữu và trách nhiệm |
| --- | --- |
| Core (`backend/`) | Tài khoản, chủ nuôi/thú cưng, chi nhánh/phân công, Hotel, tài chính; ký JWT, directory nội bộ và API Gateway |
| Clinic (`services/clinic/`) | Lịch khám/Spa, bệnh án/ảnh y tế, sức chứa slot, lịch sử lịch hẹn và reservation hóa đơn |
| Notification (`services/notification/`) | Hộp thư, mẫu thông báo, consumer/inbox, retry và DLQ |
| `packages/contracts`, `packages/messaging`, `packages/runtime` | Contract/permission, relay/consumer và runtime dùng chung |

Mỗi service chỉ truy cập database của mình. Directory nội bộ cung cấp quyền/quan hệ hiện hành. Outbox → RabbitMQ → inbox giao ít nhất một lần, consumer phải xử lý lặp. Hóa đơn Clinic dùng prepare/commit/release và reconciler tại Core. Redis chia sẻ rate limit; ảnh y tế ở object storage S3 với URL ký có thời hạn.

Chủ nuôi có tài khoản quản lý thú cưng, đặt lịch, đặt phòng, xem bệnh án/hóa đơn của mình. Nhân viên và quản trị viên có thể tạo hồ sơ khách mới tại quầy, thêm thú cưng, tạo lịch khám/Spa và đặt phòng thay khách; xác nhận lịch, check-in, ghi chăm sóc/bệnh án, chốt phí và đối chiếu thanh toán. Khách đến trực tiếp không cần đăng ký tài khoản trước để dùng dịch vụ. VNPay tắt mặc định; chưa có đặt cọc, trả góp hoặc hoàn tiền. Lịch khám/Spa có chi nhánh, sức chứa theo nhóm dịch vụ và kiểm tra availability; Hotel có sức chứa theo chi nhánh/loại phòng. Nhân viên/bác sĩ được phân chi nhánh chỉ thao tác trong phạm vi được cấp.

```text
HTTP JSON / JWT middleware (backend/src/routes, backend/src/middleware)
                    ↓
Nghiệp vụ và hợp đồng repository (backend/src/application, backend/src/domain)
                    ↓
Repository Prisma / transaction (backend/src/infrastructure) → PostgreSQL
```

`backend/src/composition/coreApp.ts` lắp Core API, runtime, Gateway và các miền nghiệp vụ. Khi cấu hình `CLINIC_SERVICE_URL`, Core chuyển route lâm sàng tới Clinic và không lắp repository lâm sàng cũ; `backend/src/legacy/` giữ runtime tương thích cho kiểm thử/đối chứng. Tầng `application`/`domain` không import Express hay Prisma; script `test:architecture` kiểm tra ranh giới này. Prisma schema và migrations ở `backend/prisma/`. Frontend gọi API qua `frontend/src/services/apiClient.ts`, không truy cập PostgreSQL trực tiếp.

### Hợp đồng API cơ bản

Base URL: `http://localhost:5000/api`; request/response dùng JSON (DELETE thành công có thể trả `204` không có body). Đặc tả đầy đủ và schema: [`backend/openapi.json`](backend/openapi.json), khi chạy API xem `/api/openapi.json` hoặc `/api/docs/`. Lỗi nghiệp vụ trả mã HTTP và JSON dạng `{ "error": "..." }`.

| Method và đường dẫn | Vai trò | Công dụng |
| --- | --- | --- |
| `POST /auth/owner/login`, `POST /auth/admin/login` | Công khai | Đăng nhập, nhận JWT |
| `POST /owners` | JWT admin/nhân viên | Tạo hồ sơ khách tại quầy, chưa cấp đăng nhập online; không trả token |
| `POST /owners/{id}/activation` | JWT admin/nhân viên | Cấp liên kết kích hoạt sau khi xác minh khách và email |
| `POST /auth/owner/activation/inspect`, `POST /auth/owner/activation` | Công khai, cần mã kích hoạt | Kiểm tra liên kết và đặt mật khẩu trên hồ sơ cũ; không trả JWT |
| `GET /pets`, `POST /pets` | JWT chủ nuôi/nhân viên theo nghiệp vụ | Xem/tạo thú cưng |
| `GET /appointments`, `POST /appointments` | JWT | Xem/tạo lịch; chủ nuôi chỉ xem dữ liệu của mình |
| `GET /medical-records`, `POST /medical-records` | JWT; POST chỉ doctor/admin theo permission | Xem/tạo bệnh án |
| `PATCH /medical-records/{id}`, `DELETE /medical-records/{id}` | JWT doctor/admin theo permission | Sửa nội dung hoặc xóa bệnh án |

JWT gửi bằng header `Authorization: Bearer <token>`. Middleware bảo vệ các nhóm route riêng tư trước khi xử lý. Khi sửa bệnh án đã tạo, thú cưng, chủ nuôi và lịch liên kết cố định; gửi giá trị khác hoặc `null` để gỡ sẽ nhận `422`. Clinic/Notification có contract riêng tại [`services/clinic/openapi.json`](services/clinic/openapi.json) và [`services/notification/openapi.json`](services/notification/openapi.json).

## Dữ liệu demo và phát triển

Dùng Node.js 24, chạy `npm ci` một lần tại root. `npm run build` build các package dùng chung, Core và frontend; `npm run phase2:build` build package dùng chung và ba service. `npm run dev` chạy Vite và Core, không tự dựng Clinic/Notification, worker, DB hoặc broker; xem [runbook từng miền](deploy/phase2/README.md).

Mở giao diện tại `http://localhost:5173`, API tại `http://localhost:5000/api`, Swagger tại `/api/docs/`. Đổi cổng bằng `FRONTEND_PORT`, `PORT`, `CORE_DB_PORT`, `BLOB_PORT`; cập nhật origin/URL liên quan. Frontend Docker gọi `/api` qua Nginx, không đọc `frontend/.env`. Nginx giới hạn body 8 MB, ghi lại proxy headers và chặn đường dẫn nội bộ. Ảnh y tế lấy qua URL ký S3; khi trình duyệt ở máy khác, đặt `BLOB_PUBLIC_ENDPOINT` thành địa chỉ truy cập được.

`docker-compose.yml` chạy riêng là cấu hình tương thích với Clinic còn trong Core; dùng cả hai file để có đủ ba service. Migration job kết thúc mã 0 là bình thường. Seed `backend/prisma/seed.ts` là fixture legacy, không dùng cho stack tách. Dừng mà giữ volume bằng `docker compose --env-file .env.docker -f docker-compose.yml -f docker-compose.phase2.yml stop`.

**Dữ liệu mẫu cho stack tách:** `tools/phase2/dev-seed.mjs` (khoảng 5 tài khoản gồm admin, bác sĩ, 3 chủ nuôi; 9 thú cưng; lịch hẹn đủ 7 trạng thái; đặt phòng đủ 6 trạng thái; hóa đơn chưa thu, chọn trả tại quầy và đã thu; một bệnh án). Tài khoản ghi thẳng vào DB Core, phần còn lại đi qua API ở cổng frontend nên outbox, saga hóa đơn và Notification đều chạy; ngày tính theo lúc chạy. Chỉ chạy trên DB đã được đánh dấu: stack thử mới, chưa có tài khoản hay thú cưng, và máy này (DB và API phải ở 127.0.0.1), `NODE_ENV` khác `production`.

```powershell
# DB Core của overlay pha 2 publish ở 127.0.0.1:$CORE_DB_PORT (mặc định 5432); đúng mật khẩu trong file env của project thử
$env:DEV_SEED_DATABASE_URL = "postgresql://nipopeto:<mật-khẩu>@127.0.0.1:5432/nipopeto?schema=public"
$env:DEV_SEED_API_URL = "http://127.0.0.1:5173"   # cổng FRONTEND_PORT
npm run build                  # một lần: cần backend/dist để băm mật khẩu đúng định dạng
npm run dev:seed -- --mark     # thao tác riêng, chỉ được với DB chưa có tài khoản/thú cưng
npm run dev:seed               # chạy lại lần hai không nhân đôi dữ liệu
```

Mật khẩu chung của các tài khoản lấy từ `DEV_SEED_PASSWORD`, nếu không có thì sinh ngẫu nhiên, in ra và ghi cùng tên đăng nhập vào `test-results/dev-seed/<marker>.json` (không commit). Không chạy với DB đang dùng thật: lệnh `--mark` từ chối DB đã có tài khoản. Ingress của compose (upload ảnh, chặn /internal /metrics /health, giới hạn theo từng client) được `npm run test:docker:ingress` kiểm trên project thử riêng.

## Phân trang và tải theo màn hình

Collection GET cho khách, pet, lịch hẹn, hotel, bệnh án, ảnh, nhật ký và thông báo/hóa đơn trả **`{ items, pagination, counts, related }`**. Mặc định 20 dòng, tối đa 100; `page` bắt đầu từ 1. Client đọc collection qua `response.items`. Ví dụ `GET /api/pets?page=2&pageSize=20&q=Mochi`. Tham số sai hoặc pageSize >100 trả 422; trang vượt tổng trả items rỗng. Owner luôn bị giới hạn theo JWT, kể cả khi truyền ownerId của người khác.

Tìm kiếm/lọc chạy ở DB trước skip/take; id là khóa cuối để thứ tự không trôi khi ngày trùng nhau. `pagination.total` là tổng sau lọc; `counts` đếm theo trạng thái trước bộ lọc status, độc lập với trang. `related` chỉ chứa quan hệ cần cho các dòng hiện tại. Giao diện có Trước/Sau và chọn 10/20/50/100 dòng, trở lại trang 1 khi đổi bộ lọc, bỏ response cũ và đưa về trang hợp lệ khi xóa hết trang cuối.

`GET /api/bootstrap` mặc định `view=session`: profile, tối đa 20 pet của owner và số thông báo chưa đọc, không tải lịch sử. `view=dashboard` trả preview giới hạn và tổng từ count/groupBy; không dùng độ dài preview làm KPI. Mỗi màn hình tải collection riêng; option khách/pet/lịch được tìm và phân trang bằng API. `GET /api/appointments/calendar?month=2026-10&category=medical` đếm toàn tháng theo scope. `GET /api/invoices/summary?month=2026-10` dành cho staff, tính thu tiền/chờ thu ở DB theo UTC+7. `mode=unbilled` trên lịch/hotel loại các nguồn đã có hóa đơn ngay tại DB.

Áp dụng migration theo runbook của từng database trước khi khởi động. Các bản ghi payment/status-history chi tiết dùng contract mảng; endpoint danh mục, availability và summary có schema riêng trong OpenAPI.

## Nhân viên tạo thú cưng và đặt dịch vụ tại quầy

Trong admin, vào **Thú cưng → Thêm thú cưng**, **Lịch hẹn → Tạo lịch khám / Spa**, hoặc **Hotel Bookings → Tạo đặt phòng**. Với khách đã có hồ sơ, dùng **Tìm khách đã có** theo tên, số điện thoại, email hoặc mã; chọn đúng chủ nuôi rồi chọn thú cưng. Đổi chủ nuôi sẽ bỏ lựa chọn thú cưng cũ. Nếu khách mang thú cưng mới, dùng **Thêm thú cưng cho chủ nuôi này** ngay trong form đặt dịch vụ; sau khi lưu, form tự chọn thú mới và tiếp tục đặt lịch/phòng.

Với khách lần đầu đến, bấm **Tạo khách mới** ngay trong form, nhập họ tên + số điện thoại; email và địa chỉ không bắt buộc. Kiểm tra thông tin rồi **Xác nhận tạo khách**. Form chuyển sang thêm thú cưng cho khách vừa tạo; lưu thú xong tiếp tục đặt phòng/lịch hẹn. Số điện thoại được chuẩn hóa về dạng 10 chữ số; phát hiện trùng số điện thoại/email sẽ trả `409`, nhân viên dùng **Tìm khách đã có** để chọn lại, không ghi đè hồ sơ. API chỉ cho admin/nhân viên tạo khách, không đổi phiên đăng nhập của nhân viên.

Hồ sơ tại quầy ban đầu chưa có mật khẩu hoặc quyền đăng nhập online. Khi khách muốn đăng nhập, dùng quy trình kích hoạt bên dưới; không tạo thêm tài khoản qua trang đăng ký cho cùng khách. Các tài khoản chủ nuôi đã đăng ký vẫn đăng nhập theo luồng hiện có.

Nhập thông tin, bấm **Kiểm tra thông tin**, đối chiếu tên + số điện thoại + mã chủ nuôi/thú cưng, ngày giờ/dịch vụ rồi xác nhận lưu. Lịch mới ở trạng thái `pending`; lịch khám/Spa có nhãn **Nhân viên tạo**. Các bước xác nhận, check-in, hoàn tác và lịch sử thao tác dùng luồng hiện có. Booking khách sạn được backend tính giá và kiểm tra trùng khoảng lưu trú, chưa tạo hóa đơn/VietQR khi đặt. Nhân viên vẫn chốt phí cuối kỳ và chỉ checkout khi đã xác nhận thu đủ tiền.

Form khóa gửi lặp khi đang lưu. Gửi lại booking khách sạn trong cùng form dùng lại `Idempotency-Key` nếu nội dung không đổi. Khi đã lưu nhưng tải danh sách lỗi, dùng **Tải lại danh sách**, không tạo lại. Với yêu cầu tạo khách/thú cưng/lịch khám bị mất phản hồi, form yêu cầu **Tải và kiểm tra danh sách** trước khi tạo mới; mỗi API có quy tắc idempotency riêng trong OpenAPI; không tạo lại khi chưa xác định kết quả yêu cầu trước. API tạo khách còn có ràng buộc unique số điện thoại/email để chặn hai yêu cầu tạo đồng thời cùng thông tin chuẩn hóa.

### Kích hoạt đăng nhập cho khách đã có hồ sơ tại quầy

1. Admin/nhân viên vào **Khách hàng** (`/admin/owners`), tìm và đối chiếu họ tên, số điện thoại, mã chủ nuôi với khách thực tế. Hồ sơ chưa có thú cưng vẫn xuất hiện trong danh sách.
2. Bấm **Kích hoạt tài khoản**, nhập email đăng nhập của khách và tích xác nhận đã xác minh đúng khách/hồ sơ/email. Bấm **Cấp liên kết kích hoạt**. Email của hồ sơ chưa bị thay đổi ở bước này.
3. Sao chép liên kết và giao riêng cho đúng khách. Hệ thống chưa gửi email tự động; nhân viên không đặt mật khẩu thay khách. Liên kết dùng một lần, hết hạn sau **30 phút**. **Cấp lại liên kết** cần xác nhận lại và thu hồi mọi liên kết chưa dùng trước đó.
4. Khách mở liên kết, tự nhập mật khẩu 8–128 ký tự và xác nhận. Backend cập nhật email + mật khẩu trên **chính ID chủ nuôi cũ**, giữ nguyên thú cưng, bệnh án, lịch hẹn, đặt phòng và hóa đơn. Khách đăng nhập riêng tại `/login` sau khi kích hoạt thành công.
5. Khi danh sách admin chưa phản ánh việc khách vừa kích hoạt, bấm **Tải lại danh sách**. Khách đã có mật khẩu không có nút kích hoạt; API cũng từ chối cấp lại để ngăn dùng luồng này đặt lại tài khoản đang hoạt động. Chức năng quên mật khẩu/gộp hai tài khoản không nằm trong luồng này.

Mã ngẫu nhiên 256 bit được đặt trong fragment `#token=...` của liên kết; API nhận mã qua JSON body, database chỉ lưu SHA-256. Bảng `owner_activations` giữ người cấp, thời điểm cấp/hết hạn/sử dụng/thu hồi. Kiểm tra và tiêu thụ mã nằm trong giao dịch có khóa hồ sơ, chỉ một yêu cầu đồng thời có thể kích hoạt. Các endpoint công khai dùng giới hạn auth chung 50 yêu cầu/IP/15 phút và trả `Cache-Control: no-store`. Email trùng hồ sơ khác bị chặn; nhân viên kiểm tra lại thay vì tự gộp hồ sơ bằng số điện thoại.

Liên kết dùng địa chỉ frontend đang mở trên máy nhân viên. `localhost` chỉ dùng được khi demo trên cùng máy; để khách mở trên thiết bị khác phải cấp liên kết từ địa chỉ frontend mà khách truy cập được. Khi triển khai thực tế, dùng HTTPS và giao liên kết riêng vì người giữ mã còn hiệu lực có thể đặt mật khẩu cho hồ sơ đó.

## Lưu trú và thanh toán

1. Chủ nuôi chọn thú cưng, ngày, phòng, dịch vụ và gửi yêu cầu. API yêu cầu header `Idempotency-Key`; lần gửi lại cùng mã và nội dung trả về booking cũ. Sau khi ghi thành công, giao diện chuyển sang `/owner/hotel-bookings/:id` để xem và mở lại yêu cầu. Lúc này chưa có hóa đơn hoặc VietQR.
2. Nhân viên xác nhận booking và check-in thú cưng bằng màn xác nhận. Mỗi lần đổi trạng thái lưu revision, người thao tác và lịch sử; thao tác nhận nhầm có thể hoàn tác theo điều kiện nghiệp vụ.
3. Khi booking `in_stay`, nhân viên chốt hóa đơn từ thông tin booking và giá đã lưu, bổ sung phí phát sinh nếu có. Booking cũ `checked_out` chưa có hóa đơn vẫn được chốt phí theo luồng tương thích. Chủ nuôi không thể tự phát hành hóa đơn khách sạn.
4. Với hóa đơn `unpaid`, chủ nuôi chọn tiền mặt tại cửa hàng hoặc chuyển khoản. VietQR cần tài khoản nhận tiền hợp lệ, hóa đơn đã chọn chuyển khoản và còn được phép thanh toán; chế độ `BANK_TRANSFER_DEMO=true` mặc định chỉ hiển thị thông tin minh họa, không tạo VietQR. Chủ nuôi báo đã chuyển tiền chỉ tạo yêu cầu đối chiếu, **không** đổi thành `paid`.
5. Nhân viên kiểm tra tiền thực nhận rồi xác nhận `paid`, hoặc từ chối báo chuyển khoản kèm lý do. Lịch sử thanh toán ghi người thao tác và thời điểm trong cùng giao dịch với thay đổi hóa đơn. Xác nhận lặp lại cùng phương thức không tạo biên nhận thứ hai.
6. Chỉ khi hóa đơn khách sạn đã `paid`, nhân viên mới xác nhận bàn giao và checkout. Quản trị viên có thể hoàn tác lần bàn giao nhầm, giữ nguyên hóa đơn đã thanh toán và checkout lại mà không thu thêm.

Khách sạn thu đủ vào cuối kỳ lưu trú; hiện chưa có đặt cọc, trả góp, công nợ, hoàn tiền hay thay đổi phí sau khi phát hành hóa đơn. VNPay là tích hợp tùy chọn, tắt mặc định. Thông tin chuyển khoản demo được ghi rõ chỉ để minh họa, không chuyển tiền thật.

## Biến môi trường thanh toán

- `BANK_TRANSFER_DEMO=true`: thông tin tài khoản minh họa, không tạo VietQR. Để dùng tài khoản nhận tiền thật, đặt `false` và điền đủ `BANK_TRANSFER_BANK_NAME`, `BANK_TRANSFER_BANK_BIN` (6 chữ số), `BANK_TRANSFER_ACCOUNT_NUMBER` (6–19 chữ số), `BANK_TRANSFER_ACCOUNT_HOLDER` trong `.env.docker`, rồi chạy lại `docker compose --env-file .env.docker up -d api`. Không đưa thông tin môi trường thật vào fixture hoặc tài liệu công khai. Tài khoản được chụp lại trên hóa đơn đã chọn chuyển khoản để không đổi nơi nhận của hóa đơn cũ.
- `VNPAY_ENABLED=false`: mặc định tắt. Cấu hình và kiểm tra tùy chọn theo [VNPAY_SANDBOX.md](VNPAY_SANDBOX.md).
- Frontend Docker được build với `VITE_API_BASE_URL=/api`; không cần tạo `frontend/.env`. `PORT` và `FRONTEND_PORT` trong `.env.docker` điều khiển cổng API và giao diện; các URL trong ví dụ trên dùng giá trị mặc định.

## Kiểm tra ứng dụng

| Lệnh tại root | Phạm vi |
| --- | --- |
| `npm run build` | Package dùng chung, Core và frontend |
| `npm run phase2:build` | Package dùng chung và ba service |
| `npm run arch:check` | Ranh giới kiến trúc và fitness functions |
| `npm run phase2:test:contracts` | Contract dùng chung |
| `npm run test:unit -w backend` | Unit/HTTP Core, cần build trước |
| `npm run test:openapi -w backend` | Đặc tả API Core |
| `npm test` | Build, unit/architecture/OpenAPI và runtime checks |
| `npm run phase2:verify` | Chuỗi proof ba service trên stack thử độc lập; cần prerequisite trong runbook |
| `npm run test:docker:phase2` | Wiring ba service trên project/volume thử riêng |
| `npm run test:docker:ingress` | Nginx, ảnh y tế và rate limit qua proxy |

PostgreSQL integration legacy cần `PG_TEST_DATABASE_URL` trỏ DB local riêng tên kết thúc `_test`, đã migrate. Các proof dùng [stack thử độc lập](deploy/phase2/README.md). UI test có cả API mock/API thật; chọn đúng cấu hình trước khi chạy. Công cụ đo tải/notebook có hướng dẫn tại [benchmarks/phase2/README.md](benchmarks/phase2/README.md). Kết quả từng đợt chỉ xác nhận phiên bản đã đo.

## Tài liệu chi tiết

- [Mục lục hiện hành](docs/README.md), [C4 và runtime](docs/phase2-architecture/README.md), [tổng quan kiến trúc](kien-truc.md).
- [Yêu cầu, contract và ADR](phase2-plan/README.md).
- [Hướng dẫn chạy](HUONG_DAN_CHAY.md), [runbook từng miền](deploy/phase2/README.md), [triển khai VM](deploy/vm/README.md).
- [Core](backend/README.md), [frontend](frontend/README.md), [Clinic](services/clinic/README.md), [Notification](services/notification/README.md).

Repo giữ mô tả ứng dụng, kiến trúc và hướng dẫn vận hành hiện hành. Nhật ký, bài học kinh nghiệm, kế hoạch cá nhân và kết quả thử nghiệm từng đợt lưu ngoài repo trong workspace local.
