-- When the handling of a reply last started: one left unfinished is picked up by the hourly run.
ALTER TABLE replies ADD COLUMN handling_since TEXT NOT NULL DEFAULT '';
