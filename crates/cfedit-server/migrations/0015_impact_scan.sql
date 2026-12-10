-- The arch impact check of a request so far: what it found and where it
-- stopped, so it goes on from there after a reload. `key` names what it
-- read (the proposed version and the repositories' heads); a scan with
-- another key starts over.
CREATE TABLE impact_scan (
    request_id INTEGER PRIMARY KEY REFERENCES review_request (id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    scan TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
