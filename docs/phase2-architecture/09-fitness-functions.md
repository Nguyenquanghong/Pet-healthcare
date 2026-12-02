# Kiểm kiến trúc tự động

`npm run arch:check` chạy bộ kiểm trong [arch-check.mjs](../../tools/phase2/arch-check.mjs), in bảng PASS/FAIL và trả exit khác 0 khi có kiểm hỏng. Bộ hiện tại có **21 kiểm**; một kiểm trong đó là [check-architecture-rules.mjs](../../tools/phase2/check-architecture-rules.mjs), gồm **23 rule**. Các con số này mô tả cấu hình runner, không phải kết quả chạy của checkout hiện tại.

Chạy tại root repo, sau khi cài dependency và build các service/shared package:

```powershell
npm ci
npm run phase2:build
npm run arch:check
```

Build phải có trước bộ kiểm: một số rule đọc contracts đã build và các test ma trận quyền nạp service đã build. `arch:check` không tự dựng Docker hay chạy toàn bộ integration/load suite. Lệnh contracts bên trong runner có build lại contracts; không dùng nó thay bước chuẩn bị cho các kiểm chạy trước.

## Các kiểm của runner

| Kiểm | Nguồn chuẩn | Điều được bảo vệ |
| --- | --- | --- |
| Inter-service boundaries | [check-boundaries.mjs](../../tools/phase2/check-boundaries.mjs) | Không import source/package nội bộ của service khác; không SQL đọc DB service khác; shared package không chứa persistence; Prisma client output riêng. |
| Core layering | [check-architecture.mjs](../../backend/scripts/check-architecture.mjs) | Bảng import theo tầng của Core; domain/application không phụ thuộc Express/Prisma/broker; routes/gateway không đi thẳng Prisma. Thư mục chưa khai báo bị từ chối. |
| Architecture rules | [check-architecture-rules.mjs](../../tools/phase2/check-architecture-rules.mjs) | Các rule mô tả ở bảng sau; có fixture vi phạm để kiểm chính rule. |
| OpenAPI matches routes | [check-openapi.mjs](../../backend/scripts/check-openapi.mjs) | Spec Core khớp route thực tế và schema hợp lệ; không khóa số operation vào báo cáo cũ. |
| Wire contracts + OpenAPI inventory | [contracts tests](../../packages/contracts/tests), `npm run phase2:test:contracts` | Envelope, payload event, public/internal OpenAPI, inventory route và schema dùng chung. |
| Phase 2 code formatted | `npm run format:check:phase2` | Prettier theo cấu hình repo trên source backend/service/shared package. |
| Notification single writer | [check-notification-writers.mjs](../../tools/phase2/check-notification-writers.mjs) | Core không insert Notification; inbox/manual send của Notification là nơi ghi. |
| Document links | [check-document-links.mjs](../../tools/phase2/check-document-links.mjs) | Markdown link và source path của tài liệu hiện hành phải có trong repo, không phụ thuộc file ignored trên một clone. Phạm vi kiểm nằm trong script. |
| Alert metrics | [check-alert-metrics.mjs](../../tools/phase2/check-alert-metrics.mjs), [alerts.json](../../deploy/phase2/alerts.json) | Rule dùng metric có thật, đúng tên/ngưỡng và có mô tả trong [observability](10-observability.md). |
| Permission matrix qua HTTP | [permission-matrix.test.mjs](../../tools/phase2/permission-matrix.test.mjs) | Ma trận quyền theo 4 vai trò trên guard đang dùng. |
| Permission matrix cho route legacy | [permission-matrix-legacy.test.mjs](../../tools/phase2/permission-matrix-legacy.test.mjs) | Quyền route appointment, medical record và manual notification trong chế độ legacy. |
| Clinic request scope | [clinic-scope.test.mjs](../../tools/phase2/clinic-scope.test.mjs) | Quyết định scope/authorization trước handler; các đường deferred read có giới hạn rõ ràng. |
| Clinic route registry | [clinic-routes.test.mjs](../../tools/phase2/clinic-routes.test.mjs) | Scope khai trên registry, assertRoutes và metric label của route. |
| Core HTTP surface | [core-surface.test.mjs](../../tools/phase2/core-surface.test.mjs) | Composition production trong 3 cấu hình, giữ bề mặt HTTP; saga được thử qua double trong kiểm này. |
| Billing inbox Clinic | [clinic-inbox.test.mjs](../../tools/phase2/clinic-inbox.test.mjs) | Billing event thiếu appointmentId bị từ chối permanent trước transaction. |
| Notification branch | [notification-branch.test.mjs](../../tools/phase2/notification-branch.test.mjs) | branchId của notification được tạo nhất quán cho chi nhánh khác main ở writer/consumer. |
| Medical record branch scope | [medical-branch-scope.test.mjs](../../tools/phase2/medical-branch-scope.test.mjs) | Bệnh án không hoàn tất appointment ngoài chi nhánh actor. |
| Clinic dashboard branch scope | [clinic-dashboard-branch.test.mjs](../../tools/phase2/clinic-dashboard-branch.test.mjs) | Hàng appointment và số đếm dashboard cùng giữ branch scope. |
| Availability branch capacity | [availability-branch-capacity.test.mjs](../../tools/phase2/availability-branch-capacity.test.mjs) | Slot chưa có booking vẫn dùng capacity của đúng chi nhánh. |
| Booking lifecycle matrix | [lifecycle-matrix.test.mjs](../../tools/phase2/lifecycle-matrix.test.mjs) | Mọi cặp trạng thái nguồn/đích, guard và vai trò dựa vào bảng contract. |
| Frontend API types | [api-types.test.mjs](../../tools/phase2/api-types.test.mjs) | Type sinh từ OpenAPI còn mới và được alias đúng. |

