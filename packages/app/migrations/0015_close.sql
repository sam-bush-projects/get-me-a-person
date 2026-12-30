-- All that stays of a closed case.
CREATE TABLE closed_cases (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  result TEXT NOT NULL,
  replies INTEGER NOT NULL
);
-- Only times, so closing a case doesn't reset the send limits.
CREATE TABLE closed_sends (claimed_at TEXT NOT NULL, approved INTEGER NOT NULL);
-- Every send the limits count. `approved`: the owner approved it.
CREATE VIEW sends AS
  SELECT case_id, claimed_at, (answers IS NULL AND follow_up = 0 OR take_over = 1) AS approved
    FROM emails WHERE claimed_at IS NOT NULL
  UNION ALL SELECT NULL, claimed_at, approved FROM closed_sends;
