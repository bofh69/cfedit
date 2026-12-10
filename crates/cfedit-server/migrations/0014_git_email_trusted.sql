-- Whether an administrator set the user's git e-mail (or it came verified
-- from a sign-in provider). Only such an address links a first sign-in
-- with a provider to the user: one users set themselves could be anyone's.
ALTER TABLE user ADD COLUMN git_email_trusted INTEGER NOT NULL DEFAULT 1;
