# Chạy bản demo trên một VM Linux

Gói này dựng toàn bộ hệ thống tách service (Core, Clinic, Notification, frontend) trên **một VM Ubuntu** bằng Docker Compose ở chế độ strict, giống [README gốc](../../README.md) nhưng mở ra Internet chỉ qua Nginx của frontend, trên cổng web (80, cùng 443 khi bật HTTPS ở mục 11) và cổng ảnh y tế (mặc định 8333). Dùng cho demo và bảo vệ, **không phải môi trường production**: không HA, một PostgreSQL server cho cả ba DB (xem [06-deployment](../../docs/phase2-architecture/06-deployment.md)).

## 1. Gói gồm gì

| File | Vai trò |
| --- | --- |
| `docker-compose.vm.yml` | Overlay thứ ba, dùng cùng `docker-compose.yml` và `docker-compose.phase2.yml`. Chỉ frontend publish ra mọi interface (cổng web và cổng ảnh); DB Core giữ ở loopback (cho `dev:seed`); không publish cổng API Core và bucket. Bắt buộc có `CORS_ORIGIN`, `BLOB_PUBLIC_ENDPOINT` |
| `frontend.conf.template` | Bản Nginx của frontend cho VM: server cổng web giống hệt `frontend/nginx/default.conf.template` (gateway `/api` chỉ tới Core); thêm một server riêng cho ảnh y tế, chỉ nhận `GET /medical-images/...` có chữ ký (Valet Key) và chuyển tới bucket |
| `install.sh` | Cài Docker Engine nếu thiếu (Ubuntu), tạo file env riêng tư một lần, chạy `prepare-phase2.mjs`, build và bật stack, rồi tự kiểm |
| `smoke.mjs` | Kiểm từ máy ngoài (Node 18+, không cần cài gói): trang web, đường bị ẩn, đăng nhập nhân viên, danh sách của ba service; `--image` thử upload rồi tải ảnh qua URL ký |
| `seed.sh` | Nạp dữ liệu demo bằng `tools/phase2/dev-seed.mjs` (đánh dấu DB mới rồi seed; chạy lại không nhân đôi) |
| `compose.sh` | `docker compose` với đúng project, env và các file compose (thêm overlay TLS khi có `TLS_DOMAIN`); chặn `-v`/`--volumes` |
| `docker-compose.tls.yml`, `frontend-tls.conf.template`, `tls-renew.sh` | HTTPS (mục 11): gateway TLS 8443, ảnh qua TLS, HTTP chỉ còn ACME và 302; chứng chỉ trong volume `pet-tls-certs`; gia hạn bằng cron hằng ngày |
| `clinic-gateway.conf` | Nginx nội bộ chia lời gọi Core → các instance Clinic (không publish) |
| `observability/` | Prometheus và Grafana (mục 9) |
| `backup.sh`, `restore-drill.sh`, `pull-backups.sh` | Backup mỗi giờ, diễn tập khôi phục, chép ra ngoài VM (mục 10) |
| `load/` | Kiểm tải theo bậc và các kịch bản tranh tài nguyên Tết, tiêm dại (mục 7, 8) |

## 2. Chuẩn bị VM

- Ubuntu 22.04 hoặc 24.04, tối thiểu 4 vCPU, 8 GB RAM, 20 GB đĩa trống. Lần build đầu mất khoảng 5–10 phút.
- Security group / firewall của nhà cung cấp: mở **TCP 80** (hoặc cổng ghi trong `--public-url`), **TCP 8333** (cổng ảnh, đổi bằng `--image-port`) và TCP 22 cho SSH. Không mở 5432, 5000, 5672.
- Vì sao ảnh có cổng riêng: Clinic ký URL GET cho `BLOB_PUBLIC_ENDPOINT` và trình duyệt tải ảnh thẳng từ đó, không qua gateway (Valet Key, [06-deployment](../../docs/phase2-architecture/06-deployment.md)). Gateway `/api` chỉ được proxy tới Core (rule `gateway-routes-single-source` trong `npm run arch:check`), nên route tới bucket nằm ở một server Nginx khác.
- Mạng Compose dùng `10.231.240.0/24`. Nếu VM đã có route trùng, script dừng và yêu cầu đặt `PET_NET_PREFIX` khác.

