CREATE TABLE IF NOT EXISTS synced_decks (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    deck_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT 'cup',
    updated_at_ms BIGINT NOT NULL DEFAULT 0,
    deleted_at_ms BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, deck_id)
);

ALTER TABLE saved_words
    ADD COLUMN IF NOT EXISTS sync_updated_at_ms BIGINT NOT NULL DEFAULT 0;
ALTER TABLE saved_words
    ADD COLUMN IF NOT EXISTS sync_deleted_at_ms BIGINT NOT NULL DEFAULT 0;

UPDATE saved_words
SET sync_updated_at_ms = (EXTRACT(EPOCH FROM updated_at) * 1000)::BIGINT
WHERE sync_updated_at_ms = 0;

-- Các từ đã lưu trước khi có tính năng đồng bộ vẫn có bộ thẻ khi tải sang máy khác.
INSERT INTO synced_decks (user_id, deck_id, name, updated_at_ms)
SELECT DISTINCT user_id, deck_id,
       CASE deck_id
           WHEN 'seed-everyday' THEN 'Everyday English'
           WHEN 'seed-travel' THEN 'Travel & explore'
           WHEN 'seed-work' THEN 'Work & ideas'
           ELSE 'Bộ thẻ đã đồng bộ'
       END,
       0
FROM saved_words
ON CONFLICT (user_id, deck_id) DO NOTHING;

GRANT SELECT, INSERT, UPDATE ON TABLE synced_decks TO language_app_user;
