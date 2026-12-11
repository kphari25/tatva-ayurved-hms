// Therapist report: sessions, daily start/end times and extra hours, worked
// out from appointments. The times recorded with the Start / End buttons are
// used when present; otherwise the booked time and duration.
import { durationOf, toMinutes } from './appointmentDuration';
import { actualTimes } from './sessionTimes';

// Time outside these hours counts as extra hours.
export const DUTY_START = 8 * 60;
export const DUTY_END = 17 * 60;

const therapistsOf = (a) => {
  if (a.therapistIds?.length) return a.therapistIds.map((id, i) => ({ id, name: a.therapistNames?.[i] }));
  return a.therapistId ? [{ id: a.therapistId, name: a.therapistName }] : [];
};

// A session counts as performed once End is pressed or it is marked completed,
// or its time has passed without being cancelled (bookings are often left as
// "scheduled"). One still running today is not counted yet.
const isPerformed = (a, session, today, nowMinutes) => {
  if (a.status === 'cancelled' || a.date > today) return false;
  if (session.finished || a.status === 'completed') return true;
  if (session.started && a.date === today) return false;
  return a.date < today || session.end <= nowMinutes;
};

// Joins overlapping or back-to-back [start, end] pairs, so a double booking
// isn't counted as twice the working time.
const mergeIntervals = (sessions) => [...sessions]
  .sort((a, b) => a.start - b.start)
  .reduce((merged, { start, end }) => {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
    return merged;
  }, []);

const overlap = (intervals, from, to) =>
  intervals.reduce((sum, [s, e]) => sum + Math.max(0, Math.min(e, to) - Math.max(s, from)), 0);

const summarizeDay = (date, sessions) => {
  const sorted = [...sessions].sort((a, b) => a.start - b.start || a.end - b.end);
  const busy = mergeIntervals(sorted);
  const before = overlap(busy, 0, DUTY_START);
  const after = overlap(busy, DUTY_END, Infinity);
  return {
    date,
    sessions: sorted,
    count: sorted.length,
    start: busy[0][0],
    end: busy[busy.length - 1][1],
    minutes: overlap(busy, 0, Infinity),
    before,
    after,
    extra: before + after,
  };
};

const total = (days, key) => days.reduce((sum, d) => sum + d[key], 0);

// One row per therapist (including those with no sessions), each with its days
// in date order. `from`, `to` and `today` are YYYY-MM-DD strings.
export const buildTherapistReport = ({ appointments = [], therapists = [], from, to, today, nowMinutes, completedOnly = false }) => {
  const people = new Map(therapists.map(t => [t.id, { id: t.id, name: t.name, byDate: {} }]));

  appointments.forEach(a => {
    if (!a.date || a.date < from || a.date > to) return;
    const actual = actualTimes(a);
    const start = actual.start ?? toMinutes(a.time);
    if (start === null) return;
    const finished = actual.end !== null;
    const started = actual.start !== null;
    const session = {
      id: a.id,
      start,
      end: actual.end ?? start + durationOf(a),
      started,
      finished,
      // Where the times came from, shown against each session.
      source: finished ? 'Actual' : started ? 'End not recorded' : 'Booked',
      corrected: started && !!a.times_corrected_by,
      assumedDuration: !finished && !(Number(a.duration_minutes) > 0),
      patient: a.patient || '',
      type: a.type || '',
      status: finished ? 'completed' : a.status || 'scheduled',
    };
    if (!isPerformed(a, session, today, nowMinutes)) return;
    if (completedOnly && session.status !== 'completed') return;

    therapistsOf(a).forEach(({ id, name }) => {
      // A therapist since removed from User Management keeps their history.
      if (!people.has(id)) people.set(id, { id, name: name || 'Former therapist', byDate: {} });
      const { byDate } = people.get(id);
      (byDate[a.date] = byDate[a.date] || []).push(session);
    });
  });

  return [...people.values()]
    .map(({ id, name, byDate }) => {
      const days = Object.keys(byDate).sort().map(date => summarizeDay(date, byDate[date]));
      return {
        id,
        name,
        days,
        daysWorked: days.length,
        count: total(days, 'count'),
        minutes: total(days, 'minutes'),
        before: total(days, 'before'),
        after: total(days, 'after'),
        extra: total(days, 'extra'),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
};
