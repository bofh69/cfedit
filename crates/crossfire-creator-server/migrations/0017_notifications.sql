-- Notifications of what happens to review requests: one row per user told.
-- The web client lists them (and marks them read); with `[mail]` in the
-- config, those still unread after a while are e-mailed.
CREATE TABLE notification (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
    request_id INTEGER NOT NULL REFERENCES review_request (id) ON DELETE CASCADE,
    -- What happened: as review_comment.kind, or `files` when the author
    -- changed the request's files.
    kind TEXT NOT NULL,
    -- Who did it (their display name, kept as it was).
    actor TEXT NOT NULL,
    -- The start of the comment or note that came with it.
    body TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    read_at TEXT,
    -- When it was e-mailed, or passed over for e-mail.
    emailed_at TEXT
);
CREATE INDEX notification_user ON notification (user_id, id);
CREATE INDEX notification_unsent ON notification (id) WHERE emailed_at IS NULL;

-- Whether the user wants notifications by e-mail too.
ALTER TABLE user ADD COLUMN email_notifications INTEGER NOT NULL DEFAULT 1
    CHECK (email_notifications IN (0, 1));
