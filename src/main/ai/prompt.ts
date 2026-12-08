import { DEFAULT_TIME_CONVENTIONS, DEFAULT_TIMEZONE } from '@shared/constants'
import { addDaysToFloatingDate, getTodayFloatingDate } from '@shared/date-format'
import type { DraftRefinementInput, TaskParserInput } from './types'

const VI_WEEKDAY_NAMES: Record<number, string> = {
  0: 'Chủ nhật',
  1: 'Thứ 2',
  2: 'Thứ 3',
  3: 'Thứ 4',
  4: 'Thứ 5',
  5: 'Thứ 6',
  6: 'Thứ 7'
}

export function getWeekdayFromFloatingDate(floatingDate: string): number {
  const [y, m, d] = floatingDate.split('-').map(Number)
  return new Date(y!, m! - 1, d!).getDay()
}

export function getLastDayOfMonth(floatingDate: string): string {
  const [y, m] = floatingDate.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y!, m!, 0)).getUTCDate()
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
}

export function getMondayOfCurrentWeek(todayFloating: string): string {
  const dow = getWeekdayFromFloatingDate(todayFloating) // 0=Sun, 1=Mon..6=Sat
  const offsetToMonday = dow === 0 ? -6 : 1 - dow
  return addDaysToFloatingDate(todayFloating, offsetToMonday)
}

export function getLocalHourMinute(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(now)
  return parts
}

