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
  const build = (base, { excludeId, original, dateError } = {}) => {
    const label = (i) => (sessions.length > 1 ? `Day ${i + 1}: ` : '');
    for (let i = 0; i < sessions.length; i += 1) {
      const session = sessions[i];
      if (!session.date || !session.time) return { error: `${label(i)}date and time are required.` };
      const badDate = dateError?.(session.date);
      if (badDate) return { error: `${label(i)}${badDate}` };
      const unmet = therapyRequirement(bookingFor(base, session), original);
      if (unmet) return { error: `${label(i)}${unmet}` };
      const day = dayFor(session.date);
      if (!day.loaded && !sameSlot(bookingFor(base, session), original)) {
        return { error: 'Still checking therapist and room availability. Please try again in a moment.' };
      }
      // A cancelled appointment holds nothing, so it can't clash.
      const problem = original?.status === 'cancelled' ? '' : sessionProblem(base, sessions, i, day.appointments, { excludeId, original });
      if (problem) return { error: `${label(i)}${problem}` };
    }
    const bookings = sessions
      .map(({ date, time, therapistIds, therapistNames, therapyRoom }) => bookingFor(base, { date, time, therapistIds, therapistNames, therapyRoom }))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    return { bookings };
  };

  return { sessions, setSessions, dayFor, build };
};
