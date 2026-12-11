-- A copy moved (renamed) to another path keeps the path it started from:
-- its origin is the file there, and committing it deletes that file.
ALTER TABLE copy ADD COLUMN moved_from TEXT;
-- As the copy's, when the file was added to the request.
ALTER TABLE request_file ADD COLUMN moved_from TEXT;
