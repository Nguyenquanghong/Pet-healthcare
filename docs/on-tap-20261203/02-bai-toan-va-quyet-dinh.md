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
