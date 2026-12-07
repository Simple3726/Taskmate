---
name: mvp-roadmap
description: >-
  Guides step-by-step implementation and verification of Taskmate MVP (v0.1) across its 6 ordered stages.
  Use this skill when planning, scaffolding, or building any stage of Taskmate v0.1, or checking what comes next.
---

# Taskmate MVP (v0.1) Implementation Roadmap

Follow the 6 sequential stages from Section 12.2 of [`docs/SPEC-v1.1.md`](../../../docs/SPEC-v1.1.md). Verify each stage builds and passes tests before moving to the next.

## Stage 1 — Project Scaffold & Ocean Glass Theme (`Bước 1`)
- Scaffold `electron-vite` (Main, Preload, Renderer with React + TypeScript `strict: true`).
- Configure Tailwind CSS, `shadcn/ui`, `lucide-react`, `framer-motion`, `sonner`, and `Be Vietnam Pro` font (`tabular-nums`).
- Define Ocean Glass CSS variables/utilities (activate the `ocean-glass-ui` skill for exact tokens).
- Install `better-sqlite3` and `drizzle-orm`; verify native module compilation against Electron's Node ABI on Windows (`electron-builder install-app-deps` or `@electron/rebuild`).
- **Verification:** App launches cleanly on Windows with custom frameless Ocean Glass shell and opens an in-memory or local SQLite WAL connection in Main.

## Stage 2 — Database & 3-Column Main Window (`Bước 2`)
- Implement Drizzle schema + migrations + repositories in `src/main/db/` for all Section 6 tables (`workspaces`, `tasks`, `subtasks`, `tags`, `task_tags`, `captures`, `ai_runs`, `dictionary`, `sync_queue`, `settings`).
- Seed default workspace `"Cá nhân"` (`is_default = 1`).
- Expose Zod-validated IPC handlers in `src/main/ipc/` and `src/preload/`.
- Build the 3-column Main window (`236px` left glass sidebar, virtualized center task list via `@tanstack/react-virtual`, `360px` right inline detail drawer).
- Support smart views (`Hôm nay`, `Sắp tới`, `Quá hạn`, `Inbox`, `Tất cả`, per-workspace), filters/sorting, Done toggle, `Ctrl+F` local SQLite keyword search, 30-day soft delete, `needs_review` `"Ổn"` dismissal, and safe `http(s)://` auto-linkify via `shell.openExternal`.
- **Verification:** Vitest repository tests pass; smooth 60 FPS scrolling with synthetic 10,000 tasks; links open safely in default browser.

## Stage 3 — System Tray & Quick-Capture Spotlight (`Bước 3`)
- Implement single-instance lock, system tray menu (`Mở Taskmate`, `Quick-capture`, `Inbox (n)`, `Thoát`), and Windows auto-start option.
- Destroy Main `BrowserWindow` (`win.destroy()`) on close (`X`) to keep idle RAM `< 200 MB`; recreate on Tray open.
- Pre-initialize frameless transparent Quick-capture Spotlight (`560px`, `alwaysOnTop: true`) toggled via `Alt+Shift+Space` in `< 300 ms`.
- Implement `@workspace` autocomplete (showing `"Thủ công (không gửi AI)"` badge when `no_ai = 1`), `/raw` or `!` manual prefix, `Enter` submit / `Shift+Enter` newline / `Esc` close, pin button, and immediate write to `captures`.
- **Verification:** `/raw` and `no_ai` captures create manual tasks directly with zero AI calls; Spotlight opens `< 300 ms`; closing Main window releases Renderer process in Task Manager.

## Stage 4 — Gemini TaskParser & Transaction Commit (`Bước 4`)
- Implement `TaskParser` in `src/main/ai/` using `@google/genai` (Flash model, Structured Output JSON Schema) + Zod validation + `ai_runs` logging (30-day retention).
- Handle 20s timeout / offline (`captures.status = 'pending'`), HTTP 429 exponential backoff (max 3 retries), and malformed schema (1 retry, then `failed`).
- Commit no-question parses atomically in 1 SQLite transaction (`source_capture_id`) and display 10-second Undo `sonner` toast.
- **Verification:** Activate `vietnamese-ai-parser` skill and pass `>= 90%` (target 14/14) of the canonical Vietnamese test suite in Vitest.

## Stage 5 — Ask-Back Flow & Inbox Queue (`Bước 5`)
- When Gemini returns `questions` (max 3), store output in `captures.draft_payload` (`status = 'needs_answer'`) and expand the Spotlight dialog inline.
- Support number shortcuts (`1`, `2`, `3`) for suggestion pills; resolve pill clicks locally in `0ms` without calling Gemini.
- Support `"Bỏ qua, lưu tạm"` (`needs_review = true`, fallback `"Cá nhân"` workspace) and max-1-call free-text refinement.
- Build the Inbox view (`pending` / `failed`, `needs_answer`, `skipped`) with Resume Answer, Retry AI (single/batch), Convert to Manual Task, Delete, badge counters, and auto-retry queue on reconnect (max 1 req / 2s).
- **Verification:** Vitest integration tests cover draft_payload -> local pill resolution -> atomic task insert and offline -> pending -> auto-retry flows.

## Stage 6 — Automated Backup, Settings & `.exe` Packaging (`Bước 6`)
- Implement SQLite Backup API in `src/main/backup/`: daily backup (first launch of day + every 24h) and pre-migration backup into `%APPDATA%/Taskmate/backups/taskmate-YYYYMMDD-HHmmss.db`, retaining last 7 days.
- Implement full JSON Export (excluding all `safeStorage` secrets).
- Build iOS-style Settings screen (`FR-10`) using `safeStorage` (Windows DPAPI) for Gemini API key + connection test button.
- Package Windows x64 `.exe` installer via `electron-builder`.
- **Verification:** Fresh install of packaged `.exe` creates DB, runs migrations, backs up cleanly, encrypts API key via DPAPI, and passes end-to-end Quick-capture flow.
