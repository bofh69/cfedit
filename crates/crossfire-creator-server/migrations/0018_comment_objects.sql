-- A comment on one object of a tile: its place among the tile's objects
-- in the version commented on (0 at the bottom, in file order), and its
-- arch, so it can be named when versions move on.
ALTER TABLE review_comment ADD COLUMN object INTEGER;
ALTER TABLE review_comment ADD COLUMN arch TEXT;
