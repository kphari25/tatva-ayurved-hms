import React from 'react';
import { DURATION_OPTIONS, durationOf, fmtSpan } from '../lib/appointmentDuration';

// Session length for an appointment. Until one is picked it follows the
// standard length for the appointment type.
const DurationSelect = ({ value, type, onChange }) => {
  const current = durationOf({ duration_minutes: value, type });
  // Keep a length saved elsewhere that isn't one of the usual options.
  const options = DURATION_OPTIONS.includes(current) ? DURATION_OPTIONS : [...DURATION_OPTIONS, current].sort((a, b) => a - b);
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">Duration</label>
      <select
        value={current}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        {options.map(m => <option key={m} value={m}>{fmtSpan(m)}</option>)}
      </select>
      <p className="text-xs text-gray-500 mt-1">Used by the Live board and the Therapist Report.</p>
    </div>
  );
};

export default DurationSelect;
