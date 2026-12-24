import React, { useState, useEffect, useRef } from 'react';
import { X, Printer, Save, FileText, MessageSquare, MessageCircle, Plus } from 'lucide-react';
import { invoiceMessage, invoiceTemplate, invoiceCopyTemplate } from '../lib/whatsapp';
import { buildInvoicePdfBase64, invoicePdfFilename } from '../lib/invoicePdf';
import WhatsAppSendDialog from './WhatsAppSendDialog';
import { collection, doc, getDoc, updateDoc, query, where, getDocs } from 'firebase/firestore';
import { advanceBalance, formatRupees, isCancelled, planNewBill, ADVANCE_MODE } from '../lib/payments';
import { addAdvance, saveInvoiceWithAdvances, assertReferenceFree, attachProofSafely } from '../lib/billing';
import { PayDialog } from './MoneyDialogs';
import AdvanceReceiptModal from './AdvanceReceiptModal';
import { checkProofFile } from '../lib/paymentProof';
import { checkReference, needsReference, normalizeReference, paymentsNeedReference } from '../lib/paymentReference';
import { db } from '../lib/firebase';
import { peekNextDocumentNumber, reserveNextDocumentNumber } from '../lib/documentNumbers';
import { sendInvoiceSMS } from '../lib/sms';
import { ROOMS, ROOM_TYPES, ROOM_RATES, getRoomRate } from '../lib/rooms';
import { addDaysToDateString, formatDateOnly, todayLocalDateStr } from '../lib/formatDate';
import { buildInvoicePrintHTML } from '../lib/invoicePrint';
import { previewIframeStyle } from '../lib/printPreviewSize';
import { buildChargeLines, buildDayLines } from '../lib/invoiceCharges';

const DOCTOR_FEE_PER_DAY = 200;
const NURSING_FEE_PER_DAY = 150;

