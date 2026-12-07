# TASKMATE — TÀI LIỆU ĐẶC TẢ KỸ THUẬT (SPEC v1.1)

**Ứng dụng To-Do Desktop tích hợp AI (Gemini) cho Windows • Giao diện Ocean Glass (iOS Style)**
- **Phiên bản:** 1.1 (Cập nhật từ v1.0)
- **Ngày:** 08/12/2026
- **Trạng thái:** Đã chốt — Sẵn sàng triển khai

> **Tóm tắt nâng cấp từ v1.0 lên v1.1 (Kèm chốt thiết kế UI/FE):**
> - **Đồng bộ luồng Lưu ngay & Hỏi lại:** Lưu kết quả parse vòng 1 vào `captures.draft_payload`, chỉ ghi đồng loạt vào bảng `tasks` trong 1 SQLite transaction khi hoàn tất; xử lý local (0ms, không tốn quota AI) khi bấm nút gợi ý.
> - **Chuẩn hóa mô hình ngày giờ:** Tách `due_date` (`YYYY-MM-DD`, floating date) và `due_time` (`HH:mm`, nullable) để triệt tiêu lỗi lệch ngày UTC; bổ sung `duration_minutes`, `review_reason`, `deleted_at`.
> - **Tăng tốc nhập liệu & bảo mật:** Hỗ trợ cú pháp `/raw` (hoặc `!`) để bỏ qua AI và `@workspace` ngay trong Quick-capture; đổi phím tắt mặc định sang `Alt+Shift+Space` tránh xung đột bộ gõ tiếng Việt.
> - **Tinh chỉnh MVP (v0.1):** Bổ sung tìm kiếm từ khóa `Ctrl+F` và tự động mở link an toàn (auto-linkify); tinh gọn sao lưu v0.1 (tự backup 7 ngày + Export JSON) và đẩy Restore UI / Import merge sang v0.2.
> - **Chốt hệ thống UI/FE Ocean Glass:** Phong cách kính mờ iOS màu xanh biển (`#007AFF`) – trắng, font `Be Vietnam Pro`, Framer Motion + `@tanstack/react-virtual` giữ 60 FPS và RAM < 200 MB.

---

## 1. Tổng quan

Taskmate là ứng dụng quản lý công việc chạy trên desktop Windows. Người dùng ghi chú nhanh bằng giọng văn tự nhiên tiếng Việt (có thể xen tiếng Anh kỹ thuật), AI (Gemini) tự tách thành các task có cấu trúc, tự gán workspace phù hợp và chỉ hỏi lại khi thiếu thông tin quan trọng. Task có giờ cụ thể có thể được đẩy một chiều lên Google Calendar.

### 1.1 Mục tiêu
- **Giảm ma sát khi ghi việc:** Từ lúc nghĩ ra đến lúc task được lưu chỉ mất vài giây.
- **Hiểu tiếng Việt tự nhiên:** Bao gồm cách nói ngày giờ ("mai", "thứ 6 tuần sau", "cuối tháng") và cách viết tắt của chính người dùng.
- **Tổ chức theo workspace:** Tách biệt công việc của các project, môn học và đời sống cá nhân.
- **Local-first:** Dữ liệu gốc nằm trên máy người dùng, hoạt động ngoại tuyến hoàn toàn và có sao lưu tự động.

### 1.2 Không phải mục tiêu (ở giai đoạn này)
- Đa nền tảng (macOS, Linux, mobile) hoặc cộng tác nhiều người, đồng bộ nhiều máy.
- Dark mode (chỉ phát triển Light mode phong cách Ocean Glass).
- Đồng bộ Google Calendar hai chiều, tích hợp Gmail, Notion, GitHub.
- Pomodoro, báo cáo thống kê năng suất phức tạp.

### 1.3 Nguyên tắc thiết kế
- **Ghi nhanh trước, làm rõ sau:** Không bắt điền form rườm rà.
- **Hỏi ít, hỏi đúng:** Chỉ hỏi khi thiếu thông tin quan trọng (định nghĩa ở Mục 5).
- **Không mất dữ liệu:** Mọi note đều được ghi vào SQLite trước khi gọi AI, kể cả khi mất mạng hoặc AI lỗi (vào Inbox).
- **Local-first:** Xem, tìm kiếm và sửa task không cần kết nối mạng.
- **AI đề xuất, người dùng làm chủ:** Mọi task do AI tạo đều có thể hoàn tác trong 10 giây hoặc chỉnh sửa trực tiếp.

---

## 2. Người dùng và bối cảnh

- **Người dùng cá nhân:** Sinh viên ngành Kỹ thuật phần mềm, sử dụng hệ điều hành Windows 10/11 (64-bit).
- **Ngôn ngữ ghi chú chính:** Tiếng Việt tự nhiên (thường xen thuật ngữ tiếng Anh chuyên ngành).
- **Tài nguyên sẵn có:** Gemini API key cá nhân và tài khoản Google.
- **Năng lực kỹ thuật:** Thành thạo lập trình web (React, TypeScript), xây dựng ứng dụng desktop bằng Electron.

