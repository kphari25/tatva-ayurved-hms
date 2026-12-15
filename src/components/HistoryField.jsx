import React, { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { formatDateOnly, todayLocalDateStr } from '../lib/formatDate';
import { withDrPrefix } from '../lib/formatDoctorName';

const currentAuthor = () => {
  try {
    const user = JSON.parse(localStorage.getItem('currentUser') || '{}');
    return user.role === 'doctor' ? withDrPrefix(user.name) : user.name || user.email || '';
  } catch {
    return '';
  }
};

// An earlier day's entry: read-only, with a deliberate step to correct it.
const PastEntry = ({ date, by, text, onCorrect }) => (
  <div className="border border-gray-200 bg-gray-50 rounded-lg px-3 py-2">
    <div className="flex items-center justify-between gap-2">
      <p className="text-xs font-semibold text-gray-500">
        {date ? formatDateOnly(date) : 'Earlier'}{by ? ` · ${by}` : ''}
      </p>
      <button type="button" onClick={onCorrect} className="flex items-center gap-1 p-0 border-0 bg-transparent text-xs text-gray-400 hover:text-teal-700">
        <Pencil className="w-3 h-3" /> Correct
      </button>
    </div>
    <p className="text-sm text-gray-800 whitespace-pre-wrap">{text}</p>
  </div>
);

// One history field of a case sheet. Text written today is edited in place;
// from the next day it is kept as it is and new information is added as a dated
// update. `Editor` is the case sheet's own text area, so dictation and the
// writing check work on updates too.
const HistoryField = (props) => {
  const { Editor, form, setForm, field, label, rows = 3, value, onChange, ...editorProps } = props;
  // Entries opened with "Correct", by id ('original' for the first text).
  const [correcting, setCorrecting] = useState({});
  const today = todayLocalDateStr();
  const author = currentAuthor();
  const updates = form.history_updates?.[field] || [];
  const written = form.history_dates?.[field];
  const hasText = !!String(value || '').trim();
  const originalOpen = correcting.original || written === today || (!hasText && updates.length === 0);
  const addedToday = updates.some(u => u.date === today && (u.by === author || !String(u.text).trim()));
  // Offered as soon as there is something to add to, even on the day it was
  // written: a treatment given later that day can be noted separately.
  const canAdd = !addedToday && (hasText || updates.length > 0);

  const changeOriginal = (text) => {
    onChange(text);
    if (!hasText) setForm(prev => ({ ...prev, history_dates: { ...prev.history_dates, [field]: today } }));
  };

  const changeUpdates = (change) => setForm(prev => ({
    ...prev,
    history_updates: { ...prev.history_updates, [field]: change(prev.history_updates?.[field] || []) },
  }));

  const addUpdate = () => changeUpdates(list => [...list, { id: `${Date.now()}`, date: today, text: '', by: author }]);

  const setText = (id) => (text) => changeUpdates(list => list.map(u => (u.id === id ? { ...u, text } : u)));

  const correct = (id) => () => setCorrecting(c => ({ ...c, [id]: true }));

  // Newest first; an earlier update left empty has nothing to show.
  const shown = [...updates].reverse().filter(u => u.date === today || correcting[u.id] || String(u.text).trim());

  const addButton = canAdd && (
    <button type="button" onClick={addUpdate} className="flex items-center gap-1 p-0 border-0 bg-transparent text-xs font-medium text-teal-700 hover:underline">
      <Plus className="w-3.5 h-3.5" /> Add update
    </button>
  );

  if (originalOpen && shown.length === 0) {
    return (
      <div>
        <Editor {...editorProps} label={label} rows={rows} value={value} onChange={changeOriginal} />
        {addButton}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="block text-sm font-semibold text-gray-700">{label}</span>
        {addButton}
      </div>
      {shown.map(u => (u.date === today || correcting[u.id] ? (
        <Editor
          key={u.id}
          label={`${u.date === today ? 'Today' : formatDateOnly(u.date)}${u.by ? ` · ${u.by}` : ''}`}
          rows={2}
          value={u.text}
          onChange={setText(u.id)}
          placeholder="What has changed or is new"
        />
      ) : (
        <PastEntry key={u.id} date={u.date} by={u.by} text={u.text} onCorrect={correct(u.id)} />
      )))}
      {originalOpen
        ? <Editor {...editorProps} label={written ? formatDateOnly(written) : 'Earlier'} rows={rows} value={value} onChange={changeOriginal} />
        : hasText && <PastEntry date={written} text={value} onCorrect={correct('original')} />}
    </div>
  );
};

export default HistoryField;
