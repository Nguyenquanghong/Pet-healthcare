# CQRS hiệu năng và vận hành Pet Healthcare

Phần này giúp Keng giải thích các quyết định có dữ liệu: vì sao đã làm CQRS rồi gỡ, vì sao tăng Clinic không tự tăng throughput, Core còn nằm ở đâu trên đường request và replica trên một VM có giới hạn gì. Những kết luận âm hoặc chưa đủ bằng chứng cũng là kết quả kỹ thuật có giá trị khi được trình bày đúng phạm vi.

## 1. Đọc các chỉ số trước khi đọc kết quả

| Chỉ số | Nghĩa trong bài đo | Điều dễ hiểu sai |
| --- | --- | --- |
| Throughput, req/s | Số request hoàn thành trong một giây theo định nghĩa của runner | 429/503 trả nhanh không phải nghiệp vụ thành công |
| p95 | 95% mẫu có độ trễ không lớn hơn giá trị này | Không phải thời gian trung bình hoặc thời gian tối đa |
| p99 | Phần đuôi chậm hơn, chỉ 1% mẫu vượt | Ít mẫu khiến percentile thiếu ý nghĩa |
| CPU/request | Chi phí CPU cho mỗi request trong phạm vi telemetry | Không ngoại suy thẳng thành trần người dùng |
| Error rate | Tỷ lệ lỗi trên mẫu số được định nghĩa | Chỉ báo 500 sẽ bỏ mất 429, 503, timeout hoặc generator drop |
| User của tải closed-loop | Actor gửi, đợi kết quả/nhịp nghỉ rồi gửi tiếp | Không đồng nghĩa từng ấy người liên tục tạo request độc lập |
| Freshness/lag | Độ cũ của một bản sao/bản chụp so với mốc đo | Không mặc nhiên là độ trễ thu hồi quyền hoặc SLA |

Khi tải closed-loop chậm lại, client cũng phát chậm hơn. Throughput có thể gần bằng giữa hai cấu hình trong khi p95 tăng rõ. Tải open-loop đặt lịch arrival độc lập nên có thể thấy hàng chờ/điểm gãy rõ hơn, nhưng phải báo generator drop và lag của chính máy tạo tải.

Một phép so sánh cần biết source, workload, fixture, topology, CPU/RAM, pool, limiter, thời lượng và số lần lặp. Không chia số Kaggle cho số VM để tính “tăng tốc”, vì môi trường và điều kiện khác nhau. [Giao thức đo](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/07-benchmark-protocol.md).

## 2. Vì sao từng thử CQRS?

**Command** là ý định thay đổi dữ liệu, như tạo lịch hay hoàn tất lịch. **Query** là lấy dữ liệu, như danh sách lịch hoặc biểu đồ hoạt động. Tách cách tổ chức command/query không bắt buộc có database thứ hai hay message broker.

Dự án từng thử một mức mạnh hơn: duy trì projection/read model riêng cho danh sách Clinic. Đường ghi cập nhật trạng thái nghiệp vụ và phiên bản/sự kiện đọc; worker cập nhật projection; request đọc cần biết bản sao có đủ mới và có đúng quyền hay không.

Lợi ích kỳ vọng là tối ưu read shape mà không làm bảng ghi phình thêm query phức tạp. Cái giá là thêm write amplification, event, worker, lag, rebuild, freshness và kiểm định parity giữa nguồn/bản sao. Nếu query cuối vẫn JOIN nguồn để kiểm ACL, phần lợi ích kỳ vọng có thể mất trong khi chi phí duy trì vẫn còn.

**Ví dụ giả định:** projection có sẵn tên pet và trạng thái lịch, nhưng owner vừa bị đổi quyền hoặc quan hệ dữ liệu thay đổi. Nếu dùng snapshot cũ để quyết quyền thì có thể lộ dữ liệu; nếu JOIN/hỏi nguồn để chắc quyền thì đọc không còn “chỉ một bảng nhẹ”. Đây là lý do quyền phải nằm trong mô hình đo hiệu năng, không gỡ quyền ra để đẹp số.

## 3. Kết quả CQRS và quyết định cuối cùng

