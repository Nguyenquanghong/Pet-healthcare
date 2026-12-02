# Kịch bản bảo vệ 10 phút và trình tự demo

Đối chiếu source nền `d6214d2`, ngày 02/12/2026. Địa chỉ trình diễn dự kiến: **https://85-155-21-228.sslip.io**. Tài liệu này được soạn bằng đọc repo; không xác nhận VM đang online hoặc các bước demo đã được thực hiện. Chỉ dùng dữ liệu thử và tài khoản được người vận hành cho phép; tài liệu gọi tài khoản bằng **role**, không ghi thông tin đăng nhập.

## 1. Chuẩn bị trước khi bấm giờ

Giữ prototype Clinic local-read **tắt trước buổi bảo vệ**. Cấu hình thử `CLINIC_LOCAL_READ_AUTH=1`/runner `LOCAL_READ_AUTH=1` thuộc lượt đo riêng; không đổi topology, resize, seed hay bật tính năng trong lúc trình bày. Với bản triển khai hiện hành, người giữ VM xác nhận cấu hình riêng trước buổi; không mở file cấu hình hoặc màn hình chứa thông tin đăng nhập trên máy chiếu.

Seed chuẩn không đủ cho toàn bộ demo đa chi nhánh:

| Nguồn seed hiện tại | Thực sự tạo gì | Phải chuẩn bị bổ sung |
| --- | --- | --- |
| [dev-seed](../../tools/phase2/dev-seed.mjs), được [seed VM](../../deploy/vm/seed.sh) gọi | 1 admin, 1 doctor, 3 owner; không có staff | Tài khoản staff demo phải được người vận hành chuẩn bị riêng. Có thể dùng doctor đã seed để minh họa scope, nhưng phải gọi đúng role doctor |
| Cùng seed | Có `main` và `cn2`; tạo cấu hình phòng cho `cn2` | Admin kiểm tên/địa chỉ/liên hệ và trạng thái hoạt động của hai chi nhánh trong Settings |
| Lịch hẹn/lưu trú qua seed | Không gửi `branchId`, nên thuộc `main` | Chuẩn bị lịch ở `cn2`, hóa đơn và thông báo tương ứng qua UI; không nói seed đã có giao dịch ở cả hai nhánh |
| Booking hotel `pending` | Có thể tự hủy sau 48 giờ; ledger không tạo lại khi chạy seed lần hai | Kiểm ngày/trạng thái trước buổi. Không seed lại hoặc xóa volume VM để làm mới demo |

Nguồn giới hạn seed: [VM README mục 6](../../deploy/vm/README.md), [luồng seed](../../tools/phase2/dev-seed.mjs).

Chuẩn bị ngoài thời gian trình bày:

1. Admin mở **Settings → Chi nhánh → Phân công chi nhánh cho bác sĩ và nhân viên**. Chọn duy nhất `cn2` cho role staff/doctor thử và lưu. Không chọn nhánh nào có nghĩa **toàn chuỗi**, không phải mất hết quyền.
2. Owner có pet thử đặt một lịch `main` và một lịch `cn2` qua **Appointments**, chọn nhánh ở form. Dùng ngày/slot còn hợp lệ và không chồng giờ cho cùng pet/bác sĩ. Xác nhận admin nhìn thấy cả hai; các lịch owner tạo là nguồn thông báo inbox quản trị theo nhánh.
3. Chuẩn bị một dịch vụ `cn2` đủ điều kiện lập hóa đơn. Với khám, doctor/admin lưu bệnh án để hoàn tất theo lifecycle; admin/staff chốt phí ở **Hóa đơn**. Để riêng một hóa đơn chưa thanh toán cho demo thanh toán và một hóa đơn có đủ dữ liệu in. Không coi lịch vừa đặt là đã có hóa đơn.
4. Mở các profile trình duyệt độc lập: admin, staff/doctor bị giới hạn, owner. Chuẩn bị thêm profile thứ hai của cùng tài khoản thử đổi mật khẩu để kiểm phiên cũ; hai tab chung storage không đủ phân biệt logout UI với thu hồi ở server.
5. Đăng nhập riêng trước khi chiếu. Người vận hành giữ thông tin đăng nhập ngoài tài liệu. Chọn tài khoản được phép đổi mật khẩu; không đổi tài khoản duy nhất dùng vận hành hoặc tài khoản đang dành cho demo thanh toán.
6. Kiểm trước inbox đã nhận event, hóa đơn đúng nhánh, quyền đọc ở profile hạn chế, trạng thái VNPay thực tế và Grafana. Mở sẵn màn hình cần dùng; nếu dữ liệu chưa có thì chuẩn bị qua UI trước, không tạo vội trong giờ trình bày.

Nguồn menu/quyền: [navigation](../../frontend/src/constants/navigation.tsx), [Settings](../../frontend/src/routes/admin/AdminSettingsPage.tsx), [phân công](../../frontend/src/routes/admin/StaffBranchPanel.tsx), [permission matrix](../../packages/contracts/src/permissions.ts). Doctor có thể minh họa scope nhưng không thay admin/staff để phát hành hóa đơn hoặc gửi thông báo thủ công.

