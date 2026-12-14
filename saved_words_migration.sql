CREATE TABLE IF NOT EXISTS saved_words (
    id UUID PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    deck_id TEXT NOT NULL,
    word TEXT NOT NULL,
    word_key TEXT NOT NULL,
    phonetic TEXT NOT NULL DEFAULT '',
    meaning_vi TEXT NOT NULL DEFAULT '',
    definition_en TEXT NOT NULL DEFAULT '',
    example_en TEXT NOT NULL DEFAULT '',
    sentence TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, deck_id, word_key)
);

CREATE INDEX IF NOT EXISTS saved_words_user_deck_idx
    ON saved_words (user_id, deck_id);

GRANT SELECT, INSERT, UPDATE ON TABLE saved_words TO language_app_user;
