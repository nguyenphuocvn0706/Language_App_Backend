const express = require("express");

module.exports = ({ pool, mailer, bcrypt, jwt, crypto, emailChangeHash }) => {
    const router = express.Router();

// Xem hồ sơ của tài khoản đã đăng nhập
router.get("/api/profile", async (req, res) => {
    const authorization = req.headers.authorization || "";

    if (!authorization.startsWith("Bearer ")) {
        return res.status(401).json({
            error: "Bạn cần đăng nhập"
        });
    }

    try {
        const token = authorization.slice(7);

        const payload = jwt.verify(
            token,
            process.env.JWT_SECRET,
            { algorithms: ["HS256"] }
        );

        const result = await pool.query(
            `SELECT id, email, display_name
             FROM users
             WHERE id = $1`,
            [payload.userId]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                error: "Tài khoản không tồn tại"
            });
        }

        return res.json({
            user: result.rows[0]
        });
    } catch (error) {
        if (
            error.name === "JsonWebTokenError" ||
            error.name === "TokenExpiredError"
        ) {
            return res.status(401).json({
                error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn"
            });
        }

        console.error("Lỗi đọc hồ sơ:", error.message);
        return res.status(500).json({
            error: "Không đọc được hồ sơ"
        });
    }
});

router.patch("/api/profile", async (req, res) => {
    const authorization = req.headers.authorization || "";

    if (!authorization.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Bạn cần đăng nhập" });
    }

    const { displayName } = req.body ?? {};

    if (
        typeof displayName !== "string" ||
        !displayName.trim() ||
        displayName.trim().length > 100
    ) {
        return res.status(400).json({
            error: "Tên hiển thị phải có từ 1 đến 100 ký tự"
        });
    }

    try {
        const payload = jwt.verify(
            authorization.slice(7),
            process.env.JWT_SECRET,
            { algorithms: ["HS256"] }
        );

        const result = await pool.query(
            `UPDATE users
             SET display_name = $1
             WHERE id = $2
             RETURNING id, email, display_name`,
            [displayName.trim(), payload.userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: "Tài khoản không tồn tại"
            });
        }

        return res.json({
            message: "Đã đổi tên hiển thị",
            user: result.rows[0]
        });
    } catch (error) {
        if (
            error.name === "JsonWebTokenError" ||
            error.name === "TokenExpiredError"
        ) {
            return res.status(401).json({
                error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn"
            });
        }

        console.error("Lỗi cập nhật hồ sơ:", error.message);
        return res.status(500).json({
            error: "Không cập nhật được hồ sơ"
        });
    }
});

