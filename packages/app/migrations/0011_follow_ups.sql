-- Follow-ups after silence. `site` is for links in alerts sent by the hourly run, which has no request.
ALTER TABLE emails ADD COLUMN follow_up INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cases ADD COLUMN waiting_since TEXT;
ALTER TABLE cases ADD COLUMN site TEXT NOT NULL DEFAULT '';
