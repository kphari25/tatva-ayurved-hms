import React, { useState, useEffect, useRef } from 'react';
import { useAutosave } from './useAutosave';
import EntryFormHeader from './EntryFormHeader';
import { X, Printer, Save, Plus, Trash2, Pencil } from 'lucide-react';
import { db } from '../lib/firebase';
import { doc, getDoc, setDoc, updateDoc, collection, deleteDoc, getDocs, query, where, writeBatch } from 'firebase/firestore';
import TreatmentPickerButton from './TreatmentPickerButton';
import PackagePickerButton, { packageTreatmentDetails } from './PackagePickerButton';
import TreatmentItemsList from './TreatmentItemsList';
import MedicineTable from './MedicineTable';
import HistoryField from './HistoryField';
import { OP_HISTORY_FIELDS, withHistoryDates, withHistoryText } from '../lib/historyUpdates';
import { useWritingCheck } from './useWritingCheck';
import { useDictation } from './useDictation';
import { syncEntryUsage, removeEntryUsage } from '../lib/liquidUsage';
import InvestigationAttachments from './InvestigationAttachments';
import { summarizeMedicineItems } from '../lib/medicineSummary';
import { escapeFields } from '../lib/escapeHtml';
import { loadDoctors } from '../lib/staff';
import { handleContainerEnter, focusFirstField } from '../lib/formKeyNav';
import { formatDateOnly, addDaysToDateString } from '../lib/formatDate';
import { calculateBMI } from '../lib/bmi';
import PrintSectionModal from './PrintSectionModal';
import TreatmentHistoryButton from './TreatmentHistoryButton';
import MedicinesUsedButton from './MedicinesUsedButton';
import { newestFirst } from '../lib/newestFirst';
import { FollowUpTab } from './caseSheetLog';
import { useFollowUps } from './useFollowUps';
import { buildFollowUpPrintHTML } from '../lib/followUps';
import { buildVisitLogHTML, VISIT_LOG_CSS, PAPER_CSS } from '../lib/visitLogPrint';

const PRINT_SECTIONS = [
  { id: 'assessment', label: 'Initial Assessment' },
  { id: 'history', label: 'History & Examination' },
  { id: 'visits', label: 'Visit Log' },
  { id: 'followup', label: 'Follow up' },
];

const TAB_SEQUENCE = ['assessment', 'history'];

const appendTreatment = (currentText, treatment) => {
  const entry = `${treatment.name} (₹${Number(treatment.price || 0).toLocaleString('en-IN')})${treatment.details ? ` — ${treatment.details}` : ''}`;
  return currentText ? `${currentText}, ${entry}` : entry;
};

const HOSPITAL = {
  name: 'Tatva Ayurved',
  tagline: 'Ayurveda for Health & Happiness',
  address: 'Thekkuveedu Lane, Kannur Road, Kozhikode',
  phone: '9895112264, 0495 2766717',
  email: 'info@tatvaayurved.com',
  website: 'www.tatvaayurved.com',
  regNo: 'BFHP03-C110100-00061-2025',
};

const emptyForm = () => ({
  // Dated additions to the history fields — see lib/historyUpdates.js
  history_dates: {},
  history_updates: {},
  department: '',
  case_date: new Date().toISOString().split('T')[0],

  s_d_w_o: '',
  informant: '',
  religion: '',
  marital_status: '',
  socio_economic_status: '',
  occupation: '',
  physician: '',

  admission_date: '',
  admission_time: '',
  discharge_date: '',
  discharge_time: '',

  temperature: '', pulse: '', pulse_regularity: '', bp: '', rr: '',

  height: '', weight: '', bmi: '', nourishment_status: '',
  weight_change_3mo: '', food_intake_declined: '', neuro_physio_problems: '',
  mobility_issues: '', acute_disease_3mo: '', detailed_nutritional_assessment_required: '',
  nutritional_others: '',

  known_allergies: '', presenting_complaints: '', pain_assessment: '',

  history_present_illness: '', history_previous_illness: '', medication_details: '', treatment_details: '',

  dm: '', htn: '', hyperlipidemia: '', ihd: '', thyroid_dysfunction: '',
  comorbidity_other_label: '', comorbidity_other_value: '',

  family_history: '',

  bowel_habits: '', appetite: '', micturition: '', sleep: '', diet: '',
  psycho_social_assessment: '', personal_history_others: '',

  immunization_history: '',

  cycle: '', flow: '', duration: '', interval: '', amount: '', clots: '', pain: '', menstrual_others: '',

  duration_of_marriage: '', g: '', a: '', p: '', l: '', delivery_mode: '',

  known_addictions: '',

  consciousness: '', orientation: '', mobility: '', general_exam_others: '',

  systemic_examination: '',

  prakrithi: '', vikrithi: '', sara: '', samhanana: '', pramana: '', satvam: '', satmyam: '',
  aharasakthi: '', vyayamasakthi: '', vayah: '',
  dosham: '', dushyam: '', agni: '', kalam: '', srotas: '', dasavidha_other: '',

  investigations: '', provisional_diagnosis: '', diagnosis: '', investigation_attachments: [],
  // Follow-up visits, same shape as the IP case sheet's follow_ups
  follow_ups: [],
});

const emptyVisitEntry = () => ({
  date: new Date().toISOString().split('T')[0],
  time: '',
  clinical_findings: '',
  medication_notes: '',
  medicine_items: [],
  treatment_notes: '',
  treatment_items: [],
  treatment_plan: '',
  pain_intensity_score: '',
  treatment_days: 1,
  signed_by: '',
});

// Whether the Visit Log entry form has anything typed in it (the date and
// Treatment Days alone don't count) — a blank form isn't kept as a draft.
const visitHasContent = (f) => {
  if (!f) return false;
  const text = ['time', 'clinical_findings', 'treatment_notes', 'treatment_plan', 'pain_intensity_score', 'signed_by'];
  return text.some(k => String(f[k] ?? '').trim() !== '')
    || (f.treatment_items || []).length > 0
    || (f.medicine_items || []).some(m => m && (m.item_name || m.dose || m.frequency || m.instructions || m.days || m.ml_used));
};

const TREATMENT_DAYS_OPTIONS = Array.from({ length: 15 }, (_, i) => i + 1);

const Field = ({ label, value, onChange, placeholder, type = 'text', readOnly = false }) => (
  <div>
    <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
    <input
      type={type}
      readOnly={readOnly}
      spellCheck
      lang="en"
      className={`w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none ${readOnly ? 'bg-gray-100 text-gray-500' : ''}`}
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
    />
  </div>
);

