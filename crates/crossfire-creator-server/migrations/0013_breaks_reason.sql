-- Why the reviewer approved a change to an arch file although it removes
-- arches that files still use (the arch impact check's breaks). It goes
-- into the commit message.
ALTER TABLE review_request ADD COLUMN breaks_reason TEXT;
