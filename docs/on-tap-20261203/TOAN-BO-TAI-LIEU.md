# Bộ ôn bảo vệ Pet Healthcare

Bản ghép từ các chương 00–09; xem [mục lục và phiếu cá nhân](README.md).

# Phân công ôn bảo vệ

Phân công ngày 03/12/2026: **Keng / luongkien25** phụ trách kiến trúc, Core và tích hợp; **Nguyenquanghong** phụ trách thanh toán và trải nghiệm thu ngân; **copilothero002-ops** chỉ nhận phần kiểm thử khi tham gia trở lại. Keng và Hồng chủ động chuẩn bị đủ nội dung và demo chính.

Đây là phân công học và kiểm chứng. Khi trình bày đóng góp, mỗi người nói rõ phần trực tiếp thực hiện và phần phối hợp.

## Phần chung

Tất cả đọc [01 Hành trình phát triển](01-hanh-trinh-phat-trien.md) và hiểu luồng đặt lịch → khám → hóa đơn → thanh toán → thông báo. Phải chỉ được dữ liệu nào thuộc Core, Clinic, Notification; ai được xem dữ liệu; vì sao thông báo có thể đến muộn; vì sao timeout chưa xác nhận nghiệp vụ thất bại.

## Phần riêng và kết quả cần chuẩn bị

| Người | Nội dung học sâu | Tài liệu | Kết quả cần chuẩn bị |
| --- | --- | --- | --- |
| Keng / luongkien25 | Ranh giới service; billing Core–Clinic; booking/capacity và đồng thời; quyền; outbox/inbox; CQRS và scale | Chương 02–05, 06 mục 1/4/5/11, 07 câu K1–K12; [phiếu Keng](phan-theo-thanh-vien/KENG.md) | Sơ đồ ba service/DB; một race chỗ cuối; một lỗi billing giữa chừng và đường phục hồi; giải thích quyết định CQRS cùng giới hạn số đo |
| Nguyenquanghong | Invoice/attempt; start, Return, IPN, query; confirm; cash conflict/review; receipt và lỗi đối soát trên UI | Chương 04 mục 6, 06 mục 6–7, 02 phần payment, 07 câu H1–H6; [phiếu Hồng](phan-theo-thanh-vien/NGUYENQUANGHONG.md) | Trình bày luồng 5 phút; bảng Return chưa IPN, sai tiền/chữ ký, IPN lặp, cash conflict, tắt start, lỗi reconcile; demo hoặc fixture ghi rõ phạm vi |
| copilothero002-ops, khi quay lại | Hiểu expected result của booking, revision, quyền/branch, UI, bệnh án và payment để kiểm thử | Chương 05 mục 1–3/8–10, 06 mục 1–5/9–10, 07 câu C1–C6; [phiếu kiểm thử](phan-theo-thanh-vien/COPILOT.md) | Bảng test có điều kiện, bước, expected/actual, bằng chứng; báo SHA, môi trường, lệnh, PASS/FAIL/SKIP khi chạy thật |

## Cách học và báo tiến độ

1. Đọc phần chung, sau đó đọc phiếu cá nhân và chương được giao.
2. Mở mã nguồn của luồng chính; giải thích ai gọi, nhận gì, biến quan trọng, gọi tiếp ai, ghi gì, lỗi ở giữa thì sao.
3. Tự trình bày 3–5 phút và trả lời tình huống gửi lặp, đồng thời hoặc lỗi giữa chừng thuộc phần mình.
4. Báo tiến độ trong issue cá nhân: đã học phần nào, link bản tóm tắt/demo/kết quả test, câu nào còn vướng. Chỉ tick khi đã tự thực hiện hoặc giải thích được.
5. Keng và Hồng hỏi chéo, diễn tập luồng nối Clinic → invoice → payment. Phiếu kiểm thử chờ copilot quay lại; không dùng việc đó làm điều kiện để chốt demo chính.

## Diễn tập 15 phút đề xuất

| Thời lượng | Người | Nội dung |
| --- | --- | --- |
| 0–2 phút | Keng | Bài toán và ranh giới hệ thống |
| 2–6 phút | Keng | Race capacity và billing sau crash, mở hàm/biến chính |
| 6–8 phút | Keng | Quyết định CQRS, coupling và giới hạn scale |
| 8–12 phút | Hồng | Luồng payment, Return/IPN, lặp/xung đột, receipt |
| 12–15 phút | Keng và Hồng | Demo nối luồng và trả lời câu hỏi |

Đọc [nguồn và giới hạn](09-kiem-dinh-va-nguon.md) trước khi đưa số liệu vào slide. Thời lượng này là gợi ý diễn tập; hạn hoàn thành sẽ được nhóm chốt trong issue.


---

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


---

# Các bài toán và quyết định thiết kế Pet Healthcare

Đây là phần nên học sâu để giải thích giá trị kỹ thuật của dự án. Với mỗi bài toán, hãy trả lời theo thứ tự: **điều gì phải luôn đúng → tình huống làm nó sai → cơ chế bảo vệ → giới hạn còn lại**. Các ví dụ ở chương này là giả định minh họa, không phải dữ liệu khách hàng hoặc kết quả benchmark.

## 1. Hai người cùng đặt chỗ cuối cùng

### Tình huống sai của cách kiểm tra đơn giản

Giả sử slot 09:00 còn một chỗ. Request A và B đều đọc `remaining = 1`; cả hai qua `if (remaining > 0)` rồi insert. Một biến trong Node hoặc nút disabled trên UI không đồng bộ được hai process, hai tab hay hai replica.

Một transaction cũng chưa tự giải quyết mọi race nếu chỉ đọc rồi ghi mà không có mức cô lập, khóa hoặc constraint phù hợp. Cần đặt bất biến tại nơi mọi đường ghi đều đi qua: PostgreSQL.

### Cách giải cho lịch khám và Spa

Lịch có thời lượng và nhóm tài nguyên. Các khoảng được chia thành slot 30 phút. Một lịch Spa 90 phút chiếm ba slot; số chỗ còn của lượt là giá trị nhỏ nhất trên các slot nó chiếm. Khám và Spa cùng bị kiểm chồng thời gian của pet; bác sĩ có lịch gắn `doctorId` cũng không được chồng giờ.

Trigger DB duy trì:

- `appointment_slot_usage`: số đã đặt và capacity của từng chi nhánh/nhóm/slot, có CHECK không vượt capacity.
- `appointment_pet_slots`: khóa theo pet/slot, ngăn cùng pet chồng dịch vụ.
- `appointment_doctor_slots`: khóa theo bác sĩ/slot, ngăn bác sĩ trùng giờ.

Khi hai transaction cùng tăng dòng slot, khóa dòng buộc việc cập nhật tuần tự; CHECK chặn transaction vượt chỗ. Lỗi được đổi thành conflict nghiệp vụ để UI yêu cầu chọn lại. Đặt nhiều replica không làm mất chốt này vì tất cả cùng dùng DB của Clinic. [Thiết kế P10](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p10-resource-scheduling.md), [migration scheduling](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/prisma/migrations/20261024000100_appointment_scheduling/migration.sql).

### Vì sao vẫn cần availability?

Availability giúp người dùng chọn một khung hợp lý; nó là ảnh chụp tại lúc đọc. Trong thời gian người dùng xem form, người khác có thể lấy chỗ. Do đó availability không giữ chỗ và không thay việc kiểm tại lần ghi.

Ở checkout hiện tại, owner tạo/đổi lịch chỉ được chọn thời điểm chưa bắt đầu. Staff/admin vẫn có thể ghi nhận walk-in vào giờ trước đó trong cùng ngày. Việc kiểm giờ nằm trong ca sử dụng, để replay một yêu cầu đã commit sau giờ hẹn vẫn trả kết quả cũ. Không coi ghi chú “hôm nay vẫn nhận giờ đã qua” của ADR P10 tháng 10 là hành vi giống nhau cho mọi vai trò hiện nay. [AppointmentService](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/appointments.ts).

**Câu bảo vệ:** “Tại sao không dùng lock trong Node?” — Vì lock trong một process không bảo vệ replica khác và không bảo vệ đường ghi trực tiếp DB. DB giữ bất biến; service cung cấp lỗi dễ hiểu và kiểm đầu vào sớm.

## 2. Hotel phải tính theo từng đêm, không chỉ đếm booking

Giả sử loại phòng VIP có hai chỗ. Booking A ở từ 29/01 đến 01/02, B từ 31/01 đến 02/02. Chúng tranh cùng đêm 31/01 dù ngày nhận/trả khác nhau. Đếm tổng số booking hoặc chỉ kiểm đúng ngày check-in đều sai.

Dự án tính khoảng lưu trú **nửa mở** `[check_in, check_out)`: ngày trả không chiếm thêm một đêm. Bảng `hotel_room_nights` có khóa chi nhánh/loại phòng/đêm và bộ đếm `booked`, `capacity`; CHECK giữ `0 ≤ booked ≤ capacity`. Booking `pending`, `confirmed`, `in_stay` giữ chỗ. Trigger cập nhật cả lúc tạo, hủy, đổi trạng thái hoặc hoàn tác.

Một pet không được có hai lưu trú active chồng ngày; đây là ràng buộc khác với capacity của loại phòng. Cả hai cần tồn tại: còn phòng không có nghĩa pet được đặt hai nơi cùng đêm. [ADR-AQ10](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-aq10-hotel-capacity.md), [constraint lưu trú](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/prisma/migrations/20261022000100_hotel_stay_exclusion/migration.sql).

Pending giữ chỗ giúp lời hứa “đã nhận yêu cầu” có ý nghĩa, nhưng có nguy cơ chiếm phòng lâu. Mã hiện tại có chính sách hết hạn: sớm hơn giữa **48 giờ sau lúc yêu cầu** và **12:00 giờ Việt Nam ngày check-in**. Job còn phải chạy để áp dụng chuyển trạng thái; chỉ tính thời điểm hết hạn chưa tự giải phóng dòng DB. Policy này cũng khiến yêu cầu same-day sau trưa cần được giải thích cẩn thận, không âm thầm đổi thành một luật khác khi ôn. [Policy hết hạn](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/domain/hotelPendingExpiry.ts), [store xử lý](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/hotelPendingExpiryStore.ts).

**Câu bảo vệ:** “Tại sao không có số phòng cụ thể?” — Sản phẩm đang quản lý inventory theo loại phòng/đêm. Gán số phòng là yêu cầu khác; cần model và luồng xếp phòng nếu cơ sở thực tế cần.

## 3. Race giữa đặt chỗ và admin đổi sức chứa

Đây là bài toán nâng cao đáng ưu tiên cho Keng vì nó giải thích giới hạn của lời nói “đã dùng transaction và row lock”.

Giả sử capacity đang là 10, một đêm tương lai chưa có dòng usage:

1. Booking A đọc capacity 10, tạo dòng đêm mới nhưng chưa commit.
2. Admin B đổi capacity thành 5 và cập nhật các dòng đêm đang nhìn thấy.
3. B không nhìn thấy dòng chưa commit của A; B trả thành công.
4. A commit với dòng đêm vẫn mang capacity 10. Hệ thống có cấu hình 5 nhưng đêm ấy có thể tiếp tục nhận theo 10.

CHECK `booked ≤ capacity` vẫn đúng trên dòng cũ, nên riêng CHECK không bắt được sự lệch cấu hình này. Khóa các dòng đã có cũng không khóa được dòng chưa hiện hữu.

### Shared/exclusive advisory lock giải quyết gì?

Booking lấy **shared advisory transaction lock** theo chi nhánh và nhóm tài nguyên trước khi tạo/cập nhật usage. Admin đổi capacity lấy **exclusive lock** trên cùng khóa:

- Nhiều booking cùng nhóm cùng được giữ shared lock; khóa này không buộc chúng xếp hàng với nhau.
- Admin chờ booking đang chạy commit/rollback rồi mới đổi; khi đó usage đã hiện ra để cập nhật.
- Booking đến sau phải chờ admin, sau đó đọc capacity mới.
- Row lock và CHECK tiếp tục bảo vệ bộ đếm khi nhiều booking tranh cùng slot/đêm.

Clinic dùng namespace khóa `740001`; hotel dùng `740002`. Đây là hai miền khóa khác nhau. Các row usage được khóa theo thứ tự ổn định để giảm nguy cơ hai transaction lấy cùng tài nguyên theo thứ tự ngược nhau. [Migration Clinic 01/12](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/prisma/migrations/20261201000200_slot_usage_index_and_capacity_lock/migration.sql), [migration Hotel 01/12](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/prisma/migrations/20261201000300_hotel_capacity_change_lock/migration.sql), [HotelCapacityRepository.set](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/hotelCapacityRepository.ts).

**Câu bảo vệ:** “Advisory lock có thay row lock không?” — Không. Advisory lock phối hợp giữa hai loại công việc: booking và đổi cấu hình. Row lock bảo vệ các bộ đếm thật; CHECK giữ bất biến khi ghi. Mỗi lớp giải quyết một race khác.

## 4. Mất response nhưng server có thể đã ghi

Lan bấm đặt lịch, server commit rồi mạng đứt trước response. Nếu UI gọi lại bằng key mới, có thể tạo ý định mới. Nếu UI kết luận thất bại và cho đặt lại ngay, người dùng càng khó biết lịch nào đã tồn tại.

**Idempotency** là khả năng gọi lại cùng ý định mà không nhân đôi tác dụng. Clinic lưu khóa theo `(actorId, operationType, key)`, hash nội dung đã canonicalize, resource ID và response. Dedup record và nghiệp vụ nằm trong cùng transaction:

- Chưa có key: thực hiện write rồi lưu response.
- Cùng key/cùng nội dung: trả response đã lưu.
- Cùng key/khác nội dung: trả 409 vì không còn là cùng ý định.
- Write lỗi và rollback: record dedup cũng rollback, không để lại kết quả thành công giả.

Hai request dùng **hai key khác nhau** vẫn có thể cùng nhắm một chỗ. Vì vậy dedup không thay constraint capacity, unique invoice hay revision. [Dedup Clinic](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/persistence/dedup.ts).

| Lớp chống lặp | Khóa nhận diện | Bảo vệ trước điều gì? |
| --- | --- | --- |
| HTTP idempotency | Actor/operation/request key | Client gửi lại ý định do mất response hoặc retry |
| Inbox consumer | Consumer/eventId | Broker giao lại cùng event |
| Constraint nghiệp vụ | Pet-slot, invoice-source, capacity… | Hai ý định khác key vẫn vi phạm cùng bất biến |
| Billing operation | Actor/key + trạng thái saga | Gửi lại và khôi phục một operation nhiều bước |

Hotel, Notification manual send và saga có contract idempotency khác nhau vì vị trí transaction và cách biểu diễn kết quả khác. Gom tất cả vào một middleware có thể che mất chính những khác biệt cần bảo vệ. [ADR idempotency](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-idempotency-mechanisms.md).

**Câu bảo vệ:** “Timeout có nên báo thất bại và tạo mới?” — Timeout chỉ nói bên gọi chưa nhận kết quả trong thời gian cho phép. Phải tra operation hoặc retry cùng key tùy contract, rồi mới cho người dùng quyết định bước tiếp.

## 5. Revision giải quyết ghi đè lỗi thời, lifecycle giải quyết bước chuyển sai

Nhân viên A và B đều mở revision 7. B xác nhận lịch và tạo revision 8. A gửi thao tác từ dữ liệu cũ. Nếu chỉ update theo ID, A có thể đè lên điều B vừa làm.

Client gửi `expectedRevision`; trong transaction, server khóa/kiểm hàng hiện hành, chỉ nhận thao tác khi revision khớp rồi tăng phiên bản và ghi lịch sử. Sai revision trả conflict để tải lại. Revision không phải token quyền và không phải số lần retry.

Ngay cả revision đúng vẫn không cho phép mọi bước. Lifecycle dạng bảng mô tả từ trạng thái nào sang đâu, vai trò nào có quyền và guard nào phải kiểm. `allowedActions` cho UI biết những action theo trạng thái/vai trò; guard theo dữ liệu như đã có hóa đơn, bệnh án hoặc care note vẫn kiểm ở server trong transaction. Vì vậy có nút action không đảm bảo thao tác chắc chắn thành công. [Lifecycle contract](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/contracts/src/bookingLifecycle.ts), [Clinic lifecycle](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/bookingLifecycle.ts), [ADR-P01](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p01-booking-lifecycle.md).

**Câu bảo vệ:** “Tại sao vừa cần revision vừa cần khóa?” — Revision phát hiện ý định dựa trên dữ liệu cũ của client; khóa bảo vệ thời điểm kiểm và ghi khi các transaction cạnh tranh. Chúng giải quyết hai góc khác nhau của cùng thao tác.

