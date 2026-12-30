-- What companies send. `emails` stays outgoing only.
CREATE TABLE replies (
  email_id TEXT NOT NULL,
  case_id TEXT NOT NULL REFERENCES cases (id),
  from_address TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (email_id, case_id)
);
