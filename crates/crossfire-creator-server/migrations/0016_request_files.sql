-- A request proposes one or more files, each the current version of one
-- of its author's copies, committed together: one commit per repository.
-- review_request keeps the first file's path (for lists and the audit
-- log); its copy_id, origin_commit, version, blob_sha256 and commit_hash
-- are no longer used.
CREATE TABLE request_file (
    request_id INTEGER NOT NULL REFERENCES review_request (id) ON DELETE CASCADE,
    -- The order the files are shown and committed in.
    position INTEGER NOT NULL,
    -- NULL once the copy is gone (after the commit, or discarded once the
    -- request was closed).
    copy_id INTEGER REFERENCES copy (id) ON DELETE SET NULL,
    path TEXT NOT NULL,
    -- As review_request's were: the copy's origin when the file was added,
    -- and the version (and content) as of the request's last change.
    origin_commit TEXT,
    version INTEGER,
    blob_sha256 TEXT,
    -- The commit that brought this file into git, once it did.
    commit_hash TEXT,
    -- 1 while the request is open: a copy is in one open request at most.
    open INTEGER NOT NULL DEFAULT 1 CHECK (open IN (0, 1)),
    PRIMARY KEY (request_id, position),
    UNIQUE (request_id, path)
);
CREATE UNIQUE INDEX request_file_open_copy ON request_file (copy_id) WHERE open = 1;

INSERT INTO request_file (request_id, position, copy_id, path, origin_commit, version,
                          blob_sha256, commit_hash, open)
SELECT id, 0, copy_id, path, origin_commit, version, blob_sha256, commit_hash,
       state IN ('submitted', 'changes_requested', 'approved')
FROM review_request;

DROP INDEX review_request_open_per_copy;
UPDATE review_request SET copy_id = NULL;

-- The file a comment on a tile or a line is about.
ALTER TABLE review_comment ADD COLUMN path TEXT;
UPDATE review_comment
SET path = (SELECT r.path FROM review_request r WHERE r.id = review_comment.request_id)
WHERE x IS NOT NULL OR line IS NOT NULL;