Trong study K2v2 query-heavy hợp lệ, ba block cho B/A median khoảng **1,25** với A đọc nguồn, B đọc projection. Gate chốt trước là ≤0,80. Projection chậm hơn khoảng 25% ở chỉ số chính, thay vì nhanh hơn ít nhất 20% như mục tiêu. B/A tương tự ở các vòng xoay thứ tự, nên kết luận đó không chỉ dựa vào một lượt B chạy sau.

K3v2 PCN còn bị ảnh hưởng thứ tự trên Kaggle: endpoint chạy sau chậm dần kể cả khi không qua Clinic. Vì thế không dùng mọi tỷ lệ A/O để quy nguyên nhân cho CQRS. Tuy nhiên chi phí ghi thêm và kết quả B/A của K2v2 đủ để không giữ projection danh sách.

Phép đo bản cuối F so với O có kết luận chính thức `FAIL_CORRECTNESS` do baseline O có dòng ghi không khớp ledger response, đồng thời điều kiện chứng minh không hồi quy chưa đủ. Ước lượng khám phá cân bằng thứ tự gần 1,0 không được đổi thành nhãn PASS hoặc `NO_REGRESSION`. F/O cũng gộp nhiều thay đổi ngoài công tắc CQRS. [Báo cáo chốt CQRS](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/cqrs/FINAL-CQRS-20261023.md), [ADR-CQRS-06](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/cqrs/evidence/adr-cqrs-06.md).

### Hai mốc khác nhau phải thuộc

| Mốc | Hành vi khi đó | Cách nói đúng ngày nay |
| --- | --- | --- |
| 23/10 | Projection tắt mặc định; mã và công tắc còn | Quyết định giảm chi phí trước, còn giữ đường thử |
| 28/10, `be2267b` | Gỡ code projection/read worker khỏi main | Checkout hiện hành không bật lại bằng `CLINIC_READ_PROJECTION=on` |

Các migration/model cũ vẫn có thể còn để giữ lịch sử DB; sự hiện diện của bảng không chứng minh runtime đang dùng projection. Mã cũ được lưu bằng tag `cqrs-projection-archive-20261028`; khôi phục nó là một thay đổi phần mềm cần đối chiếu lại, không phải thao tác cấu hình.

Những cải tiến tìm được trong study vẫn có giá trị: relay dùng kết nối bền và batch thay cho mỗi event mở kết nối; budget/timeout hợp lý hơn; các guard grant/ownership chặt hơn. Không cần giữ projector chỉ để giữ các cải tiến hạ tầng này.

**Câu bảo vệ:** “Làm rồi bỏ có phải thất bại?” — Giả thuyết hiệu năng của projection không đạt gate. Thành quả là đã tạo đối chứng, tìm nguyên nhân, giữ cải tiến hữu ích và bỏ chi phí không đáng. Không nên tuyên bố CQRS tốt cho mọi kiểu đọc hoặc xấu cho mọi sản phẩm chỉ từ study này.

## 4. Clinic hiện đọc gì?

Danh sách appointment, bệnh án và ảnh đọc **bảng nguồn authoritative**. Từ này nghĩa là service sở hữu dữ liệu quyết định bản ghi hiện hành; không có một projection danh sách phải đợi worker cập nhật.

DirectoryProjection vẫn tồn tại để đồng bộ thông tin owner/pet/staff phục vụ tra cứu. Nó là bản sao directory khác mục đích, không phải projector danh sách appointment đã gỡ. Runtime hiện hành vẫn kiểm quyền tại Core, không dùng bản sao directory như nguồn quyền mặc định.

Activity dashboard chỉ có hai mode:

- `source`: mỗi request aggregate bảng appointments trong snapshot RepeatableRead.
- `cached`: cùng bộ lọc dùng chung snapshot nguồn trong process, TTL tuyệt đối 5 giây tính từ lúc bắt đầu snapshot; cache key có chi nhánh.

Cache này chứa dữ liệu nghiệp vụ, không cache việc người gọi là admin. HTTP vẫn kiểm quyền hiện hành trên mỗi request, kể cả cache hit. Budget request là 2.500 ms, SQL tối đa 1.500 ms; giới hạn nguồn/entry/waiter tránh một biểu đồ làm nghẽn toàn API. Quá tải trả 503, không trả số 0 giả rồi làm dashboard trông bình thường. [Authoritative lists](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/queries/authoritativeLists.ts), [ClinicActivityQueries](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/queries/clinicActivity.ts), [runtime flows](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/05-runtime-flows.md).