## 3. Đóng gói mã trên máy dev

Chỉ đóng gói commit đã có (không mang theo `node_modules`, `.env*`, dữ liệu benchmark):

```powershell
cd <thư-mục-repo>
git -c core.autocrlf=false archive --format=tar.gz -o ..\pet-demo.tar.gz HEAD -- . ":(exclude)benchmarks"
```

`core.autocrlf=false` giữ LF cho script shell khi đóng gói trên Windows. Gói khoảng 3–4 MB.

## 4. Cài lần đầu

```bash
# trên VM, sau khi scp pet-demo.tar.gz lên thư mục home
mkdir -p ~/pet-healthcare && tar -xzf ~/pet-demo.tar.gz -C ~/pet-healthcare
cd ~/pet-healthcare
sudo bash deploy/vm/install.sh --public-url http://<IP-công-khai-của-VM>
sudo bash deploy/vm/seed.sh
```

- `install.sh` tạo `.env.docker` (mode 600) với mật khẩu, khóa RSA và token ngẫu nhiên. File này chỉ nằm trên VM: không copy về, không dán vào chat, không commit.
- Cuối `install.sh` có các dòng `ok`/`FAIL`: trang chủ 200, `/api/health` 200, `/health/ready` `/internal/...` `/metrics` 404; trên cổng ảnh `/medical-images/` 403 (bucket nhận request nhưng từ chối truy cập ẩn danh) và `/` 404; chỉ frontend publish ra ngoài loopback.
- `seed.sh` in tên đăng nhập và mật khẩu chung của các tài khoản demo, đồng thời lưu ở `.vm-private/dev-seed/` (mode 700). Mật khẩu chọn trước được thì đặt `DEV_SEED_PASSWORD` trước lệnh: `sudo DEV_SEED_PASSWORD=... bash deploy/vm/seed.sh`.
- Mở `http://<IP>` trên trình duyệt, đăng nhập bằng tài khoản vừa in.
- Kiểm từ máy dev (qua Internet, đúng đường trình duyệt đi). PowerShell: `$env:SMOKE_PASSWORD = "<mật-khẩu-seed>"; node deploy/vm/smoke.mjs http://<IP> --image`. Kỳ vọng `all checks passed`. `--image` để lại một dòng tombstone và nhật ký xóa trong Clinic (ảnh đã xóa); chỉ dùng trên stack demo.

## 5. Vận hành

```bash
cd ~/pet-healthcare
sudo bash deploy/vm/compose.sh ps -a
sudo bash deploy/vm/compose.sh logs --tail 100 clinic-api
sudo bash deploy/vm/compose.sh stop        # dừng, giữ dữ liệu
sudo bash deploy/vm/compose.sh start       # bật lại
```

- Các container có `restart: unless-stopped`, nên VM khởi động lại thì stack tự lên (trừ khi đã `stop`).
- **IP công khai đổi** (cấp lại floating IP): chạy lại `install.sh --public-url http://<IP-mới>` (hoặc `https://<a-b-c-d>.sslip.io` theo IP mới). Script chỉ sửa `FRONTEND_PORT`, `BLOB_PUBLIC_PORT`, `CORS_ORIGIN`, `BLOB_PUBLIC_ENDPOINT`, `VNPAY_RETURN_URL`, `TLS_DOMAIN`, không đổi bí mật hay dữ liệu. URL ảnh đã ký trước đó hết hạn sau tối đa 5 phút; tải lại trang là có URL mới.
- **Cập nhật bản mới:** đóng gói lại (mục 3), giải nén đè vào `~/pet-healthcare`, chạy lại `install.sh` cùng `--public-url` (và `--image-port` nếu đã đổi). Compose build lại và áp migration còn thiếu. File đã bị xóa trong commit mới vẫn còn trên VM; cần sạch hẳn thì giải nén ra thư mục mới và chuyển `.env.docker`, `.vm-private/` sang (cùng project `pet-demo` nên dùng lại volume cũ).
- **Không** chạy `down -v`, xóa volume hay seed vào DB đang demo khi chưa hỏi người giữ VM.

## 6. Giới hạn cần nói rõ khi trình bày

