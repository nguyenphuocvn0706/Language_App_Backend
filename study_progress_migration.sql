ALTER TABLE users
    ADD COLUMN IF NOT EXISTS daily_goal_minutes INTEGER NOT NULL DEFAULT 15;

CREATE TABLE IF NOT EXISTS study_reviews (
    id UUID PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    deck_id TEXT NOT NULL,
    word_key TEXT NOT NULL,
    rating TEXT NOT NULL CHECK (rating IN ('again', 'learning', 'mastered')),
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds BETWEEN 0 AND 3600),
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS study_reviews_user_date_idx
    ON study_reviews (user_id, reviewed_at DESC);

CREATE TABLE IF NOT EXISTS word_progress (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    deck_id TEXT NOT NULL,
    word_key TEXT NOT NULL,
    rating TEXT NOT NULL CHECK (rating IN ('again', 'learning', 'mastered')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, deck_id, word_key)
);

CREATE TABLE IF NOT EXISTS online_time (
    id UUID PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    seconds INTEGER NOT NULL CHECK (seconds BETWEEN 1 AND 60),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS online_time_user_date_idx
    ON online_time (user_id, recorded_at DESC);

GRANT SELECT, INSERT, UPDATE ON TABLE study_reviews, word_progress TO language_app_user;
GRANT SELECT, INSERT ON TABLE online_time TO language_app_user;
GRANT SELECT, UPDATE ON TABLE users TO language_app_user;
