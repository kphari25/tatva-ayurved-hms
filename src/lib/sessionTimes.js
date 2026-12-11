// Actual start / end of a therapy session, recorded with the Start and End
// buttons (actual_start_at / actual_end_at on the appointment, ISO strings).

// Minutes after midnight (local time) on the appointment's own date, so a
// session ending past midnight reads as more than 24 hours.
const minutesOn = (date, iso) => {
  if (!date || !iso) return null;
  const mins = Math.floor((new Date(iso) - new Date(`${date}T00:00:00`)) / 60000);
  return Number.isFinite(mins) ? Math.max(0, mins) : null;
};

export const actualTimes = (apt) => {
  const start = minutesOn(apt?.date, apt?.actual_start_at);
  const end = start === null ? null : minutesOn(apt.date, apt.actual_end_at);
  return { start, end: end === null ? null : Math.max(start, end) };
};

const NOT_CORRECTED = { times_corrected_at: null, times_corrected_by: null };

// The fields to write for each button. Status is deliberately left alone:
// front desk check-in on the Dashboard depends on it.
export const startFields = (nowIso, user) => ({
  actual_start_at: nowIso, actual_started_by: user, actual_end_at: null, actual_ended_by: null, ...NOT_CORRECTED,
});
export const endFields = (nowIso, user) => ({ actual_end_at: nowIso, actual_ended_by: user });

// Undo takes back the last button pressed.
export const undoFields = (apt) => (apt.actual_end_at
  ? { actual_end_at: null, actual_ended_by: null }
  : { actual_start_at: null, actual_started_by: null, ...NOT_CORRECTED });

// "HH:MM" (24-hour, for <input type="time">) of a recorded time, or ''.
export const timeInputValue = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
};

// Times typed in by hand for the appointment's date. Both blank removes the
// recorded times; End may be left blank for a session still running. Returns
// { error } or { fields } to write.
export const correctionFields = (apt, startTime, endTime, { now = new Date(), user = '' } = {}) => {
  if (endTime && !startTime) return { error: 'Enter the start time as well as the end time.' };
  const at = (time) => (time ? new Date(`${apt.date}T${time}:00`) : null);
  const start = at(startTime);
  const end = at(endTime);
  if (end && end <= start) return { error: 'The end time must be after the start time.' };
  if ((start && start > now) || (end && end > now)) return { error: 'The times cannot be in the future.' };

  // A time left as it was keeps its exact value and who recorded it.
  const field = (value, time, key, byKey) => (time === timeInputValue(apt[key])
    ? {}
    : { [key]: value ? value.toISOString() : null, [byKey]: value ? user : null });
  const changes = {
    ...field(start, startTime, 'actual_start_at', 'actual_started_by'),
    ...field(end, endTime, 'actual_end_at', 'actual_ended_by'),
  };
  if (!Object.keys(changes).length) return { fields: null };
  return { fields: { ...changes, times_corrected_at: now.toISOString(), times_corrected_by: user } };
};