## Các rule bên trong architecture rules

Tên rule dưới đây trùng tên runner xuất ra; đây là nơi tra khi một rule thất bại.

| Rule | Ràng buộc |
| --- | --- |
| `service-layering` | Clinic chỉ import theo bảng tầng; domain/application không chạm HTTP, Prisma/generated client, broker hoặc infrastructure. Root file/thư mục chưa khai báo bị từ chối. |
| `event-types-declared-and-bound` | Event type có định dạng version và có queue binding khớp topic. |
| `producers-emit-declared-types` | Producer chỉ phát event đã khai trong contracts. |
| `envelope-version-enforced` | Parser contracts đã build từ chối version/type/producer sai. |
| `gateway-hides-internal-routes` | Gateway không mở /internal, /metrics, /health ra client. |
| `gateway-upstream-is-core` | Cấu hình ingress được kiểm phải dùng đúng upstream Core theo topology đã khai. |
| `gateway-uses-service-proxy` | Core chuyển tiếp qua ServiceProxy có breaker; không mở thêm đường proxy bỏ qua cơ chế này. |
| `runtime-grants-cover-every-model` | Grants runtime bao phủ từng Prisma model, hoặc loại trừ có lý do; loại trừ lỗi thời bị từ chối. |
| `permissions-from-matrix` | Quyền lấy từ ma trận contracts; không rải danh sách role/so sánh role thay quyền và scope; không bỏ sót permission. |
| `event-consumers-explicit` | Consumer liệt kê từng event; binding khớp; billing có kết cục; event đang rút có consumer tiếp nhận và queue cũ được gỡ binding. |
| `shared-openapi-schemas-agree` | Schema chung giữa gateway và Clinic giống nhau, trừ khác biệt có tên/lý do còn hiệu lực. |
| `notification-tabs-cover-sent-types` | Mọi type được gửi có category; category/type và enum OpenAPI nhất quán. |
| `lifecycle-from-table` | Vòng đời đặt lịch, label/allowedActions và các điểm kiểm tương ứng dựa vào bảng contracts. |
| `deferred-reads-via-authorized-read` | Chỉ ba GET của [ADR-P12](../../phase2-plan/architecture-work/adr-p12-deferred-list-authorization.md) được deferred, qua authorizedRead/fail-closed; registry đặt PEP trước handler. |
| `no-duplicated-service-modules` | Không có hai module service giống hệt byte trong phạm vi kiểm; phần dùng chung thuộc package chung phù hợp. |
| `service-calls-declared` | HTTP liên service khớp [service-calls.json](../../deploy/phase2/service-calls.json): caller, receiver, method/path, token/header, timeout và gate. Call site mới, khai thừa hoặc nội dung không đọc được đều bị từ chối. |
| `shared-packages-no-business-routes` | Packages dùng chung, trừ contracts, không giữ literal route nghiệp vụ /api, /auth, /public. |
| `services-declare-limit-rules` | Mọi createRuntime khai limitRules; mảng rỗng là chọn không thêm luật riêng, không tắt limiter chung. |
| `clinic-routes-declare-scope` | Route Clinic chỉ khai ở registry và phải có resource; không khai router động ở ngoài điểm đã cho phép. |
| `structure-ratchet` | Chỉ số cấu trúc đo được không xấu hơn baseline; bộ chỉ số/hướng so sánh không tự thay đổi. |
| `core-module-map` | Mỗi file Core thuộc nhóm đã khai; import giữa nhóm và bảng dữ liệu đọc khớp [core-modules.json](../../tools/phase2/core-modules.json); khai thừa hoặc quan hệ SQL lồng không được bỏ qua. |
| `legacy-isolated` | Code lâm sàng legacy chỉ ở legacy, composition chọn mode; split không import/đọc bảng lâm sàng ngoài ranh giới được phép. |
| `gateway-routes-single-source` | Các nơi định tuyến khớp gatewayRoutes trong contracts, đúng topology; OpenAPI thống nhất owner. Proxy mới/ngoại lệ không khai bị từ chối. |

