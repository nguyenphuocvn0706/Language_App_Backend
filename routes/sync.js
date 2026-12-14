const express = require("express");

module.exports = ({ pool, crypto, authenticatedUserId }) => {
    const router = express.Router();

    router.post("/api/sync", async (req, res) => {
        const userId = authenticatedUserId(req, res);
        if (!userId) return;
        const decks = req.body?.decks;
        const words = req.body?.words;
        // Tùy chọn để các bản Android cũ vẫn đồng bộ bộ thẻ và từ được.
        const history = req.body?.history ?? [];
        if (!Array.isArray(decks) || !Array.isArray(words) ||
            !Array.isArray(history) || decks.length > 1000 || words.length > 5000 ||
            history.length > 200 || !decks.every(validDeck) ||
            !words.every(validWord) || !history.every(validHistory)) {
            return res.status(400).json({ error: "Dữ liệu đồng bộ không hợp lệ" });
        }
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            for (const deck of decks) {
                await client.query(`INSERT INTO synced_decks
                    (user_id,deck_id,name,description,icon,updated_at_ms,deleted_at_ms)
                    VALUES ($1,$2,$3,$4,$5,$6,$7)
                    ON CONFLICT (user_id,deck_id) DO UPDATE SET
                      name=EXCLUDED.name, description=EXCLUDED.description,
                      icon=EXCLUDED.icon, updated_at_ms=EXCLUDED.updated_at_ms,
                      deleted_at_ms=EXCLUDED.deleted_at_ms
                    WHERE synced_decks.updated_at_ms <= EXCLUDED.updated_at_ms`,
                    [userId, deck.id, deck.name, deck.description || "", deck.icon || "cup",
                        deck.updatedAt, deck.deletedAt || 0]);
            }
            for (const word of words) {
                const wordKey = word.word.trim().toLocaleLowerCase("en");
                await client.query(`INSERT INTO synced_decks
                    (user_id,deck_id,name,updated_at_ms) VALUES ($1,$2,$3,0)
                    ON CONFLICT (user_id,deck_id) DO NOTHING`,
                    [userId, word.deckId, "Bộ thẻ đã đồng bộ"]);
                await client.query(`INSERT INTO saved_words
                    (id,user_id,deck_id,word,word_key,phonetic,meaning_vi,definition_en,
                     example_en,sentence,sync_updated_at_ms,sync_deleted_at_ms)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
                    ON CONFLICT (user_id,deck_id,word_key) DO UPDATE SET
                      word=EXCLUDED.word, phonetic=EXCLUDED.phonetic,
                      meaning_vi=EXCLUDED.meaning_vi, definition_en=EXCLUDED.definition_en,
                      example_en=EXCLUDED.example_en, sentence=EXCLUDED.sentence,
                      sync_updated_at_ms=EXCLUDED.sync_updated_at_ms,
                      sync_deleted_at_ms=EXCLUDED.sync_deleted_at_ms, updated_at=NOW()
                    WHERE saved_words.sync_updated_at_ms <= EXCLUDED.sync_updated_at_ms`,
                    [crypto.randomUUID(), userId, word.deckId, word.word.trim(), wordKey,
                        word.phonetic || "", word.meaningVi || "", word.definitionEn || "",
                        word.exampleEn || "", word.sentence || "", word.updatedAt, word.deletedAt || 0]);
            }
            for (const entry of history) {
                await client.query(`INSERT INTO lookup_history
                    (user_id,history_id,type,title,subtitle,detail,context,translation,
                     created_at_ms,deleted_at_ms)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
                    ON CONFLICT (user_id,history_id) DO UPDATE SET
                      type=EXCLUDED.type, title=EXCLUDED.title,
                      subtitle=EXCLUDED.subtitle, detail=EXCLUDED.detail,
                      context=EXCLUDED.context, translation=EXCLUDED.translation,
                      created_at_ms=EXCLUDED.created_at_ms,
                      deleted_at_ms=EXCLUDED.deleted_at_ms
                    WHERE GREATEST(lookup_history.created_at_ms, lookup_history.deleted_at_ms)
                       <= GREATEST(EXCLUDED.created_at_ms, EXCLUDED.deleted_at_ms)`,
                    [userId, entry.id, entry.type, entry.title, entry.subtitle || "",
                        entry.detail || "", entry.context || "", entry.translation || "",
                        entry.createdAt, entry.deletedAt || 0]);
            }
            // Bộ thẻ đã xóa sẽ mang theo tất cả từ của nó, kể cả từ máy khác.
            await client.query(`UPDATE saved_words w SET
                sync_deleted_at_ms = GREATEST(w.sync_deleted_at_ms, d.deleted_at_ms),
                sync_updated_at_ms = GREATEST(w.sync_updated_at_ms, d.updated_at_ms),
                updated_at = NOW()
                FROM synced_decks d
                WHERE d.user_id=$1 AND w.user_id=d.user_id AND w.deck_id=d.deck_id
                  AND d.deleted_at_ms > 0 AND w.sync_deleted_at_ms < d.deleted_at_ms`, [userId]);
            const [remoteDecks, remoteWords, remoteHistory] = await Promise.all([
                client.query(`SELECT deck_id AS id, name, description, icon,
                    updated_at_ms AS "updatedAt", deleted_at_ms AS "deletedAt"
                    FROM synced_decks WHERE user_id=$1 ORDER BY deck_id`, [userId]),
                client.query(`SELECT id, deck_id AS "deckId", word, phonetic,
                    meaning_vi AS "meaningVi", definition_en AS "definitionEn",
                    example_en AS "exampleEn", sentence,
                    (EXTRACT(EPOCH FROM created_at)*1000)::BIGINT AS "createdAt",
                    sync_updated_at_ms AS "updatedAt", sync_deleted_at_ms AS "deletedAt"
                    FROM saved_words WHERE user_id=$1 ORDER BY deck_id,word_key`, [userId]),
                client.query(`SELECT history_id AS id, type, title, subtitle, detail,
                    context, translation, created_at_ms AS "createdAt",
                    deleted_at_ms AS "deletedAt"
                    FROM lookup_history WHERE user_id=$1
                    ORDER BY GREATEST(created_at_ms, deleted_at_ms) DESC LIMIT 200`, [userId])
            ]);
            await client.query("COMMIT");
            res.json({ decks: remoteDecks.rows, words: remoteWords.rows,
                history: remoteHistory.rows,
                syncedAt: new Date().toISOString() });
        } catch (error) {
            await client.query("ROLLBACK");
            console.error("Lỗi đồng bộ:", error.message);
            res.status(500).json({ error: "Không đồng bộ được dữ liệu" });
        } finally {
            client.release();
        }
    });
    return router;
};

