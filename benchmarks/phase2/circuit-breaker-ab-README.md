# Đo Circuit Breaker trước và sau sửa trên Kaggle

Mục tiêu là kiểm tra lỗi request trả muộn làm thay đổi trạng thái mạch mới, và đo hồi quy khi hệ thống khỏe. Đây không phải nghiệm thu công suất production hoặc đo tốc độ render trình duyệt.

## File để tải lên

- Notebook: `benchmarks/phase2/circuit-breaker-ab-kaggle.ipynb`.
- Dataset riêng tư: `circuit-breaker-ab-input.zip` do công cụ đóng gói tạo trong `test-results/circuit-ab-<UUID>/`.

Input chứa hai snapshot A/B, manifest từng file và `study.json`. A là code hiện tại với bản Circuit Breaker trước sửa được khôi phục; B chỉ khác A tại `packages/runtime/src/circuitBreaker.ts`. Cả hai giữ cùng các cải tiến thanh toán và cùng bộ đo. Không cần commit hoặc push để chạy snapshot này. File môi trường thật, khóa, DB và thông tin ngân hàng không được đưa vào input.

## Chạy trên Kaggle

1. Tạo Dataset **private**, upload ZIP input. Import notebook riêng và Add Input Dataset vừa tạo.
2. Chọn CPU, bật Internet. Để `MODE = 'smoke'`, chạy Run All.
3. Cell cuối cho tải ZIP kết quả. Mở `study-result.json`: cần `status = COMPLETE`; mọi kiểm của B phải đạt. Ba lỗi đồng thời của A phải tái hiện được như negative control.
4. Nếu smoke đạt, đổi `MODE = 'full'` rồi chạy lại từ đầu. Mỗi phiên dùng dữ liệu tổng hợp và process/DB riêng trong `/tmp`.
5. Tải ZIP kết quả, giữ cả dữ liệu thô và các mục lỗi hoặc thiếu mẫu.

Kiểm tra Internet cũng bật trong bản đã lưu chạy nền. Khi Internet tắt, `apt-get update` có thể chỉ cảnh báo rồi bước cài package mới thất bại; đây là lỗi chuẩn bị môi trường, chưa phải kết quả Circuit Breaker. Notebook hiện kiểm tra mạng trước, hiện tiến độ từng bước và giới hạn thời gian chờ. Nếu setup lỗi, tải `setup-diagnostic.json` trong Output để xem bước lỗi, mã trả về, timeout và nhóm nguyên nhân. Báo cáo này không chứa nội dung log chi tiết hoặc tham số lệnh; `setup.log` vẫn ở thư mục riêng trong `/tmp`.

Sampler `process-tree-v2` ghi riêng số tiến trình con đã thoát trong lúc đọc CPU/RAM (`child_exits_during_sample`). Chỉ bỏ qua `NoSuchProcess` của tiến trình con; mất tiến trình chính, PID chính bị tái sử dụng hoặc bất kỳ `AccessDenied` nào vẫn là lỗi telemetry và dừng bài đo. CPU của cây tiến trình có thể thiếu thời gian CPU từ các tiến trình con tồn tại ngắn; không dùng số liệu này để tự chứng nhận CPU đạt ngưỡng. Notebook chạy bộ kiểm thử sampler trên Linux với psutil 7.0.0 cho cả A/B trước khi chạy tải. Khi đổi sampler, tạo gói A/B mới và chạy lại đầy đủ; giữ kết quả cũ để đối chiếu, không trộn các lượt cũ vào kết quả mới.

## Thiết kế bài đo

Phần lỗi là kiểm thử component có điều khiển: sử dụng Circuit Breaker và gateway thật, HTTP downstream giả, đồng hồ giả và timeout rút ngắn. Kiểm request cũ trả thành công, request cũ timeout, half-open chỉ một probe, từ chối nghiệp vụ, fail-fast, phục hồi và hai breaker độc lập. Không trình bày thời gian của phần này như độ trễ web dưới tải.

Phần khỏe dựng đủ Core/Clinic/Notification, ba PostgreSQL DB, RabbitMQ, Redis, Nginx, dùng đường vào qua Core. Bộ phát open-loop có 80% đọc và 20% tạo lịch, fixture tổng hợp và đối soát sau ghi. Hai mức 20 và 40 request/giây; mỗi lượt warmup 120 giây rồi đo 450 giây. Thứ tự A–B–B–A–A–B ở mỗi mức, ba lượt cho mỗi bản. Tổng cửa sổ tải tối thiểu 114 phút, cộng cài đặt, build và khởi động stack; nên dành khoảng 3 giờ hoặc hơn tùy máy Kaggle.

Ngưỡng p95 B/A trên 1,10 được báo hồi quy. Mỗi API phải có ít nhất 1.000 mẫu thành công **trong từng lượt** và đạt các ngưỡng NFR đã có; thiếu mẫu hoặc không đạt điều kiện thì không kết luận không hồi quy. Tỷ lệ mang tính mô tả, chưa có khoảng tin cậy thống kê. CPU/RAM, lỗi 429/503/drop, throughput, đối soát và metric được giữ trong từng thư mục case để đọc kèm; verdict tự động hiện chỉ áp cho p95, không tự chứng nhận CPU đạt ngưỡng.

Smoke, bộ phát tải, telemetry hoặc đối soát lỗi sẽ ngừng tăng tải; lỗi không bị retry để lấy PASS. A tái hiện lỗi là kết quả mong đợi, nhưng không cho phép B có cùng lỗi. `COMPLETE` chỉ nghĩa bài đo kết thúc; smoke không phải kết quả nghiệm thu hiệu năng.

Mọi thành phần cùng một máy; chưa cưỡng chế quota CPU/RAM độc lập. Không chạy song song hai notebook hoặc tải nặng khác để tránh nhiễu. Không có thanh toán thật, dữ liệu thật hoặc gọi ngân hàng/VNPay. Kết quả fault component và số đo full-stack được báo riêng.

## Tạo lại gói

Trước khi sửa cần giữ bản `circuitBreaker.ts` của baseline trong thư mục ignored. Sau khi sửa và kiểm thử:

```powershell
python benchmarks/phase2/kaggle/make_circuit_ab_notebook.py
python -m unittest discover -s benchmarks/phase2/kaggle -p test_circuit_ab.py -v
node tools/phase2/package-circuit-ab.mjs test-results/circuit-ab-baseline/circuitBreaker.ts
```

Không thay baseline bằng file đã sửa. Công cụ sẽ từ chối khi A và B giống nhau; manifest xác nhận chỉ một file sản phẩm khác nhau. Receipt bàn giao H trong lịch sử không bị viết lại.