## 6. Bệnh án không được thành công một nửa

Khi bác sĩ lưu bệnh án liên kết lịch, lịch có thể phải chuyển sang hoàn tất. Nếu tạo record và hoàn tất lịch bằng hai transaction rời, record thành công nhưng bước sau lỗi sẽ để dữ liệu không khớp.

Clinic giữ hai thao tác trong Unit of Work: kiểm pet/owner/lịch liên quan và reservation, tạo record, hoàn tất lịch, tạo outbox notification, rồi commit. Lỗi bất kỳ trước commit làm rollback tất cả. Tạo record và complete cùng nằm ở Clinic là lý do ranh giới service này có giá trị.

Tác giả lấy từ actor đã xác thực. Doctor ký với danh tính của mình; admin có quyền chọn bác sĩ chịu trách nhiệm theo quy tắc. Không tin `doctorName` do form tự gõ. Khi sửa record, quan hệ pet/owner/appointment cố định; client gửi giá trị khác hoặc null để gỡ liên kết bị từ chối. Revision còn bảo vệ việc sửa nội dung. [MedicalRecordsService](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/medicalRecords.ts), [MedicalRepository](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/persistence/medicalRepository.ts), [ADR-P02/P11](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p02-p11-medical-record.md).

Bệnh án được chia sẻ theo nghiệp vụ toàn chuỗi không có nghĩa mọi appointment liên quan được chia sẻ giống vậy. Một actor có thể đọc record nhưng vẫn không được hoàn tất lịch nằm ngoài chi nhánh được cấp. Phải phân biệt quyền trên record và quyền trên tài nguyên bị thay đổi gián tiếp.

## 7. Nghiệp vụ đã commit nhưng broker đang dừng

Nếu gọi broker ngay trong handler rồi ghi DB, có thể gửi thông báo cho lịch chưa được lưu. Nếu ghi DB trước rồi publish mà process crash ở giữa, lịch tồn tại nhưng không còn ai biết phải gửi event. Đây là **dual write**: hai hệ thống không cùng một transaction.

### Outbox giữ ý định phát cùng nghiệp vụ

Trong transaction DB của service, ghi nghiệp vụ và một OutboxEvent. Sau commit, relay claim batch bằng lease, publish persistent/mandatory, đợi confirm, rồi mới đánh dấu đã publish. Broker lỗi thì event còn trong DB để retry.

Crash sau broker confirm nhưng trước cập nhật outbox có thể tạo delivery lặp. Do đó thiết kế là **at-least-once**, không phải exactly-once. Lease và `SKIP LOCKED` giúp nhiều relay chia việc; chúng không xóa cửa sổ giao lặp.

### Inbox giữ effect cùng dấu đã xử lý

Consumer ghi inbox unique `(consumer,eventId)` và tác dụng nghiệp vụ cùng transaction, rồi ACK sau commit. Giao lại cùng event gặp inbox và không áp dụng thêm. Nếu transaction rollback, inbox cũng rollback và event còn có thể được thử lại.

```mermaid
flowchart LR
    A[Nghiệp vụ và outbox cùng commit] --> B[Relay publish và chờ confirm]
    B --> C[Broker có thể giao lặp]
    C --> D[Inbox và effect cùng commit]
    D --> E[ACK]
```

[Runtime flow](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/05-runtime-flows.md), [relay](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/messaging/src/relay.ts), [consumer](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/messaging/src/consumer.ts), [Clinic inbox](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/messaging/inbox.ts).

**Câu bảo vệ:** “Nếu DB commit xong nhưng ACK mất?” — Broker có thể giao lại; inbox đã commit sẽ chặn tác dụng trùng. Đó là lý do dấu đã xử lý và effect phải nằm trong cùng transaction.

## 8. Retry không được làm nghẽn toàn bộ hàng đợi

Nếu handler ngủ rồi retry khi đang giữ slot consumer duy nhất, một message lỗi làm message lành phía sau chờ. Nếu event thu hồi phiên đứng sau nhiều thông báo thường, quyền cũ có thể tồn tại lâu hơn dự kiến.

Dự án chuyển lỗi tạm thời sang delay queue với các bậc mặc định 1 giây, 5 giây, 30 giây, 2 phút, 10 phút; hết bậc vào DLQ. Lỗi vĩnh viễn vào DLQ ngay. Bản retry/DLQ phải publish-confirm rồi consumer mới ACK bản gốc. Nếu ACK trước, lỗi publish bản chuyển có thể làm mất message.

Queue thu hồi identity riêng giảm việc chờ sau backlog thông báo. Nhưng nó vẫn là bất đồng bộ và phụ thuộc broker/consumer; không được nói mọi service thu hồi tức thì. Message có thể đổi thứ tự, nên directory dùng `sourceVersion`, revocation giữ mốc tăng dần, billing kiểm terminal state. [ADR-P03](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p03-messaging-retry.md), [retry package](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/messaging/src/retry.ts).

DLQ là nơi cần điều tra và replay, không phải thùng rác để đạt “queue chính không lỗi”. Phải theo dõi backlog, tuổi event, retry và DLQ. Không có mất event trong một proof không đủ chứng minh mọi kịch bản mất broker hay restore backup đều an toàn.

## 9. Hóa đơn appointment trải qua hai database

Core sở hữu invoice và tiền; Clinic sở hữu appointment. Core không được đọc bảng appointment bằng một Prisma client trỏ vào DB Clinic. Nhưng khi chốt hóa đơn, appointment phải đủ điều kiện và không được undo trong lúc thu ngân dựa vào trạng thái đó.

### Luồng prepare–commit–finalize

1. Core lưu BillingOperation `PREPARING`, gắn idempotency và nội dung yêu cầu.
2. Core gọi Clinic prepare bằng credential nội bộ và ngữ cảnh actor.
3. Clinic khóa appointment, kiểm revision/điều kiện, tạo reservation `HELD` cùng snapshot.
4. Core khóa operation; nếu vẫn `PREPARING`, commit invoice + operation `COMMITTED` + outbox trong một transaction Core.
5. Clinic nhận bằng chứng terminal qua event hoặc đường finalize và chuyển reservation thành `INVOICED`.

Nếu không thể hoàn thành thì operation đi `ABORTED`; reservation chỉ được `RELEASED` khi có bằng chứng Core đã abort bền vững. Operation terminal không quay lại PREPARING. [Luồng billing](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/05-runtime-flows.md), [operation state](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/domain/billing/operation.ts), [Clinic billing API](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/http/billingApi.ts).

### Ba race phải giải thích được

| Race | Điều nguy hiểm | Chốt bảo vệ |
| --- | --- | --- |
| Prepare cùng undo lịch | Undo làm nguồn mất điều kiện trong khi Core chuẩn bị invoice | Reservation và undo dùng khóa/guard trên cùng appointment |
| Commit cùng abort | Một bên tuyên bố hủy nhưng bên kia vẫn tạo invoice | Cùng khóa operation; chỉ một terminal state thắng |
| Core đã commit nhưng response mất | Caller nghĩ chưa có invoice và tạo lại | Operation bền vững, unique nguồn invoice và retry cùng key |

Clinic không được release chỉ vì timeout, 404 hoặc “đã chờ lâu”. Có thể Core đã commit mà mạng đang đứt. Release sai lúc đó cho phép undo dù hóa đơn đã có. Đây là phần cốt lõi của an toàn saga.

Reconciler có lease/backoff để tiếp tục operation sau crash. HTTP 202 kèm operationId nghĩa là **đang xử lý**; UI tra kết quả. 201 invoice và “reload danh sách lỗi” là hai trạng thái khác nhau, không được hiện cùng một nút “tạo lại”. [Runbook billing](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/deploy/phase2/billing-runtime.md).

**Câu bảo vệ:** “Đây có phải distributed SQL transaction không?” — Không có transaction ACID bao trùm hai DB. Mỗi service commit cục bộ; protocol reservation, terminal evidence và reconciler giữ các bất biến qua nhiều bước.

## 10. Thu tiền không đồng nghĩa tin trang redirect của trình duyệt

Trang browser Return có thể đóng, refresh hoặc bị người dùng tự tạo URL. Trong source, Return chỉ xác minh để cung cấp thông tin; nó không đổi invoice thành paid. IPN/đối soát phải kiểm chữ ký/merchant, reference và số tiền, rồi confirm tại DB.

`PaymentRepository.confirm` khóa invoice trước khi quyết định. Nó kiểm amount, trạng thái attempt và invoice; kết quả đã terminal được trả lại idempotent. Nếu success tới khi invoice đã có trạng thái khác hoặc attempt đã failed, hệ thống đưa attempt về `review` để đối soát thay vì ghi đè một biên nhận đã có. Không đồng nghĩa hệ thống tự hoàn tiền.

Checkout hiện tại còn ghi PaymentEvent với actor `system:vnpay` trong transaction xác nhận, để lịch sử phản ánh nguồn gateway. Thời điểm hệ thống ghi nhận không phải thời điểm ngân hàng thu tiền. Cờ ngừng mở thanh toán mới được tách khỏi khả năng xử lý kết quả của attempt cũ còn cần đối soát, miễn cấu hình verify vẫn hợp lệ. [PaymentsService](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/payments.ts), [PaymentRepository](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/paymentRepository.ts), [VNPay adapter](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/security/vnpay.ts).

VietQR là thông tin hỗ trợ chuyển khoản, không phải bằng chứng đã nhận tiền. Chủ nuôi báo đã chuyển chỉ tạo yêu cầu đối chiếu; thu ngân xác nhận sau kiểm thực nhận. Hotel chỉ checkout theo điều kiện invoice cuối đã paid. Phần này nên để thành viên đã trực tiếp làm VNPay trình bày sâu; Keng cần nắm chỗ nó nối vào billing và khóa invoice.

## 11. Có JWT đúng chữ ký vẫn chưa đủ quyền

Chữ ký hợp lệ chứng minh token do bên ký phát hành và nội dung chưa bị sửa. Nó không chứng minh tài khoản còn tồn tại, role chưa đổi, mật khẩu chưa đổi hoặc người dùng còn được phân chi nhánh cũ.

Core đọc tài khoản hiện hành ở `currentAccount`; Clinic hỏi Core directory để xác nhận quyền nguồn. Core không khả dụng khiến thao tác Clinic cần quyền trả 503 thay vì dùng dữ liệu quyền không xác nhận được. Đây là fail-closed và cũng là một dependency hiệu năng/khả dụng đã biết.

Notification giữ mốc thu hồi từ event; token có credential version `pwc` thì so mốc millisecond, token cũ dùng `iat`. Nó không tự query DB Core. Queue identity riêng giảm chờ backlog nhưng không xóa độ trễ sự kiện. [Core currentAccount](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/middleware/currentAccount.ts), [Notification sessions](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/notification/src/sessions.ts).

### Quyền đa chi nhánh

Role quyết định loại hành động; ownership và branch scope quyết định dòng dữ liệu. Admin toàn chuỗi, owner theo dữ liệu của mình; staff/doctor có danh sách phân công thì bị giới hạn vào danh sách đó. Trong contract hiện tại, staff/doctor **không có danh sách giới hạn** có scope toàn chuỗi; đừng nhầm mảng rỗng thành “không được chi nhánh nào”.

Query `branchId` chỉ thu hẹp phạm vi có sẵn. Một người được A không thể truyền `branchId=B` để mở quyền B. List có thể trả rỗng khi filter ngoài scope; chi tiết có thể dùng 404 để tránh tiết lộ tài nguyên. `related`, total, counts và mutation cũng cần cùng giới hạn thích hợp. [Core branchScope](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/domain/branchScope.ts), [hành vi chi nhánh](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/11-application-behavior.md).

Notification không có bảng phân công, nên Core ký proof branch scope RS256 sống 30 giây, gắn user/mục đích. Proxy tạo proof từ actor hiện hành, không tin header client gửi. Notification kiểm proof trước thao tác inbox staff/doctor; thiếu/sai trả 403. Vì vậy đổi route trực tiếp tới Notification không chỉ là đổi Nginx để nhanh hơn. [Core scope header](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/composition/notificationScope.ts), [Notification branch scope](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/notification/src/branchScope.ts).

**Câu bảo vệ:** “Lấy quyền từ JWT cho nhanh có được không?” — Cần chấp nhận rõ cửa sổ quyền cũ và cơ chế thu hồi. Runtime hiện tại chọn kiểm nguồn cho Clinic. Prototype local-read là một đánh đổi khác, chưa merge; không được trình bày như cache an toàn tuyệt đối.

## 12. Ảnh y tế nằm ngoài DB nhưng vẫn phải kiểm quyền

Nhúng base64 trong mọi danh sách tăng payload, bộ nhớ và chi phí DB. Claim Check lưu object trong bucket, DB giữ metadata/storage key; khi có quyền, Clinic cấp URL ký có thời hạn. Valet Key giới hạn quyền tải và thời gian thay vì trao credential bucket cho trình duyệt.

Object storage và DB không cùng SQL transaction. Nếu upload thành công nhưng metadata rollback, có thể có orphan; cần cleanup. Khi xóa ảnh, tombstone chặn xuất hiện trong list và chặn cấp URL mới; mặc định giữ 30 ngày để restore rồi purge. Restore và purge dùng chung row lock để ảnh vừa khôi phục không bị worker xóa mất.

URL đã ký là bearer: ai giữ URL còn hạn có thể tải. Xóa ảnh hay đổi mật khẩu không tự thu hồi ngay một URL đã phát. `BLOB_URL_TTL_SECONDS` mặc định 300 giây, cấu hình cho phép 30–900 giây; không nhầm mặc định 5 phút thành trần cố định cho mọi môi trường. Không log URL hoặc coi nó là dữ liệu vô hại. [Cấu hình deployment](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/06-deployment.md), [ADR retention](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-aq09-image-retention.md).

## 13. Bảng chốt để ôn và chọn người trả lời

| Nhóm vấn đề | Câu hỏi kiểm tra hiểu thật | Điểm chính phải nói |
| --- | --- | --- |
| Đồng thời | Hai process cùng tranh một chỗ thì ai quyết? | DB constraint/lock; availability chỉ gợi ý |
| Capacity đổi | Vì sao row lock chưa đủ? | Dòng mới chưa nhìn thấy; shared/exclusive phối hợp với đổi cấu hình |
| Retry | Timeout có chứng minh chưa ghi không? | Không; key/operation giúp xác định lại kết quả |
| Lifecycle | Có allowedActions rồi sao vẫn 409? | Action theo role/status; guard dữ liệu kiểm trong transaction |
| Messaging | Outbox có exactly-once không? | At-least-once; inbox+effect atomic chặn tác dụng trùng |
| Billing | Tại sao reservation không tự timeout-release? | Core có thể đã commit; cần terminal evidence |
| Quyền | JWT đúng chữ ký có đủ không? | Cần tài khoản/quyền/scope hiện hành và revocation |
| Thanh toán | Return URL có được ghi paid không? | Không; IPN/đối soát được xác minh và khóa invoice |
| Ảnh | Xóa ảnh có thu hồi URL ngay không? | Không; URL còn hiệu lực tới hạn, tombstone chặn URL mới |

Keng nên ưu tiên các câu nối nhiều miền: transaction mất đi sau tách, reservation chống undo, shared/exclusive lock, các lớp idempotency, quyền hiện hành và cái giá đồng bộ. Các thành viên khác có thể học sâu một luồng triển khai và làm người trình diễn chính; cả nhóm vẫn cần trả lời được bảng chốt này.


---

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


---

# Hiểu hàm Core và tích hợp các service

Đây là phần Keng cần đọc kỹ nhất: một request đi qua những lớp nào, quyền đến từ đâu, hai database phối hợp lập hóa đơn ra sao, và worker xử lý sự cố thế nào. Điểm có giá trị khi bảo vệ là nối được **quy tắc nghiệp vụ → hàm thực hiện → ràng buộc dữ liệu → cách phục hồi**.

## 1 Cách đọc chữ ký hàm trong dự án

`async` cho biết hàm trả một Promise và có thể chờ I/O. `await` chờ một kết quả, không tự tạo transaction. `actor` là người đang thao tác; `input` là dữ liệu người dùng gửi, cần kiểm tra. `db` là client database của service; `tx` là client chỉ dùng trong một transaction. `deps`, `store`, `remote` là các khả năng được truyền vào hàm hoặc đối tượng để code nghiệp vụ không phải tự tạo Prisma hay HTTP client.

Khi thấy `return this.db.$transaction(async tx => ...)`, các thao tác DB bằng `tx` bên trong có thể commit hoặc rollback cùng nhau. Một lời gọi HTTP sang service khác không tự gia nhập transaction ấy. Đây là lý do chương này có operation, reservation và reconcile.

