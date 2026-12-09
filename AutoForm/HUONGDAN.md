# UniForm AI

Tiện ích Chrome giúp điền Google Forms theo hồ sơ sinh viên, sao chép câu trả lời và gợi ý bằng AI.

## Cài đặt

1. Mở `chrome://extensions` trong Chrome.
2. Bật **Chế độ dành cho nhà phát triển** và bấm **Tải tiện ích đã giải nén**.
3. Chọn thư mục `AutoForm` chứa `manifest.json`. Sau khi cập nhật mã, bấm **Tải lại** ở thẻ UniForm AI.

## Điền biểu mẫu

Mở Google Forms, mở UniForm AI rồi nhập thông tin trong tab **Hồ sơ**. Thay đổi được lưu tự động. Hồ sơ có sẵn Khoa **Công nghệ Thông tin**, Ngành **Khoa học Máy tính** và Giới tính **Nam** cho các ô chưa có dữ liệu. **Dùng mặc định** đặt lại ba ô này.

Bấm **Điền ngay** trong popup hoặc **Điền với UniForm AI** trên biểu mẫu. Với biểu mẫu nhiều phần, bấm điền lại sau khi chuyển sang phần tiếp theo.

- Mở **Quy tắc riêng** để thêm từ khóa và câu trả lời. Quy tắc khớp từ khóa được ưu tiên. Với câu chọn nhiều đáp án, ngăn cách các giá trị bằng dấu chấm phẩy, ví dụ `Sáng; Chiều`.
- Trong **Cài đặt**, bạn có thể bật tự điền khi mở biểu mẫu, cho phép ghi đè câu trả lời hoặc bật tự gửi ở phần cuối với thời gian chờ tùy chỉnh.
- Nút **Xóa** dùng thao tác xóa của Google Forms khi có sẵn. Các dạng được hỗ trợ gồm câu trả lời ngắn, email, số, đoạn văn, chọn một hoặc nhiều đáp án và danh sách thả xuống.

## Sao chép và dán

1. Mở biểu mẫu nguồn đã điền hoặc trang **Xem điểm**, rồi bấm **Sao chép** trong UniForm AI.
2. Mở biểu mẫu đích có thể chỉnh sửa, bấm **Dán** và kiểm tra lại câu trả lời.

Tiện ích đối chiếu theo tên và dạng câu hỏi. Các câu đã có đáp án được giữ nguyên theo mặc định. Với biểu mẫu nhiều phần, sao chép và dán từng phần. Câu trả lời đã sao chép được giữ trong phiên Chrome hiện tại.

## Hỗ trợ bằng AI

Trong **Cài đặt**, bật **Dùng AI cho câu chưa khớp hồ sơ**, chọn Google Gemini hoặc OpenAI rồi nhập khóa API. Bạn có thể tạo hoặc lấy khóa Gemini từ trang quản lý khóa của Google. [Trang khóa API của Google AI Studio](https://aistudio.google.com/api-keys)

UniForm AI gửi một lượt cho các câu chưa khớp với hồ sơ ở phần hiện tại. Lượt gọi gồm tên câu hỏi, các lựa chọn và tên, ngành, lớp, năm học trong hồ sơ. Khóa API được lưu cục bộ. Hồ sơ và quy tắc riêng vẫn dùng được khi AI tắt hoặc ô khóa API để trống.

Gemini dùng `gemini-3.5-flash-lite` và có thể thử lại một lần bằng `gemini-3.1-flash-lite` khi gặp HTTP 503. OpenAI dùng `gpt-4o-mini`. Sau khi điền, popup hiển thị tên tối đa hai câu còn trống để bạn dễ tìm và kiểm tra.