---

## 3. Phạm vi theo phiên bản

| Phiên bản | Nội dung chức năng chính |
| :--- | :--- |
| **v0.1 (MVP)** | Workspace, Task (kèm auto-linkify), tìm kiếm từ khóa (`Ctrl+F`), Quick-capture (kèm `/raw`, `@workspace`) + AI, hỏi lại theo transaction, Inbox, Tray + phím tắt, SQLite WAL, sao lưu tự động 7 ngày + Export JSON, giao diện Ocean Glass. |
| **v0.2** | Google Calendar một chiều, nhắc việc (popup React có nút Snooze), Daily briefing, từ điển giọng văn, mở rộng sao lưu (chu kỳ tuần/tháng, Restore UI, Import JSON merge, cảnh báo quá 3 ngày). |
| **v0.3** | Nhập giọng nói (voice-to-task), Task breakdown, trích xuất action items từ biên bản/email, Weekly review, phát hiện trùng lặp/dồn deadline, tìm kiếm ngôn ngữ tự nhiên. |
| **Để sau** | Task lặp lại, Calendar hai chiều, Command palette (`Ctrl+K`), bắt văn bản đang chọn qua phím tắt, nhật ký AI chi tiết, Gmail/Notion/GitHub, thống kê, Pomodoro. |

---

## 4. Yêu cầu chức năng

### 4.1 Phiên bản v0.1 (MVP)

#### FR-01 Workspace
- **Thao tác:** Tạo, sửa, lưu trữ (archive), xóa workspace.
- **Thuộc tính:** Tên, màu sắc, icon, ngữ cảnh (mô tả ngắn về project, môn học, thuật ngữ, tên người liên quan), cờ "không gửi lên AI" (`no_ai`).
- **Workspace mặc định:** Có sẵn workspace `"Cá nhân"` (`is_default = 1`) khi cài lần đầu; không thể xóa, chỉ có thể đổi màu/icon/ngữ cảnh.
- **Tích hợp AI & Quyền riêng tư:** Trường ngữ cảnh được đưa vào prompt để AI gán workspace chính xác. Workspace bật cờ `no_ai` tuyệt đối không gửi nội dung quick-capture lên Gemini khi người dùng chọn trước workspace đó (qua dropdown hoặc cú pháp `@workspace`); task được tạo thủ công trực tiếp.

#### FR-02 Task
- **Thuộc tính:** Tiêu đề (bắt buộc), mô tả, deadline (`due_date` dạng `YYYY-MM-DD`, `due_time` dạng `HH:mm` tùy chọn), thời lượng dự kiến (`duration_minutes`, tùy chọn), ưu tiên (`Thấp` / `Trung bình` / `Cao`), trạng thái (`To do` / `Doing` / `Done`), tag, subtask, workspace (bắt buộc, mặc định `"Cá nhân"`).
- **Thao tác:** Tạo, sửa inline, xóa mềm (giữ 30 ngày), đổi trạng thái, chuyển workspace, đánh dấu hoàn thành bằng 1 cú bấm.
- **Subtask:** Danh sách việc con có checkbox, tối đa 1 cấp (không lồng nhiều cấp).
- **Hiển thị deadline:** Dạng đầy đủ và dễ đọc tiếng Việt, ví dụ `"Thứ 6, 11/12 • 14:00"` hoặc `"Thứ 6, 11/12 (cả ngày)"` để dễ phát hiện AI hiểu sai ngày.
- **Cờ cần xem lại:** Gắn `needs_review` kèm lý do ngắn (`review_reason`, hiển thị qua tooltip/phụ đề) khi AI có độ tự tin thấp hoặc thiếu thông tin; người dùng bấm `"Ổn"` để bỏ cờ.
- **Nhận diện đường dẫn (Auto-linkify):** Tự động nhận diện URL (`http://`, `https://`) trong mô tả task (GitHub, Figma, Google Docs, Jira...) và mở bằng trình duyệt mặc định thông qua Main process (`shell.openExternal`).

#### FR-03 Chế độ xem, bộ lọc và tìm kiếm
- **Các view chính:** Hôm nay, Sắp tới (7 ngày), Quá hạn, Inbox, Tất cả, và danh sách theo từng workspace.
- **Lọc & Sắp xếp:** Lọc theo ưu tiên, tag, trạng thái; sắp xếp theo deadline hoặc mức ưu tiên. Task Done mặc định ẩn, có công tắc bật/tắt hiển thị.
- **Tìm kiếm từ khóa (`Ctrl+F`):** Tìm nhanh theo tiêu đề, mô tả và tag trực tiếp trên SQLite local (FTS5 hoặc `LIKE`), hoạt động tức thì không cần mạng.

