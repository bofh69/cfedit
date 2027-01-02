-- Finds editor objects marked as deleted, for the daily purge.
CREATE INDEX editor_object_deleted ON editor_object (deleted_at)
    WHERE deleted_at IS NOT NULL;
