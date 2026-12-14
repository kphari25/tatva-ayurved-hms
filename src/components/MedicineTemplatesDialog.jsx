import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Trash2, X } from 'lucide-react';
import InstructionsInput from './InstructionsInput';
import { medicineForm } from '../lib/medicineInstructions';
import { hasTemplateValues, medicineKey, sameValues, templateSummary } from '../lib/medicineTemplates';

const emptyForm = { id: '', medicine_name: '', dose: '', frequency: '', instructions: '', days: '' };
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
  const shown = own
    .filter(t => t.medicine_key.includes(medicineKey(search)))
    .sort((a, b) => a.medicine_name.localeCompare(b.medicine_name));

  const typed = medicineKey(form.medicine_name);
  // The inventory is thousands of items — only offer the first few matches.
  const names = typed.length < 2 ? [] :
    [...new Set(inventory.map(m => m.item_name).filter(n => medicineKey(n).includes(typed)))].slice(0, 8);

  const set = (field) => (e) => setForm(f => ({ ...f, [field]: e.target.value }));
  const duplicate = own.some(t => t.id !== form.id && t.medicine_key === typed && sameValues(t, form));
  const canSave = typed && hasTemplateValues(form) && !duplicate && !saving;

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
      await saveTemplate({ id: form.id, itemName: form.medicine_name, values: form, doctor });
      setForm(emptyForm);
    }, 'Could not save the template.');
    setSaving(false);
  };

  const handleDelete = (t) => {
    if (!window.confirm(`Delete this template for ${t.medicine_name}?\n\n${templateSummary(t)}`)) return;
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
            <input type="text" list="medicine-template-names" value={form.medicine_name} onChange={set('medicine_name')} placeholder="Medicine name" className={`${inputClass} mb-2 bg-white`} />
            <datalist id="medicine-template-names">{names.map(n => <option key={n} value={n} />)}</datalist>
            <div className="grid grid-cols-3 gap-2 mb-2">
              <input type="text" value={form.dose} onChange={set('dose')} placeholder="Dose, e.g. 2-0-2" className={`${inputClass} bg-white`} />
              <input type="text" value={form.frequency} onChange={set('frequency')} placeholder="Frequency, e.g. BD A/F" className={`${inputClass} bg-white`} />
              <input type="number" min="0" value={form.days} onChange={set('days')} placeholder="Days" className={`${inputClass} bg-white`} />
            </div>
            <InstructionsInput value={form.instructions} form={medicineForm(form.medicine_name)} onChange={v => setForm(f => ({ ...f, instructions: v }))} placeholder="Instructions — pick from the list or type your own" />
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
                    <p className="text-sm font-medium text-gray-800">{t.medicine_name}</p>
                    <p className="text-xs text-gray-500">{templateSummary(t)}</p>
                  </div>
                  <button type="button" onClick={() => setForm({ ...emptyForm, ...t })} className="text-gray-400 hover:text-teal-700" aria-label={`Edit ${t.medicine_name}`}><Pencil className="w-4 h-4" /></button>
                  <button type="button" onClick={() => handleDelete(t)} className="text-gray-400 hover:text-red-600" aria-label={`Delete ${t.medicine_name}`}><Trash2 className="w-4 h-4" /></button>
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
