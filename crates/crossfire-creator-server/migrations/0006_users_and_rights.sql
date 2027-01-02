-- Users and rights (milestone 5): accounts, sessions, groups, roles,
-- grants and the audit log.

-- Local accounts. A user without a password cannot sign in until they
-- follow a one-time setup link (an invitation or a password reset).
ALTER TABLE user ADD COLUMN password_hash TEXT;
ALTER TABLE user ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0
    CHECK (is_admin IN (0, 1));
ALTER TABLE user ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0
    CHECK (disabled IN (0, 1));
-- SHA-256 of the one-time setup token, and when it stops working.
ALTER TABLE user ADD COLUMN setup_token_hash TEXT;
ALTER TABLE user ADD COLUMN setup_expires_at TEXT;
-- The built-in user that owned everything before accounts existed becomes
-- the first administrator; the server prints a setup link for it.
UPDATE user SET is_admin = 1 WHERE id = 1;
-- Sign-in ignores case, so names must differ in more than case.
CREATE UNIQUE INDEX user_name_nocase ON user (name COLLATE NOCASE);

-- Signed-in browsers. The cookie holds a random token; only its SHA-256
-- is stored. `csrf` must come back in a header on every change.
CREATE TABLE session (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
    csrf TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    expires_at TEXT NOT NULL
);
CREATE INDEX session_user ON session (user_id);

-- Groups of users. `everyone` is built in: every user is in it without
-- being listed in group_member.
CREATE TABLE user_group (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    builtin INTEGER NOT NULL DEFAULT 0 CHECK (builtin IN (0, 1))
);
INSERT INTO user_group (id, name, description, builtin)
    VALUES (1, 'everyone', 'Every user', 1);

CREATE TABLE group_member (
    group_id INTEGER NOT NULL REFERENCES user_group (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_member_user ON group_member (user_id);

-- A grant gives (or denies) permissions on a path pattern to one user or
-- one group. Grants with a role_id belong to that role and reach whoever
-- the role is assigned to; the others are direct grants.
CREATE TABLE role (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE role_rule (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role_id INTEGER NOT NULL REFERENCES role (id) ON DELETE CASCADE,
    pattern TEXT NOT NULL,
    -- Space-separated: read edit submit review commit grant.
    permissions TEXT NOT NULL,
    effect TEXT NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow', 'deny'))
);
CREATE INDEX role_rule_role ON role_rule (role_id);

CREATE TABLE role_assignment (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role_id INTEGER NOT NULL REFERENCES role (id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES user (id) ON DELETE CASCADE,
    group_id INTEGER REFERENCES user_group (id) ON DELETE CASCADE,
    CHECK ((user_id IS NULL) != (group_id IS NULL))
);
CREATE UNIQUE INDEX role_assignment_unique
    ON role_assignment (role_id, ifnull(user_id, 0), ifnull(group_id, 0));

CREATE TABLE access_grant (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES user (id) ON DELETE CASCADE,
    group_id INTEGER REFERENCES user_group (id) ON DELETE CASCADE,
    pattern TEXT NOT NULL,
    permissions TEXT NOT NULL,
    effect TEXT NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow', 'deny')),
    created_by INTEGER REFERENCES user (id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    CHECK ((user_id IS NULL) != (group_id IS NULL))
);

-- The default roles from the design.
INSERT INTO role (id, name, description) VALUES
    (1, 'Viewer', 'Read maps, arches and help'),
    (2, 'Builder', 'Viewer, and edit and submit maps and arches'),
    (3, 'Reviewer', 'Builder, and review maps'),
    (4, 'Arch maintainer', 'Builder, and review and commit arches'),
    (5, 'Server operator', 'Read, edit and commit chosen server text files');
INSERT INTO role_rule (role_id, pattern, permissions) VALUES
    (1, 'maps/**', 'read'),
    (1, 'arch/**', 'read'),
    (1, 'lib/help/**', 'read'),
    (2, 'maps/**', 'read edit submit'),
    (2, 'arch/**', 'read edit submit'),
    (2, 'lib/help/**', 'read'),
    (3, 'maps/**', 'read edit submit review'),
    (3, 'arch/**', 'read edit submit'),
    (3, 'lib/help/**', 'read'),
    (4, 'maps/**', 'read edit submit'),
    (4, 'arch/**', 'read edit submit review commit'),
    (4, 'lib/help/**', 'read'),
    (5, 'lib/config/motd', 'read edit commit'),
    (5, 'lib/config/news', 'read edit commit'),
    (5, 'lib/config/rules', 'read edit commit'),
    (5, 'lib/config/settings', 'read');
-- Every user starts as a builder, as in the design's example.
INSERT INTO role_assignment (role_id, group_id) VALUES (2, 1);

-- The audit log: sign-ins, account, group, role and grant changes, and
-- copies started and discarded. Rows are never changed; the actor's name
-- is kept so the log still reads well after a user is deleted.
CREATE TABLE event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    actor_id INTEGER,
    actor TEXT,
    type TEXT NOT NULL,
    path TEXT,
    payload TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX event_at ON event (at);
CREATE INDEX event_path ON event (path) WHERE path IS NOT NULL;
CREATE INDEX event_actor ON event (actor_id);
