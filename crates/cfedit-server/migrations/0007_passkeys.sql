-- Passkeys (WebAuthn) as another way to sign in.

-- The WebAuthn user handle: a random UUID given to a user when they
-- register their first passkey. Authenticators return it at a passkey
-- sign-in, which is how the server finds the user without a name.
ALTER TABLE user ADD COLUMN webauthn_id TEXT;
CREATE UNIQUE INDEX user_webauthn_id ON user (webauthn_id);

-- A user's registered passkeys. `data` is webauthn-rs's serialised
-- `Passkey`: the public key, algorithm and sign count; `sign_count` is a
-- copy of the count for people reading the database.
CREATE TABLE passkey (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
    -- base64url, without padding, as the browser reports it.
    credential_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    data TEXT NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    last_used_at TEXT
);
CREATE INDEX passkey_user ON passkey (user_id);

-- When the session last proved who it is (sign-in, or the password typed
-- again). Adding or removing a passkey and removing the password need this
-- to be recent.
ALTER TABLE session ADD COLUMN authenticated_at TEXT;
UPDATE session SET authenticated_at = created_at;
