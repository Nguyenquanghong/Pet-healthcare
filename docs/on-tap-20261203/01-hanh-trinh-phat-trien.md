# Hành trình phát triển Pet Healthcare

Mục tiêu học: kể được dự án đã tiến từ một ứng dụng chạy chức năng đến hệ thống ba service như thế nào; ở mỗi chặng phải nói được **bài toán xuất hiện, quyết định giải quyết và cái giá của quyết định**. Phần kiến trúc và tích hợp là trục ôn ưu tiên cho Keng; phân công người trình bày không đồng nghĩa toàn bộ code trong một miền do người đó viết.

Tài liệu đối chiếu checkout `d6214d2` ngày 02/12/2026. Các kết quả cũ được ghi kèm mốc, không coi là chứng nhận cho checkout mới. Ví dụ Lan, mèo Miu và các con số giả định dưới đây chỉ dùng để giải thích nghiệp vụ.

## 1. Câu chuyện nghiệp vụ xuyên suốt

Lan có mèo Miu, đặt lịch khám ở chi nhánh A. Nhân viên xác nhận, bác sĩ tiếp nhận và ghi bệnh án, thu ngân chốt hóa đơn, Lan thanh toán rồi nhận thông báo. Dịp Tết, Lan có thể đặt thêm khách sạn cho Miu.

Nhìn từ giao diện, đây là vài biểu mẫu. Nhìn từ thiết kế, hành trình này chứa nhiều điều phải luôn đúng:

- Hai yêu cầu cùng lúc không được bán vượt sức chứa hoặc xếp Miu vào hai dịch vụ chồng giờ.
- Một lần bấm gửi lại không được tạo hai lịch, hai hóa đơn hoặc hai lần xác nhận thu tiền.
- Bệnh án và bước hoàn tất lịch phải cùng thành công hoặc cùng thất bại.
- Nhân viên chi nhánh A không được xem hoặc sửa booking của B ngoài phạm vi được cấp.
- Dừng broker có thể làm thông báo đến muộn, nhưng không được làm mất lịch đã đặt.
- Timeout không đủ để kết luận phía bên kia chưa ghi dữ liệu.

Những điều này gọi là **bất biến nghiệp vụ**. Công nghệ chỉ có ý nghĩa khi giúp bảo vệ chúng. Danh mục I01–I12 của dự án đặt các bất biến đó thành điều kiện kiểm chứng cụ thể. [Contract và bất biến](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/02-contracts-and-consistency.md).

## 2. Ba lần thay đổi ranh giới cần phân biệt

| Kiểu thay đổi | Thay đổi thực sự | Điều chưa có từ riêng bước đó |
| --- | --- | --- |
| Tách frontend/backend | Trình duyệt gọi API, backend xử lý và lưu DB | Chưa có nhiều service nghiệp vụ |
| Phân tầng trong backend | Route, application, domain, repository có trách nhiệm rõ | Chưa có lỗi mạng giữa các module trong cùng process |
| Tách service | Core, Clinic, Notification có process, DB và credential riêng | Không tự có transaction xuyên DB, HA hoặc throughput tốt hơn |

Một module là ranh giới trong code. Một service thêm ranh giới vận hành và giao tiếp. Một hệ thống có nhiều container chưa chắc có ownership tốt nếu các container vẫn đọc ghi chung mọi bảng.

## 3. Chặng đầu là có chức năng và dữ liệu lưu bền

