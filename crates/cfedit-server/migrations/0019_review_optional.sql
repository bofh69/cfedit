-- Path patterns where review is optional: users with `commit` on a file
-- there may commit their copy directly. Maps always need review.
CREATE TABLE review_optional (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pattern TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
