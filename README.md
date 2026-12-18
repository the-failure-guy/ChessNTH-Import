# HuuDuyChess Studio (Windows Admin Desktop App)

Ứng dụng Windows dành riêng cho **Quản trị viên (Admin)** của nền tảng **HuuDuyChess (`ChessNTH`)** để thiết lập thế cờ, mô phỏng ván cờ, tạo **Bài tập mô phỏng** và **Thử thách**, sau đó đẩy trực tiếp lên **Kho quản lý bài tập & Kho thử thách** của hệ thống web.

Windows desktop application strictly for **Administrator (Admin)** accounts of **HuuDuyChess (`ChessNTH`)** to set up chess positions, record simulation lines, create **Simulation Exercises** and **Puzzles**, and upload them directly to the web system's **Exercise Library & Puzzle Repository**.

---

## Tính năng chính / Key Features

1. **Đăng nhập chỉ dành cho Quản trị viên (Admin-Only Gate)**:
   - Kết nối tới bất kỳ máy chủ web `ChessNTH` nào (`http://localhost:3000`, mạng LAN hoặc tên miền production HTTPS), hỗ trợ nút **Kiểm tra kết nối**.
   - Xác thực qua `POST /api/auth/admin-login` (và kiểm tra vai trò `role === 'admin'` nhiều lớp; tự động thu hồi token nếu máy chủ cũ chưa có `/admin-login`). Tài khoản `user`, `student`, `teacher` bị từ chối hoàn toàn.
   - Hỗ trợ ghi nhớ phiên đăng nhập an toàn (mã hóa token bằng Windows DPAPI qua Electron `safeStorage`) và tự động xử lý đăng nhập đồng thời / hết hạn phiên.
2. **Bàn cờ Studio trực quan (3 chế độ)**:
   - **1. Đặt thế cờ (Setup)**: Kéo thả hoặc bấm đặt 12 loại quân cờ, chuột phải/công cụ xóa quân, đặt sẵn *Bàn đầu / 2 Vua / Xóa hết*, xoay bàn cờ, chọn phe đi trước, quyền nhập thành (`K Q k q`), bắt tốt qua đường (`EP`), đồng bộ 2 chiều với mã **FEN** và kiểm tra luật cờ tức thì.
   - **2. Ghi nước đi mô phỏng (Record & Simulate)**: Đi quân hợp lệ trực tiếp trên bàn cờ (có hộp thoại chọn quân phong cấp, chuẩn hóa nhập thành UCI), phát lại hoạt ảnh từng nước, đi lại (Undo), và bấm **Gợi ý Stockfish** (gọi `POST /api/engine/hints` của Admin trên máy chủ web) để xem mũi tên & biến tốt nhất.
   - **3. Chơi thử (Test Solve)**: Giải thử bài tập / thử thách ngay trong ứng dụng trước khi đẩy lên web.
   - **Nhập từ PGN**: Mở file `.pgn` trên Windows hoặc dán PGN, chọn bất kỳ nước đi nào trong ván đấu để trích xuất ngay thành Bài tập hoặc Thử thách.
   - **Đọc database ChessBase (`.cbh`)**: bấm *Mở ChessBase (.cbh)* trong hộp thoại Nhập PGN (cần các file `.cbh`, `.cbg`, `.cbp`, `.cbt` cùng tên trong một thư mục). Ứng dụng giải mã ván cờ, thế cờ đặt sẵn và biến phụ thành PGN; đọc 5000 ván mỗi lượt (*Đọc tiếp*), chọn bảng mã chữ Windows-1252 / Windows-1258 / UTF-8. File nén `.cbv`/`.cbz` cần giải nén trong ChessBase trước; ván Chess960 và chú thích (`.cba`) chưa được đọc.
3. **Tạo & đẩy Bài tập mô phỏng lên Kho bài tập web (`/api/library/exercises`)**:
   - Chọn kho đích (*Kho chung Quản trị viên* hoặc kho giáo viên) và chọn/tạo thư mục ngay trong ứng dụng (`POST /api/library/folders`).
   - Đầy đủ tùy chọn khớp 100% hệ thống web: chế độ *Chấm điểm Stockfish / Tự do 2 phe*, diễn biến đáp án (hỗ trợ SAN, UCI, ký hiệu Tiếng Việt hoặc để trống cho Stockfish tự tính), *Chỉ nhận đúng nước trong đường đi (giống Lichess)*, kết quả thế cờ *Thắng ván cờ* hoặc *Hòa cờ*, mục tiêu *Đánh đến khi chiếu hết* hoặc *Giới hạn số nước đi (1–100)*, và lời giải thích.
