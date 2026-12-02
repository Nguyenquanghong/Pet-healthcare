# Dữ liệu để vẽ biểu đồ bảo vệ

Các CSV chép số đã công bố trong [ADR-P16](../../../phase2-plan/architecture-work/adr-p16-vm-deployment-and-scale-out.md), đối chiếu snapshot `d6214d2`. Đây là bản xuất tài liệu, không phải phép đo mới hoặc chứng nhận công suất của checkout hiện tại. Số trong ngoặc của ADR được giữ ở cột `*_round_1`, `*_round_2`; số trung bình được chép đúng như ADR công bố, kể cả `597`, `867` và `847`, không tính lại từ các số từng lượt đã làm tròn.

| File | Hàng kết quả | Phạm vi nguồn |
| --- | ---: | --- |
| [core-hop-ab.csv](core-hop-ab.csv) | 12 `DATA` | ADR-P16, mục A/B chặng Core, 02/12: route × 1/2/3 Clinic; tách hai mức tải |
| [clinic-local-read.csv](clinic-local-read.csv) | 6 `DATA` | ADR-P16, mục Clinic tự kiểm quyền đọc, 02/12: tắt/2 s/10 s × 1/3 Clinic |
| [seasonal-small-peak.csv](seasonal-small-peak.csv) | 10 `DATA` | Bốn hàng bảng Bằng chứng; small bổ sung từ VM README §12; năm mức tải showcase 01/12 là nhóm riêng |
| [multi-branch-abc.csv](multi-branch-abc.csv) | 3 `MISSING`, không có `DATA` | A chưa có định nghĩa xác minh được; B/C có tên protocol nhưng không có kết quả đo công bố |

## Đọc CSV và lọc hàng

File dùng UTF-8 có BOM để Excel nhận tiếng Việt, dấu phẩy phân cột, LF kết thúc hàng và quy tắc quote RFC 4180: mọi trường được bọc bằng dấu `"`, dấu quote bên trong được nhân đôi. Mỗi file là bảng chữ nhật, header nằm ngay hàng đầu, không có comment preamble. Khi nhập Excel, chọn UTF-8, delimiter dấu phẩy và dấu chấm làm dấu thập phân; để trống ô số thiếu thay vì thay bằng 0.

`record_type` phân biệt:

- `SOURCE`: mô tả nguồn và cách xuất số; không phải điểm để vẽ.
- `LIMITS`: giới hạn phép đo, thiết kế và phạm vi kết luận; không phải điểm để vẽ.
- `DATA`: giá trị đã được nguồn công bố. Một hàng có thể thiếu một chỉ số; đọc `missing_reason`.
- `MISSING`: thiếu bằng chứng kết quả; giữ hàng để thấy khoảng trống, không vẽ thành số 0.

Ví dụ với pandas:

```python
import pandas as pd

table = pd.read_csv("core-hop-ab.csv", encoding="utf-8-sig")
data = table.loc[table["record_type"].eq("DATA")]
latency_800 = data.loc[data["user_count"].eq(800)].dropna(subset=["p95_ms"])
throughput_1200 = data.loc[data["user_count"].eq(1200)].dropna(subset=["req_s"])
```

Giữ `user_count`, `study_id` và các chiều cấu hình khi nhóm hoặc vẽ. Các cột `source_file`, `supplemental_source_file`, `source_section`, `source_lines`, `repository_snapshot`, commit/run ID nếu có, `missing_reason`, `limits`, `notes` giúp truy lại từng hàng. Nhiều đường dẫn hoặc phạm vi dòng trong một ô được ngăn bằng `;`; số dòng áp dụng cho snapshot nguồn. Chuỗi `L155-L163` là tham chiếu dòng, không phải ngày.

## Đơn vị và dữ liệu thiếu

