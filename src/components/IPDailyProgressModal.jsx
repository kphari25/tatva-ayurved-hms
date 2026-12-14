import React, { useState, useEffect } from 'react';
import {
  X, Plus, Trash2, Activity, Thermometer, Utensils,
  Stethoscope, ChevronDown, ChevronUp, Save, Calendar, Pencil
} from 'lucide-react';
import { collection, addDoc, getDocs, query, where, deleteDoc, updateDoc, doc } from 'firebase/firestore';
import { syncEntryUsage, removeEntryUsage } from '../lib/liquidUsage';
import { db } from '../lib/firebase';
import { formatDateOnly } from '../lib/formatDate';
import TreatmentPickerButton from './TreatmentPickerButton';
import PackagePickerButton, { packageTreatmentDetails } from './PackagePickerButton';
import TreatmentItemsList from './TreatmentItemsList';
import MedicineTable from './MedicineTable';
import TreatmentHistoryButton from './TreatmentHistoryButton';
import { useWritingCheck } from './useWritingCheck';
import { useDictation } from './useDictation';
import { summarizeMedicineItems } from '../lib/medicineSummary';

const today = () => new Date().toISOString().split('T')[0];

const appendTreatment = (currentText, treatment) => {
  const entry = `${treatment.name} (₹${Number(treatment.price || 0).toLocaleString('en-IN')})${treatment.details ? ` — ${treatment.details}` : ''}`;
  return currentText ? `${currentText}, ${entry}` : entry;
};

const emptyEntry = () => ({
  date: today(),
  bp_morning: '',
  bp_evening: '',
  temperature: '',
  pulse: '',
  spo2: '',
  weight: '',
  diet: '',
  treatment_performed: '',
  treatment_items: [],
  medicines_given: '',
  medicine_items: [],
  doctors_notes: '',
});

const Field = ({ label, value, onChange, placeholder, icon: Icon }) => (
  <div>
    <label className="flex items-center gap-1 text-xs font-medium text-gray-600 mb-1">
      {Icon && <Icon className="w-3.5 h-3.5" />} {label}
    </label>
    <input
      type="text"
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      spellCheck
      lang="en"
      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
    />
  </div>
);

const TextArea = ({ label, value, onChange, placeholder, icon: Icon, actions }) => {
  const wc = useWritingCheck(value, onChange);
  const dict = useDictation(value, onChange);
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="flex items-center gap-1 text-xs font-medium text-gray-600">
          {Icon && <Icon className="w-3.5 h-3.5" />} {label}
        </label>
        <div className="flex items-center gap-1">{actions}{dict.button}{wc.button}</div>
      </div>
      <textarea
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        rows={2}
        spellCheck
        lang="en"
        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none resize-none"
      />
      {dict.panel}
      {wc.panel}
    </div>
  );
};

