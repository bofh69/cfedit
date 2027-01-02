-- Notifications that are not about a review request: `announcement`, from an
-- administrator, and `news`, about a change to cfedit itself, which comes
-- with the migration that adds it (see AGENTS.md). SQLite cannot drop a NOT
-- NULL, so the table is made again.
CREATE TABLE notification_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
    -- NULL for announcements and news.
    request_id INTEGER REFERENCES review_request (id) ON DELETE CASCADE,
    -- What happened: as review_comment.kind, `files` when the author changed
    -- the request's files, `announcement` or `news`.
    kind TEXT NOT NULL,
    -- Who did it (their display name, kept as it was).
    actor TEXT NOT NULL,
    -- The start of the comment or note that came with it, or the whole
    -- announcement.
    body TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    read_at TEXT,
    -- Whether it may be e-mailed: only when asked for.
    email INTEGER NOT NULL DEFAULT 0 CHECK (email IN (0, 1)),
    -- When it was e-mailed, or passed over for e-mail.
    emailed_at TEXT
);
INSERT INTO notification_new
    (id, user_id, request_id, kind, actor, body, created_at, read_at, email, emailed_at)
    SELECT id, user_id, request_id, kind, actor, body, created_at, read_at, 1, emailed_at
    FROM notification;
DROP TABLE notification;
ALTER TABLE notification_new RENAME TO notification;
CREATE INDEX notification_user ON notification (user_id, id);
CREATE INDEX notification_unsent ON notification (id) WHERE email = 1 AND emailed_at IS NULL;
