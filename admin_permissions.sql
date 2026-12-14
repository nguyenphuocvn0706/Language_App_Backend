-- Chạy một lần bằng tài khoản postgres để web admin có thể xóa từ đã lưu.
GRANT DELETE ON TABLE saved_words TO language_app_user;
