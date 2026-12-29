import { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { loadDoctors } from '../lib/staff';
import { findDoctorInfo } from '../lib/doctors';
import { withDrPrefix } from '../lib/formatDoctorName';
import { medicineKey, templateNames, templateValues, uniqueNames } from '../lib/medicineTemplates';

const COLLECTION = 'medicine_templates';

const readUser = () => {
  try {
    return JSON.parse(localStorage.getItem('currentUser') || '{}');
  } catch {
    return {};
  }
};

// Which doctors' templates apply here: the signed-in doctor's own, then those of
// the doctor on the case sheet. New templates go to the first of these, so staff
// typing for a doctor save under that doctor.
export const useMedicineTemplates = (sheetDoctorName) => {
  const [templates, setTemplates] = useState([]);
  const [doctorsList, setDoctorsList] = useState([]);
  const [currentUser] = useState(readUser);

  useEffect(() => { loadDoctors().then(setDoctorsList); }, []);

  // Live, so a template saved in one table shows in every other one.
  useEffect(() => onSnapshot(
    collection(db, COLLECTION),
    snap => setTemplates(snap.docs.map(d => ({ ...d.data(), id: d.id }))),
    e => console.error('Error loading medicine templates:', e),
  ), []);

  const doctors = useMemo(() => {
    const names = [
      currentUser.role === 'doctor' ? currentUser.name : '',
      sheetDoctorName === '__manual__' ? '' : sheetDoctorName,
    ];
    const byKey = new Map();
    names.filter(Boolean).forEach(name => {
      // "Dr. Satheesh" and "Satheesh Kumar" must land on the same doctor.
      const full = findDoctorInfo(doctorsList, name)?.name || name;
      const key = medicineKey(full.replace(/^dr\b\.?/i, '').replace(/\./g, ' '));
      if (key && !byKey.has(key)) byKey.set(key, { key, name: withDrPrefix(full) });
    });
    return [...byKey.values()];
  }, [currentUser, sheetDoctorName, doctorsList]);

  // `itemNames` sets the medicines of the template. Without it (saving from a
  // table row) a new template gets `itemName`, and an existing one keeps its own.
  const saveTemplate = async ({ id, itemName, itemNames, values, doctor }) => {
    const existing = id && templates.find(t => t.id === id);
    const names = uniqueNames(itemNames || (existing ? templateNames(existing) : [itemName]));
    const data = {
      doctor_key: doctor.key,
      doctor_name: doctor.name,
      medicine_names: names,
      medicine_key: medicineKey(names[0]),
      medicine_name: names[0],
      ...templateValues(values),
      updated_at: new Date().toISOString(),
      updated_by: currentUser.email || '',
    };
    if (id) {
      await updateDoc(doc(db, COLLECTION, id), data);
      return id;
    }
    const ref = await addDoc(collection(db, COLLECTION), { ...data, created_at: data.updated_at });
    return ref.id;
  };

  const deleteTemplate = (id) => deleteDoc(doc(db, COLLECTION, id));

  return { templates, doctors, saveTemplate, deleteTemplate };
};