- `req_s`: request/giây theo cách nguồn báo cáo; không tự đồng nhất với throughput nghiệp vụ thành công. Hàng không keepalive có 33% lỗi 502.
- `p95_ms`, `p95_ms_round_*`: millisecond. Ở A/B, giá trị tổng hợp là trung bình các p95 từng lượt được công bố, không phải p95 gộp từ request thô.
- `local_decision_pct`, `error_pct`: phần trăm, nên `11` nghĩa là 11%, `0.31` nghĩa là 0,31%.
- `local_decision_ratio`: tỷ lệ 0–1, chỉ đổi đơn vị từ phần trăm công bố (`11 / 100 = 0.11`), không tính lại từ bộ đếm request. 11%/25% ứng với 1/3 Clinic ở thời hạn 2 s; 64%/70% ứng với 1/3 Clinic ở 10 s.
- `lease_s`, `stage_duration_s`: giây; số user, vCPU, CPU được ghim, instance và lượt là số đếm. `stack_cpu_limit=4` mô tả phép ghim stack, không có nghĩa đã đo trên VM 4 vCPU thật.
- `measurement_date_reported` chỉ có ngày mà nguồn công bố; không suy timezone hoặc thời điểm chạy từ ngày commit. Số thập phân trong CSV luôn dùng dấu chấm. `1.358 ms`/`2.170 ms` trong văn bản Việt của showcase được xuất thành `1358`/`2170` millisecond.
- Ô trống nghĩa là không công bố, không xác minh hoặc không áp dụng; lý do nằm trong `missing_reason`. Ví dụ `lease_s` khi tắt local read là không áp dụng. Không dùng nội suy hoặc số của nhóm khác để lấp ô.

## Phạm vi từng biểu đồ

**Core-hop A/B:** ở 800 user nguồn chỉ công bố p95; `req_s` và hai cột req/s từng lượt để trống. Ở 1.200 user nguồn chỉ công bố req/s; p95 để trống. `833` req/s thuộc 1.200 user, không thuộc 800 user. Không ghép throughput 1.200 và latency 800 thành một điểm có cùng mức tải. Số 400 user cũng không được xuất vì bảng A/B không công bố chỉ số ở mức đó.

**Local read:** đây là prototype ADR-P18 chưa gộp ở thời điểm đo, không phải cấu hình demo mặc định. Bảng không công bố p95. `146 ms` ở đoạn dưới bảng là một quan sát thu hồi đọc riêng, không phải p95 hoặc bảo đảm độ trễ broker. HTTP loopback và DB mới là bối cảnh protocol `pet-load` được mô tả trong [VM README §7](../../../deploy/vm/README.md); CSV ghi rõ đây là bối cảnh thiết lập, không phải xác minh lại raw manifest của từng lượt ADR-P18.

**Seasonal:** `study_id` tách bảng bằng chứng lịch sử, small bổ sung và showcase 01/12. Small có 400 user, 392 req/s, p95 50 ms từ [VM README §12](../../../deploy/vm/README.md); `error_pct=0` lấy từ tiêu đề bảng “Số đo (VM FPT, pet-load, 0 lỗi)” ở L155 áp dụng cho hàng small L157, không suy từ Tết 9/9 hoặc tiêm dại 8/8. Phép đo small ghim stack vào 4 CPU trên host 8 vCPU; VM 4 vCPU/8 GB thật và peak 16 vCPU chưa đo. Không coi small/peak hoặc các hàng 28/11 là A/B giữ nguyên tài nguyên. Showcase 01/12 chỉ có một lượt, riêng ở 2.000 user báo 0,31% 503; “0 lỗi tới 2.000 user” của lượt 28/11 thuộc 2 Core + 1 Clinic, không thuộc mọi hàng peak.

**Đa chi nhánh A/B/C:** không có bảng số đo A/B/C trong ADR-P16, VM README §12, README kiến trúc, tài liệu 12 hoặc nguồn phase2-plan đã đối chiếu. [Protocol B](../../../deploy/vm/load/branch-hotspot.mjs) L3 mô tả dồn tải tại `main`, quan sát ảnh hưởng nền tại `cn2`; [protocol C](../../../deploy/vm/load/branch-spillover.mjs) L3 mô tả khách bị `main` từ chối thử đặt lại ở `cn2`. [run.sh](../../../deploy/vm/load/run.sh) L311 đối chiếu B/C với hai script. Tài liệu prereg được code nhắc tới, *multi-branch-effect-prereg-20261202.md* (phase2-plan), không có trong tracked snapshot. A vẫn chưa có định nghĩa xác minh được. Không gán A/B/C thành 1/2/3 chi nhánh, không lấy mặc định script hoặc sức chứa 38 làm kết quả đo. Chưa có môi trường đo thực thi A/B/C được xác minh; giới hạn một VM/HTTP loopback/DB mới của các study khác không chứng minh A/B/C đã được chạy như vậy.

Các số chỉ có giá trị với nguồn, workload, tài nguyên và mức tải đã nêu. Không trộn bridge/Kaggle, phép đo replica Clinic, test correctness đa chi nhánh hoặc cấu hình protocol để tạo kết quả còn thiếu.