router.patch("/api/profile/email", async (req, res) => {
    const authorization = req.headers.authorization || "";
    const { newEmail, currentPassword } = req.body ?? {};

    if (!authorization.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Bạn cần đăng nhập" });
    }

    if (
        typeof newEmail !== "string" ||
        typeof currentPassword !== "string"
    ) {
        return res.status(400).json({
            error: "Vui lòng nhập email mới và mật khẩu hiện tại"
        });
    }

    const cleanEmail = newEmail.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ error: "Email mới không hợp lệ" });
    }

    if (!process.env.SMTP_HOST || !process.env.SMTP_USER ||
        !process.env.SMTP_PASSWORD || !process.env.SMTP_FROM) {
        return res.status(503).json({ error: "Máy chủ chưa cấu hình gửi email" });
    }

    let client;
    try {
        const payload = jwt.verify(
            authorization.slice(7),
            process.env.JWT_SECRET,
            { algorithms: ["HS256"] }
        );

        client = await pool.connect();
        await client.query("BEGIN");
        const current = await client.query(
            "SELECT id, email, password_hash FROM users WHERE id = $1",
            [payload.userId]
        );

        const user = current.rows[0];

        if (!user) {
            await client.query("ROLLBACK");
            return res.status(401).json({ error: "Tài khoản không tồn tại" });
        }

        const passwordCorrect = await bcrypt.compare(
            currentPassword,
            user.password_hash
        );

        if (!passwordCorrect) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "Mật khẩu hiện tại không đúng"
            });
        }

        if (cleanEmail === user.email) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                error: "Email mới trùng với email hiện tại"
            });
        }

        const taken = await client.query(
            "SELECT 1 FROM users WHERE email = $1",
            [cleanEmail]
        );
        if (taken.rowCount > 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({ error: "Email đã được sử dụng" });
        }

        const pending = await client.query(
            "SELECT sent_at FROM email_change_verifications WHERE user_id = $1",
            [user.id]
        );
        if (pending.rowCount > 0 &&
            Date.now() - new Date(pending.rows[0].sent_at).getTime() < 60000) {
            await client.query("ROLLBACK");
            return res.status(429).json({ error: "Vui lòng chờ 1 phút trước khi gửi lại mã" });
        }

        const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
        await client.query(
            `INSERT INTO email_change_verifications
             (user_id, new_email, code_hash, expires_at)
             VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')
             ON CONFLICT (user_id) DO UPDATE SET
             new_email = EXCLUDED.new_email, code_hash = EXCLUDED.code_hash,
             expires_at = EXCLUDED.expires_at, attempts = 0, sent_at = NOW()`,
            [user.id, cleanEmail, emailChangeHash(user.id, cleanEmail, code)]
        );
        await mailer.sendMail({
            from: process.env.SMTP_FROM,
            to: cleanEmail,
            subject: "Xác minh email mới cho Language App",
            text: `Mã xác minh email mới của bạn là ${code}. Mã hết hạn sau 10 phút.`
        });
        await client.query("COMMIT");

        return res.json({
            message: "Đã gửi mã đến email mới. Email hiện tại vẫn dùng được cho đến khi xác minh.",
            newEmail: cleanEmail
        });
    } catch (error) {
        if (client) await client.query("ROLLBACK");
        if (
            error.name === "JsonWebTokenError" ||
            error.name === "TokenExpiredError"
        ) {
            return res.status(401).json({
                error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn"
            });
        }

        if (error.code === "23505") {
            return res.status(409).json({
                error: "Email đã được sử dụng"
            });
        }

        console.error("Lỗi gửi mã đổi email:", error.message);
        return res.status(500).json({ error: "Không thể gửi mã đến email mới" });
    } finally {
        if (client) client.release();
    }
});

router.post("/api/profile/email/verify", async (req, res) => {
    const authorization = req.headers.authorization || "";
    const { code } = req.body ?? {};
    if (!authorization.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Bạn cần đăng nhập" });
    }
    if (typeof code !== "string" || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: "Mã xác minh phải có 6 chữ số" });
    }

    let client;
    try {
        const payload = jwt.verify(authorization.slice(7), process.env.JWT_SECRET,
            { algorithms: ["HS256"] });
        client = await pool.connect();
        await client.query("BEGIN");
        const result = await client.query(
            `SELECT new_email, code_hash, expires_at, attempts
             FROM email_change_verifications WHERE user_id = $1 FOR UPDATE`,
            [payload.userId]
        );
        const pending = result.rows[0];
        if (!pending || pending.attempts >= 5 ||
            new Date(pending.expires_at) <= new Date()) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Mã không hợp lệ hoặc đã hết hạn" });
        }
        const expected = Buffer.from(pending.code_hash, "hex");
        const actual = Buffer.from(
            emailChangeHash(payload.userId, pending.new_email, code), "hex"
        );
        if (!crypto.timingSafeEqual(expected, actual)) {
            await client.query(
                "UPDATE email_change_verifications SET attempts = attempts + 1 WHERE user_id = $1",
                [payload.userId]
            );
            await client.query("COMMIT");
            return res.status(400).json({ error: "Mã không hợp lệ hoặc đã hết hạn" });
        }
        const updated = await client.query(
            "UPDATE users SET email = $1 WHERE id = $2 RETURNING id, email, display_name",
            [pending.new_email, payload.userId]
        );
        await client.query(
            "DELETE FROM email_change_verifications WHERE user_id = $1",
            [payload.userId]
        );
        await client.query("COMMIT");
        return res.json({ message: "Đã xác minh và đổi email", user: updated.rows[0] });
    } catch (error) {
        if (client) await client.query("ROLLBACK");
        if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
            return res.status(401).json({ error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn" });
        }
        if (error.code === "23505") {
            return res.status(409).json({ error: "Email đã được sử dụng" });
        }
        console.error("Lỗi xác minh email mới:", error.message);
        return res.status(500).json({ error: "Không thể xác minh email mới" });
    } finally {
        if (client) client.release();
    }
});

