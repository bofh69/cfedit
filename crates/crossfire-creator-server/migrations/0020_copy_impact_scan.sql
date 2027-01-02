-- The arch impact check of copies not in a request (before a direct
-- commit): what was found, kept per set of copies (`1,4`) until they or a
-- repository move. Rows not used for a week are deleted.
CREATE TABLE copy_impact_scan (
    copies TEXT PRIMARY KEY,
    key TEXT NOT NULL,
    scan TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
