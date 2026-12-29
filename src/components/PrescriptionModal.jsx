import React, { useState, useEffect, useRef } from 'react';
import { X, Printer, Pill, Plus } from 'lucide-react';
import { db } from '../lib/firebase';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import PrintSectionModal from './PrintSectionModal';
import { formatDateOnly } from '../lib/formatDate';
import { fetchLatestDischargeSummary } from '../lib/dischargeSummary';
import { loadDoctorsList, findDoctorInfo } from '../lib/doctors';
import { buildPrescriptionHTML } from '../lib/prescriptionPrint';

const fmtDate = (d) => formatDateOnly(d);

// Read-only rollup of the structured medicine tables recorded for this
// patient — OP Visit Log entries for OP patients, IP Daily Progress entries
// for IP patients — printed as a proper Sl/Medicine/Dose/Frequency/
// Instructions/Days prescription instead of a flattened text summary.
const PrescriptionModal = ({ patient, onClose }) => {
  const patientId = patient?.firebaseId || patient?.id;
  const patientName = `${patient?.first_name || ''} ${patient?.last_name || ''}`.trim();
  const isIP = patient?.patient_type === 'IP';
  const [opEntries, setOpEntries] = useState([]); // op_visit_notes with medicine_items
  const [ipEntries, setIpEntries] = useState([]); // daily_progress with medicine_items
  // Advise on Discharge — Internal Medicines from the patient's latest
  // Discharge Summary — kept in sync here so the printed prescription
  // reflects whatever's currently in that table, not a separate,
  // hand-retyped list. Shown on every print regardless of which day is
  // picked below, since it isn't tied to a particular day.
  const [dischargeMedicines, setDischargeMedicines] = useState([]);
  const [dischargeDate, setDischargeDate] = useState('');
  const [allDoctors, setAllDoctors] = useState([]); // so the signature block can look up whoever is printed
  const [doctorDesignation, setDoctorDesignation] = useState('');
  const [doctorRegistrationNumber, setDoctorRegistrationNumber] = useState('');
  const [printPageSize, setPrintPageSize] = useState('A4');
  // Optional sections, printed only once added: procedures the doctor decides on
  // after examining the patient, and when to come for review. null = not added;
  // added but left empty, it prints blank to write in by hand. Not stored, so
  // they apply to the prescriptions printed while this window is open.
  const [procedures, setProcedures] = useState(null);
  const [reviewDays, setReviewDays] = useState(null);
  // IP only: investigations & procedure from the IP Case Sheet, printed when
  // ticked. null = no case sheet saved (or it could not be read).
  const [caseSheet, setCaseSheet] = useState(null);
  const [caseSheetError, setCaseSheetError] = useState(false);
  const [includeCaseSheet, setIncludeCaseSheet] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showPrintOptions, setShowPrintOptions] = useState(false);
  // Print preview — in-page iframe printed via its own contentWindow, same
  // pattern as MedicineSaleModal/InvoiceModal/DischargeSummaryModal (see
  // medicineSalePrint.js for why: window.open()+document.write() silently
  // crashes whenever the popup is blocked, since it calls .document on the
  // null it returns — this component was the one place in the app still
  // using that old pattern).
  const [printPreviewHtml, setPrintPreviewHtml] = useState(null);
  const printIframeRef = useRef(null);

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Everything the window needs is fetched at the same time (it used to be
  // four requests one after another), and only the collection that applies to
  // this patient is read — IP patients use the daily progress entries, OP
  // patients the visit log, so the other one was never shown anyway.
  const loadData = async () => {
    if (!patientId) return;
    try {
      setLoading(true);

      const entriesPromise = getDocs(query(collection(db, isIP ? 'daily_progress' : 'op_visit_notes'), where('patient_id', '==', patientId)))
        .then(snap => {
          const list = snap.docs.map(d => d.data()).filter(v => (v.medicine_items || []).some(i => i.item_name));
          list.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
          return list;
        });
      // Tolerant of assigned_doctor carrying a shorter name than the doctor's
      // own record (e.g. "Dr. Satheesh" vs the HR/User Management record's
      // full "Dr. Satheesh Kumar"). A failed doctor lookup only costs the
      // designation/registration number on the print — never the medicines.
      const doctorsPromise = loadDoctorsList().catch(() => []);

      // A failure here only costs the optional sections, never the medicines.
      const caseSheetPromise = isIP
        ? getDoc(doc(db, 'ip_case_sheets', patientId))
          .then(snap => (snap.exists() ? snap.data() : null))
          .catch(e => {
            console.error('Error loading IP case sheet:', e);
            setCaseSheetError(true);
            return null;
          })
        : Promise.resolve(null);

      const [entries, latestSummary, doctorsList, sheet] = await Promise.all([
        entriesPromise,
        fetchLatestDischargeSummary(patientId),
        doctorsPromise,
        caseSheetPromise,
      ]);
      setCaseSheet(sheet);

      (isIP ? setIpEntries : setOpEntries)(entries);

      if (latestSummary) {
        setDischargeMedicines((latestSummary.discharge_internal_medicines || []).filter(m => m.item_name));
        setDischargeDate(latestSummary.discharge_date || '');
      }

      setAllDoctors(doctorsList);
      const match = patient?.assigned_doctor ? findDoctorInfo(doctorsList, patient.assigned_doctor) : null;
      if (match) {
        setDoctorDesignation(match.designation || '');
        setDoctorRegistrationNumber(match.registrationNumber || '');
      }
    } catch (e) {
      console.error('Error loading prescription:', e);
    } finally {
      setLoading(false);
    }
  };

  // Every entry (day for IP, visit for OP) shown at a glance here, then a
  // specific one (or all of them) picked when actually printing — OP used
  // to always show/print only the latest visit, silently dropping earlier
  // visits' medicines from the prescription.
  const allEntries = isIP ? ipEntries : opEntries;
  const investigations = String(caseSheet?.investigations || '').trim();
  const sheetProcedure = String(caseSheet?.procedure || '').trim();
  const reports = caseSheet?.investigation_attachments || [];
  const hasCaseSheetDetails = !!(investigations || sheetProcedure || reports.length);
  const previewEntries = allEntries;

  const buildPrintHTML = (entries, pageSize = 'A4') => {
    // "Signed By" on the most recent entry that has one is who actually saw
    // the patient for this prescription — a closer match than the patient's
    // general assigned_doctor, which may be unset or belong to someone else.
    // Whichever source it comes from may or may not already include a "Dr."
    // prefix (assigned_doctor is typically stored with one, signed_by is
    // free text and usually isn't), so strip it before we add our own below.
    const attendingDoctor = (entries.find(e => e.signed_by)?.signed_by || patient?.assigned_doctor || '')
      .replace(/^dr\.?\s*/i, '')
      .trim();

    // The signature shows the designation/registration of the doctor whose name is
    // printed (the one who signed, which can differ from the patient's assigned doctor).
    // If the printed name can't be matched to exactly one doctor, print no
    // designation/registration rather than borrow the assigned doctor's —
    // the signer may be a different person.
    const attendingInfo = attendingDoctor ? findDoctorInfo(allDoctors, attendingDoctor) : null;
    const printedIsAssigned = !!patient?.assigned_doctor &&
      attendingDoctor.toLowerCase() === patient.assigned_doctor.replace(/^dr\.?\s*/i, '').trim().toLowerCase();
    const sigDesignation = attendingInfo ? (attendingInfo.designation || '') : (printedIsAssigned ? doctorDesignation : '');
    const sigRegistration = attendingInfo ? (attendingInfo.registrationNumber || '') : (printedIsAssigned ? doctorRegistrationNumber : '');

    return buildPrescriptionHTML({
      patient, patientName, entries, pageSize, dischargeMedicines, dischargeDate, procedures, reviewDays,
      caseSheet: includeCaseSheet && hasCaseSheetDetails ? caseSheet : null,
      doctor: { name: attendingDoctor, designation: sigDesignation, registration: sigRegistration },
    });
  };

  const printEntries = (entries) => {
    setPrintPreviewHtml(buildPrintHTML(entries, printPageSize));
  };

  const handlePrintFromPreview = () => {
    const win = printIframeRef.current?.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
  };

  // With more than one entry recorded (day for IP, visit for OP), offer
  // "All Pages" (everything combined) or a specific one, reusing the same
  // picker used by the OP/IP case sheets.
  const handlePrintClick = () => {
    if (allEntries.length > 1) {
      setShowPrintOptions(true);
    } else {
      printEntries(allEntries);
    }
  };

  const handlePickSection = (sectionId) => {
    if (sectionId === 'all') {
      printEntries(allEntries);
    } else {
      printEntries(allEntries.filter(e => e.date === sectionId));
    }
  };

  // A day/visit can have more than one entry (e.g. a morning and an evening
  // IP note) — collapse to one picker option per distinct date, since
  // "print this one" already combines every entry recorded on it.
  const daySections = [...new Set(allEntries.map(e => e.date))].map(date => ({ id: date, label: fmtDate(date) }));

  return (
    <>
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">

        <div className="sticky top-0 bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl z-10">
          <div className="flex items-center gap-3">
            <Pill className="w-6 h-6" />
            <div>
              <h2 className="text-xl font-bold">Prescription</h2>
              <p className="text-teal-100 text-sm">
                {patientName}
                {patient?.mrd_number && <span className="ml-2 font-mono">{patient.mrd_number}</span>}
                {patient?.ip_number && <span className="ml-2 font-mono">{patient.ip_number}</span>}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-teal-700 rounded-lg p-0.5 text-xs font-medium" title="Paper size for printing">
              {['A4', 'A5'].map(size => (
                <button
                  key={size}
                  onClick={() => setPrintPageSize(size)}
                  className={`px-2.5 py-1 rounded-md transition-colors ${printPageSize === size ? 'bg-white text-teal-700' : 'text-teal-100 hover:bg-teal-600'}`}
                >
                  {size}
                </button>
              ))}
            </div>
            <button
              onClick={handlePrintClick}
              disabled={loading}
              title={loading ? 'Still loading the doctor\'s details…' : undefined}
              className="flex items-center gap-1 px-3 py-1.5 bg-white text-teal-700 rounded-lg text-sm font-medium hover:bg-teal-50 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Printer className="w-4 h-4" /> Print
            </button>
            <button onClick={onClose} className="hover:bg-teal-700 p-2 rounded"><X className="w-5 h-5" /></button>
          </div>
        </div>

        <div className="p-6">
          <p className="text-xs text-gray-500 mb-4">
            {isIP
              ? 'Automatically compiled from the Medication table entered in IP Daily Progress. Choose which day (or all days) to print above.'
              : 'Automatically compiled from the Medication table entered in every OP Visit Log entry. Choose which visit (or all visits) to print above.'}
          </p>

          {isIP && !loading && (
            <div className="mb-4 border border-gray-200 rounded-xl p-3">
              <label className={`flex items-center gap-2 text-sm font-semibold ${hasCaseSheetDetails ? 'text-gray-700 cursor-pointer' : 'text-gray-400'}`}>
                <input
                  type="checkbox"
                  checked={includeCaseSheet && hasCaseSheetDetails}
                  disabled={!hasCaseSheetDetails}
                  onChange={e => setIncludeCaseSheet(e.target.checked)}
                  className="w-4 h-4 accent-teal-600"
                />
                Include investigations &amp; procedures from the IP Case Sheet
              </label>
              {caseSheetError ? (
                <p className="text-xs text-red-600 mt-1">Could not read the IP Case Sheet. Close this window and open it again.</p>
              ) : !hasCaseSheetDetails && (
                <p className="text-xs text-gray-500 mt-1">Nothing saved yet in the case sheet's Investigations &amp; Procedure tab.</p>
              )}
              {includeCaseSheet && hasCaseSheetDetails && (
                <div className="mt-2 space-y-2 text-sm text-gray-700 bg-gray-50 rounded-lg p-3 max-h-48 overflow-y-auto">
                  {(investigations || reports.length > 0) && (
                    <div>
                      <p className="text-xs font-semibold text-teal-700 uppercase">Investigations</p>
                      {investigations && <p className="whitespace-pre-wrap">{investigations}</p>}
                      {reports.length > 0 && <p>Reports on file: {reports.map(r => r.report_type).join(', ')}</p>}
                    </div>
                  )}
                  {sheetProcedure && (
                    <div>
                      <p className="text-xs font-semibold text-teal-700 uppercase">Procedures</p>
                      <p className="whitespace-pre-wrap">{sheetProcedure}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {(procedures === null || reviewDays === null) && (
            <div className="mb-4 flex flex-wrap gap-2">
              {procedures === null && (
                <button type="button" onClick={() => setProcedures('')} className="flex items-center gap-1 px-3 py-1.5 border border-dashed border-teal-400 text-teal-700 rounded-lg text-sm font-medium hover:bg-teal-50">
                  <Plus className="w-4 h-4" /> Procedures Advised
                </button>
              )}
              {reviewDays === null && (
                <button type="button" onClick={() => setReviewDays('')} className="flex items-center gap-1 px-3 py-1.5 border border-dashed border-teal-400 text-teal-700 rounded-lg text-sm font-medium hover:bg-teal-50">
                  <Plus className="w-4 h-4" /> Review After
                </button>
              )}
            </div>
          )}

          {procedures !== null && (
            <div className="mb-4">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-semibold text-gray-700" htmlFor="rx-procedures">Procedures Advised</label>
                <button type="button" onClick={() => setProcedures(null)} className="text-xs text-red-600 hover:underline">Remove</button>
              </div>
              <textarea
                id="rx-procedures"
                rows={3}
                value={procedures}
                onChange={e => setProcedures(e.target.value)}
                placeholder="Procedures to be done after examining the patient. Leave empty to print a blank box to write in."
                className="w-full border border-gray-300 rounded-lg p-2 text-sm"
              />
            </div>
          )}

          {reviewDays !== null && (
            <div className="mb-4">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-semibold text-gray-700" htmlFor="rx-review">Review After (days)</label>
                <button type="button" onClick={() => setReviewDays(null)} className="text-xs text-red-600 hover:underline">Remove</button>
              </div>
              <input
                id="rx-review"
                type="number"
                min="1"
                value={reviewDays}
                onChange={e => setReviewDays(e.target.value)}
                placeholder="e.g. 14"
                className="w-32 border border-gray-300 rounded-lg p-2 text-sm"
              />
              <p className="text-xs text-gray-500 mt-1">Leave empty to print a blank to fill in by hand.</p>
            </div>
          )}

          {loading ? (
            <div className="text-center py-10 text-gray-400">Loading prescription…</div>
          ) : previewEntries.length === 0 && dischargeMedicines.length === 0 ? (
            <div className="text-center py-10 text-gray-400 bg-gray-50 rounded-xl border border-dashed border-gray-300">
              No medications recorded yet. Add a Medication table entry in {isIP ? 'IP Daily Progress' : "the OP case sheet's Visit Log"}.
            </div>
          ) : (
            <div className="space-y-4">
              {previewEntries.map((entry, idx) => (
                <div key={idx} className="border border-gray-200 rounded-xl overflow-hidden">
                  <div className="bg-gray-50 px-4 py-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-teal-700">{isIP ? 'IP Daily Progress' : 'OP Visit Log'}</span>
                    {entry.date && <span className="text-xs text-gray-500">{fmtDate(entry.date)}</span>}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-white border-b border-gray-100">
                        <tr>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase w-8">#</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Medicine</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Dose</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Frequency</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Instructions</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase w-16">Days</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {(entry.medicine_items || []).filter(i => i.item_name).map((item, i) => (
                          <tr key={i}>
                            <td className="px-3 py-1.5 text-gray-400">{i + 1}</td>
                            <td className="px-3 py-1.5 text-gray-800 font-medium">{item.item_name}</td>
                            <td className="px-3 py-1.5 text-gray-700">{item.dose}</td>
                            <td className="px-3 py-1.5 text-gray-700">{item.frequency}</td>
                            <td className="px-3 py-1.5 text-gray-700">{item.instructions}</td>
                            <td className="px-3 py-1.5 text-gray-700">{item.days}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}

              {dischargeMedicines.length > 0 && (
                <div className="border border-teal-200 rounded-xl overflow-hidden">
                  <div className="bg-teal-50 px-4 py-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-teal-700">Advised on Discharge</span>
                    {dischargeDate && <span className="text-xs text-gray-500">{fmtDate(dischargeDate)}</span>}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-white border-b border-gray-100">
                        <tr>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase w-8">#</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Medicine</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Dose</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Frequency</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Instructions</th>
                          <th className="px-3 py-1.5 text-left text-xs font-medium text-gray-500 uppercase w-16">Days</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {dischargeMedicines.map((item, i) => (
                          <tr key={i}>
                            <td className="px-3 py-1.5 text-gray-400">{i + 1}</td>
                            <td className="px-3 py-1.5 text-gray-800 font-medium">{item.item_name}</td>
                            <td className="px-3 py-1.5 text-gray-700">{item.dose}</td>
                            <td className="px-3 py-1.5 text-gray-700">{item.frequency}</td>
                            <td className="px-3 py-1.5 text-gray-700">{item.instructions}</td>
                            <td className="px-3 py-1.5 text-gray-700">{item.days}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {showPrintOptions && (
        <PrintSectionModal
          title="Print Prescription"
          sections={daySections}
          onPrint={handlePickSection}
          onClose={() => setShowPrintOptions(false)}
        />
      )}
    </div>

    {printPreviewHtml && (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
        <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col">
          <div className="sticky top-0 bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
            <div>
              <h2 className="text-xl font-bold">Print Preview</h2>
              <p className="text-teal-100 text-sm">{patientName} · {printPageSize} paper</p>
            </div>
            <button onClick={() => setPrintPreviewHtml(null)} className="hover:bg-teal-700 p-2 rounded">
              <X className="w-6 h-6" />
            </button>
          </div>

          <div className="px-6 py-3 border-b border-gray-200 flex items-center justify-end bg-gray-50">
            <button
              onClick={handlePrintFromPreview}
              className="flex items-center gap-2 px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 text-sm font-medium"
            >
              <Printer className="w-4 h-4" /> Print
            </button>
          </div>

          <div className="flex-1 overflow-auto bg-gray-200 p-6 flex justify-center">
            <iframe
              ref={printIframeRef}
              title="Prescription print preview"
              srcDoc={printPreviewHtml}
              // Matches the old auto-print-on-open behavior — fires once the
              // preview has finished rendering, with the header button above
              // still there for a manual re-print.
              onLoad={handlePrintFromPreview}
              className="bg-white shadow-lg"
              style={printPageSize === 'A5'
                ? { width: '559px', height: '794px', flexShrink: 0, border: 'none' }
                : { width: '794px', height: '1123px', flexShrink: 0, border: 'none' }}
            />
          </div>
        </div>
      </div>
    )}
    </>
  );
};

export default PrescriptionModal;