Hồ sơ lịch sử ghi nhận MVP frontend từ tháng 8/2026, sau đó có backend và PostgreSQL. Các màn hình và dữ liệu nghiệp vụ tạo ra cơ sở để nhận diện miền: tài khoản/thú cưng, khám/Spa, hotel, tài chính và thông báo. Mốc phân tầng backend được bộ lịch sử gắn với commit `23339b2` ngày 23/09. [Lịch sử Git tại mốc đối chiếu](https://github.com/Nguyenquanghong/Pet-healthcare/commits/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/).

Ở kiến trúc một backend, đặt lịch rồi tạo thông báo có thể nằm trong một transaction DB. Ưu điểm là dễ giữ tính nguyên tử và triển khai ít thành phần. Nhược điểm dần xuất hiện khi một handler phải vừa hiểu HTTP, vừa kiểm quyền, tính nghiệp vụ, chạy SQL và tạo response: sửa một quy tắc khó biết sẽ chạm những đâu.

**Điểm cần nói khi bảo vệ:** monolith không đồng nghĩa code kém. Dự án cần tổ chức code tốt trước khi quyết định có nên phân tán nó.

## 4. Pha 1 là phân tầng và sửa nền tính đúng

### 4.1. Đưa nghiệp vụ ra khỏi HTTP handler

Route nhận request và actor, gọi ca sử dụng. Application service điều phối nghiệp vụ qua các port/interface. Adapter Prisma thực hiện truy vấn, transaction và khóa. Composition root lắp các thành phần thật với nhau.

Ví dụ việc “pet phải thuộc người đặt” là quy tắc nghiệp vụ. Việc dùng `findUnique` hay SQL để lấy pet là chi tiết adapter. Tách hai trách nhiệm giúp mang nghiệp vụ sang Clinic mà không cần mang toàn bộ Express app hoặc Prisma client của Core theo.

Dependency inversion không có nghĩa runtime gọi ngược. Runtime vẫn gọi service → repository; ở mức import, service phụ thuộc interface, không phụ thuộc class Prisma cụ thể. [Cấu trúc Core](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/composition/coreApp.ts), [application Clinic](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/appointments.ts).

### 4.2. Sửa tính đúng trước khi nhân độ phức tạp

Kiểm “slot còn trống” ở application giúp báo lỗi sớm, nhưng hai request có thể cùng đọc trống. Database cần constraint/khóa làm chốt cuối. Tương tự, sửa trạng thái cần revision để không ghi đè thay đổi mà người dùng chưa thấy.

Phân quyền phải áp ở cả danh sách, chi tiết, mutation, tổng đếm và quan hệ đính kèm. Chỉ giấu nút trên frontend hoặc chỉ lọc danh sách không bảo vệ một URL chi tiết mà người dùng tự nhập.

Validation cần phân biệt kiểu dữ liệu, ngày hợp lệ và giờ Việt Nam. Chuỗi `"false"` không phải boolean `false`; ngày rollover của JavaScript không phải ngày lịch hợp lệ. Đây là vấn đề ý nghĩa dữ liệu, không phải việc trang trí form. [Commit phân tầng backend](https://github.com/Nguyenquanghong/Pet-healthcare/commit/23339b2).

### 4.3. Đổi cách tải dữ liệu là đổi contract

Bootstrap toàn bộ lịch sử thuận tiện khi dữ liệu ít. Khi dữ liệu tăng, đăng nhập kéo quá nhiều JSON và mỗi lần ghi có thể refresh toàn bộ store. Dự án chuyển sang collection có `items`, `pagination`, `counts`, `related`, tải theo màn hình.

Phân trang cần đi cùng backend filtering và tổng đếm riêng. Trang đầu có 20 dòng không có nghĩa chỉ tồn tại 20 lịch; calendar cần aggregate cả tháng. Pet thứ 21 của owner vẫn phải tìm được khi đặt dịch vụ. Đây là lý do thay contract phải cập nhật cả backend, frontend, OpenAPI và test.

**Câu hỏi tự kiểm:** nếu chỉ thêm `take: 20` mà giữ frontend cũ, chức năng nào có thể sai dù request vẫn trả 200? Đáp án: tổng dashboard, calendar, bộ chọn pet và lọc trên dữ liệu chưa tải đủ.

## 5. P0 đến P7 là lộ trình tách service

Các mã này là chặng kỹ thuật của kế hoạch tách service, không phải phiên bản sản phẩm. Kế hoạch ban đầu quy định người tích hợp làm P0–P7 trước rồi nhóm nhận phần kiểm chứng sau mốc bàn giao H. Đó là **phân công lịch sử**, không tự chứng minh ai đã hoàn tất mọi công việc. [Kế hoạch gốc](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/03-delivery-plan.md), [trạng thái tổng hợp](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/STATUS.md).

| Chặng | Bài toán phải giải | Kết quả có ý nghĩa |
| --- | --- | --- |
| P0 | Đang có gì, lỗi nào đã tồn tại, API nào thuộc miền nào? | Baseline và inventory để không nhầm hồi quy với lỗi cũ |
| P1 | Ranh giới mới có khả thi ở những race khó nhất không? | Workspace/DB/role riêng, proof outbox/inbox, billing race và slot |
| P2 | Tách thông báo mà nghiệp vụ không phụ thuộc broker tức thời | Notification có API, worker, DB riêng; producer dùng outbox |
| P3 | Chuyển lịch/bệnh án/ảnh cùng quy tắc và quyền hiện có | Clinic sở hữu dữ liệu lâm sàng, không đọc DB Core |
| P4 | Lập hóa đơn khi lịch và tiền ở hai DB | Operation/reservation, prepare–commit–release, reconciler |
| P5 | UI hiểu kết quả đang xử lý, lỗi từng miền và phiên thay đổi | Tải theo màn hình, pending operation, bỏ response phiên cũ |
| P6 | Xác thực, lỗi dependency và replica chạy thực tế | RS256, credential có scope, limiter, breaker, quan sát |
| P7 | Chuyển dữ liệu mà giữ ID, tiền, revision và ownership | Export/import/verify, diễn tập cutover và giới hạn rollback |

### 5.1. Vì sao Notification đi trước?

Notification có ranh giới tương đối rõ: nhận yêu cầu gửi, lưu hộp thư và phục vụ thao tác đọc. Nó phù hợp để kiểm mẫu outbox → broker → inbox trước khi mang mẫu này sang Clinic. Producer ghi **ý định gửi** cùng transaction nghiệp vụ; worker gửi sau. Nhờ vậy broker dừng có thể khiến thông báo chậm, không biến booking đã commit thành thất bại giả.

Tách trước không có nghĩa đây là phần đơn giản tuyệt đối: ACK sai thời điểm, retry không giới hạn hoặc replay hồi sinh notification đã xóa đều là lỗi tính đúng. [Luồng runtime](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/05-runtime-flows.md).

### 5.2. Vì sao khám và Spa cùng Clinic?

Chúng cùng tranh thời gian của pet, có lịch, trạng thái và tài nguyên. Tạo bệnh án có thể hoàn tất lịch trong một transaction. Tách mỗi loại dịch vụ thành một service sẽ đẩy những ràng buộc chặt này qua mạng mà chưa có nhu cầu rõ.

Core giữ tài khoản, owner/pet, hotel, tài chính và directory. Clinic giữ lịch/bệnh án/ảnh. Notification giữ hộp thư/inbox. Shared packages chứa hợp đồng và hạ tầng tái sử dụng, không cấp quyền đọc DB chéo. [Ownership](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/04-data-ownership.md).

### 5.3. Khó nhất là hóa đơn vượt ranh giới DB

Trước đây có thể khóa lịch và tạo hóa đơn cùng transaction. Sau tách, Core không được đọc trực tiếp bảng appointment của Clinic. Hệ thống dùng reservation để lịch không bị undo trong lúc Core lập hóa đơn; Core lưu operation bền vững rồi commit invoice và outbox trong transaction của mình. Reconciler giải quyết việc dở dang sau crash.

Đây là thay đổi mô hình nhất quán: có trạng thái đang xử lý và cần tra operation. Chỉ thêm một HTTP client gọi sang Clinic không đủ thay thế transaction cũ. Chương bài toán giải thích các race cụ thể. [Billing runbook](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/phase2/billing-runtime.md).

### 5.4. Vì sao di trú là một chặng riêng?

Copy số dòng chưa đủ. Phải giữ ID, timestamp, revision, trạng thái đã đọc, tiền và liên kết lịch–bệnh án–hóa đơn. Còn phải tránh hai writer cùng sở hữu dữ liệu trong thời gian chuyển.

Rollback trước khi hệ thống mới nhận ghi khác với rollback sau khi đã có dữ liệu mới. Trường hợp sau cần kế hoạch đảo dữ liệu hoặc forward fix; không thể chỉ trỏ gateway về DB cũ. [Runbook di trú](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/phase2/migration-runtime.md).

## 6. CQRS là một giả thuyết đã làm rồi loại bỏ một phần

Trong tháng 10, dự án thử projection cho danh sách Clinic, có phiên bản đọc, freshness, rebuild và worker. Mục đích là xem đường đọc chuyên biệt có giảm chi phí query mà vẫn giữ quyền và tính đúng không. Nhánh dashboard activity thử một bài toán tổng hợp khác với danh sách.

Kết quả không ủng hộ việc giữ projection danh sách: K2v2 ghi B/A median khoảng 1,25, trong khi gate là ≤0,80; tức projection chậm hơn đọc nguồn ở phép đo đó. Projection vẫn cần JOIN bảng nguồn cho quyền, trong khi đường ghi trả thêm chi phí duy trì bản sao.

Ngày 23/10 projection được tắt mặc định; ngày 28/10 commit `be2267b` gỡ code projection khỏi main. Hiện Clinic đọc bảng nguồn; activity chỉ có `source` và `cached`. Không thể bật lại projector hiện hành chỉ bằng một biến môi trường. DirectoryProjection tra tên/quan hệ là cơ chế khác và vẫn tồn tại. [ADR-CQRS-06, đặc biệt phụ lục 28/10](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/cqrs/evidence/adr-cqrs-06.md).

**Giá trị cần bảo vệ:** nhóm có thể thực hiện giả thuyết, đo và giảm độ phức tạp khi không có lợi. Không cần gọi mọi thử nghiệm là thành công hiệu năng để chứng minh năng lực kỹ thuật.

## 7. Sau tách là làm rõ quy tắc và giảm chi phí

Các mốc sau không phải một cuộc “tách service lần nữa”. Chúng làm hệ thống hiện hữu đúng và dễ kiểm chứng hơn:

- **Lifecycle dạng bảng:** các service và UI dùng chung hợp đồng trạng thái, quyền và action; server vẫn kiểm guard theo dữ liệu trong transaction.
- **Lịch theo tài nguyên:** lưới 30 phút, thời lượng, nhóm dịch vụ, sức chứa, chống pet/bác sĩ chồng giờ tại DB.
- **Hotel theo phòng-đêm:** room type có capacity, `pending` cũng giữ chỗ; hủy/đổi trạng thái cập nhật bộ đếm bằng trigger.
- **Bệnh án:** revision chống ghi đè lỗi thời, tác giả từ actor; tạo bệnh án gắn lịch và hoàn tất lịch atomic.
- **Ảnh y tế:** object storage, metadata, URL ký có hạn, audit/tombstone/retention.
- **Messaging:** retry bằng delay queue và DLQ, queue thu hồi riêng, confirm trước ACK khi chuyển tiếp.
- **Tổ chức Core và architecture checks:** cô lập legacy, kiểm import/ownership, nguồn route và lời gọi service.

Các quyết định ở [danh mục ADR](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/07-adr-index.md) có trạng thái khác nhau. ACCEPTED, DEFERRED và mã thử nghiệm không thể dùng thay thế nhau.

## 8. Đo bridge cho thấy giới hạn của lập luận tách service

Bridge so bản monolith M với các snapshot H0/H1/H3 trên cùng môi trường đo. Các snapshot H có nhiều tính năng mới hơn M, nên tỷ lệ H/M **gộp cả giá của tính năng mới và kiến trúc**, chưa đo được riêng giá tách service.

Trong study VM v2 ngày 12/11, nhân Core có lợi ở tải 800 user; nhân Clinic không có lợi như kỳ vọng. Toàn bộ tải đó vẫn dưới ngưỡng p95 đọc đã chốt, chưa tìm ra điểm gãy trong study ấy. Không lấy CPU/request rồi ngoại suy thẳng thành số người dùng tối đa.

ADR-P14 giữ ba service vì ranh giới dữ liệu, cô lập một số dependency và mục tiêu đồ án; không giữ vì đã chứng minh nó nhanh hơn monolith. Core vẫn là dependency chung cho quyền. Đây là câu trả lời đắt giá hơn khẩu hiệu “microservices scale tốt”. [ADR-P14](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p14-keep-service-split.md).

Lưu ý ký hiệu: **H là mốc bàn giao** trong kế hoạch; **H0/H1/H3 là tên snapshot** trong bridge. Q0–Q6, D0–D5 là các lộ trình CQRS khác; mã ADR-P10/P16 là số quyết định, không phải chặng P0–P7.

## 9. Cuối tháng 11 đến 02/12 là đưa bài toán thật vào demo

### 9.1. VM và tải dồn

Dự án triển khai một VM Compose, nhiều replica Core/Clinic sau Nginx, TLS, giám sát và backup. Các kịch bản tải dồn lấy dạng nghiệp vụ Tết và tiêm phòng: nhiều người cùng tranh một lượng chỗ hữu hạn, sau tải phải đối soát API với DB.

Một lỗi vận hành đáng nhớ là thiếu keepalive khiến gateway tạo quá nhiều kết nối mới và xuất hiện 502. Sửa routing/kết nối rồi mới diễn giải số đo ứng dụng. Đây là ví dụ benchmark giúp tìm lỗi wiring thay vì chỉ tạo bảng req/s. [ADR-P16](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md).

### 9.2. Đa chi nhánh làm bài toán quyền và capacity khó hơn

Core giữ chi nhánh và phân công; booking/invoice mang `branchId`. Capacity được tính theo chi nhánh, nhưng pet và bác sĩ vẫn không được chồng lịch trên toàn chuỗi. Dropdown chi nhánh chỉ là cách nhập bộ lọc; server mới quyết định scope.

Đợt 01/12 sửa thêm race giữa admin đổi capacity và booking đang tạo slot/phòng-đêm mới. Khóa dòng chưa thấy một dòng chưa commit, nên cần shared/exclusive advisory lock theo chi nhánh và nhóm tài nguyên. Đây là điểm nên học kỹ vì nó thể hiện vì sao một giải pháp đúng cho “hai booking” chưa đủ cho “booking và đổi cấu hình”. [Hành vi đa chi nhánh](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/11-application-behavior.md).

### 9.3. Thanh toán và tiếp nhận khách tại quầy

Khách tại quầy có thể được tạo hồ sơ trước khi có tài khoản đăng nhập. Kích hoạt phải đặt mật khẩu trên cùng ID owner, không tạo hồ sơ mới và làm đứt liên kết thú cưng/hóa đơn. Token kích hoạt dùng một lần, có hạn, DB giữ hash.

VNPay sandbox là tùy chọn. Browser Return chỉ cung cấp thông tin; IPN/đối soát hợp lệ mới cập nhật trạng thái thanh toán. Checkout hiện tại đã có đường ghi lịch sử xác nhận VNPay bằng actor hệ thống; không bê finding thiếu lịch sử trong audit cũ thành hiện trạng. [README nghiệp vụ hiện hành](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/README.md), [PaymentsService](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/payments.ts), [PaymentRepository](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/paymentRepository.ts).

### 9.4. Ngày 02/12 đo trực tiếp nút nghẽn Core

A/B routing cho thấy bỏ chặng proxy Core có lợi vừa phải, nhưng Clinic vẫn gọi Core kiểm quyền mỗi request. Vì vậy thêm Clinic không tự giải quyết nút nghẽn. Prototype P18 thử cho Clinic tự quyết GET từ bản sao directory có thời hạn và đo cửa sổ thu hồi; prototype chưa gộp vào main và không được bật như tính năng demo chính. Chương 03 phân tích số đo và đánh đổi bảo mật cụ thể.

## 10. Kể toàn bộ hành trình trong hai phút

“Ban đầu dự án có frontend, backend và DB để chạy các nghiệp vụ thú cưng. Nhóm phân tầng, sửa quyền, validation và cách tải danh sách trước. Sau đó tách Core, Clinic và Notification theo ownership, có DB riêng. Việc tách làm mất transaction chung, nên phải bổ sung outbox/inbox, billing operation và reservation, đồng thời UI hiểu kết quả pending. Nhóm thử projection CQRS, đo không thấy lợi ích đủ nên gỡ nó khỏi main, giữ đọc nguồn. Các vòng sau chuẩn hóa lifecycle, sức chứa và quyền đa chi nhánh, triển khai VM, đo tải dồn và đối soát. Số đo cho thấy Core còn là điểm phụ thuộc do kiểm quyền đồng bộ; nhóm giữ giới hạn này rõ ràng và thử phương án local-read ở nhánh riêng. Giá trị của dự án là giải thích và kiểm chứng được tính đúng cùng đánh đổi, chứ không chỉ có nhiều service.”

Khi nói về đóng góp của mình, nối câu chuyện với commit, ADR, proof và phép đo cụ thể ở chương phân công. Có thể nhận trách nhiệm tích hợp hoặc quyết định thiết kế khi có căn cứ; không biến kế hoạch bàn giao thành bằng chứng người khác đã triển khai hay kiểm chứng độc lập.