4. **Tạo & đẩy Thử thách lên Kho thử thách web (`/api/library/puzzles`)**:
   - Đúng chuẩn Kho thử thách Lichess/ChessNTH: `FEN` trước nước mở đề của đối thủ, nước #1 là nước đối thủ, nước #2+ là lời giải của người chơi (tự gắn nhãn trực quan *Đề / Giải #1 / Đáp / Giải #2*), độ khó Elo (`400–3500`), chọn chủ đề theo nhóm kèm **Gợi ý chủ đề tự động** (`mateIn1..5`, `endgame`, `promotion`, `castling`, `enPassant`, ...).
5. **Hàng đợi tải lên & Nhập hàng loạt (Offline Queue & Batch Import)**:
   - Lưu bản nháp nội bộ ngay cả khi chưa đẩy, hỗ trợ nhập hàng loạt từ danh sách `FEN | ...`, file CSV Lichess, JSON hoặc **database ChessBase (`.cbh`)** (mỗi ván thành 1 bài tập: ván kết thúc bằng chiếu hết → mục tiêu *Đánh đến khi chiếu hết*, còn lại → giới hạn số nước của người chơi), xuất bản nháp `.json` dự phòng và đẩy hàng loạt lên web có thanh tiến trình.
6. **Quản lý Kho trên Web trực tiếp trong ứng dụng**:
   - **Kho** gọn trong 3 tab *Bài tập / Giáo trình / Thử thách*: đường dẫn thư mục, tìm kiếm trong thư mục và thư mục con, thư mục dạng thẻ chia lưới đều, danh sách bài / tài liệu với nút *Sửa* / *Mở* và menu "⋯" (đổi tên, di chuyển, nhân bản, xóa), *Giới hạn số nước* cho nhiều thư mục cùng lúc (tự điền theo tên "Mate in N"), kéo thả file Word / PDF để tải lên Giáo trình, chuyển giữa kho chung và kho giáo viên.
   - Trước khi đẩy bài tập lên, app hỏi đẩy vào thư mục nào (chọn trong danh sách hoặc tạo thư mục mới ngay trong hộp thoại).
   - Nút **Mở từ kho web** trong Studio Bài tập / Thử thách: chọn bài tập (tìm theo tên, thư mục, mã) hoặc thử thách (theo mã hoặc danh sách) có sẵn trên web để sửa ngay hoặc nhân bản.
   - **Hàng đợi**: ô số liệu chờ đẩy / đã đẩy / cần sửa, nút *Dọn hàng đợi* xóa nhanh mục đã đẩy, mục lỗi / thiếu thông tin hoặc tất cả.
   - **Kho thử thách** (duyệt theo nhóm chủ đề, mở theo mã thử thách, tải thêm, xóa).
   - Bấm **Sửa trong Studio** để nạp bất kỳ bài tập/thử thách nào đang có trên web vào bàn cờ trực quan để chỉnh sửa và cập nhật lại.
7. **Ký hiệu nước đi tiếng Việt như trên web** (Vua V, Hậu H, Xe X, Tượng T, Mã M; vd Mf3, Txe5+, e8=H) ở mọi chỗ hiển thị nước đi, kể cả gợi ý Stockfish. Ô đáp án nhận cả kiểu gõ tiếng Việt (Ma4, Xe4, e8=H). Dữ liệu gửi lên web và mã FEN vẫn giữ chuẩn quốc tế. Đổi trong menu ☰ › *Ký hiệu nước đi*.
8. **Quét database ChessBase** trên mọi ổ đĩa chỉ liệt kê database như trong ChessBase; file nén .cbv/.cbz, database thiếu .cbg, database trống và file nội bộ của chương trình (AppData, Temp, Program Files...) được ẩn, xem lại bằng ô *Hiện cả mục ChessBase không liệt kê*.
9. **Tạo video bài giảng từ giáo trình (Lecture videos)**:
   - Cách nhanh: kéo thả file vào hộp thoại, đặt **Tên video**, **Chọn chỗ lưu**, bấm **Tạo video** — app tự làm kịch bản (mặc định *Không dùng AI*, miễn phí), giọng đọc và video. Các lựa chọn khác (Claude AI, độ dài, xem/sửa kịch bản trước) nằm trong *Tùy chọn khác*.
   - Trong **Kho › Giáo trình**, bấm **Tạo video bài giảng** (hoặc "⋯" › *Tạo video bài giảng...* trên một tài liệu): kéo thả / chọn file Word (`.docx`) hoặc PDF, hoặc dùng tài liệu có sẵn trên web. Ứng dụng tự đọc số bài, tên bài và các mục của giáo trình.
   - **Kịch bản**: *Claude AI viết* (mô hình `claude-opus-5-5`, đọc cả hình thế cờ trong tài liệu, đi quân minh họa trên bàn cờ; cần khóa Claude API, lưu mã hóa bằng `safeStorage`, hoặc biến môi trường `ANTHROPIC_API_KEY`) hoặc *Không dùng AI* (đọc theo chữ trong tài liệu). **Độ dài video tự động theo nội dung giáo trình** (mặc định; ước tính từ lượng chữ, số mục và số trang/hình — bài ngắn thì video ngắn, bài dài thì video dài) hoặc chọn số phút. Kịch bản luôn có **phần dẫn dắt "Bài học hôm nay có gì?"** ở đầu video, rồi thẻ tiêu đề, các phần của bài, *Tổng kết bài học* và lời chào cuối. Xem và sửa từng câu trước khi tạo video; lưu / mở kịch bản `.json`.
   - **Video**: giọng đọc tiếng Việt lấy từ máy chủ web (`GET /api/tts`, Piper — máy chủ cần cài Piper), bàn cờ, bảng ý chính và phụ đề theo mẫu video giáo trình HuuDuyChess; ghi theo thời gian thực thành `.mp4` (hoặc `.webm` nếu máy không ghi được MP4), lưu vào `Videos/HuuDuyChess Bài giảng` (đổi được) kèm phụ đề `.srt` và kịch bản `.kichban.json`.