## 2 Hàm createCoreApp lắp ứng dụng như thế nào

Nguồn: [coreApp.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/composition/coreApp.ts), [coreRoutes.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/composition/coreRoutes.ts), [config.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/composition/config.ts).

`createCoreApp(db, config)` là nơi lắp Core API, không phải nơi viết một nghiệp vụ cụ thể. Nó tạo Express app, cài bảo vệ HTTP, runtime, middleware tài khoản, route tách service rồi mới ghép các miền Core.

| Biến hoặc lời gọi | Ý nghĩa cần nhớ |
| --- | --- |
| `db` | Prisma client của Core; không phải client DB Clinic |
| `config` | Cấu hình được truyền vào hoặc đọc từ môi trường |
| `settings` | Kết quả chuẩn hóa cấu hình Core |
| `runtime` | Runtime dùng để gắn các cơ chế vận hành nếu cấu hình yêu cầu |
| `clinical = servesClinical(settings)` | Quyết định có lắp nghiệp vụ lâm sàng legacy trong Core hay không |
| `app.locals.domains` | App của các miền được ghép phía sau các route split |

Luồng quan trọng là `applySecurity → runtime.install → /api currentAccount → mountSplitRoutes → domains → error handler`. Thứ tự route ảnh hưởng request nào bị chặn hoặc được proxy trước. Khi đã cấu hình Clinic tách, không được kể rằng Core vẫn xử lý lịch bằng repository legacy rồi đồng bộ thêm sang Clinic.

Để đọc code, hỏi: “Hàm này **lắp** dependency hay **xử lý** nghiệp vụ?” Composition root chịu trách nhiệm lắp. Service nghiệp vụ sẽ nhận những dependency đã lắp đó.

## 3 Hàm currentAccount kiểm quyền hiện hành

Nguồn: [currentAccount.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/middleware/currentAccount.ts), [token.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/lib/token.ts), [branchScope.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/domain/branchScope.ts).

`currentAccount(db)` trả một Express middleware. Middleware bỏ qua các đường công khai được liệt kê, đọc Bearer token nếu có, xác minh chữ ký rồi lấy tài khoản **hiện tại** từ Core. Request thiếu token được chuyển tiếp để middleware bảo vệ route quyết định; không phải mọi request thiếu token đều bị từ chối ngay ở đây.

| Biến | Nghĩa |
| --- | --- |
| `header` | Giá trị `Authorization` của request |
| `actor` | `sub` và role đã lấy từ token được xác minh |
| `account` | ID, role, mốc đổi mật khẩu và branchIds đang lưu trong DB |
| `account.passwordChangedAt` | Phiên bản thời điểm đổi credential hiện hành |
| `req.auth` | Actor đã bổ sung scope chi nhánh từ tài khoản hiện tại |

Các nhánh xử lý: token sai trả 401; tài khoản không còn trả 401; role thay đổi trả 403; token thuộc credential cũ trả 401; nguồn tài khoản không đọc được trả 503. Khi hợp lệ, middleware đặt `req.auth` rồi gọi `next()`.

### Vì sao pwc có giá trị hơn chỉ iat

`AuthService.ownerLogin` và `adminLogin` đọc user có hash, xác minh mật khẩu rồi gọi `signToken(user.id, user.role, user.passwordChangedAt ?? null)`. Token được gắn `pwc` theo credential mà lần login ấy đã kiểm chứng. Nếu việc kiểm hash cũ đang chạy thì mật khẩu bị đổi, token ký sau đó vẫn mang `pwc` cũ và bị lần kiểm tài khoản tiếp theo từ chối.

`issuedBeforePasswordChange(token, passwordChangedAt)` so `pwc` theo mili giây khi có. Token cũ không có `pwc` dùng `iat` theo giây; cùng giây với lần đổi mật khẩu vẫn được chấp nhận theo quy tắc tương thích. Vì vậy không mô tả toàn bộ token lịch sử có độ chính xác thu hồi giống token mới.

**Tự kiểm:** nếu chỉ đọc lại account trước khi ký rồi đóng dấu thời gian mới, một cửa sổ đua vẫn có thể ký token cho mật khẩu vừa bị thay. Biến quan trọng là phiên bản credential **đã xác minh**, không chỉ thời điểm chữ ký được tạo.

## 4 Hàm serviceProxy chuyển tiếp request

Nguồn: [serviceProxy.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/gateway/serviceProxy.ts).

`serviceProxy(target, breaker)` trả HTTP handler dùng chung cho Clinic hoặc Notification. `target` mô tả đích được phép; mỗi đích có breaker riêng. Hàm nội bộ `send` thực hiện `fetch` có timeout.

| Biến | Vai trò |
| --- | --- |
| `target.origin` | Origin nội bộ của service đích |
| `target.prefixes` | Danh sách prefix API được proxy |
| `target.forwardRequestHeaders` | Các header client được phép đi tiếp |
| `actorHeaders` | Header Core tự suy ra từ request đã kiểm, ghi đè giá trị client |
| `url` | URL sau resolve từ `req.originalUrl` và origin |
| `response` | Phản hồi downstream để kiểm status, header và JSON |
| `retryAfter` | Khoảng chờ được gợi ý khi circuit đang mở |

Luồng gồm: resolve URL → kiểm prefix lần nữa → tạo `actorHeaders` → chạy `send` qua breaker → chuyển các response header được phép → xử lý 204 hoặc đọc JSON → trả status/body. Kiểm prefix **sau resolve** tránh đường dẫn biến đổi bằng dot segment thoát ra tài nguyên nội bộ.

Core tự lấy `req.ip` theo trust-proxy để viết `x-forwarded-for`; không chuyển nguyên header giả do client gửi. Nếu lỗi khi Core ký header quyền, trả 500 và không tính là lỗi downstream. Nếu upstream trả 502/503/504, proxy giữ nguyên câu trả lời đó, đồng thời breaker có thể tính lỗi. Khi breaker mở, handler trả 503 nhanh, có `Retry-After` và `X-Service-Degraded`. JSON không hợp lệ trả 502 với `DOWNSTREAM_INVALID_RESPONSE`.

`X-Service-Degraded` trên một phản hồi lỗi của downstream còn giúp bộ phân loại biết service đang chủ động giảm tải; tránh mở circuit cho mọi route của service chỉ vì một đường đang suy giảm có chủ đích. Lỗi 4xx nghiệp vụ không đồng nghĩa service chết.

## 5 Hàm CircuitBreaker.run giữ trạng thái ra sao

Nguồn: [circuitBreaker.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/runtime/src/circuitBreaker.ts).

`run(work, isFailure)` quyết định cho `work()` chạy hoặc từ chối ngay. Ba trạng thái: `closed` nhận bình thường; `open` từ chối trong thời gian chờ; `half-open` nhận một request thăm dò để xét phục hồi.

| Biến | Cần hiểu |
| --- | --- |
| `failures` | Số lỗi liên tiếp được phân loại là lỗi dependency |
| `openedAt`, `openMs` | Mốc mở circuit và khoảng chờ trước khi thử lại |
| `probing` | Chỉ cho một probe chạy tại một thời điểm trong half-open |
| `generation` | Thế hệ trạng thái, ngăn kết quả request cũ đảo quyết định mới |
| `probe` | Request này có phải request thăm dò hay không |
| `isFailure` | Hàm phân loại lỗi có được tính vào breaker hay không |

Nếu circuit còn trong thời gian mở, `run` ném `CircuitOpenError`. Hết thời gian, nó chuyển half-open. Probe thành công đóng circuit; probe thất bại mở lại. Kết quả request chỉ cập nhật trạng thái nếu `generation` khi nhận request vẫn khớp.

Ví dụ: request A chậm, request B đã khiến circuit mở; sau đó A thành công. Nếu không có `generation`, A có thể đóng circuit vừa mở do lỗi mới hơn. Đây là lý do một biến nhỏ lại quan trọng khi request chạy đồng thời. Breaker nằm trong process, không phải một khóa toàn cục chung cho mọi replica.

## 6 Nhìn toàn bộ luồng lập hóa đơn lịch khám

Nguồn chính: [appointmentInvoices.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/appointmentInvoices.ts), [appointmentBillingRepository.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/appointmentBillingRepository.ts), [runtimeBilling.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/persistence/runtimeBilling.ts).

```mermaid
sequenceDiagram
    participant U as Giao diện
    participant C as Core
    participant K as Clinic
    participant W as Worker hoặc event
    U->>C: POST invoice và Idempotency Key
    C->>C: begin lưu operation PREPARING
    C->>K: prepare nguồn theo revision
    K->>K: Khóa lịch và giữ reservation HELD
    K-->>C: Snapshot nguồn
    C->>C: Transaction invoice và COMMITTED và outbox
    C-->>U: Kết quả hoặc 202 pending
    W->>K: Bằng chứng COMMITTED hoặc ABORTED
    K->>K: INVOICED hoặc RELEASED
```

Một operation là hồ sơ bền về **yêu cầu lập hóa đơn**, khác một invoice là hồ sơ khoản phải thu. Reservation là khóa nghiệp vụ tại Clinic để nguồn không bị đổi trong lúc Core quyết định. Nó khác lease của worker chỉ giúp chia công việc giữa các tiến trình.

### Hàm begin mở hoặc lấy lại operation

`AppointmentInvoices.begin(actor, input, key, self)` kiểm tài khoản hiện hành và permission, kiểm Idempotency-Key, chuẩn hóa phí bằng `fees`, băm payload, rồi gọi `store.insertAndRead`.

| Biến | Nghĩa |
| --- | --- |
| `self` | Nhánh chủ nuôi tự checkout hay nhánh nhân viên lập hóa đơn |
| `payload` | Phí và tham chiếu nguồn đã chuẩn hóa |
| `operationType` | `invoice.checkout` hoặc `invoice.create` |
| `hash` | SHA-256 của payload, dùng phát hiện đổi nội dung khi tái sử dụng key |
| `op` | Operation có thật trong DB sau thao tác insert/read |
| `expectedRevision` | Phiên bản lịch mà operation cần giữ ổn định |

`insertAndRead` chạy `INSERT ... ON CONFLICT DO NOTHING`, rồi tìm bằng `(actorId, operationType, idempotencyKey)`. Hai request không thể chỉ dựa vào hai UUID mới để tự cho rằng mình đều thắng. Không tìm được operation của key do xung đột yêu cầu đang pending trả 409; tìm được nhưng hash khác cũng trả 409.

### Hàm resume tiếp tục một operation

`resume(id)` đọc operation; đã terminal thì trả ngay. Với operation đang chờ, nó đọc lại actor hiện hành, kiểm branch scope, lấy revision nguồn nếu cần, gọi `remote.prepare`, kiểm pet/owner tại Core, rồi gọi `terminal(id, 'commit', snapshot)`.

Các biến cần theo là `op`, `actor`, `source`, `snapshot`, `pet`, `owner`. `source` là lần đọc nguồn trước khi giữ; `snapshot` là dữ liệu đã được Clinic chuẩn bị và giữ. Với staff có scope, Core kiểm chi nhánh trước prepare và kiểm lại trên snapshot; tránh giữ lịch ngoài quyền rồi chặn nhân viên đúng chi nhánh thao tác.

Nếu là lỗi nghiệp vụ xác định được, `resume` ghi terminal abort. Unique conflict hóa đơn được quy về abort 409. Nếu mạng/DB lỗi hoặc lỗi nguồn 503 khiến chưa biết kết quả, nó giữ operation để thử lại. **Timeout không phải bằng chứng prepare thất bại.** Không tự thả reservation chỉ vì HTTP hết chờ.

### Hàm terminal và store.terminal quyết định kết quả

`AppointmentInvoices.terminal` gọi `PrismaBillingOperationStore.terminal`. Store mở transaction Core, khóa hàng operation bằng `FOR UPDATE`, đọc trạng thái sau khóa, rồi mới chạy callback nghiệp vụ. Nếu operation đã terminal, callback trả trạng thái cũ.

Khi commit mới, hàm kiểm snapshot đúng appointment và revision; tính `charges`; tạo invoice + items; tạo yêu cầu notification; cập nhật operation `COMMITTED`; ghi billing event vào outbox **trong cùng transaction Core**. Nếu một bước ném lỗi thì toàn bộ transaction đó rollback. Với checkout của chủ nuôi mà đã có invoice đúng chủ, hàm trả invoice cũ và không phát sinh thêm reservation/event/thông báo mới theo nhánh tương thích.

`invoiceId` là invoice được tạo hoặc tìm lại; `existingCheckout` phân biệt nhánh dùng invoice cũ; `event` là envelope sẽ phát sau commit. Các hook `fault`, `afterLock` dùng kiểm thử điểm lỗi, không phải callback từ người dùng.

Quan hệ nguyên tử chỉ nằm trong DB Core. Clinic không cùng transaction với Core; bước finalize sau đó xử lý sự chênh trạng thái giữa hai phía.

### Hàm prepare tại Clinic giữ nguồn

`AppointmentBilling.prepare(operationId, appointmentId, revision, actor)` kiểm revision, mở transaction Clinic và khóa hàng lịch `FOR UPDATE`. Nó đọc lại lịch sau khóa, kiểm quyền owner, kiểm tombstone abort, rồi kiểm reservation cũ.

Nếu cùng operation đã giữ đúng lịch/revision và chưa released, trả snapshot cũ. Nếu chưa giữ, lịch phải `completed`, revision phải khớp, và không có reservation `HELD`/`INVOICED` khác cho lịch. Sau đó tạo reservation với snapshot. `revisionAtPrepare` ghi phiên bản được giữ, không phải số lần retry.

Vì lifecycle cũng dùng khóa trên cùng lịch và kiểm reservation, sửa trạng thái và prepare không thể tùy ý vượt qua nhau. Snapshot hóa đơn dùng thông tin nguồn đã giữ, thay vì đọc lại các trường đang thay đổi lúc in hóa đơn.

### Hàm applyBillingTerminal và tombstone

`applyBillingTerminal(tx, operationId, evidence)` dùng chung cho event inbox và reconciliation HTTP đã xác thực. `evidence.state` là kết quả Core: `COMMITTED` hoặc `ABORTED`; `appointmentId` gắn kết quả với đúng nguồn; `invoiceId` bắt buộc khi commit.

Hàm khóa lịch, kiểm terminal cũ không mâu thuẫn, kiểm reservation rồi ghi terminal và chuyển `HELD → INVOICED` hoặc `HELD → RELEASED`. Abort được lưu ngay cả khi delayed prepare chưa tạo reservation: bản ghi ấy là **tombstone**, chặn một prepare đến muộn hồi sinh operation đã hủy. Không thể xóa tombstone tùy tiện rồi vẫn khẳng định giao thức an toàn.

### Hàm reconcileOnce và lease worker

`reconcileOnce(workerId, limit, operationId)` claim các operation đến hạn, gọi `resume`, finalize kết quả terminal với Clinic, đánh dấu finalized, rồi thả lease kèm thời điểm thử tiếp. `claimDue` dùng `FOR UPDATE SKIP LOCKED`; các worker có thể chia batch mà không tranh cùng hàng đang khóa.

`leaseOwner`/`leaseUntil` là quyền xử lý tạm của worker; `attempts` giúp tăng khoảng chờ retry; `nextAttemptAt` là lịch thử tiếp; `finalizedAt` cho biết bước đóng vòng đã được ghi nhận. Lease mặc định trong store là 30 giây. Hết lease không tương đương tự hủy operation hay reservation.

### Handler trả 202 có ý nghĩa gì

Nguồn: [appointmentBilling.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/routes/appointmentBilling.ts).

Handler bắt đầu `billing.resume` rồi `Promise.race` với mốc chờ 4.500 ms. Hết thời gian là dừng **đợi response**, operation bền vẫn tiếp tục. Nếu pending, API trả 202, `operationId`, `Location: /api/operations/:id` và `Retry-After: 1`. UI phải tiếp tục kiểm kết quả; không gửi một nghiệp vụ mới với key khác chỉ vì chưa thấy invoice.

## 7 Hàm BaseOutboxRelay.once phát sự kiện

Nguồn: [relay.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/messaging/src/relay.ts), [runtimeOutboxStore.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/runtimeOutboxStore.ts).

`once(workerId, destination, afterConfirm)` thực hiện một lượt: tạo `leaseOwner` riêng → claim batch đến hạn → publish qua confirm publisher → đánh dấu các ID đã confirm → lên lịch lại cho bản ghi thất bại.

| Biến | Nghĩa |
| --- | --- |
| `claimed` | Những outbox row lượt này giữ lease |
| `confirmed` | Các ID broker đã xác nhận nhận publish |
| `failed` | Các ID chưa publish thành công |
| `attempts` | Số lần thử làm cơ sở backoff |
| `leaseOwner` | Worker và UUID của lượt claim, giúp lượt cũ không cập nhật lease mới |