- **Khi chạy HTTP:** mật khẩu, token và URL ảnh đã ký đi dạng rõ, và trang không phải secure context. Nên bật HTTPS (mục 11); nếu không thì chỉ dùng tài khoản demo.
- **Không phải số đo năng lực:** chạy trên VM chỉ chứng minh hệ thống dựng và phục vụ được qua mạng. Số đo tải nằm ở [báo cáo bridge](../../phase2-plan/bridge/README-20261028.md).
- **Dữ liệu seed theo ngày chạy:** đặt phòng hotel `pending` tự hủy sau 48 giờ, nên seed trong vòng 48 giờ trước buổi demo ([POST-H-TASKS §3](../../phase2-plan/POST-H-TASKS.md)). `seed.sh` chạy lại không tạo lại booking đã hủy; cần bộ dữ liệu mới thì phải dựng project mới.
- Thanh toán: VNPAY tắt, chuyển khoản ở chế độ minh họa (`BANK_TRANSFER_DEMO=true`).

## 7. Kiểm tải trên cùng VM (`load/`)

```bash
cd ~/pet-healthcare
sudo bash deploy/vm/load/run.sh                                  # 50,100,200,400,800 user, mỗi bậc 180 s
sudo bash deploy/vm/load/run.sh --stages 50,100,200,400,800,1200,1600
sudo bash deploy/vm/load/run.sh --stages 5,10 --stage-seconds 40  # chạy thử quy trình
```

- Chạy trên project riêng `pet-load` (chỉ loopback, **volume được làm mới mỗi lượt**), không bao giờ trên demo. Demo tạm dừng trong lúc đo để không chia CPU, rồi tự bật lại, kể cả khi lỗi.
- Fixture `load/fixture.mjs` tạo N chủ nuôi qua API thật (đăng ký, thú cưng có QR, một lịch khám, một đêm hotel). Workload `load/locustfile.py` là mix PCN (đọc danh sách, đặt lịch, báo cứu hộ; think time 0,5–1,5 s).
- Máy tạo tải (Locust) và bộ lấy mẫu chạy CPU 0; mọi container của `pet-load` chạy các CPU còn lại.
- `load/docker-compose.load.yml` nới giới hạn theo IP và theo mã QR **chỉ cho pet-load**, vì mọi user ảo đi ra từ một IP. Giới hạn theo tài khoản giữ mặc định.
- Kết quả ở `.vm-private/load/<thời điểm UTC>/` (có token của fixture nên để riêng tư): `summary.txt`, `report.json` (p50/p95/p99, lỗi, req/s, CPU từng nhóm và từng container theo bậc, bỏ 30 s đầu mỗi bậc), `requests.csv`, `resources.jsonl`.
- Kết quả 28/11 trên VM 8 vCPU/16 GB: 0 lỗi đến 1600 user; thông lượng bão hòa khoảng 620 req/s từ 800 user trở lên (độ trễ tăng do xếp hàng, không lỗi); p95 22 ms ở 400 user. Nút cổ chai là một tiến trình Core API (cổng vào duy nhất, khoảng 2 core), trong khi cả máy mới dùng 66% CPU.

## 8. Kiểm bài toán thật: tranh tài nguyên và failover

```bash
sudo bash deploy/vm/load/run.sh --scenario tet       # mở đặt hotel dịp Tết: 1.000 chủ nuôi, 3 đêm (kèm lưu trú nhiều đêm gối nhau), 51 phòng-đêm
sudo bash deploy/vm/load/run.sh --scenario vaccine   # ngày tiêm dại miễn phí: 1.000 chủ nuôi, 38 chỗ (Clinic)
sudo bash deploy/vm/load/run.sh --scenario failover  # chế độ peak (2 Core): dừng đột ngột 1 replica Core giữa tải, đo thời gian hồi phục và ghi idempotent
```

Mỗi kịch bản tranh tài nguyên (`tet`, `vaccine`) chạy trên `pet-load` với DB mới, sau đó kiểm bằng SQL:
- không vượt sức chứa;
- bán hết đúng số chỗ;
- bộ đếm của trigger khớp số bản ghi;
- không thú cưng nào bị đặt trùng (kể cả bấm đúp, tải lại và lưu trú nhiều đêm gối nhau ở `tet`);
- 0 lỗi 5xx;
- chỗ nhả ra được bán lại đúng số lượng.

