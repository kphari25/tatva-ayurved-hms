import React, { useState, useEffect, useRef } from 'react';
import { X, Printer, Save, Trash2, Search, ClipboardList } from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { todayLocalDateStr } from '../lib/formatDate';
import { defaultBatchForItem } from '../lib/medicineSalePrint';
import { previewIframeStyle } from '../lib/printPreviewSize';
import { INTERNAL_USE_LABEL, itemMrp, lineAmount, itemsTotal, saveInternalUse } from '../lib/internalUse';
import { buildInternalUsePrintHTML } from '../lib/internalUsePrint';

const USED_FOR = ['In-patient ward', 'Therapy room', "Doctor's room", 'Pharmacy', 'Staff'];

const emptyRow = () => ({ name: '', item_code: '', batch_number: '', quantity: 1, mrp: 0, stock: null, inventory_id: '', id: Date.now() + Math.random() });

// Medicines taken from stock for the clinic's own use. Valued at MRP, with no
// GST, and taken off stock when saved.
const InternalUseModal = ({ onClose, onSave }) => {
  const [saving, setSaving] = useState(false);
  const [inventory, setInventory] = useState([]);
  const [form, setForm] = useState({ date: todayLocalDateStr(), used_for: '', taken_by: '', notes: '' });
  const [rows, setRows] = useState([emptyRow()]);
  const [suggestions, setSuggestions] = useState({});
  const [openDropdown, setOpenDropdown] = useState(null);
  const [preview, setPreview] = useState(null);
  const medRef = useRef(null);
  const printRef = useRef(null);

  useEffect(() => {
    getDocs(collection(db, 'inventory'))
      // Spread first, id last: some inventory docs carry a legacy numeric `id` field.
      .then(snap => setInventory(snap.docs.map(d => ({ ...d.data(), id: d.id }))))
      .catch(e => console.error('Error loading inventory:', e));
    const handler = (e) => { if (medRef.current && !medRef.current.contains(e.target)) setOpenDropdown(null); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const matches = (q) => (q.length < 2 ? [] : inventory.filter(m =>
    (m.item_name || '').toLowerCase().includes(q.toLowerCase()) || String(m.item_code || '').toLowerCase().includes(q.toLowerCase()),
  ).slice(0, 8));

  const typeName = (id, value) => {
    setRows(prev => prev.map(r => (r.id === id ? { ...r, name: value, item_code: '', batch_number: '', mrp: 0, stock: null, inventory_id: '' } : r)));
    setSuggestions(prev => ({ ...prev, [id]: matches(value) }));
    setOpenDropdown(id);
  };

  const pick = (rowId, med) => {
    setRows(prev => {
      const updated = prev.map(r => (r.id === rowId ? {
        ...r,
        name: med.item_name || med.item_code,
        item_code: med.item_code || '',
        mrp: itemMrp(med),
        batch_number: defaultBatchForItem(med),
        stock: parseFloat(med.stock_quantity) || 0,
        inventory_id: med.id || '',
      } : r));
      return updated[updated.length - 1].id === rowId ? [...updated, emptyRow()] : updated;
    });
    setSuggestions(prev => ({ ...prev, [rowId]: [] }));
    setOpenDropdown(null);
  };

  const change = (id, field, value) => setRows(prev => prev.map(r => (r.id === id ? { ...r, [field]: value } : r)));
  const remove = (id) => setRows(prev => (prev.length > 1 ? prev.filter(r => r.id !== id) : prev));

  const validRows = () => rows.filter(r => r.name && parseFloat(r.quantity) > 0);
  const billOf = (items) => ({ ...form, items, total_amount: itemsTotal(items) });

  const handleSave = async () => {
    const items = validRows();
    if (items.length === 0) { alert('Please add at least one medicine.'); return; }
    const over = items.find(r => r.stock !== null && (parseFloat(r.quantity) || 0) > r.stock);
    if (over && !window.confirm(`${over.name}: only ${over.stock} in stock, but ${over.quantity} entered.\n\nSave anyway? Stock will go below zero.`)) return;
    try {
      setSaving(true);
      const saved = await saveInternalUse(billOf(items.map(r => ({
        name: r.name, item_code: r.item_code, batch_number: r.batch_number, quantity: r.quantity, mrp: r.mrp, inventory_id: r.inventory_id,
      }))));
      if (onSave) onSave(saved);
      setPreview(saved);
    } catch (e) {
      console.error('Error saving internal use bill:', e);
      alert('Failed to save: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  const total = itemsTotal(validRows());

  return (
    <>
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
        <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto">
          <div className="sticky top-0 bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl z-10">
            <div className="flex items-center gap-3">
              <ClipboardList className="w-6 h-6" />
              <div>
                <h2 className="text-2xl font-bold">{INTERNAL_USE_LABEL}</h2>
                <p className="text-teal-100 text-sm">Medicines taken from stock for the clinic's own use. Valued at MRP, no GST.</p>
              </div>
            </div>
            <button onClick={onClose} className="hover:bg-teal-700 p-2 rounded" aria-label="Close"><X className="w-6 h-6" /></button>
          </div>

          <div className="p-6 space-y-6">
            <div className="grid grid-cols-3 gap-4 bg-gray-50 border border-gray-200 rounded-xl p-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Date</label>
                <input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Used for</label>
                <input type="text" list="internal-use-for" value={form.used_for} onChange={e => setForm(f => ({ ...f, used_for: e.target.value }))} placeholder="e.g. Therapy room" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
                <datalist id="internal-use-for">{USED_FOR.map(u => <option key={u} value={u} />)}</datalist>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Taken by</label>
                <input type="text" value={form.taken_by} onChange={e => setForm(f => ({ ...f, taken_by: e.target.value }))} placeholder="Name" className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-bold text-gray-800">Medicines</h3>
                <span className="text-xs text-gray-400">Select a medicine to auto-add the next row</span>
              </div>
              <div className="grid grid-cols-12 gap-2 px-3 py-2 bg-teal-600 text-white text-xs font-semibold rounded-t-lg">
                <div className="col-span-5">Medicine</div>
                <div className="col-span-2 text-center">Qty</div>
                <div className="col-span-2 text-right">MRP (₹)</div>
                <div className="col-span-2 text-right">Amount (₹)</div>
                <div className="col-span-1"></div>
              </div>
              <div ref={medRef} className="border border-gray-200 rounded-b-lg divide-y divide-gray-100">
                {rows.map((row, idx) => (
                  <div key={row.id} className="px-3 py-2 hover:bg-gray-50">
                    <div className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-5 relative">
                        <div className="flex items-center border border-gray-300 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-teal-500">
                          <Search className="w-3.5 h-3.5 text-gray-400 ml-2 shrink-0" />
                          <input
                            type="text"
                            value={row.name}
                            onChange={e => typeName(row.id, e.target.value)}
                            onFocus={() => { if (row.name.length >= 2) { setSuggestions(p => ({ ...p, [row.id]: matches(row.name) })); setOpenDropdown(row.id); } }}
                            placeholder={idx === 0 ? 'Type medicine name…' : 'Add another…'}
                            className="w-full px-2 py-1.5 text-sm outline-none bg-transparent"
                          />
                        </div>
                        {openDropdown === row.id && suggestions[row.id]?.length > 0 && (
                          <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl max-h-52 overflow-y-auto">
                            {suggestions[row.id].map(med => {
                              const stock = parseFloat(med.stock_quantity) || 0;
                              return (
                                <div key={med.id} onMouseDown={() => pick(row.id, med)} className="px-3 py-2 hover:bg-teal-50 cursor-pointer border-b border-gray-50 last:border-0">
                                  <div className="flex items-center justify-between">
                                    <div>
                                      <div className="font-medium text-sm text-gray-900">{med.item_code}</div>
                                      <div className="text-xs text-gray-500">{med.item_name}</div>
                                      <div className="text-xs text-teal-600 mt-0.5">MRP ₹{itemMrp(med).toFixed(2)}</div>
                                    </div>
                                    <div className={`text-xs font-semibold px-2 py-1 rounded-full ${stock === 0 ? 'bg-red-100 text-red-700' : stock <= 10 ? 'bg-orange-100 text-orange-700' : 'bg-green-100 text-green-700'}`}>
                                      {stock === 0 ? 'Out of stock' : `Stock: ${stock}`}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      <div className="col-span-2">
                        <input type="number" min="0" value={row.quantity} onChange={e => change(row.id, 'quantity', e.target.value)} aria-label="Quantity" className="w-full px-2 py-1.5 border border-gray-300 rounded-lg text-sm text-center" />
                      </div>
                      <div className="col-span-2 text-right text-sm text-gray-700 pr-1">₹{(parseFloat(row.mrp) || 0).toFixed(2)}</div>
                      <div className="col-span-2 text-right text-sm font-semibold text-gray-800 pr-1">₹{lineAmount(row).toFixed(2)}</div>
                      <div className="col-span-1 flex justify-center">
                        {rows.length > 1 && <button onClick={() => remove(row.id)} className="text-red-400 hover:text-red-600 p-1" aria-label="Remove row"><Trash2 className="w-4 h-4" /></button>}
                      </div>
                    </div>
                    {row.name && row.stock !== null && (
                      <div className="mt-1 ml-1 text-xs text-gray-500">
                        In stock: {row.stock}{row.batch_number ? ` · Batch ${row.batch_number}` : ''}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Notes</label>
              <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </div>

            <div className="flex items-center justify-between">
              <div className="text-lg font-bold text-gray-800">Total at MRP: ₹{total.toFixed(2)}</div>
              <div className="flex gap-3">
                <button onClick={onClose} className="px-5 py-2 border border-gray-300 rounded-lg text-sm hover:bg-gray-50">Cancel</button>
                <button onClick={handleSave} disabled={saving} className="flex items-center gap-2 px-5 py-2 bg-teal-600 text-white rounded-lg text-sm font-medium hover:bg-teal-700 disabled:opacity-50">
                  <Save className="w-4 h-4" /> {saving ? 'Saving…' : 'Save & Print'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {preview && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col">
            <div className="bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
              <h2 className="text-xl font-bold">{INTERNAL_USE_LABEL} {preview.bill_number}</h2>
              <div className="flex items-center gap-2">
                <button onClick={() => { printRef.current?.contentWindow?.focus(); printRef.current?.contentWindow?.print(); }} className="flex items-center gap-2 px-4 py-2 bg-white text-teal-700 rounded-lg text-sm font-medium">
                  <Printer className="w-4 h-4" /> Print
                </button>
                <button onClick={onClose} aria-label="Close" className="p-2 rounded hover:bg-teal-700"><X className="w-5 h-5" /></button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-gray-200 p-6 flex justify-center">
              <iframe ref={printRef} title="Internal use bill" srcDoc={buildInternalUsePrintHTML(preview)} className="bg-white shadow-lg" style={previewIframeStyle('A4', 'portrait')} />
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default InternalUseModal;
