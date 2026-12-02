# Billing appointment: operation, reservation và reconciler

Core giữ hóa đơn/thanh toán và AppointmentBillingOperation; Clinic giữ appointment, AppointmentReservation và AppointmentBillingTerminal. Các bảng/client proof được tách khỏi runtime. Bộ [cấu hình strict](resilience-runtime.md) là nguồn chuẩn cho JWT, scoped credential, Redis và timeout.

## Chạy suite

Từ root, Docker Desktop đang chạy:

```powershell
npm run phase2:build
npm run phase2:up
npm run phase2:test:billing
docker compose -f deploy/phase2/compose.test.yml stop
```

Bộ đầy đủ chạy bằng `npm run phase2:verify` sau bước chuẩn bị trong [runbook thử](README.md). Wrapper kiểm project,
host/port, database/user và marker trước migration/SQL. Suite cấp RSA fixture,
chọn ports trống, chạy hai Core + hai Clinic process build, worker đối soát,
Clinic/Notification consumers và PostgreSQL/RabbitMQ thật. Không gọi gateway
thanh toán; confirm IPN/transfer chỉ dùng dữ liệu synthetic trong DB thử.
Giữ volumes, rows và queue lỗi; cleanup chỉ queue rỗng thuộc UUID của suite.

## Cấu hình runtime

Core giữ RSA private/public key, issuer/audience/kid; Clinic chỉ giữ public verifier. Core API và billing worker cần CLINIC_SERVICE_URL và CLINIC_BILLING_TOKEN; Clinic dùng CORE_SERVICE_URL và CORE_BILLING_EVIDENCE_TOKEN để xác minh terminal evidence, CORE_DIRECTORY_TOKEN cho directory. Bật PHASE2_RUNTIME_REQUIRED=1 và giữ các token khác nhau, dài 32–512 ký tự. URL là origin cố định. DB/client/credential riêng mỗi service; không dùng token gộp của proof fixture để deploy.

Chạy worker đối soát trong environment của Core API:

```powershell
npm run worker:billing -w backend
```

Worker này không phụ thuộc broker để resume/finalize qua HTTP. Vẫn chạy Core
outbox relay (`worker:notifications`) và Clinic/Notification workers để gửi sự
kiện/notice. Đây là các process của ba service, không thêm service thứ tư.
`BILLING_OPERATION_ID` là filter chọn một operation để kiểm chứng/đối soát có
phạm vi; mặc định worker xử lý toàn bộ pending/unfinalized trong Core DB.

## HTTP và transaction

- Staff `POST /api/invoices`, owner `POST /api/invoices/checkout` với nguồn
  appointment bắt buộc `Idempotency-Key` tối đa 128 ký tự. Hash canonical phí,
  dòng dịch vụ, notes và revision nếu caller cung cấp; key theo actor/type.
  Hotel giữ contract và transaction baseline. VND nguyên tối đa 9.999.999.999;
  owner Spa lấy giá cố định từ bảng giá backend, không nhận giá từ browser.
- Core tạo PREPARING bền vững trước network. Nếu thiếu revision, lấy nguồn
  Clinic rồi CAS revision vào operation một lần. Core mint actor RS256 sau khi
  kiểm current role; Clinic kiểm service credential/JWT và owner snapshot nguồn,
  không gọi ngược Core trong prepare hoặc giữ SQL transaction qua HTTP.
- Prepare khóa appointment, kiểm completed/revision và active unique; lưu HELD
  - snapshot tối thiểu. Snapshot không chứa internalNote/bệnh án. Replay trả
    snapshot đã lưu; RELEASED/abort tombstone không được prepare lại.
- Core khóa operation; commit chỉ khi PREPARING, tạo invoice/items/snapshot,
  COMMITTED và billing/notification outbox cùng transaction. Abort dùng cùng
  khóa và ghi ABORTED + outbox; terminal không hồi sinh. Invoice giữ unique
  appointmentId nhưng không còn FK tới bản clinical cũ tại Core.
