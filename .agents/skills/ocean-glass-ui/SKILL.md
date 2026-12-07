---
name: ocean-glass-ui
description: >-
  Provides exact design tokens, glassmorphism CSS recipes, typography, motion rules, and screen layouts for Taskmate's Ocean Glass UI (Light Mode).
  Use this skill whenever creating or styling React components, windows, themes, or animations in src/renderer/.
---

# Ocean Glass UI/FE Design System (Spec v1.1 Section 10)

Taskmate exclusively uses **Ocean Glass (Light Mode)** inspired by iOS/macOS frosted glass. Do **not** add dark mode themes or toggles in v0.1.

## 1. Color & Glass Material Tokens

| Surface / Token | Exact CSS Value | Usage Rule |
| :--- | :--- | :--- |
| **App Canvas** | Linear gradient `#F5FAFF` -> `#EAF3FF` + 2 soft radial blobs (`#BAE6FD`, `#BFDBFE`) | Base background of Main window so glass layers refract subtle ocean hues |
| **Brand Primary** | `#007AFF` (Hover: `#0062CC`, Soft tint: `rgba(0, 122, 255, 0.10)`) | Primary CTAs, checked circular checkbox, active nav item, focus rings |
| **Glass Sidebar & Drawer** | `background: rgba(255, 255, 255, 0.68); backdrop-filter: blur(20px) saturate(180%);` | Left sidebar (`236px`), right detail drawer (`360px`), sticky list header |
| **Glass Spotlight** | `background: rgba(248, 252, 255, 0.84); backdrop-filter: blur(28px) saturate(200%);` | Quick-capture Spotlight (`560px`) & Ask-back panel (`border-radius: 20px`) |
| **Task Card Surface** | `background: rgba(255, 255, 255, 0.88);` (Hover: `#FFFFFF`) — **NO `backdrop-filter`** | **Never** put `backdrop-filter` on individual task cards; keeps 60 FPS with 10k+ virtualized items |
| **Specular Border** | `border: 1px solid rgba(255, 255, 255, 0.78); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.9);` | iOS top-edge specular highlight on glass panels and floating cards |
| **Text & Semantic** | Primary `#0F172A` • Secondary `#475569` • High/Overdue `#EF4444` • Needs Review `#F59E0B` | Maintain WCAG AA contrast on light translucent backgrounds |

## 2. Typography, Radii, Icons & Motion

- **Font Stack:** `'Be Vietnam Pro', 'Inter', 'Segoe UI Variable', system-ui, sans-serif` (prioritized for crisp Vietnamese diacritics on Windows DPI scaling).
- **Numeric Alignment:** Always apply `font-variant-numeric: tabular-nums` (`tabular-nums` in Tailwind) on dates, times, countdowns, and badge counts.
- **Vietnamese Date Format:** Render human-friendly Vietnamese dates so AI mistakes stand out immediately:
  - With time: `"Thứ 6, 11/12 • 14:00"`
  - All-day (`due_time === null`): `"Thứ 6, 11/12 (cả ngày)"`
- **Unified Border Radii:**
  - Floating windows / Modals / Spotlight: `20px`
  - Settings group cards: `16px`
  - Task cards / Right detail drawer: `14px`
  - Buttons / Inputs / Sidebar items: `10px`
  - Tags / Status badges / AI suggestion buttons: `9999px` (full pill)
- **Icons & Checkboxes:** `lucide-react` with `strokeWidth={1.75}`. Task completion uses an Apple Reminders-style **circular checkbox**.
- **Motion (`framer-motion`):** Default spring `stiffness: 420, damping: 32` (`~180ms`). Always respect `prefers-reduced-motion`.

## 3. Core Screen Layouts

1. **Main Window (Frameless / Custom Titlebar, 3 Columns):**
   - **Left Glass Sidebar (`236px`):** Quick-capture trigger button, Smart Views (`Hôm nay`, `Sắp tới`, `Quá hạn`, `Inbox` with badge, `Tất cả`), Workspace list (color/icon + `no_ai` indicator), Settings link.
   - **Center Virtualized List:** Sticky glass header, pill filter bar (priority/tag/status/Done toggle), `Ctrl+F` instant keyword search bar, `@tanstack/react-virtual` list of Task Cards.
   - **Right Detail Drawer (`360px`):** Sliding floating glass card for inline editing (title, description with safe clickable `http(s)://` links, date/time, duration, priority, workspace, tags, 1-level subtasks, `needs_review` banner with `"Ổn"` button).
2. **Quick-Capture Spotlight (`560px` Transparent Frameless Window):**
   - Top-center overlay (`transparent: true, frame: false, alwaysOnTop: true`).
   - Multiline input (`Enter` send, `Shift+Enter` newline, `Esc` close) + pin toggle for batch entry.
   - `@workspace` autocomplete pill bar + explicit warning badge `"Thủ công (không gửi AI)"` when `/raw`, `!`, or a `no_ai` workspace is active.
   - Ocean-blue border shimmer animation while Gemini is parsing; smoothly expands height when displaying the Ask-back panel (with `1`, `2`, `3` keyboard shortcuts and `"Bỏ qua, lưu tạm"`).
3. **Inbox & Settings:**
   - **Inbox:** Glass cards quoting raw capture text + status pill (`pending`, `failed`, `needs_answer`, `skipped`) + quick action buttons.
   - **Settings:** Grouped white cards (`16px` radius) with subtle dividers styled after iOS Settings.
4. **Undo Toast:** `sonner` toast at bottom with 10-second countdown to revert all tasks sharing `source_capture_id`.
