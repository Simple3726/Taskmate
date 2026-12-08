# Taskmate

> **Ứng dụng To-Do Desktop tích hợp AI (Gemini) cho Windows • Giao diện Ocean Glass (iOS Style)**

Taskmate giúp ghi chú công việc nhanh bằng tiếng Việt tự nhiên (kèm thuật ngữ tiếng Anh kỹ thuật), tự động bóc tách thành các task có cấu trúc, phân loại vào đúng Workspace và chỉ hỏi lại khi thực sự thiếu thông tin quan trọng — hoạt động theo triết lý **Local-first** trên nền SQLite WAL.

## Tài liệu Đặc tả & Kiến trúc

- **Đặc tả kỹ thuật đầy đủ (Spec v1.1):** [`docs/SPEC-v1.1.md`](./docs/SPEC-v1.1.md)
- **Quy tắc cho AI Agent (Antigravity):** [`AGENTS.md`](./AGENTS.md)
- **Workspace Skills cho Antigravity:** [`.agents/skills/`](./.agents/skills/)

## Tech Stack chính

- **Desktop Shell & Build:** Electron + `electron-vite` (React + TypeScript strict) + `electron-builder` (`.exe` cho Windows 10/11 x64)
- **UI & Design System:** Ocean Glass (Light Mode, `#007AFF`), Tailwind CSS, `shadcn/ui`, `lucide-react`, `framer-motion`, `sonner`, font `Be Vietnam Pro`
- **State & Hiệu năng:** Zustand + `@tanstack/react-virtual` (60 FPS với 10.000+ task, RAM `< 200 MB` khi thu xuống Tray)
- **Database:** `better-sqlite3` (WAL mode) + Drizzle ORM + SQLite Backup API
- **AI & Validation:** `@google/genai` (Gemini Flash Structured Output) + Zod
- **Bảo mật:** Electron `safeStorage` (Windows DPAPI), cờ `no_ai` theo Workspace, cú pháp `/raw` hoặc `!` bỏ qua AI

## Lộ trình MVP (v0.1)

1. **Bước 1 — Khung dự án & Theme:** Khởi tạo `electron-vite` + React + TS + Tailwind + `shadcn/ui` + Ocean Glass tokens + kiểm chứng `better-sqlite3`.
2. **Bước 2 — Database & Màn hình chính:** Drizzle schema/migrations/repositories, layout 3 cột Ocean Glass, CRUD Workspace/Task, tìm kiếm `Ctrl+F`, auto-linkify.
3. **Bước 3 — Tray & Quick-capture Spotlight:** Hủy cửa sổ chính xuống Tray, phím tắt `Alt+Shift+Space`, Spotlight hỗ trợ `@workspace` & `/raw`.
4. **Bước 4 — Tích hợp Gemini:** `TaskParser`, prompt tiếng Việt + Structured Output + Zod, pass `>= 90%` bộ 14 test case tiếng Việt, commit theo transaction + Undo 10s.
5. **Bước 5 — Hỏi lại & Inbox:** Khung hỏi lại mở rộng trong Spotlight (local resolver 0ms cho nút gợi ý) + màn hình Inbox & hàng đợi retry.
6. **Bước 6 — Sao lưu & Đóng gói:** Sao lưu tự động 7 ngày, Export JSON, Cài đặt (`safeStorage`), đóng gói `.exe`.

## Tính năng Phiên bản v0.2 (Đã hoàn thành)

- **FR-14 — Từ điển giọng văn (`dictionary`):** Ánh xạ từ viết tắt/tên riêng theo Workspace hoặc toàn cục (tôn trọng cổng bảo mật `no_ai`), tự động gợi ý lưu vào Từ điển khi người dùng sửa task do AI tạo.
- **FR-08b — Sao lưu GFS, Khôi phục & Nhập JSON:** Chính sách lưu giữ GFS (`7 ngày / 4 tuần / 3 tháng`), Restore UI tự động tạo bản `pre-restore` trước khi khôi phục, Import JSON gộp dữ liệu có chọn chiến lược trùng ID, và cảnh báo khi quá 3 ngày chưa sao lưu.
- **FR-12 — Nhắc việc (`Reminders`):** Popup góc dưới bên phải màn hình (`~340x130px`, Ocean Glass) nhắc trước hạn 15 phút (hoặc `08:00` cho việc cả ngày) với nút một chạm `Xong`, `+10p`, `+1g`, `Sáng mai`; tự động tính lại lịch khi máy thức dậy từ chế độ Sleep.
- **FR-13 — Daily Briefing:** Bản tóm tắt đầu ngày ngắn gọn (`<= 120` từ) kèm chế độ tóm tắt cục bộ khi offline và bảo vệ dữ liệu `no_ai`.
- **FR-11 — Google Calendar Một Chiều:** Xác thực OAuth 2.0 Desktop (Loopback `127.0.0.1` + PKCE S256, mã hóa token bằng Windows DPAPI), hỗ trợ đăng nhập 1 chạm với Google và hàng đợi `sync_queue` tự thử lại khi mất mạng.

## Tính năng Phiên bản v0.3 (Đã hoàn thành)

- **FR-11b — Đăng nhập Google 1 chạm:** Nhúng sẵn cấu hình OAuth Desktop mặc định lúc đóng gói, đơn giản hóa giao diện còn 1 nút `"Đăng nhập với Google"`.
- **FR-15 — Nhập giọng nói (Voice-to-Task):** Thu âm trực tiếp trên Quick-capture Spotlight và gửi Gemini Multimodal trích transcript + tách task (tự đổi model khi quá tải `503/429`, chặn Workspace `no_ai`).
- **FR-16 — Task Breakdown:** Nút `"Chia nhỏ bằng AI"` trong ngăn chi tiết, đề xuất các bước con 1 cấp kèm checkbox cho người dùng chọn giữ/bỏ trước khi thêm.
- **FR-17 — Trích xuất Action Items:** Dán biên bản họp/email dài để AI lọc đầu việc cần làm và duyệt chọn trước khi commit theo transaction.
- **FR-18 — Weekly Review:** Màn hình Tổng kết tuần thống kê tỷ lệ hoàn thành 7 ngày qua, biểu đồ khối lượng 7 ngày tới, nút dời hàng loạt việc quá hạn và gợi ý kế hoạch tuần mới.
- **FR-19 — Phát hiện trùng lặp & dồn deadline:** Phân tích cục bộ 0ms phát hiện task trùng tiêu đề tiếng Việt và cảnh báo ngày bị dồn `>= 6` việc hoặc `> 8 giờ`.
- **FR-20 — Tìm kiếm ngôn ngữ tự nhiên:** Chế độ `"Hỏi AI"` ngay tại thanh tìm kiếm `Ctrl+F`, chuyển câu hỏi tiếng Việt tự nhiên thành bộ lọc SQLite cục bộ trên cả `tasks` và `captures`.
