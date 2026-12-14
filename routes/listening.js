const express = require("express");

module.exports = ({ pool, authenticatedUserId }) => {
    const router = express.Router();

    const list = async (userId) => {
        const result = await pool.query(`SELECT lesson_id AS "lessonId",
            best_score AS "bestScore" FROM listening_progress
            WHERE user_id=$1 ORDER BY lesson_id`, [userId]);
        return result.rows;
    };

    router.get("/api/listening/progress", async (req, res) => {
        const userId = authenticatedUserId(req, res);
        if (!userId) return;
        try {
            res.json({ progress: await list(userId) });
        } catch (error) {
            console.error("Lỗi đọc tiến độ luyện nghe:", error.message);
            res.status(500).json({ error: "Không đọc được tiến độ luyện nghe" });
        }
    });

    // Gộp các bài đã hoàn thành ngoại tuyến rồi trả về toàn bộ tiến độ tài khoản.
    router.post("/api/listening/progress/sync", async (req, res) => {
        const userId = authenticatedUserId(req, res);
        if (!userId) return;
        const entries = req.body?.progress;
        if (!Array.isArray(entries) || entries.length > 6 ||
            entries.some((item) => !item || !Number.isInteger(item.lessonId) ||
                item.lessonId < 1 || item.lessonId > 6 ||
                !Number.isInteger(item.bestScore) || item.bestScore < 0 || item.bestScore > 3) ||
            new Set(entries.map((item) => item.lessonId)).size !== entries.length) {
            return res.status(400).json({ error: "Tiến độ luyện nghe không hợp lệ" });
        }
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            for (const item of entries) {
                await client.query(`INSERT INTO listening_progress (user_id, lesson_id, best_score)
                    VALUES ($1,$2,$3) ON CONFLICT (user_id, lesson_id)
                    DO UPDATE SET best_score=GREATEST(listening_progress.best_score, EXCLUDED.best_score),
                        updated_at=NOW()`, [userId, item.lessonId, item.bestScore]);
            }
            const result = await client.query(`SELECT lesson_id AS "lessonId",
                best_score AS "bestScore" FROM listening_progress
                WHERE user_id=$1 ORDER BY lesson_id`, [userId]);
            await client.query("COMMIT");
            res.json({ progress: result.rows });
        } catch (error) {
            await client.query("ROLLBACK");
            console.error("Lỗi đồng bộ luyện nghe:", error.message);
            res.status(500).json({ error: "Không đồng bộ được tiến độ luyện nghe" });
        } finally {
            client.release();
        }
    });

    return router;
};