Backoff tính `min(60.000, 1.000 × 2^min(attempts,6))` ms. `afterConfirm` là hook kiểm thử điểm sự cố. Trường hợp broker đã nhận mà worker chết trước `markPublished` sẽ dẫn đến phát lại khi lease được thu hồi. Vì vậy outbox **có thể giao lặp**, cần inbox dedup; publisher confirm không tạo exactly-once xuyên hệ thống.

## 8 Hàm consumeEvents nhận retry và ACK

Nguồn: [consumer.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/messaging/src/consumer.ts), [retry.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/messaging/src/retry.ts).

`consumeEvents(brokerUrl, queue, consumerName, apply, options)` mở confirm channel, tạo topology, đăng ký handler và trả đối tượng để theo dõi/đóng consumer. `apply` là hàm ghi effect vào database service nhận.

Handler kiểm envelope và event type. Nếu `apply` thành công, kể cả trả `false` vì trùng event đã xử lý, handler ACK message. Nếu xử lý thất bại, nó phân loại transient/permanent, chọn retry queue hoặc DLQ, publish lại và chờ confirm **trước khi ACK message gốc**. Nếu republish không chắc đã thành công, connection bị đóng, message gốc chưa ACK để broker có thể giao lại.

`attempt` lấy từ header `p2-attempt`; `target` là queue và delay được chọn; `pending` giữ các handler chưa hoàn tất để hỗ trợ đóng consumer; `disconnected` ngăn ACK trên channel đã mất. Queue retry có TTL rồi dead-letter trở lại work queue. Worker không ngủ giữ handler suốt thời gian retry; dù prefetch hiện là 1, message sau vẫn có cơ hội được xử lý khi message lỗi đã chuyển sang queue chờ.

## 9 Hàm apply của inbox làm effect một lần trong DB

Nguồn: [NotificationInbox](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/notification/src/inbox.ts), [ClinicInbox](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/messaging/inbox.ts).

`NotificationInbox.apply(raw)` parse envelope, chỉ nhận loại event hỗ trợ rồi mở transaction. Nó chèn `(consumerName, eventId)` bằng `ON CONFLICT DO NOTHING`. Nếu đã có, trả `false`. Nếu mới, nó ghi notification hoặc mốc thu hồi phiên trong cùng transaction với inbox row. Nếu effect rollback thì dấu “đã xử lý” cũng rollback.

Với thu hồi phiên, `GREATEST` giữ mốc mới nhất; event cũ đến muộn không được lùi mốc thu hồi. `eventId` nhận dạng lần phát sự kiện, còn `notificationId` là ID tài nguyên cần hiển thị; chúng có vai trò khác nhau.

`ClinicInbox.apply(raw)` cũng dedup và ghi effect trong một transaction. Directory event chỉ cập nhật `DirectoryProjection` khi `sourceVersion` mới hơn bản hiện có. Kiểm event đã xử lý sớm giúp ACK bản trùng mà không cần Core sống để hydrate lại. Tuy nhiên kiểm tra sớm ấy chỉ là tối ưu; unique inbox trong transaction mới là chốt cuối khi hai consumer chạy đua.

**Phân biệt bắt buộc:** DirectoryProjection còn dùng cho dữ liệu tham chiếu/tìm kiếm. Việc gỡ CQRS appointment read projector không có nghĩa mọi bảng projection tên khác đều bị gỡ hoặc Clinic không còn inbox.

## 10 Tự kể lại một lỗi xuyên service

Giả sử Core đã ghi invoice và COMMITTED, nhưng HTTP finalize sang Clinic thất bại. Invoice không rollback vì một transaction Core đã commit. Operation chưa finalized tiếp tục được worker chọn; outbox cũng có event để Clinic nhận. Cả hai đường dùng chung guard terminal để kết quả lặp không tạo hiệu ứng khác.

Nếu request khách bị timeout đúng lúc đó, UI giữ key/operation để kiểm lại. Nếu nhân viên khác muốn sửa lịch, reservation ở Clinic bảo vệ nguồn. Một câu trả lời đầy đủ phải nối được bốn phía: **operation Core, reservation Clinic, outbox/inbox, và UI xử lý trạng thái chưa biết**.

[Tiếp theo: hàm booking và đồng thời](05-ham-booking-va-dong-thoi.md).


---

# Hiểu hàm đặt dịch vụ và xử lý đồng thời

Booking là bài toán nhiều người cùng tranh một tài nguyên có giới hạn. Để hiểu code, tách bốn câu hỏi: **người này có quyền không, yêu cầu có hợp lệ không, còn chỗ khi ghi không, và lần gửi này đã được xử lý chưa**. Mỗi câu có một cơ chế khác nhau; nút bấm bị khóa ở UI không thay được ràng buộc DB.

## 1 Bốn lớp của một lượt đặt lịch

Nguồn: [route Clinic](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/http/routes/appointments.ts), [scope.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/http/scope.ts), [useCases.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/useCases.ts).

```mermaid
flowchart TD
    A[Request và JWT] --> B[PEP và Core directory kiểm quyền]
    B --> C[createOnce và RequestDedup]
    C --> D[AppointmentService create]
    D --> E[Repository và trigger sức chứa]
    E --> F[Cùng transaction lưu appointment và outbox và kết quả dedup]
    F --> G[DTO và HTTP 201]
```

Route khai báo `resource`, permission, cách lấy `branchId` và handler. `pep` là điểm thực thi quyền trước handler. Với POST appointments, handler gọi `useCases.createOnce`, truyền `actor.sub`, operation type, header key và nội dung đã normalize. Callback `write(tx)` mới gọi service tạo lịch, với repository được gắn đúng `tx` ấy.

`clinicUseCases(db, blobs)` là chỗ lắp các lớp. `bound`/`tx` nghĩa là dùng lại transaction đang mở. Nếu bỏ biến đó và tạo Prisma transaction độc lập cho một nửa nghiệp vụ, dấu dedup có thể không còn commit cùng dữ liệu tạo mới.

## 2 Hàm deduplicated chống tạo lặp

Nguồn: [dedup.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/persistence/dedup.ts).

Chữ ký nhận `db, actorId, operationType, key, input, write`. Nó giải bài toán client gửi lại sau mất response. Hai request có cùng nội dung nhưng dùng hai key khác vẫn là hai ý định theo cơ chế dedup; những ràng buộc tài nguyên khác mới có thể chặn chúng.

| Biến | Ý nghĩa |
| --- | --- |
| `actorId` | Người sở hữu phạm vi key, không phải pet hay doctor |
| `operationType` | Loại thao tác, ví dụ `appointment.create` |
| `key` | Idempotency-Key do client gửi; hợp lệ theo regex của Clinic, dài 1–128 ký tự |
| `canonical(input)` | Chuẩn hóa thứ tự khóa object và Date để băm ổn định; thứ tự phần tử array vẫn giữ |
| `hash` | SHA-256 của JSON sau chuẩn hóa |
| `inserted` | Số dòng insert được vào RequestDedup |
| `old` | Bản ghi kết quả của lần đã commit cùng phạm vi key |
| `result.resourceId` | ID tài nguyên vừa tạo |
| `response` | Kết quả tuần tự hóa được lưu để replay |

Trong transaction, hàm chèn một row dedup bằng `ON CONFLICT(actorId, operationType, key) DO NOTHING`. Chèn được thì chạy `write(tx)`, cập nhật resourceId/responsePayload, rồi commit. Không chèn được thì đọc row cũ: hash trùng trả responsePayload; hash khác trả 409.

Nếu callback ghi dữ liệu lỗi, transaction rollback cả dữ liệu lẫn row dedup tạm. Nếu commit thành công nhưng HTTP response mất, lần gửi lại đọc đúng kết quả đã lưu. Row response rỗng không phải “kết quả thành công tạm thời” cho client khác: nó đang nằm trong transaction chưa commit.

**Ví dụ:** Lan đặt khám cho Miu, key `booking-001`. Request lần một commit nhưng mạng đứt. Lần hai giữ cùng key/payload, nên nhận lại lịch đã có. Nếu Lan đổi giờ rồi tái dùng key cũ, API báo 409; thao tác mới cần ý định mới. Đây là ví dụ cơ chế, không phải ID fixture của một test đã chạy.

## 3 Hàm AppointmentService.create tạo lịch

Nguồn: [appointments.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/appointments.ts), [appointmentRepository.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/persistence/appointmentRepository.ts).

Hàm `create(actor, input)` không trực tiếp mở kết nối Core hoặc tự dựng SQL. Nó dùng dependency đã nhận, kiểm pet/quyền, xác định branch, chuẩn hóa type/date/time/serviceName, kiểm ngày giờ và slot policy, rồi mở unit of work để ghi appointment và yêu cầu notification.

| Biến | Nghĩa |
| --- | --- |
| `pet` | Thú cưng lấy qua directory; ownerId thật được lấy từ đây |
| `branch` | Chi nhánh mà directory đã xác nhận trong scope request |
| `type` | Loại khám/Spa, phải thuộc appointmentTypes |
| `date`, `time` | Ngày lịch và giờ hiển thị, chưa đồng nghĩa UTC instant |
| `serviceName` | Tên dịch vụ sau trim |
| `created` | Appointment do repository ghi thành công |
| `createdBy` | `owner` hoặc `staff` theo role, phục vụ cách hiển thị nguồn tạo |

`ownerId` không được tin từ input: lấy từ `pet.ownerId`. Owner chỉ đặt cho pet của mình; nhân viên còn phải đi qua scope/permission của route và directory. `branchOf` dùng branch đã được Core trả về; chi nhánh không có là 404, tạm ngừng nhận lịch là 409, nguồn directory thiếu là 503.

`checkSlot(policy, time)` kiểm giờ mở cửa và lưới slot. `appointments.create` đi qua `appointmentSlotWrite`, rồi trigger DB kiểm sức chứa và lịch trùng. Thông báo được ghi qua writer outbox cùng transaction; service không đợi Notification gửi xong mới coi lịch đã tạo.

### Hàm ownerSlotNotStarted và lỗi cùng ngày

`ownerSlotNotStarted(actor, date, time, now)` đổi giờ Việt Nam thành instant bằng `vietnamInstant`. Nếu actor là owner và slot đã bắt đầu hoặc đã qua, ném 422. Staff/admin vẫn được ghi nhận walk-in trước giờ hiện tại trong **cùng ngày**; kiểm ngày quá khứ riêng vẫn áp dụng trong create/reschedule.

Kiểm thời gian nằm trong use case, bên trong callback của `createOnce`. Khi replay yêu cầu đã commit, dedup trả response cũ trước khi callback chạy lại. Nếu đưa kiểm “giờ đã qua” ra trước chốt replay, một booking hợp lệ lúc tạo có thể bị từ chối khi client chỉ xin lại kết quả sau đó.

`appointmentDate(date)` lưu ngày lịch ở UTC midnight để biểu diễn ngày; `vietnamInstant(date,time)` dùng khi cần một thời điểm thực. Nhầm hai biến thể này sẽ khiến quy tắc “đã đến giờ” lệch múi giờ.

## 4 Hàm HotelBookingsService.create khác tạo lịch ra sao

Nguồn: [hotelBookings.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/hotelBookings.ts), [hotelRepository.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/hotelRepository.ts).

Hotel thuộc Core và có cơ chế dedup riêng theo `requestKey`. Không được áp nguyên regex hoặc tên bảng RequestDedup của Clinic sang Hotel chỉ vì cả hai đều idempotent.

| Biến | Nghĩa |
| --- | --- |
| `requestKey` | Mã gửi của yêu cầu hotel; regex 16–100 ký tự chữ, số, `_`, `-` |
| `checkIn`, `checkOut` | Hai ngày được kiểm cả định dạng lẫn round-trip ngày hợp lệ |
| `nights` | Số đêm, phải ít nhất 1 |
| `roomType` | Loại phòng, mặc định standard nếu input không có |
| `serviceKeys` | Danh sách dịch vụ thêm, không được sai kiểu, không tồn tại hoặc trùng |
| `totalAmount` | Tiền phòng cộng dịch vụ theo số đêm, backend tính |
| `fingerprint` | Hash nội dung nghiệp vụ đã chuẩn hóa, serviceKeys đã sort |
| `prior` | Yêu cầu trước của cùng actor/key |

Tiền được tính `roomRates[roomType] × nights + tổng(serviceRates[key] × nights)`, rồi kiểm số nguyên an toàn và giới hạn tiền. Mức giá cụ thể lấy từ [pricing.json](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/domain/pricing.json), không lấy tổng từ client. Booking mới chưa tự phát hành invoice hoặc VietQR.

Trong unit of work, hàm khóa **actor trước, pet sau**. Khóa actor giúp hai request dùng cùng key nhưng khác pet không cùng thắng; khóa pet giúp các actor khác nhau đặt trùng cùng pet phải được xét tuần tự. Sau khóa mới tìm `prior`.

Nếu prior cùng fingerprint, hàm trả booking cũ; khác fingerprint trả 409. Nếu chưa có prior, nó kiểm checkIn không quá khứ, kiểm overlap, tạo booking, lưu request và ghi notification outbox. Các bước này cùng transaction. Trạng thái chi nhánh vẫn được kiểm trong `bookingBranch` trước phần transaction; không khẳng định mọi thay đổi trạng thái chi nhánh đều không ảnh hưởng replay.

Branch main được bỏ khỏi fingerprint theo cách tương thích lịch sử, nhưng chi nhánh khác có mặt trong fingerprint. Cùng key chuyển từ main sang cn2 là nội dung khác, không được trả nhầm booking cũ.

## 5 Đọc trigger appointment_schedule_sync ở mức hàm

Nguồn hiện hành: [migration slot và capacity lock](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/prisma/migrations/20261201000200_slot_usage_index_and_capacity_lock/migration.sql). Migration này thay nội dung hàm đã được định nghĩa từ các chặng trước.

Trigger chạy khi booking thay đổi các trường liên quan lịch. Nó duy trì bảng sử dụng slot; mỗi lịch có thể chiếm nhiều slot nhỏ tùy thời lượng. Không phải mọi dịch vụ chỉ chiếm đúng một hàng “giờ bắt đầu”.

| Biến SQL | Ý nghĩa |
| --- | --- |
| `TG_OP` | INSERT, UPDATE hoặc DELETE khiến trigger chạy |
| `OLD`, `NEW` | Bản ghi trước và sau thay đổi |
| `was_active`, `is_active` | Lịch cũ/mới có chiếm sức chứa không; ở đây loại cancelled và no_show |
| `old_grp`, `new_grp` | Nhóm tài nguyên của loại dịch vụ cũ/mới |
| `old_slots`, `new_slots` | Mảng các instant slot mà lịch cũ/mới chiếm |
| `u.booked`, `u.capacity` | Số lịch đang chiếm và sức chứa tại từng slot |

Luồng chính:

1. Nếu update không đổi điều kiện ảnh hưởng lịch, thoát sớm.
2. Tính nhóm/slot cũ và mới. Với lịch mới còn active, lấy shared advisory lock theo branch/resource group.
3. Tạo các usage row còn thiếu bằng capacity riêng của branch hoặc mặc định nhóm.
4. Khóa hợp tập các usage row cũ và mới theo thứ tự `(branch_id, resource_group, slot_start)`.
5. Trừ phần lịch cũ, xóa slot pet/doctor cũ nếu cần.
6. Cộng phần lịch mới. Vượt CHECK capacity thì ném `APPOINTMENT_SLOT_FULL`.
7. Với `schedule_checked`, chèn slot pet và doctor; unique conflict được đổi thành pet overlap hoặc doctor busy.

Slot usage có branch trong khóa để hai chi nhánh có sức chứa độc lập. Pet/doctor slot không đưa branch vào khóa duy nhất, nên một bác sĩ hay thú cưng không thể ở hai chi nhánh cùng thời điểm. `schedule_checked` là điều kiện của trigger cho slot cá thể; không bỏ qua điều kiện này khi giải thích dữ liệu legacy.

Đặc biệt, completed vẫn thuộc tập chiếm slot của appointment trong bảng lifecycle. Việc giữ dấu lịch đã hoàn tất ngăn ghi đè lịch sử slot của pet/doctor; đừng áp tập trạng thái hotel sang appointment.

### Vì sao thay IN subquery bằng mảng và join

Migration giải thích phép ước lượng `generate_series` khiến query đọc quá nhiều hàng slot khi dùng subquery cũ. Phiên bản mới tính slot một lần thành mảng, join khóa chính để khóa row và cập nhật bằng `ANY(array)`. Bài học là constraint đúng vẫn có thể tốn CPU; cần xem query plan và đường truy vấn trước khi tăng replica. Số CPU trong comment là số đo lịch sử của lượt đó, không phải một định luật hiệu năng.

