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

// The fields to write for each button. Status is deliberately left alone:
// front desk check-in on the Dashboard depends on it.
export const startFields = (nowIso, user) => ({
  actual_start_at: nowIso, actual_started_by: user, actual_end_at: null, actual_ended_by: null,
});
export const endFields = (nowIso, user) => ({ actual_end_at: nowIso, actual_ended_by: user });

// Undo takes back the last button pressed.
export const undoFields = (apt) => (apt.actual_end_at
  ? { actual_end_at: null, actual_ended_by: null }
  : { actual_start_at: null, actual_started_by: null });
