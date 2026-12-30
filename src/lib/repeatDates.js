// The dates a "repeat for a date range" booking falls on.
import { addDaysToDateString } from './formatDate.js';

export const REPEAT_PATTERNS = [
  { id: 'daily', label: 'Every day' },
  { id: 'alternate', label: 'Alternate days' },
  { id: 'weekdays', label: 'Selected weekdays' },
];

// Sunday = 0, listed Monday first.
export const WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];

const weekdayOf = (date) => new Date(`${date}T00:00:00`).getDay();

// Dates from `from` to `to`, both included. Stops after `limit` + 1 dates, so
// the caller can tell that a range is too long without walking all of it.
export const repeatDates = (from, to, { pattern = 'daily', weekdays = [], limit = 30 } = {}) => {
  const dates = [];
  if (!from || !to || to < from) return dates;
  const step = pattern === 'alternate' ? 2 : 1;
  for (let date = from; date <= to && dates.length <= limit; date = addDaysToDateString(date, step)) {
    if (pattern !== 'weekdays' || weekdays.includes(weekdayOf(date))) dates.push(date);
  }
  return dates;
};
