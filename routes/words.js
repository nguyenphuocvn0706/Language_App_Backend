const express = require("express");

module.exports = ({ pool, crypto, authenticatedUserId }) => {
    const router = express.Router();

router.get("/api/decks", async (req, res) => {
    const userId = authenticatedUserId(req, res);
    if (!userId) return;
    try {
        const result = await pool.query(
            `SELECT deck_id AS id, name, deleted_at_ms AS "deletedAt"
             FROM synced_decks WHERE user_id = $1 ORDER BY name`, [userId]);
        const decks = new Map([
            ["seed-everyday", "Everyday English"],
            ["seed-travel", "Travel & explore"],
            ["seed-work", "Work & ideas"]
        ]);
        for (const deck of result.rows) {
            if (Number(deck.deletedAt) > 0) decks.delete(deck.id);
            else decks.set(deck.id, deck.name);
        }
        res.json({ decks: [...decks].map(([id, name]) => ({ id, name })) });
    } catch (error) {
        console.error("Lỗi đọc bộ thẻ:", error.message);
        res.status(500).json({ error: "Không đọc được bộ thẻ" });
    }
});

router.get("/api/words", async (req, res) => {
    const userId = authenticatedUserId(req, res);
    if (!userId) return;
    try {
        const values = [userId];
        let where = "user_id = $1";
        if (typeof req.query.deckId === "string") {
            values.push(req.query.deckId);
            where += " AND deck_id = $2";
        }
        const result = await pool.query(
            `SELECT id, deck_id AS "deckId", word, phonetic,
                    meaning_vi AS "meaningVi", definition_en AS "definitionEn",
                    example_en AS "exampleEn", sentence,
                    created_at AS "createdAt", updated_at AS "updatedAt"
             FROM saved_words WHERE ${where} AND sync_deleted_at_ms = 0
             ORDER BY created_at DESC`, values);
        return res.json({ words: result.rows });
    } catch (error) {
        console.error("Lỗi đọc từ đã lưu:", error.message);
        return res.status(500).json({ error: "Không đọc được từ đã lưu" });
    }
});

router.post("/api/words", async (req, res) => {
    const userId = authenticatedUserId(req, res);
    if (!userId) return;
    const { deckId, word, phonetic, meaningVi, definitionEn, exampleEn, sentence } = req.body ?? {};
    if (typeof deckId !== "string" || !deckId.trim() || deckId.length > 200 ||
        typeof word !== "string" || !word.trim() || word.length > 200 ||
        [phonetic, meaningVi, definitionEn, exampleEn, sentence].some(
            value => value !== undefined && (typeof value !== "string" || value.length > 5000))) {
        return res.status(400).json({ error: "Dữ liệu từ vựng không hợp lệ" });
    }
    const cleanWord = word.trim();
    try {
        const result = await pool.query(
            `INSERT INTO saved_words
             (id, user_id, deck_id, word, word_key, phonetic, meaning_vi,
              definition_en, example_en, sentence, sync_updated_at_ms)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
               (EXTRACT(EPOCH FROM NOW())*1000)::BIGINT)
             ON CONFLICT (user_id, deck_id, word_key) DO UPDATE SET
               word = EXCLUDED.word, phonetic = EXCLUDED.phonetic,
               meaning_vi = EXCLUDED.meaning_vi,
               definition_en = EXCLUDED.definition_en,
               example_en = EXCLUDED.example_en,
               sentence = EXCLUDED.sentence, updated_at = NOW(),
               sync_updated_at_ms = EXCLUDED.sync_updated_at_ms,
               sync_deleted_at_ms = 0
             RETURNING id, deck_id AS "deckId", word, phonetic,
               meaning_vi AS "meaningVi", definition_en AS "definitionEn",
               example_en AS "exampleEn", sentence,
               created_at AS "createdAt", updated_at AS "updatedAt"`,
            [crypto.randomUUID(), userId, deckId.trim(), cleanWord,
                cleanWord.toLocaleLowerCase("en"), phonetic ?? "", meaningVi ?? "",
                definitionEn ?? "", exampleEn ?? "", sentence ?? ""]);
        return res.status(201).json({ word: result.rows[0] });
    } catch (error) {
        console.error("Lỗi lưu từ:", error.message);
        return res.status(500).json({ error: "Không lưu được từ" });
    }
});


    return router;
};
