const express = require("express");

module.exports = ({ pool, jwt, bcrypt, crypto }) => {
    const router = express.Router();

    router.use("/api/admin", async (req, res, next) => {
        const header = req.headers.authorization || "";
        if (!header.startsWith("Bearer ")) return res.status(401).json({ error: "Bạn cần đăng nhập" });
        let payload;
        try {
            payload = jwt.verify(header.slice(7), process.env.JWT_SECRET, { algorithms: ["HS256"] });
        } catch {
            return res.status(401).json({ error: "Phiên đăng nhập không hợp lệ" });
        }
        try {
            const caller = await pool.query("SELECT id, role FROM users WHERE id = $1", [payload.userId]);
            if (!caller.rowCount) return res.status(401).json({ error: "Tài khoản không tồn tại" });
            if (caller.rows[0].role !== "admin") return res.status(403).json({ error: "Bạn không có quyền quản trị" });
            req.adminId = String(caller.rows[0].id);
            next();
        } catch (error) {
            console.error("Lỗi xác thực quản trị:", error.message);
            res.status(500).json({ error: "Không xác thực được tài khoản" });
        }
    });

    router.get("/api/admin/stats", async (_req, res) => {
        try {
            const [users, words, daily, decks, popular] = await Promise.all([
                pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE email_verified)::int AS verified,
                    COUNT(*) FILTER (WHERE role = 'admin')::int AS admins FROM users`),
                pool.query(`SELECT COUNT(*)::int AS total, COUNT(DISTINCT user_id)::int AS learners,
                    COUNT(DISTINCT deck_id)::int AS decks FROM saved_words WHERE sync_deleted_at_ms=0`),
                pool.query(`SELECT d.day::date AS day, COUNT(w.id)::int AS total
                    FROM generate_series(CURRENT_DATE - INTERVAL '6 days', CURRENT_DATE, INTERVAL '1 day') d(day)
                    LEFT JOIN saved_words w ON w.created_at >= d.day AND w.created_at < d.day + INTERVAL '1 day'
                      AND w.sync_deleted_at_ms=0
                    GROUP BY d.day ORDER BY d.day`),
                pool.query(`SELECT deck_id AS "deckId", COUNT(*)::int AS total
                    FROM saved_words WHERE sync_deleted_at_ms=0
                    GROUP BY deck_id ORDER BY total DESC, deck_id LIMIT 8`),
                pool.query(`SELECT LOWER(word) AS word, COUNT(*)::int AS total
                    FROM saved_words WHERE sync_deleted_at_ms=0
                    GROUP BY LOWER(word) ORDER BY total DESC, word LIMIT 8`)
            ]);
            res.json({ users: users.rows[0], words: words.rows[0], daily: daily.rows,
                decks: decks.rows, popular: popular.rows });
        } catch (error) {
            console.error("Lỗi thống kê:", error.message);
            res.status(500).json({ error: "Không đọc được thống kê" });
        }
    });

    router.get("/api/admin/users", async (req, res) => {
        const page = pageNumber(req.query.page);
        if (!page) return res.status(400).json({ error: "Trang không hợp lệ" });
        try {
            const [rows, count] = await Promise.all([
                pool.query(`SELECT u.id, u.email, u.display_name AS "displayName", u.role,
                    u.email_verified AS "emailVerified", COUNT(w.id)::int AS "wordCount"
                    FROM users u LEFT JOIN saved_words w ON w.user_id = u.id AND w.sync_deleted_at_ms=0
                    GROUP BY u.id ORDER BY u.id DESC LIMIT 50 OFFSET $1`, [(page - 1) * 50]),
                pool.query("SELECT COUNT(*)::int AS total FROM users")
            ]);
            res.json({ users: rows.rows, total: count.rows[0].total, page });
        } catch (error) {
            console.error("Lỗi đọc tài khoản:", error.message);
            res.status(500).json({ error: "Không lấy được tài khoản" });
        }
    });

    router.post("/api/admin/users", async (req, res) => {
        const { email, displayName, password } = req.body ?? {};
        const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
        const cleanName = typeof displayName === "string" ? displayName.trim() : "";
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 255 ||
            !cleanName || cleanName.length > 100 || typeof password !== "string" ||
            password.length < 8 || bcrypt.truncates(password)) {
            return res.status(400).json({ error: "Email, tên hoặc mật khẩu không hợp lệ" });
        }
        try {
            const hash = await bcrypt.hash(password, 12);
            const result = await pool.query(`INSERT INTO users (email, display_name, password_hash, role, email_verified)
                VALUES ($1,$2,$3,'user',true)
                RETURNING id, email, display_name AS "displayName", role, email_verified AS "emailVerified"`,
                [cleanEmail, cleanName, hash]);
            res.status(201).json({ user: result.rows[0] });
        } catch (error) {
            if (error.code === "23505") return res.status(409).json({ error: "Email đã tồn tại" });
            console.error("Lỗi tạo tài khoản:", error.message);
            res.status(500).json({ error: "Không tạo được tài khoản" });
        }
    });

    router.patch("/api/admin/users/:id", async (req, res) => {
        const id = validId(req.params.id);
        const { displayName, role } = req.body ?? {};
        const cleanName = typeof displayName === "string" ? displayName.trim() : "";
        if (!id || !cleanName || cleanName.length > 100 || !["user", "admin"].includes(role)) {
            return res.status(400).json({ error: "Dữ liệu tài khoản không hợp lệ" });
        }
        if (id === req.adminId && role !== "admin") {
            return res.status(400).json({ error: "Không thể tự bỏ quyền quản trị" });
        }
        try {
            const result = await pool.query(`UPDATE users SET display_name=$1, role=$2 WHERE id=$3
                RETURNING id, email, display_name AS "displayName", role, email_verified AS "emailVerified"`,
                [cleanName, role, id]);
            if (!result.rowCount) return res.status(404).json({ error: "Không tìm thấy tài khoản" });
            res.json({ user: result.rows[0] });
        } catch (error) {
            console.error("Lỗi cập nhật tài khoản:", error.message);
            res.status(500).json({ error: "Không cập nhật được tài khoản" });
        }
    });

    router.delete("/api/admin/users/:id", async (req, res) => {
        const id = validId(req.params.id);
        if (!id) return res.status(400).json({ error: "ID không hợp lệ" });
        if (id === req.adminId) return res.status(400).json({ error: "Không thể tự xóa tài khoản quản trị" });
        try {
            const result = await pool.query("DELETE FROM users WHERE id=$1 RETURNING id", [id]);
            if (!result.rowCount) return res.status(404).json({ error: "Không tìm thấy tài khoản" });
            res.json({ deleted: true });
        } catch (error) {
            console.error("Lỗi xóa tài khoản:", error.message);
            res.status(500).json({ error: "Không xóa được tài khoản" });
        }
    });

    router.get("/api/admin/words", async (req, res) => {
        const page = pageNumber(req.query.page);
        if (!page) return res.status(400).json({ error: "Trang không hợp lệ" });
        try {
            const [rows, count] = await Promise.all([
                pool.query(`SELECT w.id, w.user_id AS "userId", u.email, w.deck_id AS "deckId",
                    w.word, w.phonetic, w.meaning_vi AS "meaningVi", w.definition_en AS "definitionEn",
                    w.example_en AS "exampleEn", w.sentence, w.created_at AS "createdAt"
                    FROM saved_words w JOIN users u ON u.id=w.user_id
                    WHERE w.sync_deleted_at_ms=0
                    ORDER BY w.created_at DESC, w.id LIMIT 50 OFFSET $1`, [(page - 1) * 50]),
                pool.query("SELECT COUNT(*)::int AS total FROM saved_words WHERE sync_deleted_at_ms=0")
            ]);
            res.json({ words: rows.rows, total: count.rows[0].total, page });
        } catch (error) {
            console.error("Lỗi đọc từ:", error.message);
            res.status(500).json({ error: "Không lấy được từ vựng" });
        }
    });

    router.post("/api/admin/words", async (req, res) => {
        const data = wordInput(req.body, true);
        if (!data) return res.status(400).json({ error: "Dữ liệu từ vựng không hợp lệ" });
        try {
            const result = await pool.query(`INSERT INTO saved_words
                (id,user_id,deck_id,word,word_key,phonetic,meaning_vi,definition_en,example_en,sentence,sync_updated_at_ms)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,(EXTRACT(EPOCH FROM NOW())*1000)::BIGINT)
                RETURNING id`,
                [crypto.randomUUID(), data.userId, data.deckId, data.word,
                    data.word.toLocaleLowerCase("en"), data.phonetic, data.meaningVi,
                    data.definitionEn, data.exampleEn, data.sentence]);
            res.status(201).json({ id: result.rows[0].id });
        } catch (error) {
            if (error.code === "23503") return res.status(404).json({ error: "Không tìm thấy tài khoản" });
            if (error.code === "23505") return res.status(409).json({ error: "Từ đã có trong bộ thẻ này" });
            console.error("Lỗi tạo từ:", error.message);
            res.status(500).json({ error: "Không tạo được từ vựng" });
        }
    });

    router.patch("/api/admin/words/:id", async (req, res) => {
        if (!validUuid(req.params.id)) return res.status(400).json({ error: "ID không hợp lệ" });
        const data = wordInput(req.body, false);
        if (!data) return res.status(400).json({ error: "Dữ liệu từ vựng không hợp lệ" });
        try {
            const result = await pool.query(`UPDATE saved_words SET deck_id=$1, word=$2, word_key=$3,
                phonetic=$4, meaning_vi=$5, definition_en=$6, example_en=$7, sentence=$8, updated_at=NOW(),
                sync_updated_at_ms=(EXTRACT(EPOCH FROM NOW())*1000)::BIGINT, sync_deleted_at_ms=0
                WHERE id=$9 RETURNING id`,
                [data.deckId, data.word, data.word.toLocaleLowerCase("en"), data.phonetic,
                    data.meaningVi, data.definitionEn, data.exampleEn, data.sentence, req.params.id]);
            if (!result.rowCount) return res.status(404).json({ error: "Không tìm thấy từ" });
            res.json({ id: result.rows[0].id });
        } catch (error) {
            if (error.code === "23505") return res.status(409).json({ error: "Từ đã có trong bộ thẻ này" });
            console.error("Lỗi cập nhật từ:", error.message);
            res.status(500).json({ error: "Không cập nhật được từ" });
        }
    });

    router.delete("/api/admin/words/:id", async (req, res) => {
        if (!validUuid(req.params.id)) return res.status(400).json({ error: "ID không hợp lệ" });
        try {
            const result = await pool.query(`UPDATE saved_words SET
                sync_deleted_at_ms=(EXTRACT(EPOCH FROM NOW())*1000)::BIGINT,
                sync_updated_at_ms=(EXTRACT(EPOCH FROM NOW())*1000)::BIGINT,
                updated_at=NOW() WHERE id=$1 AND sync_deleted_at_ms=0 RETURNING id`, [req.params.id]);
            if (!result.rowCount) return res.status(404).json({ error: "Không tìm thấy từ" });
            res.json({ deleted: true });
        } catch (error) {
            console.error("Lỗi xóa từ:", error.message);
            res.status(500).json({ error: "Không xóa được từ" });
        }
    });
    return router;
};

function pageNumber(raw) {
    if (raw === undefined) return 1;
    const number = Number(raw);
    return Number.isSafeInteger(number) && number >= 1 && number <= 100000 ? number : null;
}

function validId(raw) {
    return /^[1-9]\d*$/.test(raw) ? raw : null;
}

function validUuid(raw) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
}

function wordInput(body, requireUser) {
    const userId = requireUser ? validId(String(body?.userId ?? "")) : null;
    const deckId = typeof body?.deckId === "string" ? body.deckId.trim() : "";
    const word = typeof body?.word === "string" ? body.word.trim() : "";
    if ((requireUser && !userId) || !deckId || deckId.length > 200 || !word || word.length > 200) return null;
    const data = { userId, deckId, word };
    for (const field of ["phonetic", "meaningVi", "definitionEn", "exampleEn", "sentence"]) {
        const value = body[field] ?? "";
        if (typeof value !== "string" || value.length > 5000) return null;
        data[field] = value.trim();
    }
    return data;
}
