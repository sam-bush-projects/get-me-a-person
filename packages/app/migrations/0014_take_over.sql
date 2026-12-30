-- 1: the owner's approved take-over message.
ALTER TABLE emails ADD COLUMN take_over INTEGER NOT NULL DEFAULT 0;
