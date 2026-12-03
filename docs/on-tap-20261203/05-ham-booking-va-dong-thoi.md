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
