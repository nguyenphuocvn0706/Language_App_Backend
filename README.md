# Language App API

Backend Node.js/Express dùng PostgreSQL. Mã nguồn Android nằm trong thư mục `Front-end` bên cạnh.

## Cấu trúc

- `server.js`: cấu hình ứng dụng, gắn các route, khởi động HTTP.
- `models/db.js`: tạo kết nối PostgreSQL; `models/User.js`: các truy vấn người dùng dùng chung.
- `middleware/authenticatedUserId.js`: xác thực JWT cho API từ đã lưu.
- `utils/codeHashes.js`: băm mã xác thực; `utils/mailer.js`: cấu hình gửi email.
- `routes/auth.js`: đăng ký, xác thực email, quên/đặt lại mật khẩu, đăng nhập.
- `routes/users.js`: xem, sửa, đổi email/mật khẩu và xóa hồ sơ qua `/api/profile`.
- `routes/words.js`: đọc và lưu từ qua `/api/words`.
- `routes/admin.js`: thống kê và quản lý tài khoản, từ vựng cho web admin.
- `routes/study.js`: mục tiêu ngày, tiến độ ôn tập và thời gian dùng app khi online.
- `routes/reading.js`: tải và đồng bộ kết quả sáu bài Luyện đọc theo tài khoản.
- `routes/listening.js`: tải và đồng bộ kết quả sáu bài Luyện nghe theo tài khoản.
- `study_progress_migration.sql`: bảng tiến độ và thời gian học; chạy sau khi tạo bảng `users`.
- `reading_progress_migration.sql`: bảng kết quả Luyện đọc; chạy sau khi tạo bảng `users`.
- `listening_progress_migration.sql`: bảng kết quả Luyện nghe; chạy sau khi tạo bảng `users`.
- `*_migration.sql`: cấu trúc bảng bổ sung của PostgreSQL.

File `users.js` tham khảo dùng MongoDB/Mongoose; dự án này dùng PostgreSQL và thư viện `pg`, nên các truy vấn SQL hiện tại được giữ nguyên. Các đường dẫn API và định dạng phản hồi không thay đổi khi tách file.

## Chạy trên máy mới

1. Cài Node.js và PostgreSQL, chuẩn bị database `language_app` cùng các bảng cần thiết.
2. Chạy `npm ci` trong thư mục này.
3. Tạo file `.env` trong thư mục backend và điền cấu hình của môi trường đó. Không đưa `.env` vào bài nộp hoặc Git.
4. Chạy `npm start`.

Kiểm tra bằng `GET http://localhost:3000/api/health`. Muốn kiểm tra các API dùng database cần có schema và dữ liệu phù hợp. Bản sao này không chứa dữ liệu PostgreSQL; file `.env` hiện chỉ phục vụ chạy trên máy này.

## Tiến độ trang cá nhân

- `GET /api/study/summary`: mục tiêu, số từ đã lưu/đã vững, giây online hôm nay/tuần này và chuỗi ngày.
- `PATCH /api/study/goal`: đổi mục tiêu ngày (1–240 phút).
- `POST /api/study/time`: ghi giây khi app ở tiền cảnh và thiết bị có Internet; `eventId` giúp tránh đếm trùng.
- `POST /api/study/reviews`: ghi mức đánh giá thẻ để tính số từ đã vững.

Các API này yêu cầu JWT. Thời gian trước khi cài phiên bản Android có bộ đếm không được tính lại.

## Luyện đọc

- `GET /api/reading/progress`: trả về các bài đã hoàn thành của tài khoản.
- `POST /api/reading/progress/sync` với `{"progress":[{"lessonId":1,"bestScore":2}]}`: gộp điểm cao nhất từ thiết bị vào tài khoản và trả về toàn bộ tiến độ. Gửi `[]` để chỉ tải dữ liệu về.

Cả hai API yêu cầu JWT. Sáu đoạn văn và câu hỏi nằm sẵn trong app để học offline; kết quả làm bài được lưu trên máy trước, rồi gửi lên khi có mạng. Triển khai database bằng `psql -v ON_ERROR_STOP=1 -d language_app -f reading_progress_migration.sql` với tài khoản có quyền tạo bảng.

## Luyện nghe theo bài

- `GET /api/listening/progress`: trả về điểm cao nhất của sáu bài nghe.
- `POST /api/listening/progress/sync` với `{"progress":[{"lessonId":1,"bestScore":2}]}`: đồng bộ điểm cao nhất; gửi mảng rỗng để tải tiến trình.

Lời thoại và câu hỏi nằm trong app, được đọc bằng Text-to-Speech của thiết bị. Chỉ tiến trình được lưu trên server. Trước khi chạy API, tạo bảng bằng `psql -v ON_ERROR_STOP=1 -d language_app -f listening_progress_migration.sql`.
