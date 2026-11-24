-- Users. Until accounts exist (milestone 3) everything belongs to user 1.
CREATE TABLE user (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    git_name TEXT,
    git_email TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
INSERT INTO user (id, name, display_name) VALUES (1, 'local', 'Local user');

-- A private copy of one file, started from a git commit (or new).
CREATE TABLE copy (
    -- AUTOINCREMENT so a discarded copy's id (and links to it) is never reused.
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES user (id),
    path TEXT NOT NULL,
    -- The commit the copy was started from; NULL for a new file.
    origin_commit TEXT,
    state TEXT NOT NULL DEFAULT 'open'
        CHECK (state IN ('open', 'in_review', 'committed')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
-- One unfinished copy per user and file.
CREATE UNIQUE INDEX copy_open_per_owner_path
    ON copy (owner_id, path) WHERE state != 'committed';

-- Saved versions of a copy. The highest number is the current version;
-- restoring an old version adds a new one with the old content.
CREATE TABLE copy_version (
    id INTEGER PRIMARY KEY,
    copy_id INTEGER NOT NULL REFERENCES copy (id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    blob_sha256 TEXT NOT NULL,
    size INTEGER NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    UNIQUE (copy_id, number)
);
