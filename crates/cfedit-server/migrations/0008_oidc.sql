-- OpenID Connect: accounts at an identity provider (Keycloak, Google,
-- GitLab, ...) linked to cfedit users, as another way to sign in.

-- One linked account: the provider's issuer and its subject (the stable
-- user id the provider gives) identify it. `provider` is the id from the
-- configuration it was linked through, for showing; `email` is the
-- address the provider last reported, for people to recognise it.
CREATE TABLE oidc_identity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    email TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    last_used_at TEXT,
    UNIQUE (issuer, subject)
);
CREATE INDEX oidc_identity_user ON oidc_identity (user_id);