router.patch("/api/profile/password", async (req, res) => {
    const authorization = req.headers.authorization || "";
    const { currentPassword, newPassword, confirmPassword } = req.body ?? {};

    if (!authorization.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Bạn cần đăng nhập" });
    }

    if (
        typeof currentPassword !== "string" ||
        typeof newPassword !== "string" ||
        typeof confirmPassword !== "string"
    ) {
        return res.status(400).json({
            error: "Vui lòng nhập đầy đủ ba ô mật khẩu"
        });
    }

    if (newPassword.length < 8 || bcrypt.truncates(newPassword)) {
        return res.status(400).json({
            error: "Mật khẩu mới cần ít nhất 8 ký tự và không quá 72 byte"
        });
    }

    if (newPassword !== confirmPassword) {
        return res.status(400).json({
            error: "Xác nhận mật khẩu mới không khớp"
        });
    }

    try {
        const payload = jwt.verify(
            authorization.slice(7),
            process.env.JWT_SECRET,
            { algorithms: ["HS256"] }
        );

        const result = await pool.query(
            "SELECT id, password_hash FROM users WHERE id = $1",
            [payload.userId]
        );

        const user = result.rows[0];

        if (!user) {
            return res.status(401).json({
                error: "Tài khoản không tồn tại"
            });
        }

        const passwordCorrect = await bcrypt.compare(
            currentPassword,
            user.password_hash
        );

        if (!passwordCorrect) {
            return res.status(403).json({
                error: "Mật khẩu hiện tại không đúng"
            });
        }

        if (newPassword === currentPassword) {
            return res.status(400).json({
                error: "Mật khẩu mới phải khác mật khẩu hiện tại"
            });
        }

        const newHash = await bcrypt.hash(newPassword, 12);

        await pool.query(
            "UPDATE users SET password_hash = $1 WHERE id = $2",
            [newHash, user.id]
        );

        return res.json({
            message: "Đổi mật khẩu thành công"
        });
    } catch (error) {
        if (
            error.name === "JsonWebTokenError" ||
            error.name === "TokenExpiredError"
        ) {
            return res.status(401).json({
                error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn"
            });
        }

        console.error("Lỗi đổi mật khẩu:", error.message);
        return res.status(500).json({
            error: "Không thể đổi mật khẩu"
        });
    }
});

router.delete("/api/profile", async (req, res) => {
    const authorization = req.headers.authorization || "";
    const { currentPassword } = req.body ?? {};

    if (!authorization.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Bạn cần đăng nhập" });
    }

    if (typeof currentPassword !== "string" || !currentPassword) {
        return res.status(400).json({
            error: "Vui lòng nhập mật khẩu hiện tại"
        });
    }

    try {
        const payload = jwt.verify(
            authorization.slice(7),
            process.env.JWT_SECRET,
            { algorithms: ["HS256"] }
        );

        const result = await pool.query(
            "SELECT id, password_hash FROM users WHERE id = $1",
            [payload.userId]
        );

        const user = result.rows[0];

        if (!user) {
            return res.status(401).json({
                error: "Tài khoản không tồn tại"
            });
        }

        const passwordCorrect = await bcrypt.compare(
            currentPassword,
            user.password_hash
        );

        if (!passwordCorrect) {
            return res.status(403).json({
                error: "Mật khẩu hiện tại không đúng"
            });
        }

        await pool.query(
            "DELETE FROM users WHERE id = $1",
            [user.id]
        );

        return res.json({
            message: "Đã xóa tài khoản"
        });
    } catch (error) {
        if (
            error.name === "JsonWebTokenError" ||
            error.name === "TokenExpiredError"
        ) {
            return res.status(401).json({
                error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn"
            });
        }

        console.error("Lỗi xóa tài khoản:", error.message);
        return res.status(500).json({
            error: "Không thể xóa tài khoản"
        });
    }
});


    return router;
};
