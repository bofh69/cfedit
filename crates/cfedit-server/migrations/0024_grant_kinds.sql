-- The kinds of file a rule covers (map arch face treasure dialogue quest
-- scene licence image text), space-separated in that order. Empty: every kind.
ALTER TABLE access_grant ADD COLUMN kinds TEXT NOT NULL DEFAULT '';
ALTER TABLE role_rule ADD COLUMN kinds TEXT NOT NULL DEFAULT '';
