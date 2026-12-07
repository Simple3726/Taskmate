---
description: Core architecture, security, data model, and Ocean Glass UI rules for the Taskmate Windows Electron desktop app (Spec v1.1).
---

# Taskmate — Antigravity Workspace Rules (Spec v1.1)

This repository contains **Taskmate**, a local-first AI-powered To-Do desktop application for Windows 10/11 (x64) built with **Electron + `electron-vite` + React + TypeScript (`strict`) + SQLite (`better-sqlite3` WAL + Drizzle ORM) + Gemini (`@google/genai`)**.

The authoritative specification lives in [`docs/SPEC-v1.1.md`](./docs/SPEC-v1.1.md). Always check it before introducing architectural changes or scope outside the target version (`v0.1` MVP vs `v0.2` / `v0.3`).

## 1. Process Boundaries & Security Invariants

- **Main Process Owns All I/O & Secrets (`src/main/`):** Only the Main process may touch SQLite, Gemini API, Google Calendar, `safeStorage`, `globalShortcut`, `Tray`, backups, or `shell.openExternal`.
- **Hardened Renderer (`src/renderer/` & `src/preload/`):**
  - Always enforce `contextIsolation: true`, `nodeIntegration: false`, and disable `remote`.
  - Expose minimal, typed `contextBridge` APIs in `src/preload/`.
  - Validate **100% of incoming IPC payloads** in `src/main/ipc/` using shared Zod schemas from `src/shared/`.
- **Secrets Storage (`src/main/secrets/`):**
  - Encrypt Gemini API keys and Google OAuth tokens exclusively via Electron `safeStorage` (Windows DPAPI).
  - Never write API keys or OAuth tokens into the SQLite `settings` table, SQLite backups, logs, or JSON exports.
- **Strict AI Privacy Gates (`no_ai` & `/raw`):**
  - If a capture starts with `/raw` or `!`, OR targets a workspace where `no_ai = 1` (selected via dropdown or `@workspace`), **never** invoke `src/main/ai/` or transmit text to Gemini. Create the manual task locally.
- **Safe External Links:** Auto-linkify only `http://` and `https://` URLs, and open them exclusively through Main process `shell.openExternal`.

## 2. Local-First Data & Transaction Rules

- **Write Before AI:** Persist every incoming note into `captures` in SQLite (`better-sqlite3` with `PRAGMA journal_mode = WAL`) **before** making any network call to Gemini.
- **Date & Time Representation:**
  - Business deadlines MUST separate `due_date` (`YYYY-MM-DD` local floating date) and `due_time` (`HH:mm` local time, `NULL` = all-day) to eliminate UTC day-shift bugs.
  - System timestamps (`created_at`, `updated_at`, `completed_at`, `deleted_at`) use ISO 8601 UTC strings.
  - Primary keys (`id`) are `TEXT` (UUID/ULID). Default timezone: `Asia/Ho_Chi_Minh`.
- **Default Workspace & Soft Delete:**
  - Seed the default `"Cá nhân"` workspace (`is_default = 1`), which cannot be deleted.
  - Task deletion is a 30-day soft delete via `deleted_at`.
- **Two-Phase Parse & Atomic Commit:**
  - **No questions:** Insert all parsed tasks (with `source_capture_id`) inside **1 single SQLite transaction** and trigger the 10-second Undo toast.
  - **Has questions (max 3):** Store round-1 output in `captures.draft_payload` (`status = 'needs_answer'`); do NOT insert into `tasks` yet.
  - **Suggestion buttons (`1`, `2`, `3`):** Resolve into `draft_payload` locally in `0ms` without calling Gemini again. Free-text follow-ups may call Gemini at most once (never ask a second round).

## 3. Window Lifecycle, Performance & Ocean Glass UI

- **RAM `< 200 MB` in Tray:** Clicking close (`X`) on the Main window MUST call `win.destroy()` (not just `hide()`) to release Renderer memory, recreating the window when opened from Tray.
- **Spotlight `< 300 ms` (`Alt+Shift+Space`):** Keep the frameless transparent Quick-capture window (`560px` wide, `alwaysOnTop: true`) pre-initialized and toggle hide/show. Default shortcut is `Alt+Shift+Space` to avoid Vietnamese IME conflicts.
- **60 FPS with 10,000+ Tasks:**
  - Virtualize task lists with `@tanstack/react-virtual`.
  - Apply `backdrop-filter: blur(...)` **only** to structural glass surfaces (Sidebar, Detail Drawer, Sticky Header, Spotlight)—**never** put `backdrop-filter` on individual Task Cards (`rgba(255, 255, 255, 0.88)`).
- **Light Mode Only (Ocean Glass):** Do not implement Dark Mode in MVP. Use `#007AFF` brand primary, `Be Vietnam Pro` font with `tabular-nums`, Apple Reminders-style circular checkboxes, `lucide-react` (`strokeWidth={1.75}`), and `framer-motion` (`stiffness: 420, damping: 32`) respecting `prefers-reduced-motion`.

## 4. Workspace Skills Available

Activate the specialized skills in `.agents/skills/` when working on their respective domains:
- `mvp-roadmap`: Step-by-step build order and verification checklist for MVP v0.1 (`Bước 1` → `Bước 6`).
- `ocean-glass-ui`: Design tokens, glass CSS recipes, radii, typography, and 4 core screen layouts.
- `vietnamese-ai-parser`: Gemini prompt rules, ask-back matrix, Structured Output schema, and the 14 canonical Vietnamese Vitest cases.
