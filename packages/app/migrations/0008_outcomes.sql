-- authenticated: the mail server's sender check passed. outcome: what became of a `bot` email.
ALTER TABLE replies ADD COLUMN authenticated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE replies ADD COLUMN outcome TEXT;
