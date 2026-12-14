const express = require("express");

module.exports = ({ pool, mailer, bcrypt, jwt, crypto, verificationHash, passwordResetHash }) => {
    const router = express.Router();

// Đăng ký tài khoản
router.post("/api/auth/register", async (req, res) => {
    const { email, password, displayName } = req.body ?? {};

    if (
        typeof email !== "string" ||
        typeof password !== "string" ||
        typeof displayName !== "string"
    ) {
        return res.status(400).json({
            error: "Vui lòng nhập email, mật khẩu và tên hiển thị"
        });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = displayName.trim();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({
            error: "Email không hợp lệ"
        });
    }

    if (password.length < 8 || bcrypt.truncates(password)) {
        return res.status(400).json({
            error: "Mật khẩu cần ít nhất 8 ký tự và không quá 72 byte"
        });
    }

    if (!cleanName || cleanName.length > 100) {
        return res.status(400).json({
            error: "Tên hiển thị không hợp lệ"
        });
    }

    if (!process.env.SMTP_HOST || !process.env.SMTP_USER ||
        !process.env.SMTP_PASSWORD || !process.env.SMTP_FROM) {
        return res.status(503).json({ error: "Máy chủ chưa cấu hình gửi email" });
    }

    const client = await pool.connect();
    try {
        const passwordHash = await bcrypt.hash(password, 12);
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
        await client.query("BEGIN");
        const result = await client.query(
            `INSERT INTO users (email, password_hash, display_name, email_verified)
             VALUES ($1, $2, $3, false)
             RETURNING id, email`,
            [cleanEmail, passwordHash, cleanName]
        );
        const user = result.rows[0];
        await client.query(
            `INSERT INTO email_verifications (user_id, code_hash, expires_at)
             VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
            [user.id, verificationHash(user.id, code)]
        );
        await mailer.sendMail({
            from: process.env.SMTP_FROM,
            to: cleanEmail,
            subject: "Mã xác minh Language App",
            text: `Mã xác minh của bạn là ${code}. Mã hết hạn sau 10 phút.`
        });
        await client.query("COMMIT");
        return res.status(201).json({
            message: "Đã gửi mã xác minh đến email. Mã có hiệu lực 10 phút.",
            email: user.email
        });
    } catch (error) {
        await client.query("ROLLBACK");
        if (error.code === "23505") {
            return res.status(409).json({
                error: "Email đã được sử dụng"
            });
        }

        console.error("Lỗi đăng ký:", error.message);
        return res.status(500).json({
            error: "Không thể tạo tài khoản"
        });
    } finally {
        client.release();
    }
});

router.post("/api/auth/verify-email", async (req, res) => {
    const { email, code } = req.body ?? {};
    if (typeof email !== "string" || typeof code !== "string" ||
        !/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: "Email hoặc mã xác minh không hợp lệ" });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query(
            `SELECT u.id, u.email_verified, v.code_hash, v.expires_at, v.attempts
             FROM users u JOIN email_verifications v ON v.user_id = u.id
             WHERE u.email = $1 FOR UPDATE OF v`,
            [email.trim().toLowerCase()]
        );
        const row = result.rows[0];
        if (!row || row.email_verified || row.attempts >= 5 ||
            new Date(row.expires_at) <= new Date()) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Mã không hợp lệ hoặc đã hết hạn" });
        }
        const expected = Buffer.from(row.code_hash, "hex");
        const actual = Buffer.from(verificationHash(row.id, code), "hex");
        if (!crypto.timingSafeEqual(expected, actual)) {
            await client.query(
                "UPDATE email_verifications SET attempts = attempts + 1 WHERE user_id = $1",
                [row.id]
            );
            await client.query("COMMIT");
            return res.status(400).json({ error: "Mã không hợp lệ hoặc đã hết hạn" });
        }
        await client.query("UPDATE users SET email_verified = true WHERE id = $1", [row.id]);
        await client.query("DELETE FROM email_verifications WHERE user_id = $1", [row.id]);
        await client.query("COMMIT");
        return res.json({ message: "Email đã được xác minh. Bạn có thể đăng nhập." });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Lỗi xác minh email:", error.message);
        return res.status(500).json({ error: "Không thể xác minh email" });
    } finally {
        client.release();
    }
});

router.post("/api/auth/resend-verification", async (req, res) => {
    const { email } = req.body ?? {};
    if (typeof email !== "string") {
        return res.status(400).json({ error: "Email không hợp lệ" });
    }
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER ||
        !process.env.SMTP_PASSWORD || !process.env.SMTP_FROM) {
        return res.status(503).json({ error: "Máy chủ chưa cấu hình gửi email" });
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query(
            `SELECT u.id, v.sent_at FROM users u
             JOIN email_verifications v ON v.user_id = u.id
             WHERE u.email = $1 AND u.email_verified = false FOR UPDATE OF v`,
            [email.trim().toLowerCase()]
        );
        const row = result.rows[0];
        const message = "Nếu tài khoản cần xác minh, mã mới sẽ được gửi đến email.";
        if (!row) {
            await client.query("ROLLBACK");
            return res.json({ message });
        }
        if (Date.now() - new Date(row.sent_at).getTime() < 60000) {
            await client.query("ROLLBACK");
            return res.status(429).json({ error: "Vui lòng chờ 1 phút trước khi gửi lại" });
        }
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
        await client.query(
            `UPDATE email_verifications SET code_hash = $2,
             expires_at = NOW() + INTERVAL '10 minutes', attempts = 0,
             sent_at = NOW() WHERE user_id = $1`,
            [row.id, verificationHash(row.id, code)]
        );
        await mailer.sendMail({
            from: process.env.SMTP_FROM,
            to: email.trim().toLowerCase(),
            subject: "Mã xác minh Language App",
            text: `Mã xác minh của bạn là ${code}. Mã hết hạn sau 10 phút.`
        });
        await client.query("COMMIT");
        return res.json({ message });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Lỗi gửi lại mã:", error.message);
        return res.status(500).json({ error: "Không thể gửi mã xác minh" });
    } finally {
        client.release();
    }
});

// Gửi mã đặt lại mật khẩu; phản hồi giống nhau nếu email không tồn tại.
router.post("/api/auth/forgot-password", async (req, res) => {
    const { email } = req.body ?? {};
    if (typeof email !== "string" ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        return res.status(400).json({ error: "Email không hợp lệ" });
    }
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER ||
        !process.env.SMTP_PASSWORD || !process.env.SMTP_FROM) {
        return res.status(503).json({ error: "Máy chủ chưa cấu hình gửi email" });
    }
    const message = "Nếu email đã đăng ký, mã đặt lại mật khẩu sẽ được gửi đến hộp thư.";
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query(
            `SELECT u.id, r.sent_at FROM users u
             LEFT JOIN password_resets r ON r.user_id = u.id
             WHERE u.email = $1 AND u.email_verified = true FOR UPDATE OF u`,
            [email.trim().toLowerCase()]
        );
        const user = result.rows[0];
        if (!user || (user.sent_at &&
            Date.now() - new Date(user.sent_at).getTime() < 60000)) {
            await client.query("ROLLBACK");
            return res.json({ message });
        }
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
        await client.query(
            `INSERT INTO password_resets (user_id, code_hash, expires_at)
             VALUES ($1, $2, NOW() + INTERVAL '10 minutes')
             ON CONFLICT (user_id) DO UPDATE SET code_hash = EXCLUDED.code_hash,
             expires_at = EXCLUDED.expires_at, attempts = 0, sent_at = NOW()`,
            [user.id, passwordResetHash(user.id, code)]
        );
        await mailer.sendMail({
            from: process.env.SMTP_FROM,
            to: email.trim().toLowerCase(),
            subject: "Đặt lại mật khẩu Language App",
            text: `Mã đặt lại mật khẩu của bạn là ${code}. Mã hết hạn sau 10 phút.`
        });
        await client.query("COMMIT");
        return res.json({ message });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Lỗi gửi mã đặt lại mật khẩu:", error.message);
        return res.status(500).json({ error: "Không thể gửi mã đặt lại mật khẩu" });
    } finally {
        client.release();
    }
});

router.post("/api/auth/reset-password", async (req, res) => {
    const { email, code, newPassword, confirmPassword } = req.body ?? {};
    if (typeof email !== "string" || typeof code !== "string" ||
        !/^\d{6}$/.test(code) || typeof newPassword !== "string" ||
        typeof confirmPassword !== "string") {
        return res.status(400).json({ error: "Thông tin đặt lại mật khẩu không hợp lệ" });
    }
    if (newPassword.length < 8 || bcrypt.truncates(newPassword)) {
        return res.status(400).json({ error: "Mật khẩu cần ít nhất 8 ký tự và không quá 72 byte" });
    }
    if (newPassword !== confirmPassword) {
        return res.status(400).json({ error: "Xác nhận mật khẩu không khớp" });
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await client.query(
            `SELECT u.id, r.code_hash, r.expires_at, r.attempts
             FROM users u JOIN password_resets r ON r.user_id = u.id
             WHERE u.email = $1 AND u.email_verified = true FOR UPDATE OF r`,
            [email.trim().toLowerCase()]
        );
        const row = result.rows[0];
        if (!row || row.attempts >= 5 || new Date(row.expires_at) <= new Date()) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Mã không hợp lệ hoặc đã hết hạn" });
        }
        const expected = Buffer.from(row.code_hash, "hex");
        const actual = Buffer.from(passwordResetHash(row.id, code), "hex");
        if (!crypto.timingSafeEqual(expected, actual)) {
            await client.query(
                "UPDATE password_resets SET attempts = attempts + 1 WHERE user_id = $1",
                [row.id]
            );
            await client.query("COMMIT");
            return res.status(400).json({ error: "Mã không hợp lệ hoặc đã hết hạn" });
        }
        const newHash = await bcrypt.hash(newPassword, 12);
        await client.query("UPDATE users SET password_hash = $1 WHERE id = $2", [newHash, row.id]);
        await client.query("DELETE FROM password_resets WHERE user_id = $1", [row.id]);
        await client.query("COMMIT");
        return res.json({ message: "Đặt lại mật khẩu thành công. Hãy đăng nhập lại." });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Lỗi đặt lại mật khẩu:", error.message);
        return res.status(500).json({ error: "Không thể đặt lại mật khẩu" });
    } finally {
        client.release();
    }
});

// Đăng nhập và cấp token
router.post("/api/auth/login", async (req, res) => {
    const { email, password } = req.body ?? {};

    if (
        typeof email !== "string" ||
        typeof password !== "string"
    ) {
        return res.status(400).json({
            error: "Vui lòng nhập email và mật khẩu"
        });
    }

    try {
        const result = await pool.query(
            `SELECT id, email, display_name, password_hash, email_verified
             FROM users
             WHERE email = $1`,
            [email.trim().toLowerCase()]
        );

        const user = result.rows[0];

        if (
            !user ||
            !(await bcrypt.compare(password, user.password_hash))
        ) {
            return res.status(401).json({
                error: "Email hoặc mật khẩu không đúng"
            });
        }

        if (!user.email_verified) {
            return res.status(403).json({ error: "Bạn cần xác minh email trước khi đăng nhập" });
        }

        const token = jwt.sign(
            { userId: String(user.id) },
            process.env.JWT_SECRET,
            {
                algorithm: "HS256",
                expiresIn: "1h"
            }
        );

        return res.json({
            message: "Đăng nhập thành công",
            token,
            user: {
                id: user.id,
                email: user.email,
                displayName: user.display_name
            }
        });
    } catch (error) {
        console.error("Lỗi đăng nhập:", error.message);
        return res.status(500).json({
            error: "Không thể đăng nhập"
        });
    }
});

    return router;
};
