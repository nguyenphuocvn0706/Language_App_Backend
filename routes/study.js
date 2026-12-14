const express = require("express");

module.exports = ({ pool, crypto, authenticatedUserId }) => {
    const router = express.Router();

    router.get("/api/study/summary", async (req, res) => {
        const userId = authenticatedUserId(req, res);
        if (!userId) return;
        try {
            const [profile, reviews] = await Promise.all([
                pool.query(`SELECT u.daily_goal_minutes AS "goalMinutes",
                    (SELECT COUNT(*)::int FROM saved_words w WHERE w.user_id = u.id
                      AND w.sync_deleted_at_ms=0) AS "savedWords",
                    (SELECT COUNT(*)::int FROM word_progress p
                      WHERE p.user_id = u.id AND p.rating = 'mastered'
                      AND EXISTS (SELECT 1 FROM saved_words w WHERE w.user_id = p.user_id
                        AND w.deck_id = p.deck_id AND w.word_key = p.word_key
                        AND w.sync_deleted_at_ms=0)) AS "masteredWords",
                    (SELECT COALESCE(SUM(seconds),0)::int FROM online_time r
                      WHERE r.user_id = u.id AND (r.recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                        = (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) AS "todaySeconds",
                    (SELECT COALESCE(SUM(seconds),0)::int FROM online_time r
                      WHERE r.user_id = u.id AND (r.recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                        >= DATE_TRUNC('week', NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) AS "weekSeconds",
                    (SELECT COALESCE(SUM(seconds),0)::bigint FROM online_time r
                      WHERE r.user_id = u.id) AS "totalSeconds"
                    FROM users u WHERE u.id = $1`, [userId]),
                pool.query(`SELECT DISTINCT (recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day
                    FROM online_time WHERE user_id = $1
                    ORDER BY day DESC LIMIT 366`, [userId])
            ]);
            if (!profile.rowCount) return res.status(401).json({ error: "Tài khoản không tồn tại" });
            const result = profile.rows[0];
            const dayKeys = new Set(reviews.rows.map((row) =>
                row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day).slice(0, 10)));
            const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
            let date = new Date(today + "T00:00:00Z");
            if (!dayKeys.has(today)) date.setUTCDate(date.getUTCDate() - 1);
            let streakDays = 0;
            while (dayKeys.has(date.toISOString().slice(0, 10))) {
                streakDays++;
                date.setUTCDate(date.getUTCDate() - 1);
            }
            res.json({ goalMinutes: result.goalMinutes, savedWords: result.savedWords,
                masteredWords: result.masteredWords, todaySeconds: result.todaySeconds,
                weekSeconds: result.weekSeconds, totalSeconds: Number(result.totalSeconds), streakDays });
        } catch (error) {
            console.error("Lỗi thống kê học tập:", error.message);
            res.status(500).json({ error: "Không đọc được tiến độ học tập" });
        }
    });

    router.patch("/api/study/goal", async (req, res) => {
        const userId = authenticatedUserId(req, res);
        if (!userId) return;
        const goalMinutes = req.body?.goalMinutes;
        if (!Number.isInteger(goalMinutes) || goalMinutes < 1 || goalMinutes > 240) {
            return res.status(400).json({ error: "Mục tiêu phải từ 1 đến 240 phút" });
        }
        try {
            const result = await pool.query(`UPDATE users SET daily_goal_minutes=$1
                WHERE id=$2 RETURNING daily_goal_minutes AS "goalMinutes"`, [goalMinutes, userId]);
            if (!result.rowCount) return res.status(401).json({ error: "Tài khoản không tồn tại" });
            res.json(result.rows[0]);
        } catch (error) {
            console.error("Lỗi đổi mục tiêu:", error.message);
            res.status(500).json({ error: "Không lưu được mục tiêu" });
        }
    });

    router.post("/api/study/reviews", async (req, res) => {
        const userId = authenticatedUserId(req, res);
        if (!userId) return;
        const { deckId, word, rating, durationSeconds } = req.body ?? {};
        if (typeof deckId !== "string" || !deckId.trim() || deckId.length > 200 ||
            typeof word !== "string" || !word.trim() || word.length > 200 ||
            !["again", "learning", "mastered"].includes(rating) ||
            !Number.isInteger(durationSeconds) || durationSeconds < 0 || durationSeconds > 3600) {
            return res.status(400).json({ error: "Dữ liệu ôn tập không hợp lệ" });
        }
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const wordKey = word.trim().toLocaleLowerCase("en");
            await client.query(`INSERT INTO study_reviews
                (id,user_id,deck_id,word_key,rating,duration_seconds)
                VALUES ($1,$2,$3,$4,$5,$6)`,
                [crypto.randomUUID(), userId, deckId.trim(), wordKey, rating, durationSeconds]);
            await client.query(`INSERT INTO word_progress (user_id,deck_id,word_key,rating)
                VALUES ($1,$2,$3,$4) ON CONFLICT (user_id,deck_id,word_key)
                DO UPDATE SET rating=EXCLUDED.rating, updated_at=NOW()`,
                [userId, deckId.trim(), wordKey, rating]);
            await client.query("COMMIT");
            res.status(201).json({ recorded: true });
        } catch (error) {
            await client.query("ROLLBACK");
            console.error("Lỗi lưu ôn tập:", error.message);
            res.status(500).json({ error: "Không lưu được phiên ôn tập" });
        } finally {
            client.release();
        }
    });

    router.post("/api/study/time", async (req, res) => {
        const userId = authenticatedUserId(req, res);
        if (!userId) return;
        const { eventId, seconds } = req.body ?? {};
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId) ||
            !Number.isInteger(seconds) || seconds < 1 || seconds > 60) {
            return res.status(400).json({ error: "Thời gian online không hợp lệ" });
        }
        try {
            await pool.query(`INSERT INTO online_time (id,user_id,seconds)
                VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`, [eventId, userId, seconds]);
            res.status(201).json({ recorded: true });
        } catch (error) {
            console.error("Lỗi lưu thời gian online:", error.message);
            res.status(500).json({ error: "Không lưu được thời gian online" });
        }
    });
    return router;
};