const InvoiceModal = ({ patient, onClose, onSave, registrationFee = 0, consultationFee = 0, offerCheckout = false }) => {
  const isRegistrationInvoice = registrationFee > 0;
  const isConsultationInvoice = consultationFee > 0;
  const [invoiceType, setInvoiceType] = useState(patient?.patient_type === 'IP' ? 'IP' : 'OP');
  const [saving, setSaving] = useState(false);
  const [waDialog, setWaDialog] = useState(null); // confirm-before-send WhatsApp dialog
  // Guards against a double-submit creating two invoices: a second click
  // landing before React re-renders the disabled button (setSaving(true)
  // is state, not synchronous) would otherwise slip through — this ref
  // updates immediately, in the same tick as the first click.
  const savingRef = useRef(false);
  const [sendingSMS, setSendingSMS] = useState(false);
  const [smsStatus, setSmsStatus] = useState(null); // null | 'sent' | 'failed'
  const [savedInvoiceData, setSavedInvoiceData] = useState(null);

  // Print preview — in-page iframe printed via its own contentWindow, same
  // pattern as MedicineSaleModal (see medicineSalePrint.js for why this
  // replaced window.open()+document.write(): unreliable across Chrome/Safari).
  const [printPreviewData, setPrintPreviewData] = useState(null);
  const [printPageSize, setPrintPageSize] = useState('A4');
  const [printOrientation, setPrintOrientation] = useState('portrait');
  const [closeOnPreviewDismiss, setCloseOnPreviewDismiss] = useState(false);
  const printIframeRef = useRef(null);

  // Shown after a Save & Print completes, only when opened via the
  // Discharge shortcut (offerCheckout) — lets staff flip the patient out of
  // the Active list right after the final invoice is printed, instead of
  // the record silently staying "Active" until someone remembers to do it
  // via Discharge Summary.
  const [showCheckoutPrompt, setShowCheckoutPrompt] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);

  // Treatments picked from the price list on the patient's case sheet (OP or IP),
  // auto-synced but editable here — a line can be removed from just this invoice
  // (e.g. it was billed already, or picked in error) without touching the case
  // sheet/daily progress record it came from. Medicines are billed separately,
  // via Medicine Sale, and don't appear on this invoice.
  const [priceListItems, setPriceListItems] = useState([]);
  // Ad-hoc charges added directly on the invoice, on top of the price-list treatments.
  const [additionalCharges, setAdditionalCharges] = useState([]);
  useEffect(() => {
    const patientId = patient?.firebaseId || patient?.id;
    if (!patientId) return;
    const loadTreatmentItems = async () => {
      try {
        const items = [];
        const caseSheetCollection = invoiceType === 'IP' ? 'ip_case_sheets' : 'op_case_sheets';
        const caseSheetSnap = await getDoc(doc(db, caseSheetCollection, patientId));
        if (caseSheetSnap.exists()) {
          const cs = caseSheetSnap.data();
          // No visit-specific date on a case sheet pick — falls back to the
          // admission date for IP, or is left undated for OP (prints as '-').
          (cs.treatment_items || []).forEach(it => items.push({ ...it, source: 'Case Sheet', date: cs.admission_date || null }));
        }

        // IP treatments are mostly logged day-to-day; OP follow-ups are logged per visit — both should bill too.
        const logCollection = invoiceType === 'IP' ? 'daily_progress' : 'op_visit_notes';
        const logSnap = await getDocs(query(collection(db, logCollection), where('patient_id', '==', patientId)));
        const sourceLabel = invoiceType === 'IP' ? 'Daily Progress' : 'Visit';
        logSnap.docs.forEach(d => {
          const data = d.data();
          const rowSource = data.date ? `${sourceLabel} · ${data.date}` : sourceLabel;
          (data.treatment_items || []).forEach(it => items.push({ ...it, source: rowSource, date: data.date || null }));
        });

        setPriceListItems(items);
      } catch (e) {
        console.error('Error loading treatment items:', e);
      }
    };
    loadTreatmentItems();
  }, [invoiceType, patient]);

  const addAdditionalCharge = () => setAdditionalCharges(prev => [...prev, { label: '', amount: 0 }]);
  const updateAdditionalCharge = (idx, field, value) =>
    setAdditionalCharges(prev => prev.map((c, i) => (i === idx ? { ...c, [field]: value } : c)));
  const removeAdditionalCharge = (idx) => setAdditionalCharges(prev => prev.filter((_, i) => i !== idx));

  const removeTreatmentItem = (idx) => setPriceListItems(prev => prev.filter((_, i) => i !== idx));

  const priceListTotal = priceListItems.reduce((sum, it) => sum + (Number(it.price) || 0), 0);

  const calculateTreatmentCharges = () =>
    priceListTotal +
    additionalCharges.reduce((sum, c) => sum + (parseFloat(c.amount) || 0), 0);

  const [formData, setFormData] = useState({
    invoice_date: todayLocalDateStr(),
    nursing_fees: 0,
    doctor_fees: 0,
    lab_test_charges: 0,
    // "Already paid" is only for a later invoice that repeats the fee. The
    // registration invoice is where the fee is collected, so it is charged.
    registration_fee: isRegistrationInvoice ? registrationFee : 0,
    reg_fee_already_paid: false,
    consultation_fees: isConsultationInvoice ? consultationFee : 0,
    room_rent: 0,
    room_type: '',
    room_number: '',
    admission_date: patient?.admission_date || '',
    discharge_date: '',
    days: 0,
    // Diet days are counted separately: a bystander may not eat every meal the
    // patient does.
    patient_mess_days: 0,
    bystander_mess_days: 0,
    laundry_charges: '',
    laundry_items: [],
    patient_meals: { breakfast: 0, lunch: 0, dinner: 0, snacks: 0 },
    bystander_meals: { breakfast: 0, lunch: 0, dinner: 0, snacks: 0 },
    gst_percentage: 0,
    discount: 0,
    payment_mode: 'Cash',
    notes: isRegistrationInvoice
      ? 'Registration fee invoice — fee collected at time of registration.'
      : isConsultationInvoice
        ? 'Consultation fee invoice — returning patient check-in.'
        : ''
  });

  const [messTab, setMessTab] = useState('patient'); // 'patient' | 'bystander'

  // Money taken now. Blank means the whole balance, which is the usual case.
  const [received, setReceived] = useState('');
  const [proofFile, setProofFile] = useState(null);
  // Everything this patient has paid ahead, including what is used up (its
  // receipt can still be reprinted).
  const [paidAhead, setPaidAhead] = useState([]);
  const advances = paidAhead.filter(a => advanceBalance(a) > 0);
  const [receiving, setReceiving] = useState(''); // '' | 'registration' | 'advance'
  const [receipt, setReceipt] = useState(null);
  const [dayBillDate, setDayBillDate] = useState(todayLocalDateStr());
  const [useAdvance, setUseAdvance] = useState(true);
  useEffect(() => {
    const patientId = patient?.firebaseId || patient?.id;
    if (!patientId) return;
    getDocs(query(collection(db, 'patient_advances'), where('patient_id', '==', patientId)))
      .then(snap => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(a => !isCancelled(a));
        setPaidAhead(list);
        // A registration fee taken earlier and not yet billed belongs on this invoice.
        const fee = list.find(a => a.purpose === 'registration' && !a.applications?.length && advanceBalance(a) > 0);
        if (fee) setFormData(prev => (Number(prev.registration_fee) > 0 ? prev : { ...prev, registration_fee: fee.amount }));
      })
      .catch(e => console.error('Error loading advances:', e));
  }, [patient]);
  const advanceAvailable = advances.reduce((sum, a) => sum + advanceBalance(a), 0);
  // Its money is deducted as an advance, so "Already Paid" would deduct it twice.
  const regFeeHeld = advances.some(a => a.purpose === 'registration');

  // Records the money, so every receipt handed out is in the accounts, then
  // shows the receipt. The invoice made later uses it up.
  const receiveAhead = async (payment) => {
    const purpose = receiving;
    const ref = await addAdvance({ patient, ...payment, purpose });
    // The money is saved; a failure from here on must not look like it was not.
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) return;
      const saved = { ...snap.data(), id: snap.id };
      setPaidAhead(prev => [...prev, saved]);
      setUseAdvance(true);
      if (purpose === 'registration') {
        setFormData(prev => ({ ...prev, registration_fee: Number(prev.registration_fee) > 0 ? prev.registration_fee : saved.amount, reg_fee_already_paid: false }));
      }
      setReceipt(saved);
    } catch (e) { console.error('Could not open the receipt:', e); }
  };

  const calcMessTotal = (meals) =>
    Object.values(meals).reduce((sum, v) => sum + (parseFloat(v) || 0), 0);

  const messDaysOf = (tab) => parseFloat(formData[`${tab}_mess_days`]) || 0;
  const calcDietCharges = () =>
    calcMessTotal(formData.patient_meals) * messDaysOf('patient') +
    calcMessTotal(formData.bystander_meals) * messDaysOf('bystander');

  // Laundry is either one total, or the charge for each day. Once a day is
  // added the total is the sum of the days.
  const laundryRows = formData.laundry_items;
  const calcLaundryTotal = () => (laundryRows.length > 0
    ? laundryRows.reduce((sum, r) => sum + (parseFloat(r.amount) || 0), 0)
    : parseFloat(formData.laundry_charges) || 0);
  const addLaundryRow = () => setFormData(prev => {
    const last = prev.laundry_items[prev.laundry_items.length - 1];
    const date = last?.date ? addDaysToDateString(last.date, 1) : (prev.admission_date || todayLocalDateStr());
    return { ...prev, laundry_items: [...prev.laundry_items, { date, amount: '' }] };
  });
  const updateLaundryRow = (idx, field, value) => setFormData(prev => ({
    ...prev, laundry_items: prev.laundry_items.map((r, i) => (i === idx ? { ...r, [field]: value } : r)),
  }));
  const removeLaundryRow = (idx) => setFormData(prev => ({ ...prev, laundry_items: prev.laundry_items.filter((_, i) => i !== idx) }));
  const laundryItemsToSave = () => laundryRows
    .map(r => ({ date: r.date, amount: parseFloat(r.amount) || 0 }))
    .filter(r => r.amount > 0);

  const calcStayDays = (admissionDate, dischargeDate) => {
    if (!admissionDate || !dischargeDate) return null;
    const admission = new Date(admissionDate);
    const discharge = new Date(dischargeDate);
    if (isNaN(admission) || isNaN(discharge) || discharge < admission) return null;
    return Math.max(1, Math.round((discharge - admission) / (1000 * 60 * 60 * 24)));
  };

  // The doctor's and nursing fees are fixed per-day rates for IP stays — always
  // kept in sync with the current "Days" value so they never drift out of date
  // when the stay length changes, the same way "Days" itself tracks the
  // admission/discharge dates.
  const applyAutoFees = (data) => {
    if (invoiceType !== 'IP') return data;
    const days = parseFloat(data.days) || 0;
    return { ...data, doctor_fees: days * DOCTOR_FEE_PER_DAY, nursing_fees: days * NURSING_FEE_PER_DAY };
  };

  const handleStayDateChange = (field, value) => {
    const updated = { ...formData, [field]: value };
    const stayDays = calcStayDays(updated.admission_date, updated.discharge_date);
    if (stayDays !== null) {
      updated.days = stayDays;
      updated.patient_mess_days = stayDays;
      updated.bystander_mess_days = stayDays;
    }
    setFormData(applyAutoFees(updated));
  };

  // Pre-fill room + stay dates from the IP Case Sheet the moment this opens
  // for an IP patient, so staff don't have to re-enter what was already
  // recorded at admission. Runs once on open — later manual edits here are
  // left alone rather than being overwritten.
  useEffect(() => {
    const patientId = patient?.firebaseId || patient?.id;
    if (invoiceType !== 'IP' || !patientId) return;
    getDoc(doc(db, 'ip_case_sheets', patientId)).then(snap => {
      if (!snap.exists()) return;
      const cs = snap.data();
      const dischargeDate = cs.discharge_date
        || (patient?.admission_date && patient?.expected_stay_days != null
          ? addDaysToDateString(patient.admission_date, Number(patient.expected_stay_days))
          : '');
      setFormData(prev => {
        const updated = {
          ...prev,
          // Patient record's own admission_date takes priority; the IP Case
          // Sheet's admission_date (entered separately by the ward) is only
          // used to fill the gap when the patient record never got one.
          ...(!prev.admission_date && cs.admission_date ? { admission_date: cs.admission_date } : {}),
          // Rate is a pure function of A/C vs Non-A/C (see rooms.js) — most
          // rooms support either, so the type actually chosen at admission
          // (stored on the case sheet) is what determines it, not the room
          // number alone.
          ...(cs.room_number ? { room_number: cs.room_number, room_type: cs.room_type || '', room_rent: getRoomRate(cs.room_type) || prev.room_rent } : {}),
          ...(dischargeDate ? { discharge_date: dischargeDate } : {}),
        };
        const stayDays = calcStayDays(updated.admission_date, updated.discharge_date);
        if (stayDays !== null) {
          updated.days = stayDays;
          updated.patient_mess_days = stayDays;
          updated.bystander_mess_days = stayDays;
          updated.doctor_fees = stayDays * DOCTOR_FEE_PER_DAY;
          updated.nursing_fees = stayDays * NURSING_FEE_PER_DAY;
        }
        return updated;
      });
    }).catch(e => console.error('Error pre-filling room/stay info:', e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Default the per-day meal rates from Mess Management's Set Prices, so
  // staff aren't re-typing ₹80/₹120/etc. on every invoice — still fully
  // editable below for a one-off adjustment.
  useEffect(() => {
    if (invoiceType !== 'IP') return;
    getDoc(doc(db, 'meal_prices', 'default')).then(snap => {
      if (!snap.exists()) return;
      const prices = snap.data();
      setFormData(prev => ({
        ...prev,
        patient_meals: {
          breakfast: prev.patient_meals.breakfast || prices.breakfast || 0,
          lunch: prev.patient_meals.lunch || prices.lunch || 0,
          dinner: prev.patient_meals.dinner || prices.dinner || 0,
          snacks: prev.patient_meals.snacks || prices.snacks || 0,
        },
        bystander_meals: {
          breakfast: prev.bystander_meals.breakfast || prices.breakfast || 0,
          lunch: prev.bystander_meals.lunch || prices.lunch || 0,
          dinner: prev.bystander_meals.dinner || prices.dinner || 0,
          snacks: prev.bystander_meals.snacks || prices.snacks || 0,
        },
      }));
    }).catch(e => console.error('Error loading meal prices:', e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceType]);

  const chargeLines = buildChargeLines({
    ...formData,
    invoice_type: invoiceType,
    treatment_items: priceListItems,
    additional_charges: additionalCharges,
    patient_mess_per_day: calcMessTotal(formData.patient_meals),
    bystander_mess_per_day: calcMessTotal(formData.bystander_meals),
    laundry_charges: calcLaundryTotal(),
  });

  const dayLines = buildDayLines({
    ...formData,
    invoice_type: invoiceType,
    treatment_items: priceListItems,
    patient_mess_per_day: calcMessTotal(formData.patient_meals),
    bystander_mess_per_day: calcMessTotal(formData.bystander_meals),
  }, dayBillDate);
  const dayTotal = dayLines.reduce((sum, l) => sum + l.amount, 0);

  // Gross = every line item including registration fee
  const calculateGross = () => chargeLines.reduce((sum, l) => sum + l.amount, 0);

  // Subtotal = gross minus registration fee already paid
  const calculateSubtotal = () => {
    const gross = calculateGross();
    const regPaid = formData.reg_fee_already_paid ? (parseFloat(formData.registration_fee) || 0) : 0;
    return gross - regPaid;
  };

  // No GST on patient invoices.
  const calculateTotal = () => calculateSubtotal() - (parseFloat(formData.discount) || 0);

  const planPayment = () => planNewBill({
    total: calculateTotal(),
    received,
    mode: formData.payment_mode,
    date: formData.invoice_date,
    useAdvance,
    advances,
    user: JSON.parse(localStorage.getItem('currentUser') || '{}').email || '',
    at: new Date().toISOString(),
    reference: needsReference(formData.payment_mode) ? normalizeReference(formData.upi_reference) : '',
  });

  // What the invoice shows as "Payment Mode".
  const paymentModeFor = (plan) => {
    const payments = plan.payments || [];
    if (payments.some(p => p.mode !== ADVANCE_MODE)) return formData.payment_mode;
    if (payments.length) return ADVANCE_MODE;
    return calculateTotal() > 0 ? 'Credit' : formData.payment_mode;
  };

  // "A" + zero-padded number, shared with medicine sale bills and reserved
  // atomically on save so no two invoices/bills get the same number — see
  // lib/documentNumbers.js.

  const handleSaveInvoice = async () => {
    if (savingRef.current) return;
    // Saving leaves this form open (for SMS / WhatsApp), so a second click
    // must not create the same invoice again.
    if (savedInvoiceData) { handlePrint(savedInvoiceData); return; }
    const plan = planPayment();
    if (plan.error) { alert(plan.error); return; }
    if (paymentsNeedReference(plan.payments)) {
      const checkedRef = checkReference(formData.upi_reference);
      if (checkedRef.error) { alert(checkedRef.error); return; }
      const proofProblem = checkProofFile(proofFile);
      if (proofProblem) { alert(proofProblem); return; }
    }
    savingRef.current = true;
    try {
      setSaving(true);
      await assertReferenceFree(plan.payments);

      const invoiceData = {
        invoice_number: await reserveNextDocumentNumber(),
        patient_id: patient.firebaseId || patient.id,
        patient_number: patient.patient_number,
        mrd_number: patient.mrd_number || '',
        ip_number: patient.ip_number || '',
        patient_name: `${patient.first_name} ${patient.last_name}`,
        patient_phone: patient.phone,
        patient_address: patient.address,
        invoice_type: invoiceType,
        invoice_date: formData.invoice_date,
        treatment_charges: calculateTreatmentCharges(),
        treatment_items: priceListItems,
        charge_layout: 'summary',
        medicine_items: [],
        additional_charges: additionalCharges,
        nursing_fees: parseFloat(formData.nursing_fees) || 0,
        doctor_fees: parseFloat(formData.doctor_fees) || 0,
        lab_test_charges: parseFloat(formData.lab_test_charges) || 0,
        room_rent: invoiceType === 'IP' ? parseFloat(formData.room_rent) || 0 : 0,
        room_type: invoiceType === 'IP' ? formData.room_type : '',
        room_number: invoiceType === 'IP' ? formData.room_number : '',
        admission_date: invoiceType === 'IP' ? formData.admission_date : '',
        discharge_date: invoiceType === 'IP' ? formData.discharge_date : '',
        days: invoiceType === 'IP' ? parseFloat(formData.days) || 0 : 0,
        patient_mess_days: invoiceType === 'IP' ? parseFloat(formData.patient_mess_days) || 0 : 0,
        bystander_mess_days: invoiceType === 'IP' ? parseFloat(formData.bystander_mess_days) || 0 : 0,
        patient_mess_per_day: invoiceType === 'IP' ? calcMessTotal(formData.patient_meals) : 0,
        bystander_mess_per_day: invoiceType === 'IP' ? calcMessTotal(formData.bystander_meals) : 0,
        mess_charges: invoiceType === 'IP' ? calcDietCharges() : 0,
        laundry_charges: invoiceType === 'IP' ? calcLaundryTotal() : 0,
        laundry_items: invoiceType === 'IP' ? laundryItemsToSave() : [],
        patient_meals: invoiceType === 'IP' ? formData.patient_meals : null,
        bystander_meals: invoiceType === 'IP' ? formData.bystander_meals : null,
        registration_fee: parseFloat(formData.registration_fee) || 0,
        reg_fee_already_paid: formData.reg_fee_already_paid,
        is_registration_invoice: isRegistrationInvoice,
        consultation_fees: parseFloat(formData.consultation_fees) || 0,
        is_consultation_invoice: isConsultationInvoice,
        gross_total: calculateGross(),
        subtotal: calculateSubtotal(),
        gst_percentage: 0,
        gst_amount: 0,
        discount: parseFloat(formData.discount) || 0,
        total_amount: calculateTotal(),
        payment_mode: paymentModeFor(plan),
        payments: plan.payments,
        notes: formData.notes,
        status: plan.status,
        created_at: new Date().toISOString(),
        created_by: JSON.parse(localStorage.getItem('currentUser') || '{}').email
      };

      const docRef = await saveInvoiceWithAdvances(invoiceData, plan.applications);
      const upiPayment = (invoiceData.payments || []).find(p => p.reference);
      if (proofFile && upiPayment) await attachProofSafely('invoices', docRef.id, upiPayment.id, proofFile, upiPayment.reference);

      console.log('✅ Invoice created:', docRef.id);

      setSavedInvoiceData(invoiceData);
      setSmsStatus(null);
      alert('✅ Invoice saved successfully!');

      if (onSave) onSave(invoiceData);

      // Open print view
      handlePrint(invoiceData);

    } catch (error) {
      console.error('❌ Error saving invoice:', error);
      alert('Failed to save invoice: ' + error.message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSendSMS = async () => {
    const phone = patient.phone;
    if (!phone) {
      alert('No phone number on file for this patient.');
      return;
    }
    const data = savedInvoiceData || {
      invoice_type: invoiceType,
      invoice_date: formData.invoice_date,
      total_amount: calculateTotal(),
      payment_mode: formData.payment_mode,
      patient_number: patient.patient_number
    };
    const patientName = `${patient.first_name} ${patient.last_name}`;
    try {
      setSendingSMS(true);
      setSmsStatus(null);
      const result = await sendInvoiceSMS(phone, patientName, data);
      setSmsStatus(result.success ? 'sent' : 'failed');
      if (!result.success) console.warn('Invoice SMS failed:', result.error);
    } catch (err) {
      setSmsStatus('failed');
      console.error('SMS error:', err);
    } finally {
      setSendingSMS(false);
    }
  };

  const handleSendWhatsApp = () => {
    if (!patient.phone) {
      alert('No phone number on file for this patient.');
      return;
    }
    const data = savedInvoiceData || {
      invoice_type: invoiceType,
      invoice_date: formData.invoice_date,
      total_amount: calculateTotal(),
      payment_mode: formData.payment_mode,
      patient_number: patient.patient_number
    };
    const fullName = `${patient.first_name} ${patient.last_name}`;
    // The PDF copy needs the saved invoice (it carries the invoice number and every
    // charge line), so the attach option appears only after Save & Print.
    setWaDialog({
      phone: patient.phone,
      template: invoiceTemplate(fullName, data),
      chatMessage: invoiceMessage(fullName, data),
      ...(savedInvoiceData
        ? {
            invoiceCopy: {
              template: invoiceCopyTemplate(fullName, savedInvoiceData),
              buildPdf: () => buildInvoicePdfBase64(savedInvoiceData),
              filename: invoicePdfFilename(savedInvoiceData),
            },
          }
        : { invoiceCopyHint: 'Save the invoice first (Save & Print) to attach its PDF.' }),
    });
  };

  const handlePrint = async (invoiceData = null) => {
    const data = invoiceData || {
      // Not saved yet: the number is only the expected next one, so the
      // printout is marked DRAFT (see buildInvoicePrintHTML).
      invoice_number: await peekNextDocumentNumber(),
      is_draft: true,
      patient_name: `${patient.first_name} ${patient.last_name}`,
      patient_number: patient.patient_number,
      mrd_number: patient.mrd_number || '',
      ip_number: patient.ip_number || '',
      patient_phone: patient.phone,
      patient_address: patient.address,
      invoice_type: invoiceType,
      invoice_date: formData.invoice_date,
      treatment_charges: calculateTreatmentCharges(),
      treatment_items: priceListItems,
      charge_layout: 'summary',
      medicine_items: [],
      additional_charges: additionalCharges,
      nursing_fees: parseFloat(formData.nursing_fees) || 0,
      doctor_fees: parseFloat(formData.doctor_fees) || 0,
      lab_test_charges: parseFloat(formData.lab_test_charges) || 0,
      registration_fee: parseFloat(formData.registration_fee) || 0,
      reg_fee_already_paid: formData.reg_fee_already_paid,
      consultation_fees: parseFloat(formData.consultation_fees) || 0,
      room_rent: parseFloat(formData.room_rent) || 0,
      room_type: formData.room_type,
      room_number: formData.room_number,
      admission_date: formData.admission_date,
      discharge_date: formData.discharge_date,
      days: parseFloat(formData.days) || 0,
      patient_mess_days: parseFloat(formData.patient_mess_days) || 0,
      bystander_mess_days: parseFloat(formData.bystander_mess_days) || 0,
      laundry_charges: invoiceType === 'IP' ? calcLaundryTotal() : 0,
      laundry_items: invoiceType === 'IP' ? laundryItemsToSave() : [],
      patient_mess_per_day: calcMessTotal(formData.patient_meals),
      bystander_mess_per_day: calcMessTotal(formData.bystander_meals),
      gross_total: calculateGross(),
      subtotal: calculateSubtotal(),
      gst_percentage: 0,
      gst_amount: 0,
      discount: parseFloat(formData.discount) || 0,
      total_amount: calculateTotal(),
      payment_mode: paymentModeFor(planPayment()),
      payments: planPayment().payments,
      notes: formData.notes
    };

    // Saving already leaves this form open (see handleSaveInvoice) so the
    // user can still Send SMS — a plain "Preview & Print" behaves the same
    // way either way, but "Save & Print" should close once the preview is
    // dismissed, matching MedicineSaleModal's Save & Print.
    setCloseOnPreviewDismiss(!!invoiceData);
    setPrintPreviewData(data);
  };

  // Print-only: no number, no payment, nothing saved, so it cannot be counted
  // twice against the invoice.
  const handlePrintDayBill = () => {
    setCloseOnPreviewDismiss(false);
    setPrintPreviewData({
      day_bill: true,
      charge_layout: 'summary',
      day_lines: dayLines,
      patient_name: `${patient.first_name} ${patient.last_name}`,
      patient_number: patient.patient_number,
      mrd_number: patient.mrd_number || '',
      ip_number: patient.ip_number || '',
      patient_phone: patient.phone,
      patient_address: patient.address,
      invoice_type: invoiceType,
      invoice_date: dayBillDate,
      gross_total: dayTotal,
      total_amount: dayTotal,
    });
  };

  const handlePrintFromPreview = () => {
    const win = printIframeRef.current?.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
  };

  const handleClosePreview = () => {
    setPrintPreviewData(null);
    // Distinguishes "closed after Save & Print" from a plain Cancel/X click
    // (onClick={() => onClose()} elsewhere) — callers that only want to
    // cascade-close on an actual save (e.g. PatientRegistrationNew) check
    // this flag rather than treating any onClose call as a completed save.
    if (!closeOnPreviewDismiss) return;
    if (offerCheckout) {
      setShowCheckoutPrompt(true);
    } else {
      onClose(true);
    }
  };

  const handleCheckoutPatient = async () => {
    try {
      setCheckingOut(true);
      await updateDoc(doc(db, 'patients', patient.firebaseId || patient.id), {
        admission_status: 'discharged',
        discharge_date: formData.discharge_date || todayLocalDateStr(),
      });
    } catch (e) {
      console.error('Error checking out patient:', e);
      alert('Failed to checkout patient: ' + e.message);
    } finally {
      setCheckingOut(false);
      setShowCheckoutPrompt(false);
      onClose(true);
    }
  };

  return (
    <>
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
          <div className="flex items-center gap-3">
            <FileText className="w-6 h-6" />
            <div>
              <h2 className="text-2xl font-bold">Generate Invoice</h2>
              <p className="text-teal-100 text-sm">
                {patient.first_name} {patient.last_name}
              </p>
            </div>
          </div>
          <button onClick={() => onClose()} className="hover:bg-teal-700 p-2 rounded">
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="p-6">
          {/* Patient Info Card */}
          <div className="mb-6 bg-gray-50 border border-gray-200 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Patient Details</h3>
            <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm">
              <div className="flex gap-2">
                <span className="text-gray-500 w-24 shrink-0">Name:</span>
                <span className="font-semibold text-gray-900">{patient.first_name} {patient.last_name}</span>
              </div>
              <div className="flex gap-2">
                <span className="text-gray-500 w-24 shrink-0">MRD No:</span>
                <span className="font-semibold text-teal-700">{patient.mrd_number || patient.patient_number || '—'}</span>
              </div>
              {patient.ip_number && (
                <div className="flex gap-2">
                  <span className="text-gray-500 w-24 shrink-0">IP No:</span>
                  <span className="font-semibold text-blue-700">{patient.ip_number}</span>
                </div>
              )}
              <div className="flex gap-2">
                <span className="text-gray-500 w-24 shrink-0">Phone:</span>
                <span className="font-medium text-gray-800">{patient.phone || '—'}</span>
              </div>
              {patient.address && (
                <div className="flex gap-2 col-span-2">
                  <span className="text-gray-500 w-24 shrink-0">Address:</span>
                  <span className="text-gray-800">{patient.address}</span>
                </div>
              )}
              {patient.patient_type && (
                <div className="flex gap-2">
                  <span className="text-gray-500 w-24 shrink-0">Type:</span>
                  <span className={`font-semibold ${patient.patient_type === 'IP' ? 'text-blue-700' : 'text-green-700'}`}>
                    {patient.patient_type === 'IP' ? 'In-Patient' : 'Out-Patient'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Money paid before the invoice */}
          <div className="mb-6 border border-amber-200 bg-amber-50 rounded-xl p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-gray-800 mr-auto">Paid before the invoice</span>
              {[['registration', 'Registration fee receipt'], ['advance', 'Advance receipt']].map(([purpose, label]) => (
                <button
                  key={purpose}
                  type="button"
                  onClick={() => setReceiving(purpose)}
                  disabled={!!savedInvoiceData || saving}
                  className="px-3 py-1.5 bg-white border border-teal-600 text-teal-700 rounded-lg text-sm font-medium hover:bg-teal-50 flex items-center gap-1 disabled:opacity-50"
                >
                  <Printer className="w-4 h-4" /> {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-gray-600 mt-1">Records the money received and prints its receipt. It is then deducted from the invoice.</p>
            {paidAhead.map(a => (
              <div key={a.id} className="flex items-center gap-2 mt-2 text-sm text-gray-800">
                <span className="mr-auto">{formatDateOnly(a.date)} · {a.purpose === 'registration' ? 'Registration fee' : 'Advance'} · {formatRupees(a.amount)} ({a.mode})</span>
                <button type="button" onClick={() => setReceipt(a)} className="px-2 py-1 text-teal-700 hover:underline">Reprint</button>
              </div>
            ))}
          </div>

          {/* Invoice Type Selection */}
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 mb-3">Invoice Type</label>
            <div className="flex gap-4">
              <button
                onClick={() => setInvoiceType('OP')}
                className={`flex-1 py-3 px-6 rounded-lg border-2 font-medium transition-colors ${
                  invoiceType === 'OP'
                    ? 'border-teal-600 bg-teal-50 text-teal-700'
                    : 'border-gray-300 hover:border-teal-300'
                }`}
              >
                Out Patient (O/P)
              </button>
              <button
                onClick={() => setInvoiceType('IP')}
                className={`flex-1 py-3 px-6 rounded-lg border-2 font-medium transition-colors ${
                  invoiceType === 'IP'
                    ? 'border-teal-600 bg-teal-50 text-teal-700'
                    : 'border-gray-300 hover:border-teal-300'
                }`}
              >
                In Patient (I/P)
              </button>
            </div>
          </div>

          {/* Invoice Date */}
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 mb-2">Invoice Date</label>
            <input
              type="date"
              value={formData.invoice_date}
              onChange={(e) => setFormData({ ...formData, invoice_date: e.target.value })}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
            />
          </div>

          {/* ── Charges Section ── */}
          <div className="mb-6 border border-teal-300 rounded-xl overflow-hidden">
            <div className="bg-teal-50 px-4 py-3 border-b border-teal-200">
              <h3 className="font-bold text-teal-800">💊 Charges Breakdown</h3>
            </div>
            <div className="p-4 space-y-4">

              {/* Registration Fee row — always shown when present */}
              <div className="flex items-center gap-3 p-3 rounded-lg bg-teal-50 border border-teal-200">
                <div className="flex-1">
                  <label className="block text-sm font-semibold text-teal-800 mb-1">Registration Fee (₹)</label>
                  <input
                    type="number"
                    value={formData.registration_fee}
                    onChange={(e) => setFormData({ ...formData, registration_fee: e.target.value })}
                    className="w-full px-3 py-2 border border-teal-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                    placeholder="0.00"
                    readOnly={isRegistrationInvoice}
                  />
                </div>
                <div className="flex flex-col items-center gap-1 pt-5">
                  <label className="flex items-center gap-2 cursor-pointer text-sm text-teal-700 font-medium">
                    <input
                      type="checkbox"
                      checked={formData.reg_fee_already_paid}
                      disabled={regFeeHeld}
                      onChange={(e) => setFormData({ ...formData, reg_fee_already_paid: e.target.checked })}
                      className="w-4 h-4 accent-teal-600"
                    />
                    Already Paid
                  </label>
                  {regFeeHeld && <span className="text-xs text-teal-700">Receipt taken: deducted as advance</span>}
                  {formData.reg_fee_already_paid && (
                    <span className="text-xs bg-teal-600 text-white px-2 py-0.5 rounded-full">Deducted from total</span>
                  )}
                </div>
              </div>

              {/* Treatment Charges — auto-synced from the price-list picks on the case sheet, plus any additional charges */}
              <div className="border border-gray-200 rounded-lg p-3 bg-gray-50">
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-sm font-medium text-gray-700">Treatment Charges (₹)</label>
                  <span className="text-xs text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full">
                    Auto-synced from {invoiceType} case sheet & {invoiceType === 'IP' ? 'daily progress' : 'visit log'}
                  </span>
                </div>

                {priceListItems.length === 0 && additionalCharges.length === 0 && (
                  <p className="text-xs text-gray-400 mb-2">
                    No treatments picked yet. Add treatments via "Add from Price List" or "Add from Package" in the {invoiceType} case sheet{invoiceType === 'IP' ? ' or Daily Progress' : "'s Visit Log"}, or add a charge manually below.
                  </p>
                )}

                {priceListItems.length > 0 && (
                  <div className="mb-2">
                    <p className="text-xs font-medium text-gray-500 mb-1">
                      Treatments <span className="text-teal-600">({invoiceType} case sheet & {invoiceType === 'IP' ? 'daily progress' : 'visit log'})</span>
                    </p>
                    <div className="space-y-1">
                      {priceListItems.map((it, idx) => (
                        <div key={`ti-${idx}`} className="flex items-center justify-between text-sm">
                          <span className="text-gray-700">{it.name} <span className="text-xs text-gray-400">({it.source})</span></span>
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-gray-800">₹{Number(it.price || 0).toLocaleString('en-IN')}</span>
                            <button
                              type="button"
                              onClick={() => removeTreatmentItem(idx)}
                              className="text-red-500 hover:text-red-700"
                              title="Remove treatment"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2 mb-2">
                  {additionalCharges.map((charge, idx) => (
                    <div key={`ac-${idx}`} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={charge.label}
                        placeholder="Description"
                        onChange={(e) => updateAdditionalCharge(idx, 'label', e.target.value)}
                        className="flex-1 px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                      />
                      <input
                        type="number"
                        value={charge.amount}
                        placeholder="0.00"
                        onChange={(e) => updateAdditionalCharge(idx, 'amount', e.target.value)}
                        className="w-28 px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => removeAdditionalCharge(idx)}
                        className="text-red-500 hover:text-red-700"
                        title="Remove charge"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={addAdditionalCharge}
                  className="flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 hover:bg-teal-50 px-2 py-1 rounded"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Charge
                </button>

                <div className="flex items-center justify-between pt-2 mt-2 border-t border-gray-200 text-sm font-bold text-gray-800">
                  <span>Total Treatment Charges</span>
                  <span>₹{calculateTreatmentCharges().toLocaleString('en-IN')}</span>
                </div>
              </div>

              {/* Other charges grid */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Doctor's Fees (₹) {invoiceType === 'IP' && (
                      <span className="text-xs font-normal text-teal-600">(auto: ₹{DOCTOR_FEE_PER_DAY}/day × {formData.days || 0})</span>
                    )}
                  </label>
                  <input
                    type="number"
                    value={formData.doctor_fees}
                    onChange={(e) => setFormData({ ...formData, doctor_fees: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Nursing Fees (₹) {invoiceType === 'IP' && (
                      <span className="text-xs font-normal text-teal-600">(auto: ₹{NURSING_FEE_PER_DAY}/day × {formData.days || 0})</span>
                    )}
                  </label>
                  <input
                    type="number"
                    value={formData.nursing_fees}
                    onChange={(e) => setFormData({ ...formData, nursing_fees: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Lab Test Charges (₹)</label>
                  <input
                    type="number"
                    value={formData.lab_test_charges}
                    onChange={(e) => setFormData({ ...formData, lab_test_charges: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Consultation Fee (₹)</label>
                  <input
                    type="number"
                    value={formData.consultation_fees}
                    onChange={(e) => setFormData({ ...formData, consultation_fees: e.target.value })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                    placeholder="0.00"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* IP Specific Fields */}
          {invoiceType === 'IP' && (
            <>
              <div className="mb-6 p-4 bg-blue-50 border border-blue-200 rounded-lg">
                <h3 className="font-bold text-gray-800 mb-4">In-Patient Charges</h3>
                
                <div className="grid grid-cols-4 gap-4 mb-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Admission Date</label>
                    <input
                      type="date"
                      value={formData.admission_date}
                      onChange={(e) => handleStayDateChange('admission_date', e.target.value)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Discharge Date</label>
                    <input
                      type="date"
                      value={formData.discharge_date}
                      min={formData.admission_date || undefined}
                      onChange={(e) => handleStayDateChange('discharge_date', e.target.value)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Room Type</label>
                    <select
                      value={formData.room_type}
                      onChange={(e) => {
                        const type = e.target.value;
                        // Rate is a pure function of type now — every room
                        // except 23 offers both, so the room number alone
                        // can't tell you the rate; the type picked here does.
                        setFormData({ ...formData, room_type: type, room_rent: ROOM_RATES[type] || formData.room_rent });
                      }}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                    >
                      <option value="">Select Type</option>
                      {ROOM_TYPES.map(type => (
                        <option key={type} value={type}>{type}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Room Number</label>
                    <select
                      value={formData.room_number || ''}
                      onChange={(e) => setFormData({ ...formData, room_number: e.target.value })}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                    >
                      <option value="">Select</option>
                      {ROOMS.map(r => (
                        <option key={r.number} value={r.number}>{r.number}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Room Rent/Day (₹)</label>
                    <input
                      type="number"
                      value={formData.room_rent}
                      onChange={(e) => setFormData({ ...formData, room_rent: e.target.value })}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                      placeholder="0.00"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Days {calcStayDays(formData.admission_date, formData.discharge_date) !== null && (
                        <span className="text-xs font-normal text-teal-600">(auto)</span>
                      )}
                    </label>
                    <input
                      type="number"
                      value={formData.days}
                      onChange={(e) => setFormData(applyAutoFees({ ...formData, days: e.target.value }))}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                      placeholder="0"
                    />
                  </div>
                </div>

                {/* Diet Charges */}
                <div className="mt-4 border border-gray-200 rounded-lg overflow-hidden">
                  <div className="flex items-center justify-between bg-gray-100 px-4 py-2">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setMessTab('patient')}
                        className={`px-4 py-1 rounded-full text-sm font-medium transition-colors ${messTab === 'patient' ? 'bg-teal-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-200'}`}
                      >
                        Patient Diet
                      </button>
                      <button
                        type="button"
                        onClick={() => setMessTab('bystander')}
                        className={`px-4 py-1 rounded-full text-sm font-medium transition-colors ${messTab === 'bystander' ? 'bg-teal-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-200'}`}
                      >
                        Bystander
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-sm font-medium text-gray-700">{messTab === 'patient' ? 'Patient' : 'Bystander'} days:</label>
                      <input
                        type="number"
                        value={formData[`${messTab}_mess_days`]}
                        onChange={(e) => setFormData({ ...formData, [`${messTab}_mess_days`]: e.target.value })}
                        className="w-20 px-2 py-1 border border-gray-300 rounded-lg text-sm"
                        placeholder="0"
                        min="0"
                      />
                    </div>
                  </div>

                  <div className="p-4">
                    {(['patient', 'bystander']).map((tab) => (
                      messTab === tab && (
                        <div key={tab}>
                          <div className="grid grid-cols-2 gap-3">
                            {['breakfast', 'lunch', 'dinner', 'snacks'].map((meal) => (
                              <div key={meal}>
                                <label className="block text-sm font-medium text-gray-700 mb-1 capitalize">{meal} (₹/day)</label>
                                <input
                                  type="number"
                                  value={formData[`${tab}_meals`][meal]}
                                  onChange={(e) => setFormData({
                                    ...formData,
                                    [`${tab}_meals`]: { ...formData[`${tab}_meals`], [meal]: e.target.value }
                                  })}
                                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                                  placeholder="0.00"
                                  min="0"
                                />
                              </div>
                            ))}
                          </div>
                          <div className="mt-3 text-right text-sm text-gray-600">
                            Daily total: <span className="font-semibold text-teal-700">₹{calcMessTotal(formData[`${tab}_meals`]).toFixed(2)}</span>
                            {messDaysOf(tab) > 0 && (
                              <span className="ml-2">× {messDaysOf(tab)} days = <span className="font-bold text-gray-800">₹{(calcMessTotal(formData[`${tab}_meals`]) * messDaysOf(tab)).toFixed(2)}</span></span>
                            )}
                          </div>
                        </div>
                      )
                    ))}
                  </div>

                  <div className="bg-blue-50 px-4 py-2 text-sm text-blue-800 flex justify-between">
                    <span>Total Diet Charges (patient {messDaysOf('patient')} days, bystander {messDaysOf('bystander')} days)</span>
                    <span className="font-bold">₹{calcDietCharges().toFixed(2)}</span>
                  </div>
                </div>

                {/* Laundry: one total, or the charge for each day */}
                <div className="mt-4 border border-gray-200 rounded-lg bg-white p-4">
                  <div className="flex items-center justify-between gap-4">
                    <label className="text-sm font-medium text-gray-700" htmlFor="laundry-total">
                      Laundry Charges (₹) {laundryRows.length > 0 && <span className="text-xs font-normal text-teal-600">(total of the days below)</span>}
                    </label>
                    <input
                      id="laundry-total"
                      type="number"
                      min="0"
                      value={laundryRows.length > 0 ? calcLaundryTotal() : formData.laundry_charges}
                      readOnly={laundryRows.length > 0}
                      onChange={(e) => setFormData({ ...formData, laundry_charges: e.target.value })}
                      className={`w-36 px-3 py-2 border border-gray-300 rounded-lg text-sm ${laundryRows.length > 0 ? 'bg-gray-100' : ''}`}
                      placeholder="0.00"
                    />
                  </div>
                  {laundryRows.length > 0 && (
                    <div className="mt-3 space-y-2">
                      {laundryRows.map((row, idx) => (
                        <div key={`laundry-${idx}`} className="flex items-center gap-2">
                          <input
                            type="date"
                            value={row.date}
                            onChange={(e) => updateLaundryRow(idx, 'date', e.target.value)}
                            className="px-2 py-1.5 border border-gray-300 rounded text-sm"
                            aria-label="Laundry date"
                          />
                          <input
                            type="number"
                            min="0"
                            value={row.amount}
                            onChange={(e) => updateLaundryRow(idx, 'amount', e.target.value)}
                            className="w-28 px-2 py-1.5 border border-gray-300 rounded text-sm"
                            placeholder="0.00"
                            aria-label="Laundry amount"
                          />
                          <button type="button" onClick={() => removeLaundryRow(idx)} className="text-red-500 hover:text-red-700" title="Remove day">
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={addLaundryRow}
                    className="mt-2 flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 hover:bg-teal-50 px-2 py-1 rounded"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add a day's laundry
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Discount */}
          <div className="grid grid-cols-2 gap-4 mb-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Discount (₹)</label>
              <input
                type="number"
                value={formData.discount}
                onChange={(e) => setFormData({ ...formData, discount: e.target.value })}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                placeholder="0.00"
              />
            </div>
          </div>

          {/* Payment */}
          {advanceAvailable > 0 && (
            <label className="flex items-center gap-2 mb-4 text-sm text-gray-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              <input type="checkbox" checked={useAdvance} onChange={(e) => setUseAdvance(e.target.checked)} className="w-4 h-4 accent-teal-600" />
              Use this patient's advance of {formatRupees(advanceAvailable)}
            </label>
          )}
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Amount received now (₹)</label>
              <input
                type="number"
                min="0"
                value={received}
                onChange={(e) => setReceived(e.target.value)}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                placeholder="Full amount"
              />
              <p className="text-xs text-gray-500 mt-1">
                {planPayment().error
                  ? <span className="text-red-600 font-semibold">{planPayment().error}</span>
                  : 'Leave blank if paid in full. Enter less (or 0) to keep the rest as due.'}
              </p>
            </div>
          </div>

          {/* Payment Mode */}
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 mb-2">Payment Mode</label>
            <select
              value={formData.payment_mode}
              onChange={(e) => setFormData({ ...formData, payment_mode: e.target.value })}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
            >
              <option value="Cash">Cash</option>
              <option value="Card">Card</option>
              <option value="UPI">UPI</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Cheque">Cheque</option>
            </select>
          </div>
          {needsReference(formData.payment_mode) && (
            <div className="mb-6 -mt-3">
              <label className="block text-sm font-medium text-gray-700 mb-1">UPI transaction ID (required)</label>
              <input
                type="text"
                value={formData.upi_reference || ''}
                onChange={(e) => setFormData({ ...formData, upi_reference: e.target.value })}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg"
                placeholder="12-digit UTR / transaction ID"
                autoComplete="off"
              />
              <p className="text-xs text-gray-500 mt-1">Copy it from the payment screen. Each ID can be recorded only once.</p>
              <label className="block text-sm font-medium text-gray-700 mt-3 mb-1">Payment proof (optional)</label>
              <input
                type="file"
                accept="image/*,application/pdf"
                onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                className="block w-full text-sm"
              />
              <p className="text-xs text-gray-500 mt-1">A screenshot of the UPI success screen, or a PDF.</p>
            </div>
          )}

          {/* Notes */}
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 mb-2">Notes</label>
            <textarea
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              rows="2"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
              placeholder="Additional notes..."
            />
          </div>

          {/* Totals Summary */}
          <div className="bg-gradient-to-r from-teal-600 to-teal-700 text-white p-6 rounded-lg mb-6">
            <div className="space-y-2">
              <table className="w-full text-sm mb-3">
                <thead>
                  <tr className="border-b border-teal-400 text-left">
                    <th className="py-1 font-semibold">Charge</th>
                    <th className="py-1 font-semibold text-right">Days</th>
                    <th className="py-1 font-semibold text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {chargeLines.map((l, i) => (
                    <tr key={i}>
                      <td className="py-0.5">{l.label}</td>
                      <td className="py-0.5 text-right">{l.days ?? '-'}</td>
                      <td className="py-0.5 text-right">₹{l.amount.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {invoiceType === 'IP' && Number(formData.days) > 0 && (
                <div className="flex justify-between text-sm">
                  <span>Total Days of Stay:</span>
                  <span>{formData.days}</span>
                </div>
              )}
              <div className="flex justify-between text-sm">
                <span>Gross Total:</span>
                <span>₹{calculateGross().toFixed(2)}</span>
              </div>
              {formData.reg_fee_already_paid && parseFloat(formData.registration_fee) > 0 && (
                <div className="flex justify-between text-sm text-teal-200">
                  <span>Less: Registration Fee (already paid):</span>
                  <span>-₹{parseFloat(formData.registration_fee).toFixed(2)}</span>
                </div>
              )}
              {parseFloat(formData.discount) > 0 && (
                <div className="flex justify-between text-sm">
                  <span>Discount:</span>
                  <span>-₹{parseFloat(formData.discount).toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-2xl font-bold pt-2 border-t border-teal-500">
                <span>TOTAL:</span>
                <span>₹{calculateTotal().toFixed(2)}</span>
              </div>
              {!planPayment().error && (
                <>
                  <div className="flex justify-between text-sm">
                    <span>Received{planPayment().applications.length ? ' (including advance)' : ''}:</span>
                    <span>{formatRupees(planPayment().payments.reduce((sum, p) => sum + p.amount, 0))}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold">
                    <span>Balance due after this:</span>
                    <span>{formatRupees(calculateTotal() - planPayment().payments.reduce((sum, p) => sum + p.amount, 0))}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* A bill for one date, when the patient asks for it */}
          <div className="flex flex-wrap items-center gap-3 mb-6 border border-gray-200 bg-gray-50 rounded-xl p-4">
            <label className="text-sm font-semibold text-gray-800" htmlFor="day-bill-date">Bill for one day</label>
            <input
              id="day-bill-date"
              type="date"
              value={dayBillDate}
              onChange={(e) => setDayBillDate(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            />
            <span className="text-sm text-gray-600 mr-auto">
              {dayLines.length ? `${dayLines.length} charge${dayLines.length > 1 ? 's' : ''}, ${formatRupees(dayTotal)}` : 'No charges recorded for this date'}
            </span>
            <button
              type="button"
              onClick={handlePrintDayBill}
              disabled={!dayBillDate || dayLines.length === 0}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2 text-sm disabled:opacity-50"
            >
              <Printer className="w-4 h-4" /> Print day bill
            </button>
          </div>

          {/* Action Buttons */}
          <div className="flex justify-end gap-3">
            <div className="flex items-center gap-2 mr-auto">
              <div className="flex items-center bg-gray-100 rounded-lg p-0.5 text-xs font-medium" title="Paper size for printing">
                {['A4', 'A5'].map(size => (
                  <button
                    key={size}
                    onClick={() => setPrintPageSize(size)}
                    className={`px-2.5 py-1.5 rounded-md transition-colors ${printPageSize === size ? 'bg-white text-teal-700 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                  >
                    {size}
                  </button>
                ))}
              </div>
              <div className="flex items-center bg-gray-100 rounded-lg p-0.5 text-xs font-medium" title="Paper orientation for printing">
                {['portrait', 'landscape'].map(orientation => (
                  <button
                    key={orientation}
                    onClick={() => setPrintOrientation(orientation)}
                    className={`px-2.5 py-1.5 rounded-md capitalize transition-colors ${printOrientation === orientation ? 'bg-white text-teal-700 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                  >
                    {orientation}
                  </button>
                ))}
              </div>
            </div>
            <button
              onClick={() => onClose()}
              className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={() => handlePrint()}
              className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2"
            >
              <Printer className="w-5 h-5" />
              Preview & Print
            </button>
            <button
              onClick={handleSaveInvoice}
              disabled={saving}
              className="px-6 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 flex items-center gap-2 disabled:opacity-50"
            >
              {saving ? (
                <>
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-5 h-5" />
                  Save & Print
                </>
              )}
            </button>
            <button
              onClick={handleSendSMS}
              disabled={sendingSMS}
              className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 flex items-center gap-2 disabled:opacity-50"
              title={patient.phone ? `Send invoice SMS to ${patient.phone}` : 'No phone number on file'}
            >
              {sendingSMS ? (
                <>
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  Sending...
                </>
              ) : (
                <>
                  <MessageSquare className="w-5 h-5" />
                  Send SMS
                </>
              )}
            </button>
            <button
              onClick={handleSendWhatsApp}
              className="px-6 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 flex items-center gap-2"
              title={patient.phone ? `Open WhatsApp to ${patient.phone}` : 'No phone number on file'}
            >
              <MessageCircle className="w-5 h-5" />
              WhatsApp
            </button>
          </div>
          {smsStatus && (
            <div className={`text-center text-sm mt-2 font-medium ${smsStatus === 'sent' ? 'text-green-600' : 'text-red-500'}`}>
              {smsStatus === 'sent' ? '✅ Invoice SMS sent successfully!' : '⚠️ SMS failed — check MSG91 config in .env'}
            </div>
          )}
        </div>
      </div>
    </div>

    {receiving && (
      <PayDialog
        title={`${receiving === 'registration' ? 'Registration fee' : 'Advance'} from ${patient.first_name} ${patient.last_name || ''}`}
        submitLabel="Receive & show receipt"
        askReference
        defaultAmount={receiving === 'registration' && Number(formData.registration_fee) > 0 ? formData.registration_fee : ''}
        onSave={receiveAhead}
        onClose={() => setReceiving('')}
      />
    )}
    {receipt && <AdvanceReceiptModal advance={receipt} onClose={() => setReceipt(null)} />}

    {/* Print Preview — in-page iframe, printed via its own contentWindow,
        rather than a popup window (see printPreviewData state above). */}
    {printPreviewData && (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
        <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col">
          <div className="sticky top-0 bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
            <div>
              <h2 className="text-xl font-bold">Print Preview</h2>
              <p className="text-teal-100 text-sm">{printPreviewData.patient_name} · {printPageSize} {printOrientation}</p>
            </div>
            <button onClick={handleClosePreview} className="hover:bg-teal-700 p-2 rounded">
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
              title="Invoice print preview"
              srcDoc={buildInvoicePrintHTML(printPreviewData, printPageSize, printOrientation)}
              // "Save & Print" should actually print, not just open a
              // preview the user then has to print manually — fire it
              // automatically once the invoice has finished rendering in
              // the iframe. "Preview & Print" leaves this to the Print
              // button instead, since the whole point there is to look
              // before printing.
              onLoad={() => { if (closeOnPreviewDismiss) handlePrintFromPreview(); }}
              className="bg-white shadow-lg"
              style={previewIframeStyle(printPageSize, printOrientation)}
            />
          </div>
        </div>
      </div>
    )}

    {/* Post-print checkout prompt — only reachable via the Discharge
        shortcut (offerCheckout), right after a Save & Print completes. */}
    {showCheckoutPrompt && (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[70] p-4">
        <div className="bg-white rounded-xl shadow-2xl max-w-sm w-full p-6">
          <h3 className="text-lg font-bold text-gray-900 mb-2">Checkout patient?</h3>
          <p className="text-sm text-gray-600 mb-6">
            Invoice printed for {patient.first_name} {patient.last_name}. Checking out will move them
            from Active to Inactive/Discharged in Patient Portal.
          </p>
          <div className="flex justify-end gap-3">
            <button
              onClick={() => { setShowCheckoutPrompt(false); onClose(true); }}
              disabled={checkingOut}
              className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50"
            >
              Not Yet
            </button>
            <button
              onClick={handleCheckoutPatient}
              disabled={checkingOut}
              className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50"
            >
              {checkingOut ? 'Checking Out...' : 'Checkout Patient'}
            </button>
          </div>
        </div>
      </div>
    )}
    {waDialog && (
      <WhatsAppSendDialog
        phone={waDialog.phone}
        template={waDialog.template}
        chatMessage={waDialog.chatMessage}
        invoiceCopy={waDialog.invoiceCopy}
        invoiceCopyHint={waDialog.invoiceCopyHint}
        onClose={() => setWaDialog(null)}
      />
    )}
    </>
  );
};

export default InvoiceModal;