Kịch bản `failover` (chạy trên `--size peak`) kiểm cửa sổ lỗi 502 dưới `proxy_next_upstream off` khi tắt đột ngột 1 trong 2 instance Core, xác nhận 10 giây cuối trên instance còn lại đạt 0 lỗi và các yêu cầu ghi có `Idempotency-Key` không tạo bản ghi trùng. (Phần lưu trú nhiều đêm gối nhau và `failover` mới bổ sung vào script, cần chạy 1 lượt trên VM trước khi cập nhật bảng bằng chứng.)

Kết quả nằm ở `tet-verdict.txt`, `vaccine-verdict.txt` và `failover-verdict.txt`. Bối cảnh, bằng chứng và lý do ghi ở [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md) và các kịch bản QS-27..32 trong [08-quality-scenarios](../../docs/phase2-architecture/08-quality-scenarios.md).

## 9. Grafana

Prometheus và Grafana chạy cùng stack, không mở ra ngoài. Xem từ máy mình qua SSH tunnel:

```bash
ssh -i <khóa> -L 3000:127.0.0.1:3000 ubuntu@<IP>     # rồi mở http://localhost:3000 (pet-load: cổng 3001)
```

Dashboard "Pet Healthcare: tải và tranh chấp" gồm req/s, p95, 5xx, 409 (hết chỗ), CPU và event loop từng instance, outbox/queue/DLQ, số instance. Khách xem không cần đăng nhập; mật khẩu admin là `GRAFANA_ADMIN_PASSWORD` trong file env trên VM.

## 10. Backup và diễn tập khôi phục

```bash
sudo bash deploy/vm/backup.sh --install-cron          # mỗi giờ, giữ 48 bản trong /var/backups/pet-healthcare
sudo bash deploy/vm/restore-drill.sh                  # diễn tập nhanh: khôi phục 3 DB vào container tạm, so số dòng, kiểm blob.tgz
sudo bash deploy/vm/restore-drill.sh --full           # diễn tập đầy đủ trên project tạm pet-restore-drill (chỉ loopback):
                                                      # nạp 3 DB + blob.tgz, chạy core-db-roles (kiểm quyền core_app), bật full stack, đo RTO, tự dọn
sudo SMOKE_PASSWORD='<mật-khẩu-seed>' bash deploy/vm/restore-drill.sh --full  # kiểm thêm đăng nhập, 3 service và tải ảnh đã backup qua URL ký (sha256)
```

Chế độ `--full` mới bổ sung vào script để khép nốt các giới hạn của bản diễn tập nhanh (quyền `core_app`, phục vụ lại bucket ảnh, khởi động full stack); cần chạy thực tế một lượt trên VM trước khi chuyển `QS-30` từ `PARTIAL` sang `PASS (thử)`.

Bản backup nằm cùng đĩa với dữ liệu. Nó bảo vệ khi xóa nhầm hay hỏng dữ liệu, nhưng không bảo vệ khi mất đĩa VM; muốn vậy phải chép bản backup ra ngoài.

Chép ra ngoài VM, chạy từ máy khác (Git Bash hoặc Linux); script kiểm sha256 ở nơi nhận:

```bash
bash deploy/vm/pull-backups.sh <khóa ssh> ubuntu@<IP> <thư mục riêng, ngoài Git> 3
```

## 11. HTTPS

```bash
sudo bash deploy/vm/install.sh --public-url https://<a-b-c-d>.sslip.io   # cần mở cổng 80, 443 và cổng ảnh
```

Nginx tự kết thúc TLS bằng chứng chỉ Let's Encrypt (cấp qua cổng 80, không gửi e-mail). Cổng 80 chỉ còn phục vụ ACME và chuyển hướng 302 về đúng tên miền. Chứng chỉ và khóa nằm trong volume Docker `pet-tls-certs`, chỉ root và container đọc được. `tls-renew.sh` chạy hằng ngày (cron `/etc/cron.d/pet-healthcare-tls`), certbot chỉ gia hạn khi còn dưới 30 ngày. Muốn quay lại HTTP thì chạy lại install với `--public-url http://<IP>`; cron gia hạn tự gỡ.

