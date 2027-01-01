// What the IP and OP case sheets share on screen: the fields of a log entry
// (the IP Vitals & Daily Log and both "Follow up" tabs record the same things)
// and the Follow up tab itself.
import React from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { useWritingCheck } from './useWritingCheck';
import { useDictation } from './useDictation';
import EntryFormHeader from './EntryFormHeader';
import MedicineTable from './MedicineTable';
import TreatmentPickerButton from './TreatmentPickerButton';
import PackagePickerButton, { packageTreatmentDetails } from './PackagePickerButton';
import TreatmentItemsList from './TreatmentItemsList';
import { summarizeMedicineItems } from '../lib/medicineSummary';
import { entryHasContent, sortFollowUps } from '../lib/followUps';
import { newestFirst } from '../lib/newestFirst';
import { handleContainerEnter } from '../lib/formKeyNav';
import { formatDateOnly } from '../lib/formatDate';

const fmtDate = (d) => formatDateOnly(d);

const appendTreatment = (currentText, treatment) => {
  const entry = `${treatment.name} (₹${Number(treatment.price || 0).toLocaleString('en-IN')})${treatment.details ? ` — ${treatment.details}` : ''}`;
  return currentText ? `${currentText}, ${entry}` : entry;
};

const Field = ({ label, value, onChange, placeholder, type = 'text' }) => (
  <div>
    <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
    <input
      type={type}
      spellCheck
      lang="en"
      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
    />
  </div>
);

const TextArea = ({ label, value, onChange, rows = 3, placeholder, actions }) => {
  const wc = useWritingCheck(value, onChange);
  const dict = useDictation(value, onChange);
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="block text-sm font-semibold text-gray-700">{label}</label>
        <div className="flex items-center gap-1">{actions}{dict.button}{wc.button}</div>
      </div>
      <textarea
        rows={rows}
        spellCheck
        lang="en"
        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none resize-none"
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
      />
      {dict.panel}
      {wc.panel}
    </div>
  );
};

// Vitals, medicines, treatment, diet and notes of one log entry.
// `setValue` is a state setter (it's called with an updater function).
export const LogEntryFields = ({ value, setValue, doctorName }) => {
  const upd = (key) => (v) => setValue(p => ({ ...p, [key]: v }));
  return (
    <>
      <p className="text-xs font-semibold text-teal-700 uppercase tracking-wide mb-2">Vitals</p>
      <div className="grid grid-cols-3 gap-3 mb-3">
        <Field label="BP Morning" value={value.bp_morning} onChange={upd('bp_morning')} placeholder="e.g. 120/80" />
        <Field label="BP Evening" value={value.bp_evening} onChange={upd('bp_evening')} placeholder="e.g. 118/76" />
        <Field label="Temperature" value={value.temperature} onChange={upd('temperature')} placeholder="e.g. 98.6°F" />
        <Field label="Pulse" value={value.pulse} onChange={upd('pulse')} placeholder="e.g. 72/min" />
        <Field label="SPO2" value={value.spo2} onChange={upd('spo2')} placeholder="e.g. 98%" />
        <Field label="Weight" value={value.weight} onChange={upd('weight')} placeholder="e.g. 65 kg" />
      </div>

      <div className="space-y-3 mb-3">
        <MedicineTable
          trackUsage
          doctorName={doctorName}
          items={value.medicine_items}
          onChange={(items) => setValue(p => ({ ...p, medicine_items: items, medicines_given: summarizeMedicineItems(items) }))}
          label="Medicines Given"
        />
        <TextArea
          label="Treatment Performed"
          rows={2}
          value={value.treatment_performed}
          onChange={upd('treatment_performed')}
          placeholder="e.g. Abhyanga, Shirodhara, Panchakarma…"
          actions={
            <div className="flex items-center gap-1">
              <TreatmentPickerButton
                onSelect={(t) => setValue(p => ({
                  ...p,
                  treatment_performed: appendTreatment(p.treatment_performed, t),
                  treatment_items: [...(p.treatment_items || []), { name: t.name, price: Number(t.price) || 0 }],
                }))}
              />
              <PackagePickerButton
                onSelect={(pkg) => setValue(p => ({
                  ...p,
                  treatment_performed: appendTreatment(p.treatment_performed, { name: pkg.name, price: pkg.cost, details: packageTreatmentDetails(pkg) }),
                  treatment_items: [...(p.treatment_items || []), { name: pkg.name, price: Number(pkg.cost) || 0 }],
                }))}
              />
            </div>
          }
        />
        <TreatmentItemsList
          items={value.treatment_items}
          onRemove={(idx) => setValue(p => ({ ...p, treatment_items: p.treatment_items.filter((_, i) => i !== idx) }))}
        />
        <TextArea label="Diet / Food" rows={2} value={value.diet} onChange={upd('diet')} placeholder="e.g. Light Ayurvedic diet — khichdi, warm water…" />
        <TextArea label="Doctor's Notes / Observations" rows={2} value={value.doctors_notes} onChange={upd('doctors_notes')} placeholder="Patient response, observations, plan changes…" />
      </div>
    </>
  );
};

