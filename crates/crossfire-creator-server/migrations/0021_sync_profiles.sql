-- Sync profiles: what a user's own Crossfire server should hold. The
-- include patterns, pinned commits (repository name to commit) and
-- overlays (`{"kind": "copy" | "request", "id": n}`, in order) are JSON.
-- `digest` is the last manifest's, and `generation` goes up when it
-- changes; `status` is the agent's last report.
CREATE TABLE sync_profile (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    include TEXT NOT NULL DEFAULT '["maps/**","arch/**"]',
    pins TEXT NOT NULL DEFAULT '{}',
    overlays TEXT NOT NULL DEFAULT '[]',
    generation INTEGER NOT NULL DEFAULT 0,
    digest TEXT,
    status TEXT,
    status_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (owner_id, name)
);