## 12. Co giãn theo mùa: cùng hệ thống, cùng dữ liệu, chỉ đổi máy và số instance

Phần lớn thời gian trong năm, tải của một phòng khám ước tính chỉ vài request mỗi giây (ước tính của nhóm, chưa có số liệu vận hành thật); cao điểm Tết hay đợt tiêm thì biết trước ngày. Không đổi kiến trúc qua lại (mỗi lần đổi là một lần chuyển dữ liệu); chỉ đổi kích thước VM và số instance. Dữ liệu nằm nguyên trên đĩa VM.

| Thời kỳ | VM | `install.sh --size` | Số đo (VM FPT, `pet-load`, 0 lỗi) |
|---|---|---|---|
| Ngày thường | 4 vCPU / 8 GB (đề xuất) | `small` (1 Core + 1 Clinic) | Stack ghim vào 4 CPU: 400 user, 392 req/s, p95 50 ms, 4 CPU dùng 67%; kịch bản Tết 9/9, tiêm dại 8/8; RAM cộng mọi container (kể cả máy tạo tải) tối đa khoảng 1,8 GB |
| Tết, đợt tiêm đã báo trước, dịch bùng phát | 8 vCPU (đã đo); 16 vCPU chưa đo | `peak` (2 Core + 2 Clinic) | 8 vCPU: 800 user, 768 req/s, p95 105 ms. Trần khoảng 780 req/s đo với 2 Core + 1 Clinic; khi đó máy tạo tải một tiến trình chưa bão hòa (61% một core) |

Giới hạn của các số này:
- Số "ngày thường" đo trên VM 8 vCPU nhưng chỉ cho stack dùng 4 CPU (`run.sh --server-cpus 1-4`). RAM, đĩa, mạng, `dockerd` và xử lý ngắt mạng vẫn dùng máy lớn và không bị ghim.
- Mọi lượt đo đi qua HTTP loopback, không qua TLS, trên DB mới và nhỏ, và giới hạn theo IP được nới (một máy tạo tải).
- Chưa đo trên VM 4 vCPU / 8 GB thật, và chưa thử bước resize trên FPT. Cần làm cả hai một lần trước khi dựa vào bảng này.

**Trước cao điểm** (1–2 tuần trước Tết, hoặc khi phường báo lịch tiêm):

1. Tạo một bản backup ngay trước khi đổi cấu hình, kéo ra ngoài VM và diễn tập khôi phục đầy đủ:
   - `sudo bash deploy/vm/backup.sh`
   - Từ máy ngoài: `bash deploy/vm/pull-backups.sh <khóa ssh> ubuntu@<IP> <thư mục riêng, ngoài Git> 3`
   - `sudo SMOKE_PASSWORD='<mật-khẩu-seed>' bash deploy/vm/restore-drill.sh --full`
2. Trên console FPT: tắt VM, resize lên cấu hình lớn, bật lại. Dự kiến đĩa và floating IP giữ nguyên, container tự lên, gián đoạn vài phút, nên làm ban đêm (chưa thử thật: kiểm lần đầu khi rảnh).
3. `sudo bash deploy/vm/install.sh --public-url https://<tên-miền> --size peak`
4. Kiểm: `sudo bash deploy/vm/load/run.sh --scenario tet` (hoặc `--scenario vaccine`, `--scenario failover` — chạy trên `pet-load`, demo tạm dừng rồi tự bật lại), xem Grafana (mục 9).

**Sau cao điểm:** backup thêm một bản, chạy `install.sh --public-url https://<tên-miền> --size small`, rồi resize VM về 4 vCPU.

**Tải tăng bất ngờ (dịch bệnh):** tăng dần qua nhiều ngày, không trong vài giây. Theo dõi p95 và CPU trên Grafana và theo ngưỡng cảnh báo trong `deploy/phase2/alerts.json`, rồi nâng cấu hình như trên. Tự động hóa hoàn toàn (tự thêm instance, tự thêm máy) là việc của Kubernetes (HPA, cluster autoscaler); xem phần phương án trong ADR-P16.