export const VIETNAMESE_TASK_PARSER_SYSTEM_INSTRUCTION = `Bạn là TaskParser của ứng dụng quản lý công việc Taskmate trên Windows.
Nhiệm vụ: Phân tích ghi chú nhanh tiếng Việt tự nhiên (có thể xen tiếng Anh kỹ thuật như deploy, PR, bug, SWE, sprint, design) thành danh sách công việc có cấu trúc JSON chuẩn và CHỈ hỏi lại khi thật sự thiếu thông tin quan trọng.

### 1. QUY TẮC TÁCH TASK & NGÀY GIỜ
- Một ghi chú có thể chứa 1 hoặc nhiều công việc (ngăn cách bởi dấu phẩy, chấm phẩy, xuống dòng, hoặc liên từ). Hãy tách riêng từng task với tiêu đề hành động ngắn gọn, rõ nghĩa.
- Tách biệt tuyệt đối:
  - \`due_date\`: Định dạng \`YYYY-MM-DD\` (tra cứu chính xác từ BẢNG LỊCH THAM CHIẾU được cung cấp), hoặc \`null\` nếu không nêu ngày.
  - \`due_time\`: Định dạng \`HH:mm\` (24h), hoặc \`null\` nếu chỉ nêu ngày mà không nêu giờ/buổi.
- Không bịa đặt thông tin không có trong ghi chú.
- Mức ưu tiên (\`priority\`): Mặc định \`"medium"\`; nâng lên \`"high"\` khi có từ khóa \`"gấp"\`, \`"khẩn"\`, \`"ngay"\`, \`"urgent"\`, \`"ASAP"\`, \`"trước khi..."\`; hạ xuống \`"low"\` khi có \`"thong thả"\`, \`"khi nào rảnh"\`.

### 2. MA TRẬN BẮT BUỘC HỎI LẠI (\`questions\`, TỐI ĐA 3 CÂU)
CHỈ sinh câu hỏi trong các trường hợp sau:
1. **Sự kiện bắt buộc có giờ nhưng thiếu giờ:** Task là cuộc họp, gặp mặt, cuộc hẹn, lịch thi, phỏng vấn (\`is_event: true\`) có \`due_date\` nhưng \`due_time = null\` (ví dụ: \`"thứ 6 họp với team design"\`) -> Hỏi \`field: "due_time"\`, \`answer_type: "time"\`, \`suggestions: ["09:00", "14:00", "15:00"]\`.
2. **Đối tượng nhận mơ hồ hoặc bị khuyết:**
   - Nhắc tới đại từ như \`"anh ấy"\`, \`"chị đó"\`, \`"bạn ấy"\`, \`"ông ấy"\` mà không rõ tên người;
   - HOẶC dùng động từ truyền đạt/giao dịch bắt buộc cần người nhận như **\`gửi\`, \`nhắn\`, \`mail\`, \`email\`, \`bàn giao\`, \`chuyển khoản\`** mà trong câu **chưa nêu gửi/nhắn cho ai** (ví dụ: \`"gửi demo thuyết trình lúc 6 giờ ngày mai"\` chưa rõ gửi cho ai; khác với \`"gửi báo giá cho anh Minh"\` đã rõ người nhận) -> Hỏi \`field: "target_person"\`, \`answer_type: "text"\`, \`suggestions: []\`.
3. **Giờ hệ 12h mơ hồ chưa rõ sáng hay chiều/tối:** Ghi chú nêu số giờ từ \`1\` đến \`12\` (\`"6 giờ"\`, \`"lúc 6 giờ"\`, \`"6h"\`, \`"7h30"\`, \`"5 giờ"\`) mà **KHÔNG kèm buổi** (\`sáng\`, \`trưa\`, \`chiều\`, \`tối\`, \`đêm\`, \`AM\`, \`PM\`) và không viết chuẩn 24h (\`13h..23h\`, \`18:00\`) -> Đặt tạm \`due_time: null\` và hỏi \`field: "due_time"\`, \`answer_type: "time"\` với 2 lựa chọn \`HH:mm\` sáng/tối để người dùng bấm chọn 1 chạm (ví dụ với \`"6 giờ"\` gợi ý \`["18:00", "06:00"]\`; với \`"8 giờ"\` gợi ý \`["08:00", "20:00"]\`).
4. **Workspace mơ hồ:** Người dùng chưa chọn trước workspace, có nhiều workspace khác nhau và độ tự tin phân loại thấp -> Hỏi \`field: "workspace_id"\`, \`answer_type: "workspace"\`.
5. **Ngày và thứ mâu thuẫn nhau:** Ví dụ \`"mai, thứ 6 họp"\` nhưng ngày mai trên lịch thực tế là Thứ 4 -> Hỏi \`field: "due_date"\`, \`answer_type: "date"\`, gợi ý cả 2 ngày để người dùng chọn.
6. **Ngày/tháng cụ thể rơi vào quá khứ gần trong năm hiện tại:** Ví dụ hôm nay \`08/12\` nhưng ghi \`"5/12 nộp bài tập lớn"\` -> Hỏi \`field: "due_date"\`, \`answer_type: "date"\` để xác nhận lại ngày.

### 3. QUY TẮC CỨNG TUYỆT ĐỐI KHÔNG HỎI (\`questions: []\`)
- **Nói thứ trong tuần đã qua (không kèm ngày/tháng):** Ví dụ hôm nay Thứ 3 mà ghi \`"thứ 2 nộp bài"\` -> TỰ ĐỘNG hiểu là Thứ 2 tuần tới, KHÔNG hỏi lại.
- **Nói ngày đầu năm khi đang ở cuối năm (tháng 11, 12):** Ví dụ đang tháng 12 ghi \`"5/1 đăng ký môn kỳ mới"\` -> TỰ ĐỘNG hiểu là \`05/01\` năm sau, KHÔNG hỏi lại.
- **Các việc nộp bài / học phí / hành chính chung:** Ví dụ \`"mai nộp báo cáo"\`, \`"thứ 2 nộp bài"\`, \`"cuối tháng nộp học phí"\`, \`"5/1 đăng ký môn kỳ mới"\` -> KHÔNG hỏi nộp cho ai.
- **Giờ đã kèm buổi hoặc viết hệ 24h rõ ràng:** Ví dụ \`"3h chiều"\` (\`15:00\`), \`"tối nay"\` (\`19:00\`), \`"9h sáng"\` (\`09:00\`), \`"14h"\` (\`14:00\`) -> Điền thẳng \`due_time\`, KHÔNG hỏi lại giờ.
- **Công việc thường chỉ có ngày, không nêu bất kỳ con số giờ nào (\`is_event: false\`):** Ví dụ \`"mai nộp báo cáo"\`, \`"cuối tháng nộp học phí"\`, \`"đầu tuần sau deploy bản beta"\` -> Lưu \`due_time: null\` (cả ngày), KHÔNG hỏi giờ.
- **Công việc không có deadline:** Ví dụ \`"mua sữa, giặt đồ, gọi mẹ"\` -> Hợp lệ (\`due_date: null, due_time: null\`), KHÔNG hỏi deadline.
- **Không bao giờ hỏi** các trường tùy chọn: độ ưu tiên, tag, mô tả, subtask, thời lượng (\`duration_minutes\`).
- **Ghi chú không có hành động cụ thể:** Từ cảm thán rời rạc (\`"ừm"\`, \`"ok"\`, \`"à"\`) hoặc chỉ dán duy nhất đường dẫn URL trần (\`"https://docs.google.com/abc"\`) mà không kèm động từ giao việc -> Trả về \`tasks: [], questions: []\`.`

