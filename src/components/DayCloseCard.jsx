// The day-close cash count: what the Cash & Bank Book says should be in the cash
// box against what was counted. Every count is kept; the latest one for a date
// is the one that stands. Nothing is locked or adjusted by it.
import React, { useRef, useState } from 'react';
import { addDoc, collection } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { getCurrentUser } from '../lib/expenses';
import { formatDateOnly, todayLocalDateStr } from '../lib/formatDate';
import { money } from '../lib/payments';
import { inputCls, rupees } from './accountsShared';

const difference = (d) => (d === 0 ? 'Matches' : d > 0 ? `${rupees(d)} extra` : `${rupees(-d)} short`);
const tone = (d) => (d === 0 ? 'text-green-700' : 'text-red-700');

// expected: closing cash for `date` from the book, or null if the book does not
// cover that date.
const DayCloseCard = ({ date, expected, closes }) => {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  const history = closes.filter(c => c.date === date).sort((a, b) => String(b.closed_at).localeCompare(String(a.closed_at)));
  const latest = history[0];
  const gap = counted === '' || expected === null ? null : money(parseFloat(counted) - expected);

  const save = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    const value = parseFloat(counted);
    if (!Number.isFinite(value) || value < 0) return setError('Enter the cash counted.');
    if (gap !== 0 && note.trim().length < 3) return setError('The count differs from the book. Say why in the note.');
    const user = getCurrentUser();
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      await addDoc(collection(db, 'day_closes'), {
        date, expected_cash: expected, counted_cash: money(value), difference: gap, note: note.trim(),
        closed_by: user.email || '', closed_by_name: user.name || '', closed_at: new Date().toISOString(),
      });
      setCounted('');
      setNote('');
    } catch (err) {
      setError(`Could not save the count: ${err.message}`);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <h2 className="text-lg font-bold mb-1">Day close: cash count</h2>
      {expected === null || date > todayLocalDateStr() ? (
        <p className="text-sm text-gray-500">The Cash &amp; Bank Book does not cover this date. Set up its opening balance first, or choose a later date.</p>
      ) : (
        <>
          <p className="text-sm text-gray-600 mb-3">Cash that should be in hand at the end of {formatDateOnly(date)}: <strong>{rupees(expected)}</strong></p>
          {latest && money(latest.expected_cash) !== expected && (
            <p className="mb-3 p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
              The book has changed since this date was counted (it showed {rupees(latest.expected_cash)} then). Count again.
            </p>
          )}
          <form onSubmit={save} className="flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium text-gray-700">
              Cash counted (₹)
              <input type="number" min="0" step="0.01" value={counted} onChange={(e) => { setCounted(e.target.value); setError(''); }} className={`${inputCls} block mt-1 w-40`} />
            </label>
            <label className="text-sm font-medium text-gray-700 flex-1 min-w-[12rem]">
              Note
              <input type="text" value={note} onChange={(e) => { setNote(e.target.value); setError(''); }} className={`${inputCls} block mt-1 w-full`} />
            </label>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50">
              {saving ? 'Saving…' : latest ? 'Save new count' : 'Close day'}
            </button>
          </form>
          {gap !== null && <p className={`mt-2 text-sm font-semibold ${tone(gap)}`}>{difference(gap)}</p>}
          {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
        </>
      )}
      {history.length > 0 && (
        <ul className="mt-4 border-t pt-3 space-y-1 text-sm">
          {history.map((c, n) => (
            <li key={c.id} className={n ? 'text-gray-400' : ''}>
              Counted {rupees(c.counted_cash)} against {rupees(c.expected_cash)}:{' '}
              <span className={n ? '' : `font-semibold ${tone(c.difference)}`}>{difference(c.difference)}</span>
              {' '}· {c.closed_by_name || c.closed_by}, {new Date(c.closed_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
              {c.note && ` · ${c.note}`}
              {n > 0 && ' (replaced)'}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default DayCloseCard;