const IPDailyProgressModal = ({ patient, onClose }) => {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyEntry());
  const [expandedId, setExpandedId] = useState(null);
  const [editingId, setEditingId] = useState(null);

  const patientId = patient?.firebaseId || patient?.id;
  const patientName = `${patient?.first_name || ''} ${patient?.last_name || ''}`.trim();

  useEffect(() => {
    loadEntries();
  }, []);

  const loadEntries = async () => {
    try {
      setLoading(true);
      // Sorted client-side rather than via orderBy() — combining it with the
      // where() above needs a Firestore composite index that isn't set up,
      // which made this query fail silently and the tab always look empty.
      const q = query(collection(db, 'daily_progress'), where('patient_id', '==', patientId));
      const snap = await getDocs(q);
      const results = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      results.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
      setEntries(results);
    } catch (e) {
      console.error('Error loading daily progress:', e);
    } finally {
      setLoading(false);
    }
  };

  const syncUsage = async (id, data) => {
    try {
      await syncEntryUsage({
        id, source: 'ip_daily_progress', date: data.date, patient_id: patientId, patient_name: patientName,
        mrd_number: patient?.mrd_number || patient?.patient_number || '', ip_number: patient?.ip_number || '',
      }, data.medicine_items || []);
    } catch (usageErr) {
      console.error('Stock usage update failed:', usageErr);
      alert('Entry saved, but updating the medicine stock failed: ' + usageErr.message);
    }
  };

  // Loads a past record into the form above for editing. The form sits above
  // the (possibly long) history list, so scroll up to it — otherwise the
  // pencil appears to do nothing.
  const handleEdit = (entry) => {
    const base = emptyEntry();
    const loaded = {};
    Object.keys(base).forEach(k => { loaded[k] = entry[k] ?? base[k]; });
    setForm(loaded);
    setEditingId(entry.id);
    setTimeout(() => document.getElementById('ip-progress-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setForm(emptyEntry());
  };

  const handleSave = async () => {
    if (!form.date) { alert('Please select a date.'); return; }
    const user = JSON.parse(localStorage.getItem('currentUser') || '{}').email || '';
    try {
      setSaving(true);
      if (editingId) {
        await updateDoc(doc(db, 'daily_progress', editingId), {
          ...form,
          updated_at: new Date().toISOString(),
          updated_by: user,
        });
        await syncUsage(editingId, form);
        setEditingId(null);
      } else {
        const data = {
          ...form,
          patient_id: patientId,
          patient_name: patientName,
          mrd_number: patient?.mrd_number || patient?.patient_number || '',
          ip_number: patient?.ip_number || '',
          created_at: new Date().toISOString(),
          created_by: user,
        };
        const ref = await addDoc(collection(db, 'daily_progress'), data);
        await syncUsage(ref.id, data);
      }
      setForm(emptyEntry());
      await loadEntries();
    } catch (e) {
      console.error('Error saving daily progress:', e);
      alert('Failed to save: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entryId) => {
    if (!window.confirm('Delete this daily record?')) return;
    try {
      await removeEntryUsage(entryId);
      await deleteDoc(doc(db, 'daily_progress', entryId));
      setEntries(prev => prev.filter(e => e.id !== entryId));
      if (editingId === entryId) handleCancelEdit();
    } catch (e) {
      alert('Failed to delete: ' + e.message);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto">

        {/* Header */}
        <div className="sticky top-0 bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl z-10">
          <div className="flex items-center gap-3">
            <Activity className="w-6 h-6" />
            <div>
              <h2 className="text-xl font-bold">IP Daily Progress</h2>
              <p className="text-teal-100 text-sm">
                {patientName}
                {patient?.mrd_number && <span className="ml-2 font-mono">{patient.mrd_number}</span>}
                {patient?.ip_number && <span className="ml-2 font-mono">{patient.ip_number}</span>}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="hover:bg-teal-700 p-2 rounded"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-6 space-y-6">

          <TreatmentHistoryButton patient={patient} />

          {/* ── New Entry Form ── */}
          <div id="ip-progress-form" className={`bg-gray-50 border rounded-xl p-5 ${editingId ? 'border-teal-400 ring-2 ring-teal-200' : 'border-gray-200'}`}>
            <h3 className="font-bold text-gray-800 mb-4 flex items-center gap-2">
              {editingId
                ? <><Pencil className="w-4 h-4 text-teal-600" /> Editing Record — {formatDateOnly(form.date, { day: 'numeric', month: 'short', year: 'numeric' })}</>
                : <><Plus className="w-4 h-4 text-teal-600" /> Add Daily Record</>}
            </h3>

            {/* Date */}
            <div className="mb-4">
              <label className="flex items-center gap-1 text-xs font-medium text-gray-600 mb-1">
                <Calendar className="w-3.5 h-3.5" /> Date
              </label>
              <input
                type="date"
                value={form.date}
                onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
                className="w-48 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              />
            </div>

            {/* Vitals */}
            <div className="mb-4">
              <p className="text-xs font-semibold text-teal-700 uppercase tracking-wide mb-2">Vitals</p>
              <div className="grid grid-cols-3 gap-3">
                <Field label="BP Morning" value={form.bp_morning} onChange={v => setForm(f => ({ ...f, bp_morning: v }))} placeholder="e.g. 120/80" icon={Activity} />
                <Field label="BP Evening" value={form.bp_evening} onChange={v => setForm(f => ({ ...f, bp_evening: v }))} placeholder="e.g. 118/76" icon={Activity} />
                <Field label="Temperature" value={form.temperature} onChange={v => setForm(f => ({ ...f, temperature: v }))} placeholder="e.g. 98.6°F" icon={Thermometer} />
                <Field label="Pulse" value={form.pulse} onChange={v => setForm(f => ({ ...f, pulse: v }))} placeholder="e.g. 72/min" />
                <Field label="SPO2" value={form.spo2} onChange={v => setForm(f => ({ ...f, spo2: v }))} placeholder="e.g. 98%" />
                <Field label="Weight" value={form.weight} onChange={v => setForm(f => ({ ...f, weight: v }))} placeholder="e.g. 65 kg" />
              </div>
            </div>

            {/* Clinical */}
            <div className="grid grid-cols-1 gap-3">
              <div>
                <TextArea
                  label="Treatment Performed Today"
                  value={form.treatment_performed}
                  onChange={v => setForm(f => ({ ...f, treatment_performed: v }))}
                  placeholder="e.g. Abhyanga, Shirodhara, Panchakarma…"
                  icon={Stethoscope}
                  actions={
                    <div className="flex items-center gap-1">
                      <TreatmentPickerButton
                        onSelect={(t) => setForm(f => ({
                          ...f,
                          treatment_performed: appendTreatment(f.treatment_performed, t),
                          treatment_items: [...(f.treatment_items || []), { name: t.name, price: Number(t.price) || 0 }],
                        }))}
                      />
                      <PackagePickerButton
                        onSelect={(pkg) => setForm(f => ({
                          ...f,
                          treatment_performed: appendTreatment(f.treatment_performed, { name: pkg.name, price: pkg.cost, details: packageTreatmentDetails(pkg) }),
                          treatment_items: [...(f.treatment_items || []), { name: pkg.name, price: Number(pkg.cost) || 0 }],
                        }))}
                      />
                    </div>
                  }
                />
                <TreatmentItemsList
                  items={form.treatment_items}
                  onRemove={(idx) => setForm(f => ({ ...f, treatment_items: f.treatment_items.filter((_, i) => i !== idx) }))}
                />
              </div>
              <MedicineTable
                trackUsage
                doctorName={patient?.assigned_doctor}
                items={form.medicine_items}
                onChange={(items) => setForm(f => ({ ...f, medicine_items: items, medicines_given: summarizeMedicineItems(items) }))}
                label="Medicines Given"
              />
              <TextArea label="Diet / Food" value={form.diet} onChange={v => setForm(f => ({ ...f, diet: v }))} placeholder="e.g. Light Ayurvedic diet — khichdi, warm water…" icon={Utensils} />
              <TextArea label="Doctor's Notes / Observations" value={form.doctors_notes} onChange={v => setForm(f => ({ ...f, doctors_notes: v }))} placeholder="Patient response, observations, plan changes…" icon={Stethoscope} />
            </div>

            <button
              onClick={handleSave}
              disabled={saving}
              className="mt-4 px-6 py-2.5 bg-teal-600 text-white rounded-lg hover:bg-teal-700 flex items-center gap-2 text-sm font-medium disabled:opacity-50"
            >
              {saving
                ? <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> Saving…</>
                : <><Save className="w-4 h-4" /> {editingId ? 'Update Record' : 'Save Record'}</>
              }
            </button>
            {editingId && (
              <button
                onClick={handleCancelEdit}
                className="mt-4 ml-3 px-4 py-2.5 border border-gray-300 rounded-lg text-sm hover:bg-gray-100"
              >
                Cancel Edit
              </button>
            )}
          </div>

          {/* ── Past Records ── */}
          <div>
            <h3 className="font-bold text-gray-800 mb-3">
              Progress History
              <span className="ml-2 text-sm font-normal text-gray-500">({entries.length} records)</span>
            </h3>

            {loading ? (
              <div className="text-center py-8 text-gray-400">Loading records…</div>
            ) : entries.length === 0 ? (
              <div className="text-center py-8 text-gray-400 bg-gray-50 rounded-xl border border-dashed border-gray-300">
                No daily progress records yet. Add the first one above.
              </div>
            ) : (
              <div className="space-y-3">
                {entries.map(entry => (
                  <div key={entry.id} className={`border rounded-xl overflow-hidden ${editingId === entry.id ? 'border-teal-400 ring-1 ring-teal-200' : 'border-gray-200'}`}>
                    {/* Row header */}
                    <div
                      className="flex items-center justify-between px-4 py-3 bg-gray-50 cursor-pointer hover:bg-gray-100"
                      onClick={() => setExpandedId(expandedId === entry.id ? null : entry.id)}
                    >
                      <div className="flex items-center gap-4">
                        <span className="font-semibold text-gray-800">
                          {formatDateOnly(entry.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                        </span>
                        <div className="flex items-center gap-3 text-xs text-gray-500">
                          {entry.bp_morning && <span className="bg-red-50 text-red-700 px-2 py-0.5 rounded-full">BP: {entry.bp_morning}</span>}
                          {entry.temperature && <span className="bg-orange-50 text-orange-700 px-2 py-0.5 rounded-full">Temp: {entry.temperature}</span>}
                          {entry.treatment_performed && <span className="bg-teal-50 text-teal-700 px-2 py-0.5 rounded-full">Tx recorded</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={e => { e.stopPropagation(); handleEdit(entry); }}
                          className="p-1.5 text-gray-400 hover:text-teal-600 hover:bg-teal-50 rounded"
                          title="Edit this record"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={e => { e.stopPropagation(); handleDelete(entry.id); }}
                          className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        {expandedId === entry.id ? <ChevronUp className="w-4 h-4 text-gray-400" /> : <ChevronDown className="w-4 h-4 text-gray-400" />}
                      </div>
                    </div>

                    {/* Expanded detail */}
                    {expandedId === entry.id && (
                      <div className="px-4 py-4 grid grid-cols-2 gap-4 text-sm">
                        {/* Vitals */}
                        <div className="col-span-2">
                          <p className="text-xs font-semibold text-teal-700 uppercase tracking-wide mb-2">Vitals</p>
                          <div className="grid grid-cols-3 gap-2">
                            {[
                              ['BP Morning', entry.bp_morning],
                              ['BP Evening', entry.bp_evening],
                              ['Temperature', entry.temperature],
                              ['Pulse', entry.pulse],
                              ['SPO2', entry.spo2],
                              ['Weight', entry.weight],
                            ].map(([label, val]) => val ? (
                              <div key={label} className="bg-gray-50 rounded-lg px-3 py-2">
                                <div className="text-xs text-gray-500">{label}</div>
                                <div className="font-semibold text-gray-800">{val}</div>
                              </div>
                            ) : null)}
                          </div>
                        </div>
                        {entry.treatment_performed && (
                          <div className="col-span-2">
                            <p className="text-xs font-semibold text-gray-500 mb-1">Treatment Performed</p>
                            <p className="text-gray-800 whitespace-pre-wrap">{entry.treatment_performed}</p>
                          </div>
                        )}
                        {entry.medicines_given && (
                          <div className="col-span-2">
                            <p className="text-xs font-semibold text-gray-500 mb-1">Medicines Given</p>
                            <p className="text-gray-800 whitespace-pre-wrap">{entry.medicines_given}</p>
                          </div>
                        )}
                        {entry.diet && (
                          <div>
                            <p className="text-xs font-semibold text-gray-500 mb-1">Diet</p>
                            <p className="text-gray-800 whitespace-pre-wrap">{entry.diet}</p>
                          </div>
                        )}
                        {entry.doctors_notes && (
                          <div>
                            <p className="text-xs font-semibold text-gray-500 mb-1">Doctor's Notes</p>
                            <p className="text-gray-800 whitespace-pre-wrap">{entry.doctors_notes}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default IPDailyProgressModal;
