-- API tokens for sync agents and scripts. A token acts for its user, but
-- only within its scope: what it allows and the user's own rights must
-- both allow an action. Only the token's SHA-256 is stored; the token is
-- shown once, when it is made.
CREATE TABLE api_token (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    -- JSON: [{"pattern": "maps/**", "permissions": ["read"]}, ...]
    scope TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    -- NULL: until revoked.
    expires_at TEXT,
    last_used_at TEXT
);
CREATE INDEX api_token_user ON api_token (user_id);
