-- Tiến độ nghe hiểu theo tài khoản; chạy một lần trên PostgreSQL.
CREATE TABLE IF NOT EXISTS listening_progress (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    lesson_id INTEGER NOT NULL CHECK (lesson_id BETWEEN 1 AND 6),
    best_score INTEGER NOT NULL CHECK (best_score BETWEEN 0 AND 3),
    completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, lesson_id)
);

GRANT SELECT, INSERT, UPDATE ON TABLE listening_progress TO language_app_user;

