-- Deleting an editor object only marks it, so the deletion can be undone
-- and the object comes back with its id (groups, shape interiors and
-- examples refer to objects by id). Marked objects are purged after a day.
ALTER TABLE editor_object ADD COLUMN deleted_at TEXT;