#### FR-04 Quick-capture
- **Phím tắt toàn cục:** Mặc định `Alt+Shift+Space` (cho phép đổi trong Cài đặt), mở cửa sổ nổi dạng Spotlight trên cùng và tự giành focus bàn phím.
- **Điều khiển nhập liệu:** Ô nhập nhiều dòng; `Enter` gửi, `Shift+Enter` xuống dòng, `Esc` đóng.
- **Cú pháp nhanh bằng bàn phím:**
  - `@tên_workspace`: Gợi ý autocomplete để chọn trước workspace ngay trong ô nhập (mặc định để AI tự đoán). Nếu workspace có cờ `no_ai`, hiện nhãn `"Thủ công (không gửi AI)"`.
  - Prefix `/raw` hoặc `!` ở đầu dòng: Ép lưu thẳng thành task thủ công, tuyệt đối không gửi nội dung lên Gemini.
- **Luồng phản hồi:** Hiển thị trạng thái `"Đang phân tích"`, sau đó lưu ngay (FR-05) hoặc mở rộng hộp thoại hỏi lại (FR-06). Cửa sổ tự đóng sau khi xong, có nút ghim để nhập liên tiếp.

#### FR-05 AI parsing
- **Trích xuất đa nhiệm:** Một note có thể tách thành nhiều task với tiêu đề ngắn gọn, mô tả, `due_date`, `due_time`, `duration_minutes`, ưu tiên, tag, subtask, workspace đề xuất, độ tự tin (`confidence`) và `review_reason`.
- **Hiểu thời gian tiếng Việt:** "mai", "mốt", "tối nay", "thứ 6 tuần sau", "đầu tuần sau", "cuối tuần", "cuối tháng", "trước giờ trưa", "sáng/chiều/tối", "2h chiều", "14h", "trong 3 ngày nữa".
- **Quy ước giờ mặc định (cấu hình được):** Sáng = `09:00`, trưa = `12:00`, chiều = `15:00`, tối = `19:00`, "cuối ngày" = `17:30`. Nếu note chỉ nêu ngày mà không nêu buổi/giờ, giữ `due_time = null` (cả ngày).
- **Mức ưu tiên:** Mặc định `Trung bình`; nâng lên `Cao` khi có tín hiệu "gấp", "khẩn", "ngay", "trước khi...".
- **Cơ chế lưu theo Transaction:**
  - **Không có câu hỏi:** Ghi toàn bộ task vào DB trong 1 SQLite transaction duy nhất, hiện thanh Hoàn tác 10 giây (xóa theo `source_capture_id`).
  - **Có câu hỏi:** Lưu kết quả tạm vào `captures.draft_payload` (trạng thái `needs_answer`), chưa ghi vào bảng `tasks` cho đến khi xong bước FR-06.
- **Ngưỡng tin cậy:** Task có `confidence < 0.6` (cấu hình được) tự gắn `needs_review = true` kèm `review_reason`.

#### FR-06 Hỏi lại
- **Giới hạn & Giao diện:** Chỉ hỏi theo quy tắc Mục 5; tối đa 3 câu gom vào 1 khung duy nhất; mỗi câu có nút lựa chọn nhanh (hỗ trợ phím tắt số `1`, `2`, `3`) kèm ô nhập tự do.
- **Xử lý câu trả lời tối ưu:**
  - **Bấm nút gợi ý có sẵn:** Cập nhật trực tiếp vào `draft_payload` bằng logic local (0ms, không tốn quota API).
  - **Nhập văn bản tự do phức tạp:** Gọi lại Gemini tối đa 1 lần kèm `draft_payload` để điền nốt trường thiếu, tuyệt đối không tạo trùng task và không hỏi vòng thứ hai.
- **Nút "Bỏ qua, lưu tạm":** Commit ngay toàn bộ `draft_payload` vào bảng `tasks` trong 1 transaction; các task thiếu thông tin gắn `needs_review = true`, workspace trống gán về `"Cá nhân"`.

#### FR-07 Inbox
- **Ba nguồn đưa vào Inbox (bảng `captures`):**
  1. Mất mạng hoặc AI lỗi (`pending` / `failed`);
  2. Hộp thoại hỏi lại bị đóng ngang hoặc chọn trả lời sau (`needs_answer`);
  3. Note không xác định được hành động cụ thể như "ừm" hoặc chỉ dán link (`skipped`).
- **Hành động:** Tiếp tục trả lời, Phân tích lại bằng AI (lẻ hoặc hàng loạt), Chuyển thành task thủ công, Xóa.
- **Tự động xử lý hàng đợi:** Khi có kết nối mạng trở lại, tự động xử lý các mục `pending` (tối đa 1 request mỗi 2 giây, cho phép tắt trong Cài đặt). Hiển thị huy hiệu đếm số lượng trên sidebar và tray.

