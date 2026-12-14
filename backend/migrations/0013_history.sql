-- The plan follows what you actually trained.
--
-- A day you trained is history: its session is written down the first time you log a
-- set, and from then on it never changes, whatever you do to the rest of the week. The
-- next session is simply the next one of your split that you haven't done yet.
CREATE TABLE trained_sessions (
    user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day          date NOT NULL,
    session_key  text NOT NULL,
    session_name text NOT NULL,
    focus        text[] NOT NULL DEFAULT '{}',
    -- The exercises planned for that day when you started, so the day reads the same
    -- later. Your own edits for the day are stored separately and applied on top.
    exercises    jsonb NOT NULL DEFAULT '[]',
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, day)
);

-- Sets per exercise, when you want the same number everywhere. NULL = the plan decides.
ALTER TABLE profiles
    ADD COLUMN sets_per_exercise smallint CHECK (sets_per_exercise BETWEEN 1 AND 6);