## 2. Bài trình bày nói trọn 10 phút — chỉ slide, chưa thao tác demo

Phần này là lời thuyết trình 00:00–10:00. Demo D1–D7 ở phần 4 có ngân sách riêng, thực hiện sau bài nói khi hội đồng cho phép. Mở sẵn sơ đồ/bảng số, luyện theo đồng hồ; các mốc gồm thời gian chỉ vào slide và chuyển ý, không dành cho chờ đăng nhập hoặc giao dịch.

### 00:00–01:00 — Bài toán và điều cần bảo vệ

“Kính thưa hội đồng, hệ thống của nhóm phục vụ việc quản lý thú cưng, đặt lịch khám hoặc Spa, lưu trú và thanh toán sau dịch vụ. Khi mở rộng ra nhiều chi nhánh, khó khăn không chỉ là thêm một ô chọn cơ sở. Một pet có thể được đưa tới nhiều nơi, nhân viên chỉ được phân công ở một số nơi, nhưng sức chứa và lịch sử dịch vụ vẫn phải nhất quán.

Ví dụ, owner đặt lịch ở chi nhánh thứ hai thì lịch và thông báo phải mang đúng chi nhánh đó; bác sĩ hoặc nhân viên của cơ sở khác không được nhìn thấy dữ liệu ngoài phạm vi. Đồng thời, hai yêu cầu cạnh tranh không được cùng chiếm chỗ cuối, và một lần gửi lại sau timeout không được tạo hai hóa đơn. Đây là những điều nhóm ưu tiên bảo vệ ở backend và database. Giao diện chỉ giúp người dùng thao tác đúng, không phải nơi duy nhất kiểm quyền hay sức chứa.”

### 01:00–02:15 — Ba service và đường đi của request

“Nhóm chia thành ba miền. Core quản lý tài khoản, pet, hotel và billing. Clinic quản lý lịch khám/Spa, bệnh án và tài nguyên khám. Notification sở hữu hộp thư và tiêu thụ sự kiện. Mỗi miền có database và quyền truy cập riêng; service khác sử dụng contract thay vì đọc thẳng bảng không thuộc mình.

Ở bản web demo, request API vẫn đi qua Core gateway. Khi cần quyền hiện hành của tài khoản hoặc dữ liệu tham chiếu, Clinic lại hỏi Core. Vì vậy nhóm thừa nhận còn coupling đồng bộ: tách database không đồng nghĩa mọi service đã độc lập về availability. Core lỗi vẫn có thể làm use case Clinic thất bại.

Các thao tác phát sự kiện dùng outbox cùng transaction nghiệp vụ, sau đó worker chuyển tới broker. Consumer có inbox để chặn hiệu ứng lặp. Cách này chấp nhận giao nhận ít nhất một lần, không gọi broker là exactly-once. Với hóa đơn qua hai miền, nhóm dùng operation/saga, trạng thái pending và reconciler; timeout không được diễn giải ngay thành chưa ghi gì. Cái giá của ranh giới service là phải xử lý những trạng thái đó một cách rõ ràng.”

### 02:15–03:20 — Đa chi nhánh là scope dữ liệu, không chỉ dropdown

“Chi nhánh trong hệ thống hiện tại dùng chung deployment và database theo từng service, không phải mỗi chi nhánh có một cụm hạ tầng riêng. Admin có thể xem toàn chuỗi. Owner xem dữ liệu của mình. Staff và doctor có danh sách chi nhánh được phân công thì bị giới hạn vào danh sách đó; danh sách trống nghĩa là làm việc toàn chuỗi, không phải không có quyền.

Khi demo, nhóm sẽ dùng một role chỉ được phân chi nhánh thứ hai, so với admin ở cửa sổ khác. Chọn ‘Tất cả chi nhánh’ không được mở rộng scope của tài khoản đó. Hộp thư quản trị cũng phải được lọc; Core ký phạm vi hiện hành gửi cho Notification, thay vì tin header scope do trình duyệt tự đặt.

Dùng chung hạ tầng là một đánh đổi có đo. Cùng 2.000 khách đặt dồn, dàn ra bốn chi nhánh thì độ trễ p99 giảm từ trung vị 131 xuống 63 mili giây, kiểm định một phía p xấp xỉ 0,008. Nhiều khả năng vì tranh chấp khóa trải ra nhiều dòng slot hơn, nhưng nguyên nhân này chưa đo trực tiếp. Khi dồn riêng một chi nhánh, chi nhánh kia vẫn đạt tiêu chí, nhưng đó là nhờ máy còn dư ở mức tải này. Hệ thống không cô lập tài nguyên theo chi nhánh, nên vượt trần chung thì mọi chi nhánh cùng chậm.

