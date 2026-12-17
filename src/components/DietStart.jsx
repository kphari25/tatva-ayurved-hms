import React, { useState } from 'react';
import { Plus, Search, Edit, Trash2, Printer, MessageCircle, FileText, Users, ChevronDown, ChevronRight } from 'lucide-react';
import { patientFullName, searchPatients, dietPlanDays } from '../lib/dietPlan';

const shortDate = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');
const dayCount = (n) => `${n} day${n === 1 ? '' : 's'}`;
const templateSummary = (t) => [t.diet_type || 'Regular', t.calories_target && `${t.calories_target} kcal`, t.weekly ? 'Weekly, Mon–Sun' : dayCount(t.days?.length || 1)].filter(Boolean).join(' • ');

// The opening screen of Diet Plans: named templates on one side, admitted
// in-patients on the other. Clicking a patient shows their plans and lets a
// template be assigned or a new plan be written.
const DietStart = ({
  templates, ipPatients, plans, openPatientId, onOpenPatient,
  onNewTemplate, onEditTemplate, onDeleteTemplate,
  onAssignTemplate, onNewPlan, onEditPlan, onPrintPlan, onSendPlan,
}) => {
  const [search, setSearch] = useState('');
  const matching = searchPatients(ipPatients, search);
  const plansOf = (id) => plans
    .filter(p => p.patient_id === id)
    .sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
      {/* Templates */}
      <section className="lg:col-span-2 bg-white rounded-xl shadow-md p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
            <FileText className="w-5 h-5 text-amber-600" /> Diet Templates
          </h2>
          <button onClick={onNewTemplate} className="px-3 py-1.5 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 flex items-center gap-1.5">
            <Plus className="w-4 h-4" /> New Template
          </button>
        </div>
        {templates.length === 0 ? (
          <p className="text-sm text-gray-500">No templates yet. Create one, give it a name, and assign it to patients from the list.</p>
        ) : (
          <ul className="space-y-2">
            {templates.map(t => (
              <li key={t.id} className="flex items-center justify-between gap-2 p-3 border border-gray-200 rounded-lg">
                <div className="min-w-0">
                  <p className="font-medium text-gray-900 break-words">{t.name}</p>
                  <p className="text-sm text-gray-600">{templateSummary(t)}</p>
                </div>
                <div className="flex gap-1 shrink-0">
                  <button onClick={() => onEditTemplate(t)} title="Edit template" className="p-2 text-blue-600 hover:bg-blue-50 rounded">
                    <Edit className="w-4 h-4" />
                  </button>
                  <button onClick={() => onDeleteTemplate(t)} title="Delete template" className="p-2 text-red-600 hover:bg-red-50 rounded">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* In-patients */}
      <section className="lg:col-span-3 bg-white rounded-xl shadow-md p-5">
        <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2 mb-4">
          <Users className="w-5 h-5 text-green-600" /> In-Patients
        </h2>
        <div className="relative mb-3">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search admitted in-patients by name or IP number..."
            className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg"
          />
        </div>
        {matching.length === 0 ? (
          <p className="p-3 text-sm text-gray-500">
            {ipPatients.length === 0 ? 'No in-patients are admitted right now.' : 'No admitted in-patient matches that search.'}
          </p>
        ) : (
          <ul className="border border-gray-200 rounded-lg divide-y">
            {matching.map(patient => {
              const open = patient.id === openPatientId;
              const own = plansOf(patient.id);
              const Chevron = open ? ChevronDown : ChevronRight;
              return (
                <li key={patient.id}>
                  <button
                    onClick={() => onOpenPatient(open ? null : patient.id)}
                    aria-expanded={open}
                    className={`w-full p-3 text-left flex items-center gap-3 hover:bg-gray-50 ${open ? 'bg-green-50' : ''}`}
                  >
                    <Chevron className="w-4 h-4 text-gray-400 shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="block font-medium text-gray-900">{patientFullName(patient)}</span>
                      <span className="block text-sm text-gray-600">
                        {[patient.ip_number, patient.mrd_number || patient.patient_number, patient.room_number && `Room ${patient.room_number}`].filter(Boolean).join(' • ')}
                      </span>
                    </span>
                    <span className={`text-xs px-2 py-1 rounded-full shrink-0 ${own.length ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
                      {own.length ? `${own.length} plan${own.length === 1 ? '' : 's'}` : 'No plan'}
                    </span>
                  </button>

                  {open && (
                    <div className="px-4 pb-4 pt-3 bg-green-50 space-y-4">
                      {own.length > 0 && (
                        <div>
                          <p className="text-sm font-medium text-gray-700 mb-2">Diet plans</p>
                          <ul className="space-y-2">
                            {own.map(plan => {
                              const days = dietPlanDays(plan);
                              return (
                                <li key={plan.id} className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-gray-200 rounded-lg">
                                  <p className="text-sm text-gray-700">
                                    {[plan.diet_type, dayCount(days.length), plan.start_date && `from ${shortDate(plan.start_date)}`].filter(Boolean).join(' • ')}
                                  </p>
                                  <div className="flex gap-1 shrink-0">
                                    <button onClick={() => onPrintPlan(plan)} title="Print diet plan" className="p-2 text-gray-600 hover:bg-gray-100 rounded"><Printer className="w-4 h-4" /></button>
                                    <button onClick={() => onSendPlan(plan)} title="Send on WhatsApp" className="p-2 text-green-600 hover:bg-green-50 rounded"><MessageCircle className="w-4 h-4" /></button>
                                    <button onClick={() => onEditPlan(plan)} title="Edit diet plan" className="p-2 text-blue-600 hover:bg-blue-50 rounded"><Edit className="w-4 h-4" /></button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}

                      <div>
                        <p className="text-sm font-medium text-gray-700 mb-2">Assign a template</p>
                        {templates.some(t => t.weekly) && (
                          <p className="text-xs text-gray-500 mb-2">Weekly templates start from {patient.admission_date ? 'this patient\'s check-in date' : 'today (no check-in date on record)'}, each day on its own weekday's menu.</p>
                        )}
                        {templates.length === 0 ? (
                          <p className="text-sm text-gray-500">No templates yet.</p>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {templates.map(t => (
                              <button
                                key={t.id}
                                onClick={() => onAssignTemplate(patient, t)}
                                title={templateSummary(t)}
                                className="px-3 py-1.5 text-sm border border-amber-300 bg-white rounded-lg hover:bg-amber-100"
                              >
                                {t.name}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <button onClick={() => onNewPlan(patient)} className="px-3 py-1.5 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 flex items-center gap-1.5">
                        <Plus className="w-4 h-4" /> Create new diet plan
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};

export default DietStart;