### 12.1 Kiểm resize demo peak → small → peak

`install.sh` cập nhật stack và chờ các service healthy, rồi so tập container Core/Clinic với lần refresh proxy đã hoàn tất. Khi tập này đổi (kể cả recreate cùng số replica), script restart **clinic-gateway trước, chờ healthy, rồi frontend và chờ healthy**. Việc restart bỏ DNS peer và kết nối keepalive tới container đã xóa; vẫn giữ `max_fails=0` để không loại nhầm replica vừa phục hồi. Mốc thành công nằm trong `.vm-private/demo-upstreams-<PROJECT>.txt`, chỉ được thay sau cả hai health gate. Nếu lỗi, chạy lại cùng lệnh install; không sửa mốc bằng tay.

Đây là thay đổi có **gián đoạn ngắn**, không phải rolling deployment bảo đảm zero-loss: frontend chỉ có một instance; Compose có thể dừng/recreate API và các kết nối đang dùng proxy có thể bị cắt. Core có thể còn chờ hết cửa sổ circuit breaker trước lần probe kế tiếp. Health container không thay cho kiểm hành trình Clinic qua ingress.

Trên project demo được phép bảo trì, giữ nguyên public URL và `--image-port` nếu đã đổi cổng ảnh. Tạo backup theo mục 10, ghi phiên bản và kết quả từng lệnh. Không chạy đồng thời các lần install hoặc bài load dùng chung stack.

Ở terminal thứ nhất, dùng token của tài khoản thử có quyền đọc lịch và theo dõi một GET mỗi giây (không phải benchmark). Xác nhận probe trả 200 trước khi bắt đầu resize; nếu nhận 401/403, kiểm tra phiên và quyền trước:

```bash
PUBLIC_URL='https://ten-mien-demo'
read -r -s -p 'JWT tài khoản thử: ' RESIZE_TOKEN; printf '\n'
umask 077
mkdir -p .vm-private/resize
RESIZE_LOG=".vm-private/resize/$(date -u +%Y%m%dT%H%M%SZ).csv"
printf 'utc,status\n' > "$RESIZE_LOG"
while :; do
  status=$(printf 'header = "Authorization: Bearer %s"\n' "$RESIZE_TOKEN" |
    curl --config - --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 5 \
      "$PUBLIC_URL/api/appointments?page=1&pageSize=1") || status=transport
  printf '%s,%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$status" | tee -a "$RESIZE_LOG"
  sleep 1
done
```

Ở terminal thứ hai, đi hết vòng trên cùng project/volume, chờ lệnh trước exit 0 rồi mới chạy lệnh sau:

```bash
PUBLIC_URL='https://ten-mien-demo'
sudo bash deploy/vm/install.sh --public-url "$PUBLIC_URL" --size peak
sudo bash deploy/vm/install.sh --public-url "$PUBLIC_URL" --size small
sudo bash deploy/vm/install.sh --public-url "$PUBLIC_URL" --size peak
sudo bash deploy/vm/compose.sh ps -a
```

Giữ probe ít nhất 30 giây sau mỗi lần install hoàn tất; kiểm thêm list/detail Clinic bằng tài khoản thử. Ghi mọi status khác 200 hoặc lỗi transport và thời điểm phục hồi; không bỏ mẫu lỗi hay tự retry để đổi kết luận thành PASS. Chỉ khi toàn bộ mẫu của lượt thử đều 200 mới ghi “không quan sát thấy request GET lỗi trong lượt này”, kèm số mẫu/thời gian. Nếu lỗi còn tiếp diễn sau khi script hoàn tất, giữ log Core, clinic-gateway và frontend để điều tra; không coi health xanh là đủ.

GET probe không chứng minh giao dịch ghi không mất/trùng. Với thao tác ghi đã timeout, tra lại resource/operation và retry cùng Idempotency-Key theo contract trước khi đối soát. Các bước trên là hướng dẫn kiểm trên môi trường được phép, chưa phải bằng chứng vòng resize đã chạy trên VM.

Kiểm local phần điều phối (cần Node 24 và Bash/Git Bash, không gọi Docker):

```powershell
node --test tools/docker/demo-resize.test.mjs
```