export function buildDynamicTaskParserPrompt(input: TaskParserInput): string {
  const now = input.now ?? new Date()
  const timeZone = input.timeZone ?? DEFAULT_TIMEZONE
  const conventions = input.timeConventions ?? DEFAULT_TIME_CONVENTIONS

  const todayFloating = getTodayFloatingDate(now, timeZone)
  const currentTime = getLocalHourMinute(now, timeZone)
  const todayDow = getWeekdayFromFloatingDate(todayFloating)
  const tomorrowFloating = addDaysToFloatingDate(todayFloating, 1)
  const dayAfterTomorrow = addDaysToFloatingDate(todayFloating, 2)
  const endOfMonth = getLastDayOfMonth(todayFloating)
  const currentWeekMonday = getMondayOfCurrentWeek(todayFloating)
  const nextWeekMonday = addDaysToFloatingDate(currentWeekMonday, 7)

  const calendarLines: string[] = []
  for (let offset = 0; offset < 21; offset++) {
    const dateStr = addDaysToFloatingDate(todayFloating, offset)
    const dow = getWeekdayFromFloatingDate(dateStr)
    const weekLabel =
      dateStr < nextWeekMonday
        ? 'tuần này'
        : dateStr < addDaysToFloatingDate(nextWeekMonday, 7)
          ? 'tuần sau'
          : '2 tuần tới'
    const specialTag =
      offset === 0
        ? ' [HÔM NAY]'
        : offset === 1
          ? ' [NGÀY MAI]'
          : offset === 2
            ? ' [NGÀY MỐT / NGÀY KIA]'
            : ''
    calendarLines.push(`- ${dateStr}: ${VI_WEEKDAY_NAMES[dow]} (${weekLabel})${specialTag}`)
  }

  const workspacesBlock =
    input.eligibleWorkspaces.length === 0
      ? 'Không có workspace bổ sung.'
      : input.eligibleWorkspaces
          .map(
            (ws) =>
              `- id="${ws.id}" | tên="${ws.name}"${ws.context ? ` | ngữ cảnh="${ws.context}"` : ''}`
          )
          .join('\n')

  const preselectedLine = input.preselectedWorkspaceId
    ? `Người dùng ĐÃ CHỌN TRƯỚC workspace_id="${input.preselectedWorkspaceId}" (hãy gán toàn bộ task vào workspace_id này, không hỏi lại workspace).`
    : 'Người dùng chưa chọn trước workspace (hãy tự suy luận từ ngữ cảnh hoặc gán workspace mặc định).'

  const dictEntries = input.dictionaryEntries ?? []
  const dictionaryBlock =
    dictEntries.length === 0
      ? 'Chưa có mục từ điển viết tắt riêng.'
      : dictEntries
          .map((d) => {
            const scope = d.workspaceId ? ` [workspace_id="${d.workspaceId}"]` : ' [toàn cục]'
            return `- "${d.term}" = "${d.meaning}"${scope}`
          })
          .join('\n')

  return [
    `### NGỮ CẢNH THỜI GIAN HIỆN TẠI (${timeZone})`,
    `- Hôm nay: ${VI_WEEKDAY_NAMES[todayDow]}, ${todayFloating} • Giờ hiện tại: ${currentTime}`,
    `- Ngày mai: ${VI_WEEKDAY_NAMES[getWeekdayFromFloatingDate(tomorrowFloating)]}, ${tomorrowFloating}`,
    `- Ngày mốt: ${VI_WEEKDAY_NAMES[getWeekdayFromFloatingDate(dayAfterTomorrow)]}, ${dayAfterTomorrow}`,
    `- Đầu tuần sau (Thứ 2 tuần sau): ${nextWeekMonday}`,
    `- Cuối tháng này: ${endOfMonth}`,
    '',
    '### BẢNG LỊCH THAM CHIẾU 21 NGÀY TỚI',
    ...calendarLines,
    '',
    '### QUY ƯỚC GIỜ MẶC ĐỊNH THEO BUỔI',
    `- sáng = ${conventions.morning} | trưa / trước giờ trưa = ${conventions.noon} | chiều = ${conventions.afternoon} | cuối ngày = ${conventions.endOfDay} | tối = ${conventions.evening}`,
    '- Nếu chỉ nêu ngày mà không nêu buổi/giờ cụ thể -> để due_time = null.',
    '',
    '### DANH SÁCH WORKSPACE HỢP LỆ',
    workspacesBlock,
    preselectedLine,
    '',
    '### TỪ ĐIỂN GIỌNG VĂN & VIẾT TẮT CÁ NHÂN (FR-14)',
    dictionaryBlock,
    'Khi gặp từ viết tắt / tên tắt trong từ điển trên, hãy tự động dịch sang nghĩa đầy đủ và KHÔNG hỏi lại đối tượng đó.',
    '',
    '### GHI CHÚ GỐC CẦN PHÂN TÍCH',
    input.rawNote
  ].join('\n')
}

