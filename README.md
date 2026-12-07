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
