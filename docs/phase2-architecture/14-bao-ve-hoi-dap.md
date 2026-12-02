# Hỏi đáp bảo vệ kiến trúc — Pet Healthcare / NIPOPETO

Tài liệu chuẩn bị 21 câu hỏi phản biện, đối chiếu source tại `b1a2812` ngày 02/12/2026. Số A/B chặng Core lấy từ ADR-P16; số VM resize trên `82c3ad3` và thu hồi phiên của prototype ở câu 21 do người vận hành bàn giao ngày 02/12, được ghi riêng theo phạm vi. Việc viết tài liệu này không tạo thêm kết quả thử nghiệm. “Chưa đo” không được thay bằng dự đoán. Tiêu chí chất lượng trong [quality scenarios](08-quality-scenarios.md) là mục tiêu kiểm chứng, không tự trở thành kết quả đạt.

## 1. Vì sao tách Core, Clinic và Notification thay vì giữ modular monolith?

Core giữ tài khoản, thú cưng, hotel và billing; Clinic giữ lịch, bệnh án và tài nguyên khám; Notification giữ hộp thư và xử lý sự kiện. Mỗi miền có persistence/role riêng, nên ranh giới giao dịch và quyền truy cập DB có thể kiểm bằng công cụ. Đổi lại là HTTP đồng bộ, đồng bộ dữ liệu tham chiếu, retry và vận hành nhiều tiến trình. Lý do giữ split là ranh giới trách nhiệm và khả năng giới hạn một số loại lỗi; không có kết luận mọi thao tác đều nhanh hơn monolith.

Nguồn: [data ownership](04-data-ownership.md), [ADR-P14 — giữ service split](../../phase2-plan/architecture-work/adr-p14-keep-service-split.md), [fitness functions](09-fitness-functions.md).

## 2. Core làm ingress và Clinic lại hỏi Core: đây có phải distributed monolith?

Có sự phụ thuộc đồng bộ đáng kể: đường web trên VM đi `Nginx → Core proxy → clinic-gateway → Clinic`, rồi Clinic cần Core để kiểm quyền hiện hành/directory. Core lỗi có thể khiến thao tác Clinic trả 503 dù DB Clinic còn khỏe. Vì vậy không thể trình bày đây là các service hoàn toàn tự trị về availability. Tuy nhiên ranh giới DB, transaction và worker là thật; gọi “distributed monolith” chỉ ra coupling cần giảm, không thay thế việc phân tích từng đường gọi và từng vùng lỗi.

Nguồn: [runtime flows](05-runtime-flows.md), [ADR-P15 — chu trình gọi đồng bộ](../../phase2-plan/architecture-work/adr-p15-sync-call-cycles.md), [đánh đổi hiện hành](12-patterns-and-tradeoffs.md).

## 3. Tại sao không chuyển request từ Nginx thẳng sang Clinic ngay từ đầu?

Đây là một phản biện hợp lý: Clinic direct có thể bỏ lượt chuyển tiếp qua Core và phần kiểm tài khoản ở ingress Core. Nhưng Clinic vẫn kiểm JWT và hỏi Core về quyền/thu hồi phiên; đổi routing không tự loại phụ thuộc Core hoặc tạo HA. ADR-P13 hoãn phương án kiểm quyền hoàn toàn local vì cần dữ liệu và bằng chứng độ mới, không phải lệnh cấm mọi ingress direct.

Muốn đổi đường chính thức phải kiểm lại permission, client IP/rate limit, timeout/breaker, HTTP/TLS và UI. Chỉ Clinic direct khác với chuyển cả Notification direct: inbox của staff/doctor hiện cần proof phạm vi chi nhánh do Core ký theo request (câu 14). Bảng A/B dưới đây đo việc bỏ chặng chuyển tiếp qua Core, còn prototype bỏ một phần lời gọi kiểm quyền đồng bộ là câu 21.

Nguồn: [ADR-P13](../../phase2-plan/architecture-work/adr-p13-local-read-authorization.md), [ADR-P15](../../phase2-plan/architecture-work/adr-p15-sync-call-cycles.md), [overlay Clinic direct dùng cho phép đo](../../deploy/vm/load/docker-compose.clinic-direct.yml), [ingress guard](../../tools/docker/test-ingress.mjs).

### Bảng đối chứng A/B Core hop

