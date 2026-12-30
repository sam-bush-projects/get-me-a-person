-- Message ids for our answer's headers, the last one theirs.
ALTER TABLE replies ADD COLUMN thread TEXT NOT NULL DEFAULT '';
-- The `email_id` our email answers. Null for the first one.
ALTER TABLE emails ADD COLUMN answers TEXT;
