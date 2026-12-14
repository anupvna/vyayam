# How the planner works

The planner is the deterministic engine at the core of Vyayam. It lives in
`backend/app/engine/` as pure functions: no database, no clock, no randomness. The
same inputs always produce the same plan, which is what makes it testable and what
lets it act as the safety check for the AI coach.

## Inputs

- **Profile**: experience, goal, training days, session length, injured areas
- **Active gym**: the equipment available
- **Preferences**: favourite and hidden exercises, exercises per session, sets per
  exercise, favourites share
- **Split**: a cycle of sessions (ready-made, edited, or your own)
- **History**: the days you trained, and which session each was
- **Day changes**: skips and swaps for today or later

## History never changes

A day you trained is history. The first time you log a set on a day, its session
(name, muscles and planned exercises) is written down (`trained_sessions`). From then
on that day reads the same, whatever you change later: swapping or skipping another
day, changing preferences, even changing your split. Only that day's own exercise
edits (swap, remove, add) apply on top of it. Undo every set and the day is open
again.

Days trained before sessions were written down are matched once to the session of
your split that best fits the muscles you trained, and saved.

## The cycle

A split is a cycle of sessions done **in order**, one per training day:

- The next session is the first one you haven't done in the current round. Once
  every session is done, a new round starts.
- **Miss a day**, and that session simply waits for your next training day.
- **Skip a day** (on purpose), and the same: it waits. Nothing is ever crammed into a
  day, and rest days stay rest days.
- **Swap a day** to another session of your split, and that session counts as done;
  the one you were due still comes next.
- **Train on a rest day** by picking a session for it.
- If the next session's big muscles were trained hard yesterday and another session
  still owed this round doesn't clash, that one goes first.

A split with more sessions than training days (an eight-day "chest, back, legs,
shoulders, biceps, triceps, abs, calves" rotation) works the same way: one session
per training day, in order, round after round.

## Splits and slots

A session template is a list of **slots**, not exercises. A slot says "a horizontal
push, main lift, 3 sets". For each slot the planner picks the best exercise the user
can actually do:

1. Hard filters: has the equipment, doesn't load an injured area, not hidden, not
   already in this session.
2. Ranking: preferred movement pattern, same kind (main lift vs accessory),
   favourites, loading quality (weights > bands > bodyweight), difficulty closest to
   the user's experience, then name (so it's deterministic).

So one split works in a commercial gym, a home gym or a hotel room.

Ready-made splits: full body, upper/lower, push/pull/legs, upper/lower + PPL, PHUL,
body-part ("bro") split, chest+triceps / back+biceps / legs+shoulders, Arnold, and
torso/limbs. Any of them can be edited into your own: rename and reorder days, add
muscles to a day ("abs on push day": one accessory per added muscle, after the
session's own exercises), add days built from the muscles you pick, or remove days.
Up to 10 days.

## Prescriptions

| | Reps | Rest | Effort |
|---|---|---|---|
| Main lift, strength goal or power day | 3 to 5 | 3 min | |
| Main lift otherwise | 6 to 10 | 2.5 min | Reps in reserve (RIR): beginner 3, intermediate 2, advanced 1 |
| Accessory | 10 to 15 | 1.5 min | |

**Deload**: every 6th week for beginners and every 5th for others, counted from when
the split started, or a week where recent check-ins show you're run down. Sets are
halved and effort is eased.

No single session gives one muscle more than 10 hard sets. Weekly sets per muscle
(1 per set for primary muscles, 0.5 for secondary) are shown on the Progress tab
against targets for your experience.

## Recovery and rest

- **No muscle is trained hard two days in a row in a planned session.** The cycle
  avoids it where it can; where it can't (back-to-back full-body days), those
  exercises are made *light*: at most 2 sets, 4 reps in reserve.
- **A session you picked yourself is left as you picked it.** If it repeats
  yesterday's muscles, you get a note to go easier, not a shorter workout.
- **At least one full rest day** a week (training days are capped at 6).
- **Consecutive training days** are capped at 4 for beginners and 6 for everyone
  else. Extra days in a row become rest days, with a note explaining why.

## Time

Session time is estimated as a 5-minute warm-up plus, per set, 40 seconds of work and
the prescribed rest.

- **Fitting your session length**: accessories are cut from the end, first down to 2
  sets and then removed; main lifts are kept and only lose sets if there's still no
  time.
- **If you chose the number of exercises**, every one of them stays: only sets are
  cut, down to 2 each, and the session may run a little over.
- **"I have 35 minutes" today**: the same trimming, for today only.

## Personal choices

Optional settings on Training setup. Left alone, the plan is what the split designs.

- **Exercises per session (3 to 10).** Fewer drops accessories from the end, then main
  lifts, so the heaviest work stays. More adds accessories for the session's muscles.
- **Sets per exercise (1 to 6).** The same number for every exercise.
- **Favourites or something new.** A share of each session (for example 3 of 5) comes
  from your favourites; the other slots deliberately pick something else. Those change
  every 4 weeks (`ROTATE_EVERY_WEEKS`): long enough to progress on them, short enough
  for variety. With "Always", a favourite wins any slot it fits.

Library exercises added with `planned: false` (cables, single-purpose machines) are
never picked by default: you can swap them in, favourite them, and the "something
new" slots can pick them, but they never replace an exercise someone is already
progressing on.

Your own exercises (added when something isn't in the library) are never planned on
their own; they're for logging, swapping in and tracking.

## How it's tested

`check_days()` encodes every rule above and returns any violations. Property-based
tests (Hypothesis) generate random people, gyms, injuries, favourites, hidden lists,
preferences, ready-made, edited and custom splits (up to 10 days), training history,
skips, swaps and freestyle sessions, plan three weeks around a random "today", and
assert that:

- `check_days()` returns nothing for the planned days;
- every day before today shows exactly what was trained, or nothing;
- skipping or swapping today never changes any earlier day;
- the same inputs always give the same plan.

Every CI run checks 3,600 generated schedules (3,000 in the main rule check, 300 each
for determinism and for today never changing the past). For a thorough run:

```bash
cd backend
PLANNER_EXAMPLES=25000 pytest tests/test_planner.py -k no_generated --hypothesis-show-statistics
```
