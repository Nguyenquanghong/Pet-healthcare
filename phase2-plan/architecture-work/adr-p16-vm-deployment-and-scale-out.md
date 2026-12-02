# ADR-P16: Triển khai demo trên một VM, mở rộng bằng nhiều instance sau nginx, kèm TLS, giám sát và backup

Ngày 28/11/2026. Trạng thái: **ACCEPTED** ngày 28/11/2026 cho scale-out, giám sát và backup (đã chạy trên VM). TLS bật cùng ngày (`https://85-155-21-228.sslip.io`, chứng chỉ Let's Encrypt hết hạn 26/02/2027).

## Bối cảnh

Hai bài toán thật làm lưu lượng dồn vào một tài nguyên ít ỏi (nguồn trong khảo sát nội bộ, không có trong repo):

- **Mở đặt hotel thú cưng dịp Tết.** Một chủ cơ sở ở TP.HCM cho biết lượt đặt tăng 90–95% so với ngày thường và phải từ chối khách (2026). Một chuỗi ở Hà Nội đã kín 70% phòng từ rằm tháng Chạp.
- **Tiêm phòng dại bắt buộc.** TP.HCM tiêm miễn phí từ 20/12/2025, Nghị định 204/2026 phạt người không tiêm, Hà Nội yêu cầu khai báo. Một xã đã tiêm 1.279 liều trong một ngày.

Hệ thống chạy trên VM FPT 8 vCPU / 16 GB bằng Docker Compose strict mode, theo [06-deployment](../../docs/phase2-architecture/06-deployment.md). Lượt đo đầu tiên trên chính bản deploy cho thấy ba vấn đề:

1. Nginx mở một kết nối TCP mới tới Core cho mỗi request, nên **hết cổng tạm** ở khoảng 470 kết nối/s: 33% request nhận 502 ở 800 user.
2. Sau khi sửa lỗi đó, thông lượng **bão hòa ở khoảng 620 req/s**: một event loop Node của Core chạy khoảng 2 core, trong khi cả máy chỉ dùng 66% CPU.
3. Trên HTTP, trang không phải secure context: `crypto.randomUUID` không tồn tại, nên mọi thao tác đặt lịch hỏng (đã sửa ở `0eb5ba2`). Mật khẩu và token cũng đi dạng rõ.

## Quyết định

1. **Giữ một host Compose, mở rộng theo chiều ngang bằng replica.**
   - Core: `CORE_API_REPLICAS` (mặc định 2), nằm sau upstream `core_api` của nginx, có keepalive và `resolve` qua DNS của Docker.
   - Clinic: `CLINIC_API_REPLICAS` (mặc định 2), nằm sau `clinic-gateway`, một nginx nội bộ chia lời gọi Core → Clinic.
   - Các instance không chia trạng thái trong bộ nhớ: slot, dedup, idempotency và outbox nằm trong DB; giới hạn ghi và đăng nhập nằm ở Redis.
2. **Gateway tự kết thúc TLS** (`deploy/vm/frontend-tls.conf.template`) bằng chứng chỉ Let's Encrypt. Cổng 80 chỉ còn phục vụ ACME và chuyển hướng; cổng ảnh 8333 cũng dùng TLS. Không đặt proxy TLS phía trước, để nginx vẫn thấy IP thật của client cho giới hạn theo client.
3. **Giám sát:** Prometheus thu `/metrics` sẵn có của mọi replica; Grafana có dashboard "tải và tranh chấp", chỉ bind loopback và xem qua SSH tunnel.
4. **Backup mỗi giờ** (3 DB và bucket ảnh) kèm **diễn tập khôi phục** vào container tạm.
5. **Đo bằng bài toán thật, không chỉ bằng req/s:** `deploy/vm/load/run.sh --scenario tet|vaccine` kiểm các bất biến bằng SQL sau đợt dồn.

Các rule kiến trúc vẫn giữ nguyên:
- Gateway `/api` chỉ proxy tới Core (`gateway-routes-single-source`, nay có 11 nơi định tuyến).
- Route tới bucket ảnh và `clinic-gateway` nằm ngoài các server `/api`, mỗi chỗ có lý do được ghi lại.

## Bằng chứng (VM 8 vCPU, `pet-load`, DB mới mỗi lượt)

| Cấu hình | 800 user: req/s · p95 | Trần thông lượng | Lỗi |
|---|---|---|---|
| 1 Core, không keepalive | 648 · 620 ms | — | 33% 502 |
| 1 Core | 627 · 436 ms | ~620 req/s | 0 |
| 2 Core | 763 · 142 ms | ~780 req/s | 0 (đến 2.000 user) |
| 2 Core + 2 Clinic | 768 · 105 ms | — | 0 |

- Các hàng là các lượt đo riêng, không phải cặp so sánh đối xứng: p95 của cùng một cấu hình lệch 17–24% giữa hai vị trí ở study bridge, và bridge v2 không thấy lợi khi nhân Clinic (H3cl2/H3 p95 đọc 1,204). Đừng dùng 142 → 105 ms làm bằng chứng nhân Clinic có lợi; bảng này không tách riêng tác động của nhân Clinic.
- Phạm vi "0 lỗi tới 2.000 user": hàng `2 Core` là lượt 28/11 (`20261128T094023Z`, commit `8435aec` trên `main`, 2 Core và 1 Clinic): 0 lỗi tới 2.000 user. Cấu hình `peak` (2 Core + 2 Clinic) ở 28/11 chỉ đo ở 800 user (768 req/s, p95 105 ms, 0 lỗi). Lượt showcase 01/12 (`peak`, `feat/multi-branch-m2`, `9e02cf1`, run `20261201T112143Z`, một lượt) đẩy `peak` tới 2.000 user: 400/800/1.200/1.600/2.000 user cho 396/760/789/757/732 req/s, p95 20/146/716/1.358/2.170 ms, lỗi 0/0/0/0/0,31%. Ở 2.000 user 0,31% là 337 × 503 (`POST appointment` 232, `POST rescue report` 105), back-pressure có chủ đích, 0 lỗi 500, không sai lệch dữ liệu. Trần quan sát khoảng 790 req/s.
- **Tết** (QS-27): 1.000 chủ nuôi giành 51 phòng-đêm → đúng 51, p95 10 ms, 9/9 kiểm (sau vòng rà soát; 3 kiểm do DB bảo đảm).
- **Tiêm dại** (QS-28): 1.000 chủ nuôi giành 38 chỗ → đúng 38, p95 22 ms, 8/8 kiểm (2 kiểm do DB bảo đảm).
- **Backup** (QS-30): khôi phục 3 DB trong 12 s, số dòng khớp.

## A/B chặng Core trên đường đi của Clinic (02/12)

Câu hỏi: nhân Clinic không thêm thông lượng có phải vì mọi request `/api` đi qua Core không? Bộ đo thêm `run.sh --route clinic-direct` (cổng gửi prefix của Clinic thẳng tới `clinic-gateway`, cùng bộ cân bằng mà Core dùng, nên hai route chỉ khác chặng Core; Notification vẫn qua Core) và `--clinic N`. Trước mỗi lượt đi thẳng, `route-probe.mjs` so cùng thao tác qua hai đường: 13/13 khớp (không token, token sai, đặt lịch, gửi lại cùng Idempotency-Key, token cũ sau đổi mật khẩu đều 401 trên cả hai).

Thiết kế: VM 8 vCPU, `peak` (2 Core), Clinic 1/2/3, mỗi ô 2 lượt, vòng 2 chạy ngược thứ tự vòng 1; 400/800/1.200 user, 120 s mỗi mức; DB mới mỗi lượt; commit `a679587` (bộ đo) trên `feat/multi-branch-m2`. Số là trung bình 2 lượt (hai giá trị trong ngoặc).

| Clinic | Qua Core, 1.200 user | Đi thẳng, 1.200 user | Qua Core, p95 ở 800 user | Đi thẳng, p95 ở 800 user |
|---|---|---|---|---|
| 1 | 833 req/s (816, 850) | 871 req/s (878, 864) | 89 ms (100, 78) | 57 ms (53, 61) |
| 2 | 790 req/s (800, 780) | 849 req/s (864, 834) | 122 ms (129, 115) | 86 ms (58, 113) |
| 3 | 773 req/s (770, 776) | 847 req/s (836, 857) | 164 ms (156, 171) | 70 ms (78, 61) |

- **Đi thẳng nhỉnh hơn:** trần cao hơn 5–10%, và cao hơn ở cả 6/6 cặp cùng vòng; p95 ở 800 user (chưa bão hòa) thấp hơn khoảng 30–57%. Ở 1.200 user cả hai đều bão hòa, p95 không khác rõ.
- **Nhân Clinic không thêm thông lượng ở cả hai route** (1 → 3 Clinic: qua Core −7%, đi thẳng −3%). Mỗi Core dùng khoảng 1,1–1,3 core ở mọi cấu hình, mỗi Clinic càng ít khi càng nhiều instance (1 Clinic: ~1,1 core; 3 Clinic: ~0,4).
- **Nguyên nhân đo được:** số lần Core nhận `/internal` bằng số request của Clinic (tỉ lệ 1,00 ở cả 12 lượt): mỗi request Clinic gọi đồng bộ `POST /internal/directory/authorize` (`services/clinic/src/infrastructure/core/directory.ts`, không cache). Đi thẳng chỉ bỏ phần chuyển tiếp; Core vẫn nằm trên đường đi của mọi request Clinic. Nút nghẽn là lời kiểm quyền đồng bộ trong Core, không phải đường đi của nginx.
- Lỗi: 0 ở 11/12 lượt; một lượt đi thẳng 3 Clinic có 0,039% (29 × 503 `POST rescue report`, route của Core, back-pressure).
- Phát hiện phụ: giảm số Clinic làm `clinic-gateway` (DNS 10 s, `max_fails=0`) và cổng gửi tới instance đã xóa, Core trả 502 cho tới khi DNS hết hạn. Sửa trong bộ đo (`a679587`) và cho `install.sh --size` (`82c3ad3`).
- Giới hạn: một VM, máy tạo tải một tiến trình (CPU 40–54% ở 1.200 user), HTTP loopback, DB mới; lệch giữa hai lượt cùng ô tới 4%. Demo vẫn đi qua Core (mục Quyết định); `clinic-direct` là biến thể đo, không có circuit breaker của gateway phía trước Clinic.
- Hướng sửa nút nghẽn: Clinic tự kiểm quyền cho request đọc bằng bản sao danh bạ cập nhật qua sự kiện (`directorySync.ts`), đổi thu hồi tức thì lấy thu hồi sau độ trễ sự kiện; request ghi vẫn kiểm với Core. Prototype cache giữ kiểm đồng bộ (`codex/clinic-auth-cache-prototype`, `70d51c0`) an toàn nhưng không giảm số lần gọi, nên không gộp.

## Clinic tự kiểm quyền đọc (ADR-P18, prototype), cùng ngày

Đo trên VM 02/12 (`pet-load`, 1.200 user, mỗi ô 2 lượt, vòng 2 ngược thứ tự; prototype `codex/clinic-local-read-auth` `82f56f6` chưa gộp, bộ đo `c14480c`):

| Cấu hình (đi thẳng, 2 Core) | 1 Clinic | 3 Clinic | Clinic tự quyết |
|---|---|---|---|
| Tắt (hiện tại) | 851 req/s (852, 850) | 843 req/s (847, 839) | 0% |
| Bật, thời hạn bản ghi 2 s (mặc định ADR-P18) | 597 req/s (599, 596) | 773 req/s (779, 767) | 11% / 25% |
| Bật, thời hạn 10 s | 681 req/s (683, 679) | 867 req/s (862, 873) | 64% / 70% |

- Độ trễ thu hồi thật (RabbitMQ, PostgreSQL thật): request đọc bằng token cũ bị từ chối sau 146 ms; request ghi bị từ chối ngay.
- Khi bật, nút nghẽn chuyển từ Core sang Clinic: nhân Clinic 1 → 3 tăng 27–30% (khi tắt: không đổi). Đây là lần đầu nhân Clinic có tác dụng.
- Nhưng trên một VM 8 vCPU, tổng CPU (~87%) là trần: tốt nhất (10 s, 3 Clinic) chỉ hơn khi tắt khoảng 3%; với 1 Clinic, bật làm chậm 20–30% vì Clinic thêm việc đọc/ghi bản sao. Thời hạn 2 s quá ngắn so với nhịp đọc của mỗi người dùng nên ít trúng.
- Kết luận: không bật trước buổi bảo vệ; lợi ích chỉ có thể thấy khi Clinic chạy trên máy riêng (chưa đo).

## Rà soát độc lập sau khi triển khai (28/11)

Một agent rà soát (code-reviewer) đọc lại toàn bộ thay đổi; mỗi phát hiện được kiểm chứng trước khi sửa, và mỗi chặng sửa là một commit riêng.

- **Giới hạn theo client ở Clinic thực chất là một bucket chung** (lỗi có từ trước, không riêng VM). Clinic chỉ thấy IP của Core, nên khi chạy kịch bản tiêm dại với giới hạn mặc định, cả hệ thống nhận 429. Đã sửa: Core chuyển IP client qua `X-Forwarded-For` (luôn là giá trị Core xác định), Clinic và Notification chỉ tin nửa động `.128/25` của mạng compose, nơi Core và clinic-gateway lấy IP; mọi container trừ frontend nằm trong dải đó, nên dải này là ranh giới tin cậy nội bộ, không phải riêng Core (`a37e9b3`); ca kiểm mới trong `test:docker:ingress`.
- **Diễn tập khôi phục vẫn báo PASS khi bản backup hỏng** (`( … ) && echo` dưới `set -e`). Đã sửa, kèm thư mục `.partial`, `flock`, bản chép ra ngoài chỉ lấy tên cuối cùng khi sha256 khớp (`1b525d4`, `cb7f93c`).
- **Bất biến của kịch bản** một phần do DB tự bảo đảm. Đã thêm kiểm có sức phân biệt: số 201 của API bằng số trong DB, và bấm đúp ra cùng một bản ghi; `run.sh` exit 1 khi có FAIL (`fdbe24b`).
- **TLS:** khóa từng đọc được qua nhóm gid 101 (trên VM là `lxd`), chưa có gia hạn tự động, redirect 301 bị trình duyệt nhớ, và nginx có thể phát lại PUT/DELETE sang instance khác. Đã sửa (`06ade0c`).
- **Fitness function** chỉ nhận ra Core theo tên upstream. Đã thêm rule `gateway-upstream-is-core` (`99b23fb`).

## Phương án đã cân nhắc

- **Serverless (kiểu Lambda):** không chọn.
  - FPT Cloud không có dịch vụ chạy hàm theo sự kiện.
  - Phần lõi dựa vào tiến trình chạy liên tục (outbox relay, worker nghe RabbitMQ, saga hóa đơn) và pool kết nối PostgreSQL. Chuyển sang serverless là viết lại messaging và chịu cold start khoảng 1–2 s.
  - Hợp cho các phần chạy theo sự kiện (xử lý ảnh, job hủy giữ chỗ quá hạn), nên để làm hướng phát triển.
- **Cache-aside:** không chọn. Số đo cho thấy DB còn dư (dưới 0,6 core) và nút cổ chai là event loop. Cache quyền dùng chung lại mâu thuẫn với việc kiểm quyền mới mỗi request (thu hồi phiên có hiệu lực ngay).
- **Compose trên nhiều host:** không chọn. Phải tự nối mạng giữa các máy và tự phân phối bí mật, mà chưa có test cho các lỗi mới phát sinh.
- **Kubernetes (FPT Managed Kubernetes hoặc k3s):** **không chọn** (đã chốt ngày 30/11/2026, trước hạn 02/12/2026). Bài toán thực tế của một phòng khám có tải ngày thường nhỏ (vài request/s) và cao điểm chỉ rơi vào các đợt biết trước 1–2 tuần (Tết, ngày tiêm phòng dại miễn phí, dịch bùng phát). Mô hình một VM với Docker Compose và chế độ co giãn theo mùa (`--size small|peak`) đã đáp ứng ~392 req/s ở `small` và ~768 req/s ở `peak` (lượt 28/11: 0 lỗi ở 800 user; lượt showcase 01/12: 0 lỗi tới 1.600 user, ở 2.000 user 0,31% lỗi 503 do back-pressure, 0 lỗi 500; phạm vi từng lượt ở bullet dưới bảng "Bằng chứng"), giữ đúng mọi bất biến Tết/tiêm dại. Đưa Kubernetes vào bây giờ chỉ tăng chi phí vận hành (control plane, Ingress/cert-manager, StorageClass, PVC) mà không giải quyết thêm vấn đề thực tế nào; chuyển các replica sang `Deployment`, `Service`, `HPA` được giữ lại làm **hướng phát triển** khi mở rộng thành chuỗi nhiều cơ sở cần đa-node/HA.
- **Bật lại CQRS:** không, xem [ADR-P12](adr-p12-deferred-list-authorization.md).

## Hệ quả và giới hạn

- Vẫn **một VM và một PostgreSQL cho mỗi DB**: không có HA, máy chết thì dừng.
- Backup chép ra ngoài VM bằng `pull-backups.sh`, hiện chạy tay. Drill chưa kiểm grants và chưa khởi động lại stack trên dữ liệu khôi phục.
- Mỗi lượt đo chỉ có **một máy tạo tải, một IP**. Giới hạn theo IP và theo mã QR được nới riêng cho `pet-load`.
- Số đo là mô tả, không phải nghiệm thu công suất. Tải thật của một phòng khám hay một phường thấp hơn trần nhiều; giá trị chính là **tính đúng khi tranh chấp**.
- Giới hạn đọc đếm theo từng instance: N instance cho phép tối đa N lần ngưỡng đọc (đã ghi trong 06-deployment).
- Chứng chỉ Let's Encrypt (90 ngày): `tls-renew.sh` đã cài thành cron hằng ngày, nhưng chưa quan sát được một lần gia hạn thật (chứng chỉ hiện tại hết hạn 26/02/2027).
- `proxy_next_upstream off` ở gateway: nginx không phát lại PUT/DELETE sang instance khác, nhưng cũng không chuyển GET sang instance còn sống khi một instance Core vừa chết. Vài request nhận 502 cho tới khi DNS (10 s) bỏ instance đó. Đây là đánh đổi có chủ ý để không ghi hai lần; chưa thử bằng cách tắt một replica.
