// Log entries as shown on screen: latest date first, and within a date the
// latest time (or, without one, the latest entry) first. Returns a copy —
// printouts keep the oldest-first order of the list itself.
const key = (e) => [String(e.date ?? '').slice(0, 10), String(e.time ?? ''), String(e.created_at ?? '')];

export const newestFirst = (entries = []) => [...entries].sort((a, b) => {
  const x = key(a);
  const y = key(b);
  const i = x.findIndex((v, n) => v !== y[n]);
  if (i < 0) return 0;
  return x[i] < y[i] ? 1 : -1;
});