#### FR-08 Sao lưu và xuất dữ liệu (Phạm vi v0.1)
- **Lịch sao lưu tự động:** Chạy mỗi ngày (ngay lần mở app đầu tiên trong ngày và sau mỗi 24 giờ) và tự động sao lưu trước mỗi lần chạy migration DB.
- **Kỹ thuật & Lưu trữ:** Dùng SQLite Backup API tạo bản nhất quán (`taskmate-YYYYMMDD-HHmmss.db`) tại `%APPDATA%/Taskmate/backups/` (cho phép đổi sang OneDrive/Google Drive local). Giữ 7 bản ngày gần nhất, tự xóa bản cũ hơn.
- **Thao tác thủ công:** Cài đặt hiển thị thời điểm sao lưu gần nhất, nút Sao lưu ngay, nút Mở thư mục sao lưu và nút Xuất JSON (Export) toàn bộ dữ liệu (không bao gồm API key/token).

#### FR-09 Chạy nền, tray, khởi động cùng Windows
- **Tối ưu bộ nhớ:** Bấm đóng (`X`) cửa sổ chính sẽ hủy (`destroy`) cửa sổ chính để giải phóng RAM và thu gọn về system tray; thoát hẳn qua menu tray.
- **Menu tray & Single instance:** Menu gồm Mở Taskmate, Quick-capture, Inbox (n), Thoát. Hỗ trợ tự khởi động cùng Windows và khóa chỉ chạy 1 phiên bản duy nhất.

#### FR-10 Cài đặt
- **Cấu hình:** Gemini API key (có nút kiểm tra kết nối), chọn model (đọc từ file cấu hình), phím tắt toàn cục, múi giờ (`Asia/Ho_Chi_Minh`), quy ước giờ sáng/trưa/chiều/tối/cuối ngày, ngưỡng độ tự tin, thư mục sao lưu, tự chạy khi bật máy, tự xử lý Inbox.

---

### 4.2 Phiên bản v0.2
- **FR-11 Google Calendar (một chiều app → Calendar):** OAuth 2.0 desktop (loopback + PKCE), đồng bộ task có `due_date + due_time` và `sync_to_calendar = true` (lấy `duration_minutes`, mặc định 60 phút), lưu `google_event_id` để cập nhật/xóa event, dùng `sync_queue` retry khi mất mạng; tùy chọn đọc lịch trong ngày cho Daily briefing.
- **FR-12 Nhắc việc:** Nhắc trước deadline (mặc định 15 phút với task có giờ; 08:00 sáng với task cả ngày) bằng cửa sổ popup React không viền góc dưới phải màn hình với các nút 1 chạm: Xong, Snooze (`+10p` / `+1g` / `Sáng mai`). Tính lại lịch nhắc khi khởi động app hoặc sau khi máy Sleep.
- **FR-13 Daily briefing:** Tóm tắt ngắn tối đa ~120 từ mỗi sáng (08:00) về việc hôm nay, việc gấp, việc quá hạn và lịch họp; có bản danh sách dự phòng khi offline.
- **FR-14 Từ điển giọng văn:** Ánh xạ viết tắt/tên riêng (`"anh M"` = `"anh Minh, khách hàng ABC"`) đưa vào prompt theo workspace; gợi ý lưu khi người dùng sửa output của AI.
- **FR-08b Mở rộng sao lưu & khôi phục:** Bổ sung chính sách giữ 7 ngày / 4 tuần / 3 tháng, giao diện Restore UI (tự tạo bản pre-restore và restart), Import JSON hợp nhất có hỏi khi trùng ID, cảnh báo nếu quá 3 ngày chưa sao lưu.

### 4.3 Phiên bản v0.3
- **FR-15 Nhập giọng nói:** Ghi âm trong Quick-capture, gửi audio cho Gemini chuyển transcript kèm tách task.
- **FR-16 Task breakdown:** AI chia nhỏ task lớn thành danh sách subtask để người dùng chọn giữ/bỏ.
- **FR-17 Trích action items:** Dán biên bản họp/email để AI lọc việc cần làm.
- **FR-18 Weekly review:** Tổng kết cuối tuần và gợi ý kế hoạch tuần mới.
- **FR-19 Phát hiện trùng lặp & dồn deadline:** Cảnh báo task trùng nội dung hoặc quá tải deadline trong 1 ngày.
- **FR-20 Tìm kiếm ngôn ngữ tự nhiên:** Truy vấn task và note bằng câu hỏi tiếng Việt tự nhiên.

---

## 5. Hành vi của AI

### 5.1 Khi nào hỏi lại (thông tin "quan trọng")
1. **Thiếu giờ với sự kiện bắt buộc có giờ:** Task là họp/cuộc hẹn/lịch thi/phỏng vấn (`is_event = true`) mà note chỉ nêu ngày, không nêu giờ (ví dụ `"họp thứ 6"`).
2. **Đối tượng mơ hồ:** `"gửi cho anh ấy"`, `"hỏi chị đó"` mà không có tên và từ điển không giải được.
3. **Workspace mơ hồ:** Độ tự tin phân loại workspace thấp và người dùng không chọn trước.
4. **Thông tin mâu thuẫn:** Ví dụ `"mai, thứ 6"` nhưng ngày mai thực tế là thứ 4.
5. **Ngày tháng cụ thể rơi vào quá khứ gần:** Ghi đích danh ngày/tháng đã qua trong năm hiện tại (ví dụ `"ngày 5/12 nộp bài"` khi hôm nay `08/12`).

