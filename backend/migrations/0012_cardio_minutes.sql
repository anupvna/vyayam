-- Cardio target as a number you choose: minutes a week. NULL = from the goal (via
-- cardio_level, which stays for older accounts and the "auto" choice).
ALTER TABLE profiles
    ADD COLUMN cardio_minutes smallint CHECK (cardio_minutes BETWEEN 0 AND 1200);