- Thành công giữ 201 staff / 200 checkout và `{ invoice }`. Sau deadline chờ
  4,5s hoặc network unknown, trả `202 { operationId, status: "pending" }`,
  `Location: /api/operations/:id`, Retry-After. Deadline kết thúc chờ HTTP;
  tác vụ đang chạy vẫn có thể commit dưới khóa operation.
- `GET /api/operations/:id` chỉ original actor **và role**, current role còn
  hợp lệ; trả pending/succeeded/failed và invoice đã commit khi có. Role hạ xuống
  owner không được xem lại operation staff của mình cho owner khác.
- Private Core operation GET chỉ service-auth, đọc state/appointmentId/invoiceId,
  không gọi Clinic. Clinic commit/release không nhận terminal evidence từ body:
  đọc endpoint này ngoài transaction rồi áp bằng chứng terminal dưới khóa.
  Core timeout/404/PREPARING giữ HELD; không release theo tuổi reservation.
- Inbox billing + actual reservation/terminal marker cùng transaction. Abort
  đến trước prepare lưu tombstone; prepare đang bay sau abort có thể HELD, nhưng
  Core không commit được, và trusted abort event/reconcile đưa về RELEASED.
  Release trái COMMITTED/INVOICED bị từ chối, inbox lỗi không commit.

Checkout cùng key trả invoice cũ. Checkout key mới cho một invoice đã có
giữ baseline: operation alias trỏ cùng invoice/snapshot, finalized ngay, không
tạo reservation/event/notice mới. Core invoice pointer vì vậy có thể được nhiều
checkout operation tham chiếu; unique appointmentId vẫn chỉ cho một invoice.

## Reconcile và UI

Claim theo `FOR UPDATE SKIP LOCKED`, lease owner/30s, batch tối đa 32 (worker 8),
attempts/backoff tối đa 60s; stale worker không ghi metadata thay owner lease mới.
Crash mất process giữ operation/reservation, lease hết được worker khác lấy lại.
PREPARING resume; terminal chưa finalized gọi Clinic rồi ghi finalizedAt. Không
tự xóa terminal, reset hoặc đổi trạng thái bằng SQL để ép demo thành công.

`mode=unbilled` loại HELD/INVOICED **trước count/page**; `counts.billingHeld`
đếm theo scope/filter trong cùng Repeatable Read. UI cho biết dịch vụ đang chốt
phí. Form staff/owner lưu key/body/operationId trong sessionStorage theo phiên
actor/role/iat; timeout giữ intent, 202 poll bounded rồi cho kiểm tra lại. Form
pending khóa phí; đóng form vẫn tiếp tục xử lý, không đồng nghĩa abort. Reload
khôi phục intent; kết quả failed xác định mới cho tạo key khác. Ghi thành công
nhưng reload lỗi báo đã lưu.

## Migration và giới hạn

Core `20261011000800_appointment_billing`: operation/lease metadata, invoice
snapshot và bỏ clinical FK, giữ unique/data cũ. Clinic
`20261011000900_billing_terminal`: timestamps reservation và terminal marker.
Suite áp migration trên DB/schema thử đã kiểm marker. Quy trình deploy phải chọn DB/role thực tế; không áp proof schema lên runtime hoặc sửa migration lịch sử.

Hóa đơn cũ vẫn đọc/thu tiền ở Core, giữ IDs/items/timestamps/totals; snapshot có
thể null cho legacy. Checkout operation alias cần snapshot tương ứng; historical
snapshot/reservation backfill và whole-model migration theo [migration runbook](migration-runtime.md).
Không rollback bằng bật writer clinical cũ sau ghi mới: cần giữ/export/đối soát
dữ liệu và reverse migration đã kiểm chứng, hoặc forward-fix.

Suite dùng API/SQL/broker thật và fixture thanh toán tổng hợp; không thực hiện giao dịch ngân hàng. Kết quả phải gắn source/config của lượt chạy. Kiểm đúng đắn và UI không thay kiểm tải, HA hoặc khôi phục toàn bộ deployment.
