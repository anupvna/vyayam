-- Changes from testing: edit today's workout, your own exercises, gym time, and
-- personalised plans.

-- Plan preferences. NULL = let the planner decide (the template's exercises; favourites
-- always win their slot).
ALTER TABLE profiles
    ADD COLUMN exercises_per_session smallint CHECK (exercises_per_session BETWEEN 3 AND 10),
    -- Share of each session drawn from favourites, in percent (60 = 3 of 5). The rest
    -- rotates through other exercises every few weeks, for variety.
    ADD COLUMN favorite_share smallint CHECK (favorite_share BETWEEN 0 AND 100);

-- Exercises you add yourself when something isn't in the library. The id is made by the
-- server ("c_" + random), so it can't collide with library ids.
CREATE TABLE custom_exercises (
    id         text PRIMARY KEY CHECK (id ~ '^c_[0-9a-f]{12}$'),
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 40),
    muscle     text NOT NULL,
    equipment  text NOT NULL
               CHECK (equipment IN ('barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'other')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX custom_exercises_name_idx ON custom_exercises (user_id, lower(name));

-- Changes to one day's exercises, in order: [{"op": "replace", "exercise_id": "barbell_row",
-- "with": "seated_cable_row"}, {"op": "remove", "exercise_id": ...}, {"op": "add", ...}].
CREATE TABLE day_exercise_changes (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day     date NOT NULL,
    changes jsonb NOT NULL DEFAULT '[]',
    PRIMARY KEY (user_id, day)
);

-- Time at the gym: tap in when you arrive, out when you leave. One visit per day.
CREATE TABLE gym_visits (
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day        date NOT NULL,
    started_at timestamptz NOT NULL,
    ended_at   timestamptz CHECK (ended_at > started_at),
    PRIMARY KEY (user_id, day)
);
