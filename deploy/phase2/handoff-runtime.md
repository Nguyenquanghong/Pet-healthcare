# Đóng gói source có hash và kiểm bản giải nén

Công cụ đóng gói source hiện tại bằng manifest SHA256 và receipt, phục vụ tái hiện build/test. Hướng dẫn chạy ứng dụng: [HUONG_DAN_CHAY](../../HUONG_DAN_CHAY.md); ma trận kiểm: [validation](../../phase2-plan/04-validation-and-cutover.md). Gói có thể chứa thay đổi chưa commit, nên HEAD một mình không xác định toàn bộ source.

## Tạo và kiểm gói

Từ root repo đã cài dependency:

```powershell
npm run phase2:test:source
npm run phase2:handoff:package
# Chỉ kiểm hash/archive và giải nén:
npm run phase2:handoff:integrity -- test-results/phase2/handoff-<UUID>/receipt.json
# Kiểm cài/build/runtime trên bản giải nén, cần hạ tầng thử đã chạy:
npm run phase2:up
npm run phase2:handoff:verify -- test-results/phase2/handoff-<UUID>/receipt.json
```

Dùng đúng receipt.json của lần package. Artifact nằm trong test-results/phase2/handoff-<UUID>: source staging, pet-healthcare-phase2-source.tgz và receipt.json. Archive hash phải khớp trước khi giải nén; bản giải nén mới phải khớp sourceHash/manifestHash và danh sách path/size/hash.

[stage-source.mjs](../../tools/phase2/stage-source.mjs) đọc [original-local-baseline.json](../../phase2-plan/evidence/original-local-baseline.json) và [baseline-revisions.json](../../phase2-plan/evidence/baseline-revisions.json) cho metadata nguồn máy đọc. Baseline nguyên gốc và revision đã review được phân biệt; không lấy Markdown nhật ký làm đầu vào công cụ. [source-provenance.mjs](../../tools/phase2/source-provenance.mjs) định nghĩa chính xác root/file được đưa vào gói và các path bị loại.

Gói không mang .git, node_modules, generated client/dist, env thật, keys, DB/dump, uploads hoặc raw test artifacts. Manifest ghi source/provenance và file bị bỏ; không giả định mọi file trên ổ đĩa đều thuộc gói.

## Kiểm thủ công sau giải nén

Cần Node 24/npm 11, tar, Docker/Compose Linux containers, Chromium Playwright và nginx. Giải nén vào thư mục mới. Chạy checksum trước và sau kiểm; không cần .git hoặc dependencies của checkout gốc.

```powershell
node tools/phase2/check-handoff.mjs . <sourceHash-trong-receipt>
npm ci
npm run phase2:build
npm exec -- playwright install chromium
# Windows; Linux dùng nginx đã cài:
npm run phase2:prepare:nginx
npm run phase2:up
npm test
npm run phase2:verify
npm run build -w frontend
npm run phase2:test:notification-ui
node tools/phase2/check-document-links.mjs
node tools/phase2/check-handoff.mjs . <sourceHash-trong-receipt>
docker compose -f deploy/phase2/compose.test.yml stop
```

Suite dùng project thử riêng, marker và fixture; không mang context/credential/rows của máy gửi sang DB khác. Build/test ghi output vào thư mục generated/ignored được phép; source thay đổi làm kiểm hash thất bại.

## Cách đọc kết quả

Verifier giữ thư mục giải nén và log khi PASS/FAIL, ghi từng command/exit/duration vào verification-UUID.json cạnh receipt. Nginx Windows được pin/hash và giải nén riêng. Nếu có manifest, provenance phải lấy từ manifest đã kiểm; không fallback Git của thư mục cha.

Chạy trên thư mục mới của cùng host chỉ chứng minh tái hiện trong phạm vi host/hạ tầng đó. Nó chưa thay thế clone trên máy khác hoặc người vận hành độc lập. Hash chứng minh tính toàn vẹn so với receipt, không phải chữ ký số hay chứng nhận bảo mật.

Nếu đổi source/config sau khi package, tạo gói và kết quả kiểm mới. Không sửa hash để gán một lượt test cũ cho source đã đổi. Khi suite lỗi, giữ command/exit/log và xử lý nguyên nhân; không dùng retry/skip tự động để biến lượt lỗi thành PASS.
