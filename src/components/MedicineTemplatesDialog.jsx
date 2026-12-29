import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Trash2, X } from 'lucide-react';
import InstructionsInput from './InstructionsInput';
import { medicineForm } from '../lib/medicineInstructions';
import { hasTemplateValues, medicineKey, sameValues, templateCovers, templateNames, templateSummary, uniqueNames } from '../lib/medicineTemplates';

// `names` are the medicines added so far; `typed` is what is in the name box.
const emptyForm = { id: '', names: [], typed: '', dose: '', frequency: '', instructions: '', days: '' };
const inputClass = 'w-full px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-2 focus:ring-teal-500 outline-none';

// One doctor's templates: add, edit and delete, without needing a case sheet row.
const MedicineTemplatesDialog = ({ doctors, templates, inventory, saveTemplate, deleteTemplate, onClose }) => {
  const [doctorKey, setDoctorKey] = useState(doctors[0].key);
  const [form, setForm] = useState(emptyForm);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const doctor = doctors.find(d => d.key === doctorKey) || doctors[0];
  const own = templates.filter(t => t.doctor_key === doctor.key);
  const title = (t) => templateNames(t).join(', ');
  const shown = own
    .filter(t => templateNames(t).some(n => medicineKey(n).includes(medicineKey(search))))
    .sort((a, b) => title(a).localeCompare(title(b)));

  const typed = medicineKey(form.typed);
  // The inventory is thousands of items — only offer the first few matches.
  const suggestions = typed.length < 2 ? [] :
    [...new Set(inventory.map(m => m.item_name).filter(n => medicineKey(n).includes(typed)))].slice(0, 8);

  const set = (field) => (e) => setForm(f => ({ ...f, [field]: e.target.value }));
  // A name still in the box counts, so a single medicine needs no "Add" click.
  const medicines = uniqueNames([...form.names, form.typed]);
  const addTyped = () => setForm(f => ({ ...f, names: uniqueNames([...f.names, f.typed]), typed: '' }));
  const removeName = (name) => setForm(f => ({ ...f, names: f.names.filter(n => n !== name) }));
  const duplicate = own.some(t => t.id !== form.id && sameValues(t, form) && medicines.some(n => templateCovers(t, n)));
  const canSave = medicines.length > 0 && hasTemplateValues(form) && !duplicate && !saving;

  const run = async (action, message) => {
    setError('');
    try {
      await action();
    } catch (e) {
      console.error(message, e);
      setError(`${message} ${e.message || ''}`);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    await run(async () => {
      await saveTemplate({ id: form.id, itemNames: medicines, values: form, doctor });
      setForm(emptyForm);
    }, 'Could not save the template.');
    setSaving(false);
  };

  const handleDelete = (t) => {
    if (!window.confirm(`Delete this template for ${title(t)}?\n\n${templateSummary(t)}`)) return;
    if (form.id === t.id) setForm(emptyForm);
    run(() => deleteTemplate(t.id), 'Could not delete the template.');
  };

  return createPortal(
    // Portal events still bubble through React to the case sheet — stop them here.
    <div className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col" role="dialog" aria-label="Medicine templates">
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-gray-800">Medicine templates</h3>
            {doctors.length > 1 ? (
              <select value={doctor.key} onChange={e => { setDoctorKey(e.target.value); setForm(emptyForm); }} className="px-2 py-1 border border-gray-300 rounded text-sm bg-white">
                {doctors.map(d => <option key={d.key} value={d.key}>{d.name}</option>)}
              </select>
            ) : <span className="text-sm text-gray-500">{doctor.name}</span>}
          </div>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-700" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-4 overflow-y-auto">
          <div className="border border-gray-200 rounded-lg p-3 mb-4 bg-gray-50">
            <p className="text-xs font-semibold text-gray-500 uppercase mb-2">{form.id ? 'Edit template' : 'New template'}</p>
            {form.names.length > 0 && (
              <ul className="flex flex-wrap gap-1.5 mb-2">
                {form.names.map(n => (
                  <li key={n} className="flex items-center gap-1 pl-2 pr-1 py-0.5 bg-teal-50 border border-teal-200 rounded-full text-xs text-teal-800">
                    {n}
                    <button type="button" onClick={() => removeName(n)} className="text-teal-600 hover:text-red-600" aria-label={`Remove ${n}`}><X className="w-3.5 h-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2 mb-1">
              <input
                type="text"
                list="medicine-template-names"
                value={form.typed}
                onChange={set('typed')}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } }}
                placeholder={form.names.length ? 'Add another medicine' : 'Medicine name'}
                className={`${inputClass} bg-white`}
              />
              <button type="button" onClick={addTyped} disabled={!typed} className="px-3 py-1.5 border border-teal-300 text-teal-700 rounded text-sm font-medium whitespace-nowrap hover:bg-teal-50 disabled:opacity-50">
                Add medicine
              </button>
            </div>
            <p className="text-xs text-gray-500 mb-2">Every medicine added here gets the same dose, frequency, instructions and days.</p>
            <datalist id="medicine-template-names">{suggestions.map(n => <option key={n} value={n} />)}</datalist>
            <div className="grid grid-cols-3 gap-2 mb-2">
              <input type="text" value={form.dose} onChange={set('dose')} placeholder="Dose, e.g. 2-0-2" className={`${inputClass} bg-white`} />
              <input type="text" value={form.frequency} onChange={set('frequency')} placeholder="Frequency, e.g. BD A/F" className={`${inputClass} bg-white`} />
              <input type="number" min="0" value={form.days} onChange={set('days')} placeholder="Days" className={`${inputClass} bg-white`} />
            </div>
            <InstructionsInput value={form.instructions} form={medicineForm(medicines[0] || '')} onChange={v => setForm(f => ({ ...f, instructions: v }))} placeholder="Instructions — pick from the list or type your own" />
            <div className="flex items-center gap-2 mt-2">
              <button type="button" onClick={handleSave} disabled={!canSave} className="px-3 py-1.5 bg-teal-600 text-white rounded text-sm font-medium hover:bg-teal-700 disabled:opacity-50">
                {form.id ? 'Save changes' : 'Add template'}
              </button>
              {form.id && <button type="button" onClick={() => setForm(emptyForm)} className="px-3 py-1.5 text-sm text-gray-600 hover:text-gray-900">Cancel</button>}
              {duplicate && <span className="text-xs text-amber-700">This template already exists.</span>}
              {error && <span className="text-xs text-red-600">{error}</span>}
            </div>
          </div>

          {own.length > 0 && <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search templates…" className={`${inputClass} mb-2`} />}
          {shown.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-4">{own.length ? 'No templates match.' : 'No templates yet.'}</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {shown.map(t => (
                <li key={t.id} className="flex items-start gap-3 py-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-800">{title(t)}</p>
                    <p className="text-xs text-gray-500">{templateSummary(t)}</p>
                  </div>
                  <button type="button" onClick={() => setForm({ ...emptyForm, ...t, names: templateNames(t) })} className="text-gray-400 hover:text-teal-700" aria-label={`Edit ${title(t)}`}><Pencil className="w-4 h-4" /></button>
                  <button type="button" onClick={() => handleDelete(t)} className="text-gray-400 hover:text-red-600" aria-label={`Delete ${title(t)}`}><Trash2 className="w-4 h-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default MedicineTemplatesDialog;
