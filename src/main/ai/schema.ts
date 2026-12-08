import { Type, type Schema } from '@google/genai'

export {
  AiAnswerTypeSchema,
  AiClarificationQuestionSchema,
  AiParsedTaskSchema,
  AiParseOutputSchema,
  AiQuestionFieldSchema,
  type AiAnswerType,
  type AiClarificationQuestion,
  type AiParsedTask,
  type AiParseOutput,
  type AiQuestionField
} from '@shared/ai-schemas'

/**
 * Gemini Structured Output OpenAPI 3.0 Schema (Spec v1.1 Section 8)
 */
export const GEMINI_TASK_PARSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  description: 'Kết quả tách ghi chú tiếng Việt thành danh sách công việc và câu hỏi làm rõ (tối đa 3 câu).',
  required: ['tasks', 'questions'],
  properties: {
    tasks: {
      type: Type.ARRAY,
      description:
        'Danh sách task trích xuất được. Trả mảng rỗng [] nếu note không có hành động cụ thể (ví dụ "ừm" hoặc chỉ dán URL trần).',
      items: {
        type: Type.OBJECT,
        required: [
          'title',
          'description',
          'due_date',
          'due_time',
          'duration_minutes',
          'priority',
          'workspace_id',
          'tags',
          'subtasks',
          'is_event',
          'confidence',
          'review_reason'
        ],
        properties: {
          title: {
            type: Type.STRING,
            description: 'Tiêu đề hành động ngắn gọn, rõ ràng bằng tiếng Việt.'
          },
          description: {
            type: Type.STRING,
            description: 'Mô tả bổ sung hoặc link có trong note (chuỗi rỗng "" nếu không có).'
          },
          due_date: {
            type: Type.STRING,
            nullable: true,
            description: 'Ngày hết hạn chuẩn YYYY-MM-DD theo lịch tham chiếu, hoặc null nếu không nêu ngày.'
          },
          due_time: {
            type: Type.STRING,
            nullable: true,
            description: 'Giờ cụ thể chuẩn HH:mm (24h), hoặc null nếu việc cả ngày / thiếu giờ.'
          },
          duration_minutes: {
            type: Type.INTEGER,
            nullable: true,
            description: 'Thời lượng dự kiến tính bằng phút (ví dụ 30, 60), hoặc null nếu không nêu.'
          },
          priority: {
            type: Type.STRING,
            enum: ['low', 'medium', 'high'],
            description: 'Mặc định "medium"; nâng lên "high" khi có tín hiệu gấp, khẩn, ngay, trước khi...'
          },
          workspace_id: {
            type: Type.STRING,
            nullable: true,
            description: 'ID của workspace phù hợp nhất từ danh sách cung cấp, hoặc null nếu không rõ.'
          },
          tags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Danh sách tag ngắn gọn nếu có.'
          },
          subtasks: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Danh sách việc con 1 cấp nếu note liệt kê bước nhỏ.'
          },
          is_event: {
            type: Type.BOOLEAN,
            description:
              'true nếu đây là cuộc họp, cuộc hẹn, gặp mặt, lịch thi, phỏng vấn bắt buộc phải có khung giờ cụ thể.'
          },
          confidence: {
            type: Type.NUMBER,
            description: 'Độ tự tin từ 0.0 đến 1.0.'
          },
          review_reason: {
            type: Type.STRING,
            nullable: true,
            description: 'Lý do ngắn tiếng Việt nếu confidence < 0.6 hoặc có giả định cần người dùng xem lại.'
          }
        }
      }
    },
    questions: {
      type: Type.ARRAY,
      description: 'Tối đa 3 câu hỏi ngắn gọn khi thật sự thiếu thông tin quan trọng theo quy tắc.',
      items: {
        type: Type.OBJECT,
        required: ['task_index', 'field', 'answer_type', 'question', 'suggestions'],
        properties: {
          task_index: {
            type: Type.INTEGER,
            description: 'Chỉ số (0-based) của task liên quan trong mảng tasks.'
          },
          field: {
            type: Type.STRING,
            enum: ['due_time', 'due_date', 'workspace_id', 'target_person', 'other']
          },
          answer_type: {
            type: Type.STRING,
            enum: ['time', 'date', 'workspace', 'choice', 'text']
          },
          question: {
            type: Type.STRING,
            description: 'Câu hỏi tiếng Việt ngắn gọn, tự nhiên cho người dùng.'
          },
          suggestions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2-3 lựa chọn gợi ý nhanh (ví dụ ["09:00", "14:00", "15:00"]).'
          }
        }
      }
    }
  }
}