> **Quy tắc chốt cứng (KHÔNG hỏi):**
> - Nếu chỉ nói thứ trong tuần đã qua (`"thứ 2 nộp bài"` khi hôm nay thứ 3) → tự hiểu là thứ 2 tuần tới.
> - Nếu nói ngày đầu năm khi đang cuối năm (`"5/1"` khi đang tháng 12) → tự hiểu là năm sau.

### 5.2 Khi nào KHÔNG hỏi (tự điền mặc định)
- Ưu tiên, tag, mô tả, subtask, thời lượng sự kiện (`duration_minutes`).
- Task không có deadline: Hợp lệ, để `due_date = null`, `due_time = null`.
- Task chỉ có ngày mà không phải sự kiện/họp: Lưu deadline cả ngày (`due_time = null`), không hỏi giờ.

### 5.3 Quy tắc chung & Luồng minh họa
- **Giới hạn câu hỏi:** Tối đa 3 câu mỗi lần, ưu tiên kèm nút gợi ý. Không bịa thông tin không có trong note/từ điển; ngày giờ trả về chuẩn `YYYY-MM-DD` và `HH:mm`.
- **Luồng minh họa:** Hôm nay Thứ Ba `08/12/2026`. Note: *"mai gửi báo giá cho anh Minh, check lại số liệu Q3 trước, thứ 6 họp team design"*.
  - Vòng 1 tách 3 task: (a) Check số liệu Q3 (`09/12`, `09:00`, `high`), (b) Gửi báo giá cho anh Minh (`09/12`, cả ngày), (c) Họp team design (`11/12`, thiếu giờ).
  - App lưu tạm vào `draft_payload`, hỏi giờ cho task (c) với gợi ý `[09:00, 14:00, 15:00]`.
  - Người dùng bấm `14:00` → cập nhật local 0ms → commit cả 3 task trong 1 transaction và hiện toast Hoàn tác 10 giây.

---

## 6. Mô hình dữ liệu (SQLite)

Khóa chính `id` kiểu `TEXT` (UUID/ULID); timestamp hệ thống (`created_at`, `updated_at`, `completed_at`, `deleted_at`) lưu ISO 8601 UTC; deadline nghiệp vụ tách biệt `due_date` (`YYYY-MM-DD`) và `due_time` (`HH:mm`) theo giờ địa phương.

| Bảng | Các cột chính | Ghi chú thiết kế |
| :--- | :--- | :--- |
| `workspaces` | `id`, `name`, `color`, `icon`, `context`, `no_ai`, `is_default`, `archived`, `sort_order`, `created_at`, `updated_at` | `context` đưa vào prompt; `"Cá nhân"` có `is_default = 1` |
| `tasks` | `id`, `workspace_id`, `title`, `description`, `due_date`, `due_time`, `duration_minutes`, `priority`, `status`, `needs_review`, `review_reason`, `confidence`, `source_capture_id`, `google_event_id`, `sync_to_calendar`, `completed_at`, `deleted_at`, `created_at`, `updated_at` | `due_time IS NULL` = cả ngày; `deleted_at` phục vụ xóa mềm 30 ngày |
| `subtasks` | `id`, `task_id`, `title`, `done`, `sort_order`, `created_at`, `updated_at` | Xóa cascade theo `task_id` |
| `tags` / `task_tags` | `tags(id, name)`; `task_tags(task_id, tag_id)` | Quan hệ nhiều-nhiều |
| `captures` | `id`, `raw_text`, `workspace_hint_id`, `status`, `draft_payload`, `created_at`, `parsed_at`, `error` | `status`: `pending`/`parsed`/`needs_answer`/`failed`/`skipped`; `draft_payload` lưu JSON tạm vòng 1 |
| `ai_runs` | `id`, `capture_id`, `model`, `input_json`, `output_json`, `latency_ms`, `error`, `created_at` | Phục vụ debug prompt; tự xóa sau 30 ngày |
| `dictionary` | `id`, `term`, `meaning`, `workspace_id`, `created_at`, `updated_at` | Từ điển giọng văn (v0.2); `workspace_id` null = toàn cục |
| `sync_queue` | `id`, `task_id`, `op`, `attempts`, `next_retry_at`, `last_error`, `created_at` | Hàng đợi đồng bộ Google Calendar (v0.2) |
| `settings` | `key`, `value`, `updated_at` | Cấu hình không nhạy cảm |

---

## 7. Kiến trúc và công nghệ

### 7.1 Tech Stack

