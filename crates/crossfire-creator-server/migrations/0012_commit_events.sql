-- The thread of a request also says when it was committed, or why the
-- commit failed. SQLite cannot change a CHECK constraint, so the table is
-- rebuilt.
CREATE TABLE review_comment_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL REFERENCES review_request (id) ON DELETE CASCADE,
    parent_id INTEGER REFERENCES review_comment (id) ON DELETE CASCADE,
    author_id INTEGER REFERENCES user (id) ON DELETE SET NULL,
    author TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN (
        'comment', 'submit', 'resubmit', 'approve', 'request_changes',
        'reject', 'withdraw', 'commit', 'commit_failed'
    )),
    body TEXT NOT NULL DEFAULT '',
    x INTEGER,
    y INTEGER,
    line INTEGER,
    version INTEGER,
    resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
INSERT INTO review_comment_new SELECT * FROM review_comment;
CREATE TEMP TABLE kept_seq AS
    SELECT seq FROM sqlite_sequence WHERE name = 'review_comment';
DROP TABLE review_comment;
ALTER TABLE review_comment_new RENAME TO review_comment;
DELETE FROM sqlite_sequence WHERE name = 'review_comment';
INSERT INTO sqlite_sequence (name, seq) SELECT 'review_comment', seq FROM kept_seq;
DROP TABLE kept_seq;
CREATE INDEX review_comment_request ON review_comment (request_id);
