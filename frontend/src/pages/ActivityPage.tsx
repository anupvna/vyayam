// Activity: a calendar of what you trained (an emoji per session, a runner for cardio),
// tap a day to see everything you did, and your next sessions below. Plan choices live
// on Training setup, one tap away.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router";

import { ApiError, api } from "../api";
import { formatDuration } from "../components/GymTimer";
import { TabBar } from "../components/TabBar";
import { CARDIO_EMOJI, sessionEmoji } from "../emoji";
import { lastCell } from "../logging";
import { localISO, parseISO } from "../plan";
import type { Catalog, HistoryDay, HistoryDetail, PlanDay, Profile, UnitSystem } from "../types";

const WEEK_HEAD = ["M", "T", "W", "T", "F", "S", "S"];

/** "2026-12" for a date. */
const monthOf = (iso: string) => iso.slice(0, 7);

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** The calendar's cells: blanks before the 1st (weeks start on Monday), then each day. */
export function monthCells(month: string): (string | null)[] {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const count = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= count; d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
  return cells;
}

const dayLabel = (iso: string) => parseISO(iso).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const shortLabel = (iso: string) => parseISO(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export function ActivityPage() {
  const today = localISO();
  const [month, setMonth] = useState(monthOf(today));
  const [days, setDays] = useState<HistoryDay[] | null>(null);
  const [upcoming, setUpcoming] = useState<PlanDay[]>([]);
  const [base, setBase] = useState<{ profile: Profile; catalog: Catalog } | null>(null);
  const [missing, setMissing] = useState<"profile" | "split" | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null); // a day shown in full
  const [expanded, setExpanded] = useState<string | null>(null); // an upcoming session

  useEffect(() => {
    Promise.all([api<Profile>("/profile"), api<Catalog>("/catalog")])
      .then(([profile, catalog]) => setBase({ profile, catalog }))
      .catch((err) => (err instanceof ApiError && err.status === 404 ? setMissing("profile") : setError(true)));
    api<PlanDay[]>(`/plan/upcoming?today=${today}&count=6`)
      .then(setUpcoming)
      .catch((err) => err instanceof ApiError && err.status === 404 && setMissing("split"));
  }, [today]);

  const loadMonth = useCallback(async () => {
    setDays(null);
    try {
      setDays(await api<HistoryDay[]>(`/history/month?month=${month}`));
    } catch {
      setDays([]);
    }
  }, [month]);

  useEffect(() => {
    void loadMonth();
  }, [loadMonth]);

  const byDate = useMemo(() => new Map((days ?? []).map((d) => [d.date, d])), [days]);
  const planned = useMemo(() => new Map(upcoming.filter((d) => d.status === "planned").map((d) => [d.date, d])), [upcoming]);

  if (missing === "profile") return <Navigate to="/onboarding" replace />;
  if (missing === "split") return <Navigate to="/setup" replace />;
  if (error) return <div className="splash">Couldn't load. Check your connection and refresh.</div>;

  const muscleName = (id: string) => base?.catalog.muscles.find((m) => m.id === id)?.name ?? id;
  const sessions = (days ?? []).filter((d) => d.sets > 0);
  const totals = {
    sessions: sessions.length,
    sets: sessions.reduce((n, d) => n + d.sets, 0),
    cardio: (days ?? []).reduce((n, d) => n + d.cardio_minutes, 0),
    gym: (days ?? []).reduce((n, d) => n + (d.gym_minutes ?? 0), 0),
  };
  const title = parseISO(`${month}-01`).toLocaleDateString("en-US", { month: "long", year: "numeric" });

  return (
    <>
      <main className="page activity">
        <header className="page-head">
          <div>
            <h1>Activity</h1>
          </div>
          <Link to="/setup" className="pill-btn">
            Training setup
          </Link>
        </header>

        <section className="card mcalendar-card">
          <div className="mcal-head">
            <button type="button" className="text-btn" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
              ‹
            </button>
            <h2>{title}</h2>
            <button
              type="button"
              className="text-btn"
              aria-label="Next month"
              disabled={month >= monthOf(today)}
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              ›
            </button>
          </div>
          <div className="mcal-grid" role="grid" aria-label={title}>
            {WEEK_HEAD.map((d, i) => (
              <span key={i} className="mcal-dow" aria-hidden="true">
                {d}
              </span>
            ))}
            {monthCells(month).map((iso, i) => {
              if (!iso) return <span key={`b${i}`} />;
              const h = byDate.get(iso);
              const p = planned.get(iso);
              const emoji = h
                ? h.sets > 0
                  ? sessionEmoji(h.session_name, h.focus)
                  : h.cardio_minutes > 0
                    ? CARDIO_EMOJI
                    : "⏱️"
                : p
                  ? sessionEmoji(p.session_name, p.focus)
                  : "";
              const label = h
                ? `${dayLabel(iso)}: ${h.session_name ?? (h.cardio_minutes ? "cardio" : "at the gym")}`
                : p
                  ? `${dayLabel(iso)}: ${p.session_name} planned`
                  : dayLabel(iso);
              return (
                <button
                  key={iso}
                  type="button"
                  className={`mcal-day ${h ? "did" : ""} ${p && !h ? "plan" : ""} ${iso === today ? "today" : ""}`}
                  aria-label={label}
                  disabled={!h && !p && iso > today}
                  onClick={() => setOpen(iso)}
                >
                  <span className="mcal-num">{Number(iso.slice(8))}</span>
                  <span className="mcal-emoji" aria-hidden="true">
                    {emoji}
                  </span>
                </button>
              );
            })}
          </div>
          {days && (
            <p className="muted small mcal-totals">
              {totals.sessions === 0 && totals.cardio === 0
                ? "Nothing logged this month yet."
                : [
                    `${totals.sessions} session${totals.sessions === 1 ? "" : "s"}`,
                    `${totals.sets} sets`,
                    totals.cardio ? `${formatDuration(totals.cardio)} cardio` : null,
                    totals.gym ? `${formatDuration(totals.gym)} at the gym` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
          )}
        </section>

        <section className="card">
          <h2>Next sessions</h2>
          {upcoming.length === 0 && <p className="muted small">No sessions planned. Check your training days in Training setup.</p>}
          <ul className="next-list">
            {upcoming.map((d) => {
              const isOpen = expanded === d.date;
              return (
                <li key={d.date}>
                  <button type="button" className="next-row" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : d.date)}>
                    <span className="emoji" aria-hidden="true">
                      {d.status === "skipped" ? "⏭️" : sessionEmoji(d.session_name, d.focus)}
                    </span>
                    <span className="next-text">
                      <b>{d.status === "skipped" ? "Skipped" : d.session_name}</b>
                      <small>
                        {d.date === today ? "Today" : shortLabel(d.date)}
                        {d.status === "planned" && ` · ${d.exercises.length} exercises · about ${d.minutes} min`}
                      </small>
                    </span>
                    {d.swapped && <small className="changed">Your pick</small>}
                  </button>
                  {isOpen && d.status === "planned" && (
                    <ol className="next-exercises">
                      {d.exercises.map((e) => (
                        <li key={e.exercise_id}>
                          <span>{e.name}</span>
                          <small>
                            {e.sets} × {e.reps[0]}–{e.reps[1]}
                          </small>
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="hint">Your split goes in order: if you miss a day, that session waits for your next one.</p>
        </section>

        {open && base && (
          <DaySheet
            day={open}
            today={today}
            planned={planned.get(open) ?? null}
            units={base.profile.unit_system}
            muscleName={muscleName}
            onClose={() => setOpen(null)}
          />
        )}
      </main>
      <TabBar />
    </>
  );
}

function DaySheet({
  day,
  today,
  planned,
  units,
  muscleName,
  onClose,
}: {
  day: string;
  today: string;
  planned: PlanDay | null;
  units: UnitSystem;
  muscleName: (id: string) => string;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api<HistoryDetail>(`/history/days/${day}`)
      .then(setDetail)
      .catch(() => setFailed(true));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [day, onClose]);

  const did = detail && (detail.sets > 0 || detail.cardio.length > 0 || detail.started_at);
  const title = did
    ? (detail.session_name ?? (detail.cardio.length ? "Cardio" : "At the gym"))
    : planned
      ? planned.session_name
      : "Nothing logged";
  const emoji = did
    ? detail.sets > 0
      ? sessionEmoji(detail.session_name, detail.focus)
      : CARDIO_EMOJI
    : planned
      ? sessionEmoji(planned.session_name, planned.focus)
      : "";

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={dayLabel(day)}>
        <div className="sheet-head">
          <div>
            <p className="muted small">{dayLabel(day)}</p>
            <h2>
              {emoji && <span aria-hidden="true">{emoji} </span>}
              {title}
            </h2>
          </div>
          <button type="button" className="link" onClick={onClose}>
            Close
          </button>
        </div>

        {!detail && !failed && <p className="muted small">Loading…</p>}
        {failed && <p className="muted small">Couldn't load this day. Check your connection.</p>}

        {did && (
          <>
            <div className="day-stats">
              {detail.sets > 0 && (
                <span>
                  <b>{detail.sets}</b>
                  <small>sets</small>
                </span>
              )}
              {detail.exercises > 0 && (
                <span>
                  <b>{detail.exercises}</b>
                  <small>exercises</small>
                </span>
              )}
              {detail.gym_minutes !== null && (
                <span>
                  <b>{formatDuration(detail.gym_minutes)}</b>
                  <small>
                    at the gym{detail.started_at && detail.ended_at ? `, ${clock(detail.started_at)}–${clock(detail.ended_at)}` : ""}
                  </small>
                </span>
              )}
              {detail.cardio_minutes > 0 && (
                <span>
                  <b>{formatDuration(detail.cardio_minutes)}</b>
                  <small>cardio</small>
                </span>
              )}
            </div>
            {detail.lifts.length > 0 && (
              <ul className="day-lifts">
                {detail.lifts.map((l) => (
                  <li key={l.exercise_id}>
                    <span>
                      <b>{l.name}</b>
                      <small>{l.primary.map(muscleName).join(", ")}</small>
                    </span>
                    <span className="day-sets">{l.sets.map((s) => lastCell(s, units)).join(", ")}</span>
                  </li>
                ))}
              </ul>
            )}
            {detail.cardio.length > 0 && (
              <ul className="day-lifts">
                {detail.cardio.map((a) => (
                  <li key={a.id}>
                    <span>
                      <b>
                        {CARDIO_EMOJI} {a.name}
                      </b>
                      <small>{a.calories_estimated ? "calories estimated" : "calories from the machine"}</small>
                    </span>
                    <span className="day-sets">
                      {formatDuration(a.minutes)} · {a.calories} kcal
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {detail && !did && planned && (
          <>
            <p className="muted small">
              Planned · {planned.exercises.length} exercises · about {planned.minutes} min
            </p>
            <ul className="day-lifts">
              {planned.exercises.map((e) => (
                <li key={e.exercise_id}>
                  <span>
                    <b>{e.name}</b>
                    <small>{e.primary.map(muscleName).join(", ")}</small>
                  </span>
                  <span className="day-sets">
                    {e.sets} × {e.reps[0]}–{e.reps[1]}
                  </span>
                </li>
              ))}
            </ul>
            {day === today && (
              <Link to="/" className="primary as-button">
                Go to today's workout
              </Link>
            )}
          </>
        )}
        {detail && !did && !planned && <p className="muted small">{day <= today ? "A rest day." : "Nothing planned."}</p>}
      </div>
    </div>
  );
}
