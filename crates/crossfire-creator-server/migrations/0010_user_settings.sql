-- Each user's settings for the web client (such as which map checks run),
-- kept on the server so they follow the user to any browser. The value
-- is JSON, as the client sent it.
CREATE TABLE user_setting (
    user_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    PRIMARY KEY (user_id, key)
) WITHOUT ROWID;
