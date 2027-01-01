import React, { useState, useEffect, useRef } from 'react';
import { X, Printer, Save, Trash2, ShoppingBag, Search, User, AlertTriangle, MessageCircle } from 'lucide-react';
import { collection, getDocs, doc, getDoc, updateDoc, increment, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { peekNextDocumentNumber, reserveNextDocumentNumber } from '../lib/documentNumbers';
import { basePriceFromMRP, gstPercentForItem, batchesForItem, defaultBatchForItem, buildMedicineSalePrintHTML } from '../lib/medicineSalePrint';
import { todayLocalDateStr } from '../lib/formatDate';
import { previewIframeStyle } from '../lib/printPreviewSize';
import { medicineBillDialog } from '../lib/medicineBillWhatsApp';
import { planNewBill, formatRupees } from '../lib/payments';
import { saveMedicineSale, assertReferenceFree, attachProofSafely } from '../lib/billing';
import { checkProofFile } from '../lib/paymentProof';
import { checkReference, needsReference, normalizeReference, paymentsNeedReference } from '../lib/paymentReference';
import WhatsAppSendDialog from './WhatsAppSendDialog';
import { hasPack, totalMl, sellMl } from '../lib/liquidUsage';
import { isMlLine, perMlRate } from '../lib/saleQty';

const emptyRow = () => ({ name: '', item_code: '', batch_number: '', quantity: 1, rate: 0, gst_percentage: 0, stock: null, inventory_id: '', id: Date.now() + Math.random() });

// initialCustomer: optional { customer_name, mrd_number, phone, patientId } —
// pre-fills the bill for a patient handed off from elsewhere (e.g. discharge advice).
// initialMedicineNames: optional string[] of raw advice-line text to pre-populate as rows,
// matched against inventory by name once it loads (each line may carry trailing dose/
// instructions text, so matching is a prefix check rather than an exact one).
const MedicineSaleModal = ({ onClose, onSave, initialCustomer, initialMedicineNames }) => {
  const [saving, setSaving] = useState(false);
  const [proofFile, setProofFile] = useState(null);
  const [inventory, setInventory] = useState([]);
  const [patients, setPatients] = useState([]);
  const [formData, setFormData] = useState({
    sale_date: todayLocalDateStr(),
    customer_name: initialCustomer?.customer_name || '',
    mrd_number: initialCustomer?.mrd_number || '',
    phone: initialCustomer?.phone || '',
    discount: 0,
    payment_mode: 'Cash',
    received: '', // blank = paid in full
    notes: '',
  });
  const [rows, setRows] = useState([emptyRow()]);
  const initialMedicinesAppliedRef = useRef(false);

  // Patient search
  const [patientQuery, setPatientQuery] = useState(initialCustomer?.customer_name || '');
  const [patientSuggestions, setPatientSuggestions] = useState([]);
  const [showPatientDrop, setShowPatientDrop] = useState(false);
  const patientRef = useRef(null);

  // Medicine autocomplete
  const [suggestions, setSuggestions] = useState({});
  const [openDropdown, setOpenDropdown] = useState(null);
  const medRef = useRef(null);

  // Prescription sync
  const [selectedPatientId, setSelectedPatientId] = useState(initialCustomer?.patientId || null);
  const [prescriptionSynced, setPrescriptionSynced] = useState(null); // null | number of items found

  // Print preview — an in-page iframe modal (same pattern InvoicesManagement
  // uses for patient invoices) instead of window.open + document.write.
  // A popup window opened that way renders fine on screen in every browser,
  // but actually printing it is unreliable across browsers: Chrome can print
  // a blank page, and Safari refuses to navigate a new window straight to a
  // blob: URL at all. An iframe with srcDoc, printed via its own
  // contentWindow.print(), sidesteps both — it's never a separate popup, so
  // there's nothing for a browser to fail to load or a pop-up blocker to block.
  const [printPreviewData, setPrintPreviewData] = useState(null);
  // Confirm-before-send WhatsApp dialog for a saved bill; closeAfter closes the whole
  // form once it is dismissed (the "Save & WhatsApp" path, which has no print preview).
  const [waDialog, setWaDialog] = useState(null);
  const [printPageSize, setPrintPageSize] = useState('A4');
  const [printOrientation, setPrintOrientation] = useState('portrait');
  const [closeOnPreviewDismiss, setCloseOnPreviewDismiss] = useState(false);
  const printIframeRef = useRef(null);

  useEffect(() => {
    loadInventory();
    loadPatients();

    const handler = (e) => {
      if (patientRef.current && !patientRef.current.contains(e.target)) setShowPatientDrop(false);
      if (medRef.current && !medRef.current.contains(e.target)) setOpenDropdown(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Pre-populate rows from advice-line text handed off from elsewhere (e.g.
  // discharge advice) once inventory has loaded — only runs once, so it
  // never clobbers rows the user has already started editing.
  useEffect(() => {
    if (initialMedicinesAppliedRef.current) return;
    if (!initialMedicineNames?.length || inventory.length === 0) return;
    initialMedicinesAppliedRef.current = true;
    const newRows = initialMedicineNames.map(rawName => {
      const lower = rawName.toLowerCase();
      const candidates = inventory.filter(inv => inv.item_name && lower.startsWith(inv.item_name.toLowerCase()));
      const matched = candidates.sort((a, b) => (b.item_name.length - a.item_name.length))[0];
      return {
        name: matched ? matched.item_name : rawName,
        item_code: matched?.item_code || '',
        quantity: 1,
        rate: matched ? basePriceFromMRP(matched) : 0,
        gst_percentage: matched ? gstPercentForItem(matched) : 0,
        batch_number: matched ? defaultBatchForItem(matched) : '',
        stock: matched ? (parseFloat(matched.stock_quantity) ?? null) : null,
        inventory_id: matched?.id || '',
        id: Date.now() + Math.random(),
      };
    });
    setRows([...newRows, emptyRow()]);
  }, [inventory, initialMedicineNames]);

  // Auto-sync from the patient's IP/OP case sheet & daily progress the
  // moment this opens for a known patient (e.g. from Discharge's "Medicine
  // Invoice" action) — same sync a mid-flow patient search already
  // triggers below, just without needing that extra manual step first.
  // Skipped when initialMedicineNames was also handed off (the effect
  // above owns pre-filling rows in that case, e.g. discharge take-home
  // advice — the two shouldn't fight over the same blank bill).
  const initialPrescriptionSyncAppliedRef = useRef(false);
  useEffect(() => {
    if (initialPrescriptionSyncAppliedRef.current) return;
    if (!initialCustomer?.patientId || initialMedicineNames?.length > 0 || inventory.length === 0) return;
    initialPrescriptionSyncAppliedRef.current = true;
    syncFromPrescription(initialCustomer.patientId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inventory, initialCustomer, initialMedicineNames]);

  const loadInventory = async () => {
    try {
      const snap = await getDocs(collection(db, 'inventory'));
      // Spread first, id last: some inventory docs carry their own legacy
      // numeric `id` field, which would otherwise clobber the real doc id.
      setInventory(snap.docs.map(d => ({ ...d.data(), id: d.id })));
    } catch (e) {
      console.error('Error loading inventory:', e);
    }
  };

  const loadPatients = async () => {
    try {
      const snap = await getDocs(collection(db, 'patients'));
      setPatients(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (e) {
      console.error('Error loading patients:', e);
    }
  };

  // ── Patient search ──────────────────────────────────────────
  const handlePatientQuery = (val) => {
    setPatientQuery(val);
    if (val.trim().length < 2) { setPatientSuggestions([]); setShowPatientDrop(false); return; }
    const q = val.toLowerCase();
    const found = patients.filter(p => {
      const fullName = `${p.first_name || ''} ${p.last_name || ''}`.toLowerCase();
      return (
        fullName.includes(q) ||
        (p.mrd_number || '').toLowerCase().includes(q) ||
        (p.phone || '').includes(q)
      );
    }).slice(0, 8);
    setPatientSuggestions(found);
    setShowPatientDrop(true);
  };

  const selectPatient = (p) => {
    setFormData(f => ({
      ...f,
      customer_name: `${p.first_name || ''} ${p.last_name || ''}`.trim(),
      mrd_number: p.mrd_number || p.patient_number || '',
      phone: p.phone || '',
    }));
    setPatientQuery(`${p.first_name || ''} ${p.last_name || ''}`.trim());
    setPatientSuggestions([]);
    setShowPatientDrop(false);

    const patientId = p.firebaseId || p.id;
    setSelectedPatientId(patientId);
    // Only auto-fill if the bill is still blank — never clobber medicines already typed in.
    if (rows.length === 1 && !rows[0].name) {
      syncFromPrescription(patientId);
    } else {
      setPrescriptionSynced(null);
    }

  };

  // ── Prescription sync ────────────────────────────────────────
  // Pulls every medicine picked from inventory across the OP/IP case sheets,
  // OP visit log, and IP daily progress so the bill doesn't need retyping.
  const loadPrescriptionMedicines = async (patientId) => {
    if (!patientId) return [];
    try {
      const items = [];

      const opCaseSnap = await getDoc(doc(db, 'op_case_sheets', patientId));
      if (opCaseSnap.exists()) (opCaseSnap.data().medicine_items || []).forEach(m => items.push(m));

      const opVisitsSnap = await getDocs(query(collection(db, 'op_visit_notes'), where('patient_id', '==', patientId)));
      opVisitsSnap.docs.forEach(d => (d.data().medicine_items || []).forEach(m => items.push(m)));

      const ipCaseSnap = await getDoc(doc(db, 'ip_case_sheets', patientId));
      if (ipCaseSnap.exists()) (ipCaseSnap.data().medicine_items || []).forEach(m => items.push(m));

      const dailySnap = await getDocs(query(collection(db, 'daily_progress'), where('patient_id', '==', patientId)));
      dailySnap.docs.forEach(d => (d.data().medicine_items || []).forEach(m => items.push(m)));

      return items;
    } catch (e) {
      console.error('Error loading prescription medicines:', e);
      return [];
    }
  };

  const syncFromPrescription = async (patientId) => {
    const prescribed = await loadPrescriptionMedicines(patientId || selectedPatientId);
    setPrescriptionSynced(prescribed.length);
    if (prescribed.length === 0) return;

    const newRows = prescribed.map(m => {
      const matched = inventory.find(inv => m.item_code && inv.item_code === m.item_code)
        || inventory.find(inv => inv.item_name === m.item_name);
      return {
        name: m.item_name,
        item_code: m.item_code || '',
        quantity: 1,
        rate: matched ? basePriceFromMRP(matched) : 0,
        gst_percentage: matched ? gstPercentForItem(matched) : 0,
        batch_number: matched ? defaultBatchForItem(matched) : '',
        stock: matched ? (parseFloat(matched.stock_quantity) ?? null) : null,
        inventory_id: matched?.id || '',
        id: Date.now() + Math.random(),
      };
    });
    setRows([...newRows, emptyRow()]);
  };

  // ── Medicine autocomplete ───────────────────────────────────
  const getMedSuggestions = (q) =>
    q.length < 2 ? [] :
    inventory.filter(m =>
      (m.item_name || '').toLowerCase().includes(q.toLowerCase()) ||
      String(m.item_code || '').toLowerCase().includes(q.toLowerCase())
    ).slice(0, 8);

  const handleRowNameChange = (id, value) => {
    setRows(prev => prev.map(r => r.id === id ? { ...r, name: value, unit: '', item_code: '', batch_number: '', rate: 0, gst_percentage: 0, stock: null, inventory_id: '' } : r));
    setSuggestions(prev => ({ ...prev, [id]: getMedSuggestions(value) }));
    setOpenDropdown(id);
  };

  const handleSelectMedicine = (rowId, med) => {
    setRows(prev => {
      const updated = prev.map(r =>
        r.id === rowId
          ? {
              ...r,
              name: med.item_name || med.item_code,
              unit: '',
              item_code: med.item_code || '',
              rate: basePriceFromMRP(med),
              gst_percentage: gstPercentForItem(med),
              batch_number: defaultBatchForItem(med),
              stock: parseFloat(med.stock_quantity) ?? null,
              inventory_id: med.id || '',
            }
          : r
      );
      // auto-add new row if this was the last one
      if (updated[updated.length - 1].id === rowId) return [...updated, emptyRow()];
      return updated;
    });
    setSuggestions(prev => ({ ...prev, [rowId]: [] }));
    setOpenDropdown(null);
  };

  const handleRowChange = (id, field, value) => {
    setRows(prev => prev.map(r => r.id === id ? { ...r, [field]: value } : r));
  };

  // Sells a liquid by the bottle or by the ml; the price follows the choice.
  const handleUnitChange = (id, unit) => {
    setRows(prev => prev.map(r => {
      const inv = r.id === id && inventory.find(m => m.id === r.inventory_id);
      if (!inv) return r;
      const bottleRate = basePriceFromMRP(inv);
      return unit === 'ml'
        ? { ...r, unit: 'ml', pack_size: Number(inv.pack_size), pack_unit: inv.pack_unit || 'ml', quantity: '', rate: perMlRate(bottleRate, inv.pack_size) }
        : { ...r, unit: '', quantity: 1, rate: bottleRate };
    }));
  };

  const handleRemoveRow = (id) => {
    setRows(prev => prev.length > 1 ? prev.filter(r => r.id !== id) : prev);
  };

  // ── Calculations ────────────────────────────────────────────
  // Each row's `rate` is the item's GST-exclusive base price, backed out of
  // its MRP (see basePriceFromMRP) — not a flat bill-wide markup, since
  // different medicines can carry different GST rates (Standard/Traditional/
  // Cosmetics GST Categories). GST is added back on top per line so the
  // receipt's line "Amount" is the taxable value and the bill's CGST/SGST
  // total up correctly even when lines mix rates.
  const calcLineTaxable = (r) => (parseFloat(r.quantity) || 0) * (parseFloat(r.rate) || 0);
  const calcLineTax = (r) => calcLineTaxable(r) * (parseFloat(r.gst_percentage) || 0) / 100;
  const calcLine = (r) => calcLineTaxable(r) + calcLineTax(r); // tax-inclusive (= qty × MRP)
  const calcSubtotal = () => rows.reduce((s, r) => s + calcLine(r), 0); // tax-inclusive
  const calcTaxableAmount = () => rows.reduce((s, r) => s + calcLineTaxable(r), 0);
  const calcTotalTax = () => rows.reduce((s, r) => s + calcLineTax(r), 0);
  const calcCGST = () => calcTotalTax() / 2;
  const calcSGST = () => calcTotalTax() / 2;
  // Discount is entered as a percentage of the subtotal, not a flat ₹ amount.
  const calcDiscountAmount = () => calcSubtotal() * (parseFloat(formData.discount) || 0) / 100;
  const calcRawTotal = () => calcSubtotal() - calcDiscountAmount();
  // The amount actually charged is rounded to the nearest rupee (standard
  // "round half up": .50 and above rounds up, matches Math.round for a
  // positive number) — paise aren't handled in cash at the counter. The
  // difference from the exact figure shows as its own Round Off line below,
  // so the totals still add up transparently on the printed bill.
  const calcTotal = () => Math.round(calcRawTotal());
  // Rounded to the nearest paisa itself — the raw subtraction can leave a
  // sub-paisa float remainder (GST on a fractional base price rarely lands
  // on an exact paisa), which would otherwise still count as "nonzero" and
  // show a "Round Off: +₹0.00" line that reads as a no-op adjustment.
  const calcRoundOff = () => Math.round((calcTotal() - calcRawTotal()) * 100) / 100;
  const validRows = () => rows.filter(r => r.name && parseFloat(r.rate) > 0 && parseFloat(r.quantity) > 0);

  const planPayment = () => planNewBill({
    total: calcTotal(),
    received: formData.received,
    mode: formData.payment_mode,
    date: formData.sale_date,
    user: JSON.parse(localStorage.getItem('currentUser') || '{}').email || '',
    at: new Date().toISOString(),
    reference: needsReference(formData.payment_mode) ? normalizeReference(formData.upi_reference) : '',
  });
  const paymentFields = (plan) => ({
    payment_mode: !plan.payments?.length && calcTotal() > 0 ? 'Credit' : formData.payment_mode,
    payments: plan.payments || [],
    status: plan.status,
  });

  // ── Print ───────────────────────────────────────────────────
  // Same numbering handleSave uses — called here too so "Preview & Print"
  // shows the real upcoming bill number instead of a placeholder. It's a
  // preview of what the number *will* be, not a reservation of it, so it
  // could in principle drift if another sale is saved in between; that's an
  // acceptable, unlikely edge case for a display-only preview.
  // "A" + zero-padded running count (no MED-/year prefix) — short enough to
  // read out over the phone and track against.
  // The "A" series is shared with invoices and reserved atomically on save
  // (lib/documentNumbers.js), so a bill never repeats an invoice's or
  // another bill's number. The preview only peeks at the next number.
  const getNextBillNumber = () => peekNextDocumentNumber();

  const handlePrint = async (saleData = null) => {
    const data = saleData || {
      bill_number: await getNextBillNumber(),
      customer_name: formData.customer_name,
      mrd_number: formData.mrd_number,
      phone: formData.phone,
      sale_date: formData.sale_date,
      ...paymentFields(planPayment()),
      items: validRows(),
      subtotal: calcSubtotal(),
      taxable_amount: calcTaxableAmount(),
      cgst_amount: calcCGST(),
      sgst_amount: calcSGST(),
      gst_amount: calcTotalTax(),
      discount_percentage: parseFloat(formData.discount) || 0,
      discount: calcDiscountAmount(),
      round_off: calcRoundOff(),
      total_amount: calcTotal(),
      notes: formData.notes,
    };
    // Saving already closes this form once the preview is dismissed; a plain
    // "Preview & Print" click should leave the form open so the user can
    // keep editing.
    setCloseOnPreviewDismiss(!!saleData);
    setPrintPreviewData(data);
  };

  const handlePrintFromPreview = () => {
    const win = printIframeRef.current?.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
  };

  const handleClosePreview = () => {
    setPrintPreviewData(null);
    if (closeOnPreviewDismiss) onClose();
  };

  // mode: 'print' (Save & Print) or 'whatsapp' (Save & WhatsApp — saves, then offers to send the bill)
  const handleSave = async (mode = 'print') => {
    const items = validRows();
    if (items.length === 0) { alert('Please add at least one medicine.'); return; }
    if (mode === 'whatsapp' && !String(formData.phone || '').trim()) {
      alert("Enter the customer's phone number to send the bill on WhatsApp.");
      return;
    }
    const plan = planPayment();
    if (plan.error) { alert(plan.error); return; }
    if (paymentsNeedReference(plan.payments)) {
      const checkedRef = checkReference(formData.upi_reference);
      if (checkedRef.error) { alert(checkedRef.error); return; }
      const proofProblem = checkProofFile(proofFile);
      if (proofProblem) { alert(proofProblem); return; }
    }
    try {
      setSaving(true);
      await assertReferenceFree(plan.payments);
      const billNumber = await reserveNextDocumentNumber();
      const saleData = {
        bill_number: billNumber,
        // Durable link back to the patient (and therefore their
        // prescription/case sheet) — lets sales be traced by patient id
        // rather than just the customer_name text on the bill.
        patient_id: selectedPatientId || null,
        customer_name: formData.customer_name || 'Walk-in Customer',
        mrd_number: formData.mrd_number || '',
        phone: formData.phone || '',
        sale_date: formData.sale_date,
        ...paymentFields(plan),
        items,
        subtotal: calcSubtotal(),
        taxable_amount: calcTaxableAmount(),
        cgst_amount: calcCGST(),
        sgst_amount: calcSGST(),
        gst_amount: calcTotalTax(),
        discount_percentage: parseFloat(formData.discount) || 0,
        discount: calcDiscountAmount(),
        round_off: calcRoundOff(),
        total_amount: calcTotal(),
        notes: formData.notes,
        created_at: new Date().toISOString(),
        created_by: JSON.parse(localStorage.getItem('currentUser') || '{}').email || '',
      };
      const saleRef = await saveMedicineSale(saleData);
      const upiPayment = (saleData.payments || []).find(p => p.reference);
      if (proofFile && upiPayment) await attachProofSafely('medicine_sales', saleRef.id, upiPayment.id, proofFile, upiPayment.reference);

      // Deduct sold quantity from stock — this previously never happened,
      // so stock_quantity only ever went up (via purchases) and never down.
      // increment() is an atomic server-side op, so concurrent sales/receipts
      // can't race each other into a wrong count.
      for (const item of items) {
        if (item.inventory_id && parseFloat(item.quantity) > 0) {
          try {
            if (isMlLine(item)) await sellMl(item.inventory_id, parseFloat(item.quantity));
            else await updateDoc(doc(db, 'inventory', item.inventory_id), {
              stock_quantity: increment(-parseFloat(item.quantity)),
              last_updated: new Date().toISOString(),
            });
          } catch (stockErr) {
            console.error(`Failed to deduct stock for ${item.name}:`, stockErr);
          }
        }
      }

      if (onSave) onSave(saleData);
      if (mode === 'whatsapp') setWaDialog({ ...medicineBillDialog(saleData), closeAfter: true });
      else handlePrint(saleData);
    } catch (e) {
      console.error('Error saving medicine sale:', e);
      alert('Failed to save: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  // ── Stock badge helper ──────────────────────────────────────
  const StockBadge = ({ stock, qty, unit }) => {
    if (stock === null || stock === undefined) return null;
    const remaining = stock - (parseFloat(qty) || 0);
    if (stock === 0) return (
      <span className="inline-flex items-center gap-1 text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-medium">
        <AlertTriangle className="w-3 h-3" /> Out of stock
      </span>
    );
    if (remaining < 0) return (
      <span className="inline-flex items-center gap-1 text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-medium">
        <AlertTriangle className="w-3 h-3" /> Only {stock} {unit} available
      </span>
    );
    if (stock <= 10 && !unit) return (
      <span className="text-xs bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full font-medium">
        ⚠ Low stock: {stock} left
      </span>
    );
    return (
      <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full font-medium">
        ✓ In stock: {stock} {unit}
      </span>
    );
  };

  // ── Render ──────────────────────────────────────────────────
  return (
    <>
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto">

        {/* Header */}
        <div className="sticky top-0 bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl z-10">
          <div className="flex items-center gap-3">
            <ShoppingBag className="w-6 h-6" />
            <div>
              <h2 className="text-2xl font-bold">Medicine Sale</h2>
              <p className="text-teal-100 text-sm">Direct medicine billing</p>
            </div>
          </div>
          <button onClick={onClose} className="hover:bg-teal-700 p-2 rounded">
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="p-6 space-y-6">

          {/* ── Patient Search ── */}
          <div className="bg-gray-50 border border-gray-200 rounded-xl p-4">
            <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Customer / Patient</h3>

            {/* Search box */}
            <div ref={patientRef} className="relative mb-4">
              <div className="flex items-center gap-2 border border-gray-300 rounded-lg px-3 py-2 focus-within:ring-2 focus-within:ring-teal-500 bg-white">
                <Search className="w-4 h-4 text-gray-400 shrink-0" />
                <input
                  type="text"
                  value={patientQuery}
                  onChange={e => handlePatientQuery(e.target.value)}
                  onFocus={() => patientQuery.length >= 2 && setShowPatientDrop(true)}
                  placeholder="Search by name, MRD number, or phone…"
                  className="flex-1 text-sm outline-none bg-transparent"
                />
                {patientQuery && (
                  <button onClick={() => { setPatientQuery(''); setPatientSuggestions([]); setShowPatientDrop(false); setFormData(f => ({ ...f, customer_name: '', mrd_number: '', phone: '' })); }}>
                    <X className="w-4 h-4 text-gray-400 hover:text-gray-600" />
                  </button>
                )}
              </div>

              {showPatientDrop && patientSuggestions.length > 0 && (
                <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-56 overflow-y-auto">
                  {patientSuggestions.map(p => (
                    <div
                      key={p.id}
                      onMouseDown={() => selectPatient(p)}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-teal-50 cursor-pointer border-b border-gray-50 last:border-0"
                    >
                      <div className="w-8 h-8 bg-teal-100 rounded-full flex items-center justify-center shrink-0">
                        <User className="w-4 h-4 text-teal-600" />
                      </div>
                      <div>
                        <div className="font-semibold text-sm text-gray-900">{p.first_name} {p.last_name}</div>
                        <div className="text-xs text-gray-500 flex gap-3">
                          {p.mrd_number && <span>MRD: {p.mrd_number}</span>}
                          {p.phone && <span>📞 {p.phone}</span>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {showPatientDrop && patientQuery.length >= 2 && patientSuggestions.length === 0 && (
                <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl px-4 py-3 text-sm text-gray-500">
                  No patients found — you can still fill in details below for a walk-in customer.
                </div>
              )}
            </div>

            {selectedPatientId && (
              <div className="flex items-center justify-between mb-4 px-3 py-2 bg-teal-50 border border-teal-200 rounded-lg">
                <span className="text-xs text-teal-800">
                  {prescriptionSynced === null
                    ? 'Sync the bill items from this patient\'s prescription (OP/IP Medication Details).'
                    : prescriptionSynced === 0
                      ? 'No medicines found in this patient\'s prescription yet.'
                      : `${prescriptionSynced} medicine${prescriptionSynced === 1 ? '' : 's'} loaded from prescription.`}
                </span>
                <button
                  type="button"
                  onClick={() => syncFromPrescription(selectedPatientId)}
                  className="text-xs font-medium text-teal-700 hover:text-teal-900 hover:bg-teal-100 px-2 py-1 rounded"
                >
                  Sync from Prescription
                </button>
              </div>
            )}

            {/* Manual / auto-filled fields */}
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Customer Name</label>
                <input
                  type="text"
                  value={formData.customer_name}
                  onChange={e => setFormData(f => ({ ...f, customer_name: e.target.value }))}
                  placeholder="Walk-in / Patient name"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">MRD Number</label>
                <input
                  type="text"
                  value={formData.mrd_number}
                  onChange={e => setFormData(f => ({ ...f, mrd_number: e.target.value }))}
                  placeholder="MRD-XXXX"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Phone</label>
                <input
                  type="text"
                  value={formData.phone}
                  onChange={e => setFormData(f => ({ ...f, phone: e.target.value }))}
                  placeholder="+91 XXXXXXXXXX"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Sale Date</label>
                <input
                  type="date"
                  value={formData.sale_date}
                  onChange={e => setFormData(f => ({ ...f, sale_date: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Payment Mode</label>
                <select
                  value={formData.payment_mode}
                  onChange={e => setFormData(f => ({ ...f, payment_mode: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                >
                  <option>Cash</option>
                  <option>Card</option>
                  <option>UPI</option>
                  <option>Bank Transfer</option>
                  <option>Cheque</option>
                </select>
              </div>
            </div>
          {needsReference(formData.payment_mode) && (
            <div className="mt-3">
              <label className="block text-sm font-medium text-gray-700 mb-1">UPI transaction ID (required)</label>
              <input
                type="text"
                value={formData.upi_reference || ''}
                onChange={(e) => setFormData(f => ({ ...f, upi_reference: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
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
          </div>

          {/* ── Medicine Rows ── */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-bold text-gray-800">Medicines</h3>
              <span className="text-xs text-gray-400">Select a medicine to auto-add the next row</span>
            </div>

            {/* Table header */}
            <div className="grid grid-cols-12 gap-2 px-3 py-2 bg-teal-600 text-white text-xs font-semibold rounded-t-lg">
              <div className="col-span-5">Medicine</div>
              <div className="col-span-2 text-center">Qty</div>
              <div className="col-span-2 text-right">Price (₹)</div>
              <div className="col-span-2 text-right">Amount (₹)</div>
              <div className="col-span-1"></div>
            </div>

            <div ref={medRef} className="border border-gray-200 rounded-b-lg divide-y divide-gray-100">
              {rows.map((row, idx) => {
                const inv = row.inventory_id ? inventory.find(m => m.id === row.inventory_id) : null;
                const ml = isMlLine(row);
                return (
                <div key={row.id} className="px-3 py-2 hover:bg-gray-50">
                  <div className="grid grid-cols-12 gap-2 items-center">
                    {/* Medicine search */}
                    <div className="col-span-5 relative">
                      <div className="flex items-center border border-gray-300 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-teal-500">
                        <Search className="w-3.5 h-3.5 text-gray-400 ml-2 shrink-0" />
                        <input
                          type="text"
                          value={row.name}
                          onChange={e => handleRowNameChange(row.id, e.target.value)}
                          onFocus={() => {
                            if (row.name.length >= 2) {
                              setSuggestions(p => ({ ...p, [row.id]: getMedSuggestions(row.name) }));
                              setOpenDropdown(row.id);
                            }
                          }}
                          placeholder={idx === 0 ? 'Type medicine name…' : 'Add another…'}
                          className="w-full px-2 py-1.5 text-sm outline-none bg-transparent"
                        />
                      </div>
                      {/* Dropdown */}
                      {openDropdown === row.id && suggestions[row.id]?.length > 0 && (
                        <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl max-h-52 overflow-y-auto">
                          {suggestions[row.id].map(med => {
                            const stock = parseFloat(med.stock_quantity) || 0;
                            return (
                              <div
                                key={med.id}
                                onMouseDown={() => handleSelectMedicine(row.id, med)}
                                className="px-3 py-2 hover:bg-teal-50 cursor-pointer border-b border-gray-50 last:border-0"
                              >
                                <div className="flex items-center justify-between">
                                  <div>
                                    <div className="font-medium text-sm text-gray-900">{med.item_code}</div>
                                    <div className="text-xs text-gray-500">{med.item_name}</div>
                                    <div className="text-xs text-teal-600 mt-0.5">Price: ₹{basePriceFromMRP(med).toFixed(2)} <span className="text-gray-400">(MRP ₹{(parseFloat(med.MRP ?? med.mrp) || 0).toFixed(2)}, + {gstPercentForItem(med)}% GST)</span></div>
                                  </div>
                                  <div className={`text-xs font-semibold px-2 py-1 rounded-full ${
                                    stock === 0 ? 'bg-red-100 text-red-700' :
                                    stock <= 10 ? 'bg-orange-100 text-orange-700' :
                                    'bg-green-100 text-green-700'
                                  }`}>
                                    {stock === 0 ? 'Out of stock' : `Stock: ${stock}`}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Qty */}
                    <div className="col-span-2">
                      <div className="flex items-center gap-1">
                        <input
                          type="number" min={ml ? '0' : '1'}
                          value={row.quantity}
                          onChange={e => handleRowChange(row.id, 'quantity', e.target.value)}
                          placeholder={ml ? 'ml' : ''}
                          aria-label={ml ? 'Quantity in ml' : 'Quantity'}
                          className="w-full min-w-0 px-2 py-1.5 border border-gray-300 rounded-lg text-sm text-center focus:ring-2 focus:ring-teal-500 outline-none"
                        />
                        {hasPack(inv) && (
                          <select
                            value={ml ? 'ml' : ''}
                            onChange={e => handleUnitChange(row.id, e.target.value)}
                            aria-label="Sell by"
                            className="shrink-0 px-1 py-1.5 border border-gray-300 rounded-lg text-xs bg-white focus:ring-2 focus:ring-teal-500 outline-none"
                          >
                            <option value="">Bottle</option>
                            <option value="ml">{inv.pack_unit || 'ml'}</option>
                          </select>
                        )}
                      </div>
                    </div>

                    {/* Price (base, GST-exclusive) */}
                    <div className="col-span-2">
                      <input
                        type="number" min="0"
                        value={row.rate}
                        onChange={e => handleRowChange(row.id, 'rate', e.target.value)}
                        className="w-full px-2 py-1.5 border border-gray-300 rounded-lg text-sm text-right focus:ring-2 focus:ring-teal-500 outline-none"
                      />
                      {row.name && (
                        <span className="block text-[11px] text-gray-400 text-right mt-0.5">
                          {ml ? `per ${row.pack_unit || 'ml'} ` : ''}+ {parseFloat(row.gst_percentage) || 0}% GST
                        </span>
                      )}
                    </div>

                    {/* Line total — taxable value (Price × Qty), matching the printed
                        receipt; GST is added on top in the totals below. */}
                    <div className="col-span-2 text-right text-sm font-semibold text-gray-800 pr-1">
                      ₹{calcLineTaxable(row).toFixed(2)}
                    </div>

                    {/* Remove */}
                    <div className="col-span-1 flex justify-center">
                      {rows.length > 1 && (
                        <button onClick={() => handleRemoveRow(row.id)} className="text-red-400 hover:text-red-600 p-1">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Stock badge below row */}
                  {row.name && (
                    <div className="mt-1 ml-1 flex items-center gap-3">
                      <StockBadge stock={ml && inv ? Math.round(totalMl(inv) * 100) / 100 : row.stock} qty={row.quantity} unit={ml ? row.pack_unit || 'ml' : ''} />
                      {/* Batch — pre-filled (earliest-expiring live batch), printed on
                          the bill; the item's known batches are offered as suggestions
                          but any batch number can be typed. */}
                      <label className="flex items-center gap-1 text-xs text-gray-500">
                        Batch:
                        <input
                          type="text"
                          list={`batches-${row.id}`}
                          value={row.batch_number || ''}
                          onChange={e => handleRowChange(row.id, 'batch_number', e.target.value)}
                          placeholder="—"
                          className="w-32 px-2 py-0.5 border border-gray-300 rounded text-xs focus:ring-2 focus:ring-teal-500 outline-none"
                        />
                        <datalist id={`batches-${row.id}`}>
                          {batchesForItem(inventory.find(m => m.id === row.inventory_id)).map(b => (
                            <option key={b.batch_number} value={b.batch_number}>{b.expiry_date ? `Exp ${b.expiry_date}` : ''}</option>
                          ))}
                        </datalist>
                      </label>
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          </div>

          {/* ── Discount ── */}
          {/* GST is no longer typed in manually — each row already carries its
              own medicine's GST rate (via its GST Category), and the totals
              below decompose it into CGST/SGST automatically. */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Discount (%)</label>
              <input
                type="number" min="0" max="100" step="0.01"
                value={formData.discount}
                onChange={e => setFormData(f => ({ ...f, discount: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                placeholder="0"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Amount received now (₹)</label>
              <input
                type="number" min="0" step="0.01"
                value={formData.received}
                onChange={e => setFormData(f => ({ ...f, received: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                placeholder="Full amount"
              />
              <p className="text-xs mt-1">
                {planPayment().error
                  ? <span className="text-red-600 font-semibold">{planPayment().error}</span>
                  : calcTotal() > 0 && planPayment().status !== 'paid'
                    ? <span className="text-amber-700 font-semibold">{formatRupees(calcTotal() - planPayment().payments.reduce((s, p) => s + p.amount, 0))} will be kept as due.</span>
                    : <span className="text-gray-500">Leave blank if paid in full.</span>}
              </p>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
            <textarea
              value={formData.notes}
              onChange={e => setFormData(f => ({ ...f, notes: e.target.value }))}
              rows={2}
              placeholder="Optional notes…"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500 outline-none"
            />
          </div>

          {/* ── Totals ── */}
          <div className="bg-gradient-to-r from-teal-600 to-teal-700 text-white p-5 rounded-xl">
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>Taxable Amount:</span>
                <span>₹{calcTaxableAmount().toFixed(2)}</span>
              </div>
              {calcTotalTax() > 0 && (
                <>
                  <div className="flex justify-between text-sm">
                    <span>CGST:</span>
                    <span>₹{calcCGST().toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>SGST:</span>
                    <span>₹{calcSGST().toFixed(2)}</span>
                  </div>
                </>
              )}
              {parseFloat(formData.discount) > 0 && (
                <div className="flex justify-between text-sm">
                  <span>Discount ({parseFloat(formData.discount)}%):</span>
                  <span>-₹{calcDiscountAmount().toFixed(2)}</span>
                </div>
              )}
              {calcRoundOff() !== 0 && (
                <div className="flex justify-between text-sm">
                  <span>Round Off:</span>
                  <span>{calcRoundOff() > 0 ? '+' : '-'}₹{Math.abs(calcRoundOff()).toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-2xl font-bold pt-2 border-t border-teal-500">
                <span>TOTAL:</span>
                <span>₹{calcTotal().toFixed(2)}</span>
              </div>
            </div>
          </div>

          {/* ── Actions ── */}
          <div className="flex justify-end items-center gap-3">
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
            <button onClick={onClose} className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 text-sm">
              Cancel
            </button>
            <button
              onClick={() => handlePrint()}
              className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2 text-sm"
            >
              <Printer className="w-4 h-4" /> Preview & Print
            </button>
            <button
              onClick={() => handleSave('whatsapp')}
              disabled={saving}
              className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 flex items-center gap-2 text-sm disabled:opacity-50"
              title="Save the bill, then send it to the customer on WhatsApp"
            >
              <MessageCircle className="w-4 h-4" /> Save & WhatsApp
            </button>
            <button
              onClick={() => handleSave('print')}
              disabled={saving}
              className="px-6 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 flex items-center gap-2 text-sm disabled:opacity-50"
            >
              {saving
                ? <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Saving…</>
                : <><Save className="w-4 h-4" />Save & Print</>
              }
            </button>
          </div>
        </div>
      </div>
    </div>

    {/* Print Preview — in-page iframe, printed via its own contentWindow,
        rather than a popup window (see the printPreviewData comment above
        for why: reliability across Chrome/Safari). */}
    {printPreviewData && (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
        <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col">
          <div className="sticky top-0 bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
            <div>
              <h2 className="text-xl font-bold">Print Preview</h2>
              <p className="text-teal-100 text-sm">{printPreviewData.customer_name || 'Walk-in Customer'} · {printPageSize} {printOrientation}</p>
            </div>
            <button onClick={handleClosePreview} className="hover:bg-teal-700 p-2 rounded">
              <X className="w-6 h-6" />
            </button>
          </div>

          <div className="px-6 py-3 border-b border-gray-200 flex items-center justify-end gap-2 bg-gray-50">
            {/* Only a saved bill (opened via Save & Print) can be sent — a plain preview has no real bill number yet. */}
            <button
              onClick={() => setWaDialog(medicineBillDialog(printPreviewData))}
              disabled={!closeOnPreviewDismiss || !String(printPreviewData.phone || '').trim()}
              title={!closeOnPreviewDismiss ? 'Save the bill first (Save & Print) to send it on WhatsApp' : !String(printPreviewData.phone || '').trim() ? 'No customer phone number on this bill' : 'Send this bill to the customer on WhatsApp'}
              className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <MessageCircle className="w-4 h-4" /> WhatsApp
            </button>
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
              title="Medicine sale bill print preview"
              srcDoc={buildMedicineSalePrintHTML(printPreviewData, printPageSize, printOrientation)}
              // "Save & Print" should actually print, not just open a preview
              // the user then has to print manually — fire it automatically
              // once the bill has finished rendering in the iframe. "Preview
              // & Print" leaves this to the Print button instead, since the
              // whole point there is to look before printing.
              onLoad={() => { if (closeOnPreviewDismiss) handlePrintFromPreview(); }}
              className="bg-white shadow-lg"
              style={previewIframeStyle(printPageSize, printOrientation)}
            />
          </div>
        </div>
      </div>
    )}

    {waDialog && (
      <WhatsAppSendDialog
        heading="Send bill on WhatsApp"
        phone={waDialog.phone}
        template={waDialog.template}
        chatMessage={waDialog.chatMessage}
        invoiceCopy={waDialog.invoiceCopy}
        onClose={() => { const closeAfter = waDialog.closeAfter; setWaDialog(null); if (closeAfter) onClose(); }}
      />
    )}
    </>
  );
};

export default MedicineSaleModal;
