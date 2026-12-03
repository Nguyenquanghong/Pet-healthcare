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
