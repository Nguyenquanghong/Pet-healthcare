# Data ownership

Nguyên tắc ([NFR05](../../phase2-plan/06-functional-nonfunctional-requirements.md)): mỗi service có database, migration, Prisma client và credential riêng. Runtime không SQL/join vào DB service khác. Bản sao directory phục vụ tra cứu; không là nguồn quyết định quyền.

## Entity → service

| Service | Nguồn thật và dữ liệu kỹ thuật đang dùng | Schema |
| --- | --- | --- |
| **Core** | User/OwnerActivation, Pet, Branch và phân công chi nhánh trong User; HotelBooking/HotelBookingRequest, HotelRoomCapacity/HotelRoomNight, DailyCareNote, RescueReport; Invoice/InvoiceItem, PaymentAttempt/PaymentEvent; BookingStatusEvent của Hotel; AppointmentBillingOperation và OutboxEvent | [Core schema](../../backend/prisma/schema.prisma) |
| **Clinic & Scheduling** | Appointment, AppointmentResourceGroup/AppointmentTypePolicy, AppointmentBranchCapacity và các bảng AppointmentSlotUsage/AppointmentPetSlot/AppointmentDoctorSlot; MedicalRecord/MedicalRecordRevision; MedicalImage/MedicalImageDeletion/BlobCleanup; BookingStatusEvent của appointment; AppointmentReservation/AppointmentBillingTerminal; RequestDedup, OutboxEvent/InboxEvent và DirectoryProjection | [Clinic schema](../../services/clinic/prisma/schema.prisma) |
| **Notification** | Notification, InboxEvent, RequestDedup và SessionRevocation | [Notification schema](../../services/notification/prisma/schema.prisma) |

Clinic dùng `starts_at`/`ends_at` do trigger tính và slot 30 phút để bảo vệ pet/bác sĩ/sức chứa khi ghi đồng thời. Bệnh án có revision và tác giả được xác định theo quyền hiện hành; revision history được ghi cùng thay đổi. Ảnh lưu object S3, metadata/claim/audit/cleanup trong DB Clinic. Xem [chức năng và chi nhánh](11-application-behavior.md), [runtime flows](05-runtime-flows.md) và [ADR ảnh](../../phase2-plan/cqrs/evidence/adr-aq09-medical-images.md).

**Khám và Spa cùng Clinic:** slot pet phải được kiểm trên mọi loại lịch; tạo bệnh án gắn lịch và hoàn tất lịch phải atomic. Giữ một DB tránh giao dịch phân tán cho hai quy tắc này; tải khám/Spa vẫn dùng chung tài nguyên Clinic.

## Schema còn giữ để tương thích

`backend/prisma/schema.prisma` còn model Appointment, MedicalRecord/Image và Notification vì giữ migration chain và runtime legacy cho kiểm thử/đối chứng. Khi cấu hình `CLINIC_SERVICE_URL`, Core không mount repository lâm sàng. Chế độ Compose strict trên storage mới từ chối Core còn dữ liệu Notification/lâm sàng chưa chuyển; dữ liệu đang dùng cần quy trình backup, import và đối soát trong [runbook migration](../../deploy/phase2/migration-runtime.md).

[Schema Core proof](../../backend/prisma/phase2/schema.prisma) có ProofInvoice/BillingOperation/OutboxEvent và client generated riêng cho harness cô lập. ProofAppointment/BillingReservation trong Clinic cũng phục vụ proof; không thay model Appointment/AppointmentReservation của public runtime.

Clinic vẫn khai báo ClinicReadRevision, ReadProjectionGeneration, ReadProjectionControl, AppointmentReadRow, AppointmentQueryEpoch, ReadRebuildRun, AppointmentDailySummary và ClinicActivityControl để giữ migration chain. Chúng **không phải đường đọc CQRS đang chạy**: application không có projector/read worker, đọc danh sách từ bảng nguồn và activity dùng source/cached. Runtime không ghi các bảng projection đã nghỉ; AppointmentQueryEpoch còn trigger tăng counter nhưng application không đọc nó. Nguồn: ghi chú ngay trong [Clinic schema](../../services/clinic/prisma/schema.prisma), [ADR-CQRS-06](../../phase2-plan/cqrs/evidence/adr-cqrs-06.md) và [migration A](../../deploy/phase2/migration-a-runbook.md).

