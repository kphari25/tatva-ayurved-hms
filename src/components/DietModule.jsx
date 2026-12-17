import React, { useState, useEffect, useRef } from 'react';
import { Utensils, Plus, Search, Edit, Trash2, Save, X, Printer, MessageCircle, FileText } from 'lucide-react';
import DietStart from './DietStart';
import { collection, getDocs, getDoc, setDoc, addDoc, updateDoc, deleteDoc, doc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { patientFullName, isAdmittedIP, searchPatients, dietPlanMessage, buildDietPlanHTML, MEALS, emptyDay, dietPlanDays, resizeDays, weeklyDays, sameMenus, WEEKDAYS, dayHasContent, dayIndexOn, isoDate, selectDays, templateFromForm, applyTemplate } from '../lib/dietPlan';
import { toWhatsAppNumber, dietPlanTemplate, dietPlanPdfEnabled } from '../lib/whatsapp';
import { buildDietPlanPdfBase64, dietPlanPdfFilename } from '../lib/invoicePdf';
import WhatsAppSendDialog from './WhatsAppSendDialog';
import { previewIframeStyle } from '../lib/printPreviewSize';

const MAX_DAYS = 60;
const MEAL_HINTS = {
  breakfast: 'e.g., Oats with fruits, Green tea',
  mid_morning: 'e.g., Fresh fruits, Nuts',
  lunch: 'e.g., Rice, Dal, Vegetables, Salad',
  evening_snack: 'e.g., Tea with biscuits',
  dinner: 'e.g., Roti, Sabzi, Soup',
};
const shortDate = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');
// "Tue, 17 Dec" — the weekday matters for weekly templates.
const chipDate = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '');
const longDate = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '');

// A new plan: today, one day. Each day has its own menu (see lib/dietPlan.js).
const blankForm = () => {
  const start = isoDate(new Date());
  return {
    patient_id: '',
    patient_name: '',
    diet_type: 'Regular',
    allergies: '',
    restrictions: '',
    notes: '',
    calories_target: '',
    start_date: start,
    end_date: '',
    days: resizeDays([], start, 1),
  };
};