Nhóm cũng phân biệt dữ liệu mẫu với dữ liệu đã chuẩn bị cho buổi này. Seed chuẩn có hai chi nhánh nhưng giao dịch lịch/lưu trú mặc định ở main và không tạo staff. Vì vậy các lịch, hóa đơn, thông báo ở chi nhánh thứ hai và phân công tài khoản demo phải được chuẩn bị, kiểm trước qua UI. Nhóm không lấy sự có mặt của dropdown làm bằng chứng đã có dữ liệu đa chi nhánh.”

### 03:20–04:20 — Những ADR chính và chi phí chấp nhận

“ADR-P10 đưa quy tắc tài nguyên và sức chứa xuống database để nhiều replica vẫn cùng tuân thủ. ADR-P03 chọn outbox/inbox, retry và DLQ, nên đổi lấy nhu cầu giám sát backlog và xử lý sự kiện lỗi. ADR-P14 giữ ranh giới service, nhưng không kết luận split luôn nhanh hơn monolith; baseline legacy cũng không có đầy đủ chức năng hiện tại.

ADR-P13 trước đó hoãn kiểm quyền đọc hoàn toàn tại Clinic. Lý do là một bản sao chưa có bằng chứng độ mới không thể thay nguồn quyền hiện hành mà vẫn giữ cùng ngữ nghĩa thu hồi. ADR-P15 ghi rõ các chu trình gọi đồng bộ thay vì che chúng dưới tên microservices.

ADR-P16 chọn một VM Compose cho phạm vi demo. Đây là quyết định có đánh đổi về vận hành, không phải khẳng định Kubernetes vô ích. Khi yêu cầu đổi sang nhiều node, chịu mất một máy hoặc co giãn không gián đoạn, nhóm phải đánh giá lại cả nơi lưu dữ liệu, broker và đường ingress, không chỉ thay công cụ chạy API.”

### 04:20–05:50 — A/B bỏ chặng Core: nhanh hơn một phần, chưa scale Clinic

“Để kiểm vì sao thêm Clinic chưa tăng thông lượng, nhóm không chỉ nhìn CPU rồi đoán. Phép A/B ngày 02/12 cố định hai Core trên VM tám vCPU, lần lượt dùng một, hai và ba Clinic. Mỗi ô có hai lượt; vòng hai đảo thứ tự vòng một, tổng mười hai lượt. Workload lên 400, 800 và 1.200 user, 120 giây mỗi mức, database mới cho từng lượt.

Ở 1.200 user với một Clinic, qua Core đạt trung bình 833 request mỗi giây, đi thẳng đạt 871. Như vậy bỏ chặng chuyển tiếp có lợi trong phép đo này, nhưng khi tăng Clinic từ một lên ba, cả hai route đều không tăng thông lượng. Đường direct vẫn dùng cùng bộ cân bằng Clinic; Notification vẫn qua Core, nên đây không phải chuyển toàn hệ thống thành direct.

Bằng chứng giúp giải thích là tỉ lệ lời gọi Core internal trên request Clinic bằng 1,00 ở cả mười hai lượt. Bỏ proxy vẫn còn lời kiểm quyền đồng bộ. Do đó kết luận của nhóm là cần xem lại authorize trên đường đọc, chứ không tiếp tục nhân Clinic rồi hứa throughput sẽ tăng tuyến tính. Các số này là trên HTTP loopback, một máy tạo tải và một VM; không phải chứng nhận số khách thực tế. Bảng đầy đủ và lỗi từng lượt được ghi trong ADR-P16.”

### 05:50–07:20 — Local-read: đổi tính nhất quán để bỏ bớt lời gọi

“Prototype ADR-P18 thử cho GET đủ điều kiện tự kiểm bằng bản sao danh bạ có thời hạn tại Clinic. Nếu thiếu dữ liệu hoặc hết hạn thì phải quay lại Core; khi không xác nhận được thì không cho qua. Request ghi vẫn kiểm với Core đồng bộ. Như vậy đây là thay đổi có chủ ý về ngữ nghĩa thu hồi ở đường đọc, không chỉ là một cache vô hại.

Bộ đo local-read cùng ngày dùng 1.200 user, đi thẳng, hai Core, một hoặc ba Clinic, hai lượt mỗi ô và đảo thứ tự vòng hai, cũng là mười hai lượt. Với thời hạn hai giây, một Clinic đạt 597 request mỗi giây, ba Clinic đạt 773. Lúc bật, nhân Clinic bắt đầu có tác dụng; nhưng không được so phần trăm tăng trong chế độ bật với lợi ích so với chế độ tắt. Với thời hạn mười giây và ba Clinic, tốt nhất là 867, còn tắt với ba Clinic là 843: chỉ hơn khoảng ba phần trăm.

Probe trên broker và database thật ghi nhận phiên đọc cũ bị từ chối sau 146 ms; ghi bị từ chối ngay. Đây là kết quả một lượt, không phải p95/max hay cam kết mọi lần thu hồi đều trong 146 ms hoặc hai giây. Thời hạn dài hơn làm tăng hit nhưng kéo dài cửa sổ quyền cũ. Vì lợi ích và chi phí còn phụ thuộc cấu hình, nhóm giữ tính năng này tắt trước buổi bảo vệ.”