## Tham chiếu chéo service

| Nhu cầu | Cơ chế | Ranh giới |
| --- | --- | --- |
| Clinic tìm kiếm tên/quan hệ owner, pet, staff và trả related | DirectoryProjection cập nhật từ `directory.*` có sourceVersion; hydrate qua Core directory HTTP nội bộ với credential riêng | Không đọc bảng User/Pet Core, không lấy projection làm quyền cuối cùng |
| Core lập invoice appointment | Core operation phối hợp Clinic reservation qua HTTP nội bộ và event `billing.*`; snapshot nguồn lưu trên invoice | Không dùng 2PC DB; không release reservation chỉ vì timeout |
| Tạo thông báo từ nghiệp vụ | Producer ghi `notification.requested.v1` vào outbox cùng transaction; Notification inbox xử lý idempotent | Notification không SQL sang User/Appointment |
| Thu hồi phiên tại Notification | Core phát sự kiện thu hồi; consumer queue identity cập nhật SessionRevocation | Public key xác minh JWT không tự cung cấp trạng thái tài khoản hiện hành |

Chi nhánh có ID thống nhất toàn hệ thống nhưng không có DB riêng từng chi nhánh. Lịch nằm trong Clinic, Hotel/hóa đơn trong Core mang ngữ cảnh chi nhánh. Snapshot/tham chiếu service không tạo foreign key SQL xuyên database.

## Quyền DB runtime

[runtimeGrantStatements](../../tools/phase2/p7-cutover.mjs) tạo ACL cho runtime của stack rehearsal/cutover theo danh mục model trong [p7-manifest.mjs](../../tools/phase2/p7-manifest.mjs):

- Thu hồi quyền cũ trên bảng và sequence, rồi cấp SELECT trên danh sách bảng runtime/migration của service.
- Chỉ cấp INSERT/UPDATE/DELETE trên các bảng nghiệp vụ/kỹ thuật được phép ghi. Core có quyền dùng sequence mã chuyển khoản.
- Clinic chỉ được INSERT vào MedicalRecordRevision và MedicalImageDeletion: lịch sử audit là append-only đối với runtime role.
- Clinic chỉ SELECT các bảng projection đã nghỉ và AppointmentQueryEpoch; xóa cả column grant `ReadProjectionControl.lockAnchor` còn sót từ cấu hình cũ.
- Các bảng chính sách/sức chứa/slot Clinic chỉ SELECT. Trigger `appointment_schedule_sync` và hàm `appointment_capacity_set` dùng SECURITY DEFINER để thực hiện thay đổi với khóa/constraint tương ứng.

Strict Compose tạo `core_app` ít quyền bằng [core.sql](../../deploy/phase2/db-roles/core.sql), được sinh từ cùng danh mục ACL bởi [db-roles.mjs](../../tools/docker/db-roles.mjs). Clinic/Notification local trong Compose vẫn dùng tài khoản bootstrap của PostgreSQL riêng; không suy rằng cấu hình local đã áp runtime least privilege cho cả ba service. Runbook đích quy định role/migration riêng; xem [deployment](06-deployment.md) và [migration](../../deploy/phase2/migration-runtime.md).

Kiểm ownership qua [boundary guard](../../tools/phase2/check-boundaries.mjs), [migration suite](../../tools/phase2/p7-rehearsal.test.mjs) và kiểm sáu hướng CONNECT chéo trong [Kaggle stack](../../benchmarks/phase2/kaggle/stack.mjs). Đây là nguồn kiểm chứng có thể chạy lại, không phải báo cáo kết quả của một lượt đo.
