CREATE TABLE IF NOT EXISTS lookup_history (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    history_id TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    context TEXT NOT NULL DEFAULT '',
    translation TEXT NOT NULL DEFAULT '',
    created_at_ms BIGINT NOT NULL,
    deleted_at_ms BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, history_id)
);

CREATE INDEX IF NOT EXISTS lookup_history_user_time_idx
    ON lookup_history (user_id, GREATEST(created_at_ms, deleted_at_ms) DESC);

GRANT SELECT, INSERT, UPDATE ON TABLE lookup_history TO language_app_user;