### 07:20–08:45 — Trần một VM, small/peak và bảo trì

“Khi bật local-read, nút nghẽn trong phép đo chuyển nhiều công việc sang Clinic, nhưng tất cả tiến trình vẫn dùng cùng một VM. Tổng CPU được quan sát khoảng 87%; với một Clinic, bật còn làm throughput giảm khoảng hai mươi đến ba mươi phần trăm. Do đó ba phần trăm tốt nhất không phải một thắng lợi lớn và chưa chứng minh hiệu quả khi Clinic nằm trên máy riêng. Trường hợp đa máy còn chưa đo.

Về vận hành theo mùa, small là một Core và một Clinic; peak là hai và hai. Tăng số replica khác với đổi CPU/RAM của máy cloud. Số small ghim bốn CPU trên VM lớn cũng không thay cho phép đo trên VM bốn vCPU thật.

Nhóm giữ nguyên cả kết quả không đẹp. Lượt VM trên bản 82c3ad3 khi peak xuống small có 18 request lỗi trong khoảng hai mươi giây, gồm ba timeout quá năm giây, mười bốn response 502 và một lần từ chối kết nối. Chiều small lên peak có một lần từ chối kết nối. Vì thế thao tác này cần cửa sổ bảo trì; không được lấy health xanh hay một mock local để hứa không mất request. Nhóm đã thử một bản rút replica khỏi proxy trước rồi mới dừng: 0 lỗi trên 4.422 request thử ở tải nhẹ. Nhưng bản đó thêm một hop proxy thường trực vào chặng kiểm quyền Clinic gọi Core, đúng chặng đang nghẽn. Đổi một thao tác làm vài lần mỗi năm lấy chi phí trên mọi request là không đáng, nên nhóm giữ giờ bảo trì. Nhóm không thực hiện resize, seed hoặc benchmark trong buổi demo.”

### 08:45–10:00 — Giới hạn, K3s roadmap và chuyển sang demo riêng

“Kết luận của nhóm gồm ba mức. Thứ nhất là cơ chế kiểm được trong source: quyền và scope ở backend, ràng buộc cạnh tranh trong database, outbox/inbox và idempotency. Thứ hai là các phép thử đã chạy với cấu hình cụ thể: hai bộ A/B ngày 02/12, phép đo thu hồi và lượt resize có lỗi. Thứ ba là các việc chưa có bằng chứng: đa node, Clinic trên máy riêng, năng lực dữ liệu lớn, và co giãn không gián đoạn khi có tải ghi thật.

Một VM vẫn là điểm lỗi chung dù có nhiều replica. Backup hoặc một lần restore database nhanh chưa phải RTO toàn hệ thống. Nếu yêu cầu thực tế là scale-down không gián đoạn, tự động quản lý membership hoặc HA nhiều máy, đó là lý do để cân nhắc Kubernetes/K3s. Tuy nhiên vẫn cần readiness, drain, đường cân bằng và phương án cho database/broker; cài Kubernetes không tự tạo zero-loss.

Sau bài nói này, nếu hội đồng cho phép, nhóm chuyển sang demo riêng: owner đặt lịch có chọn chi nhánh, đối chiếu bằng admin và role hạn chế, kiểm inbox, thu hồi phiên, hóa đơn và nhánh thanh toán đang được cấu hình. Nhóm sẽ nói rõ thao tác nào thành công, pending hoặc chưa thực hiện được; không lấy trang Return của VNPay hay đồ thị tải nhẹ làm bằng chứng cho một kết luận lớn hơn.”

Nguồn cho bài nói: [C4 containers](02-c4-containers.md), [P10 — tài nguyên lịch](../../phase2-plan/architecture-work/adr-p10-resource-scheduling.md), [P03 — messaging/retry](../../phase2-plan/architecture-work/adr-p03-messaging-retry.md), [P14 — giữ service split](../../phase2-plan/architecture-work/adr-p14-keep-service-split.md), [P13 — local authorization hoãn](../../phase2-plan/architecture-work/adr-p13-local-read-authorization.md), [P15 — vòng gọi đồng bộ](../../phase2-plan/architecture-work/adr-p15-sync-call-cycles.md), [P16 và hai bộ đo 02/12](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), [Q&A 14](14-bao-ve-hoi-dap.md). Nhãn ADR-P18 ở đây là prototype được dẫn qua P16/Q&A; không giả định ADR hoặc code prototype đã gộp vào checkout nền.

## 3. Bảng số để nói đúng phạm vi

### A/B chặng Core, 02/12

