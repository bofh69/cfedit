-- An API token for one sync profile: it may only read that profile and
-- report its status, and goes with the profile.
ALTER TABLE api_token ADD COLUMN sync_profile_id INTEGER REFERENCES sync_profile (id) ON DELETE CASCADE;
