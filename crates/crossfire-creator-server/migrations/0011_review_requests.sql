-- Review requests: a proposal to commit a private copy's current version
-- to its path. One approval from someone other than the author is enough.
CREATE TABLE review_request (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- NULL once the copy is gone (after the commit, or discarded once the
    -- request was closed).
    copy_id INTEGER REFERENCES copy (id) ON DELETE SET NULL,
    author_id INTEGER REFERENCES user (id) ON DELETE SET NULL,
    -- Kept so the request still reads well after the user is deleted.
    author TEXT NOT NULL,
    path TEXT NOT NULL,
    -- The copy's origin when the request was opened; NULL for a new file.
    -- The live copy's origin wins while the copy exists (it moves when the
    -- author brings in changes from git).
    origin_commit TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'submitted' CHECK (state IN (
        'submitted', 'changes_requested', 'approved',
        'committed', 'rejected', 'withdrawn'
    )),
    -- The copy version as of the request's last change (submitted,
    -- approved, …) and its content. Once approved, the commit takes
    -- exactly this; once the copy is gone, it is what the request shows.
    version INTEGER,
    blob_sha256 TEXT,
    -- Who approved, requested changes or rejected last.
    reviewer_id INTEGER REFERENCES user (id) ON DELETE SET NULL,
    reviewer TEXT,
    -- The commit made for the request, once it is committed.
    commit_hash TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
-- One open request per copy.
CREATE UNIQUE INDEX review_request_open_per_copy ON review_request (copy_id)
    WHERE state IN ('submitted', 'changes_requested', 'approved');
CREATE INDEX review_request_state ON review_request (state, updated_at);
CREATE INDEX review_request_author ON review_request (author_id);

-- The request's thread: comments, and what happened to the request
-- (submitted, approved, changes requested, …) in the order it happened.
CREATE TABLE review_comment (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL REFERENCES review_request (id) ON DELETE CASCADE,
    -- A reply to this comment.
    parent_id INTEGER REFERENCES review_comment (id) ON DELETE CASCADE,
    author_id INTEGER REFERENCES user (id) ON DELETE SET NULL,
    author TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN (
        'comment', 'submit', 'resubmit', 'approve', 'request_changes',
        'reject', 'withdraw'
    )),
    body TEXT NOT NULL DEFAULT '',
    -- What a comment is about: a tile (x, y), a line of the text, or,
    -- with neither, the whole request.
    x INTEGER,
    y INTEGER,
    line INTEGER,
    -- The copy version it was written about.
    version INTEGER,
    resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX review_comment_request ON review_comment (request_id);