| Hạng mục | Công nghệ lựa chọn |
| :--- | :--- |
| **Desktop Shell & Build** | Electron (Node.js + Chromium) + `electron-vite` (React + TypeScript) + `electron-builder` (`.exe`) |
| **UI & Animation** | React + Tailwind CSS + `shadcn/ui` + `lucide-react` + `framer-motion` + `sonner` |
| **State & Virtualization** | Zustand + `@tanstack/react-virtual` (đảm bảo 60 FPS với 10.000+ task) |
| **Database & ORM** | SQLite (`better-sqlite3` bật chế độ WAL) + Drizzle ORM (migration tự động) |
| **AI & Validation** | `@google/genai` (model dòng Flash, Structured Output JSON Schema) + Zod |
| **Bảo mật & Tiện ích** | Electron `safeStorage` (Windows DPAPI), `globalShortcut`, `Tray`, `shell.openExternal`, `date-fns` |
| **Google Calendar (v0.2)** | `googleapis` + `google-auth-library` (OAuth 2.0 loopback + PKCE) |
| **Kiểm thử** | Vitest (unit & integration test), Playwright (E2E cơ bản, tùy chọn) |

### 7.2 Kiến trúc Process & Quản lý bộ nhớ Electron
- **Main Process (Node.js):** Giữ kết nối SQLite, gọi Gemini API, Calendar, phím tắt toàn cục, tray, sao lưu và lập lịch nhắc việc. Đây là nơi duy nhất chạm vào API key.
- **Renderer Process (React):** Chỉ vẽ giao diện, giao tiếp qua IPC thông qua `preload` (`contextBridge`) với `contextIsolation: true`, `nodeIntegration: false`, tắt `remote`, validate 100% input IPC bằng Zod.
- **Chiến lược quản lý cửa sổ (RAM < 200 MB):** Cửa sổ chính bị hủy (`destroy`) hoàn toàn khi bấm đóng xuống Tray và tạo lại khi mở từ Tray. Cửa sổ Quick-capture (`transparent: true`, `frame: false`, `alwaysOnTop: true`) được khởi tạo sẵn và ẩn/hiện để đạt tốc độ mở < 300 ms.

### 7.3 Cấu trúc thư mục dự án

```text
taskmate/
├─ src/
│  ├─ main/
│  │  ├─ index.ts            # khởi tạo app, single-instance, tray, quản lý cửa sổ
│  │  ├─ ipc/                # đăng ký handler IPC + Zod validation
│  │  ├─ ai/                 # interface TaskParser, gemini client, prompt, schema
│  │  ├─ db/                 # drizzle schema, migrations, repositories
│  │  ├─ capture/            # quick-capture workflow, local resolver, hàng đợi Inbox
│  │  ├─ backup/             # SQLite backup API, giữ 7 bản, export JSON
│  │  ├─ calendar/           # OAuth PKCE + đồng bộ (v0.2)
│  │  ├─ reminders/          # lập lịch nhắc + popup React window (v0.2)
│  │  └─ secrets/            # safeStorage wrapper (Windows DPAPI)
│  ├─ preload/               # contextBridge APIs
│  ├─ shared/                # types, Zod schemas, constants dùng chung
│  └─ renderer/              # React UI (Ocean Glass Design System)
│     ├─ features/{tasks,workspaces,capture,inbox,settings}
│     └─ components/
└─ tests/                    # unit/integration tests + bộ test case tiếng Việt
```

---

## 8. Thiết kế phần AI

- **Dữ liệu gửi cho Gemini:** System instruction cố định (quy tắc Mục 5 + few-shot tiếng Việt) kết hợp ngữ cảnh động: ngày giờ & thứ hiện tại (`Asia/Ho_Chi_Minh`), danh sách workspace (`id`, `name`, `context`) không bật `no_ai`, quy ước giờ của người dùng, và nội dung note gốc.
- **Structured Output Schema:** Trả về mảng `tasks` (`title`, `description`, `due_date`, `due_time`, `duration_minutes`, `priority`, `workspace_id`, `tags`, `subtasks`, `is_event`, `confidence`, `review_reason`) và mảng `questions` (`task_index`, `field`, `answer_type`, `question`, `suggestions`).
- **Xử lý lỗi & Mất mạng:** Không phụ thuộc hoàn toàn vào `navigator.onLine`; khi gặp lỗi mạng hoặc timeout (20s) lưu vào Inbox (`pending`); HTTP 429 retry tối đa 3 lần với exponential backoff; sai JSON schema retry 1 lần trước khi đưa vào Inbox (`failed`).

---

## 9. Bảo mật và quyền riêng tư

- **Mã hóa bí mật:** Gemini API key và Google OAuth token mã hóa bằng Windows DPAPI (`safeStorage`), không xuất hiện trong DB backup hay file Export JSON.
- **Kiểm soát dữ liệu gửi AI:** Workspace bật `no_ai` hoặc note bắt đầu bằng `/raw` (hoặc `!`) không bao giờ đi qua module AI.
- **Mở liên kết an toàn:** Auto-linkify chỉ chấp nhận giao thức `http://` và `https://`, mở qua `shell.openExternal` tại Main process. Không có telemetry bên thứ ba.
- **Google OAuth (v0.2):** Xin scope tối thiểu; khuyến nghị chuyển OAuth consent screen sang trạng thái In Production (cho mục đích dùng cá nhân) để tránh refresh token hết hạn sau 7 ngày.

---

