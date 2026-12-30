-- What the app asked the owner. `answer` is null while the question is open.
CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL,
  email_id TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX questions_open ON questions (case_id) WHERE answer IS NULL;
