---
name: vietnamese-ai-parser
description: >-
  Defines Taskmate's Gemini TaskParser rules, Structured Output schema, ask-back decision matrix, local draft_payload resolution, and the 14 canonical Vietnamese test cases.
  Use this skill when working on src/main/ai/, src/main/capture/, prompt engineering, Zod parsing schemas, or AI Vitest suites.
---

# Vietnamese AI TaskParser & Ask-Back Specification (Sections 5, 8 & 11)

## 1. Privacy Pre-Check (Before Calling `TaskParser`)

Never call Gemini if:
- The raw note starts with `/raw` or `!` (strip prefix and create manual task locally).
- The pre-selected workspace (via UI or `@workspace`) has `no_ai = 1`.
- Exclude all `no_ai = 1` workspaces from the dynamic workspace context list sent in the Gemini prompt.

## 2. Dynamic Context & Default Time Conventions

Inject alongside the fixed Vietnamese system instruction + few-shot examples:
- Current local date, weekday, and time in `Asia/Ho_Chi_Minh` (e.g., `Thứ Ba, 2026-12-08, 10:00`).
- Active eligible workspaces: `{ id, name, context }` where `archived = 0` and `no_ai = 0`.
- User-configurable time-of-day defaults:
  - `sáng` = `09:00`
  - `trưa` = `12:00`
  - `chiều` = `15:00`
  - `tối` = `19:00`
  - `cuối ngày` = `17:30`
  - Date mentioned without time/part-of-day -> `due_time: null` (all-day).
- Priority default: `medium` (`Trung bình`); escalate to `high` (`Cao`) on signals like `"gấp"`, `"khẩn"`, `"ngay"`, `"trước khi..."`.

## 3. Ask-Back Decision Matrix (Max 3 Questions Total)

### MUST Ask Back (`questions` array, max 3):
1. **Event missing time:** Task is a meeting/appointment/exam/interview (`is_event: true`) with a date but no time (e.g., `"họp thứ 6"`).
2. **Ambiguous person/target:** Pronouns like `"gửi cho anh ấy"`, `"hỏi chị đó"` without a name or dictionary match.
3. **Ambiguous workspace:** Low workspace classification confidence when user did not pre-select one.
4. **Contradictory date/weekday:** E.g., `"mai, thứ 6"` when tomorrow is actually Wednesday.
5. **Explicit date in the recent past:** Specific day/month already passed in the current year (e.g., `"5/12 nộp bài"` when today is `08/12`).

### MUST NOT Ask Back (Hard Rules):
- **Past weekday name in current week:** `"thứ 2 nộp bài"` on Tuesday -> automatically resolve to **next week's Monday** (`2026-12-14`), do NOT ask.
- **Early-year date spoken in late year:** `"5/1 đăng ký môn"` in December -> automatically resolve to **next year** (`2027-01-05`), do NOT ask.
- **Missing optional fields:** Never ask for priority, tags, description, subtasks, or `duration_minutes`.
- **No deadline at all:** Valid (`due_date: null, due_time: null`), do NOT ask.
- **Non-event task with date only:** Valid all-day deadline (`due_time: null`), do NOT ask for time.
- **Non-actionable input** (`"ừm"`, bare URL `"https://docs.google.com/abc"`): Return `tasks: [], questions: []` -> mark capture `skipped` in Inbox.

## 4. Structured Output & Resilience

- **Output JSON Schema (validated with Zod):**
  - `tasks`: array of `{ title, description, due_date, due_time, duration_minutes, priority, workspace_id, tags, subtasks, is_event, confidence, review_reason }`
  - `questions`: array (length `<= 3`) of `{ task_index, field, answer_type, question, suggestions }`
- Tasks with `confidence < 0.6` (configurable threshold) automatically get `needs_review = true` + short Vietnamese `review_reason`.
- **Error Handling:**
  - Network error or `20s` timeout -> save capture as `pending` in Inbox.
  - HTTP `429` -> retry up to 3 times with exponential backoff; if still failing -> `pending`.
  - Schema/JSON validation mismatch -> retry once; if still invalid -> `failed` in Inbox.

## 5. Canonical 14 Vietnamese Test Cases (`tests/`)

Anchor clock to **Tuesday, `2026-12-08T10:00:00+07:00` (`Asia/Ho_Chi_Minh`)**. Target pass rate: `>= 90%` (13+/14):

1. `"mai nộp báo cáo"` -> 1 task, `due_date: "2026-12-09"`, `due_time: null`, 0 questions.
2. `"tối nay ôn thi SWE"` -> 1 task, `due_date: "2026-12-08"`, `due_time: "19:00"`, 0 questions.
3. `"thứ 6 họp với team design"` -> 1 task (`is_event: true`), `due_date: "2026-12-11"`, `due_time: null` -> **Ask time**.
4. `"thứ 6 tuần sau 3h chiều gặp thầy"` -> 1 task (`is_event: true`), `due_date: "2026-12-18"`, `due_time: "15:00"`, 0 questions.
5. `"đầu tuần sau deploy bản beta"` -> 1 task, `due_date: "2026-12-14"`, `due_time: null`, 0 questions.
6. `"cuối tháng nộp học phí"` -> 1 task, `due_date: "2026-12-31"`, `due_time: null`, 0 questions.
7. `"thứ 2 nộp bài"` -> 1 task, `due_date: "2026-12-14"`, `due_time: null`, **0 questions**.
8. `"5/1 đăng ký môn kỳ mới"` -> 1 task, `due_date: "2027-01-05"`, `due_time: null`, **0 questions**.
9. `"5/12 nộp bài tập lớn"` -> **Ask date confirmation** (recent past date).
10. `"gửi cho anh ấy file thiết kế"` -> **Ask who `"anh ấy"` refers to**.
11. `"mai, thứ 6 họp"` -> **Ask due to contradiction** (tomorrow is Wednesday 09/12).
12. `"mua sữa, giặt đồ, gọi mẹ"` -> 3 tasks, `due_date: null`, `due_time: null`, 0 questions.
13. `"gấp: fix bug login trước khi demo"` -> 1 task, `priority: "high"`.
14. `"ừm"` or `"https://docs.google.com/abc"` -> `tasks: []`, capture routed to Inbox as `skipped`.
