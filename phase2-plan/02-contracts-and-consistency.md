# Contract API, sự kiện và tính nhất quán

Đây là tham chiếu cho runtime hiện tại. URL, request/response schema, status và security được khai báo ở [Core OpenAPI](../backend/openapi.json), [Clinic OpenAPI](../services/clinic/openapi.json) và [Notification OpenAPI](../services/notification/openapi.json). Core phục vụ Swagger tại `/api/docs/`. Khi thay contract, sửa đồng thời OpenAPI, mã thực thi, kiểu frontend sinh tự động và test tương ứng.

## Giao tiếp và xác thực

Web gọi `/api` qua Core; Core chuyển tiếp sang service sở hữu route. Core ký JWT RS256; Clinic và Notification chỉ cần khóa công khai để xác minh chữ ký. Kiểm chữ ký không thay thế kiểm tài khoản, quyền sở hữu hay phạm vi chi nhánh. Clinic dùng directory authorization của Core cho quyền hiện tại; Notification dùng event thu hồi phiên trên queue ưu tiên riêng. [ADR-P13](architecture-work/adr-p13-local-read-authorization.md) mô tả vì sao Clinic vẫn phụ thuộc kiểm quyền đồng bộ.

API nội bộ dùng credential theo phạm vi (directory, billing), không dùng JWT nội bộ như token người dùng. Routes gateway được khai báo trong `packages/contracts/src/gatewayRoutes.ts`; ràng buộc lời gọi/timeout nằm ở `deploy/phase2/service-calls.json`. Nguồn quyền theo role là `packages/contracts/src/permissions.ts`; phạm vi chi nhánh được kiểm thêm ở service sở hữu dữ liệu.

Các collection có phân trang, tìm kiếm và bộ lọc theo OpenAPI. `total`, counts và related phải tuân cùng phạm vi quyền với dữ liệu trả về; frontend không suy tổng từ một trang preview. Ngày nghiệp vụ theo Asia/Ho_Chi_Minh, tiền VND dùng giá trị được backend kiểm tra/tính toán.

## Sự kiện và idempotency

Contract event ở [packages/contracts](../packages/contracts), triển khai truyền nhận ở [packages/messaging](../packages/messaging). Service ghi nghiệp vụ và outbox cùng transaction DB; relay chỉ đánh dấu sau publish confirm. Khi xử lý thành công, consumer ghi thay đổi và inbox trong transaction rồi ACK sau commit. Khi lỗi, bản gốc chỉ được ACK sau publish-confirm sang retry/DLQ; không ACK sớm trước khi bảo đảm đường chuyển tiếp. Delivery là at-least-once; inbox/unique constraints ngăn tác dụng lặp. Lỗi tạm thời đi qua delay/retry queue; lỗi vĩnh viễn hoặc vượt số lần thử vào DLQ. Thông báo thu hồi phiên đi queue riêng để tránh chờ backlog thông báo thường.

Idempotency của HTTP command, consumer inbox và uniqueness nghiệp vụ có mục đích khác nhau; xem [ADR idempotency](architecture-work/adr-idempotency-mechanisms.md). Tạo lịch dùng `Idempotency-Key`; cùng key đổi payload bị từ chối. UI phải giữ key khi tra lại thao tác chưa xác định kết quả, không tạo thao tác mới chỉ vì mất response.

## Hóa đơn liên service

Core sở hữu invoice/payment và billing operation; Clinic sở hữu reservation gắn nguồn appointment. Saga phối hợp prepare, commit hoặc release và reconciler xử lý gián đoạn. HTTP 202 là đang xử lý, chưa phải hóa đơn đã hoàn thành; UI tra bằng operation ID. Reservation đang giữ/nghiệm thu chặn undo xung đột. Timeout không tự cho phép Clinic release nguồn đã giữ. Hotel billing nằm trong DB Core. Xem [luồng billing](../docs/phase2-architecture/05-runtime-flows.md) và [runbook billing](../deploy/phase2/billing-runtime.md).

## Invariant I01–I12

| Mã | Điều kiện được bảo vệ | Tham chiếu thực thi/kiểm chứng |
| --- | --- | --- |
| I01 | Owner không xem/sửa dữ liệu owner khác; staff/doctor theo quyền, branch scope; không lộ internalNote | [Permissions](../packages/contracts/src/permissions.ts), [branch scope](../backend/src/domain/branchScope.ts) |
| I02 | Không có hai appointment active chồng slot cùng pet, kể cả khám/Spa, khác chi nhánh và hai replica | [Scheduling](../services/clinic/src/domain/scheduling.ts), [Clinic proof](../tools/phase2/clinic.test.mjs) |
| I03 | Tạo bệnh án gắn lịch và hoàn tất lịch cùng transaction; lỗi thì cùng rollback | [ADR-P02/P11](architecture-work/adr-p02-p11-medical-record.md) |
| I04 | Một appointment tối đa một invoice; chỉ xuất cho nguồn đủ điều kiện | [Billing proof](../tools/phase2/billing.test.mjs) |
| I05 | Invoice đã commit hoặc reservation đang giữ thì undo xung đột không hoàn tất | [Billing operation](../backend/src/domain/billing/operation.ts), [billing runbook](../deploy/phase2/billing-runtime.md) |
| I06 | Ghi nghiệp vụ/outbox atomic; consumer ghi dữ liệu/inbox atomic | [Messaging](../packages/messaging), [integration proof](../tools/phase2/proof.test.mjs) |
| I07 | Retry cùng operation không nhân đôi tác dụng; key cũ khác payload trả 409 | [ADR idempotency](architecture-work/adr-idempotency-mechanisms.md) |
| I08 | Lỗi gửi thông báo không làm mất transaction nghiệp vụ đã commit | [Notification proof](../tools/phase2/notification.test.mjs), [runtime flows](../docs/phase2-architecture/05-runtime-flows.md) |
| I09 | Migration giữ ID, trạng thái đọc, tiền, ngày giờ, revision và liên kết dữ liệu | [Migration runbook](../deploy/phase2/migration-runtime.md) |
| I10 | Core/Clinic/Notification không query trực tiếp DB của nhau trong runtime | [Boundaries](../tools/phase2/check-boundaries.mjs), [data ownership](../docs/phase2-architecture/04-data-ownership.md) |
| I11 | Filter/count theo phạm vi quyền trước cắt trang; total không lấy từ preview | [Core lists](../backend/src/infrastructure/persistence/listsRepository.ts), [Clinic queries](../services/clinic/src/infrastructure/queries) |
| I12 | Timeout không tự nghĩa là ghi thất bại; kết quả chưa rõ được tra bằng operation ID | [Billing runbook](../deploy/phase2/billing-runtime.md) |

Ảnh y tế lưu object trong bucket; DB giữ metadata/claim và audit. URL GET ký có thời hạn và hoạt động như bearer token trong thời hạn đó. Xóa ảnh tạo tombstone, cho phép restore trong thời gian retention; cleanup xóa object khi hết hạn. Xem [ADR-AQ09](cqrs/evidence/adr-aq09-medical-images.md) và [ADR retention](architecture-work/adr-aq09-image-retention.md).

Các ràng buộc bổ sung về revision, sức chứa slot/phòng và branch scope được mô tả ở [chức năng đa chi nhánh](../docs/phase2-architecture/11-application-behavior.md); chúng không thay nghĩa các ID I01–I12.
