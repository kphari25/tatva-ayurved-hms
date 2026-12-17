import React, { useState, useRef, useEffect } from 'react';
import { Plus, Save, X, Package, Trash2, AlertCircle, Search, Pencil } from 'lucide-react';
import { collection, doc, getDoc, getDocs, setDoc, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { GST_CATEGORIES, rateForGSTCategory, splitGST } from '../lib/gstCategories';
import { COLUMNS } from '../lib/manualEntryColumns';
import PurchaseRibbon from './PurchaseRibbon';
import PurchaseBillViewer from './PurchaseBillViewer';
import { emptyPurchaseHeader, supplyType } from '../lib/purchaseHeader';
import { checkBillDeletion, deleteBill } from '../lib/purchaseBillDelete';
import { stockWithFree, validFree } from '../lib/freeBottles';

const today = () => new Date().toISOString().split('T')[0];
// A counter, because timestamp + random could give two rows the same id.
let lastRowId = 0;
const emptyRow = (entryDate = today()) => ({
  id: ++lastRowId,
  item_name: '', item_code: '', batch_number: '', manufacturer: '', hsn_code: '',
  purchase_price: '', MRP: '', discount_percentage: '', gst_category: '',
  stock_quantity: '', pack_size: '', entry_date: entryDate, manufacturing_date: '', expiry_date: '', free_quantity: '', existing_id: '',
});
const isBlank = (r) => !r.item_name.trim() && !r.item_code.trim() && !r.purchase_price && !r.MRP && !r.stock_quantity;

// Maps a pasted GST cell ("standard", "Ayurvedic Cosmetics", "12"...) to a key.
const matchCategory = (v) => {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  return GST_CATEGORIES.find(c => c.key === s || c.label.toLowerCase().startsWith(s) || s.startsWith(c.key))?.key || '';
};

// Unsaved rows are kept in this browser every two minutes, one draft per tab and
// user, so a closed window or a crash doesn't lose a long entry.
const DRAFT_EVERY_MS = 2 * 60 * 1000;
const loadDraft = (key) => {
  try {
    const d = JSON.parse(localStorage.getItem(key) || 'null');
    if (d && Array.isArray(d.rows) && d.rows.some(r => !isBlank(r))) return d;
  } catch { /* unreadable draft — ignore */ }
  return null;
};
const norm = (v) => String(v ?? '').trim().toLowerCase();

// mode 'purchase' = Manual Entry (supplier invoice); 'opening' = Opening Balance
// (stock already on the shelf — no invoice details, just a stock date).
const ManualEntryGrid = ({ mode = 'purchase', onClose, onSuccess, onSwitchToForm, onSwitchMode }) => {
  const isOpening = mode === 'opening';
  const draftKey = `inventory_grid_draft_${mode}_${JSON.parse(localStorage.getItem('currentUser') || '{}').email || ''}`;
  const [draft] = useState(() => loadDraft(draftKey));
  const [rows, setRows] = useState(() => {
    if (!draft) return Array.from({ length: 10 }, () => emptyRow());
    const restored = draft.rows.map(r => ({ ...r, id: ++lastRowId }));
    while (restored.length < 10) restored.push(emptyRow(draft.header?.stock_date || today()));
    return restored;
  });
  const [header, setHeader] = useState(() => ({ ...emptyPurchaseHeader(today()), ...(draft?.header || {}) }));
  const [draftNotice, setDraftNotice] = useState(draft?.savedAt || null); // "restored from <time>" banner
  const [lastAutosave, setLastAutosave] = useState(null);
  const [editing, setEditing] = useState(null); // the saved entry being edited (replaced on Save)
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [errorIds, setErrorIds] = useState(new Set());
  const gridRef = useRef(null);
  const [showBills, setShowBills] = useState(false);
  // Set when an invoice is deleted, so closing reloads the inventory list behind.
  const stockChanged = useRef(false);
  const close = () => (stockChanged.current && onSuccess ? onSuccess() : onClose?.());
  // Existing inventory, for name autocomplete (same source AddMedicine uses).
  const [inventory, setInventory] = useState([]);
  // { rowId, rowIdx, rect, list, index } while the Medicine Name dropdown is open.
  const [sugg, setSugg] = useState(null);

  const loadInventory = () => getDocs(collection(db, 'inventory'))
    .then(snap => setInventory(snap.docs.map(d => ({ ...d.data(), _id: d.id }))))
    .catch(err => console.error('Error loading inventory for autocomplete:', err));

  useEffect(() => { loadInventory(); }, []);

  // Autosave the draft every two minutes (not while editing a saved entry — the
  // original stays untouched until Save).
  const latest = useRef({});
  latest.current = { rows, header, editing };
  const lastDraftJson = useRef('');
  useEffect(() => {
    const timer = setInterval(() => {
      const { rows: r, header: h, editing: e } = latest.current;
      if (e || !r.some(x => !isBlank(x))) return;
      const body = JSON.stringify({ rows: r, header: h });
      if (body === lastDraftJson.current) return;
      try {
        const savedAt = new Date().toISOString();
        localStorage.setItem(draftKey, JSON.stringify({ rows: r, header: h, savedAt }));
        lastDraftJson.current = body;
        setLastAutosave(new Date(savedAt));
      } catch (err) {
        console.error('Draft autosave failed:', err);
      }
    }, DRAFT_EVERY_MS);
    return () => clearInterval(timer);
  }, [draftKey]);

  const clearDraft = () => { try { localStorage.removeItem(draftKey); } catch { /* ignore */ } };
  const discardDraft = () => {
    clearDraft();
    lastDraftJson.current = '';
    setDraftNotice(null);
    setLastAutosave(null);
    setRows(Array.from({ length: 10 }, () => emptyRow()));
    setHeader(emptyPurchaseHeader(today()));
  };

  // Loads a saved entry back into the grid. Saving replaces the original: its
  // stock is taken back out first, then the edited rows are added.
  const startEdit = (bill) => {
    setShowBills(false);
    setError(''); setErrorIds(new Set()); setDraftNotice(null);
    const base = bill.header?.stock_date || today();
    const loaded = bill.items.map(it => ({
      ...emptyRow(base),
      ...Object.fromEntries(COLUMNS.map(c => [c.key, it[c.key] ?? ''])),
    }));
    setRows([...loaded, ...Array.from({ length: 3 }, () => emptyRow(base))]);
    setHeader({ ...emptyPurchaseHeader(base), ...bill.header });
    setEditing(bill);
  };
  const cancelEdit = () => {
    setEditing(null); setError(''); setErrorIds(new Set());
    setRows(Array.from({ length: 10 }, () => emptyRow()));
    setHeader(emptyPurchaseHeader(today()));
  };

  // A deleted invoice may have removed medicines that rows here still point to.
  const handleBillDeleted = () => {
    stockChanged.current = true;
    setRows(prev => prev.map(r => r.existing_id ? { ...r, existing_id: '' } : r));
    loadInventory();
  };

  const focusCell = (r, c) => setTimeout(() => gridRef.current?.querySelector(`[data-cell="${r}-${c}"]`)?.focus(), 0);

  const updateSuggestions = (row, rowIdx, value, el) => {
    const term = value.trim().toLowerCase();
    if (term.length < 2) { setSugg(null); return; }
    const seen = new Set();
    const list = inventory.filter(m => {
      const name = String(m.item_name || '');
      if (!name || seen.has(name.toLowerCase())) return false;
      const hit = name.toLowerCase().includes(term) || String(m.item_code || '').toLowerCase().includes(term);
      if (hit) seen.add(name.toLowerCase());
      return hit;
    }).slice(0, 8);
    setSugg(list.length ? { rowId: row.id, rowIdx, rect: el.getBoundingClientRect(), list, index: -1 } : null);
  };

  // Picking an existing medicine fills its master details (like Add Medicine
  // does) but leaves batch, stock and dates for the new stock being entered.
  const pickSuggestion = (rowId, rowIdx, m) => {
    setRows(prev => prev.map(r => r.id === rowId ? {
      ...r,
      item_name: m.item_name || '',
      item_code: m.item_code != null ? String(m.item_code) : '',
      manufacturer: m.manufacturer || '',
      hsn_code: m.hsn_code || '',
      purchase_price: String(m.purchase_price ?? m.purchase_rate ?? ''),
      MRP: String(m.MRP ?? m.mrp ?? ''),
      discount_percentage: m.discount_percentage ? String(m.discount_percentage) : '',
      gst_category: m.gst_category || '',
      pack_size: Number(m.pack_size) > 0 ? String(m.pack_size) : '',
      existing_id: m._id,
    } : r));
    setSugg(null);
    focusCell(rowIdx, 2); // Batch Code — name and code are already filled
  };

  // While Item Code is empty or still a copy of the name, it follows the name as
  // it is typed; once someone types a different code (or picks an existing item)
  // it is left alone.
  const setCell = (id, key, value) => setRows(prev => prev.map(r => {
    if (r.id !== id) return r;
    const next = { ...r, [key]: value };
    if (key === 'item_name' && (!r.item_code.trim() || norm(r.item_code) === norm(r.item_name))) next.item_code = value;
    return next;
  }));
  const addRows = (n = 5) => setRows(prev => [...prev, ...Array.from({ length: n }, () => emptyRow(header.stock_date || today()))]);

  // Stock Date drives the Entry Date column; a row's date can still be changed afterwards.
  const changeHeader = (next) => {
    if (next.stock_date && next.stock_date !== header.stock_date) {
      setRows(prev => prev.map(r => ({ ...r, entry_date: next.stock_date })));
    }
    setHeader(next);
  };
  const removeRow = (id) => setRows(prev => prev.length > 1 ? prev.filter(r => r.id !== id) : prev);

  // Enter acts like Tab: moves to the next column in the row, and from the
  // last column wraps to the first column of the next row. Works from the
  // GST Category dropdown too (it lands there, pick with arrows, Enter moves on).
  const handleKeyDown = (e, rowIdx, colIdx) => {
    if (colIdx === 0 && sugg && sugg.rowId === rows[rowIdx].id) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSugg({ ...sugg, index: Math.min(sugg.index + 1, sugg.list.length - 1) }); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSugg({ ...sugg, index: Math.max(sugg.index - 1, -1) }); return; }
      if (e.key === 'Escape') { setSugg(null); return; }
      if (e.key === 'Enter' && sugg.index >= 0) { e.preventDefault(); pickSuggestion(sugg.rowId, rowIdx, sugg.list[sugg.index]); return; }
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    setSugg(null);
    const lastCol = colIdx === COLUMNS.length - 1;
    const nextRow = lastCol ? rowIdx + 1 : rowIdx;
    const nextCol = lastCol ? 0 : colIdx + 1;
    if (nextRow >= rows.length) addRows(1);
    focusCell(nextRow, nextCol);
  };

  // Pasting multi-cell data copied from Excel/Sheets fills down and across
  // from the cell it was pasted into.
  const handlePaste = (e, rowIdx, colIdx) => {
    const text = e.clipboardData.getData('text');
    if (!text.includes('\t') && !text.includes('\n')) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, '').split('\n').filter((l, i, a) => l !== '' || i < a.length - 1);
    setRows(prev => {
      const next = [...prev];
      while (next.length < rowIdx + lines.length) next.push(emptyRow(header.stock_date || today()));
      lines.forEach((line, li) => {
        const row = { ...next[rowIdx + li] };
        line.split('\t').forEach((cell, ci) => {
          const col = COLUMNS[colIdx + ci];
          if (!col) return;
          const v = cell.trim();
          row[col.key] = col.key === 'gst_category' ? matchCategory(v) : v;
        });
        next[rowIdx + li] = row;
      });
      return next;
    });
  };

  const handleSave = async () => {
    let filled = rows.filter(r => !isBlank(r));
    if (filled.length === 0) { setError('Enter at least one medicine.'); return; }

    const bad = new Set();
    filled.forEach(r => {
      if (!r.item_name.trim() || !r.item_code.trim() || !(parseFloat(r.MRP) > 0) || r.purchase_price === '' || isNaN(parseFloat(r.purchase_price)) || r.stock_quantity === '' || isNaN(parseInt(r.stock_quantity)) || !validFree(r.free_quantity)) bad.add(r.id);
    });
    setErrorIds(bad);
    if (bad.size > 0) {
      setError(`${bad.size} highlighted row(s) are incomplete — Medicine Name, Item Code, Purchase Price, MRP and Stock Qty are required, and Free Qty must be a whole number.`);
      return;
    }

    let replaced = false;
    try {
      setSaving(true);
      setError('');
      if (editing) {
        const plan = await checkBillDeletion(editing);
        if (plan.blockers.length) {
          setError(`The original entry can't be replaced, so nothing was changed:\n${plan.blockers.join('\n')}`);
          return;
        }
        await deleteBill(editing, plan);
        replaced = true;
        stockChanged.current = true;
        setEditing(null);
        // Match each row to the medicine it belongs to now (the original's stock is out).
        const fresh = (await getDocs(collection(db, 'inventory'))).docs.map(d => ({ ...d.data(), _id: d.id }));
        const found = {};
        filled = filled.map(r => {
          if (r.existing_id && fresh.some(i => i._id === r.existing_id)) return r;
          const m = fresh.find(i => norm(i.item_name) === norm(r.item_name) || norm(i.item_code) === norm(r.item_code));
          if (!m) return { ...r, existing_id: '' };
          found[r.id] = m._id;
          return { ...r, existing_id: m._id };
        });
        setRows(prev => prev.map(r => (found[r.id] ? { ...r, existing_id: found[r.id] } : r)));
        loadInventory();
      }
      const user = JSON.parse(localStorage.getItem('currentUser') || '{}').email;
      const now = new Date().toISOString();
      // Each batch notes the invoice and line that added it, so deleting the
      // invoice can take exactly that stock back.
      const billRef = doc(collection(db, 'purchase_bills'));
      const billLink = (r) => ({ purchase_bill_id: billRef.id, purchase_bill_line: filled.indexOf(r) });
      // Purchase bill details from the ribbon, recorded on every batch saved here.
      const purchaseInfo = isOpening ? { opening_balance: true } : [header.party, header.invoice_no, header.ref_no].some(v => v.trim()) ? {
        vendor_name: header.party.trim(),
        // Ref. No is the supplier's bill number; Invoice No is the fallback.
        vendor_invoice_number: header.ref_no.trim() || header.invoice_no.trim(),
        purchase_header: { ...header, supply_type: supplyType(header) },
      } : {};
      // Firestore batches cap at 500 writes.
      // Rows picked from the autocomplete add stock to that existing item
      // (new batch + summed stock, same as Goods Receipt); the rest are new items.
      const existingRows = filled.filter(r => r.existing_id);
      const newRows = filled.filter(r => !r.existing_id);
      const today0 = today();
      const byId = {};
      existingRows.forEach(r => { (byId[r.existing_id] = byId[r.existing_id] || []).push(r); });
      let topped = 0;
      for (const [id, group] of Object.entries(byId)) {
        const snap = await getDoc(doc(db, 'inventory', id));
        if (!snap.exists()) throw new Error(`"${group[0].item_name}" no longer exists in inventory — clear the row and re-enter it.`);
        const cur = snap.data();
        const batches = [...(cur.batches || [])];
        let stock = Number(cur.stock_quantity) || 0;
        group.forEach(r => {
          const { qty, unitCost } = stockWithFree(r); // paid + free bottles, cost spread over all
          stock += qty;
          batches.push({
            batch_number: r.batch_number.trim(),
            quantity: qty,
            manufacturing_date: r.manufacturing_date || null,
            expiry_date: r.expiry_date || null,
            purchase_date: r.entry_date || today0,
            purchase_price: unitCost,
            mrp: parseFloat(r.MRP),
            ...purchaseInfo,
            ...billLink(r),
          });
        });
        const last = group[group.length - 1];
        let value = 0, qtySum = 0;
        batches.forEach(b => { value += (Number(b.quantity) || 0) * (Number(b.purchase_price) || 0); qtySum += Number(b.quantity) || 0; });
        const wb = writeBatch(db);
        const rowPack = parseFloat(group.find(r => parseFloat(r.pack_size) > 0)?.pack_size);
        wb.update(doc(db, 'inventory', id), {
          // Only fills in a missing bottle size — never changes one already set.
          ...(!(Number(cur.pack_size) > 0) && rowPack > 0 ? { pack_size: rowPack, pack_unit: 'ml', open_balance: 0 } : {}),
          stock_quantity: stock,
          batches,
          purchase_price: qtySum > 0 ? Math.round((value / qtySum) * 10000) / 10000 : stockWithFree(last).unitCost,
          MRP: parseFloat(last.MRP),
          last_purchase_date: last.entry_date || today0,
          last_updated: new Date().toISOString(),
        });
        await wb.commit();
        topped += group.length;
      }
      for (let i = 0; i < newRows.length; i += 400) {
        const wb = writeBatch(db);
        newRows.slice(i, i + 400).forEach(r => {
          const catRate = rateForGSTCategory(r.gst_category);
          const gst = catRate ?? 12;
          const { cgst, sgst } = splitGST(gst);
          const { qty, unitCost } = stockWithFree(r); // paid + free bottles, cost spread over all
          const purchaseDate = r.entry_date || today();
          wb.set(doc(collection(db, 'inventory')), {
            item_name: r.item_name.trim(),
            item_code: r.item_code.trim().toUpperCase(),
            category: '',
            manufacturer: r.manufacturer.trim(),
            hsn_code: r.hsn_code.trim(),
            purchase_price: unitCost,
            MRP: parseFloat(r.MRP),
            discount_percentage: parseFloat(r.discount_percentage) || 0,
            gst_category: r.gst_category || '',
            gst_percentage: gst,
            cgst_percentage: cgst,
            sgst_percentage: sgst,
            stock_quantity: qty,
            reorder_level: 10,
            unit_of_measurement: 'Nos',
            // Liquids: bottle size enables partial-use (ml) tracking from the daily logs.
            pack_size: parseFloat(r.pack_size) > 0 ? parseFloat(r.pack_size) : 0,
            pack_unit: 'ml',
            ...(parseFloat(r.pack_size) > 0 ? { open_balance: 0 } : {}),
            manufacturing_date: r.manufacturing_date || '',
            expiry_date: r.expiry_date || '',
            batch_number: r.batch_number.trim(),
            purchase_date: purchaseDate,
            last_purchase_date: purchaseDate,
            batches: [{
              batch_number: r.batch_number.trim(),
              quantity: qty,
              manufacturing_date: r.manufacturing_date || null,
              expiry_date: r.expiry_date || null,
              purchase_date: purchaseDate,
              purchase_price: unitCost,
              mrp: parseFloat(r.MRP),
              ...purchaseInfo,
              ...billLink(r),
            }],
            is_active: true,
            prescription_required: false,
            created_at: now,
            created_by: user,
            last_updated: now,
          });
        });
        await wb.commit();
      }
      // Copy of the invoice as entered, for Find Invoice. Inventory is already
      // saved by now, so a failure here must not invite a second Save.
      let recordWarning = '';
      try {
        await setDoc(billRef, {
          kind: isOpening ? 'opening_balance' : 'purchase',
          header: isOpening ? { stock_date: header.stock_date, invoice_date: header.stock_date } : { ...header },
          supply_type: isOpening ? '' : supplyType(header),
          items: filled.map(r => ({
            ...Object.fromEntries(COLUMNS.map(c => [c.key, r[c.key]])),
            item_code: r.item_code.trim().toUpperCase(),
          })),
          total_purchase_value: Math.round(filled.reduce((sum, r) => sum + parseInt(r.stock_quantity) * parseFloat(r.purchase_price), 0) * 100) / 100,
          created_at: now,
          created_by: user || '',
        });
      } catch (err) {
        console.error('Saving the invoice record failed:', err);
        recordWarning = '\n\nThe stock was saved, but the invoice record was not, so it will not appear in Find Invoice. Do not enter these medicines again.';
      }
      if (!editing) clearDraft();
      alert(`✅ ${isOpening ? 'Opening balance saved: ' : ''}${newRows.length} new medicine${newRows.length === 1 ? '' : 's'} added, ${topped} existing item${topped === 1 ? '' : 's'} restocked.${recordWarning}`);
      onSuccess?.();
      onClose?.();
    } catch (err) {
      console.error('Manual entry save failed:', err);
      setError('Failed to save: ' + err.message + (replaced ? '\n\nThe original entry was already replaced. Your rows are still here — fix the problem and press Save again.' : ''));
    } finally {
      setSaving(false);
    }
  };

  const filledCount = rows.filter(r => !isBlank(r)).length;
  // Running total of the entry: purchase price x stock qty, summed over every row.
  const grandTotal = rows.reduce((s, r) => s + (parseFloat(r.purchase_price) || 0) * (parseFloat(r.stock_quantity) || 0), 0);
  const freeTotal = rows.reduce((s, r) => s + stockWithFree(r).free, 0); // free bottles add stock, not cost
  const cellCls = 'w-full px-2 py-1.5 text-sm border border-transparent focus:border-blue-500 focus:outline-none bg-transparent';

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-[96vw] max-h-[92vh] overflow-y-auto flex flex-col">
        <div className="bg-blue-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
          <div className="flex items-center gap-3">
            <Package className="w-6 h-6" />
            <div>
              <h2 className="text-xl font-bold">Add New Medicine</h2>
              <p className="text-sm text-blue-100">Type directly in the grid, or paste rows copied from Excel</p>
            </div>
          </div>
          <button onClick={close} className="hover:bg-blue-700 p-2 rounded"><X className="w-6 h-6" /></button>
        </div>

        <div className="flex gap-1 px-6 pt-3 border-b border-gray-200">
          <button onClick={onSwitchToForm} className="px-4 py-2 text-sm font-medium text-gray-500 hover:text-gray-700 border-b-2 border-transparent">Single Entry Form</button>
          <button onClick={isOpening ? () => onSwitchMode?.('purchase') : undefined} className={`px-4 py-2 text-sm font-medium border-b-2 ${isOpening ? 'text-gray-500 hover:text-gray-700 border-transparent' : 'text-blue-700 border-blue-600'}`}>Manual Entry</button>
          <button onClick={!isOpening ? () => onSwitchMode?.('opening') : undefined} className={`px-4 py-2 text-sm font-medium border-b-2 ${!isOpening ? 'text-gray-500 hover:text-gray-700 border-transparent' : 'text-blue-700 border-blue-600'}`}>Opening Balance</button>
          <button onClick={() => { setSugg(null); setShowBills(true); }} className="ml-auto mb-2 flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-blue-700 border border-blue-600 rounded-lg hover:bg-blue-50">
            <Search className="w-4 h-4" /> {isOpening ? 'Find Opening Balance' : 'Find Invoice'}
          </button>
        </div>

        {isOpening ? (
          <div className="mx-6 mt-3 p-3 bg-gray-100 border border-gray-300 rounded-lg flex items-center gap-3 flex-shrink-0">
            <label className="text-sm font-medium text-gray-700" htmlFor="opening-stock-date">Opening balance as on</label>
            <input id="opening-stock-date" type="date" value={header.stock_date} onChange={e => changeHeader({ ...header, stock_date: e.target.value })} className="h-8 px-2 text-sm bg-white border border-gray-300 rounded focus:border-blue-500 focus:outline-none" />
            <span className="text-sm text-gray-500">No invoice details needed — enter the medicines already in stock.</span>
          </div>
        ) : (
          <PurchaseRibbon value={header} onChange={changeHeader} />
        )}

        {editing && (
          <div className="mx-6 mt-3 p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center gap-3">
            <Pencil className="w-5 h-5 text-blue-600 flex-shrink-0" />
            <p className="text-blue-900 text-sm flex-1">
              Editing {isOpening ? `the opening balance of ${editing.header?.stock_date || ''}` : `invoice ${editing.header?.invoice_no || editing.header?.ref_no || '(no number)'}`}. Saving replaces the original and adjusts stock to match; nothing changes until you Save.
            </p>
            <button onClick={cancelEdit} className="px-3 py-1 text-sm border border-blue-300 rounded hover:bg-blue-100">Cancel edit</button>
          </div>
        )}

        {draftNotice && !editing && (
          <div className="mx-6 mt-3 p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-3">
            <p className="text-amber-900 text-sm flex-1">Restored your unsaved entry from {new Date(draftNotice).toLocaleString('en-IN')}. Nothing has been added to inventory yet.</p>
            <button onClick={discardDraft} className="px-3 py-1 text-sm border border-amber-300 rounded hover:bg-amber-100">Discard draft</button>
          </div>
        )}

        {error && (
          <div className="mx-6 mt-3 p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
            <p className="text-red-800 text-sm whitespace-pre-line">{error}</p>
          </div>
        )}

        <div className="flex-1 min-h-[180px] overflow-auto p-6" ref={gridRef} onScroll={() => setSugg(null)}>
          <table className="border-collapse text-sm">
            <thead className="sticky top-0 z-10">
              <tr className="bg-gray-100">
                <th className="border border-gray-300 px-2 py-2 w-10 text-gray-500">#</th>
                {COLUMNS.map(c => (
                  <th key={c.key} className={`border border-gray-300 px-2 py-2 text-left font-semibold text-gray-700 whitespace-nowrap ${c.width}`}>{c.label}</th>
                ))}
                <th className="border border-gray-300 w-10" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={r.id} className={errorIds.has(r.id) ? 'bg-red-50' : r.existing_id ? 'bg-green-50' : ''} title={r.existing_id ? 'Existing item — stock will be added to it' : undefined}>
                  <td className="border border-gray-300 px-2 text-center text-gray-400 bg-gray-50">{ri + 1}</td>
                  {COLUMNS.map((c, ci) => (
                    <td key={c.key} className="border border-gray-300 p-0">
                      {c.type === 'select' ? (
                        <select
                          data-cell={`${ri}-${ci}`}
                          value={r.gst_category}
                          onChange={e => setCell(r.id, c.key, e.target.value)}
                          onKeyDown={e => handleKeyDown(e, ri, ci)}
                          className={cellCls}
                        >
                          <option value="">Default (12%)</option>
                          {GST_CATEGORIES.map(g => <option key={g.key} value={g.key}>{g.label} — {g.rate}%</option>)}
                        </select>
                      ) : (
                        <input
                          data-cell={`${ri}-${ci}`}
                          type={c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text'}
                          min={c.type === 'number' ? 0 : undefined}
                          step={c.type === 'number' ? 'any' : undefined}
                          value={r[c.key]}
                          onChange={e => { setCell(r.id, c.key, e.target.value); if (ci === 0 && r.existing_id) setCell(r.id, 'existing_id', ''); if (ci === 0) updateSuggestions(r, ri, e.target.value, e.target); }}
                          onBlur={ci === 0 ? () => setTimeout(() => setSugg(null), 150) : undefined}
                          autoComplete="off"
                          onKeyDown={e => handleKeyDown(e, ri, ci)}
                          onPaste={e => handlePaste(e, ri, ci)}
                          className={cellCls}
                        />
                      )}
                    </td>
                  ))}
                  <td className="border border-gray-300 text-center">
                    <button onClick={() => removeRow(r.id)} className="p-1 text-gray-400 hover:text-red-600" title="Remove row"><Trash2 className="w-4 h-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button onClick={() => addRows(5)} className="mt-3 flex items-center gap-2 text-sm text-blue-700 hover:text-blue-900 font-medium">
            <Plus className="w-4 h-4" /> Add 5 more rows
          </button>
        </div>

        {showBills && <PurchaseBillViewer kind={isOpening ? 'opening_balance' : 'purchase'} onClose={() => setShowBills(false)} onDeleted={handleBillDeleted} onEdit={startEdit} />}

        {sugg && (
          <ul
            className="fixed z-[60] bg-white border border-gray-300 rounded-md shadow-lg max-h-64 overflow-auto text-sm"
            style={{ top: sugg.rect.bottom + 2, left: sugg.rect.left, minWidth: Math.max(sugg.rect.width, 320) }}
          >
            {sugg.list.map((m, i) => (
              <li
                key={i}
                onMouseDown={e => { e.preventDefault(); pickSuggestion(sugg.rowId, sugg.rowIdx, m); }}
                className={`px-3 py-2 cursor-pointer ${i === sugg.index ? 'bg-blue-100' : 'hover:bg-gray-100'}`}
              >
                <div className="font-medium text-gray-800">{m.item_name}</div>
                <div className="text-xs text-gray-500">{[m.item_code, m.manufacturer, (m.MRP ?? m.mrp) ? `MRP ₹${m.MRP ?? m.mrp}` : ''].filter(Boolean).join(' · ')}</div>
              </li>
            ))}
          </ul>
        )}

        <div className="px-6 py-2 border-t border-gray-200 bg-gray-50 flex items-center justify-end gap-3">
          <span className="text-sm font-medium text-gray-600">Total (Purchase Price × Qty):</span>
          {freeTotal > 0 && <span className="text-xs text-green-700 mr-auto">{freeTotal} free bottle{freeTotal === 1 ? '' : 's'} added to stock at no extra cost</span>}
          <span className="text-lg font-bold text-blue-700">₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        </div>
        <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between">
          <span className="text-sm text-gray-600">{filledCount} medicine{filledCount === 1 ? '' : 's'} entered · Blank rows are ignored · Green rows add stock to an existing item{lastAutosave ? ` · Draft autosaved ${lastAutosave.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : ' · Autosaves every 2 minutes'}</span>
          <div className="flex gap-3">
            <button onClick={close} className="px-5 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50">Cancel</button>
            <button onClick={handleSave} disabled={saving || filledCount === 0} className="flex items-center gap-2 px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50">
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : editing ? 'Save changes' : `Save ${filledCount || ''} to Inventory`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ManualEntryGrid;