## 6 Hàm appointment_capacity_set chặn cuộc đua đổi sức chứa

Nguồn SQL cùng [migration capacity lock](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/prisma/migrations/20261201000200_slot_usage_index_and_capacity_lock/migration.sql); tầng ứng dụng gọi từ `AppointmentService.setCapacity`, repository `Appointments.setCapacity`.

Các tham số: `p_branch` là branch, `p_group` là nhóm dịch vụ, `p_capacity` là sức chứa mới và `p_from` là mốc cập nhật slot. Tầng ứng dụng kiểm số nguyên 0–1.000 và tính mốc đầu ngày Việt Nam; SQL thực thi thay đổi trong transaction.

Hàm lấy **exclusive advisory lock** cùng key với shared lock của booking. Nó upsert cấu hình capacity, khóa các slot đã có từ p_from theo thứ tự rồi cập nhật capacity. Nếu đã có 5 booking, hạ capacity còn 4 sẽ vi phạm CHECK và toàn bộ thao tác thất bại; API quy lỗi tương ứng thành 409.

**Cuộc đua khó hơn:** booking đang tạo slot ngày mai nhưng chưa commit; admin cập nhật capacity, không nhìn thấy row slot chưa commit, rồi trả thành công. Nếu chỉ UPDATE row đã thấy, slot kia vẫn có capacity cũ. Shared/exclusive advisory lock buộc thao tác đổi capacity chờ booking đang tạo row hoàn tất; booking sau đó chờ cấu hình mới commit rồi mới đọc.

Shared lock không khóa mọi booking thành một hàng chờ: các booking vẫn được cùng lấy shared lock. Chúng có thể tiếp tục phải chờ nhau trên usage row cùng slot; đó là khóa tài nguyên khác. Advisory lock dùng hash có thể làm hai key khác bị tuần tự hóa nếu va chạm hash, nhưng không được xem hash là định danh nghiệp vụ để bỏ ràng buộc row.

## 7 Hàm hotel_room_nights_sync và repository set sức chứa

Nguồn: [hotel capacity migration](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/prisma/migrations/20261201000300_hotel_capacity_change_lock/migration.sql), [hotelCapacityRepository.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/hotelCapacityRepository.ts).

`hotel_room_nights_sync` có `was_active`/`is_active` cho pending, confirmed, in_stay. Một booking từ ngày 10 đến ngày 12 chiếm đêm 10 và 11; ngày checkout là cận loại trừ. Hàm tạo các room-night còn thiếu, khóa hợp tập đêm cũ/mới theo `(branch_id, room_type, night)`, trừ cũ và cộng mới. CHECK giữ `booked <= capacity`; kiểm số hàng cập nhật còn phát hiện thiếu cấu hình capacity.

`PrismaHotelCapacityRepository.set(roomType, capacity, from, branchId)` mở transaction, lấy exclusive advisory lock nhóm `740002`, cập nhật cấu hình phòng, khóa các đêm cần đổi theo thứ tự, rồi update capacity. Booking active lấy shared lock cùng key. Đây là cùng bài toán slot mới chưa commit của Clinic, nhưng tài nguyên là **đêm phòng** và hàm nằm ở **Core**.

`hotelStayWrite(write)` đổi lỗi exclusion của pet thành 409 trùng lưu trú và lỗi capacity thành 409 hết phòng. Nó không tự tính lại giá hoặc tự tìm phòng khác. `appointmentSlotWrite(write)` có vai trò tương tự cho lịch: bọc Promise ghi và ánh xạ lỗi constraint/trigger có tên đã biết, các lỗi khác vẫn ném tiếp.

Các ràng buộc DB bảo vệ cả khi có nhiều API replica. Một mutex trong một process Node chỉ thấy request trong process đó, không nhìn thấy process khác hoặc SQL từ công cụ quản trị.

## 8 Hàm BookingLifecycleService.change kiểm chuyển trạng thái

Nguồn: [bảng lifecycle chung](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/contracts/src/bookingLifecycle.ts), [lifecycle Clinic](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/bookingLifecycle.ts), [lifecycle Core](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/bookingLifecycle.ts).

Hai service có lớp cùng tên nhưng implementation và miền sở hữu khác nhau: Clinic chỉ appointments; Core xử lý phần của mình và có guard hotel. Cùng dùng bảng `bookingLifecycles` làm nguồn quy tắc.

| Biến | Ý nghĩa |
| --- | --- |
| `kind` | appointment hoặc hotel |
| `input.expectedRevision` | Phiên bản UI đã nhìn thấy khi gửi thao tác |
| `tx.booking.statusRevision` | Phiên bản thật sau khi đã khóa row |
| `from`, `to` | Trạng thái hiện tại và trạng thái yêu cầu |
| `rule` | Transition có permission và các guard cần kiểm |
| `linked` | Dữ liệu liên quan như bệnh án, hóa đơn/reservation hoặc care note |
| `saved` | Booking sau cập nhật và tăng revision |

`change` kiểm permission nhân viên, validate ghi chú rồi chạy trong store transaction. Store khóa row, đọc booking và kiểm trạng thái reservation; service mới so expectedRevision, lấy rule, kiểm permission/guard, save, ghi event và ghi notification.

Revision không hợp lệ/thiếu trả 422; revision cũ trả 409. Một request cùng trạng thái và không đổi ghi chú trả booking hiện tại; cùng trạng thái nhưng đổi ghi chú là thay đổi thật, được tăng revision và ghi `note_updated`. Revision được kiểm trước cả hai nhánh, nên không phải gửi revision cũ mà cùng status thì luôn replay thành công.

**Ví dụ:** hai nhân viên cùng thấy revision 6. A xác nhận trước, DB thành revision 7. B gửi hủy với expectedRevision 6, phải nhận 409 và xem lại trạng thái mới. Không dùng “request đến sau thắng” vì có thể ghi đè quyết định nghiệp vụ của A.

## 9 Hàm undo không phải quay ngược tùy ý

`undo(actor, kind, id, input)` yêu cầu lý do không rỗng, tối đa 500 ký tự. Trong transaction, nó kiểm revision, lấy undoRule theo trạng thái hiện tại, kiểm permission/guard, tìm latest transition và xác minh transition gốc đúng trạng thái cần khôi phục.

`event.fromStatus` phải bằng `target = rule.to`; `event.toStatus` phải bằng trạng thái hiện tại. Sau đó save target và ghi event `undo` liên kết event gốc. `reason` giải thích việc sửa; không xóa dấu thao tác trước.

Clinic chặn sửa lịch có reservation HELD/INVOICED ở store ngay cả khi chỉ sửa ghi chú. Hotel checkout cần `final-invoice-paid`. Mở lại checked_out giữ invoice đã trả; không tự thu thêm lần nữa. Hoàn tác có thể gặp capacity conflict khi muốn quay về trạng thái còn chiếm tài nguyên, nên rule UI cho phép thử không có nghĩa DB bắt buộc chấp nhận.

Các trạng thái lõi:

| Appointment | Hotel |
| --- | --- |
| pending → confirmed → checked_in → in_progress → completed | pending → confirmed → in_stay → checked_out |
| Có nhánh cancelled và no_show theo rule | Có nhánh cancelled và rejected theo rule |
| Hoàn tất qua bệnh án còn có system transition riêng | Pending expiry có system transition riêng |

`allowedActions` trong contracts tính nút mà actor có thể thử theo role/status. Nó không đọc dữ liệu liên quan, nên không thể thay cho guard server. API có thể trả 409 dù nút hiện đúng theo permission.

## 10 Dữ liệu đa chi nhánh có ba phạm vi khác nhau

Nguồn: [branchScope.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/domain/branchScope.ts), [authoritativeLists.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/queries/authoritativeLists.ts), [migration branch Core](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/prisma/migrations/20261130000100_multi_branch/migration.sql).

1. **Scope người xem:** staff/doctor có branchIds được giới hạn theo phân công hiện hành; admin và owner theo quy tắc vai trò và sở hữu. `branchScope` trả mảng hoặc null; null nghĩa toàn chuỗi trong cơ chế branch, không phải “bỏ mọi permission”.
2. **Scope sức chứa:** room/slot có branch trong key, nên branch này hết chỗ không tự làm branch khác hết.
3. **Scope tài nguyên cá thể:** pet/doctor phải tránh trùng toàn chuỗi. Không được chia key theo branch rồi cho cùng pet/bác sĩ xuất hiện hai nơi.

`assertInBranchScope(actor, branchId, notFound)` trả 404 cho tài nguyên ngoài quyền. `branchFilter` áp branch được yêu cầu trong scope; ngoài scope trả sentinel `none` để collection rỗng. Param branchId của client chỉ thu hẹp tập được phép.

`branch_id` của booking/invoice bất biến sau tạo theo trigger. Muốn đổi chi nhánh cần quy trình hủy/đặt lại phù hợp nghiệp vụ, không patch thẳng branch để chuyển slot và làm lệch invoice snapshot.

### Bản sửa của Keng về related.appointments

Commit `70e4d57` áp scope lên lịch đính kèm bệnh án trong [authoritativeLists.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/queries/authoritativeLists.ts). Bệnh án được chia sẻ trong chuỗi theo quyền, nhưng lịch kèm ghi chú/bác sĩ có scope riêng. Endpoint appointments đã chặn không đủ nếu endpoint bệnh án vẫn nhét lịch đó trong `related`.

Bài học khi đọc DTO: phải lần theo **tất cả tài nguyên được trả về**, không chỉ `items`. `related`, `counts`, metadata và URL cũng có thể mang dữ liệu cần scope. Đây là case tốt để Keng giải thích vì sao kiểm quyền ở một đường chính chưa bảo vệ mọi cách đọc cùng dữ liệu.

## 11 Tự chạy luồng bằng giấy

Vẽ hai cột request A/B rồi giải thích ba tình huống: hai owner đặt chỗ cuối cùng; admin hạ capacity khi booking đang tạo slot mới; hai nhân viên cập nhật cùng revision. Ghi rõ từng bước khóa nào được lấy, transaction nào chưa commit, và request nào phải chờ hoặc trả 409.

Nếu câu trả lời chỉ là “có transaction nên không đua”, hãy chỉ thêm **row/key nào**, **thứ tự khóa nào**, **constraint nào**, và **điểm đọc lại sau khóa**. Transaction là phạm vi nguyên tử; ràng buộc và khóa mới diễn tả tài nguyên cần bảo vệ.

[Tiếp theo: hàm giao diện và nghiệp vụ liên quan](06-ham-giao-dien-va-nghiep-vu.md).


---

# Hiểu hàm giao diện thanh toán kích hoạt và ảnh y tế

Chương này nối phần hệ thống với những gì người dùng thấy. Nguyenquanghong nên học sâu luồng VNPay và thông báo lỗi thu ngân; người nhận trình bày UI có thể học sâu query/paging. Keng cần hiểu các điểm giao với Core: phiên, idempotency, kết quả chưa xác định, transaction và quyền tài nguyên.

## 1 Hàm request gom việc gọi API

Nguồn: [apiClient.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/apiClient.ts).

`request<T>(endpoint, options)` lấy token trong sessionStorage, đồng bộ session controller, gọi fetch tới API_BASE_URL, đọc response và đổi lỗi HTTP thành `ApiError`. Các hàm `apiClient.get/post/patch/put/delete` là wrapper mỏng quanh request.

| Biến | Ý nghĩa |
| --- | --- |
| `token` | Token tại thời điểm bắt đầu request |
| `sessionController` | Controller chung để hủy request thuộc phiên cũ khi token đổi |
| `sessionSignal` | Signal mà request này giữ từ phiên nó bắt đầu |
| `options.signal` | Signal riêng do caller đưa vào, hoặc timeout mặc định 15 giây |
| `response` | HTTP response từ fetch |
| `data` | JSON đã đọc, hoặc null khi 204/không parse được |

`AbortSignal.any` ghép signal caller và session. Sau khi đọc body, hàm kiểm sessionSignal hoặc token đã đổi, rồi mới trả data. Vì vậy kiểm token sau await cũng quan trọng như hủy fetch trước đó.

`authToken.set/clear` đổi sessionStorage và controller. Đây là hủy thao tác đang chờ ở trình duyệt; nó không rollback transaction server đã commit và không tự thu hồi bản sao token nằm trên thiết bị khác. Thu hồi server dùng cơ chế tài khoản/credential ở chương 04.

## 2 Hàm useApiQuery chống response cũ

Nguồn: [useApiQuery.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/useApiQuery.ts).

`useApiQuery<T>(url, options)` là custom hook quản lý vòng đời một query. Caller vẫn sở hữu dữ liệu hiển thị; hook cung cấp `data, loading, error, asOf, reload, setData`.

| Biến | Vấn đề được giải quyết |
| --- | --- |
| `key` | Tổ hợp url, sessionKey, authRole, enabled và clearOnAuthError để phân biệt query/phiên |
| `state.key` | Xác định data trong state thuộc query nào |
| `currentKey` | Key mới nhất, để callback cũ tự nhận ra đã hết hiệu lực |
| `sequence` | Số thứ tự request; request mới làm request cũ không còn quyền cập nhật |
| `mounted` | Tránh cập nhật component đã unmount |
| `controller` | AbortController của lần tải đang chạy |
| `flight` | Promise đang chạy theo key để chia sẻ thay vì tải lặp |
| `timer` | Bộ đếm debounce đang chờ |
| `asOf` | Thời điểm client nhận và chấp nhận kết quả, không tự chứng minh DB vừa cập nhật |

Hàm nội bộ `load(force)` thoát sớm khi disabled, unmounted, key cũ hoặc token thay đổi. Nếu không force và cùng key đang chạy, nó trả lại promise cũ. Ngược lại, nó abort request trước, tăng sequence, tạo `isCurrent()` rồi gọi API.

`isCurrent` phải đồng thời thỏa mounted, sequence, key và token. Chỉ khi kết quả còn current và signal chưa abort, hook mới setState. Dùng abort một mình không đủ: response có thể đã nhận hoặc callback cũ đã xếp lịch trước lúc abort.

Khi URL/phiên đổi, effect khởi tạo state mới và dọn effect cũ bằng tăng sequence, abort, clear timer/flight. Khi reload cùng key có data, code giữ data cũ trong lúc tải lại; lần lỗi refresh không nhất thiết làm bảng rỗng. Nếu `clearOnAuthError=true`, 401/403 sẽ xóa data/asOf theo nhánh đó.

### Cách nhìn debounce polling và refresh

`debounceMs` trì hoãn lần tải ban đầu sau thay đổi input. `refreshOnTick` đăng ký reload theo scope dữ liệu; `pollMs` đặt lịch tải lặp. Polling tránh chồng lần chạy, chỉ gọi khi tab visible và online, tăng khoảng chờ theo failures rồi có jitter. Đây là lịch query HTTP, không phải subscribe sự kiện RabbitMQ từ browser.

**Ví dụ để diễn tập:** người dùng tìm “Miu”, rồi đổi sang “Milo”. Request Miu về muộn hơn Milo. Callback Miu thấy sequence/key không khớp nên bị bỏ; bảng không quay lại kết quả cũ. Nếu cùng lúc logout/login tài khoản khác, token/sessionKey cũng tham gia chặn response cũ.

## 3 Hàm usePagedList quản lý collection

Nguồn: [usePagedList.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/usePagedList.ts), [contract list](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/types/list.ts).

`usePagedList<T>(endpoint, filters, enabled, options)` tạo URL query, giữ vị trí trang rồi gọi useApiQuery. Kết quả API dạng `{items, pagination, counts, related}`; không đọc toàn bộ response như một array.

| Biến | Nghĩa |
| --- | --- |
| `params` | Query parameters đã lọc và sort theo tên khóa |
| `key` | Endpoint cùng bộ filter, chưa gắn page/pageSize |
| `position` | Key mà vị trí trang thuộc về, page và pageSize |
| `page` | Trang đang có hiệu lực; filter đổi thì tự dùng trang 1 |
| `data` | Response hoặc một collection rỗng có đúng schema |

`setPageSize` đưa về trang 1. Khi server báo totalPages thấp hơn page đang chọn, effect đưa về trang cuối hợp lệ, tối thiểu trang 1. Search q có debounce 250 ms. `setItems` chỉ thay items local trong giới hạn pageSize; không tự chứng minh total/counts trên server đã thay đổi.

`items.length` chỉ là số dòng trên trang. `pagination.total` là tổng theo filter; `counts` có ngữ nghĩa riêng của API, có thể đếm trước lọc status. `related` phục vụ render quan hệ của dòng hiện tại. KPI không được lấy độ dài một trang hoặc preview làm tổng hệ thống.

