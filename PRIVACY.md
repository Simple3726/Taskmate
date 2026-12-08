# Chính sách Quyền riêng tư / Privacy Policy — Taskmate

**Cập nhật lần cuối / Last Updated:** 09/12/2026  
**Liên hệ hỗ trợ / Support Contact:** `dellcomatkhau088888@gmail.com`

---

## 1. Triết lý Local-First (Dữ liệu thuộc về bạn)
Taskmate là ứng dụng quản lý công việc chạy cục bộ (**Local-first**) trên máy tính Windows.  
- Toàn bộ công việc (`tasks`), ghi chú (`captures`), workspace, từ điển và bản sao lưu SQLite được lưu **trực tiếp trên ổ cứng máy tính của bạn** (`%APPDATA%\Taskmate\`).
- Taskmate **không** vận hành máy chủ trung gian thu thập dữ liệu người dùng, **không** gắn tracking/telemetry và **không** bán hay chia sẻ dữ liệu cho bên thứ ba.

## 2. Dữ liệu Google Calendar & Tuân thủ Chính sách Dữ liệu Người dùng của Google
Khi bạn tự nguyện kết nối tài khoản Google trong Taskmate (**Cài đặt → Google Calendar**):
- **Phạm vi truy cập tối thiểu (Minimal Scope):** Taskmate chỉ yêu cầu quyền `https://www.googleapis.com/auth/calendar.events`.
- **Mục đích sử dụng duy nhất:**
  1. Tạo, cập nhật hoặc xóa sự kiện trên Google Calendar chính (`primary`) cho những công việc mà **chính bạn bật công tắc đồng bộ** (`Đồng bộ lên Google Calendar`).
  2. (Tùy chọn, có thể tắt trong Cài đặt) Đọc tiêu đề và giờ các sự kiện trong ngày hôm nay để tổng hợp vào bản tóm tắt **Daily Briefing** hiển thị cục bộ trên máy của bạn.
- **Lưu trữ bảo mật:** OAuth Access Token và Refresh Token được mã hóa độc quyền bằng **Windows DPAPI (`safeStorage`)** ngay trên máy bạn và không bao giờ xuất hiện trong file sao lưu SQLite hay file xuất JSON.
- **Limited Use Compliance:** Taskmate's use and transfer of information received from Google APIs strictly adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. Taskmate does not use Google Calendar data to train generalized AI/ML models.
- **Thu hồi quyền bất cứ lúc nào:** Bạn có thể bấm **Ngắt kết nối** ngay trong Cài đặt Taskmate (xóa sạch token khỏi Windows DPAPI) hoặc thu hồi quyền tại https://myaccount.google.com/permissions.

## 3. Tích hợp Google Gemini API
- Khi bạn nhập Gemini API key cá nhân, Taskmate gửi nội dung ghi chú/giọng nói trực tiếp từ máy bạn tới Google Gemini API để phân tích thành công việc có cấu trúc.
- Bạn hoàn toàn kiểm soát quyền riêng tư: mọi ghi chú bắt đầu bằng `/raw` hoặc `!`, hoặc nằm trong Workspace bật cờ **`no_ai`**, sẽ **tuyệt đối không bao giờ** được gửi lên Gemini.
- Gemini API key được mã hóa riêng bằng Windows DPAPI (`safeStorage`).

## 4. Xóa dữ liệu
Bạn có toàn quyền xóa dữ liệu cục bộ bất kỳ lúc nào bằng cách xóa công việc trong ứng dụng hoặc xóa thư mục `%APPDATA%\Taskmate\`.