// Read-only body of a saved log entry (daily log or follow-up).
export const LogEntryDetails = ({ e }) => (
  <div className="px-4 py-3 grid grid-cols-3 gap-3 text-sm">
    {[
      ['BP Morning', e.bp_morning], ['BP Evening', e.bp_evening], ['Temperature', e.temperature],
      ['Pulse', e.pulse], ['SPO2', e.spo2], ['Weight', e.weight],
    ].map(([label, val]) => val ? (
      <div key={label}>
        <p className="text-xs font-semibold text-gray-500 mb-0.5">{label}</p>
        <p className="text-gray-800">{val}</p>
      </div>
    ) : null)}
    {[
      ['Medicines Given', e.medicines_given], ['Treatment Performed', e.treatment_performed],
      ['Diet', e.diet], ["Doctor's Notes", e.doctors_notes],
    ].map(([label, val]) => val ? (
      <div key={label} className="col-span-3">
        <p className="text-xs font-semibold text-gray-500 mb-0.5">{label}</p>
        <p className="text-gray-800 whitespace-pre-line">{val}</p>
      </div>
    ) : null)}
  </div>
);

// `followUp` is what useFollowUps returned.
export const FollowUpTab = ({ followUp, doctorName, containerRef }) => {
  const { followUps, entry, setEntry, editingId, saving, restored, autosave } = followUp;
  return (
    <div className="space-y-5">
      <div id="followup-entry-form" className={`border rounded-xl p-4 bg-gray-50 ${editingId ? 'border-teal-400 ring-2 ring-teal-200' : 'border-gray-200'}`} ref={containerRef} onKeyDown={e => handleContainerEnter(e)}>
        <EntryFormHeader
          title={editingId ? `Editing Follow up — ${fmtDate(entry.date)}` : 'Add Follow up'}
          editing={!!editingId}
          autosave={autosave}
          hasContent={entryHasContent(entry)}
          restored={!editingId && entryHasContent(entry) ? restored : null}
          addLabel="Add Follow up"
          onDiscard={followUp.discardDraft}
        />
        <div className="grid grid-cols-3 gap-3 mb-3">
          <Field label="Follow-up Date" type="date" value={entry.date} onChange={v => setEntry(p => ({ ...p, date: v }))} />
        </div>
        <LogEntryFields value={entry} setValue={setEntry} doctorName={doctorName} />
        <div className="flex gap-2">
          <button
            onClick={followUp.save}
            disabled={saving}
            className="flex items-center gap-1 px-4 py-2 bg-teal-600 text-white rounded-lg text-sm hover:bg-teal-700 disabled:opacity-60"
          >
            <Plus className="w-4 h-4" />
            {saving ? 'Saving...' : editingId ? 'Update Follow up' : 'Add Follow up'}
          </button>
          {editingId && (
            <button onClick={followUp.done} className="px-4 py-2 border border-gray-300 rounded-lg text-sm hover:bg-gray-50" title="Your edits are already saved automatically">
              Done
            </button>
          )}
        </div>
      </div>

      {(followUps || []).length === 0 ? (
        <div className="text-center py-10 text-gray-400 bg-gray-50 rounded-xl border border-dashed border-gray-200">
          <p className="font-medium">No follow-up records yet.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {newestFirst(sortFollowUps(followUps)).map(f => (
            <div key={f.id} className={`border rounded-xl overflow-hidden ${editingId === f.id ? 'border-teal-400 ring-1 ring-teal-200' : 'border-gray-200'}`}>
              <div className="bg-gray-50 px-4 py-2 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-gray-800 text-sm">{fmtDate(f.date)}</span>
                  {f.created_by && <span className="text-xs text-gray-400">by {f.created_by}</span>}
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => followUp.edit(f)} className="p-1 text-gray-400 hover:text-teal-600 hover:bg-teal-50 rounded-lg" title="Edit">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => followUp.remove(f.id)} className="p-1 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg" title="Delete">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <LogEntryDetails e={f} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
