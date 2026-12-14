# Thêm các dòng sau vào .env (không commit .env):
# SMTP_HOST=smtp.gmail.com
# SMTP_PORT=587
# SMTP_SECURE=false
# SMTP_USER=dia_chi_gmail_gui_thu@gmail.com
# SMTP_PASSWORD=mat_khau_ung_dung
# SMTP_FROM=Language App <dia_chi_gmail_gui_thu@gmail.com>
#
# Chạy email_verification_migration.sql trên database language_app trước khi khởi động API.
# Mã xác minh có hiệu lực 10 phút, tối đa 5 lần nhập sai; gửi lại sau 1 phút.