## 5. Giảm hai lời gọi Core thành một mà vẫn giữ quyền

Trước ADR-P12, GET danh sách Clinic gọi Core trước để authorize, rồi gọi lần nữa để lookup pet/owner của trang. Một request HTTP bên ngoài dẫn đến nhiều transaction và round trip nội bộ.

ADR-P12 cho đúng ba GET danh sách (`/appointments`, `/medical-records`, `/medical-records/images`) đọc trang nguồn trước rồi gọi Core một lần, gửi cả ID cần kiểm quyền và ID cần thông tin đính kèm. Core trả quyết định cùng snapshot directory. Response không được thoát ra nếu chưa xác nhận; error path cũng phải settle quyền. Các route ghi, detail, calendar, HEAD và khi breaker không đóng vẫn đi kiểm trước.

Đây là **hoãn thời điểm kiểm**, không phải bỏ kiểm. Token bị thu hồi có thể tốn thêm một lần query Clinic trước khi bị từ chối, nhưng dữ liệu chưa được gửi cho client. Trang rỗng cũng không được bỏ authorize.

Bridge H1/H0 ngày 28/10 quan sát p95 GET appointments còn khoảng 0,603 lần và CPU/request toàn stack khoảng 0,884 lần. Tuy nhiên H1/H0 gộp ADR-P12 cùng gỡ CQRS và các thay đổi khác; không quy toàn bộ hiệu quả cho một hàm hay một ADR. [ADR-P12](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p12-deferred-list-authorization.md).

## 6. Vì sao giữ ba service dù monolith nhanh hơn trong phép đo?

Study bridge VM v2 ngày 12/11 đo M và H3, từ 100 đến 800 user. Ở 800 user, p95 đọc M khoảng 4,4 ms còn H3 khoảng 116,7 ms; snapshot H3 có thêm quyền, limiter, trigger, idempotency và các tính năng so với M. Tỷ lệ này không phải thí nghiệm chỉ thay số lượng service.

ADR-P14 giữ ba service vì ownership cứng bằng DB/role, cô lập lỗi ở một số dependency và mục tiêu học/kiểm chứng kiến trúc phân tán. Core vẫn có thể làm Clinic thất bại khi không xác nhận quyền. Notification hoặc bucket ngừng có phạm vi ảnh hưởng hẹp hơn. Cần nói đúng dependency nào được cô lập.

Ở quy mô một phòng khám, modular monolith cũng là lựa chọn hợp lý. Outbox, queue, revision và constraint đều có thể làm trong monolith. Giá trị của bản tách là ranh giới vận hành/dữ liệu đã được thiết kế và kiểm; không phải độc quyền các pattern ấy. [ADR-P14](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p14-keep-service-split.md).

**Câu bảo vệ:** “Thêm service có scale tốt hơn không?” — Có khả năng nhân riêng, nhưng hiệu quả phụ thuộc nút nghẽn. Study v2 cho thấy nhân Core có lợi ở 800 user, nhân Clinic chưa có lợi. Monolith cũng có thể có replica và worker; cần so sánh cùng điều kiện trước khi kết luận.

## 7. A/B ngày 02/12 tách giá của chặng proxy Core

Đường web/VM mặc định là Nginx → Core → Clinic; Clinic còn gọi ngược Core để authorize. Biến thể đo `clinic-direct` đưa prefix Clinic thẳng tới cùng clinic-gateway, bỏ chặng proxy Core, nhưng không bỏ lời authorize Clinic → Core. Notification vẫn qua Core.

```mermaid
flowchart LR
    U[Request của người dùng] --> N[Nginx]
    N --> C[Core proxy]
    C --> G[clinic-gateway]
    N -. biến thể đo direct .-> G
    G --> L[Clinic]
    L --> A[Core authorize]
```

Study dùng VM 8 vCPU, 2 Core, 1/2/3 Clinic, mỗi ô hai lượt và vòng hai đảo thứ tự; có các mức 400/800/1.200 user. Trước mỗi lượt direct, route probe đối chiếu hành vi hai đường, gồm token sai, replay idempotency và token cũ sau đổi mật khẩu.