10. **Tự động tìm & cập nhật theo commit mới nhất trên GitHub (GitHub Commit Auto-Update)**:
   - Tự động kiểm tra commit mới nhất trên nhánh GitHub đã cấu hình (mặc định `the-failure-guy/ChessNTH-Import`, nhánh `main`) khi khởi động ứng dụng và định kỳ mỗi 15 phút (dùng `ETag` / `304 Not Modified` để không tốn hạn mức GitHub API).
   - **Cập nhật trực tiếp theo commit (tức thì)**: ngay sau khi bạn `git push`, ứng dụng tự tải gói commit mới nhất từ GitHub, giải nén an toàn, kiểm tra tính toàn vẹn, kích hoạt và khởi động lại vào đúng commit mới nhất (có cơ chế tự động quay về phiên bản an toàn nếu commit mới bị lỗi khởi động).
   - **Đóng gói tự động `.exe` qua GitHub Actions (`.github/workflows/release-win.yml`)**: mỗi khi đẩy code lên `main`/`master`, GitHub Actions tự động chạy test, gắn mã commit vào `src/shared/build-info.json`, build cả bộ cài NSIS Setup `.exe` và Portable `.exe` kèm mã kiểm tra SHA-256 (`update-manifest.json`), phát hành lên GitHub Release `latest`. Khi commit có thay đổi thư viện/Electron hoặc khi chọn chế độ cài `.exe`, ứng dụng tự tải, kiểm tra SHA-256 và nâng cấp Windows `.exe`.
   - Hỗ trợ cấu hình kho GitHub (`owner/repo` hoặc URL), nhánh, chế độ cập nhật, bật/tắt tự kiểm tra/tự tải và **GitHub Token mã hóa (`safeStorage`)** cho repository Private ngay trong hộp thoại **Cập nhật từ GitHub** trên thanh tiêu đề.

---

## Cài đặt & Chạy thử / Installation & Development

Yêu cầu: Node.js `>= 18`.

```bash
npm install
npm start       # Chạy ứng dụng desktop
npm run dev     # Chạy kèm DevTools
```

Đảm bảo máy chủ web `ChessNTH` đang chạy (mặc định `http://localhost:3000` bằng `npm start` trong thư mục `~/Documents/NTH/ChessNTH`).

---

## Đóng gói file chạy trên Windows (`.exe`) / Build for Windows

```bash
npm run build:win            # Tạo cả bộ cài NSIS Setup (.exe) và bản Portable (.exe) trong dist/
npm run build:win:nsis       # Chỉ tạo bộ cài đặt Windows (HuuDuyChess-Studio-Setup-1.0.0-x64.exe)
npm run build:win:portable   # Chỉ tạo bản chạy ngay không cần cài (HuuDuyChess-Studio-Portable-1.0.0-x64.exe)
npm run build:win:dir        # Tạo thư mục win-unpacked để kiểm tra nhanh
```

File đầu ra nằm trong thư mục `dist/`:
- `dist/HuuDuyChess-Studio-Setup-1.0.0-x64.exe` — Trình cài đặt Windows (tạo shortcut Desktop & Start Menu).
- `dist/HuuDuyChess-Studio-Portable-1.0.0-x64.exe` — Bản chạy trực tiếp trên Windows 10/11 64-bit không cần cài đặt.

---

## Kiểm thử tự động / Automated Tests