const DietModule = () => {
  const [patients, setPatients] = useState([]);
  const [dietPlans, setDietPlans] = useState([]);
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingPlan, setEditingPlan] = useState(null);
  const [patientSearch, setPatientSearch] = useState('');
  const [printPreviewHtml, setPrintPreviewHtml] = useState(null);
  const printIframeRef = useRef(null);
  const [waDialog, setWaDialog] = useState(null); // confirm-before-send WhatsApp dialog
  const [dayPick, setDayPick] = useState(null); // { plan, action: 'whatsapp' | 'print', mode, from, to } — which days to send or print

  const [templates, setTemplates] = useState([]); // named diet templates
  const [formMode, setFormMode] = useState('plan'); // the editor is writing a patient's 'plan' or a 'template'
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [tab, setTab] = useState('start'); // 'start' (templates + in-patients) | 'plans' (every saved plan)
  const [openPatientId, setOpenPatientId] = useState(null);
  const [formData, setFormData] = useState(blankForm);
  const [activeDay, setActiveDay] = useState(0);
  const [countText, setCountText] = useState('1'); // Number of Days box; applied on blur / Enter / the − + buttons

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      
      // Load patients
      const patientsRef = collection(db, 'patients');
      const patientsSnapshot = await getDocs(patientsRef);
      const patientsData = patientsSnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setPatients(patientsData);

      // Load diet plans
      const dietRef = collection(db, 'diet_plans');
      const dietSnapshot = await getDocs(dietRef);
      const dietData = dietSnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setDietPlans(dietData);

      const tplSnapshot = await getDocs(collection(db, 'diet_templates'));
      const tplData = tplSnapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      // The single "default template" saved by the earlier version becomes a named one.
      const oldDefault = await getDoc(doc(db, 'settings', 'diet_template'));
      if (oldDefault.exists()) {
        if (!tplData.some(t => t.id === 'default')) {
          const data = { name: 'Default template', ...oldDefault.data() };
          await setDoc(doc(db, 'diet_templates', 'default'), data);
          tplData.push({ id: 'default', ...data });
        }
        await deleteDoc(oldDefault.ref);
      }
      setTemplates(tplData.sort((a, b) => String(a.name).localeCompare(String(b.name))));

    } catch (error) {
      console.error('Error loading data:', error);
      alert('Failed to load data: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  // Puts a form on screen in the editor.
  const showForm = (mode, form, { patient = null, plan = null, template = null, day = 0 } = {}) => {
    setFormMode(mode);
    setFormData(form);
    setEditingPlan(plan);
    setEditingTemplate(template);
    setSelectedPatient(patient);
    setPatientSearch('');
    setCountText(String(form.days.length));
    setActiveDay(Math.min(day, form.days.length - 1));
    setShowAddForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // A new plan for a patient (if given), blank or filled from a template.
  const openNewForm = (patient = null, template = null) => {
    let base = patient
      ? { ...blankForm(), patient_id: patient.id, patient_name: patientFullName(patient) }
      : blankForm();
    let options = {};
    if (template?.weekly) {
      // A weekly template starts on the day the patient checked in and runs for their
      // expected stay (a week if none is set), each date on its own weekday's menu.
      const checkIn = patient?.admission_date;
      const stay = parseInt(patient?.expected_stay_days, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(checkIn || '')) base = { ...base, start_date: checkIn };
      options = { count: Math.min(MAX_DAYS, stay > 0 ? stay : 7) };
    }
    showForm('plan', template ? applyTemplate(base, template, options) : base, { patient });
  };

  // Templates have no patient or dates: just a name and the menus.
  const openTemplateForm = (template = null) => {
    const blank = { ...blankForm(), name: '', start_date: '', days: [emptyDay()] };
    showForm('template', template ? { ...applyTemplate(blank, template), name: template.name } : blank, { template });
  };

  // Replaces the menus on screen with a template's (patient, dates, allergies
  // and restrictions are kept).
  const loadTemplate = (id) => {
    const template = templates.find(t => t.id === id);
    if (!template) return;
    if (formData.days.some(dayHasContent) && !window.confirm(`Replace the menus on this plan with "${template.name}"?`)) return;
    const form = applyTemplate(formData, template);
    setFormData(form);
    setCountText(String(form.days.length));
    setActiveDay(0);
  };

  // Saves the menus on screen as a template: the one being edited, or a new one.
  const saveTemplate = async (name) => {
    if (!name) { alert('Give the template a name.'); return false; }
    if (!formData.days.some(dayHasContent)) { alert('Fill in at least one day\'s menu first.'); return false; }
    if (templates.some(t => t.id !== editingTemplate?.id && t.name.trim().toLowerCase() === name.toLowerCase())) {
      alert(`A template named "${name}" already exists. Use another name.`);
      return false;
    }
    try {
      const data = {
        name,
        ...templateFromForm(formData),
        updated_at: new Date().toISOString(),
        updated_by: JSON.parse(localStorage.getItem('currentUser') || '{}').email || '',
      };
      const ref = editingTemplate ? doc(db, 'diet_templates', editingTemplate.id) : doc(collection(db, 'diet_templates'));
      await setDoc(ref, data);
      setTemplates(list => [...list.filter(t => t.id !== ref.id), { id: ref.id, ...data }]
        .sort((a, b) => a.name.localeCompare(b.name)));
      alert(`Template "${name}" saved.`);
      return true;
    } catch (error) {
      console.error('Error saving template:', error);
      alert('Failed to save template: ' + error.message);
      return false;
    }
  };

  const saveAsTemplate = () => {
    const name = window.prompt('Name for this template');
    if (name !== null) saveTemplate(name.trim());
  };

  const handleDeleteTemplate = async (template) => {
    if (!window.confirm(`Delete the template "${template.name}"? Plans already given to patients are not affected.`)) return;
    try {
      await deleteDoc(doc(db, 'diet_templates', template.id));
      setTemplates(list => list.filter(t => t.id !== template.id));
    } catch (error) {
      console.error('Error deleting template:', error);
      alert('Failed to delete template: ' + error.message);
    }
  };

  const handlePatientSelect = (patient) => {
    setSelectedPatient(patient);
    setPatientSearch('');
    setFormData({
      ...formData,
      patient_id: patient.id,
      patient_name: patientFullName(patient)
    });
  };

  const clearPatient = () => {
    setSelectedPatient(null);
    setFormData({ ...formData, patient_id: '', patient_name: '' });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (formMode === 'template') {
      if (await saveTemplate(formData.name.trim())) resetForm();
      return;
    }

    if (!formData.patient_id) {
      alert('Please select a patient');
      return;
    }

    try {
      const first = formData.days[0] || emptyDay();
      // weekly / weekly_menus only drive the editor; they are not part of a saved plan.
      const { weekly, weekly_menus, ...planFields } = formData;
      const dietData = {
        ...planFields,
        // Day 1's meals are also kept on the plan itself for anything that still reads the old layout.
        ...Object.fromEntries(MEALS.map(([key]) => [key, first[key] || ''])),
        num_days: formData.days.length,
        end_date: formData.days[formData.days.length - 1]?.date || '',
        created_at: new Date().toISOString(),
        created_by: JSON.parse(localStorage.getItem('currentUser') || '{}').email
      };

      if (editingPlan) {
        // Update existing
        await updateDoc(doc(db, 'diet_plans', editingPlan.id), dietData);
        alert('Diet plan updated successfully!');
      } else {
        // Create new
        await addDoc(collection(db, 'diet_plans'), dietData);
        alert('Diet plan created successfully!');
      }

      resetForm();
      loadData();

    } catch (error) {
      console.error('Error saving diet plan:', error);
      alert('Failed to save diet plan: ' + error.message);
    }
  };

  // dayIndex lets a day chip on a card open the editor straight on that day.
  const handleEdit = (plan, dayIndex = 0) => {
    const { id, ...rest } = plan;
    const days = dietPlanDays(plan).map(d => ({ ...emptyDay(d.date), ...d }));
    const form = { ...blankForm(), ...rest, start_date: plan.start_date || days[0].date || isoDate(new Date()), days };
    showForm('plan', form, { plan, patient: patients.find(p => p.id === plan.patient_id), day: dayIndex });
  };

  const setStartDate = (value) => {
    if (!value) return;
    setFormData(f => {
      if (f.weekly_menus) {
        // Menus from a weekly template follow the weekday of each date. Hand-edited
        // days are only replaced if the user agrees.
        const untouched = sameMenus(f.days, weeklyDays(f.weekly_menus, f.start_date, f.days.length));
        if (untouched || window.confirm('Move every day to the menu of its new weekday? Changes you made to individual days will be lost.')) {
          return { ...f, start_date: value, days: weeklyDays(f.weekly_menus, value, f.days.length) };
        }
      }
      return { ...f, start_date: value, days: resizeDays(f.days, value, f.days.length, f.weekly_menus) };
    });
  };

  // Template editor: a weekly template is always 7 menus, Monday to Sunday.
  const setWeekly = (on) => {
    if (on && formData.days.slice(7).some(dayHasContent) && !window.confirm('A weekly template has only 7 days. Remove the menus after day 7?')) return;
    setFormData(f => (on
      ? { ...f, weekly: true, days: Array.from({ length: 7 }, (_, i) => f.days[i] || emptyDay()) }
      : { ...f, weekly: false }));
    if (on) { setCountText('7'); setActiveDay(a => Math.min(a, 6)); }
  };

  // Cuts or extends the plan to this many days, keeping the menus already entered.
  const applyDayCount = (n) => {
    const count = Math.max(1, Math.min(MAX_DAYS, Number.isFinite(n) ? n : formData.days.length));
    setCountText(String(count));
    if (count === formData.days.length) return;
    if (count < formData.days.length && formData.days.slice(count).some(dayHasContent)
      && !window.confirm(`Days ${count + 1} to ${formData.days.length} have menus entered. Remove them?`)) {
      setCountText(String(formData.days.length));
      return;
    }
    setFormData(f => ({ ...f, days: resizeDays(f.days, f.start_date, count, f.weekly_menus) }));
    setActiveDay(a => Math.min(a, count - 1));
  };

  const setDayField = (key, value) =>
    setFormData(f => ({ ...f, days: f.days.map((d, i) => (i === activeDay ? { ...d, [key]: value } : d)) }));

  const copyFromPreviousDay = () => {
    if (activeDay === 0) return;
    setFormData(f => ({ ...f, days: f.days.map((d, i) => (i === activeDay ? { ...f.days[activeDay - 1], date: d.date } : d)) }));
  };

  const copyToLaterDays = () => {
    const later = formData.days.slice(activeDay + 1);
    if (later.some(dayHasContent) && !window.confirm('Replace the menus of all later days with this day?')) return;
    setFormData(f => ({ ...f, days: f.days.map((d, i) => (i > activeDay ? { ...f.days[activeDay], date: d.date } : d)) }));
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this diet plan?')) {
      return;
    }

    try {
      await deleteDoc(doc(db, 'diet_plans', id));
      alert('Diet plan deleted successfully!');
      loadData();
    } catch (error) {
      console.error('Error deleting diet plan:', error);
      alert('Failed to delete diet plan: ' + error.message);
    }
  };

  const resetForm = () => {
    setFormData(blankForm());
    setCountText('1');
    setActiveDay(0);
    setSelectedPatient(null);
    setPatientSearch('');
    setEditingPlan(null);
    setEditingTemplate(null);
    setFormMode('plan');
    setShowAddForm(false);
  };

  const getFilteredPlans = () => {
    if (!searchTerm.trim()) return dietPlans;
    
    const term = searchTerm.toLowerCase();
    return dietPlans.filter(plan =>
      plan.patient_name?.toLowerCase().includes(term) ||
      plan.diet_type?.toLowerCase().includes(term)
    );
  };

  // The number is read from the patient's record (Patient Portal), not stored
  // on the plan, so a corrected number applies to older plans too.
  const patientFor = (plan) => patients.find(p => p.id === plan.patient_id);

  // A plan of several days asks which days first (all, one day, or a range).
  const askDays = (plan, action) => {
    const n = dietPlanDays(plan).length;
    if (n <= 1) { runAction(plan, action); return; }
    const todayIdx = dayIndexOn(dietPlanDays(plan), isoDate(new Date()));
    setDayPick({ plan, action, mode: 'all', from: (todayIdx ?? 0) + 1, to: n });
  };

  const runAction = (plan, action) => {
    if (action === 'print') setPrintPreviewHtml(buildDietPlanHTML(plan, patientFor(plan)));
    else handleWhatsApp(plan);
  };

  const confirmDays = () => {
    const { plan, action, mode, from, to } = dayPick;
    const n = dietPlanDays(plan).length;
    const a = mode === 'all' ? 1 : from;
    const b = mode === 'all' ? n : mode === 'one' ? from : Math.max(from, to);
    setDayPick(null);
    runAction(selectDays(plan, a, b), action);
  };

  const handleWhatsApp = (plan) => {
    const phone = patientFor(plan)?.phone;
    if (!toWhatsAppNumber(phone)) {
      alert(`No valid phone number for ${plan.patient_name}. Add it in Patient Portal and try again.`);
      return;
    }
    setWaDialog({
      phone,
      chatMessage: dietPlanMessage(plan),
      invoiceCopy: {
        enabled: dietPlanPdfEnabled,
        required: true,
        template: dietPlanTemplate(plan.patient_name, dietPlanDays(plan)[0]?.date || plan.start_date),
        buildPdf: () => buildDietPlanPdfBase64(plan, patientFor(plan)),
        filename: dietPlanPdfFilename(plan),
      },
    });
  };

  const handlePrintFromPreview = () => {
    const win = printIframeRef.current?.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
  };

  // Sending checks for a phone number before asking which days.
  const sendPlan = (plan) => {
    if (!toWhatsAppNumber(patientFor(plan)?.phone)) { handleWhatsApp(plan); return; } // shows the no-number message
    askDays(plan, 'whatsapp');
  };

  const isTemplate = formMode === 'template';
  const ipPatients = patients.filter(isAdmittedIP);
  const matchingPatients = searchPatients(ipPatients, patientSearch);

  return (
    <div className="p-6 bg-gray-50 min-h-screen">
      {/* Header */}
      <div className="mb-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Utensils className="w-8 h-8 text-green-600" />
            <div>
              <h1 className="text-3xl font-bold text-gray-800">Diet Module</h1>
              <p className="text-gray-600 text-sm">Manage patient meal plans and dietary requirements</p>
            </div>
          </div>
          {showAddForm && (
            <button onClick={resetForm} className="px-4 py-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-100 flex items-center gap-2">
              <X className="w-5 h-5" /> Cancel
            </button>
          )}
        </div>
      </div>

      {/* Add/Edit Form */}
      {showAddForm && (
        <div className="bg-white rounded-xl shadow-md p-6 mb-6">
          <h2 className="text-xl font-bold text-gray-800 mb-4">
            {isTemplate
              ? (editingTemplate ? 'Edit Diet Template' : 'New Diet Template')
              : (editingPlan ? 'Edit Diet Plan' : 'Create New Diet Plan')}
          </h2>
          
          <form onSubmit={handleSubmit}>
            {isTemplate ? (
              <div className="mb-6">
                <label htmlFor="template-name" className="block text-sm font-medium text-gray-700 mb-2">Template Name</label>
                <input
                  id="template-name"
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                  placeholder="e.g., Diabetic 7-day"
                  required
                  autoFocus
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                />
                <label className="mt-3 flex items-start gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={!!formData.weekly}
                    onChange={(e) => setWeekly(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">Weekly template (Monday to Sunday)</span>
                    <span className="block text-xs text-gray-500">One menu per weekday. When assigned, the plan starts on the day the patient checks in and each date gets its own weekday's menu — a Tuesday check-in starts with Tuesday's menu.</span>
                  </span>
                </label>
              </div>
            ) : (
              <div className="mb-6 p-3 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center gap-3">
                <FileText className="w-5 h-5 text-amber-600" />
                {templates.length > 0 ? (
                  <select
                    value=""
                    onChange={(e) => loadTemplate(e.target.value)}
                    aria-label="Fill from a template"
                    className="flex-1 min-w-[14rem] px-3 py-1.5 text-sm border border-amber-300 rounded-lg bg-white"
                  >
                    <option value="">Fill from a template…</option>
                    {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                ) : (
                  <p className="text-sm text-gray-700 flex-1 min-w-[14rem]">No templates yet.</p>
                )}
                <button type="button" onClick={saveAsTemplate} className="px-3 py-1.5 text-sm border border-amber-300 bg-white rounded-lg hover:bg-amber-100">Save these menus as a template</button>
              </div>
            )}

            {/* Patient Selection */}
            {!isTemplate && (
              <div className="mb-6">
                <label className="block text-sm font-medium text-gray-700 mb-2">Select In-Patient</label>

                {selectedPatient ? (
                  <div className="p-3 bg-green-50 border border-green-200 rounded-lg flex items-center justify-between">
                    <div>
                      <p className="font-medium text-gray-900">{patientFullName(selectedPatient)}</p>
                      <p className="text-sm text-gray-600">
                        {selectedPatient.ip_number || selectedPatient.mrd_number || selectedPatient.patient_number} • {selectedPatient.age || 'N/A'} yrs • {selectedPatient.gender} • {selectedPatient.phone || 'No phone'}
                      </p>
                    </div>
                    <button type="button" onClick={clearPatient} title="Change patient" className="text-red-600 hover:text-red-700">
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
                      <input
                        type="text"
                        value={patientSearch}
                        onChange={(e) => setPatientSearch(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                        placeholder="Search admitted in-patients by name or IP number..."
                        className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg"
                      />
                    </div>
                    <div className="mt-2 max-h-52 overflow-y-auto border border-gray-200 rounded-lg">
                      {matchingPatients.length === 0 ? (
                        <p className="p-3 text-sm text-gray-500">
                          {loading ? 'Loading patients...' : ipPatients.length === 0 ? 'No in-patients are admitted right now.' : 'No admitted in-patient matches that search.'}
                        </p>
                      ) : matchingPatients.map(patient => (
                        <button
                          key={patient.id}
                          type="button"
                          onClick={() => handlePatientSelect(patient)}
                          className="w-full p-3 text-left hover:bg-gray-50 border-b last:border-b-0"
                        >
                          <p className="font-medium text-gray-900">{patientFullName(patient)}</p>
                          <p className="text-sm text-gray-600">
                            {[patient.ip_number, patient.mrd_number || patient.patient_number, patient.room_number && `Room ${patient.room_number}`].filter(Boolean).join(' • ')}
                          </p>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Diet Details */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Diet Type</label>
                <select
                  value={formData.diet_type}
                  onChange={(e) => setFormData({ ...formData, diet_type: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                >
                  <option value="Regular">Regular</option>
                  <option value="Vegetarian">Vegetarian</option>
                  <option value="Vegan">Vegan</option>
                  <option value="Low Carb">Low Carb</option>
                  <option value="High Protein">High Protein</option>
                  <option value="Diabetic">Diabetic</option>
                  <option value="Low Sodium">Low Sodium</option>
                  <option value="Gluten Free">Gluten Free</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Calories Target (kcal)</label>
                <input
                  type="number"
                  value={formData.calories_target}
                  onChange={(e) => setFormData({ ...formData, calories_target: e.target.value })}
                  placeholder="e.g., 2000"
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                />
              </div>
              {!isTemplate && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Start Date</label>
                  <input
                    type="date"
                    value={formData.start_date}
                    onChange={(e) => setStartDate(e.target.value)}
                    required
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                  />
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Number of Days</label>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => applyDayCount(formData.days.length - 1)} disabled={formData.days.length <= 1 || (isTemplate && formData.weekly)} className="w-9 h-10 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-40" title="One day fewer">−</button>
                  <input
                    type="number"
                    min="1"
                    max={MAX_DAYS}
                    value={countText}
                    disabled={isTemplate && formData.weekly}
                    onChange={(e) => setCountText(e.target.value)}
                    onBlur={() => applyDayCount(parseInt(countText, 10))}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyDayCount(parseInt(countText, 10)); } }}
                    className="w-full min-w-0 px-3 py-2 border border-gray-300 rounded-lg text-center"
                  />
                  <button type="button" onClick={() => applyDayCount(formData.days.length + 1)} disabled={formData.days.length >= MAX_DAYS || (isTemplate && formData.weekly)} className="w-9 h-10 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-40" title="One day more">+</button>
                </div>
              </div>
            </div>

            {!isTemplate && (
              <div className="grid grid-cols-2 gap-4 mb-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Allergies</label>
                  <input
                    type="text"
                    value={formData.allergies}
                    onChange={(e) => setFormData({ ...formData, allergies: e.target.value })}
                    placeholder="e.g., Nuts, Dairy"
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Dietary Restrictions</label>
                  <input
                    type="text"
                    value={formData.restrictions}
                    onChange={(e) => setFormData({ ...formData, restrictions: e.target.value })}
                    placeholder="e.g., No sugar, Low salt"
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                  />
                </div>
              </div>
            )}

            {/* Day-by-day menu */}
            <div className="mb-4">
              <h3 className="font-medium text-gray-800 mb-3">Daily Meal Plan</h3>
              <div className="flex flex-wrap gap-2 mb-3">
                {formData.days.map((d, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setActiveDay(i)}
                    title={longDate(d.date)}
                    className={`px-3 py-1.5 rounded-lg border text-sm text-left ${i === activeDay ? 'bg-green-600 border-green-600 text-white' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                  >
                    <span className="font-medium">{isTemplate && formData.weekly ? WEEKDAYS[i] : `Day ${i + 1}`}</span>
                    <span className={`ml-2 text-xs ${i === activeDay ? 'text-green-100' : 'text-gray-500'}`}>{isTemplate ? '' : chipDate(d.date)}</span>
                    {dayHasContent(d) && <span className={`ml-1.5 inline-block w-1.5 h-1.5 rounded-full align-middle ${i === activeDay ? 'bg-white' : 'bg-green-500'}`} title="Menu entered" />}
                  </button>
                ))}
              </div>

              {formData.days[activeDay] && (
                <div className="border border-gray-200 rounded-lg p-4 bg-gray-50">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <p className="font-medium text-gray-800">{isTemplate && formData.weekly ? WEEKDAYS[activeDay] : `Day ${activeDay + 1} of ${formData.days.length}`}{isTemplate ? '' : ` · ${longDate(formData.days[activeDay].date)}`}</p>
                    <div className="flex gap-2">
                      {activeDay > 0 && (
                        <button type="button" onClick={copyFromPreviousDay} className="px-3 py-1 text-sm border border-gray-300 bg-white rounded-lg hover:bg-gray-100">Copy previous day</button>
                      )}
                      {activeDay < formData.days.length - 1 && (
                        <button type="button" onClick={copyToLaterDays} className="px-3 py-1 text-sm border border-gray-300 bg-white rounded-lg hover:bg-gray-100">Copy to later days</button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-3">
                    {MEALS.map(([key, label]) => (
                      <div key={key}>
                        <label className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
                        <textarea
                          value={formData.days[activeDay][key] || ''}
                          onChange={(e) => setDayField(key, e.target.value)}
                          rows="2"
                          placeholder={MEAL_HINTS[key]}
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-white"
                        />
                      </div>
                    ))}
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Note for this day (optional)</label>
                      <input
                        type="text"
                        value={formData.days[activeDay].notes || ''}
                        onChange={(e) => setDayField('notes', e.target.value)}
                        placeholder="e.g., Skip fried items today"
                        className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}
              <p className="mt-2 text-xs text-gray-500">Put one dish per line (or separate with commas) — each shows on its own line in the printed menu.</p>
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-2">Additional Notes (shown on every day's menu)</label>
              <textarea
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                rows="2"
                placeholder="Special instructions or notes"
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={resetForm}
                className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 flex items-center gap-2"
              >
                <Save className="w-5 h-5" />
                {isTemplate ? 'Save Template' : editingPlan ? 'Update Plan' : 'Create Plan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {!showAddForm && (
        <div className="flex gap-6 border-b border-gray-200 mb-6">
          {[['start', 'Templates & In-Patients'], ['plans', `All Diet Plans (${dietPlans.length})`]].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              aria-current={tab === key ? 'page' : undefined}
              className={`pb-2 -mb-px border-b-2 font-medium ${tab === key ? 'border-green-600 text-green-700' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {!showAddForm && tab === 'start' && (loading ? (
        <div className="p-12 text-center text-gray-600">Loading...</div>
      ) : (
        <DietStart
          templates={templates}
          ipPatients={ipPatients}
          plans={dietPlans}
          openPatientId={openPatientId}
          onOpenPatient={setOpenPatientId}
          onNewTemplate={() => openTemplateForm()}
          onEditTemplate={openTemplateForm}
          onDeleteTemplate={handleDeleteTemplate}
          onAssignTemplate={openNewForm}
          onNewPlan={(patient) => openNewForm(patient)}
          onEditPlan={(plan) => handleEdit(plan)}
          onPrintPlan={(plan) => askDays(plan, 'print')}
          onSendPlan={sendPlan}
        />
      ))}

      {!showAddForm && tab === 'plans' && (<>
      {/* Search */}
      <div className="bg-white rounded-xl shadow-md p-4 mb-6">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            placeholder="Search by patient name or diet type..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg"
          />
        </div>
      </div>

      {/* Diet Plans List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {loading ? (
          <div className="col-span-2 p-12 text-center">
            <div className="inline-block w-8 h-8 border-4 border-green-600 border-t-transparent rounded-full animate-spin"></div>
            <p className="mt-4 text-gray-600">Loading diet plans...</p>
          </div>
        ) : getFilteredPlans().length === 0 ? (
          <div className="col-span-2 bg-white rounded-xl shadow-md p-12 text-center">
            <Utensils className="w-16 h-16 text-gray-300 mx-auto mb-4" />
            <p className="text-gray-600">No diet plans created yet</p>
            <button
              onClick={() => openNewForm()}
              className="mt-4 px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700"
            >
              Create First Plan
            </button>
          </div>
        ) : (
          getFilteredPlans().map((plan) => (
            <div key={plan.id} className="bg-white rounded-xl shadow-md p-6">
              <div className="flex items-start justify-between mb-4">
                <div>
                  <h3 className="text-lg font-bold text-gray-900">{plan.patient_name}</h3>
                  <p className="text-sm text-gray-600">
                    {plan.diet_type} • {plan.calories_target ? `${plan.calories_target} kcal` : 'No target'} • {dietPlanDays(plan).length} day{dietPlanDays(plan).length === 1 ? '' : 's'}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => askDays(plan, 'print')}
                    title="Print diet plan"
                    className="p-2 text-gray-600 hover:bg-gray-100 rounded"
                  >
                    <Printer className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => sendPlan(plan)}
                    title={patientFor(plan)?.phone ? `Send on WhatsApp to ${patientFor(plan).phone}` : 'No phone number on file'}
                    className="p-2 text-green-600 hover:bg-green-50 rounded"
                  >
                    <MessageCircle className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleEdit(plan)}
                    title="Edit diet plan"
                    className="p-2 text-blue-600 hover:bg-blue-50 rounded"
                  >
                    <Edit className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(plan.id)}
                    title="Delete diet plan"
                    className="p-2 text-red-600 hover:bg-red-50 rounded"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {(plan.allergies || plan.restrictions) && (
                <div className="mb-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
                  {plan.allergies && (
                    <p className="text-sm text-yellow-800">
                      <span className="font-medium">Allergies:</span> {plan.allergies}
                    </p>
                  )}
                  {plan.restrictions && (
                    <p className="text-sm text-yellow-800">
                      <span className="font-medium">Restrictions:</span> {plan.restrictions}
                    </p>
                  )}
                </div>
              )}

              {(() => {
                const days = dietPlanDays(plan);
                const todayIdx = dayIndexOn(days, isoDate(new Date()));
                const idx = todayIdx ?? 0;
                const day = days[idx];
                return (
                  <>
                    {days.length > 1 && (
                      <div className="flex flex-wrap gap-1.5 mb-3">
                        {days.map((d, i) => (
                          <button
                            key={i}
                            onClick={() => handleEdit(plan, i)}
                            title={`Edit Day ${i + 1} — ${longDate(d.date)}`}
                            className={`px-2 py-0.5 text-xs rounded border ${i === todayIdx ? 'bg-green-600 border-green-600 text-white' : dayHasContent(d) ? 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50' : 'bg-white border-dashed border-gray-300 text-gray-400 hover:bg-gray-50'}`}
                          >
                            Day {i + 1}
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="text-xs font-medium text-gray-500 mb-2">
                      {days.length > 1 ? `Day ${idx + 1} of ${days.length} · ` : ''}{shortDate(day.date)}{todayIdx !== null && days.length > 1 ? ' (today)' : ''}
                    </p>
                    <div className="space-y-2 text-sm">
                      {MEALS.filter(([key]) => day[key]?.trim()).map(([key, label]) => (
                        <div key={key}>
                          <span className="font-medium text-gray-700">{label}:</span>
                          <span className="text-gray-600 ml-2 whitespace-pre-line">{day[key]}</span>
                        </div>
                      ))}
                      {!dayHasContent(day) && <p className="text-gray-400">No menu entered for this day.</p>}
                      {day.notes?.trim() && <p className="text-gray-500 italic">{day.notes}</p>}
                    </div>
                  </>
                );
              })()}

              {plan.notes && (
                <div className="mt-4 pt-4 border-t text-sm text-gray-600">
                  <span className="font-medium">Notes:</span> {plan.notes}
                </div>
              )}

              <div className="mt-4 text-xs text-gray-500">
                Start Date: {new Date(plan.start_date).toLocaleDateString()}{dietPlanDays(plan).length > 1 ? ` · ${dietPlanDays(plan).length} days` : ''}
              </div>
            </div>
          ))
        )}
      </div>
      </>)}

      {dayPick && (() => {
        const n = dietPlanDays(dayPick.plan).length;
        const dayLabel = (i) => `Day ${i + 1} · ${shortDate(dietPlanDays(dayPick.plan)[i].date)}`;
        const sel = 'px-3 py-1.5 border border-gray-300 rounded-lg text-sm bg-white';
        const set = (patch) => setDayPick(p => ({ ...p, ...patch }));
        return (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[70] p-4">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
              <div className="flex items-center justify-between px-6 py-4 border-b">
                <h3 className="text-lg font-bold text-gray-900">{dayPick.action === 'print' ? 'Print' : 'Send'} which days?</h3>
                <button onClick={() => setDayPick(null)} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
              </div>
              <div className="p-6 space-y-3 text-sm text-gray-800">
                <p className="text-gray-600">{dayPick.plan.patient_name} · {n}-day plan</p>
                <label className="flex items-center gap-2">
                  <input type="radio" checked={dayPick.mode === 'all'} onChange={() => set({ mode: 'all' })} /> All {n} days
                </label>
                <label className="flex items-center gap-2 flex-wrap">
                  <input type="radio" checked={dayPick.mode === 'one'} onChange={() => set({ mode: 'one' })} /> One day only
                  <select value={dayPick.from} onChange={(e) => set({ mode: 'one', from: Number(e.target.value) })} className={sel}>
                    {Array.from({ length: n }, (_, i) => <option key={i} value={i + 1}>{dayLabel(i)}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-2 flex-wrap">
                  <input type="radio" checked={dayPick.mode === 'range'} onChange={() => set({ mode: 'range', to: Math.max(dayPick.from, dayPick.to) })} /> From
                  <select value={dayPick.from} onChange={(e) => { const f = Number(e.target.value); set({ mode: 'range', from: f, to: Math.max(f, dayPick.to) }); }} className={sel}>
                    {Array.from({ length: n }, (_, i) => <option key={i} value={i + 1}>{dayLabel(i)}</option>)}
                  </select>
                  to
                  <select value={Math.max(dayPick.from, dayPick.to)} onChange={(e) => set({ mode: 'range', to: Number(e.target.value) })} className={sel}>
                    {Array.from({ length: n }, (_, i) => i + 1 >= dayPick.from && <option key={i} value={i + 1}>{dayLabel(i)}</option>)}
                  </select>
                </label>
              </div>
              <div className="flex gap-3 px-6 pb-6">
                <button onClick={() => setDayPick(null)} className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50">Cancel</button>
                <button onClick={confirmDays} className="flex-1 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700">Continue</button>
              </div>
            </div>
          </div>
        );
      })()}

      {waDialog && (
        <WhatsAppSendDialog
          heading="Send diet plan on WhatsApp"
          phone={waDialog.phone}
          chatMessage={waDialog.chatMessage}
          invoiceCopy={waDialog.invoiceCopy}
          onClose={() => setWaDialog(null)}
        />
      )}

      {printPreviewHtml && (
        <div className="fixed inset-0 bg-black bg-opacity-60 flex flex-col items-center z-50 p-4 overflow-auto">
          <div className="flex gap-3 mb-3">
            <button onClick={handlePrintFromPreview} className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 flex items-center gap-2">
              <Printer className="w-4 h-4" /> Print
            </button>
            <button onClick={() => setPrintPreviewHtml(null)} className="px-4 py-2 bg-white rounded-lg hover:bg-gray-100 flex items-center gap-2">
              <X className="w-4 h-4" /> Close
            </button>
          </div>
          <iframe
            ref={printIframeRef}
            title="Diet plan print preview"
            srcDoc={printPreviewHtml}
            onLoad={(e) => { const d = e.target.contentDocument; if (d) e.target.style.height = `${d.documentElement.scrollHeight}px`; }}
            style={previewIframeStyle('A4')}
            className="bg-white shadow-2xl shrink-0 max-w-full"
          />
        </div>
      )}
    </div>
  );
};

export default DietModule;
