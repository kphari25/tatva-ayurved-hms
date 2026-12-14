import { useState, useRef } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { removeEntryUsage } from '../lib/liquidUsage';
import { today, emptyFollowUp, normFollowUp, entryHasContent, sortFollowUps } from '../lib/followUps';
import { useAutosave } from './useAutosave';

// State of a case sheet's "Follow up" tab (FollowUpTab in caseSheetLog.jsx).
// Follow-ups are saved straight to the case sheet on Add/Update/Delete (only
// the follow_ups field is written), so a returning patient's visit can be
// recorded without having to re-save the rest of the sheet. A new one being
// typed is autosaved as `follow_up_draft` on the same doc; it becomes a real
// entry — and only then touches stock — on "Add Follow up".
//
// The sheet must leave follow_ups and follow_up_draft out of its own saves,
// and call restoreDraft() with any draft it finds when loading.
export const useFollowUps = ({ sheetCollection, patientId, enabled, followUps, setSheet, syncUsage, usageSource }) => {
  const [entry, setEntry] = useState(emptyFollowUp());
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [restored, setRestored] = useState(null); // { saved_at, saved_by } of a draft found on open
  // The new-entry draft is set aside while an existing entry is being edited.
  const stashRef = useRef(null);
  const userEmail = () => JSON.parse(localStorage.getItem('currentUser') || '{}').email || '';

  const persist = async (list) => {
    const sorted = sortFollowUps(list);
    await setDoc(doc(db, sheetCollection, patientId), { follow_ups: sorted, patient_id: patientId }, { merge: true });
    setSheet(prev => ({ ...prev, follow_ups: sorted }));
  };

  // Liquid medicines used at the follow-up come out of internal stock, exactly
  // as on the daily / visit log.
  const sync = (id, data) => syncUsage({ id, date: data.date, items: data.medicine_items, source: usageSource });

  const writeDraft = async (data) => {
    await setDoc(doc(db, sheetCollection, patientId), {
      patient_id: patientId,
      follow_up_draft: entryHasContent(data) ? { data, saved_at: new Date().toISOString(), saved_by: userEmail() } : null,
    }, { merge: true });
  };

  const update = async (id, data) => {
    const now = new Date().toISOString();
    await persist(sortFollowUps(followUps).map(f => (f.id === id ? { ...f, ...data, updated_at: now, updated_by: userEmail() } : f)));
    await sync(id, data);
  };

  const autosave = useAutosave({
    value: entry,
    enabled,
    resetKey: editingId || 'new',
    tone: 'light',
    save: (data) => (editingId ? update(editingId, data) : writeDraft(data)),
  });

  const backToNewEntry = () => {
    setEditingId(null);
    setEntry(stashRef.current || emptyFollowUp());
    stashRef.current = null;
  };

  const save = async () => {
    if (!entry.date) { alert('Please select a date.'); return; }
    // Let any pending autosave land first, so it can't race the save below.
    await autosave.flush();
    try {
      setSaving(true);
      if (editingId) {
        await update(editingId, entry);
        backToNewEntry();
      } else {
        const id = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
        await persist([...sortFollowUps(followUps), { ...entry, id, created_at: new Date().toISOString(), created_by: userEmail() }]);
        await sync(id, entry);
        await writeDraft(emptyFollowUp()); // the draft is now a real entry
        setRestored(null);
        setEntry(emptyFollowUp());
      }
    } catch (e) {
      alert('Error saving follow-up: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  const edit = async (f) => {
    await autosave.flush();
    if (!editingId) stashRef.current = entry;
    setTimeout(() => document.getElementById('followup-entry-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    setEditingId(f.id);
    const { id: _id, created_at: _c, created_by: _cb, updated_at: _u, updated_by: _ub, ...fields } = normFollowUp(f);
    setEntry({ ...fields, date: f.date || today() });
  };

  // "Done": edits are already autosaved into the entry.
  const done = async () => {
    await autosave.flush();
    backToNewEntry();
  };

  const remove = async (id) => {
    if (!window.confirm('Delete this follow-up record?')) return;
    try {
      await autosave.flush(); // nothing may autosave into it once it's gone
      await removeEntryUsage(id); // give back any stock it used
      await persist((followUps || []).filter(f => f.id !== id));
      if (editingId === id) backToNewEntry();
    } catch (e) {
      alert('Error deleting follow-up: ' + e.message);
    }
  };

  const restoreDraft = (draft) => {
    if (!draft?.data) return;
    setEntry({ ...emptyFollowUp(), ...draft.data });
    setRestored(draft);
  };

  const discardDraft = () => { setEntry(emptyFollowUp()); setRestored(null); };

  return { followUps, entry, setEntry, editingId, saving, restored, autosave, save, edit, done, remove, restoreDraft, discardDraft };
};
