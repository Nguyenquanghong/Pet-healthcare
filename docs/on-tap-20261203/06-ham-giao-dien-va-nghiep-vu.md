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