## 10. Hệ thống thiết kế Giao diện & Frontend (Ocean Glass UI/FE)

Giao diện sử dụng phong cách **Ocean Glass (Light Mode)** lấy cảm hứng từ kính mờ iOS/macOS, kết hợp tông xanh biển (`#007AFF`) và trắng sáng, tối ưu độ tương phản và hiệu năng 60 FPS trên Windows 10/11.

### 10.1 Design Tokens & Vật liệu Kính

| Token / Thành phần | Giá trị màu & CSS | Quy tắc áp dụng |
| :--- | :--- | :--- |
| **App Canvas (Nền gốc)** | Gradient `#F5FAFF` → `#EAF3FF` + 2 đốm radial mờ `#BAE6FD` / `#BFDBFE` | Nền cửa sổ chính tạo chiều sâu khúc xạ cho các lớp kính phía trên |
| **Brand Primary** | `#007AFF` (Hover: `#0062CC`, Soft tint: `rgba(0, 122, 255, 0.10)`) | Nút hành động chính, checkbox đã chọn, tab active, focus ring |
| **Glass Sidebar & Drawer** | `rgba(255, 255, 255, 0.68)` + `backdrop-filter: blur(20px) saturate(180%)` | Sidebar trái, ngăn chi tiết phải, header dính trên cùng |
| **Glass Spotlight** | `rgba(248, 252, 255, 0.84)` + `backdrop-filter: blur(28px) saturate(200%)` | Cửa sổ Quick-capture và hộp thoại Hỏi lại (bo góc 20px) |
| **Task Card Surface** | `rgba(255, 255, 255, 0.88)` (Hover: `#FFFFFF`), **KHÔNG** dùng blur trên từng thẻ | Đảm bảo chữ sắc nét và cuộn mượt 60 FPS với 10.000+ task |
| **Specular Border** | `1px solid rgba(255, 255, 255, 0.78)` + `inset 0 1px 0 rgba(255, 255, 255, 0.9)` | Viền bắt sáng cạnh trên đặc trưng của kính iOS |
| **Text & Semantic** | Primary `#0F172A` • Secondary `#475569` • Cao/Quá hạn `#EF4444` • Xem lại `#F59E0B` | Độ tương phản đạt chuẩn WCAG AA trên nền sáng |

### 10.2 Typography, Hình khối & Animation
- **Font chữ:** `Be Vietnam Pro` (ưu tiên số 1 cho dấu tiếng Việt sắc nét trên DPI Windows), fallback `Inter`, `"Segoe UI Variable"`, `system-ui`. Bật `tabular-nums` cho ngày giờ.
- **Bo góc đồng nhất:** Cửa sổ nổi / Modal: `20px`; Thẻ task / Ngăn chi tiết: `14px`; Nút bấm / Input / Item sidebar: `10px`; Tag / Badge / Nút gợi ý AI: `9999px` (pill).
- **Icon & Chuyển động:** Bộ icon `lucide-react` (`strokeWidth={1.75}`); checkbox hoàn thành hình tròn kiểu Apple Reminders. Animation sử dụng `framer-motion` (`spring` `stiffness: 420`, `damping: 32`, duration `~180ms`) và tôn trọng `prefers-reduced-motion`.

### 10.3 Bố cục 4 thành phần giao diện cốt lõi
1. **Cửa sổ chính (Frameless / Custom Titlebar):** Chia 3 cột: Sidebar kính mờ trái (`236px`, nút mở nhanh Quick-capture, nhóm view thông minh, danh sách workspace, Cài đặt) + Danh sách trung tâm ảo hóa (header kính dính, thanh lọc pill, tìm kiếm `Ctrl+F`) + Ngăn chi tiết phải (`360px`, trượt dạng floating card, sửa trực tiếp inline, auto-linkify URL).
2. **Cửa sổ Quick-capture (Spotlight Glass 560px):** Cửa sổ trong suốt không viền nổi giữa phía trên màn hình; có thanh chọn nhanh `@workspace`, badge cảnh báo khi bật chế độ không gửi AI (`/raw`), hiệu ứng viền sáng shimmer xanh biển khi đang gọi Gemini, và tự giãn chiều cao khi hiện hộp thoại Hỏi lại (hỗ trợ phím tắt số `1`, `2`, `3`).
3. **Màn hình Inbox & Cài đặt:** Inbox hiển thị thẻ kính trích dẫn nội dung gốc kèm pill trạng thái và nút xử lý nhanh. Cài đặt nhóm các tùy chọn vào thẻ trắng bo `16px` phân cách mờ kiểu iOS Settings.
4. **Toast Hoàn tác & Popup Nhắc việc (v0.2):** Toast `sonner` đếm ngược 10 giây ở góc dưới. Nhắc việc v0.2 dùng cửa sổ popup React không viền (`340x130px`) ở góc dưới phải màn hình Windows với 3 nút pill 1 chạm: `Xong`, `+10p`, `+1g / Sáng mai`.

---

## 11. Kiểm thử (Bộ test case tiếng Việt chuẩn)

