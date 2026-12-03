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
