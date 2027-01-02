-- Editor objects: random groups, shape groups, prefabs and palettes.
-- They help draw maps but never appear in map files. Each has an owner and
-- is private or shared; only the owner changes or deletes it.
CREATE TABLE editor_object (
    -- AUTOINCREMENT so a deleted object's id (and references to it from
    -- other objects) is never reused.
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES user (id),
    kind TEXT NOT NULL CHECK (kind IN ('random', 'shape', 'prefab', 'palette')),
    name TEXT NOT NULL,
    shared INTEGER NOT NULL DEFAULT 0 CHECK (shared IN (0, 1)),
    -- The definition as JSON; its shape depends on the kind and is checked
    -- by the editor.
    data TEXT NOT NULL,
    -- Bumped on every change, so two tabs cannot overwrite each other.
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX editor_object_owner ON editor_object (owner_id);