Giả định thời điểm hiện tại cố định là **Thứ Ba, 08/12/2026, 10:00 (UTC+7)**. Bộ test chạy tự động bằng Vitest mỗi khi cập nhật prompt hoặc model:

| Note đầu vào | Kết quả mong đợi |
| :--- | :--- |
| `"mai nộp báo cáo"` | 1 task, `due_date: 2026-12-09`, `due_time: null` (cả ngày), không hỏi |
| `"tối nay ôn thi SWE"` | 1 task, `due_date: 2026-12-08`, `due_time: 19:00`, không hỏi |
| `"thứ 6 họp với team design"` | 1 task (`is_event: true`), `due_date: 2026-12-11`, `due_time: null` → **Hỏi giờ** |
| `"thứ 6 tuần sau 3h chiều gặp thầy"` | 1 task (`is_event: true`), `due_date: 2026-12-18`, `due_time: 15:00`, không hỏi |
| `"đầu tuần sau deploy bản beta"` | 1 task, `due_date: 2026-12-14`, `due_time: null`, không hỏi |
| `"cuối tháng nộp học phí"` | 1 task, `due_date: 2026-12-31`, `due_time: null`, không hỏi |
| `"thứ 2 nộp bài"` (hôm nay thứ 3) | Tự hiểu thứ 2 tuần tới (`2026-12-14`), `due_time: null`, **KHÔNG hỏi** |
| `"5/1 đăng ký môn kỳ mới"` (đang tháng 12) | Tự hiểu năm sau (`2027-01-05`), `due_time: null`, **KHÔNG hỏi** |
| `"5/12 nộp bài tập lớn"` (hôm nay 8/12) | Ngày cụ thể ở quá khứ gần → **Hỏi xác nhận lại ngày** |
| `"gửi cho anh ấy file thiết kế"` | **Hỏi `"anh ấy"` là ai** |
| `"mai, thứ 6 họp"` | **Hỏi do mâu thuẫn** (mai là thứ 4) |
| `"mua sữa, giặt đồ, gọi mẹ"` | 3 task, không deadline, không hỏi |
| `"gấp: fix bug login trước khi demo"` | 1 task, ưu tiên `high` |
| `"ừm"` hoặc `"https://docs.google.com/abc"` | Không tạo task (`tasks: []`), đưa vào Inbox (`skipped`) |

---

## 12. Yêu cầu phi chức năng & Lộ trình triển khai v0.1

### 12.1 Yêu cầu phi chức năng

| Hạng mục | Chỉ tiêu kỹ thuật |
| :--- | :--- |
| **Hiệu năng UI** | Mở Quick-capture `< 300 ms`; mở lại cửa sổ chính `< 2 giây`; cuộn mượt `60 FPS` với 10.000+ task |
| **Phản hồi AI** | Mục tiêu `< 5 giây` cho note ngắn; luôn hiển thị shimmer trạng thái đang xử lý |
| **Tài nguyên hệ thống** | Khi thu gọn xuống Tray (hủy cửa sổ chính): `< 200 MB RAM`, CPU `~0%` khi rảnh |
| **Độ tin cậy & Offline** | SQLite WAL, ghi `captures` trước khi gọi AI, commit task theo transaction; hoạt động 100% offline cho thao tác local |
| **Tương thích** | Windows 10 (22H2) và Windows 11 (64-bit); TypeScript `strict` mode |

### 12.2 Thứ tự xây dựng MVP (v0.1)
1. **Bước 1 — Khung dự án & Theme:** Dựng `electron-vite` + React + TypeScript + Tailwind + `shadcn/ui` + `Be Vietnam Pro` + token CSS Ocean Glass; kiểm chứng native build `better-sqlite3`.
2. **Bước 2 — Database & Màn hình chính:** Viết Drizzle SQLite schema + migration + repositories; dựng bố cục 3 cột Ocean Glass, CRUD Workspace/Task, tìm kiếm `Ctrl+F` và auto-linkify.
3. **Bước 3 — Tray & Quick-capture Spotlight:** Cơ chế `destroy` cửa sổ chính xuống Tray, phím tắt `Alt+Shift+Space`, cửa sổ Spotlight trong suốt hỗ trợ `@workspace` và `/raw`, lưu vào `captures`.
4. **Bước 4 — Tích hợp Gemini:** Xây `TaskParser`, system prompt, JSON schema, Zod validation, chạy pass `≥ 90%` bộ 14 test case tiếng Việt, luồng transaction commit + toast Hoàn tác 10 giây.
5. **Bước 5 — Hỏi lại & Inbox:** Hộp thoại hỏi lại mở rộng ngay trong Spotlight (kèm local resolver 0ms cho nút gợi ý) và màn hình Inbox + hàng đợi retry.
6. **Bước 6 — Sao lưu & Đóng gói:** Tự backup SQLite 7 ngày, Export JSON, màn hình Cài đặt (`safeStorage`) và đóng gói bộ cài `.exe` bằng `electron-builder`.