## 4 Hàm useRequestIntent giữ mã cho một ý định

Nguồn: [useRequestIntent.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/useRequestIntent.ts), [requestKey.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/requestKey.ts).

Hook giữ một ref `current` gồm `payload`, `token`, `key`. `key(input)` JSON.stringify nội dung và lấy token hiện tại. Nội dung hoặc token khác lần trước thì sinh request key mới; cùng nội dung/phiên thì trả key cũ. `complete()` xóa ý định sau khi caller xác nhận hoàn tất.

Đây là hỗ trợ phía client; server dedup mới quyết định có tạo lặp không. Hook dùng chuỗi JSON như caller cung cấp, không phải canonical hash tổng quát của DB. Nó cũng không phải bộ lưu intent bền qua reload; luồng hóa đơn có hook riêng.

Khi timeout mà chưa rõ server đã ghi hay chưa, caller cần giữ key. Nếu sinh key mới ngay mỗi lần bấm “Thử lại”, cùng một ý định có thể thành hai operation. Nếu đã xác nhận thành công nhưng không complete, lần tạo tiếp có nguy cơ dùng lại key cũ nếu nội dung giống.

## 5 Hàm useInvoiceOperation xử lý hóa đơn pending

Nguồn: [useInvoiceOperation.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/useInvoiceOperation.ts), [route operation Core](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/routes/appointmentBilling.ts).

Hook nhận `name` để phân vùng lưu intent. `Intent` có `endpoint`, `body`, `key` và tùy chọn `operationId`. `scope` kết hợp tên luồng và session suy ra từ token; intent được lưu trong sessionStorage để tải lại tab vẫn còn chỗ tra cứu.

Hàm nội bộ `run(intent)` lưu intent trước khi gọi API. Chưa có operationId thì POST bằng key cũ; đã có thì GET operation. Nhận operationId thì lưu lại. Nếu pending, nó kiểm tiếp tối đa ba lần, nghỉ 700 ms giữa lần; mỗi request có timeout riêng. Pending sau đó trả null và giữ intent, để UI hiện trạng thái chờ và cho kiểm tiếp.

`result.invoice` làm hook clear intent và trả invoice. `result.status='failed'` là kết quả nghiệp vụ xác định, được clear rồi báo lỗi. Với ApiError dưới 500 cùng token, catch cũng clear theo nhánh hiện có; lỗi mạng/server không tự coi là operation đã thất bại. Các lần await có kiểm token để không dùng kết quả cho phiên đã đổi.

`submit` dùng intent đang giữ nếu có; `check` chỉ kiểm intent đó. Khi đã pending, sửa form rồi bấm lại không đồng nghĩa mở một yêu cầu mới: cần giải quyết intent cũ theo UI. Như vậy logic server bền ở chương 04 được nối với hành vi client, thay vì chỉ hiện spinner vô thời hạn.

## 6 Hàm PaymentsService chia luồng VNPay

Nguồn: [payments.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/payments.ts), [vnpay.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/security/vnpay.ts).

Đây là phần có bằng chứng đóng góp gần đây của Nguyenquanghong, nhất là commit `71a9022` về nhận kết quả khi tắt start và ghi receipt. Keng cần phân biệt luồng này với saga **tạo invoice**: VNPay thanh toán invoice đã tồn tại.

| Hàm | Luồng hoạt động |
| --- | --- |
| `start(actor, invoiceId, ip)` | Kiểm quyền self-service và gateway.enabled, repository.prepare attempt, tạo paymentUrl |
| `verifyReturn(query)` | Chỉ báo trình duyệt biết phản hồi có xác minh được không; không ghi paid |
| `ipn(query)` | Xác minh callback, sai trả RspCode 97, hợp lệ chuyển repository.confirm |
| `reconcile(actor, invoiceId, ip)` | Lấy attempt mới nhất theo quyền/branch, query gateway rồi confirm kết quả đã xác minh |

`VnpaySandboxGateway.enabled()` gồm điều kiện được mở giao dịch mới và Return URL hợp lệ. `canSettle()` kiểm cấu hình merchant/key đủ để xác minh/đối soát. `verify` và `query` dùng canSettle, nên tắt `active` để ngừng start không tự làm mất khả năng xử lý giao dịch pending khi merchant/key vẫn còn hợp lệ.

`canonicalVnpay(params)` sort tên tham số và encode theo quy ước của adapter. `signVnpay` HMAC-SHA512 trên chuỗi ấy. `verify` kiểm chữ ký, merchant, kiểu tham số, reference, amount, status và transactionNo; kết quả trả là `reference, amount, success, transactionNo, responseCode`. Amount URL được nhân 100, adapter đổi về đơn vị VND trước khi đối chiếu repository.

Ở đây cần hiểu input/output và bước verify, không cần học thuộc toàn bộ danh sách tham số gateway. Không dùng trang Return hoặc chữ “thành công” trên UI làm bằng chứng thu tiền.

## 7 Hàm PrismaPaymentRepository.confirm ghi tiền an toàn

Nguồn: [paymentRepository.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/paymentRepository.ts).

`confirm(result)` chạy trong transaction. Nó tìm attempt theo reference, khóa invoice bằng `FOR UPDATE`, đọc lại attempt và invoice sau khóa, rồi kiểm amount khớp cả hai. Khóa invoice dùng cùng thứ tự với xác nhận tại quầy để hai đường không tự ghi đè nhau.

| Biến | Ý nghĩa |
| --- | --- |
| `candidate` | Attempt tìm ban đầu để biết invoice cần khóa |
| `attempt` | Attempt đọc lại sau khi khóa invoice |
| `invoice` | Hóa đơn hiện hành dưới cùng khóa |
| `result.success` | Kết quả từ adapter đã kiểm callback hoặc query gateway |
| `conflict` | Invoice đã không còn unpaid, hoặc attempt từng được chốt failed |

Các nhánh cần thuộc:

1. Không có attempt: trả `01`; sai tiền: `04`.
2. Attempt succeeded/review, hoặc failed nhận lại kết quả thất bại: trả `02`, không ghi effect lặp.
3. Kết quả thất bại mới: ghi attempt failed, trả `00` để báo đã xử lý thông báo.
4. Thành công nhưng invoice đã thay đổi hoặc attempt từng failed: ghi attempt review và notification cho admin; không ghi đè biên nhận tiền hiện có.
5. Thành công hợp lệ: attempt succeeded; invoice paid/vnpay; ghi PaymentEvent actor `system:vnpay`; ghi notification owner cùng transaction.
6. Transaction gặp lỗi: trả `99` để bên gọi có cơ hội retry.

`RspCode: '00'` nghĩa là hệ thống đã tiếp nhận/xử lý thông báo theo nhánh đó, không phải mọi nhánh đều “vừa thu tiền thành công”. Trong case conflict, có thể có tiền ở gateway cần xử lý nghiệp vụ, nên hệ thống chuyển review thay vì cho trả lần hai hoặc tự hoàn tiền.

Repository `prepare` giữ lại pending còn hạn. Pending đã hết hạn nhưng chưa có kết quả cuối không tự mở attempt khác; cần đối soát. Deadline 15 phút của attempt không chứng minh tiền chưa bị trừ.

### Hiển thị lỗi đối soát ở đúng màn hình

Nguồn: [AdminBillingPage.tsx](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/routes/admin/AdminBillingPage.tsx).

`reconcileError` giữ `{invoiceCode, message}` và được render với `role='alert'` ở trang danh sách, nơi người dùng bấm đối soát. Trước đây lỗi nằm ở state chỉ hiện trong modal khác; request lỗi nhưng người thu ngân không thấy thông báo. Khi ôn, nối mã HTTP lỗi → state lưu lỗi → vị trí render. Chỉ có catch/setError chưa đủ chứng minh UI báo lỗi được.

## 8 Hàm OwnerActivationService giữ hồ sơ khách tại quầy

Nguồn: [ownerActivation.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/ownerActivation.ts), [ownerActivationRepository.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/ownerActivationRepository.ts), [activationToken.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/security/activationToken.ts).

Khách tại quầy đã có ownerId/pet/booking nhưng chưa có credential. Kích hoạt phải bổ sung đăng nhập vào **hồ sơ cũ**, không đăng ký thêm owner làm đứt quan hệ dữ liệu.

`issue(actor, ownerId, input)` yêu cầu permission quản lý khách và xác nhận đã kiểm đúng khách. Hàm normalize email, sinh token, rồi `repository.run(ownerId, ...)` khóa row owner. Nó chặn hồ sơ đã có đăng nhập, kiểm email thuộc người khác, revoke invitation cũ và tạo invitation mới hết hạn 30 phút. Trả token thô cho người cấp; DB lưu tokenHash.

`inspect(input)` hash token và kiểm invitation bằng `usable`, trả email/expiry, không tiêu thụ mã. `activate(input)` kiểm token/password/confirm, tìm invitation, hash mật khẩu, rồi vào transaction theo ownerId, **đọc và kiểm lại** invitation sau khóa. Nó set credential, markUsed và revoke các invitation pending khác cùng transaction. Không trả JWT; khách đăng nhập riêng sau kích hoạt.

| Biến | Nghĩa |
| --- | --- |
| `generated.token` | Mã ngẫu nhiên 32 byte encode base64url, đưa cho đúng khách |
| `tokenHash` | SHA-256 để lookup mà không lưu token thô |
| `invitation` | Bản đọc trước transaction để tìm owner và kiểm sớm |
| `current` | Invitation đọc lại dưới khóa, mới là căn cứ chốt |
| `credentials` | Hash/salt mật khẩu, không phải mật khẩu thô |
| `now`, `expiresAt`, `usedAt`, `revokedAt` | Các mốc kiểm một mã còn dùng được hay không |

Hai browser cùng dùng mã: việc kiểm ngoài transaction đều có thể qua, nhưng sau khi serialize bằng owner lock, request đến sau sẽ thấy invitation đã dùng hoặc owner đã có login. Bởi vậy không thể chỉ kiểm `usedAt` một lần trước hash password rồi tin rằng mã dùng đúng một lần.

## 9 Hàm bệnh án kiểm tác giả và revision

Nguồn: [medicalRecords.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/medicalRecords.ts), [medicalRepository.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/persistence/medicalRepository.ts).

`MedicalRecordsService.create(actor, input)` kiểm quyền ghi, lấy pet/owner từ nguồn có thẩm quyền và gọi `author`. Doctor ký là chính mình; admin chọn doctor hoặc dùng doctor của appointment theo quy tắc. `doctorName` là snapshot tên tác giả khi ký, không phải tên client gửi tùy ý.

Nếu liên kết appointment, service kiểm appointment thuộc đúng pet/owner, branch scope cho thao tác ảnh hưởng lịch, và reservation không khóa nguồn. Trong cùng unit of work, nó tạo record, hoàn tất appointment theo system transition và ghi notification outbox. Các bước này cần nguyên tử để không có “bệnh án lưu rồi nhưng lịch không cập nhật” do một nửa transaction lỗi.

`update(actor,id,input)` lấy expectedRevision qua `revisionOf`, chặn đổi petId/ownerId/appointmentId và xây patch chỉ từ trường thực sự được gửi. `undefined` nghĩa không thay đổi; `null` chỉ được chấp nhận với trường nullable phù hợp. Repository chịu trách nhiệm kiểm revision dưới transaction và lưu audit revision. `history` có permission riêng và còn đọc được lịch sử của record đã xóa theo chính sách lưu vết.

## 10 Hàm createImage và medicalImageDto tách ảnh khỏi DB

Nguồn: [medicalRecords.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/medicalRecords.ts), [blobStore.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/blob/blobStore.ts), [blobCleanup.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/blob/blobCleanup.ts).

`createImage(actor,input)` kiểm quyền và input, giải mã/kiểm nội dung ảnh, xác nhận pet, tạo id/storageKey và sha256. Hàm PUT bytes lên object storage trước, rồi lưu row metadata. Row chỉ chứa claim như storageKey, mimeType, sizeBytes, sha256. Nếu ghi DB thất bại theo catch, nó thử xóa blob bù; crash giữa hai bước vẫn có thể để orphan và cần công cụ đối soát.

`medicalImageDto(image, blobs)` tạo URL ký từ storageKey của row đã được query theo quyền. DTO có url và urlExpiresAt, không phát secret key. `S3BlobStore.signedGetUrl` ký GET cho đúng object bằng endpoint browser truy cập được; bytes đọc trực tiếp từ object storage, không qua gateway.

TTL cấu hình mặc định 300 giây, range được constructor chấp nhận 30–900 giây. Thuật toán ký theo cửa sổ nhỏ để nhiều lần refresh có URL ổn định trong một đoạn; hãy dùng `urlExpiresAt` thực, không suy rằng mọi URL luôn còn đủ 300 giây tính từ lúc render. URL đã cấp còn có thể dùng đến hết hạn dù quyền trong DB đổi sau đó, trừ khi object/policy bị chặn ở storage.

`deleteImage` là soft delete theo retention: ảnh biến khỏi list nhưng metadata/object còn trong cửa sổ phục hồi; `restoreImage` có permission riêng. Cleanup chỉ purge theo chính sách và điều kiện đến hạn. Không có một transaction SQL tự rollback được một PUT hoặc DELETE S3 đã hoàn tất.

## 11 Kiểm soát quyền Notification cần một luồng riêng

Nguồn: [notificationScope.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/composition/notificationScope.ts), [Notification branchScope.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/notification/src/branchScope.ts), [sessions.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/notification/src/sessions.ts).

`notificationScopeHeaders(req)` lấy actor đã được Core kiểm và ký proof chi nhánh cho staff/doctor. `signBranchScope` gắn `sub`, `use`, branchIds, expiry 30 giây và **không có role**. `branchScopeVerifier` kiểm RS256, issuer/audience, key khi có, use, sub, expiry và dạng branchIds. `limitedToBranches` áp proof vào actor hoặc trả 403; không nhận header scope do client tự khẳng định.

Admin/owner đi theo quy tắc riêng; POST `/send` là ngoại lệ middleware branch proof vì kiểm quyền gửi qua Core authorize-send. Phần đọc inbox khác vẫn có proof. Do đó chuyển Clinic direct để đo Core hop không thể tự suy ra Notification cũng có thể direct với cùng cấu hình.

`sessionRevoked` tại Notification so token pwc/iat với mốc event thu hồi đã lưu local. Mốc local đến từ inbox và có thể trễ nếu event chưa được xử lý. Branch proof hiện hành và event thu hồi phiên là hai cơ chế phục vụ hai câu hỏi quyền khác nhau; không gọi mọi thao tác Notification “thu hồi tức thì”.

[Tiếp theo: câu hỏi bảo vệ và bài tập](07-cau-hoi-bao-ve-va-bai-tap.md).


---

# Câu hỏi bảo vệ và bài tập theo thành viên

Mỗi câu nên trả lời bằng thứ tự **vấn đề → ví dụ lỗi → cơ chế → hàm/biến → giới hạn**. Dùng đáp án làm các ý cần chạm tới, không học thuộc từng chữ. Phần chia tên là gợi ý người trả lời chính; cả nhóm cần hiểu được câu trả lời của nhau.

## 1 Câu hỏi trọng tâm của Keng

### K1 Vì sao tách ba service và đã đổi lấy điều gì

Core giữ tài khoản/pet/hotel/tài chính, Clinic giữ lịch/bệnh án/ảnh, Notification giữ hộp thư và xử lý sự kiện. Tách theo các quy tắc và transaction cần đi cùng nhau, tạo ownership DB và khả năng vận hành worker riêng. Đổi lại có HTTP đồng bộ, độ trễ sự kiện, nhiều trạng thái trung gian và khó vận hành hơn. Không khẳng định nhanh hơn monolith trên mọi workload.

**Hỏi tiếp:** tách module trước có ích gì? — Nó làm rõ nghiệp vụ và dependency trước khi thêm lỗi mạng. Ranh giới import và ranh giới process là hai việc khác nhau. [01](01-hanh-trinh-phat-trien.md).

### K2 Core vẫn là điểm phụ thuộc chung thì tách có ý nghĩa gì

Ownership DB, transaction và worker vẫn thật, nhưng availability Clinic chưa độc lập với Core vì ingress và quyền hiện hành. Core lỗi có thể khiến Clinic fail closed503 dù DB Clinic còn sống. Cần phân tích vùng lỗi nào được cách ly và đường đồng bộ nào còn coupling; không gọi hệ thống hoàn toàn tự trị.

**Hỏi tiếp:** bỏ Core proxy đã giải quyết chưa? — Chỉ bỏ một chặng; A/B vẫn có một lời gọi Core internal trên mỗi request Clinic. Local-read prototype là biến thể khác. [03](03-cqrs-hieu-nang-va-van-hanh.md).

