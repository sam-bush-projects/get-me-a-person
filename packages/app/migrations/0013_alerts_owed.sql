-- `alert_due`: since when the owner is owed an alert. `alert_tried`: when the hourly run last tried it.
ALTER TABLE cases ADD COLUMN alert_due TEXT;
ALTER TABLE cases ADD COLUMN alert_tried TEXT;