VM 8 vCPU, cố định `peak` với 2 Core; Clinic 1/2/3, hai lượt mỗi ô, vòng hai đảo thứ tự vòng một: **12 lượt**. Tải 400/800/1.200 user, 120 giây mỗi mức, DB mới; bộ đo tại `a679587`. Bảng chép từ ADR-P16, phần A/B bổ sung bởi `ddb3f4f`: số trung bình hai lượt, hai giá trị thành phần trong ngoặc.

| Clinic | Qua Core, 1.200 user | Đi thẳng, 1.200 user | Qua Core, p95 ở 800 user | Đi thẳng, p95 ở 800 user |
|---|---|---|---|---|
| 1 | 833 req/s (816, 850) | 871 req/s (878, 864) | 89 ms (100, 78) | 57 ms (53, 61) |
| 2 | 790 req/s (800, 780) | 849 req/s (864, 834) | 122 ms (129, 115) | 86 ms (58, 113) |
| 3 | 773 req/s (770, 776) | 847 req/s (836, 857) | 164 ms (156, 171) | 70 ms (78, 61) |

Đường đi thẳng chỉ đổi prefix Clinic sang `clinic-gateway`; Notification vẫn qua Core. Trong cả 12 lượt, số lời gọi Core `/internal` trên mỗi request Clinic là 1,00: bỏ proxy không bỏ kiểm quyền đồng bộ. So sánh này không bật prototype local-read. 11/12 lượt không có lỗi; một lượt direct với 3 Clinic có 29 response 503 ở `POST rescue report` của Core (0,039%). HTTP loopback, một VM/một tiến trình tạo tải và DB mới giới hạn phạm vi kết luận; biến thể direct không có circuit breaker của Core gateway phía trước Clinic.

Nguồn số đo: [ADR-P16 — A/B chặng Core trên đường đi của Clinic](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md).

## 4. Nhân đôi Clinic có làm throughput tăng gấp đôi không?

Không có bằng chứng như vậy. ADR-P16 ghi nút cổ chai của cấu hình một Core ở event loop Core, thông lượng bão hòa khoảng 620 req/s trong khi VM còn tài nguyên. Nhân Clinic không xử lý được nút cổ chai đó. Các hàng 2 Core và 2 Core + 2 Clinic trong ADR là lượt đo riêng; không được dùng p95 142 → 105 ms để quy lợi ích cho replica Clinic. Bridge v2 cũng không cho thấy lợi khi nhân Clinic. A/B ngày 02/12 ở câu 3 cũng ghi nhận 1 → 3 Clinic không tăng thông lượng ở cả hai route; không thể dùng kết quả này để kết luận về prototype local-read chưa có số throughput trong tài liệu. Replica có thể hữu ích cho phân phối tải hoặc một số tình huống phục hồi, nhưng phải đo đúng workload và vẫn chia sẻ DB/VM.