const SelectField = ({ label, value, onChange, options }) => (
  <div>
    <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
    <select
      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
      value={value}
      onChange={e => onChange(e.target.value)}
    >
      <option value="">—</option>
      {options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
    </select>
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

const SectionTitle = ({ children }) => (
  <h3 className="text-sm font-bold text-gray-800 uppercase tracking-wide pt-3 border-t border-gray-100 first:pt-0 first:border-0">{children}</h3>
);

const fmtDate = (d) => formatDateOnly(d);

// Formats a native <input type="time"> value ("HH:MM", 24-hour) into the
// "hh:mmAM/PM" style used on the printed case sheet and shared with the
// Discharge Summary's Admission/Discharge Time fields.
const fmtTime12h = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return t;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')}${period}`;
};

// ── Print HTML generator ────────────────────────────────────────────────
const buildOPCaseSheetPrintHTML = (rawPatient, rawForm, rawVisitNotes, sectionId = 'all', rawDoctorInfo = {}, paper = 'A4') => {
  // Every user-entered field is escaped once here, so text like "<L4/L5>"
  // prints as typed and can't inject markup or script into the print window.
  const patient = escapeFields(rawPatient);
  const form = escapeFields(withHistoryText(rawForm, OP_HISTORY_FIELDS));
  const visitNotes = (rawVisitNotes || []).map(escapeFields);
  const doctorInfo = escapeFields(rawDoctorInfo);
  const patientName = `${patient?.first_name || ''} ${patient?.last_name || ''}`.trim().toUpperCase();
  const age = patient?.age || '';
  const gender = patient?.gender?.[0]?.toUpperCase() || '';
  const address = [patient?.address, patient?.city, patient?.state, patient?.pincode].filter(Boolean).join(', ');

  const row2 = (l1, v1, l2, v2) => `<tr><td><strong>${l1}</strong></td><td>${v1 || ''}</td><td><strong>${l2}</strong></td><td>${v2 || ''}</td></tr>`;

  const sectionLabel = PRINT_SECTIONS.find(s => s.id === sectionId)?.label;
  const titleText = sectionLabel ? `OP INITIAL ASSESSMENT — ${sectionLabel.toUpperCase()}` : 'OP INITIAL ASSESSMENT';

  const assessmentHTML = `
<div class="section-title">Vital Signs</div>
<table class="grid">
  ${row2('Temperature', form.temperature, 'Pulse', `${form.pulse} ${form.pulse_regularity}`)}
  ${row2('BP', form.bp, 'RR', form.rr)}
</table>

<div class="section-title">Nutritional Screening</div>
<table class="grid">
  ${row2('Height', form.height, 'Weight', form.weight)}
  ${row2('BMI', form.bmi, 'Nourishment Status', form.nourishment_status)}
  ${row2('Weight Gain/Loss in 3 Months', form.weight_change_3mo, 'Food Intake Declined', form.food_intake_declined)}
  ${row2('Neuro Physiological Problems', form.neuro_physio_problems, 'Mobility Issues', form.mobility_issues)}
  ${row2('Acute Disease in Past 3 Months', form.acute_disease_3mo, 'Detailed Assessment Required', form.detailed_nutritional_assessment_required)}
  ${row2('Others', form.nutritional_others, '', '')}
</table>

<div class="section-title">Known Allergies</div>
<p style="white-space:pre-line;">${form.known_allergies}</p>

<div class="section-title">Presenting Complaints with Duration</div>
<p style="white-space:pre-line;">${form.presenting_complaints}</p>

<p><strong>Pain Assessment:</strong> ${form.pain_assessment}</p>`;

  const historyHTML = `
<div class="section-title">History of Present Illness</div>
<p style="white-space:pre-line;">${form.history_present_illness}</p>

<div class="section-title">History of Previous Illness</div>
<p style="white-space:pre-line;">${form.history_previous_illness}</p>

<div class="section-title">Medication Details</div>
<p style="white-space:pre-line;">${form.medication_details}</p>

<div class="section-title">Treatment Details</div>
<p style="white-space:pre-line;">${form.treatment_details}</p>

<div class="section-title">Comorbidities</div>
<table class="grid">
  ${row2('DM', form.dm, 'HTN', form.htn)}
  ${row2('Hyperlipidemia', form.hyperlipidemia, 'IHD', form.ihd)}
  ${row2('Thyroid Dysfunction', form.thyroid_dysfunction, form.comorbidity_other_label || 'Other', form.comorbidity_other_value)}
</table>

<div class="section-title">Family History</div>
<p style="white-space:pre-line;">${form.family_history}</p>

<div class="section-title">Personal History</div>
<table class="grid">
  ${row2('Bowel Habits', form.bowel_habits, 'Appetite', form.appetite)}
  ${row2('Micturition', form.micturition, 'Sleep', form.sleep)}
  ${row2('Diet', form.diet, 'Psycho Social Assessment', form.psycho_social_assessment)}
  ${row2('Others', form.personal_history_others, '', '')}
</table>

<div class="section-title">Immunization History</div>
<p style="white-space:pre-line;">${form.immunization_history}</p>

<div class="section-title">Menstrual History</div>
<table class="grid">
  ${row2('Cycle', form.cycle, 'Flow', form.flow)}
  ${row2('Duration', form.duration, 'Interval', form.interval)}
  ${row2('Amount', form.amount, 'Clots', form.clots)}
  ${row2('Pain', form.pain, 'Others', form.menstrual_others)}
</table>

<div class="section-title">Obstetric History</div>
<table class="grid">
  ${row2('Duration of Marriage', form.duration_of_marriage, 'Delivery Mode', form.delivery_mode)}
  ${row2('G', form.g, 'A', form.a)}
  ${row2('P', form.p, 'L', form.l)}
</table>

<div class="section-title">Known Addictions</div>
<p>${form.known_addictions}</p>

<div class="section-title">General Examination</div>
<table class="grid">
  ${row2('Consciousness', form.consciousness, 'Orientation', form.orientation)}
  ${row2('Mobility', form.mobility, 'Others', form.general_exam_others)}
</table>

<div class="section-title">Systemic Examination</div>
<p style="white-space:pre-line;">${form.systemic_examination}</p>

<div class="section-title">Dasavidha Pareeksha</div>
<table class="grid">
  ${row2('Prakrithi', form.prakrithi, 'Dosham', form.dosham)}
  ${row2('Vikrithi', form.vikrithi, 'Dushyam', form.dushyam)}
  ${row2('Sara', form.sara, 'Agni', form.agni)}
  ${row2('Samhanana', form.samhanana, 'Kalam', form.kalam)}
  ${row2('Pramana', form.pramana, 'Srotas', form.srotas)}
  ${row2('Satvam', form.satvam, 'Any Other', form.dasavidha_other)}
  ${row2('Satmyam', form.satmyam, '', '')}
  ${row2('Aharasakthi', form.aharasakthi, '', '')}
  ${row2('Vyayamasakthi', form.vyayamasakthi, '', '')}
  ${row2('Vayah', form.vayah, '', '')}
</table>

<div class="section-title">Investigations</div>
<p style="white-space:pre-line;">${form.investigations}</p>

<div class="section-title">Provisional Diagnosis</div>
<p>${form.provisional_diagnosis}</p>

<div class="section-title">Diagnosis</div>
<p>${form.diagnosis}</p>`;

  const visitsHTML = `
<div class="section-title">Medication, Treatment &amp; Re-Assessment Log</div>
${buildVisitLogHTML(visitNotes, { fmtDate, fmtTime: fmtTime12h, paper })}`;

  const availableSections = { assessment: assessmentHTML, history: historyHTML, visits: visitsHTML, followup: buildFollowUpPrintHTML(rawForm.follow_ups) };
  const orderedKeys = ['assessment', 'history', 'visits', 'followup'];
  const selectedKeys = sectionId === 'all' ? orderedKeys : orderedKeys.filter(k => k === sectionId);
  const bodyHTML = selectedKeys
    .map((k, i) => (i > 0 ? '<div class="page-break"></div>' : '') + availableSections[k])
    .join('\n');

  // Printing only the Visit Log: just the patient details that were filled in.
  const logOnly = sectionId === 'visits';
  const infoRow = (label, value) => (logOnly && !value ? '' : `<div class="info-row"><span class="info-label">${label}:</span> ${value}</div>`);

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>OP Case Sheet – ${patientName}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; font-size: 11px; color: #000; background: #fff; }
    @page { size: A4; margin: 15mm 12mm; }
    @media print { body { -webkit-print-color-adjust: exact; } }

    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #1a5f4e; padding-bottom: 10px; margin-bottom: 10px; }
    .logo-block { min-width: 160px; }
    .logo-block img { height: 48px; margin-bottom: 4px; }
    .logo-block .brand { font-size: 18px; font-weight: bold; letter-spacing: 1px; color: #1a5f4e; }
    .logo-block .tagline { font-size: 9px; color: #666; }
    .contact-block { text-align: right; font-size: 10px; line-height: 1.6; }
    .contact-block .reg { font-size: 9px; color: #555; }

    .title { text-align: center; font-size: 15px; font-weight: bold; text-decoration: underline; margin: 8px 0 12px; letter-spacing: 1px; }

    .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0; margin-bottom: 10px; }
    .info-left, .info-right { padding: 0 6px; }
    .info-row { display: flex; gap: 4px; margin-bottom: 4px; font-size: 11px; }
    .info-label { font-weight: bold; min-width: 140px; }

    .section-title { font-size: 12px; font-weight: bold; margin: 10px 0 5px; text-transform: uppercase; }
    .page-break { page-break-before: always; }

    table.grid { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 11px; }
    table.grid th, table.grid td { border: 1px solid #aaa; padding: 4px 8px; text-align: left; }
    table.grid th { background: #f0f0f0; font-weight: bold; }

    table.med-table { width: 100%; border-collapse: collapse; font-size: 10px; }
    table.med-table th, table.med-table td { border: 1px solid #ccc; padding: 2px 4px; text-align: left; }
    table.med-table th { background: #f5f5f5; font-weight: 600; }

${VISIT_LOG_CSS}
    /* Signature block follows the content and is kept whole on one page.
       It used to be position:fixed in print, which repeats it on every page
       of a multi-page case sheet and paints it (white background) over the
       clinical rows underneath. */
    .footer { margin-top: 50px; border-top: 2px solid #1a5f4e; padding-top: 10px; display: flex; justify-content: space-between; break-inside: avoid; page-break-inside: avoid; }
    .sig-block { text-align: right; }
    .sig-line { border-top: 1px solid #000; width: 180px; margin-top: 40px; margin-left: auto; margin-bottom: 4px; }
    .sig-block .doctor-name { font-weight: bold; font-size: 11px; }
    .sig-block .reg { font-size: 9px; color: #555; }
    ${logOnly ? '.info-row { font-size: 12px; margin-bottom: 6px; }' : ''}
    ${PAPER_CSS[paper]}
  </style>
</head>
<body>

<div class="header">
  <div class="logo-block">
    <img src="/logo.png" alt="Tatva Ayurved" onerror="this.style.display='none'">
    <div class="brand">TATVA AYURVED</div>
    <div class="tagline">Ayurveda for Health &amp; Happiness</div>
  </div>
  <div class="contact-block">
    📍 ${HOSPITAL.address}<br>
    📞 ${HOSPITAL.phone}<br>
    ✉ ${HOSPITAL.email}<br>
    🌐 ${HOSPITAL.website}<br>
    <span class="reg">Reg No: ${HOSPITAL.regNo}</span>
  </div>
</div>

<div class="title">${titleText}</div>

<div class="info-grid">
  <div class="info-left">
    ${infoRow('Name of Patient', patientName)}
    ${infoRow('Age / Sex', [age, gender].filter(Boolean).join(' / '))}
    ${infoRow('Address', address)}
    ${infoRow('S/D/W/o', form.s_d_w_o)}
    ${infoRow('Informant', form.informant)}
    ${infoRow('Occupation', form.occupation)}
    ${infoRow('Religion', form.religion)}
    ${infoRow('Marital Status', form.marital_status)}
    ${infoRow('Socio-Economic Status', form.socio_economic_status)}
  </div>
  <div class="info-right">
    ${infoRow('MRD No', patient?.mrd_number || '')}
    ${infoRow('Phone', patient?.phone || '')}
    ${infoRow('Department', form.department)}
    ${infoRow('Physician', `${form.physician || ''}${doctorInfo.designation ? ` (${doctorInfo.designation})` : ''}`)}
    ${infoRow('Date', fmtDate(form.case_date))}
    ${infoRow('Time', form.admission_time ? fmtTime12h(form.admission_time) : '')}
  </div>
</div>

${bodyHTML}

<div class="footer">
  <div></div>
  <div class="sig-block">
    <div class="sig-line"></div>
    ${doctorInfo.name ? `<p class="doctor-name">Dr. ${doctorInfo.name}</p>` : ''}
    ${doctorInfo.designation ? `<p class="reg">${doctorInfo.designation}</p>` : ''}
    ${doctorInfo.qualification ? `<p class="reg">${doctorInfo.qualification}</p>` : ''}
    ${doctorInfo.registrationNumber ? `<p class="reg">Reg No: ${doctorInfo.registrationNumber}</p>` : ''}
    <p style="font-size:10px;margin-top:2px;">Signature of Physician</p>
  </div>
</div>

</body>
</html>`;
};

// ── Main Modal ──────────────────────────────────────────────────────────
const OPCaseSheetModal = ({ patient, onClose }) => {
  const patientId = patient?.id || patient?.firebaseId;
  const [form, setForm] = useState(emptyForm());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('assessment');

  const [visitNotes, setVisitNotes] = useState([]);
  const [loadingVisits, setLoadingVisits] = useState(false);
  const [visitForm, setVisitForm] = useState(emptyVisitEntry());
  const [savingVisit, setSavingVisit] = useState(false);
  const [editingVisitId, setEditingVisitId] = useState(null);
  const [restoredDraft, setRestoredDraft] = useState(null); // { saved_at, saved_by } of a draft found on open
  const [doctors, setDoctors] = useState([]);
  const [showPrintOptions, setShowPrintOptions] = useState(false);
  const tabContainerRef = useRef(null);

  useEffect(() => {
    loadCaseSheet();
    loadVisitNotes();
    loadDoctors().then(setDoctors);
  }, []);

  useEffect(() => {
    if (!loading) focusFirstField(tabContainerRef.current);
  }, [activeTab, loading]);

  useEffect(() => {
    const bmi = calculateBMI(form.height, form.weight);
    if (bmi !== form.bmi) setForm(prev => ({ ...prev, bmi }));
  }, [form.height, form.weight]);

  const advanceTab = (currentId) => {
    const idx = TAB_SEQUENCE.indexOf(currentId);
    if (idx >= 0 && idx < TAB_SEQUENCE.length - 1) setActiveTab(TAB_SEQUENCE[idx + 1]);
  };

  const loadCaseSheet = async () => {
    try {
      setLoading(true);
      const snap = await getDoc(doc(db, 'op_case_sheets', patientId));
      if (snap.exists()) {
        const data = snap.data();
        // Older case sheets stored a single combined "treatment_medication_details" field.
        if (!data.treatment_details && data.treatment_medication_details) {
          data.treatment_details = data.treatment_medication_details;
        }
        // An unfinished new Visit Log entry (autosaved draft) lives on the
        // sheet doc but not in `form`, so the sheet's own saves can't
        // overwrite a newer draft with the copy loaded here.
        const { visit_draft: visitDraft, follow_up_draft: followUpDraft, ...sheet } = data;
        followUp.restoreDraft(followUpDraft);
        setForm(prev => ({ ...prev, ...withHistoryDates(sheet, OP_HISTORY_FIELDS, sheet.case_date) }));
        if (visitDraft?.data) {
          setVisitForm({ ...emptyVisitEntry(), ...visitDraft.data });
          setRestoredDraft(visitDraft);
        }
      } else {
        setForm(prev => ({ ...prev, physician: patient?.assigned_doctor || '' }));
      }
    } catch (e) {
      console.error('Error loading OP case sheet:', e);
    } finally {
      setLoading(false);
    }
  };

  const loadVisitNotes = async () => {
    if (!patientId) return;
    try {
      setLoadingVisits(true);
      // Sorted client-side rather than via orderBy() — combining it with the
      // where() above needs a Firestore composite index that isn't set up,
      // which made this query fail silently and the tab always look empty.
      const q = query(collection(db, 'op_visit_notes'), where('patient_id', '==', patientId));
      const snap = await getDocs(q);
      const notes = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      notes.sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
      setVisitNotes(notes);
    } catch (e) {
      console.error('Error loading visit notes:', e);
    } finally {
      setLoadingVisits(false);
    }
  };

  const set = (key, val) => setForm(prev => ({ ...prev, [key]: val }));

  const hasUnsavedVisitEntry = () => activeTab === 'visits' && !editingVisitId && visitHasContent(visitForm);

  // created_at of a brand-new sheet, remembered across autosaves so each
  // save doesn't stamp a fresh creation time.
  const createdRef = useRef(null);

  // Writes the sheet. Used by both the Save button and autosave. follow_ups is
  // left out: it's saved on its own (useFollowUps), and writing a stale copy
  // here could undo a follow-up added while this save was in flight.
  const writeSheet = async (data) => {
    const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
    const now = new Date().toISOString();
    const createdAt = data.created_at || createdRef.current || now;
    const { follow_ups: _omit, visit_draft: _vd, follow_up_draft: _fd, ...fields } = data;
    await setDoc(doc(db, 'op_case_sheets', patientId), {
      ...fields,
      patient_id: patientId,
      patient_name: `${patient?.first_name || ''} ${patient?.last_name || ''}`.trim(),
      mrd_number: patient?.mrd_number || '',
      updated_at: now,
      updated_by: currentUser.email || '',
      created_at: createdAt,
      created_by: data.created_by || currentUser.email || '',
    }, { merge: true });
    createdRef.current = createdAt;
  };

  // Autosave while the sheet is open (Initial Assessment and History &
  // Examination; the Visit Log entry form has its own, visitAutosave).
  const autosave = useAutosave({
    value: form,
    enabled: !loading && !!patientId,
    save: writeSheet,
    ignoreKeys: ['bmi', 'follow_ups'],
  });

  const handleSave = async () => {
    // The header Save button only writes Initial Assessment / History &
    // Examination — it doesn't know about the separate "Add Entry" form on
    // the Visit Log tab. Without this check, text typed there but saved via
    // this button instead of "Add Entry" is silently discarded.
    if (hasUnsavedVisitEntry()) {
      const proceed = window.confirm(
        'The Visit Log entry on this tab hasn\'t been added to the log yet.\n\n' +
        'It is kept as a draft, but this Save button only saves the Initial Assessment and History & Examination sections — the entry only goes into the Visit Log when you click "Add Entry".\n\n' +
        'Click OK to save the case sheet anyway (the entry stays a draft), or Cancel to go back and click "Add Entry" first.'
      );
      if (!proceed) return;
    }
    try {
      setSaving(true);
      await writeSheet(form);
      autosave.markSaved();
      alert('✅ Case sheet saved!');
    } catch (e) {
      alert('Error saving: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  // Save anything outstanding before the sheet closes.
  const closeAfterSaving = async () => {
    const results = await Promise.all([autosave.flush(), visitAutosave.flush(), followUp.autosave.flush()]);
    const ok = results.every(Boolean);
    if (!ok && !window.confirm('Your latest changes could not be saved (check the connection).\n\nClose the case sheet anyway and lose them?')) return;
    onClose();
  };

  // Internal liquid-stock tracking (ml used) for a visit entry — a failure here
  // is reported but never blocks the entry itself from being saved.
  const syncUsageSafely = async ({ id, date, items, source = 'op_visit_log' }) => {
    try {
      await syncEntryUsage({
        id, source, date, patient_id: patientId,
        patient_name: `${patient?.first_name || ''} ${patient?.last_name || ''}`.trim(),
        mrd_number: patient?.mrd_number || patient?.patient_number || '', ip_number: patient?.ip_number || '',
      }, items || []);
    } catch (e) {
      console.error('Stock usage update failed:', e);
      alert('Entry saved, but updating the medicine stock failed: ' + e.message);
    }
  };

  // ── Visit Log entry autosave ──
  // A NEW entry being typed is autosaved as a draft on the case sheet doc
  // (visit_draft) and restored when the sheet is reopened; it only becomes a
  // real entry — and only then touches stock — on "Add Entry". An EXISTING
  // entry being edited is saved straight into that entry.
  const writeVisitDraft = async (data) => {
    const email = JSON.parse(localStorage.getItem('currentUser') || '{}').email || '';
    await setDoc(doc(db, 'op_case_sheets', patientId), {
      patient_id: patientId,
      visit_draft: visitHasContent(data) ? { data, saved_at: new Date().toISOString(), saved_by: email } : null,
    }, { merge: true });
  };

  const updateVisitEntry = async (id, data) => {
    const { treatment_days: _td, ...entryFields } = data;
    const email = JSON.parse(localStorage.getItem('currentUser') || '{}').email || '';
    await updateDoc(doc(db, 'op_visit_notes', id), { ...entryFields, updated_at: new Date().toISOString(), updated_by: email });
    await syncUsageSafely({ id, date: entryFields.date, items: entryFields.medicine_items });
    setVisitNotes(prev => prev.map(v => (v.id === id ? { ...v, ...entryFields } : v)));
  };

  const visitAutosave = useAutosave({
    value: visitForm,
    enabled: !loading && !!patientId,
    resetKey: editingVisitId || 'new',
    tone: 'light',
    save: (data) => (editingVisitId ? updateVisitEntry(editingVisitId, data) : writeVisitDraft(data)),
  });

  // The new-entry draft is set aside while an existing entry is being edited,
  // and put back in the form afterwards.
  const visitStashRef = useRef(null);

  const handleSaveVisitNote = async () => {
    if (!visitForm.date) { alert('Please select a date.'); return; }
    // Let any pending autosave land first, so it can't race the save below.
    await visitAutosave.flush();
    try {
      setSavingVisit(true);
      const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
      const now = new Date().toISOString();
      const { treatment_days, ...entryFields } = visitForm;

      if (editingVisitId) {
        await updateDoc(doc(db, 'op_visit_notes', editingVisitId), {
          ...entryFields,
          updated_at: now,
          updated_by: currentUser.email || '',
        });
        await syncUsageSafely({ id: editingVisitId, date: entryFields.date, items: entryFields.medicine_items });
      } else {
        // "Treatment Days" pre-schedules one entry per consecutive day, all
        // starting with the same findings/medication/treatment — the doctor
        // then edits each day's entry individually as that day happens.
        const days = Math.max(1, Math.min(15, Number(treatment_days) || 1));
        const groupId = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
        const batch = writeBatch(db);
        const created = [];
        for (let i = 0; i < days; i++) {
          const ref = doc(collection(db, 'op_visit_notes'));
          created.push({ id: ref.id, date: addDaysToDateString(visitForm.date, i) });
          batch.set(ref, {
            ...entryFields,
            date: addDaysToDateString(visitForm.date, i),
            patient_id: patientId,
            patient_name: `${patient?.first_name || ''} ${patient?.last_name || ''}`.trim(),
            treatment_group_id: groupId,
            day_number: i + 1,
            total_days: days,
            created_at: now,
            created_by: currentUser.email || '',
          });
        }
        await batch.commit();
        for (const c of created) await syncUsageSafely({ id: c.id, date: c.date, items: entryFields.medicine_items });
        await writeVisitDraft(emptyVisitEntry()); // the draft is now a real entry
        setRestoredDraft(null);
      }

      setVisitForm(editingVisitId ? (visitStashRef.current || emptyVisitEntry()) : emptyVisitEntry());
      visitStashRef.current = null;
      setEditingVisitId(null);
      await loadVisitNotes();
    } catch (e) {
      alert('Error saving visit entry: ' + e.message);
    } finally {
      setSavingVisit(false);
    }
  };

  // The entry form sits above the (possibly long) list of entries, so jump to
  // it after loading the entry — otherwise clicking the pencil appears to do
  // nothing because the form being edited is off-screen.
  const scrollToForm = (formId) => setTimeout(() => {
    document.getElementById(formId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 50);

  const handleEditVisitNote = async (entry) => {
    await visitAutosave.flush(); // finish saving whatever was being typed
    if (!editingVisitId) visitStashRef.current = visitForm;
    scrollToForm('visit-entry-form');
    setEditingVisitId(entry.id);
    setVisitForm({
      date: entry.date || new Date().toISOString().split('T')[0],
      time: entry.time || '',
      clinical_findings: entry.clinical_findings || '',
      medication_notes: entry.medication_notes || '',
      medicine_items: entry.medicine_items || [],
      treatment_notes: entry.treatment_notes || '',
      treatment_items: entry.treatment_items || [],
      treatment_plan: entry.treatment_plan || '',
      pain_intensity_score: entry.pain_intensity_score || '',
      treatment_days: 1,
      signed_by: entry.signed_by || '',
    });
  };

  // "Done": edits are already autosaved into the entry; go back to the new-entry form.
  const handleCancelEditVisit = async () => {
    await visitAutosave.flush();
    setEditingVisitId(null);
    setVisitForm(visitStashRef.current || emptyVisitEntry());
    visitStashRef.current = null;
  };

  const handleDeleteVisitNote = async (id) => {
    if (!window.confirm('Remove this visit entry?')) return;
    try {
      await visitAutosave.flush(); // nothing may autosave into it once it's gone
      await removeEntryUsage(id);
      await deleteDoc(doc(db, 'op_visit_notes', id));
      setVisitNotes(prev => prev.filter(v => v.id !== id));
      if (editingVisitId === id) {
        setEditingVisitId(null);
        setVisitForm(visitStashRef.current || emptyVisitEntry());
        visitStashRef.current = null;
      }
    } catch (e) {
      alert('Error deleting entry: ' + e.message);
    }
  };

  const followUp = useFollowUps({
    sheetCollection: 'op_case_sheets', patientId, enabled: !loading && !!patientId,
    followUps: form.follow_ups, setSheet: setForm, syncUsage: syncUsageSafely, usageSource: 'op_follow_up',
  });

  const handlePrint = (sectionId = 'all', paper = 'A4') => {
    const matchedDoctor = doctors.find(d => d.name === form.physician);
    const doctorInfo = matchedDoctor ? {
      name: form.physician.replace(/^Dr\.?\s*/i, ''),
      qualification: matchedDoctor.qualification || '',
      designation: matchedDoctor.designation || '',
      registrationNumber: matchedDoctor.isDoctor ? (matchedDoctor.registrationNumber || '') : '',
    } : {};
    const html = buildOPCaseSheetPrintHTML(patient, form, visitNotes, sectionId, doctorInfo, paper);
    const win = window.open('', '_blank');
    if (!win) { alert('Please allow pop-ups for this site to print.'); return; }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 500);
  };

  const tabs = [
    { id: 'assessment', label: 'Initial Assessment' },
    { id: 'history', label: 'History & Examination' },
    { id: 'visits', label: `Visit Log ${visitNotes.length > 0 ? `(${visitNotes.length})` : ''}` },
    { id: 'followup', label: `Follow up ${form.follow_ups?.length > 0 ? `(${form.follow_ups.length})` : ''}` },
  ];

  return (
    <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50 p-3">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-5xl max-h-[95vh] flex flex-col">
        {/* Header */}
        <div className="flex-shrink-0 flex items-center justify-between px-6 py-4 border-b border-gray-200 bg-teal-700 rounded-t-xl">
          <div>
            <h2 className="text-xl font-bold text-white">OP Case Sheet</h2>
            <p className="text-teal-200 text-sm mt-0.5">
              {patient?.first_name} {patient?.last_name}
              {patient?.mrd_number && <span className="ml-2 font-mono">MRD: {patient.mrd_number}</span>}
            </p>
            {!loading && <div className="mt-1">{autosave.indicator}</div>}
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setShowPrintOptions(true)}
              className="flex items-center gap-2 px-4 py-2 bg-white text-teal-700 rounded-lg hover:bg-teal-50 font-medium text-sm"
            >
              <Printer className="w-4 h-4" /> Print
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-2 px-4 py-2 bg-teal-500 text-white rounded-lg hover:bg-teal-400 font-medium text-sm disabled:opacity-60"
            >
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save'}
            </button>
            <button onClick={closeAfterSaving} className="p-2 text-white hover:bg-teal-600 rounded-lg" title="Close (unsaved changes are saved first)">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex-shrink-0 flex border-b border-gray-200 bg-gray-50 overflow-x-auto">
          {tabs.map(t => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`px-5 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${activeTab === t.id ? 'border-teal-600 text-teal-700 bg-white' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
          {loading ? (
            <div className="text-center py-8 text-gray-400">Loading case sheet…</div>
          ) : (
            <>
              {/* ── INITIAL ASSESSMENT ── */}
              {activeTab === 'assessment' && (
                <div className="space-y-5" ref={tabContainerRef} onKeyDown={e => handleContainerEnter(e, () => advanceTab('assessment'))}>
                  <div className="bg-teal-50 border border-teal-200 rounded-xl p-4 grid grid-cols-4 gap-3 text-sm">
                    <div>
                      <p className="text-xs text-teal-600 font-semibold uppercase mb-0.5">Patient Name</p>
                      <p className="font-bold text-gray-900">{patient?.first_name} {patient?.last_name}</p>
                    </div>
                    <div>
                      <p className="text-xs text-teal-600 font-semibold uppercase mb-0.5">MRD Number</p>
                      <p className="font-bold text-gray-900 font-mono">{patient?.mrd_number || '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-teal-600 font-semibold uppercase mb-0.5">Age / Sex</p>
                      <p className="font-bold text-gray-900">{patient?.age || '—'} / {patient?.gender || '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-teal-600 font-semibold uppercase mb-0.5">Phone</p>
                      <p className="font-bold text-gray-900">{patient?.phone || '—'}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-4">
                    <Field label="Department" value={form.department} onChange={v => set('department', v)} />
                    <Field label="Date" type="date" value={form.case_date} onChange={v => set('case_date', v)} />
                    <Field label="Time" type="time" value={form.admission_time} onChange={v => set('admission_time', v)} />
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Physician</label>
                      <select
                        value={form.physician}
                        onChange={e => set('physician', e.target.value)}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                      >
                        <option value="">Select Doctor</option>
                        {doctors.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
                        {form.physician && !doctors.some(d => d.name === form.physician) && (
                          <option value={form.physician}>{form.physician}</option>
                        )}
                      </select>
                    </div>
                  </div>

                  <SectionTitle>Demographics</SectionTitle>
                  <div className="grid grid-cols-3 gap-4">
                    <Field label="S/D/W/o" value={form.s_d_w_o} onChange={v => set('s_d_w_o', v)} placeholder="Son/Daughter/Wife of" />
                    <Field label="Informant (if applicable)" value={form.informant} onChange={v => set('informant', v)} />
                    <Field label="Religion" value={form.religion} onChange={v => set('religion', v)} />
                    <SelectField label="Marital Status" value={form.marital_status} onChange={v => set('marital_status', v)} options={['Married', 'Single']} />
                    <SelectField label="Socio-Economic Status" value={form.socio_economic_status} onChange={v => set('socio_economic_status', v)} options={['L', 'M', 'H']} />
                    <Field label="Occupation" value={form.occupation} onChange={v => set('occupation', v)} />
                  </div>

                  <SectionTitle>Vital Signs</SectionTitle>
                  <div className="grid grid-cols-4 gap-4">
                    <Field label="Temperature (°F)" value={form.temperature} onChange={v => set('temperature', v)} />
                    <Field label="Pulse (/min)" value={form.pulse} onChange={v => set('pulse', v)} />
                    <SelectField label="Pulse Regularity" value={form.pulse_regularity} onChange={v => set('pulse_regularity', v)} options={['Regular', 'Irregular']} />
                    <Field label="BP (mmHg)" value={form.bp} onChange={v => set('bp', v)} />
                    <Field label="RR (/min)" value={form.rr} onChange={v => set('rr', v)} />
                  </div>

                  <SectionTitle>Nutritional Screening</SectionTitle>
                  <div className="grid grid-cols-3 gap-4">
                    <Field label="Height (cm)" value={form.height} onChange={v => set('height', v)} />
                    <Field label="Weight (kg)" value={form.weight} onChange={v => set('weight', v)} />
                    <Field label="BMI" value={form.bmi} onChange={v => set('bmi', v)} readOnly placeholder="Auto-calculated" />
                    <SelectField label="Nourishment Status" value={form.nourishment_status} onChange={v => set('nourishment_status', v)} options={['Malnourished', 'Moderately Nourished', 'Well Nourished']} />
                    <SelectField label="Weight Gain/Loss in Last 3 Months" value={form.weight_change_3mo} onChange={v => set('weight_change_3mo', v)} options={['Yes', 'No']} />
                    <SelectField label="Food Intake Declined (3 Months)" value={form.food_intake_declined} onChange={v => set('food_intake_declined', v)} options={['Yes', 'No']} />
                    <SelectField label="Neuro Physiological Problems" value={form.neuro_physio_problems} onChange={v => set('neuro_physio_problems', v)} options={['Yes', 'No']} />
                    <SelectField label="Mobility Issues" value={form.mobility_issues} onChange={v => set('mobility_issues', v)} options={['Yes', 'No']} />
                    <SelectField label="Acute Disease in Past 3 Months" value={form.acute_disease_3mo} onChange={v => set('acute_disease_3mo', v)} options={['Yes', 'No']} />
                    <SelectField label="Detailed Nutritional Assessment Required" value={form.detailed_nutritional_assessment_required} onChange={v => set('detailed_nutritional_assessment_required', v)} options={['Yes', 'No']} />
                    <Field label="Others" value={form.nutritional_others} onChange={v => set('nutritional_others', v)} />
                  </div>

                  <TextArea label="Known Allergies (including medication)" rows={2} value={form.known_allergies} onChange={v => set('known_allergies', v)} />
                  <TextArea label="Presenting Complaints with Duration" rows={3} value={form.presenting_complaints} onChange={v => set('presenting_complaints', v)} />
                  <div className="grid grid-cols-3 gap-4">
                    <Field label="Pain Assessment (Score)" value={form.pain_assessment} onChange={v => set('pain_assessment', v)} />
                  </div>
                </div>
              )}

              {/* ── HISTORY & EXAMINATION ── */}
              {activeTab === 'history' && (
                <div className="space-y-5" ref={tabContainerRef} onKeyDown={e => handleContainerEnter(e, () => advanceTab('history'))}>
                  <HistoryField Editor={TextArea} form={form} setForm={setForm} field="history_present_illness" label="History of Present Illness" rows={3} value={form.history_present_illness} onChange={v => set('history_present_illness', v)} />
                  <HistoryField Editor={TextArea} form={form} setForm={setForm} field="history_previous_illness" label="History of Previous Illness" rows={3} value={form.history_previous_illness} onChange={v => set('history_previous_illness', v)} />
                  <HistoryField Editor={TextArea} form={form} setForm={setForm} field="medication_details"
                    label="Medication Details"
                    rows={3}
                    value={form.medication_details}
                    onChange={v => set('medication_details', v)}
                    placeholder="Medications reported by the patient (as told to you) — the structured, per-visit medication list is entered in the Visit Log tab."
                  />
                  <TextArea
                    label="Treatment Details"
                    rows={3}
                    value={form.treatment_details}
                    onChange={v => set('treatment_details', v)}
                    placeholder="Treatment history reported by the patient — the structured, per-visit treatment list is entered in the Visit Log tab."
                  />

                  <SectionTitle>Comorbidities</SectionTitle>
                  <div className="grid grid-cols-3 gap-4">
                    <Field label="DM" value={form.dm} onChange={v => set('dm', v)} placeholder="✓ / ✗" />
                    <Field label="HTN" value={form.htn} onChange={v => set('htn', v)} placeholder="✓ / ✗" />
                    <Field label="Hyperlipidemia" value={form.hyperlipidemia} onChange={v => set('hyperlipidemia', v)} placeholder="✓ / ✗" />
                    <Field label="IHD" value={form.ihd} onChange={v => set('ihd', v)} placeholder="✓ / ✗" />
                    <Field label="Thyroid Dysfunction" value={form.thyroid_dysfunction} onChange={v => set('thyroid_dysfunction', v)} placeholder="✓ / ✗" />
                    <div className="flex gap-2">
                      <Field label="Other Condition" value={form.comorbidity_other_label} onChange={v => set('comorbidity_other_label', v)} />
                      <Field label="Value" value={form.comorbidity_other_value} onChange={v => set('comorbidity_other_value', v)} placeholder="✓ / ✗" />
                    </div>
                  </div>

                  <HistoryField Editor={TextArea} form={form} setForm={setForm} field="family_history" label="Family History" rows={2} value={form.family_history} onChange={v => set('family_history', v)} />

                  <SectionTitle>Personal History</SectionTitle>
                  <div className="grid grid-cols-3 gap-4">
                    <Field label="Bowel Habits" value={form.bowel_habits} onChange={v => set('bowel_habits', v)} />
                    <Field label="Appetite" value={form.appetite} onChange={v => set('appetite', v)} />
                    <Field label="Micturition" value={form.micturition} onChange={v => set('micturition', v)} />
                    <Field label="Sleep" value={form.sleep} onChange={v => set('sleep', v)} />
                    <SelectField label="Diet" value={form.diet} onChange={v => set('diet', v)} options={['Veg', 'Non Veg', 'Mixed']} />
                    <Field label="Psycho Social Assessment" value={form.psycho_social_assessment} onChange={v => set('psycho_social_assessment', v)} />
                    <Field label="Others" value={form.personal_history_others} onChange={v => set('personal_history_others', v)} />
                  </div>

                  <TextArea label="Immunization History" rows={2} value={form.immunization_history} onChange={v => set('immunization_history', v)} />

                  <SectionTitle>Menstrual History</SectionTitle>
                  <div className="grid grid-cols-4 gap-4">
                    <SelectField label="Cycle" value={form.cycle} onChange={v => set('cycle', v)} options={['Regular', 'Irregular']} />
                    <SelectField label="Flow" value={form.flow} onChange={v => set('flow', v)} options={['Normal', 'Less', 'More', 'Irregular']} />
                    <Field label="Duration" value={form.duration} onChange={v => set('duration', v)} />
                    <Field label="Interval" value={form.interval} onChange={v => set('interval', v)} />
                    <Field label="Amount" value={form.amount} onChange={v => set('amount', v)} />
                    <Field label="Clots" value={form.clots} onChange={v => set('clots', v)} />
                    <Field label="Pain" value={form.pain} onChange={v => set('pain', v)} />
                    <Field label="Others" value={form.menstrual_others} onChange={v => set('menstrual_others', v)} />
                  </div>

                  <SectionTitle>Obstetric History</SectionTitle>
                  <div className="grid grid-cols-4 gap-4">
                    <Field label="Duration of Marriage" value={form.duration_of_marriage} onChange={v => set('duration_of_marriage', v)} />
                    <Field label="G" value={form.g} onChange={v => set('g', v)} />
                    <Field label="A" value={form.a} onChange={v => set('a', v)} />
                    <Field label="P" value={form.p} onChange={v => set('p', v)} />
                    <Field label="L" value={form.l} onChange={v => set('l', v)} />
                    <SelectField label="Delivery Mode" value={form.delivery_mode} onChange={v => set('delivery_mode', v)} options={['NVD', 'CS']} />
                  </div>

                  <TextArea label="Known Addictions" rows={2} value={form.known_addictions} onChange={v => set('known_addictions', v)} />

                  <SectionTitle>General Examination</SectionTitle>
                  <div className="grid grid-cols-3 gap-4">
                    <SelectField label="Consciousness" value={form.consciousness} onChange={v => set('consciousness', v)} options={['Conscious', 'Unconsciousness']} />
                    <SelectField label="Orientation" value={form.orientation} onChange={v => set('orientation', v)} options={['Oriented', 'Disoriented']} />
                    <SelectField label="Mobility" value={form.mobility} onChange={v => set('mobility', v)} options={['Normal', 'Restricted', 'Wheel Chair', 'Bedridden']} />
                    <Field label="Others" value={form.general_exam_others} onChange={v => set('general_exam_others', v)} />
                  </div>

                  <TextArea label="Systemic Examination" rows={3} value={form.systemic_examination} onChange={v => set('systemic_examination', v)} />

                  <SectionTitle>Dasavidha Pareeksha</SectionTitle>
                  <div className="grid grid-cols-5 gap-3">
                    <Field label="Prakrithi" value={form.prakrithi} onChange={v => set('prakrithi', v)} />
                    <Field label="Vikrithi" value={form.vikrithi} onChange={v => set('vikrithi', v)} />
                    <Field label="Sara" value={form.sara} onChange={v => set('sara', v)} />
                    <Field label="Samhanana" value={form.samhanana} onChange={v => set('samhanana', v)} />
                    <Field label="Pramana" value={form.pramana} onChange={v => set('pramana', v)} />
                    <Field label="Satvam" value={form.satvam} onChange={v => set('satvam', v)} />
                    <Field label="Satmyam" value={form.satmyam} onChange={v => set('satmyam', v)} />
                    <Field label="Aharasakthi" value={form.aharasakthi} onChange={v => set('aharasakthi', v)} />
                    <Field label="Vyayamasakthi" value={form.vyayamasakthi} onChange={v => set('vyayamasakthi', v)} />
                    <Field label="Vayah" value={form.vayah} onChange={v => set('vayah', v)} />
                    <Field label="Dosham" value={form.dosham} onChange={v => set('dosham', v)} />
                    <Field label="Dushyam" value={form.dushyam} onChange={v => set('dushyam', v)} />
                    <Field label="Agni" value={form.agni} onChange={v => set('agni', v)} />
                    <Field label="Kalam" value={form.kalam} onChange={v => set('kalam', v)} />
                    <Field label="Srotas" value={form.srotas} onChange={v => set('srotas', v)} />
                    <Field label="Any Other" value={form.dasavidha_other} onChange={v => set('dasavidha_other', v)} />
                  </div>

                  <TextArea label="Investigations (Done / Suggested)" rows={3} value={form.investigations} onChange={v => set('investigations', v)} />
                  <InvestigationAttachments
                    patientId={patientId}
                    attachments={form.investigation_attachments}
                    onChange={(items) => set('investigation_attachments', items)}
                  />
                  <div className="grid grid-cols-2 gap-4">
                    <Field label="Provisional Diagnosis" value={form.provisional_diagnosis} onChange={v => set('provisional_diagnosis', v)} />
                    <Field label="Diagnosis" value={form.diagnosis} onChange={v => set('diagnosis', v)} />
                  </div>
                </div>
              )}

              {/* ── VISIT LOG ── */}
              {activeTab === 'visits' && (
                <div className="space-y-5">
                  <div className="flex justify-end gap-2">
                    <MedicinesUsedButton
                      patient={patient}
                      beforeOpen={async () => (await Promise.all([visitAutosave.flush(), followUp.autosave.flush()])).every(Boolean)}
                    />
                    <TreatmentHistoryButton
                      patient={patient}
                      beforeOpen={async () => (await Promise.all([visitAutosave.flush(), followUp.autosave.flush()])).every(Boolean)}
                    />
                  </div>
                  <div id="visit-entry-form" className={`border rounded-xl p-4 bg-gray-50 ${editingVisitId ? 'border-teal-400 ring-2 ring-teal-200' : 'border-gray-200'}`} ref={tabContainerRef} onKeyDown={e => handleContainerEnter(e)}>
                    <EntryFormHeader
                      title={editingVisitId ? `Editing Entry — ${fmtDate(visitForm.date)}${visitForm.time ? ` ${fmtTime12h(visitForm.time)}` : ''}` : 'Add Visit Entry'}
                      editing={!!editingVisitId}
                      autosave={visitAutosave}
                      hasContent={visitHasContent(visitForm)}
                      restored={!editingVisitId && visitHasContent(visitForm) ? restoredDraft : null}
                      addLabel="Add Entry"
                      onDiscard={() => { setVisitForm(emptyVisitEntry()); setRestoredDraft(null); }}
                    />
                    <div className="grid grid-cols-4 gap-3 mb-3">
                      <Field label="Date" type="date" value={visitForm.date} onChange={v => setVisitForm(p => ({ ...p, date: v }))} />
                      <Field label="Time" type="time" value={visitForm.time} onChange={v => setVisitForm(p => ({ ...p, time: v }))} />
                      <Field label="Pain Intensity Score" value={visitForm.pain_intensity_score} onChange={v => setVisitForm(p => ({ ...p, pain_intensity_score: v }))} />
                      {!editingVisitId && (
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Treatment Days</label>
                          <select
                            value={visitForm.treatment_days}
                            onChange={e => setVisitForm(p => ({ ...p, treatment_days: Number(e.target.value) }))}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                          >
                            {TREATMENT_DAYS_OPTIONS.map(n => <option key={n} value={n}>{n} day{n > 1 ? 's' : ''}</option>)}
                          </select>
                        </div>
                      )}
                    </div>
                    {!editingVisitId && visitForm.treatment_days > 1 && (
                      <p className="text-xs text-teal-700 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2 mb-3">
                        This will create {visitForm.treatment_days} entries, one per day from {fmtDate(visitForm.date)} to {fmtDate(addDaysToDateString(visitForm.date, visitForm.treatment_days - 1))}, so you can fill in each day's findings and medication as treatment progresses.
                      </p>
                    )}
                    <div className="space-y-3 mb-3">
                      <TextArea label="Clinical Findings" rows={2} value={visitForm.clinical_findings} onChange={v => setVisitForm(p => ({ ...p, clinical_findings: v }))} />
                      <MedicineTable
                        trackUsage
                        doctorName={form.physician}
                        items={visitForm.medicine_items}
                        onChange={(items) => setVisitForm(p => ({ ...p, medicine_items: items, medication_notes: summarizeMedicineItems(items) }))}
                      />
                      <TextArea
                        label="Treatment Details"
                        rows={2}
                        value={visitForm.treatment_notes}
                        onChange={v => setVisitForm(p => ({ ...p, treatment_notes: v }))}
                        actions={
                          <div className="flex items-center gap-1">
                            <TreatmentPickerButton
                              onSelect={(t) => setVisitForm(p => ({
                                ...p,
                                treatment_notes: appendTreatment(p.treatment_notes, t),
                                treatment_items: [...(p.treatment_items || []), { name: t.name, price: Number(t.price) || 0 }],
                              }))}
                            />
                            <PackagePickerButton
                              onSelect={(pkg) => setVisitForm(p => ({
                                ...p,
                                treatment_notes: appendTreatment(p.treatment_notes, { name: pkg.name, price: pkg.cost, details: packageTreatmentDetails(pkg) }),
                                treatment_items: [...(p.treatment_items || []), { name: pkg.name, price: Number(pkg.cost) || 0 }],
                              }))}
                            />
                          </div>
                        }
                      />
                      <TreatmentItemsList
                        items={visitForm.treatment_items}
                        onRemove={(idx) => setVisitForm(p => ({ ...p, treatment_items: p.treatment_items.filter((_, i) => i !== idx) }))}
                      />
                      <TextArea
                        label="Treatment Plan / Advice"
                        rows={3}
                        placeholder="Plan of treatment and advice to the patient"
                        value={visitForm.treatment_plan || ''}
                        onChange={v => setVisitForm(p => ({ ...p, treatment_plan: v }))}
                      />
                      <Field label="Signed By (Doctor)" value={visitForm.signed_by} onChange={v => setVisitForm(p => ({ ...p, signed_by: v }))} />
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={handleSaveVisitNote}
                        disabled={savingVisit}
                        className="flex items-center gap-1 px-4 py-2 bg-teal-600 text-white rounded-lg text-sm hover:bg-teal-700 disabled:opacity-60"
                      >
                        <Plus className="w-4 h-4" />
                        {savingVisit
                          ? 'Saving...'
                          : editingVisitId
                            ? 'Update Entry'
                            : visitForm.treatment_days > 1 ? `Add ${visitForm.treatment_days} Entries` : 'Add Entry'}
                      </button>
                      {editingVisitId && (
                        <button
                          onClick={handleCancelEditVisit}
                          className="px-4 py-2 border border-gray-300 rounded-lg text-sm hover:bg-gray-50"
                          title="Your edits are already saved automatically"
                        >
                          Done
                        </button>
                      )}
                    </div>
                  </div>

                  {loadingVisits ? (
                    <div className="text-center py-8 text-gray-400">Loading visit log…</div>
                  ) : visitNotes.length === 0 ? (
                    <div className="text-center py-10 text-gray-400 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                      <p className="font-medium">No visit entries yet.</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {newestFirst(visitNotes).map(v => (
                        <div key={v.id} className={`border rounded-xl overflow-hidden ${editingVisitId === v.id ? 'border-teal-400 ring-1 ring-teal-200' : 'border-gray-200'}`}>
                          <div className="bg-gray-50 px-4 py-2 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-gray-800 text-sm">{fmtDate(v.date)}{v.time && ` · ${fmtTime12h(v.time)}`}</span>
                              {v.total_days > 1 && (
                                <span className="text-xs bg-purple-50 text-purple-700 px-2 py-0.5 rounded-full">Day {v.day_number} of {v.total_days}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {v.next_followup_date && (
                                <span className="text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full">Next: {fmtDate(v.next_followup_date)}</span>
                              )}
                              <button onClick={() => handleEditVisitNote(v)} className="p-1 text-gray-400 hover:text-teal-600 hover:bg-teal-50 rounded-lg">
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button onClick={() => handleDeleteVisitNote(v.id)} className="p-1 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <div className="px-4 py-3 grid grid-cols-2 gap-3 text-sm">
                            {v.clinical_findings && (
                              <div className="col-span-2">
                                <p className="text-xs font-semibold text-gray-500 mb-0.5">Clinical Findings</p>
                                <p className="text-gray-800">{v.clinical_findings}</p>
                              </div>
                            )}
                            {v.medication_notes && (
                              <div className="col-span-2">
                                <p className="text-xs font-semibold text-gray-500 mb-0.5">Medication Details</p>
                                <p className="text-gray-800">{v.medication_notes}</p>
                              </div>
                            )}
                            {(v.treatment_notes || v.medicines_procedures) && (
                              <div className="col-span-2">
                                <p className="text-xs font-semibold text-gray-500 mb-0.5">Treatment Details</p>
                                <p className="text-gray-800">{v.treatment_notes || v.medicines_procedures}</p>
                              </div>
                            )}
                            {v.treatment_plan && (
                              <div className="col-span-2">
                                <p className="text-xs font-semibold text-gray-500 mb-0.5">Treatment Plan / Advice</p>
                                <p className="text-gray-800 whitespace-pre-wrap">{v.treatment_plan}</p>
                              </div>
                            )}
                            {v.pain_intensity_score && (
                              <div>
                                <p className="text-xs font-semibold text-gray-500 mb-0.5">Pain Score</p>
                                <p className="text-gray-800">{v.pain_intensity_score}</p>
                              </div>
                            )}
                            {v.signed_by && (
                              <div>
                                <p className="text-xs font-semibold text-gray-500 mb-0.5">Signed By</p>
                                <p className="text-gray-800">{v.signed_by}</p>
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ── FOLLOW UP ── */}
              {activeTab === 'followup' && (
                <FollowUpTab followUp={followUp} doctorName={form.physician} containerRef={tabContainerRef} />
              )}
            </>
          )}
        </div>

        {/* Bottom bar */}
        <div className="flex-shrink-0 border-t border-gray-200 px-6 py-3 bg-gray-50 rounded-b-xl flex justify-between items-center text-sm text-gray-500">
          <span>Everything saves automatically as you type. A new Visit Log or Follow up entry stays a draft until you click Add.</span>
          <button onClick={() => setShowPrintOptions(true)} className="flex items-center gap-1 px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700">
            <Printer className="w-4 h-4" /> Print Case Sheet
          </button>
        </div>
      </div>

      {showPrintOptions && (
        <PrintSectionModal
          title="Print OP Case Sheet"
          sections={PRINT_SECTIONS}
          paperSizes={[{ id: 'A4', label: 'A4 portrait' }, { id: 'A5', label: 'A5 portrait' }, { id: 'A5L', label: 'A5 landscape' }]}
          onPrint={handlePrint}
          onClose={() => setShowPrintOptions(false)}
        />
      )}
    </div>
  );
};

export default OPCaseSheetModal;
