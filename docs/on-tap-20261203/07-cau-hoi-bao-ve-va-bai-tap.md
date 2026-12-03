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