### K3 Vì sao tạo hóa đơn cần operation thay vì chỉ gọi API Clinic

Sau tách không còn transaction SQL chung cho lịch và invoice. Operation lưu bền ý định, revision, payload và kết quả Core để sau timeout/crash vẫn tiếp tục được. Clinic prepare giữ reservation nguồn; Core commit invoice, terminal operation và outbox cùng DB; finalize/reconciler đóng vòng.

**Biến cần chỉ:** operationId, expectedRevision, snapshot, state, finalizedAt. **Hàm cần chỉ:** begin/resume/terminal/prepare/reconcileOnce. [04](04-ham-core-va-tich-hop.md).

### K4 Timeout sau prepare thì thả reservation luôn được không

Không biết Core đã commit hay chưa, nên không được dùng deadline HTTP làm bằng chứng abort. Thả sớm có thể cho undo lịch trong lúc invoice đã hoặc sắp commit. Giữ operation/reservation để truy tìm terminal có thẩm quyền; lease worker hết chỉ cho worker khác nhận việc, không hủy nghiệp vụ.

**Hỏi tiếp:** trả 202 có phải thành công? — Đã nhận xử lý nhưng chưa có kết quả cuối; UI giữ key/operation và kiểm tiếp. [04](04-ham-core-va-tich-hop.md), [06](06-ham-giao-dien-va-nghiep-vu.md).

### K5 Abort đến trước prepare thì chuyện gì xảy ra

Clinic giữ terminal ABORTED dù reservation chưa có. Prepare đến muộn thấy tombstone và bị chặn. Nếu chỉ release một reservation chưa tồn tại rồi bỏ qua, prepare muộn có thể tạo HELD cho operation đã hủy. `applyBillingTerminal` và `prepare` dùng chung nguồn trạng thái và khóa lịch. [04](04-ham-core-va-tich-hop.md).

### K6 Có transaction rồi vì sao hai người vẫn có thể đặt vượt chỗ

Hai transaction có thể cùng đọc còn một chỗ trước khi bên nào ghi. Cần constraint và thao tác khóa/cập nhật đúng trên row tài nguyên. Slot usage/room-night có CHECK capacity; khóa theo thứ tự để đếm và đổi row; pet/doctor có ràng buộc riêng. Availability không giữ chỗ. [02](02-bai-toan-va-quyet-dinh.md), [05](05-ham-booking-va-dong-thoi.md).

### K7 Tại sao cần shared và exclusive advisory lock khi đổi capacity

Admin có thể không nhìn thấy slot row mới đang nằm trong transaction booking chưa commit. Chỉ UPDATE các row đã thấy sẽ bỏ sót row đó, để capacity cũ tồn tại sau khi báo lưu thành công. Booking lấy shared lock theo branch/group; thay capacity lấy exclusive cùng key để chờ các row đang tạo, cập nhật cấu hình/row rồi cho booking sau đi tiếp.

**Hỏi tiếp:** có chặn mọi booking chạy song song không? — Shared lock không chặn shared khác; booking còn có thể chờ row slot trùng nhau. [05](05-ham-booking-va-dong-thoi.md).

### K8 Outbox và inbox có tạo exactly once không

Broker có thể giao lặp. Outbox tránh mất ý định giữa commit nghiệp vụ và publish; inbox unique eventId cùng transaction effect giúp cùng event không áp dụng effect lặp trong service nhận. Crash sau confirm hoặc sau consumer commit đều có thể làm message được giao lại. Đây là at-least-once delivery với effect được dedup theo thiết kế, không phải exactly-once toàn hệ thống.

**Hỏi tiếp:** ACK trước apply thì sao? — Có thể mất effect khi DB ghi lỗi. Retry republish phải confirm trước ACK gốc. [04](04-ham-core-va-tich-hop.md).

### K9 Vì sao pwc chặn được login dùng mật khẩu cũ đang chạy

Login lấy credential version cùng hash rồi verify. Token mang pwc của credential **đã verify**, nên password change xen giữa verify và sign làm token mang version cũ; lần kiểm tài khoản tiếp theo từ chối. Dùng iat mới của thời điểm ký có thể che cửa sổ đua. Token cũ không có pwc vẫn theo quy tắc iat theo giây. Commit của Keng: `9934ede`. [04](04-ham-core-va-tich-hop.md).

### K10 Vì sao đã chặn endpoint lịch mà vẫn lộ lịch ngoài chi nhánh

Endpoint bệnh án có `related.appointments` chứa ghi chú/lịch với scope khác bệnh án. Nếu chỉ scope items hoặc API lịch riêng, relation vẫn có thể lộ. Bản sửa `70e4d57` đưa branch scope vào query relation mà vẫn giữ quyền chia sẻ bệnh án toàn chuỗi theo nghiệp vụ. Cần rà items, related, counts và detail/mutation riêng. [05](05-ham-booking-va-dong-thoi.md).

### K11 Đã làm CQRS rồi gỡ thì phần nghiên cứu có giá trị gì

Giả thuyết tối ưu được triển khai và đo theo gate. B/A median khoảng 1,25 trong K2v2 không đạt yêu cầu ≤0,80; projection vẫn JOIN nguồn cho quyền và thêm chi phí ghi/worker/rebuild. Giữ phần không có lợi làm vận hành khó hơn. 23/10 tắt mặc định, 28/10 gỡ runtime khỏi main; không phải hiện tại chỉ cần bật flag.

**Hỏi tiếp:** còn DirectoryProjection thì sao? — Nó là dữ liệu tham chiếu/tìm kiếm, khác appointment read projector. [03](03-cqrs-hieu-nang-va-van-hanh.md).

### K12 Có thể hứa thêm replica sẽ tăng throughput và resize không lỗi không

Chỉ được nói theo lượt đo. Một Core có thể là nút nghẽn, thêm Clinic không tự giúp; Core hop và quyền đồng bộ phải đo riêng. Compose một VM không tự tạo HA. Resize đã có lỗi request, health gate/proxy refresh không chứng minh zero-loss; cần cửa sổ bảo trì và đối soát ghi. P18 chưa merge runtime, 146 ms là một quan sát thu hồi trên prototype, không phải SLA. [03](03-cqrs-hieu-nang-va-van-hanh.md).

## 2 Câu hỏi chính của Nguyenquanghong

### H1 Return và IPN khác nhau ở trách nhiệm gì

Return đi qua browser và chỉ cung cấp thông tin xác minh. IPN là đường tiếp nhận kết quả được adapter kiểm signature/merchant/amount/status, rồi repository confirm dưới khóa. Return không tự cập nhật paid; người dùng có thể đóng tab mà kết quả gateway vẫn cần được xử lý. [06](06-ham-giao-dien-va-nghiep-vu.md).

### H2 IPN hợp lệ nhưng sai tiền thì sao

Gateway adapter xác minh dữ liệu và quy đổi đơn vị. Repository còn so amount với **attempt lẫn invoice** sau khi khóa invoice. Sai trả RspCode 04, không đổi invoice paid. Chữ ký đúng không thay được kiểm reference/merchant/số tiền/trạng thái phù hợp. [06](06-ham-giao-dien-va-nghiep-vu.md).

### H3 VNPay thành công muộn sau khi thu cash thì sao

Confirm khóa invoice, đọc lại trạng thái. Nếu invoice không còn unpaid hoặc attempt từng failed, ghi attempt review và báo admin; không ghi đè receipt cash, không tự hoàn tiền. Cần đối soát thực tế; hệ thống hiện chưa có luồng refund tự động. [06](06-ham-giao-dien-va-nghiep-vu.md).

### H4 IPN gửi lặp có nhân receipt không

Kiểm trạng thái terminal attempt dưới cùng invoice lock làm lần lặp trả already confirmed, không chèn PaymentEvent nữa. Receipt mới cho kết quả thành công hợp lệ dùng actor `system:vnpay` và cùng transaction với invoice paid/notification outbox. Thời điểm ghi receipt là lúc hệ thống ghi nhận, không tự bằng lúc ngân hàng thu tiền. [06](06-ham-giao-dien-va-nghiep-vu.md).

### H5 Tắt VNPay rồi có bỏ qua kết quả pending không

Ở code đã sửa, `enabled` dùng cho mở mới, còn `canSettle` cho verify/query khi merchant và key vẫn hợp lệ. Tắt active không tự bỏ callback giao dịch cũ. Nếu cấu hình key/merchant không còn hợp lệ thì không thể giả vờ xác minh được kết quả. Đây là một thay đổi cụ thể trong `71a9022`. [06](06-ham-giao-dien-va-nghiep-vu.md).

### H6 API lỗi đã catch thì UI chắc hiện thông báo chưa

Phải xem state và nơi render. Reconcile từ danh sách nhưng chỉ set lỗi trong modal không mở thì người dùng không thấy. `reconcileError` riêng, gắn invoiceCode/message và alert tại danh sách giải đúng điểm đó. Kiểm lại thao tác lỗi và retry, không chỉ xem request trả status. [06](06-ham-giao-dien-va-nghiep-vu.md).

## 3 Câu hỏi Clinic và UI để kiểm thử và demo

### C1 Retry tạo lịch với cùng key nhưng nội dung mới thì sao

Clinic scope key theo actorId/operationType/key. Hash canonical khác trả 409; cùng hash trả response đã commit. Nếu write rollback thì dấu dedup cũng rollback, lần thử sau có thể thực hiện lại. Hai key khác không thuộc cùng một ý định theo dedup. [05](05-ham-booking-va-dong-thoi.md).

### C2 Hai nhân viên cùng revision thì ai thắng

Người giữ khóa và ghi trước tăng revision. Người sau đọc dưới khóa rồi so expectedRevision cũ, nhận409 để xem lại. UI revision giúp phát hiện ý định dựa trên dữ liệu cũ; row lock bảo vệ kiểm và ghi. Không dùng cập nhật mù theo request đến sau. [05](05-ham-booking-va-dong-thoi.md).

### C3 Vì sao save bệnh án liên quan đến trạng thái lịch

Nghiệp vụ tạo bệnh án liên kết có thể hoàn tất lịch. Clinic ghi record, hoàn tất lịch và notification outbox trong unit of work; lỗi thì rollback cùng nhau. Tác giả từ actor/quy tắc chỉ định doctor, không tin tên doctor từ form. [06](06-ham-giao-dien-va-nghiep-vu.md).

### C4 Abort fetch là đủ chặn response cũ chưa

Chưa. Hook còn kiểm current key, sequence, mounted và token. Request cũ có thể đã có callback trước lúc abort; kiểm thế hệ query và phiên trước setState mới là lớp bảo vệ kết quả. Cần nói được case đổi filter lẫn case đổi tài khoản. [06](06-ham-giao-dien-va-nghiep-vu.md).

### C5 Trang có 20 dòng thì dashboard đếm 20 được không

Không. Items là trang hiện tại; total/counts/aggregate có ngữ nghĩa riêng. Calendar cần tổng toàn tháng, bộ chọn quan hệ phải tìm qua API chứ không chỉ tìm pet đã tải. usePagedList reset page theo filter và tự đưa về trang hợp lệ, không biến client thành nguồn tổng đếm. [06](06-ham-giao-dien-va-nghiep-vu.md).

### C6 HTTP timeout tạo invoice thì bấm lại thế nào

Giữ intent/key/operation cũ; tra kết quả hoặc replay cùng key. useInvoiceOperation giữ trạng thái trong sessionStorage và kiểm pending có giới hạn mỗi lượt. Không xóa intent và tạo key mới chỉ vì chưa biết kết quả; không thông báo “thất bại chắc chắn” khi server có thể đã commit. [04](04-ham-core-va-tich-hop.md), [06](06-ham-giao-dien-va-nghiep-vu.md).

## 4 Bài tập lần theo hàm và biến

### Bài 1 Cùng key và cùng payload

Giả sử transaction A của `deduplicated` đã commit appointment X, nhưng client không nhận response. Client B cùng actor/operation/key/payload đến sau. **Tự ghi:** `inserted`, `old.requestHash`, giá trị được return, callback write có chạy không.

**Đáp án:** insert conflict, đọc row cũ, hash khớp, return responsePayload của X; write không chạy lại. Nếu A chưa commit, cần xét chờ unique conflict trong DB, không giả sử B tự đọc được row response tạm chưa commit.

### Bài 2 Hai số revision

UI thấy `expectedRevision=4`; DB sau khóa có `statusRevision=5`. Input gửi cùng trạng thái hiện tại. **Hỏi:** hàm change có thể coi là no-op và bỏ revision không?

**Đáp án:** không theo luồng hiện tại; revision kiểm trước nhánh from===to, nên409. Đây là lý do phải đọc thứ tự câu lệnh thay vì đoán từ tên hàm.

### Bài 3 Ba trạng thái thanh toán

`invoice.paymentStatus='paid'` do cash, attempt pending, callback mới có `success=true` và amount đúng. **Tự ghi:** biến conflict, status attempt mới, có đổi invoice/paymentEvent cash không.

**Đáp án:** conflict=true, attempt review và thông báo admin; không ghi đè invoice paid/cash, không tạo receipt VNPay như một lần thu hợp lệ không xung đột.

### Bài 4 Một request query đã cũ

Request A có sequence 8/keyA. Request B bắt đầu sequence 9/keyB và trả trước. Sau đó A trả. **Hỏi:** A có được setState dù fetch của nó chưa abort kịp không?

**Đáp án:** không, isCurrent không khớp sequence/key. Đổi token còn có thêm điều kiện session/token, nên không chỉ dựa trên số thứ tự.

### Bài 5 Đổi sức chứa và row chưa thấy

Booking A đã đọc capacity cũ và đang insert slot mới chưa commit; admin B muốn hạ capacity. **Hỏi:** khóa trên row capacity hiện có có đủ bảo vệ mọi row usage tương lai không?

**Đáp án:** phải xét giao thức shared/exclusive lock hiện dùng. B đợi A hoàn tất rồi cập nhật các usage row đã trở nên visible; A đến sau B phải chờ và đọc cấu hình mới. CHECK vẫn chặn hạ capacity dưới số đã đặt. [05](05-ham-booking-va-dong-thoi.md).

## 5 Buổi diễn tập của nhóm

Trước mắt Keng và Hồng thay phiên giải thích, hỏi “lỗi ở giữa thì sao” và mở source xác nhận. Khi copilot trở lại có thể nhận vai đối chiếu case/test result. Đổi vai sau ba câu. Điểm đạt là đúng chức năng và phạm vi, không phải dùng nhiều thuật ngữ.

| Mức | Dấu hiệu |
| --- | --- |
| Cần học lại | Chỉ nhớ tên technology/pattern; không biết dữ liệu thuộc DB nào |
| Nắm luồng | Chỉ được input, output và thứ tự hàm; còn yếu lỗi/crash |
| Đủ bảo vệ | Chỉ đúng biến, transaction/khóa/constraint, lỗi và đường tiếp tục |
| Nắm sâu | Giải thích phương án khác, đánh đổi và bằng chứng nào chưa đủ để kết luận |

Trước khi chốt slide, đối chiếu con số với [03](03-cqrs-hieu-nang-va-van-hanh.md) và cách dùng nguồn với [09](09-kiem-dinh-va-nguon.md). Không dùng ví dụ giả định trong bài tập làm kết quả test của hệ thống.


---

# Bản đồ hàm biến và thuật ngữ để tra cứu

Khi cần hiểu một hàm, tìm tên bằng chức năng tìm kiếm của editor trong file được dẫn. Đọc caller trước, chữ ký và biến chính sau, cuối cùng đọc port/repository hoặc helper mà hàm gọi. Các tên cùng nhau trong bảng có thể là nhiều method của một lớp, không phải một hàm dài.

## 1 Bản đồ hàm theo câu hỏi nghiệp vụ

