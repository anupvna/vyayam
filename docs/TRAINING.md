# Logging, progression, readiness and safety

## Safety layer (runs first, can't be overridden)

| Check-in input | What happens |
|---|---|
| Any red flag: chest pain or pressure, dizziness or fainting, unusual shortness of breath, sharp joint pain, numbness or tingling | **No workout.** "Stop" screen: call emergency services for chest pain, fainting or trouble breathing; otherwise see a doctor before training again. |
| Pain in a body area | Exercises that load that area are removed for today. Advice to rest it and see a doctor or physiotherapist if it lasts or worsens. |
| Pain in the same area on 3+ check-ins within 14 days | Stronger message: get it checked by a qualified professional before training it again. |

Rules are in `backend/app/engine/readiness.py`. A property test checks every
combination of inputs: any red flag always stops training, and no red flag never
does.

## Readiness

Score from 0 to 100: sleep 35%, energy 35%, stress 20%, soreness 10%.

| Score | Verdict | Effect on today |
|---|---|---|
| 60+ | Normal | As planned |
| 35 to 59 | Lighter | One set fewer per exercise, one more rep in reserve |
| Below 35 | Rest suggested | "Rest today" or "Do the easy version" (every exercise light) |

Sore areas keep the matching muscles light today. If 3 or more check-ins in the
last 10 days average below 45, the current week becomes a deload.

## Double progression, as a hint

Nothing goes up by itself: every set is pre-filled with exactly what you did in that
set last time. Double progression decides when to say "Ready to go up? Try 55 kg":

1. Keep the weight and add reps until every set reaches the top of the rep range.
2. Then add weight and go back to the bottom of the range.
3. Miss the bottom of the range two sessions in a row at the same weight, and the
   suggestion drops the weight about 10%.

| Increments | Metric | Imperial |
|---|---|---|
| Barbell / machine, lower body | +5 kg | +10 lb |
| Barbell / machine, upper body | +2.5 kg | +5 lb |
| Dumbbells and kettlebells | +2 kg | +5 lb |
| Bodyweight and bands | add reps, then a harder variation | |

Weights are rounded to loadable plates (2.5 kg or 5 lb steps). They're stored in
kg at full precision, so 135 lb always comes back as 135 lb.

## On the workout screen

- **A set table per exercise:** Set, Last time, weight, reps. Each row is filled with
  last time's same set (set 1 from set 1, set 2 from set 2), so a pyramid like 40, 45,
  50 is ready as it was. A set beyond last time's repeats the one above.
- **Tick ✓ to log a set.** A logged set shows a pencil: tap it to fix the weight or
  reps, or ✕ to delete it. Fixes made offline wait and sync like everything else.
- **Choose today's sets.** ✕ on the last row drops a set for today; **+ Add set** adds
  one (up to 6, or the plan's number if that's higher). The choice is kept on the
  device for that day.
- **Clear weight labels.** Dumbbell weights are per dumbbell ("30 kg each"). Barbell
  weights include the bar, so 0 isn't accepted there (a standard bar is 20 kg / 45 lb).
  For bodyweight exercises the box is for added weight; leave it blank for bodyweight.
- Reps in reserve isn't asked after each set any more (testers found it confusing). The
  plan still says how hard to push ("stop 2 reps before failure").

## Changing today's workout

- **Swap** (on an exercise, or in **Edit**) offers only exercises for the same muscles,
  all of them: what your gym has first (same movement, then loaded before bodyweight,
  then favourites), then ones that need gear not marked at your gym. Other muscles are
  one tap away; search stays inside the chosen muscles. The replacement keeps the
  planned sets, reps and rest.
- **Edit** (above the list) edits the whole day in one place: **Swap** or **Remove** per
  exercise, **+ Add an exercise** (12 at most per day), and **Back to the plan**.
- **Do a different session** picks another session of your split, or muscles you
  choose; it counts as done, so the session you were due comes next time. On a rest
  day, **Train today anyway** does the same.
- Exercises with sets already logged can't be swapped or removed (undo the sets first),
  exercises that load an area you marked as injured can't be swapped in, and past days
  can't be changed. Once a set is logged, the day's session is fixed (see
  [PLANNER.md](PLANNER.md#history-never-changes)); its exercises can still be edited.
- **Your own exercises:** a name, the main muscle and what it's done with (cable,
  machine, dumbbells, barbell, bodyweight, other). That sets the weight label and the
  plate increments. They're private to you and can be deleted until you've logged them.

## Time at the gym

Check in when you arrive and check out when you leave; Today shows the time so far, then
the total. Times come from the phone, so a tap made with no signal keeps its moment and
syncs later. After 2 hours the timer stops counting and asks whether you forgot to check
out, with the times to fix; the times can be edited any time after, too. A visit is at
most 4 hours.

## Cardio

The cardio tile on Today logs what you did (treadmill, bike, a walk, a mat workout…),
the minutes, and the calories from the machine if you have them (otherwise an estimate
is saved). The optional cool-down suggests minutes you can change before logging.

## e1RM and PRs

Estimated one-rep max uses the Epley formula: `weight × (1 + reps / 30)`, used only
for sets of 1 to 12 reps, where it's reasonably accurate. A set is a PR when its e1RM
beats every earlier set of that exercise. The very first set isn't a PR.

## Logging and duplicate-proof sync

Every set gets a UUID generated on the phone before it's sent. The server inserts
with `ON CONFLICT (id) DO NOTHING`, so retrying the same set (bad gym Wi-Fi, a double
tap, an offline queue replaying) never creates a duplicate. A set id that belongs to
another user is refused with 409, without revealing anything about that set. This is
the foundation for the offline sync in Step 8.
