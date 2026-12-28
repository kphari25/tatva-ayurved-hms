// Appointments store a start `time` ("HH:MM") and, when entered, a
// `duration_minutes`. Older ones have no duration, so fall back by type:
// therapy sessions run longer than consultations / follow-ups.
export const SESSION_MINUTES = 60; // one therapy session: 1 hour
export const DURATION_OPTIONS = [15, 30, 45, SESSION_MINUTES, 90, 120, 180, 240, 300, 360, 420, 480];

// Anything that isn't a consultation or follow-up is a therapy session.
export const isTherapyType = (type) => !/consult|follow/i.test(type || '');

export const defaultDurationFor = (type) => {
  return isTherapyType(type) ? SESSION_MINUTES : 30;
};

export const durationOf = (apt) => {
  const d = Number(apt?.duration_minutes);
  return d > 0 ? d : defaultDurationFor(apt?.type);
};

// "HH:MM" -> minutes since midnight, or null if missing/invalid
export const toMinutes = (time) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(time || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export const fmtClock = (mins) => {
  const h24 = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h = h24 % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ampm}`;
};

export const fmtSpan = (mins) => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h && m) return `${h}h ${m}m`;
  return h ? `${h}h` : `${m}m`;
};
