-- alerted_at: when an alert about the reply was accepted. alert_failed: the last alert was not.
ALTER TABLE replies ADD COLUMN alerted_at TEXT;
ALTER TABLE cases ADD COLUMN alert_failed INTEGER NOT NULL DEFAULT 0;