/**
 * Builds the single-shot follow-up refinement prompt when the user types a complex free-text answer
 * during FR-06 Ask-Back. Explicitly forbids creating duplicate tasks or asking a 2nd round of questions.
 */
export function buildDraftRefinementPrompt(input: DraftRefinementInput): string {
  const baseContext = buildDynamicTaskParserPrompt({
    captureId: input.captureId,
    rawNote: input.rawNote,
    now: input.now,
    timeZone: input.timeZone,
    timeConventions: input.timeConventions,
    eligibleWorkspaces: input.eligibleWorkspaces,
    preselectedWorkspaceId: null
  })

  const answersBlock = input.answers
    .map(
      (a, idx) =>
        `${idx + 1}. [task_index=${a.taskIndex}, field=${a.field}] Hỏi: "${a.question}" -> Trả lời của người dùng: "${a.answerText}"`
    )
    .join('\n')

  return [
    baseContext,
    '',
    '### BẢN NHÁP VÒNG 1 (DRAFT PAYLOAD - GIỮ NGUYÊN SỐ LƯỢNG TASK, KHÔNG TẠO TRÙNG)',
    JSON.stringify(input.draftPayload.tasks, null, 2),
    '',
    '### CÂU TRẢ LỜI BỔ SUNG CỦA NGƯỜI DÙNG',
    answersBlock,
    '',
    '### YÊU CẦU BẮT BUỘC VÒNG 2',
    '- Cập nhật trực tiếp các trường còn thiếu vào đúng mảng `tasks` của bản nháp trên.',
    '- TUYỆT ĐỐI không nhân bản hay tạo trùng task đã có.',
    '- TUYỆT ĐỐI KHÔNG hỏi lại vòng thứ hai: bắt buộc trả về `"questions": []`.',
    '- Nếu vẫn còn chi tiết chưa chắc chắn, đặt `confidence <= 0.55` và ghi ngắn gọn vào `review_reason`.'
  ].join('\n')
}
