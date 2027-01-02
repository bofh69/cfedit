-- Content types and examples are editor objects too. SQLite cannot change
-- a CHECK constraint, so the table is rebuilt.
CREATE TABLE editor_object_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES user (id),
    kind TEXT NOT NULL CHECK (
        kind IN ('random', 'shape', 'prefab', 'palette', 'content', 'example')
    ),
    name TEXT NOT NULL,
    shared INTEGER NOT NULL DEFAULT 0 CHECK (shared IN (0, 1)),
    data TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
INSERT INTO editor_object_new SELECT * FROM editor_object;
-- Keep the id counter, so deleted objects' ids are still never reused.
CREATE TEMP TABLE kept_seq AS
    SELECT seq FROM sqlite_sequence WHERE name = 'editor_object';
DROP TABLE editor_object;
ALTER TABLE editor_object_new RENAME TO editor_object;
DELETE FROM sqlite_sequence WHERE name = 'editor_object';
INSERT INTO sqlite_sequence (name, seq) SELECT 'editor_object', seq FROM kept_seq;
DROP TABLE kept_seq;
CREATE INDEX editor_object_owner ON editor_object (owner_id);

-- The content-type overlay painted on a copy: editor data that is never
-- written to the map file and goes away with the copy.
CREATE TABLE copy_overlay (
    copy_id INTEGER PRIMARY KEY REFERENCES copy (id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