[Gateway routing](../../tools/phase2/gateway-routing.mjs) khai các nơi định tuyến được quét và cách đọc cấu hình. [Service calls](../../tools/phase2/service-calls.mjs) đọc caller/receiver so với bản khai báo. Ngoại lệ định tuyến hoặc timeout, nếu có, cần lý do và ngày hết hạn hợp lệ; hết hạn tính theo UTC. Một lỗi parse không được coi là không có vi phạm.

Quy tắc timeout lồng: lời gọi bên trong phải kết thúc trước lời gọi bao nó. Giá trị hiện tại và ngoại lệ lấy từ service-calls.json; dùng [ADR-P15](../../phase2-plan/architecture-work/adr-p15-sync-call-cycles.md) để hiểu phụ thuộc Core ⇄ Clinic/Notification.

## Chỉ số cấu trúc và baseline

[arch-metrics.mjs](../../tools/phase2/arch-metrics.mjs) đọc source và xuất JSON S1–S17; [arch-baseline.json](../../tools/phase2/arch-baseline.json) là ngưỡng ratchet. Baseline là giá trị giới hạn được review, không phải ảnh chụp kết quả chạy mới.

```powershell
node tools/phase2/arch-metrics.mjs
node tools/phase2/check-architecture-rules.mjs
```

| Chỉ số | Phạm vi đo | Hướng tốt hơn |
| --- | --- | --- |
| S1 | Dòng Clinic ở gốc src | Ít hơn |
| S2 | Cạnh import ngược tầng theo bảng LAYERS | Ít hơn |
| S3 | File/dòng của backend/src/phase2 | Ít hơn |
| S4 | Nơi khai route Core | Ít hơn |
| S5 | File test dùng createApp của monolith; chỉ số dẫn xuất từ import | Ít hơn |
| S6 | Nơi định tuyến chưa kiểm, số biến thể và ngoại lệ | Ít hơn |
| S7 | Route Clinic khai ngoài registry hoặc thiếu resource | Ít hơn |
| S8 | Dòng gọi Prisma trong Clinic app/HTTP | Ít hơn |
| S9 | Hàm dài nhất, số hàm trên 100 và trên 80 dòng | Ít hơn |
| S10 | Hàm trong shared package có literal route nghiệp vụ, trừ contracts | Ít hơn |
| S11 | File/dòng không tới được ở split mode ngoài legacy; lượt đọc bảng lâm sàng ngoài legacy | Ít hơn |
| S12 | File/nhánh proof trong production src | Ít hơn |
| S13 | Chiều gọi liên service chưa được kiểm và call site chưa khai | Ít hơn |
| S14 | File backend/service/package trên 400 dòng | Ít hơn |
| S15 | Cửa sổ 6 dòng trùng giữa service, tính có và không có legacy | Ít hơn |
| S16 | File frontend trên 500 dòng và file lớn nhất | Ít hơn |
| S17 | Job CI thực sự chạy kiểm ingress qua nginx Compose | Nhiều hơn |

Script đo import/thân hàm bằng bộ đọc source riêng, không phải toàn bộ TypeScript AST; số dòng tính ký tự xuống dòng. S6 cần contracts đã build. S6/S13 dùng cùng logic với rule routing/service calls để tránh hai định nghĩa khác nhau.

Ratchet so từng giá trị theo hướng của chỉ số: xấu hơn thì FAIL; bằng hoặc tốt hơn thì PASS. Cải thiện có thông báo hạ baseline. Lệch bộ metric/key hoặc đảo hướng trong baseline cũng FAIL. Khi thay bố cục source, cần review bảng tầng và phạm vi đo để không biến việc dời file thành số đo sai.

Sau khi review số đo và thay đổi có chủ đích, cập nhật baseline bằng:

```powershell
node tools/phase2/arch-metrics.mjs --write-baseline
```

Đây là lệnh ghi file; không dùng để tự xóa một regression đang báo đỏ. Chạy lại rule và xem diff baseline cùng thay đổi source.

## Phạm vi cần kiểm bổ sung

- Layering nội bộ Notification chưa có bảng tầng tương đương Clinic.
- Kiểm tĩnh/regex có phạm vi đọc được công bố trong script; không chứng minh toàn bộ hành vi runtime. Fixture vi phạm bảo vệ những trường hợp rule biết nhận diện.
- Sáu hướng kết nối DB chéo, khóa/concurrency, migration/restore, broker outage, retry/replay và hoạt động qua nginx thật cần integration/Compose. Chúng không được chứng nhận chỉ bởi arch:check.
- Ma trận HTTP/unit dùng double ở một số biên; kiểm đúng đắn trên PostgreSQL và broker thật chạy bằng suite tương ứng trong [runbook thử](../../deploy/phase2/README.md).
- Một event ở miền hoàn toàn mới có thể nằm ngoài mẫu nhận diện producer của kiểm tĩnh; parser contracts và binding vẫn cần được kiểm lúc chạy.