const timestamp = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 4102444800000;
const text = (value, max) => typeof value === "string" && value.length <= max;

function validDeck(deck) {
    return deck && text(deck.id, 200) && deck.id.length > 0 &&
        text(deck.name, 100) && deck.name.trim().length > 0 &&
        (deck.description === undefined || text(deck.description, 5000)) &&
        (deck.icon === undefined || text(deck.icon, 50)) &&
        timestamp(deck.updatedAt) && timestamp(deck.deletedAt || 0);
}

function validWord(word) {
    return word && text(word.deckId, 200) && word.deckId.length > 0 &&
        text(word.word, 200) && word.word.trim().length > 0 &&
        ["phonetic", "meaningVi", "definitionEn", "exampleEn", "sentence"].every(
            (key) => word[key] === undefined || text(word[key], 5000)) &&
        timestamp(word.updatedAt) && timestamp(word.deletedAt || 0);
}

function validHistory(entry) {
    return entry && text(entry.id, 100) && entry.id.length > 0 &&
        ["word", "text", "object"].includes(entry.type) &&
        text(entry.title, 5000) && entry.title.trim().length > 0 &&
        ["subtitle", "detail", "context", "translation"].every(
            key => entry[key] === undefined || text(entry[key], 5000)) &&
        timestamp(entry.createdAt) && timestamp(entry.deletedAt || 0);
}