Nguồn: [ADR-P16, bảng bằng chứng và giới hạn](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [ADR-P14](../../phase2-plan/architecture-work/adr-p14-keep-service-split.md), [QS-29](08-quality-scenarios.md).

## 5. Những số hiệu năng nào có thể đưa ra trước hội đồng?

Có thể dẫn các lượt dưới đây với đúng phạm vi; không ghép chúng thành một phép so sánh nhân quả.

| Cấu hình/lượt chạy | Tải | Throughput | p95 | Giới hạn khi diễn giải |
| --- | --- | --- | --- | --- |
| `small`, 1 Core + 1 Clinic, stack ghim 4 CPU trên VM 8 vCPU | 400 user | 392 req/s | 50 ms | Không phải VM 4 vCPU / 8 GB thật; RAM/đĩa/mạng vẫn của máy lớn |
| `peak`, 2 Core + 2 Clinic, lượt 28/11 | 800 user | 768 req/s | 105 ms | 0 lỗi ở bậc này; chưa được suy thành 0 lỗi tới 2.000 user |
| `peak`, showcase 01/12, `9e02cf1`, run `20261201T112143Z` | 2.000 user | 732 req/s | 2.170 ms | Một lượt, 0,31% lỗi: 337 response 503 do back-pressure; 0 lỗi 500 |

Các phép đo dùng `pet-load`, HTTP loopback, DB mới/nhỏ, một máy tạo tải và nới limiter theo IP. “User” là user ảo của workload, không phải chứng nhận số khách đồng thời thực tế. Lượt 28/11 0 lỗi tới 2.000 user là **2 Core + 1 Clinic**, SHA `8435aec`, không phải hàng `peak` 2 + 2.

Nguồn: [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [VM README mục 12](../../deploy/vm/README.md).

## 6. Baseline legacy có tương đương đầy đủ với hệ thống split không?

Không. Overlay legacy đưa route lâm sàng về Core của cùng commit, nhưng Notification vẫn tách riêng ở cả hai phía; đây không phải toàn bộ monolith ban đầu. Legacy chỉ có ràng buộc pet/slot cũ, thiếu trigger sức chứa slot, capacity theo chi nhánh và quy tắc bác sĩ toàn chuỗi của Clinic hiện tại. Pool mặc định được cân tổng 16 kết nối: split 4 tiến trình × 4, legacy 2 × 8. Cân pool không khắc phục khác biệt chức năng. Vì vậy tỉ lệ hiệu năng không phải “chi phí thuần của microservices”, cũng không cho phép ngoại suy công suất.

Nguồn: [overlay legacy và các giới hạn của baseline](../../deploy/vm/load/docker-compose.legacy.yml), [ADR-P14](../../phase2-plan/architecture-work/adr-p14-keep-service-split.md).

## 7. T0 trả lời câu hỏi gì khi so split với legacy?

T0 là tải nền không gây lỗi: so throughput hoàn thành, latency và CPU/request giữa hai topology trên cùng tài nguyên, fixture, số branch và cấu hình limiter. Phải ghi SHA, lặp lượt và cân bằng thứ tự; không lấy hai lượt bất kỳ làm đối chứng. Runner có `--arch split|legacy`; legacy bị giới hạn một branch để tránh giả tương đương chức năng đa chi nhánh.

Snapshot nguồn này chưa có bảng kết quả T0 chốt kèm report trong tài liệu được dẫn, nên ở đây không tuyên bố bên nào thắng. Cách đọc T0 luôn kèm hạn chế baseline ở câu 6.

Nguồn: [load runner](../../deploy/vm/load/run.sh), [workload](../../deploy/vm/load/locustfile.py), [QS-29 và yêu cầu ghi môi trường](08-quality-scenarios.md).

## 8. T2 khóa bảng lâm sàng chứng minh cách ly lỗi thế nào?

T2 tương ứng `--fault clinic-lock`: khóa `appointments` và `medical_records` bằng `ACCESS EXCLUSIVE` ở DB sở hữu chúng — Clinic của split, Core của legacy. Nhóm user lâm sàng và ngoài lâm sàng chạy riêng để việc Clinic chậm không tự làm giảm tải phần còn lại.

Scorer kiểm từng operation ngoài lâm sàng: ít nhất 30 mẫu ở mỗi cửa sổ trước/trong lỗi, lỗi ≤1%, p95 ≤max(2 × p95 trước, p95 trước + 30 ms), throughput ≥80% trước. Cửa sổ tính theo lúc request bắt đầu. Lỗi không được xác nhận, thiếu mẫu hoặc khóa không tác động phần lâm sàng thì là `INVALID`, không phải PASS. Chưa có kết quả T2 chốt trong các nguồn repo được dẫn ở đây; không kết luận split luôn cách ly được mọi lỗi DB.

Nguồn: [runner tạo lỗi](../../deploy/vm/load/run.sh), [hai nhóm user](../../deploy/vm/load/locustfile.py), [fault scorer](../../deploy/vm/load/fault-report.py).

## 9. T3 restart Clinic có chứng minh triển khai độc lập và không gián đoạn không?

T3 tương ứng `--fault clinic-restart`: runner restart lần lượt tiến trình phục vụ lâm sàng, chờ từng replica healthy rồi mới tiếp tục; split là `clinic-api`, legacy là `api`. Báo cáo phải tách lỗi lâm sàng khỏi operation ngoài lâm sàng và xác nhận fault thực sự xảy ra.

Đây là phép thử restart với chính sách hiện tại, không mô phỏng đầy đủ release có migration/khác phiên bản hay một chiến lược drain tối ưu. Nginx, DNS và connection cũ có thể gây lỗi tạm thời; healthy không chứng minh mọi request thành công. Nguồn được dẫn chưa có kết quả T3 chốt để tuyên bố bên nào đạt cách ly. Khác T0 đo nền và T2 khóa bảng, T3 đo ảnh hưởng đổi trạng thái tiến trình.

Nguồn: [load runner](../../deploy/vm/load/run.sh), [fault scorer](../../deploy/vm/load/fault-report.py), [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md).

## 10. Vì sao không dùng Kubernetes/K3s cho bài toán co giãn?

ADR-P16 đã chọn Compose trên một VM: cao điểm theo mùa có thể chuẩn bị trước, vận hành bằng `small|peak` phù hợp phạm vi demo đã đo. K3s thêm control plane, ingress, chứng chỉ và storage/PVC mà chưa có yêu cầu đa-node được kiểm chứng trong triển khai này. Đây là quyết định phạm vi/chi phí vận hành, không phải khẳng định Kubernetes không có ích hay không thể dùng.

Hiện không có autoscaling/HA đa-node. Khi cần chịu mất một máy, triển khai nhiều node, co giãn tự động hoặc scale-down không gián đoạn như yêu cầu ở câu 12, phải đánh giá lại cả DB, broker, Redis và object storage; đưa API lên Kubernetes một mình không giải quyết các điểm lỗi đó.

Nguồn: [ADR-P16, phương án Kubernetes không chọn](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [deployment](06-deployment.md).

## 11. `small → peak` khác resize VM thế nào, và `82c3ad3` sửa 502 gì?

`install.sh --size small` chọn 1 Core + 1 Clinic; `--size peak` chọn 2 + 2. Đó là đổi số replica trên VM, khác với tăng/giảm CPU/RAM VM trên cloud. Đổi CPU/RAM của VM trên cloud và chạy trên VM 4 vCPU / 8 GB thật: **chưa đo** theo README mục 12; khác với lượt đổi replica đã đo dưới đây.

Khi giảm `peak → small`, DNS peer/keepalive ở proxy có thể còn trỏ IP container đã xóa, gây 502 hoặc `DOWNSTREAM_INVALID_RESPONSE`. Bản `82c3ad3` chờ stack healthy, so tập container Core/Clinic, rồi nếu thay đổi thì restart **clinic-gateway → chờ healthy → frontend → chờ healthy**. Mốc thành công chỉ cập nhật sau cả hai gate, cho phép chạy lại khi lỗi. Vẫn giữ `max_fails=0` để tránh đánh dấu loại replica vừa phục hồi.

Lượt VM ngày 02/12 trên `82c3ad3` đã đổi replica theo mùa và quan sát lỗi:

| Hướng đổi replica | Kết quả quan sát trong lượt VM |
| --- | --- |
| `peak → small` | 18 lỗi trong khoảng 20 giây: 3 timeout quá 5 giây, 14 response 502, 1 connection refused |
| `small → peak` | 1 connection refused |

Đây là số đo người vận hành bàn giao ngày 02/12; raw log của lượt resize không nằm trong repo này. README mục 12.1 là quy trình probe dùng để kiểm, không phải report raw. Các số trên gắn với `82c3ad3`, không chứng nhận một bản sửa resize về sau.

Nguồn quy trình/cơ chế: [VM README mục 12–12.1](../../deploy/vm/README.md), [install](../../deploy/vm/install.sh), [helper resize](../../tools/docker/demo-resize.sh), [comment clinic-gateway](../../deploy/vm/clinic-gateway.conf).

## 12. Sau fix resize có được hứa không mất request không?

Không. Lượt VM ở câu 11 đã có lỗi ở cả hai chiều đổi replica; hiện phải bố trí **cửa sổ bảo trì**, không hứa zero-loss.

Nhóm đã thử một bản "rút khỏi proxy trước rồi mới dừng" (`876d8c2`, chưa gộp). Trên `pet-load`, 3 vòng `peak → small → peak` cho 0 lỗi trên 4.422 request GET probe, ở tải nhẹ. Bản này không được gộp vì hai lý do. Thứ nhất, quy trình bảo trì của nó tự chặn resize: build lại ra image ID mới mà container không được tạo lại. Thứ hai, nó đặt một hop nginx thường trực lên chặng `authorize` đồng bộ, đúng chặng đang là nút nghẽn. Đổi một thao tác vài lần mỗi năm lấy chi phí trên mọi request Clinic là không đáng ở quy mô này. Chi tiết và giới hạn nằm ở [ADR-P16, mục co giãn không gián đoạn](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md). Frontend chỉ có một instance, restart có gián đoạn; Compose có thể recreate API, cắt kết nối đang xử lý, và Core có thể còn chờ breaker phục hồi. Health gate chỉ chứng minh điều kiện health của container.

Runbook mục 12.1 yêu cầu GET có xác thực mỗi giây, xác nhận 200 trước khi đổi, theo dõi `peak → small → peak`, giữ ít nhất 30 giây sau mỗi lần ready và lưu **mọi** lỗi/status. Nếu tất cả mẫu 200 chỉ được nói “không quan sát thấy GET lỗi trong cửa sổ đó”, kèm số mẫu/thời gian. GET không chứng minh không mất/nhân đôi nghiệp vụ ghi; cần đối soát API–DB và retry cùng idempotency key. Mock local kiểm orchestration, không thay số đo request thực qua ingress.

Nếu yêu cầu scale-down/rolling update thật sự không gián đoạn, đây là lý do thực tế để cân nhắc Kubernetes thay cho quy trình bảo trì hiện tại. Cần thiết kế readiness, rút endpoint và drain kết nối, đủ replica/gateway còn phục vụ, rồi kiểm cả request đang chạy và ghi idempotent. Chuyển nguyên stack một frontend vào K3s không tự bảo đảm không mất request, cũng không tạo HA cho DB.

Nguồn: [runbook resize](../../deploy/vm/README.md), [mock orchestration](../../tools/docker/demo-resize.test.mjs), [ADR idempotency](../../phase2-plan/architecture-work/adr-idempotency-mechanisms.md).

## 13. JWT chưa hết hạn thì đổi mật khẩu có thật sự thu hồi phiên không?

Có cơ chế thu hồi, nhưng phải phân biệt đường gọi. Ở chế độ mặc định của snapshot này, Core đọc tài khoản hiện hành trên mỗi request có xác thực: kiểm tồn tại, role, `passwordChangedAt` so với phiên; token cũ bị từ chối 401, lỗi nguồn quyền trả 503. Clinic vẫn nhờ Core xác nhận quyền/thu hồi, không chỉ tin chữ ký JWT. Prototype đọc local ở câu 21 là đường thử nghiệm riêng.

Notification giữ mốc thu hồi local từ event `identity.sessions-revoked.v1`, so với `pwc` của token hoặc `iat` cho token cũ. Queue identity riêng tránh bị backlog thông báo thường chặn, nhưng event vẫn bất đồng bộ: broker/consumer dừng thì có độ trễ. Không được gọi toàn bộ hệ thống “thu hồi tức thì” hay coi JWT tự hết hiệu lực chỉ vì client logout.

Nguồn: [Core currentAccount](../../backend/src/middleware/currentAccount.ts), [Clinic read path](05-runtime-flows.md), [Notification sessions](../../services/notification/src/sessions.ts), [ADR-P03](../../phase2-plan/architecture-work/adr-p03-messaging-retry.md).

## 14. Notification không có bảng phân công nhân viên thì chặn xem nhầm chi nhánh thế nào?

Core đã đọc phân công hiện hành của staff/doctor, rồi proxy ký proof `X-Branch-Scope` bằng RS256, thời hạn 30 giây, gắn đúng user và mục đích sử dụng. Core không chuyển tiếp header scope do client tự gửi. Notification kiểm proof và áp dụng scope cho list, unread, đánh dấu đọc, đọc tất cả và xóa; query `branchId` chỉ thu hẹp quyền.

Thiếu/sai proof thì inbox staff/doctor trả 403; admin toàn chuỗi và owner vẫn theo quyền của mình. Vì vậy không được chuyển toàn bộ Notification direct chỉ bằng sửa Nginx: inbox staff/doctor sẽ thiếu proof. `POST /send` là ngoại lệ middleware scope vì nó hỏi Core `authorize-send`, không phải đường đọc inbox được bỏ quyền.

Nguồn: [hành vi đa chi nhánh](11-application-behavior.md), [Core ký scope](../../backend/src/composition/notificationScope.ts), [Notification kiểm scope](../../services/notification/src/branchScope.ts), [branch tests](../../tools/phase2/notification-branch.test.mjs).

## 15. Hai DB làm sao bảo đảm tạo hóa đơn cho lịch không bị nửa vời?

Không có một SQL transaction bao trùm Core và Clinic. Billing dùng operation/saga: Clinic prepare theo lịch/revision, Core commit invoice cùng trạng thái operation và outbox trong transaction của mình, rồi finalize/reconcile idempotent. Khi chưa xác định kết quả trong deadline, API có thể trả 202 kèm operationId để UI tra tiếp; không biến timeout thành khẳng định “chưa ghi”.

Giá phải trả là trạng thái pending, reconciler, retry và xử lý tranh chấp undo. Tính đúng phải kiểm ở trạng thái bền vững và khi crash/replay, không chỉ happy path HTTP.

Nguồn: [billing flow](05-runtime-flows.md), [12 invariant liên miền](../../phase2-plan/02-contracts-and-consistency.md), [billing runbook](../../deploy/phase2/billing-runtime.md).

## 16. Outbox/inbox có biến RabbitMQ thành exactly-once không?

Không; delivery là at-least-once. Outbox commit cùng nghiệp vụ để không mất ý định phát event khi broker lỗi. Crash sau publish-confirm nhưng trước cập nhật outbox có thể phát lại. Inbox unique theo consumer/eventId và transaction chứa hiệu ứng ngăn áp dụng lặp; HTTP idempotency key giải quyết lớp retry request khác.

Consumer ACK sau commit; khi chuyển sang retry/DLQ, phải confirm bản chuyển trước khi ACK bản gốc. Retry hữu hạn, DLQ và replay cần giám sát. Hai request dùng hai key khác nhau vẫn cần ràng buộc nghiệp vụ/DB; idempotency không thay thế capacity, ownership hay revision.

Nguồn: [runtime flows](05-runtime-flows.md), [ADR-P03](../../phase2-plan/architecture-work/adr-p03-messaging-retry.md), [các lớp idempotency](../../phase2-plan/architecture-work/adr-idempotency-mechanisms.md).

## 17. Nhiều replica có làm vượt sức chứa lịch/phòng hay trùng bác sĩ không?

Bất biến phải ở DB dùng chung, không ở biến nhớ mỗi process hoặc chỉ ở UI. Lịch có slot usage/trigger và kiểm pet/bác sĩ chồng giờ; hotel có room-night/capacity theo chi nhánh và khóa khi thay đổi. Branch scope quyết định ai được thao tác, còn capacity quyết định tài nguyên có đủ không.

ADR-P16 ghi thử 1.000 chủ nuôi tranh 51 phòng-đêm cho đúng 51, 9/9 kiểm; tranh 38 chỗ tiêm cho đúng 38, 8/8 kiểm. Một số kiểm do DB tự bảo đảm, nên vẫn cần đối chiếu số API thành công với DB và thử retry/cạnh tranh. Đây là kết quả fixture cụ thể, không chứng minh mọi lịch nhiều ngày hoặc mọi race đã được bao phủ.

Nguồn: [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [ADR-P10](../../phase2-plan/architecture-work/adr-p10-resource-scheduling.md), [ADR-AQ10](../../phase2-plan/architecture-work/adr-aq10-hotel-capacity.md), [QS-24, QS-27, QS-28](08-quality-scenarios.md).

## 18. Đưa ảnh bệnh án sang object storage có làm lộ ảnh không?

Clinic vẫn kiểm quyền trước khi phát URL ký; danh sách trả metadata và URL thay vì nhét base64 vào mọi response. Đây là Claim Check + Valet Key, giảm payload và tách lưu trữ blob khỏi DB nghiệp vụ. Nhưng URL đã ký là bearer trong thời hạn hiệu lực, mặc định khoảng 5 phút; ai giữ URL còn hạn có thể tải ảnh.

Xóa/tombstone ngăn cấp URL mới, không hứa thu hồi ngay URL đã phát. Vì vậy cần TLS, không ghi URL/bí mật vào log và áp dụng retention/orphan cleanup. Không đồng nhất quyền ở API với khả năng thu hồi một URL bearer đã cấp.

Nguồn: [ADR ảnh y tế](../../phase2-plan/cqrs/evidence/adr-aq09-medical-images.md), [ADR retention](../../phase2-plan/architecture-work/adr-aq09-image-retention.md), [pattern hiện hành](12-patterns-and-tradeoffs.md).

## 19. Nhiều replica và backup có đồng nghĩa HA, RPO/RTO đã đạt không?

Không. Tất cả vẫn trên một VM, mỗi DB có một instance; mất VM có thể dừng toàn bộ, còn broker/Redis/object storage cũng là phụ thuộc chung. Backup định kỳ không phải failover.

ADR-P16 ghi diễn tập khôi phục 3 DB trong 12 giây với số dòng khớp. Đó không phải RTO toàn hệ thống: chưa gồm đầy đủ grants runtime, phục vụ ảnh và khởi động lại stack. README có chế độ drill `--full`, nhưng yêu cầu chạy thật trước khi nâng QS-30 từ PARTIAL. RPO ≤1 giờ và RTO vài phút là mục tiêu; còn phụ thuộc backup hợp lệ, lịch chạy và bản sao ngoài VM.

Nguồn: [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [VM README mục 10](../../deploy/vm/README.md), [QS-30](08-quality-scenarios.md).

## 20. Hội đồng hỏi “còn thiếu bằng chứng gì?” thì trả lời thế nào?

Nêu đúng giới hạn: VM 4 vCPU / 8 GB thật, VM 16 vCPU và resize cloud thật **chưa đo** theo nguồn hiện có; không suy số đo ghim CPU thành năng lực VM nhỏ. Kết quả T0/T2/T3 cần report gắn SHA/môi trường trước khi kết luận; A/B Core hop đã có ở câu 3, còn throughput của prototype local-read ở câu 21 chưa được điền. Không có cơ sở hứa zero-loss khi restart frontend một instance.

Khi đánh giá thêm, giữ cùng workload/tài nguyên/limiter, báo cả lỗi và dữ liệu đối soát, lặp và cân bằng thứ tự. Tách ba loại phát biểu: cơ chế thấy trong code, phép thử đã có kết quả với phạm vi cụ thể, và mục tiêu chưa được xác nhận. Đây là cách bảo vệ quyết định mà không biến giới hạn demo thành cam kết production.

Nguồn: [QS-29 đến QS-33 và giới hạn](08-quality-scenarios.md), [VM runbook](../../deploy/vm/README.md), [ADR-P14](../../phase2-plan/architecture-work/adr-p14-keep-service-split.md), [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md).

## 21. Clinic tự kiểm quyền đọc (ADR-P18) có làm thu hồi phiên chậm đi không?

Có thể chậm hơn đường kiểm đồng bộ: GET đủ điều kiện dùng bản sao danh bạ có thời hạn, nên quyền cũ có thể còn được chấp nhận tới khi cập nhật thu hồi đến hoặc bản ghi hết hạn. Thiếu dữ liệu/quá hạn phải quay về Core và từ chối khi không xác nhận được; request ghi vẫn kiểm Core đồng bộ.

Trong lượt **VM ngày 02/12 được người vận hành bàn giao**, đọc bằng token cũ bị từ chối sau **146 ms**; request ghi bằng token cũ bị từ chối ngay trong probe. Đây là kết quả quan sát của lượt đó, không phải p95/max broker, không chứng minh mọi lần thu hồi đều trong 146 ms hoặc một SLA cố định 2 giây. Thời hạn bản ghi và điều kiện đồng hồ vẫn phải được ghi theo cấu hình từng lượt; không dùng số thu hồi phiên để suy hiệu quả throughput.

Phạm vi source: `b1a2812` có cờ/bộ đo local-read trong runner và probe, nhưng chưa chứa code hay tài liệu ADR-P18 của prototype. Số 146 ms là kết quả VM được bàn giao, không phải thời gian delivery đặt trước bằng đồng hồ giả lập trong unit test; raw report không được commit trong snapshot này. Cần bản prototype tương ứng để chạy tính năng, không thể chỉ bật cờ trên `b1a2812` rồi coi đã có local authorization.

### Throughput của prototype local-read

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


Nguồn quy trình kiểm: [load runner và cờ local-read](../../deploy/vm/load/run.sh), [route probe kiểm token cũ ở đường đọc/ghi](../../deploy/vm/load/route-probe.mjs). Nhãn ADR-P18 ở đây chỉ thiết kế thử nghiệm, không phải liên kết tới một ADR đã có trong snapshot.