| Câu hỏi | Hàm hoặc lớp cần mở | Nơi đọc và biến cần theo |
| --- | --- | --- |
| Core được lắp thế nào? | createCoreApp | [coreApp.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/composition/coreApp.ts): settings, runtime, clinical, app.locals.domains |
| Quyền tài khoản còn hiện hành không? | currentAccount | [middleware](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/middleware/currentAccount.ts): actor, account, req.auth |
| Login dùng credential phiên bản nào? | ownerLogin, adminLogin | [auth.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/auth.ts): user, passwordChangedAt |
| Token cũ bị thu hồi thế nào? | signToken, issuedBeforePasswordChange | [token.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/lib/token.ts): pwc, iat, credentialChangedAt |
| Gửi HTTP sang Clinic ra sao? | serviceProxy, send | [serviceProxy.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/gateway/serviceProxy.ts): target, actorHeaders, response |
| Khi nào chặn gọi dependency? | CircuitBreaker.run | [circuitBreaker.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/runtime/src/circuitBreaker.ts): current, failures, generation, probing |
| Tạo hóa đơn lịch bắt đầu từ đâu? | AppointmentInvoices.begin | [appointmentInvoices.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/appointmentInvoices.ts): payload, hash, op |
| Tiếp tục operation sau sự cố? | resume, reconcileOnce | [appointmentInvoices.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/appointmentInvoices.ts): snapshot, attempts, finalizedAt |
| Ai bảo vệ commit và abort cạnh tranh? | PrismaBillingOperationStore.terminal | [store](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/appointmentBillingRepository.ts): tx, op, FOR UPDATE |
| Clinic giữ lịch cho invoice thế nào? | AppointmentBilling.prepare | [runtimeBilling.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/persistence/runtimeBilling.ts): operationId, revision, old, snapshot |
| Đóng reservation theo kết quả nào? | applyBillingTerminal | [runtimeBilling.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/persistence/runtimeBilling.ts): evidence, old, r, state |
| Trả202 ở đâu? | mountAppointmentBilling | [route](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/routes/appointmentBilling.ts): running, timer, outcome, result |
| Phát outbox trong một lượt? | BaseOutboxRelay.once | [relay.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/messaging/src/relay.ts): leaseOwner, claimed, confirmed, failed |
| Retry/DLQ/ACK thực hiện ở đâu? | consumeEvents, handle | [consumer.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/messaging/src/consumer.ts): attempt, target, pending, disconnected |
| Ghi thông báo mà không effect lặp? | NotificationInbox.apply | [inbox.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/notification/src/inbox.ts): event, inserted, p |
| Nhận directory và billing event? | ClinicInbox.apply | [Clinic inbox](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/messaging/inbox.ts): projection, sourceVersion, inserted |
| Lắp transaction Clinic? | clinicUseCases | [useCases.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/useCases.ts): db, tx, directory |
| Chống POST Clinic lặp? | deduplicated | [dedup.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/persistence/dedup.ts): actorId, operationType, key, hash, old |
| Quy tắc tạo lịch nằm đâu? | AppointmentService.create | [appointments.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/appointments.ts): pet, branch, date, time |
| Chặn owner chọn giờ đã qua? | ownerSlotNotStarted | [appointments.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/appointments.ts): actor, date, time, now |
| Chống đặt phòng lặp và tính giá? | HotelBookingsService.create | [hotelBookings.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/hotelBookings.ts): nights, totalAmount, fingerprint, prior |
| Giữ capacity slot? | appointment_schedule_sync | [migration](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/prisma/migrations/20261201000200_slot_usage_index_and_capacity_lock/migration.sql): old_slots, new_slots, booked, capacity |
| Đổi capacity slot không bỏ sót row? | appointment_capacity_set | [migration](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/prisma/migrations/20261201000200_slot_usage_index_and_capacity_lock/migration.sql): p_branch, p_group, p_capacity, p_from |
| Giữ capacity phòng theo đêm? | hotel_room_nights_sync | [migration](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/prisma/migrations/20261201000300_hotel_capacity_change_lock/migration.sql): was_active, is_active, counted |
| Đổi capacity hotel? | PrismaHotelCapacityRepository.set | [repository](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/hotelCapacityRepository.ts): roomType, capacity, from, branchId |
| Chuyển trạng thái và hoàn tác? | BookingLifecycleService.change, undo | [Clinic](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/bookingLifecycle.ts), [Core](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/bookingLifecycle.ts): from, to, rule, expectedRevision |
| UI hiện action theo rule nào? | allowedActions, manualTransition | [contracts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/packages/contracts/src/bookingLifecycle.ts): kind, status, role, guards |
| Branch filter có được mở rộng quyền? | branchFilter, assertInBranchScope | [branchScope.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/domain/branchScope.ts): scope, requested |
| Relation bệnh án được scope thế nào? | list và truy vấn related | [authoritativeLists.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/queries/authoritativeLists.ts): branches, appointments, related |
| Một request browser được bảo vệ phiên? | request | [apiClient.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/apiClient.ts): token, sessionSignal, response |
| Loại response cũ khỏi state? | useApiQuery, load, isCurrent | [useApiQuery.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/useApiQuery.ts): key, sequence, mounted, flight |
| Tải trang và filter? | usePagedList | [usePagedList.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/usePagedList.ts): position, page, pageSize, params |
| Client giữ key khi chưa biết kết quả? | useRequestIntent | [useRequestIntent.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/useRequestIntent.ts): current, payload, token, key |
| Hóa đơn pending tồn tại qua reload? | useInvoiceOperation, run | [hook](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/frontend/src/services/useInvoiceOperation.ts): scope, intent, operationId, result |
| VNPay start/Return/IPN/query? | PaymentsService | [payments.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/payments.ts): attempt, result, reply |
| Xác minh thông tin gateway? | VnpaySandboxGateway.verify, query | [vnpay.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/security/vnpay.ts): params, signature, reference, amount |
| Paid hoặc review được ghi thế nào? | PrismaPaymentRepository.confirm | [paymentRepository.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/infrastructure/persistence/paymentRepository.ts): candidate, attempt, invoice, conflict |
| Kích hoạt hồ sơ có sẵn? | OwnerActivationService.issue, activate | [ownerActivation.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/application/services/ownerActivation.ts): generated, invitation, current, credentials |
| Ghi bệnh án và tác giả? | MedicalRecordsService.create, author, update | [medicalRecords.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/medicalRecords.ts): pet, author, data, expectedRevision |
| Tạo ảnh và cấp URL? | createImage, medicalImageDto | [medicalRecords.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/application/services/medicalRecords.ts): bytes, storageKey, sha256, signed |
| Ký URL đọc object? | S3BlobStore.signedGetUrl | [blobStore.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/blob/blobStore.ts): signedAt, scope, expiresAt |
| Notification nhận branch scope từ đâu? | notificationScopeHeaders, limitedToBranches | [Core proof](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/backend/src/composition/notificationScope.ts), [verify proof](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/notification/src/branchScope.ts): actor, proof, branchIds |
| Đọc activity source hay cached? | ClinicActivityQueries | [clinicActivity.ts](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/services/clinic/src/infrastructure/queries/clinicActivity.ts): mode, cache, pending, sources |

## 2 Những tên biến giống nhau nhưng khác nghĩa

| Cặp khái niệm | Phân biệt cần nhớ |
| --- | --- |
| actorId và ownerId | Người thao tác khác chủ sở hữu hồ sơ; staff có thể tạo thay owner |
| operationId và invoiceId | Yêu cầu lập hóa đơn khác hóa đơn đã phát hành |
| invoiceId và attempt.id | Khoản phải thu khác lần giao tiếp payment gateway |
| eventId và aggregateId | Sự kiện cụ thể khác thực thể mà sự kiện mô tả |
| requestHash và Idempotency-Key | Dấu nội dung khác định danh ý định; key giống mà hash khác phải được xét xung đột |
| expectedRevision và statusRevision | Phiên bản client đã thấy khác phiên bản hiện hành dưới khóa |
| sourceVersion và statusRevision | Phiên bản dữ liệu directory khác phiên bản trạng thái booking |
| snapshot và source | Snapshot đã chụp/giữ cho một quyết định khác nguồn hiện tại có thể đổi |
| leaseUntil và reservation | Quyền worker xử lý tạm khác khóa nghiệp vụ giữ nguồn |
| terminalAt và finalizedAt | Core đã quyết định khác vòng phối hợp đã được ghi nhận hoàn tất |
| pwc và iat | Phiên bản credential theo ms khác thời điểm phát token theo giây |
| branchIds null và mảng | Null trong cơ chế scope nghĩa toàn chuỗi; mảng có phần tử là giới hạn. Permission/owner scope vẫn áp dụng |
| total và items.length | Tổng sau filter khác số dòng của trang hiện tại |
| computedAt và asOf | Mốc snapshot phía server khác mốc client chấp nhận response; cả hai cần diễn giải theo contract |
| URL TTL và thời gian còn lại | URL có thể ký theo đầu cửa sổ; xem expiresAt, không cộng TTL mù từ lúc render |

## 3 Thuật ngữ dùng trong bộ ôn

| Thuật ngữ | Cách hiểu trong dự án |
| --- | --- |
| Invariant | Điều nghiệp vụ phải luôn đúng, ví dụ không vượt capacity |
| Race condition | Kết quả sai phụ thuộc hai thao tác xen kẽ, dù từng thao tác riêng có vẻ hợp lệ |
| Transaction | Nhóm thao tác DB commit/rollback cùng nhau trong một database |
| Atomicity | Không để một nửa nhóm thao tác trong transaction thành công |
| Row lock | Giữ quyền thay đổi một row để kiểm/ghi có thứ tự với bên tranh chấp |
| Advisory lock | Khóa theo key do ứng dụng/giao thức quy ước, ví dụ branch/resource group |
| Shared và exclusive lock | Shared cùng tồn tại; exclusive phải chờ các bên giữ cùng key và chặn bên mới theo quy tắc khóa |
| Constraint | Chốt DB như CHECK, unique, exclusion; nhiều replica cùng phải tuân thủ |
| Trigger | Hàm DB chạy theo thay đổi row/bảng, ví dụ cập nhật booked theo slot |
| Unit of Work | Cách application gom các repository/writer vào cùng transaction |
| Port và adapter | Interface khả năng mà nghiệp vụ cần và implementation Prisma/HTTP thật |
| Composition root | Nơi lắp dependency, ví dụ createCoreApp hoặc clinicUseCases |
| DTO | Dữ liệu được chọn/định dạng để trả API, không mặc nhiên toàn bộ row DB |
| Idempotency | Gửi lại cùng ý định đã xử lý không tạo thêm effect theo phạm vi cơ chế đó |
| Dedup | Phát hiện đã xử lý bằng key/eventId và chốt unique tương ứng |
| Outbox | Ý định phát event ghi cùng transaction nghiệp vụ |
| Inbox | Dấu event đã xử lý ghi cùng transaction effect |
| ACK | Báo broker message đã được xử lý/chuyển tiếp theo giao thức consumer |
| Publisher confirm | Broker xác nhận nhận publish; không chứng minh consumer đã commit |
| Retry và backoff | Thử lại và tăng khoảng chờ để không dồn tải lên dependency lỗi |
| DLQ | Queue giữ message không xử lý được theo chính sách retry, cần xem xét/replay có kiểm soát |
| Lease | Quyền tạm để worker nhận xử lý một việc, có thể hết hạn và nhận lại |
| Saga trong billing | Phối hợp nhiều transaction local bằng trạng thái bền và bước tiếp tục/bù phù hợp |
| Reservation | Nguồn Clinic được giữ để không đổi trong lúc lập invoice |
| Tombstone | Dấu terminal/xóa còn giữ để chặn event hoặc thao tác muộn hồi sinh trạng thái cũ |
| Reconciliation | Đối chiếu bằng chứng giữa các phía để đưa việc chưa xong về trạng thái xác định |
| Fail closed | Khi chưa xác minh được quyền thì từ chối, không tự cấp rộng để tiếp tục |
| Circuit breaker | Tạm ngừng gọi dependency nhiều lỗi, rồi thăm dò phục hồi |
| CQRS | Tách cách/mô hình đọc với ghi; lợi ích phải đo kèm tính đúng và chi phí vận hành |
| Projection | Bản sao dữ liệu được xây từ nguồn/sự kiện cho một nhu cầu cụ thể |
| Authoritative source | Nguồn có thẩm quyền về dữ liệu/quyết định đang hỏi |
| TTL | Khoảng tồn tại hoặc độ mới cho phép; hết TTL không tự kết luận nghiệp vụ thất bại |
| Claim Check | DB giữ metadata/key, bytes lớn nằm ngoài DB |
| Presigned URL | URL có chữ ký và hạn dùng cho thao tác object cụ thể |
| p95 | Mốc 95% mẫu không chậm hơn nó; vẫn có 5% mẫu chậm hơn |
| Throughput | Số request/nghiệp vụ hoàn tất trên đơn vị thời gian theo workload cụ thể |
| Virtual user | Tác nhân tải giả lập theo kịch bản, không tương đương số khách thực được chứng nhận |
| RTO | Thời gian khôi phục dịch vụ theo định nghĩa đã chốt; restore DB 12 giây không tự là RTO toàn stack |
| RPO | Khoảng dữ liệu có thể mất tính theo thời gian so với mốc khôi phục hợp lệ; phụ thuộc lịch backup và bản sao còn dùng được |
| ADR | Bản ghi quyết định kiến trúc, gồm lý do, lựa chọn và đánh đổi |

## 4 Phân biệt các mã chặng

Pha1/Pha2 nói về giai đoạn phát triển lớn. P0–P7 là lộ trình tách service và chuyển dữ liệu. MốcH là bàn giao. H0/H1/H3 là snapshot ở bridge study. CQRS có các lộ trình/nhãn riêng như Q và D. ADR-P16/P18 là mã quyết định, không phải P16/P18 trong kế hoạch tách ban đầu.

Khi nghe một mã, hỏi nó thuộc **kế hoạch**, **snapshot**, **quyết định** hay **lượt đo**. Không nối các mã giống chữ thành một timeline duy nhất nếu nguồn không nói như vậy.


---

# Nguồn, phiên bản và giới hạn của bộ ôn

Bản chia sẻ được chuẩn bị ngày 03/12/2026 từ bộ ôn ngày 02/12. Mã nguồn được đối chiếu ở commit [`d6214d2`](https://github.com/Nguyenquanghong/Pet-healthcare/commit/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18). Liên kết source và báo cáo trong các chương được ghim vào mốc này để cả nhóm đọc cùng phiên bản. Khi chạy ứng dụng hoặc test trên phiên bản khác, ghi lại SHA thực tế.

## Phạm vi

Các chương 01–08 giải thích hành trình, bài toán, hàm/biến và cách tự hỏi. Chương 00 cùng phiếu cá nhân giao phần học. Nội dung lịch sử và kết quả đo là tư liệu tại mốc đã ghi; việc xuất bản bộ ôn không tạo thêm một lượt chạy test, sandbox, database, Docker hay benchmark mới.

## Các điều phải phân biệt khi trình bày

- Appointment CQRS projection từng được tắt mặc định ngày 23/10 rồi gỡ runtime ngày 28/10. DirectoryProjection còn tồn tại phục vụ mục đích khác. Không mô tả projector cũ như runtime hiện hành chỉ cần bật flag.
- Prototype local-read authorization ADR-P18 và thử resize drain là các thử nghiệm có phạm vi riêng. Có runner hoặc báo cáo trên main không đồng nghĩa runtime thử nghiệm đã được gộp.
- Timeout billing chưa xác định kết quả; không tự thả reservation hoặc tạo ý định mới khi chưa tra/reconcile operation cũ.
- Chữ ký payment đúng chưa đủ: vẫn phải kiểm reference, merchant, số tiền và trạng thái. Return không tự ghi invoice paid.
- Mỗi số đo phải đi cùng phiên bản, môi trường, workload và giới hạn. Quan sát thu hồi 146 ms không phải SLA; nhiều replica trên một VM chưa phải HA đa-node.
- Ví dụ minh họa, fixture và test mock phải được gọi đúng tên; chỉ báo PASS/FAIL/SKIP cho lượt chạy đã có bằng chứng.

## Nguồn dùng để kiểm lại

| Mục đích | Nguồn |
| --- | --- |
| Kiến trúc cập nhật của repo | [Mục lục kiến trúc](../phase2-architecture/README.md) |
| Sơ đồ và ownership tại mốc học | [Data ownership](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/04-data-ownership.md), [runtime flows](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/05-runtime-flows.md) |
| Giao dịch và bất biến | [Contracts and consistency](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/02-contracts-and-consistency.md) |
| Quyết định còn chi phối hệ thống | [ADR index](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/07-adr-index.md) |
| CQRS | [ADR-CQRS-06](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/cqrs/evidence/adr-cqrs-06.md), [chốt CQRS](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/cqrs/FINAL-CQRS-20261023.md) |
| VM, Core hop và prototype | [ADR-P16](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [hỏi đáp](https://github.com/Nguyenquanghong/Pet-healthcare/blob/d6214d2dfaed05fa4ad0dd3cf9d14733b5b2af18/docs/phase2-architecture/14-bao-ve-hoi-dap.md) |
| Tìm hàm và biến | [Bản đồ hàm và thuật ngữ](08-ban-do-ham-va-thuat-ngu.md) |

Ưu tiên source và contract đúng phiên bản, rồi ADR/báo cáo có ngày và SHA tương ứng. Một finding audit cũ hoặc ghi chú lịch sử không tự chứng minh lỗi vẫn tồn tại trên bản đang chạy.