Theo mục **“A/B chặng Core trên đường đi của Clinic (02/12)”** trong [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md#ab-chặng-core-trên-đường-đi-của-clinic-0212) và [Q&A 14, câu 3–4](14-bao-ve-hoi-dap.md): VM 8 vCPU, `peak` cố định **2 Core**, Clinic **1/2/3**, **2 lượt mỗi ô**, vòng hai ngược thứ tự vòng một, tổng **12 lượt**; 400/800/1.200 user, **120 giây mỗi mức**, DB mới, bộ đo `a679587`.

| Clinic | Qua Core, req/s ở 1.200 user | Đi thẳng, req/s ở 1.200 user | Qua Core / đi thẳng, p95 ở 800 user |
| --- | --- | --- | --- |
| 1 | 833 (816, 850) | 871 (878, 864) | 89 / 57 ms |
| 2 | 790 (800, 780) | 849 (864, 834) | 122 / 86 ms |
| 3 | 773 (770, 776) | 847 (836, 857) | 164 / 70 ms |

Số là trung bình hai lượt; ngoặc là hai lượt thành phần. Đi thẳng chỉ đổi prefix Clinic, Notification vẫn qua Core. Tỉ lệ request Core `/internal` trên request Clinic là **1,00 ở cả 12 lượt**: bỏ proxy chưa bỏ lời kiểm quyền đồng bộ. Nhân Clinic không thêm throughput ở cả hai route. Có 11/12 lượt không lỗi; một lượt direct 3 Clinic có 29 response 503 ở `POST rescue report` của Core, 0,039%. HTTP loopback, một máy tạo tải và một VM giới hạn cách ngoại suy; không coi số user ảo là số khách đồng thời đã được chứng nhận.

### Local-read ADR-P18, 02/12: replica Clinic có tác dụng, một VM vẫn có trần

Theo mục **“Clinic tự kiểm quyền đọc (ADR-P18, prototype), cùng ngày”** trong [ADR-P16](../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md#clinic-tự-kiểm-quyền-đọc-adr-p18-prototype-cùng-ngày) và [Q&A 14, câu 21](14-bao-ve-hoi-dap.md#21-clinic-tự-kiểm-quyền-đọc-adr-p18-có-làm-thu-hồi-phiên-chậm-đi-không): VM 02/12, `pet-load`, **1.200 user**, đi thẳng, **2 Core**, **1 hoặc 3 Clinic**, hai lượt mỗi ô và đảo thứ tự vòng hai, tổng **12 lượt**; prototype chưa gộp `82f56f6`, bộ đo `c14480c`. Không gán thời lượng mỗi mức của bảng A/B đầu cho bảng này khi nguồn của lượt local-read không ghi lại cùng chi tiết.

| Cấu hình | 1 Clinic, req/s | 3 Clinic, req/s | Tỉ lệ Clinic tự quyết: 1 / 3 Clinic |
| --- | --- | --- | --- |
| Tắt | 851 (852, 850) | 843 (847, 839) | 0% |
| Bật, thời hạn 2 giây | 597 (599, 596) | 773 (779, 767) | 11% / 25% |
| Bật, thời hạn 10 giây | 681 (683, 679) | 867 (862, 873) | 64% / 70% |

Khi bật, 1 → 3 Clinic tăng khoảng 27–30% trong cấu hình bật đó; không được lấy tỉ lệ này làm lợi ích so với chế độ tắt. Tốt nhất 867 so với 843 req/s chỉ hơn khoảng 3% trên một VM, tổng CPU khoảng 87%; không trình bày là tăng trưởng đột phá hoặc bằng chứng scale tuyến tính. Với một Clinic, bật làm giảm thông lượng 20–30%. Thời hạn dài hơn tăng hit nhưng cũng nới cửa sổ quyền cũ.

Probe trên broker/DB thật ghi nhận đọc bằng phiên cũ bị từ chối sau **146 ms**, ghi bị từ chối ngay. Đây là quan sát của lượt đó, không phải p95/max broker hay cam kết mọi thu hồi trong 146 ms hoặc 2 giây. Tác dụng khi Clinic chạy trên máy riêng **chưa đo**. Giữ prototype tắt cho buổi bảo vệ; không cần mang code/cờ prototype vào môi trường demo ổn định chỉ để kể kết quả lịch sử.

## 4. Các bước demo và tiêu chí quan sát

Demo này tách riêng khỏi 10 phút bài nói ở phần 2. Ngân sách gợi ý **8–11 phút**, tùy nhánh VNPay và thời gian ngoài hệ thống; chỉ bắt đầu khi hội đồng cho phép.

| Bước | Ngân sách riêng | Điều phải quan sát |
| --- | --- | --- |
| D1 | 2 phút | Owner đặt lịch mới có chọn `cn2`, rồi admin đối chiếu `main`/`cn2` |
| D2 | 1 phút | Role bị giới hạn không đọc được hàng ngoài nhánh |
| D3 | 1 phút | Inbox quản trị giữ scope chi nhánh |
| D4 | 1 phút 30 giây | Profile độc lập dùng phiên cũ bị từ chối sau đổi mật khẩu |
| D5 | 1 phút | Print preview đúng chi nhánh phát hành |
| D6 | 30 giây khi tắt; 2–3 phút nếu sandbox đã chuẩn bị | UI phản ánh đúng cờ và trạng thái backend |
| D7 | 1 phút | Grafana qua tunnel đã mở, dữ liệu/target còn mới |

Mở các đường dẫn UI dưới origin VM đã nêu, không truy cập đường nội bộ qua trình duyệt. Nếu lỗi quyền, dữ liệu chưa sẵn sàng hoặc ngoài ngân sách, nói đúng trạng thái rồi dùng phần 5. Thời gian sandbox bên ngoài không được bảo đảm; không kéo dài bài nói 10 phút để chờ thanh toán.

### D1 — Owner đặt lịch theo chi nhánh, admin đối chiếu

**Bước bắt buộc:** role owner vào **Appointments** (`/owner/appointments`), mở form đặt khám, chọn pet của mình, chọn `cn2`, dịch vụ, ngày tương lai và slot còn hợp lệ. Kiểm lại nhánh/ngày/giờ rồi bấm xác nhận của form. Sau khi lưu, đối chiếu hàng vừa tạo và badge chi nhánh; không chỉ chọn dropdown rồi nói đã đặt thành công.

Chuyển profile admin vào **Appointments** (`/admin/appointments`), đặt bộ lọc ngày/trạng thái để không giấu lịch mới. Chọn `cn2` để tìm đúng hàng vừa đặt; chuyển `main` để đối chiếu với lịch main đã chuẩn bị sẵn. Không tạo thêm một lịch main chỉ để đủ demo nếu đã có bản ghi phù hợp. Dùng slot khác các lịch đang active của pet/bác sĩ để tránh vi phạm ràng buộc chồng giờ.

Nếu submit timeout, kiểm trạng thái/list trước khi gửi lại, không bấm liên tục tạo yêu cầu mới. Nếu bước tạo thất bại hoặc quá hai phút, nói rõ “lượt này chưa hoàn tất đặt mới”, rồi mới dùng lịch `cn2` đã chuẩn bị làm fallback minh họa bộ lọc. Lịch mới ở D1 không mặc nhiên đủ điều kiện lập hóa đơn; D5 dùng dịch vụ đã hoàn tất và chốt phí từ trước.

Nguồn: [owner Appointments](../../frontend/src/routes/owner/AppointmentsPage.tsx), [form chọn pet/chi nhánh/slot](../../frontend/src/components/owner/appointments/BookAppointmentForm.tsx), [admin đối chiếu](../../frontend/src/routes/admin/AdminAppointmentsPage.tsx).

### D2 — Danh sách bị giới hạn, role staff hoặc doctor

Chuyển profile đã được phân duy nhất `cn2`, mở cùng màn hình. **Tất cả chi nhánh** vẫn chỉ được thấy dữ liệu trong scope; chọn `main` phải trả danh sách rỗng cho dữ liệu ngoài scope, trong khi admin vẫn nhìn thấy lịch `main`. Chọn lại `cn2` để thấy lịch được phép. Không chỉ trỏ vào dropdown hoặc menu ẩn rồi kết luận backend đã chặn. Nếu tài khoản dùng là doctor, nói rõ đây là doctor có scope; không gọi là staff do seed tạo.

Nguồn: [phân công scope](../../frontend/src/routes/admin/StaffBranchPanel.tsx), [branch filter](../../frontend/src/components/ui/BranchSelect.tsx), [hành vi backend đa chi nhánh](11-application-behavior.md).

### D3 — Hộp thư chi nhánh

Trong admin mở **Notifications → Hộp thư Admin** (`/admin/notifications`), lọc hai nhánh để chỉ ra thông báo phát sinh từ lịch owner đã chuẩn bị. Chuyển sang profile hạn chế: **Tất cả chi nhánh** không được lộ thông báo `main`, chọn `cn2` thấy thông báo tương ứng; không chỉ dựa vào số badge. Nhãn “Hộp thư Admin” là tên màn hình dùng chung, không làm staff/doctor thành role admin. Không xóa hoặc “đánh dấu tất cả” nếu còn cần giữ dữ liệu cho lượt bảo vệ sau.

Nếu event chưa đến, nêu đúng “chưa có dữ liệu trong lượt này”; không lấy thông báo chủ nuôi toàn chuỗi để giả làm proof scope inbox quản trị.

Nguồn: [AdminNotificationsPage](../../frontend/src/routes/admin/AdminNotificationsPage.tsx), [scope ký bởi Core](../../backend/src/composition/notificationScope.ts), [Notification kiểm scope](../../services/notification/src/branchScope.ts).

### D4 — Đổi mật khẩu và phiên cũ

Dùng tài khoản thử staff/doctor có hai profile độc lập đã đăng nhập. Ở profile thứ nhất mở **Settings → Đổi mật khẩu** (`/admin/settings`), nhập riêng bằng trường che ký tự và giữ “Hiện mật khẩu” tắt. Bấm đổi, UI chủ động logout profile đó. Ở profile thứ hai, tải lại danh sách để buộc gọi server bằng phiên cũ; kỳ vọng bị từ chối và yêu cầu đăng nhập lại. Đăng nhập bằng thông tin mới ở ngoài màn hình chiếu.

Không dùng hai tab chung storage để chứng minh thu hồi server, không mở DevTools/header hay chép giá trị phiên ra tài liệu. Thao tác UI này không đo lại số 146 ms của prototype. Không chạy lại seed trên VM để “khôi phục” mật khẩu vừa đổi.

Nguồn: [PasswordChangePanel](../../frontend/src/routes/admin/PasswordChangePanel.tsx), [currentAccount](../../backend/src/middleware/currentAccount.ts), [Q&A 14, câu 13 và 21](14-bao-ve-hoi-dap.md).

### D5 — Hóa đơn và bản in đúng nhánh

Role admin/staff vào **Hóa đơn** (`/admin/billing`), lọc `cn2`, mở **Xem / In hóa đơn → In Hóa đơn**. Ở print preview, chỉ rõ mã hóa đơn, dịch vụ/số tiền và tên/địa chỉ/liên hệ chi nhánh phát hành; đóng preview, không cần máy in thật. Dùng hóa đơn đã chuẩn bị đúng lifecycle; doctor không có quyền phát hành/xác nhận thu tiền thay admin/staff. Nếu API trả trạng thái đang xử lý, dùng **Kiểm tra trạng thái hóa đơn**, không gửi yêu cầu lập hóa đơn mới để bỏ qua pending.

Nguồn: [AdminBillingPage và phần in](../../frontend/src/routes/admin/AdminBillingPage.tsx), [InvoiceIssueForm](../../frontend/src/routes/admin/InvoiceIssueForm.tsx), [billing flow](05-runtime-flows.md).

### D6 — VNPay Sandbox và nhánh cờ tắt

Role owner mở **Hóa đơn & Thanh toán** (`/owner/billing`), dùng hóa đơn thử chưa trả có sẵn, không đang chờ đối soát và không thuộc owner khác.

| Trạng thái đã chuẩn bị | Thao tác/diễn giải đúng |
| --- | --- |
| Mặc định `VNPAY_ENABLED=false` | **Thanh toán VNPay** bị ẩn. **Thanh toán tại cửa hàng** vẫn là lựa chọn riêng khi hóa đơn cho phép; không bấm nếu không muốn đổi trạng thái dữ liệu thử |
| Có attempt online cũ nhưng cờ đang tắt | Nút owner **Kiểm tra kết quả VNPay** bị vô hiệu hóa; không hứa demo QueryDR bằng nút này |
| Sandbox đã được cấu hình và bật trước buổi, trên môi trường được duyệt | Nút **Thanh toán VNPay** chuyển tới sandbox. Chỉ dùng dữ liệu thử được cấp riêng; không nhập thông tin ngân hàng thật hoặc trình chiếu bước nhập thông tin nhạy cảm |

Khi bật, quay về ứng dụng bằng cùng origin đã đăng nhập. Trang Return chỉ cung cấp thông tin/xác minh chuyển hướng; **Return một mình không ghi hóa đơn thành đã thanh toán**. Chỉ khi backend nhận và xác minh kết quả IPN/đối soát, kiểm giao dịch/số tiền rồi cập nhật hóa đơn và lịch sử, mới nói thanh toán đã được ghi nhận. Nếu vẫn pending, dừng và trình bày đúng pending, không chuyển sang trả tiền lần nữa.

Khi tắt, chỉ ngừng tạo thanh toán mới: IPN, xác minh Return và QueryDR phía backend vẫn có thể xử lý giao dịch đã mở nếu cấu hình ký merchant còn hợp lệ. Điều đó khác với quyền thao tác đang có trên UI owner. Không đổi cờ hoặc redeploy giữa buổi; nếu cần cả hai trạng thái, chuẩn bị hai môi trường được duyệt hoặc ảnh/clip trước buổi. Với VM đang tắt, trình diễn nhánh tắt là kết quả đúng, không coi là lỗi hệ thống. Chuyển khoản demo không chứng minh đã nhận tiền thật.

Nguồn: [VNPay Sandbox](../../VNPAY_SANDBOX.md), [OwnerBillingPage](../../frontend/src/routes/owner/OwnerBillingPage.tsx), [payment service](../../backend/src/application/services/payments.ts).

### D7 — Grafana qua SSH tunnel

Chuẩn bị tunnel trước buổi từ máy trình bày, không mở Grafana công khai. Người vận hành chuẩn bị SSH alias riêng trỏ đúng VM và khóa trên máy mình; không hiển thị cấu hình SSH hoặc thông tin đăng nhập. Lệnh sau là hướng dẫn, chưa được thực thi khi viết tài liệu:

```powershell
$VmSshAlias = Read-Host "SSH alias đã chuẩn bị riêng"
ssh -N -L 3000:127.0.0.1:3000 $VmSshAlias
```

Giữ terminal tunnel mở rồi vào **http://localhost:3000**, chọn dashboard **“Pet Healthcare: tải và tranh chấp”**. Nếu local port 3000 đang dùng, chuẩn bị một port local khác trước buổi, giữ port đích 3000 của project demo. Project tải `pet-load` dùng cổng Grafana khác; không nhầm đồ thị của nó với demo.

Chỉ vào request rate, p95/lỗi, CPU theo instance, outbox/queue/DLQ và số target đang scrape. Kiểm khoảng thời gian và độ mới của dữ liệu; số 0 do mất target không có nghĩa hệ thống khỏe. Không chạy benchmark để làm đẹp đồ thị trong buổi.

Nguồn: [VM README mục 9](../../deploy/vm/README.md), [observability](10-observability.md).

## 5. Fallback video hoặc local

### Chọn fallback theo trạng thái thực

| Tình huống | Cách xử lý |
| --- | --- |
| VM/mạng hoặc sandbox không đáp ứng trong mốc trình bày | Dừng thao tác, ghi rõ phần nào chưa hoàn tất; dùng clip do nhóm đã tự chuẩn bị và kiểm phát được trước buổi, nếu có |
| Chưa có clip | Dùng môi trường local đã chuẩn bị và kiểm chức năng; nếu local cũng chưa sẵn sàng, trình bày sơ đồ, bảng số có nguồn và giới hạn, không giả một lượt demo đã chạy |
| Đã có clip | Người giữ bản ghi xác nhận commit, thời điểm, role và môi trường; che bước nhập thông tin đăng nhập. Không ghi đè kết quả có lỗi thành PASS hoặc gọi clip là quan sát live |

Repo này không cung cấp một đường dẫn video đã được xác nhận. Việc quay/lưu/kiểm clip là công việc chuẩn bị riêng; tài liệu không khẳng định đã có bản ghi.

### Local: checkout đúng bản và project đã chuẩn bị riêng

Trước ngày bảo vệ, người vận hành chuẩn bị checkout độc lập ở **commit phát hành đã được primary review**, ghi SHA để đối chiếu. Không dùng mặc định nhánh cũ trong hướng dẫn clone, không tự chuyển nhánh hoặc tải phiên bản khác khi đang trình bày.

Điều kiện: Docker Engine đang chạy, Compose ≥2.24.4; image đúng bản đã build/cache sẵn; file cấu hình riêng đã có DB/RSA/service credential/broker/Redis/blob; project/volume local riêng, cổng và subnet `PET_NET_PREFIX` không trùng stack khác. Database đã migrate và có dữ liệu thử qua chuẩn bị được phép. Người vận hành tự giữ file cấu hình, không in nội dung ra màn hình.

Nếu chuẩn bị từ source, các bước build/migrate/seed phải xong trước buổi, trên project thử mới và theo [README hiện hành](../../README.md), [runbook từng service](../../deploy/phase2/README.md). Seed cần Node 24, dependencies và `backend/dist`; source build dùng `npm ci`, `npm run build` và `npm run phase2:build` theo luồng được chọn. Chỉ đánh dấu DB mới chưa có tài khoản/pet, không dùng fixture legacy cho stack tách. `npm run dev` riêng không dựng đủ ba service, worker, DB, broker, Redis và blob.

Các tên project/file dưới đây là tên chuẩn bị mẫu, **không khẳng định đang tồn tại**. Người vận hành phải thay bằng project/file riêng đã kiểm, tại root checkout đó:

```powershell
$Project = "defense-local"
$Config = ".env.defense-local"
git rev-parse --short HEAD
docker compose version
docker compose -p $Project --env-file $Config -f docker-compose.yml -f docker-compose.phase2.yml config --quiet
docker compose -p $Project --env-file $Config -f docker-compose.yml -f docker-compose.phase2.yml ps -a
```

Chỉ khi SHA, dữ liệu và cấu hình khớp môi trường local đã chuẩn bị, có thể khởi động lại stack đó mà không build/pull/recreate:

```powershell
docker compose -p $Project --env-file $Config -f docker-compose.yml -f docker-compose.phase2.yml up -d --no-recreate --no-build --pull never --wait
```

Dùng origin local đã cấu hình, thông thường **http://localhost:5173**, rồi đi lại D1–D6 bằng role/dữ liệu local. BLOB public endpoint cũng phải là địa chỉ browser local truy cập được. Sandbox/IPN cần cấu hình và kết nối ngoài riêng; không hứa hoàn tất VNPay khi offline. Grafana chỉ dùng nếu môi trường local đó có sẵn monitoring; hai file Compose chuẩn trên không tự thêm overlay Grafana VM.

Nếu image/DB/cấu hình hoặc dữ liệu còn thiếu, báo local chưa sẵn sàng và dùng phần thuyết trình có nguồn. Không chạy bootstrap, seed, migration hay benchmark bất chợt để cứu demo; không xóa volume, không reset DB và không trỏ seed/local về VM đang dùng.