```bash
npm test                 # Chạy toàn bộ (Unit + Storage + Live ChessNTH API Integration + Real Electron E2E)
npm run test:unit        # Kiểm thử logic cờ vua, FEN/SAN/PGN/Batch & lưu trữ cục bộ
npm run test:integration # Kiểm thử API trực tiếp với server ~/Documents/NTH/ChessNTH/server.mjs
npm run test:e2e         # Kiểm thử giao diện Electron thực tế qua CDP (cần xvfb-run trên Linux headless)
```

---

## Cấu trúc dự án / Project Layout

| Đường dẫn / Path | Nội dung / Purpose |
| --- | --- |
| `src/main/main.cjs` | Trình khởi chạy mỏng (bootstrapper) chọn bản gốc hay bản cập nhật theo commit GitHub & tự động rollback khi lỗi |
| `src/main/runtime.cjs` | Tiến trình chính Electron: cửa sổ ứng dụng, giao thức `app://`, IPC bảo mật, tự động cập nhật & hộp thoại file Windows |
| `src/main/updateBootstrap.cjs` | Bộ kiểm tra tính toàn vẹn overlay, chống hạ cấp khi cài `.exe` mới và bảo vệ vòng lặp lỗi khi khởi động |
| `src/main/updater.mjs` | Động cơ tự động kiểm tra commit GitHub (ETag), tải tarball/Windows `.exe` (SHA-256) và tự cập nhật |
| `src/main/tarExtract.mjs` | Bộ giải nén `.tar.gz` thuần Node.js chống path traversal, symlink và decompression bomb |
| `src/main/preload.cjs` | Cầu nối `contextBridge` an toàn (`window.hdcStudio`) |
| `src/main/apiClient.mjs` | Giao tiếp HTTP với máy chủ `ChessNTH` (Admin Login, Library Exercises/Folders, Library Puzzles, Stockfish Hints) |
| `src/main/storage.mjs` | Lưu cấu hình, phiên Admin & GitHub Token mã hóa (`safeStorage`) và hàng đợi bản nháp nguyên tử |
| `src/shared/build-info.json` | Thông tin phiên bản, commit SHA, nhánh & repository GitHub nhúng trong bản build |
| `src/shared/chessLogic.mjs` | Kiểm tra FEN, phân tích nước đi (UCI/SAN/Tiếng Việt), đọc PGN, nhập hàng loạt, gợi ý chủ đề thử thách |
| `src/shared/chessbase.mjs` | Đọc database ChessBase (`.cbh` + `.cbg` + `.cbp` + `.cbt`) thành PGN (xem `THIRD_PARTY_NOTICES.md`) |
| `src/renderer/libraryView.js` | Kho Bài tập / Giáo trình (thư mục dạng thẻ + danh sách) |
| `src/renderer/pushDestinationModal.js` | Hộp thoại chọn thư mục (đẩy bài lên kho, di chuyển) |
| `src/shared/lectureScript.mjs` | Kịch bản video bài giảng: kiểm tra kịch bản, dựng kịch bản không cần AI, lời đọc (đọc ô cờ, nước đi), dòng thời gian & phụ đề `.srt` |
| `src/main/docExtract.mjs`, `src/main/lectureAi.mjs` | Đọc giáo trình Word / PDF (`vendor/pdfjs`) và nhờ Claude API viết kịch bản bài giảng |
| `src/renderer/lectureStudio.js`, `src/renderer/lectureCanvas.js` | Hộp thoại *Tạo video bài giảng* và bộ vẽ / ghi video (canvas + MediaRecorder) |
| `src/shared/puzzleThemes.mjs` | Danh mục chủ đề thử thách song ngữ khớp 100% `ChessNTH` |
| `src/renderer/*.js` | Giao diện Studio: Đăng nhập Admin, Bàn cờ Chessground, Form Bài tập, Form Thử thách, Hàng đợi, Trình duyệt Kho Web, Nhập PGN, Cập nhật GitHub |
| `.github/workflows/release-win.yml` | GitHub Actions tự động chạy test, đóng gói Windows `.exe` và phát hành Release `latest` mỗi lần push |
| `scripts/generate-build-info.mjs`, `scripts/generate-update-manifest.mjs` | Script nhúng commit SHA khi build và tạo `update-manifest.json` kèm SHA-256 |
| `vendor/`, `assets/` | Thư viện `chessops`, `chessground`, `pdf.js`, bộ quân cờ `cburnett`, logo video bài giảng và biểu tượng Windows `.ico` / `.png` |
| `tests/` | Bộ kiểm thử Unit, Storage, Auto-Updater, Integration (live `ChessNTH`) và Electron E2E |