| Số Clinic | Qua Core ở 1.200 user | Direct ở 1.200 user | p95 qua Core ở 800 user | p95 direct ở 800 user |
| --- | --- | --- | --- | --- |
| 1 | 833 req/s | 871 req/s | 89 ms | 57 ms |
| 2 | 790 req/s | 849 req/s | 122 ms | 86 ms |
| 3 | 773 req/s | 847 req/s | 164 ms | 70 ms |

Ba hàng là ba cấu hình replica; mỗi ô là trung bình của hai lượt lặp. Direct cao hơn khoảng 5–10% throughput và có p95 thấp hơn khoảng 30–57% tại 800 user. Nhưng tăng 1 → 3 Clinic không tăng throughput ở cả hai route.

Telemetry ghi số request nội bộ Core xấp xỉ số request Clinic, tỷ lệ 1,00 trong cả 12 lượt. Đây là bằng chứng hỗ trợ rằng Core authorize vẫn nằm trên đường của mọi request Clinic, dù đã bỏ proxy. Kết quả không chứng minh mọi phần Core đều là nút nghẽn giống nhau ở mọi workload.

11/12 lượt không có lỗi; một lượt direct 3 Clinic có 29 lỗi 503 rescue report, khoảng 0,039%, ở route của Core và thuộc back-pressure. Không nên xóa con số này để nói toàn matrix “0 lỗi”. HTTP loopback, DB mới và một VM là giới hạn quan trọng; biến thể direct cũng không có circuit breaker gateway trước Clinic như đường web. [ADR-P16 mục A/B 02/12](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [load runner](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/vm/load/run.sh), [route probe](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/vm/load/route-probe.mjs).

**Câu trả lời đắt giá:** “Bỏ Core gateway có xóa Core khỏi đường đọc không?” — Không. Nó bỏ một bước proxy, còn kiểm quyền đồng bộ vẫn gọi Core. Vì vậy routing là một phần của giá, không phải toàn bộ dependency.

## 8. Prototype P18 thử đổi dependency quyền lấy độ trễ thu hồi

P18 thử để GET đủ điều kiện tự quyết từ bản sao directory còn trong thời hạn; thiếu/quá hạn thì fallback Core. Request ghi vẫn hỏi Core đồng bộ. Điều này có thể giảm round trip, nhưng bản sao có thể chưa thấy thay đổi quyền vừa commit, nên đọc bằng quyền cũ có thể còn được chấp nhận tới khi update tới hoặc bản ghi hết hạn.

Phân biệt hai trạng thái source:

- Main `d6214d2` có runner/probe và tài liệu kết quả.
- Logic prototype nằm ở nhánh `codex/clinic-local-read-auth`, snapshot `82f56f6` trong phép đo; **chưa merge main**. Bật cờ runner trên main không tự tạo phần triển khai còn thiếu.

Study VM ngày 02/12, direct, 2 Core, 1.200 user, hai lượt mỗi ô và đảo thứ tự vòng hai:

| Cấu hình | 1 Clinic | 3 Clinic | Tỷ lệ Clinic tự quyết |
| --- | --- | --- | --- |
| Tắt, đường hiện tại | 851 req/s | 843 req/s | 0% |
| Bật, bản ghi tối đa 2 giây | 597 req/s | 773 req/s | 11% / 25% |
| Bật, bản ghi tối đa 10 giây | 681 req/s | 867 req/s | 64% / 70% |

Không ghép 851 của campaign này với 871 của bảng trước thành một cặp A/B mới: source/cấu hình/lượt khác nhau.

Khi bật, tăng 1 → 3 Clinic có lợi khoảng 27–30%, vì Clinic nhận thêm phần việc thay Core. Nhưng với 1 Clinic, prototype chậm hơn do duy trì/đọc bản sao; trên một VM, tổng CPU trở thành trần. Cấu hình tốt nhất 10 giây/3 Clinic chỉ hơn baseline tắt/3 Clinic khoảng 3%. Cho phép bản ghi cũ hơn làm hit rate tốt hơn nhưng mở cửa sổ quyền cũ dài hơn; không có lý do chỉ nhìn req/s để chọn 10 giây.

Probe trên RabbitMQ/PostgreSQL thật ghi một lần token cũ bị từ chối ở GET sau 146 ms; request ghi bị từ chối ngay trong probe. **146 ms là quan sát của lượt đó**, không phải p95, max, cam kết mọi lần thu hồi hoặc bằng chứng hard bound 2 giây. Muốn đánh giá bảo mật phải thử backlog, broker ngừng, clock skew, thiếu event và record hết hạn, rồi đo đủ mẫu. [Kết quả P18 trong ADR-P16](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [hỏi đáp hiện hành mục 21](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/14-bao-ve-hoi-dap.md).

Quyết định ghi trong kết quả là không bật prototype trước bảo vệ. Clinic ở máy riêng có thể thay đổi bài toán tài nguyên, nhưng chưa đo. P13 từ tháng 10 từng hoãn local authorization; P18 là thử nghiệm tiếp theo với căn cứ mới, không biến quyết định hoãn cũ thành một tính năng đã chạy mặc định.

## 9. Hai kịch bản tải có ý nghĩa hơn một con số req/s

ADR-P16 ghi nhận fixture Tết có 1.000 chủ nuôi tranh 51 phòng-đêm và cuối cùng đúng 51; fixture tiêm phòng có 1.000 chủ nuôi tranh 38 chỗ và đúng 38. Chúng có giá trị vì đối chiếu kết quả API với dữ liệu và kiểm retry, không chỉ đếm response nhanh.

Nhưng vài assertion dựa vào constraint mà DB vốn bắt buộc giữ; test mạnh hơn còn phải kiểm số success của API bằng số bản ghi, đúng tổng chỗ, không trùng key, hủy trả đúng chỗ. Một ca cùng ngày chưa chứng minh mọi tổ hợp nhiều đêm gối nhau; một ca tiêm chưa chứng minh mọi chồng lịch bác sĩ.

Các số là bằng chứng fixture được ghi trong ADR, không phải cam kết hệ thống tiếp nhận 1.000 khách thực trong một khoảng bất kỳ. Cùng một IP generator còn làm limiter có ngữ nghĩa khác tải thật, nên phải công bố cấu hình nới giới hạn khi đo. [QS-27/QS-28](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/08-quality-scenarios.md), [Tết rush](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/vm/load/tet-rush.mjs).

## 10. Thêm replica không có nghĩa có HA

`small` dùng 1 Core + 1 Clinic; `peak` dùng 2 Core + 2 Clinic. Worker, DB và các dependency vẫn nằm trên một VM. Mất host có thể dừng cả hệ thống; một DB một instance không tự failover chỉ vì API có hai replica.

Phương án ngày thường 4 vCPU/8 GB là đề xuất. Số đo small ghim stack vào bốn CPU trên VM 8 vCPU không đại diện hoàn toàn VM nhỏ thật: disk, RAM, network và phần host vẫn là máy lớn. VM 16 vCPU và thao tác resize cloud thật cũng chưa được xác nhận bởi các số đo hiện có. [VM runbook mục 12](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/vm/README.md).

### Vì sao không đưa Kubernetes vào ngay?

Lý do trong ADR-P16 là nhu cầu demo một VM, cao điểm biết trước và khả năng vận hành hiện tại. Thêm control plane/Ingress/storage không tự giải quyết nút nghẽn quyền đồng bộ, tính đúng billing hoặc một DB duy nhất. Khi có yêu cầu đa node/HA, autoscale hoặc rolling update, Kubernetes có thể trở thành lựa chọn có căn cứ hơn.

Đây là quyết định có điều kiện theo phạm vi dự án, không phải phát biểu Compose tốt hơn Kubernetes trong mọi tình huống.

## 11. Co giãn demo phải chấp nhận gián đoạn

Scale-down xóa container nhưng proxy có thể còn DNS peer và keepalive socket trỏ tới địa chỉ cũ. Hệ thống có thể trả 502 dù các container còn lại healthy. Helper hiện tại cập nhật stack rồi so tập container Core/Clinic với mốc refresh gần nhất; nếu tập thay đổi, nó restart clinic-gateway, đợi healthy, rồi restart frontend và đợi healthy. Chỉ sau đủ gate mới ghi mốc thành công; lỗi thì lần install kế tiếp vẫn retry refresh. [demo-resize.sh](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/tools/docker/demo-resize.sh).

Đây là cơ chế làm mới proxy, không phải rolling deploy có zero-loss. Frontend chỉ một instance; Compose có thể recreate API và cắt request đang chạy. Breaker còn có thể cần thời gian phục hồi. “Container healthy” chỉ nói health check đạt, không chứng minh hành trình có xác thực qua ingress đang thành công.

Hồ sơ hỏi đáp ghi một lượt VM gắn `82c3ad3` quan sát `peak → small` có 18 lỗi trong khoảng 20 giây; chiều `small → peak` có một connection refused. Raw log lượt này không nằm trong repo và không dùng nó để chứng nhận một bản sửa về sau. [Hỏi đáp mục 11–12](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/14-bao-ve-hoi-dap.md).

Để kiểm một lượt resize mới, cần GET có xác thực trước/trong/sau, giữ mọi mẫu lỗi và theo dõi thêm sau ready. Nếu mọi mẫu 200 thì chỉ kết luận “không quan sát GET lỗi trong cửa sổ đó”, kèm số mẫu/thời gian. Muốn chứng minh request ghi không mất/trùng còn phải retry cùng key và đối soát API–DB. Mock local chỉ kiểm thứ tự điều phối shell và retry refresh, không thay thế số đo request qua ingress. [Runbook mục 12.1](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/vm/README.md), [mock orchestration](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/tools/docker/demo-resize.test.mjs).

## 12. Backup thành công chưa phải restore toàn hệ thống thành công

Backup mỗi giờ, checksum và drill vào DB riêng là các cơ chế cần thiết. ADR-P16 ghi một lượt restore ba DB khoảng 12 giây với row counts khớp. Con số này không phải RTO toàn hệ thống: còn runtime grants, bucket ảnh, broker/event, khởi động stack và kiểm hành trình.

RPO ≤1 giờ phụ thuộc bản backup hợp lệ, cron thực sự chạy và bản sao còn sống ngoài VM. Một file backup nằm cùng đĩa không bảo vệ trước mất đĩa/VM. RTO cần đo từ lúc sự cố đến khi người dùng dùng lại được, không chỉ thời gian `pg_restore`. [QS-30](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/08-quality-scenarios.md), [backup script](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/vm/backup.sh), [restore drill](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/vm/restore-drill.sh).

## 13. Cách chuẩn bị phần trình bày và phản biện

Keng nên giữ một mạch trình bày gồm bốn quyết định, mỗi quyết định có cơ chế và phép kiểm đi kèm:

1. **Tách theo ownership:** Core/Clinic/Notification và DB riêng; đổi lại transaction nội bộ thành protocol liên service.
2. **Giữ tính đúng khi lỗi và đồng thời:** outbox/inbox, billing reservation, revision, capacity tại DB; kiểm race và đối soát.
3. **Đo để bỏ thứ không đáng giữ:** projection CQRS không đạt gate nên gỡ; giữ authoritative và cache tổng hợp có phạm vi.
4. **Đo nút nghẽn thật:** Core proxy và Core authorize khác nhau; A/B direct chưa bỏ dependency quyền, P18 còn là prototype có đánh đổi thu hồi.

Ba câu nên luyện trả lời ngay:

- **“Số liệu nào chứng minh nhân Clinic có lợi?”** Runtime hiện tại chưa thấy lợi trong matrix route 02/12; prototype P18 có lợi khi tăng Clinic trong chính prototype, nhưng tổng tốt nhất chỉ hơn baseline khoảng 3% trên một VM và chưa merge.
- **“Kiến trúc này có thu hồi quyền tức thì không?”** Core/Clinic mặc định kiểm nguồn đồng bộ; Notification qua event có độ trễ; P18 đọc local cũng có cửa sổ quyền cũ. Không dùng một nhãn cho cả ba đường.
- **“Demo có scale không gián đoạn không?”** Có nhiều replica và quy trình small/peak, nhưng resize hiện cần cửa sổ bảo trì; health xanh không đủ chứng minh zero-loss.

Tài liệu nguồn để mở khi bị hỏi sâu là [ADR-P14](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p14-keep-service-split.md), [ADR-P16](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [runtime flows](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/05-runtime-flows.md) và [quality scenarios](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/08-quality-scenarios.md). Chọn các bảng có đúng câu hỏi đang trả lời; không ghép nhiều campaign thành một bằng chứng mới.
