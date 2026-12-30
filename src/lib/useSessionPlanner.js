import { useState } from 'react';
import { useDaysAppointments } from './useDayAppointments';
import { bookingFor, sameSlot, sessionProblem, therapyRequirement } from './therapyAvailability';

export const MAX_SESSIONS = 30;

let nextKey = 0;
export const newSession = (fields = {}) => ({
  key: ++nextKey,
  date: fields.date || '',
  time: fields.time || '',
  therapistIds: fields.therapistIds || [],
  therapistNames: fields.therapistNames || [],
  therapyRoom: fields.therapyRoom || '',
});

// The days of one booking, with live availability for each of their dates.
export const useSessionPlanner = (initial) => {
  const [sessions, setSessions] = useState(() => initial().map(newSession));
  const dayFor = useDaysAppointments(sessions.map(s => s.date));

  // Checks every day. Returns { error } or { bookings }, one per day in date order.
  // When editing, the first session is the saved appointment and stays first in
  // the result; the rest are new days, held to the same checks as a new booking.
  const build = (base, { excludeId, original, dateError } = {}) => {
    const label = (i) => (sessions.length > 1 ? `Day ${i + 1}: ` : '');
    for (let i = 0; i < sessions.length; i += 1) {
      const session = sessions[i];
      const saved = i === 0 ? original : undefined;
      const shared = original && i > 0 ? { ...base, status: 'scheduled' } : base;
      if (!session.date || !session.time) return { error: `${label(i)}date and time are required.` };
      const badDate = dateError?.(session.date, i);
      if (badDate) return { error: `${label(i)}${badDate}` };
      const unmet = therapyRequirement(bookingFor(shared, session), saved);
      if (unmet) return { error: `${label(i)}${unmet}` };
      const day = dayFor(session.date);
      if (!day.loaded && !sameSlot(bookingFor(shared, session), saved)) {
        return { error: 'Still checking therapist and room availability. Please try again in a moment.' };
      }
      // A cancelled appointment holds nothing, so it can't clash.
      const problem = saved?.status === 'cancelled' ? '' : sessionProblem(shared, sessions, i, day.appointments, { excludeId, original: saved });
      if (problem) return { error: `${label(i)}${problem}` };
    }
    const all = sessions
      .map(({ date, time, therapistIds, therapistNames, therapyRoom }, i) => bookingFor(original && i > 0 ? { ...base, status: 'scheduled' } : base, { date, time, therapistIds, therapistNames, therapyRoom }));
    const inOrder = (list) => list.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    return { bookings: original ? [all[0], ...inOrder(all.slice(1))] : inOrder(all) };
  };

  return { sessions, setSessions, dayFor, build };
};
