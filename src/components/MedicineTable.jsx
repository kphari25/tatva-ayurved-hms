import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookmarkPlus, Plus, Trash2 } from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { hasPack, liquidStockLabel, mlValue, sellPerMl } from '../lib/liquidUsage';
import { medicineForm, nextInstructions, STANDARD_INSTRUCTIONS } from '../lib/medicineInstructions';
import { applyTemplate, autoTemplate, hasTemplateValues, removeTemplate, sameValues, templatesFor, templateSummary } from '../lib/medicineTemplates';
import { useMedicineTemplates } from './useMedicineTemplates';
import MedicineTemplatesDialog from './MedicineTemplatesDialog';

const emptyRow = () => ({
  id: Date.now() + Math.random(),
  item_name: '',
  item_code: '',
  mrp: 0,
  dose: '',
  frequency: '',
  instructions: '',
  days: '',
  ml_used: '',
});

const stockLabel = (item) => {
  if (!item) return null;
  const qty = item.stock_quantity || 0;
  if (qty === 0) return { text: 'Out of stock', className: 'text-red-600' };
  if (qty < (item.reorder_level || 10)) return { text: `Low: ${qty}`, className: 'text-orange-600' };
  return { text: `In stock: ${qty}`, className: 'text-green-700' };
};

// Structured, multi-row "Medication Details" editor — autocomplete against
// inventory (like the Medicine Sale bill), with Dose/Frequency/Instructions/Days
// columns matching the clinic's printed prescription format. Enter moves across
// a row's fields, and off the last field it adds (or jumps to) the next row.
// trackUsage: daily-log contexts only — adds an internal "Used" column for
// liquid items (those with a pack size set in Inventory) so partial-bottle use
// is deducted from stock on save. Never printed or billed.
// doctorName: the doctor on the sheet, whose medicine templates are offered.
const MedicineTable = ({ items, onChange, label = 'Medication Details', trackUsage = false, doctorName = '' }) => {
  const { templates, doctors, saveTemplate, deleteTemplate } = useMedicineTemplates(doctorName);
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateError, setTemplateError] = useState('');
  const [inventory, setInventory] = useState([]);
  const [loadingInventory, setLoadingInventory] = useState(true);
  const [openDropdown, setOpenDropdown] = useState(null);
  const [dropdownRect, setDropdownRect] = useState(null);
  // Rows where "Type my own" was chosen instead of a standard option.
  const [customRows, setCustomRows] = useState({});
  const containerRef = useRef(null);
  const dropdownRef = useRef(null);
  const fieldRefs = useRef({});
  // Stable placeholder row so it isn't re-created (with a new id/key) on every
  // render while `items` is empty — that was remounting the row's <input> and
  // stealing focus out of it after every keystroke.
  const [placeholderRow] = useState(() => emptyRow());
  const rows = items && items.length > 0 ? items : [placeholderRow];

  useEffect(() => {
    (async () => {
      try {
        const snap = await getDocs(collection(db, 'inventory'));
        // Spread first, id last: some inventory docs carry their own legacy
        // numeric `id` field, which would otherwise clobber the real doc id.
        setInventory(snap.docs.map(d => ({ ...d.data(), id: d.id })));
      } catch (e) {
        console.error('Error loading inventory:', e);
      } finally {
        setLoadingInventory(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (openDropdown === null) return;
    // The dropdown is portaled to <body> (see render), so a click inside it
    // isn't a descendant of containerRef — check both before treating it as "outside".
    const handleClickOutside = (e) => {
      const insideContainer = containerRef.current && containerRef.current.contains(e.target);
      const insideDropdown = dropdownRef.current && dropdownRef.current.contains(e.target);
      if (!insideContainer && !insideDropdown) setOpenDropdown(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    // Close rather than track a stale position while the page scrolls/resizes.
    const closeOnScrollOrResize = () => setOpenDropdown(null);
    window.addEventListener('scroll', closeOnScrollOrResize, true);
    window.addEventListener('resize', closeOnScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', closeOnScrollOrResize, true);
      window.removeEventListener('resize', closeOnScrollOrResize);
    };
  }, [openDropdown]);

  const setRows = (nextRows) => onChange(nextRows);

  // Positions the suggestions dropdown (portaled to <body>) against the row's
  // Medicine input — a plain absolutely-positioned dropdown gets clipped by the
  // table wrapper's overflow-x-auto (setting overflow-x forces overflow-y to
  // behave as auto too, per the CSS spec), so it needs to escape via a portal.
  const openDropdownFor = (rowId) => {
    setOpenDropdown(rowId);
    const el = fieldRefs.current[`${rowId}_item_name`];
    if (el) {
      const r = el.getBoundingClientRect();
      setDropdownRect({ top: r.bottom + 4, left: r.left, width: Math.max(r.width, 260) });
    }
  };

  // Computed fresh from the current `inventory` on every render (rather than
  // snapshotted into state at keystroke time) so results stay correct even if
  // the ~4700-item inventory is still loading when the user starts typing.
  const getSuggestions = (q) =>
    q.length < 2 ? [] :
    inventory.filter(m =>
      (m.item_name || '').toLowerCase().includes(q.toLowerCase()) ||
      String(m.item_code || '').toLowerCase().includes(q.toLowerCase())
    ).slice(0, 8);

  // Fills in (or clears) the standard instructions for the medicine now on the row.
  const withInstructions = (row, med) => {
    const form = medicineForm(row.item_name, med);
    return { ...row, med_form: form, instructions: nextInstructions(row.instructions, form) };
  };

  const matchingTemplates = (name) => templatesFor(templates, name, doctors.map(d => d.key));

  // Takes back what the previous medicine's template filled in.
  const withoutTemplate = (row) =>
    row.template_id ? removeTemplate(row, templates.find(t => t.id === row.template_id)) : row;

  const withTemplate = (row) => {
    const template = autoTemplate(matchingTemplates(row.item_name));
    return template ? applyTemplate(row, template) : row;
  };

  // For a name typed in full rather than picked from the list.
  const handleNameBlur = (rowId) => (e) => {
    // Clicking a suggestion blurs the input first; that click does the filling.
    if (dropdownRef.current?.contains(e.relatedTarget)) return;
    const row = rows.find(r => r.id === rowId);
    if (!row || row.template_id || !autoTemplate(matchingTemplates(row.item_name))) return;
    setRows(rows.map(r => r.id === rowId ? withTemplate(r) : r));
  };

  const chooseTemplate = (rowId, templateId) => {
    const template = templates.find(t => t.id === templateId);
    if (!template) return;
    setCustomRows(c => ({ ...c, [rowId]: false }));
    setRows(rows.map(r => {
      if (r.id !== rowId) return r;
      const next = applyTemplate(withoutTemplate(r), template, { overwrite: true });
      // A template without instructions leaves the standard ones in place.
      return { ...next, instructions: next.instructions || nextInstructions('', next.med_form || medicineForm(next.item_name)) };
    }));
  };

  // Saves the row's four fields as a new template, or over `id`.
  const saveRowAsTemplate = async (row, id) => {
    setTemplateError('');
    try {
      const savedId = await saveTemplate({ id, itemName: row.item_name, values: row, doctor: doctors[0] });
      setRows(rows.map(r => r.id === row.id ? { ...r, template_id: savedId } : r));
    } catch (e) {
      console.error('Error saving medicine template:', e);
      setTemplateError(`Could not save the template. ${e.message || ''}`);
    }
  };

  const templateControls = (row) => {
    const matches = matchingTemplates(row.item_name);
    const current = matches.find(t => t.id === row.template_id && sameValues(t, row))
      || matches.find(t => sameValues(t, row));
    const mine = doctors.length > 0 ? matches.filter(t => t.doctor_key === doctors[0].key) : null;
    // The row started from one of this doctor's templates and has been changed since.
    const edited = mine && mine.find(t => t.id === row.template_id);
    const canSave = mine && row.item_name.trim().length >= 2 && hasTemplateValues(row) && !mine.some(t => sameValues(t, row));
    const severalDoctors = new Set(matches.map(t => t.doctor_key)).size > 1;
    const linkClass = 'whitespace-nowrap text-[11px] font-medium text-teal-700 hover:underline';
    return (
      <>
        {matches.length > 0 && (
          <select
            value={current?.id || ''}
            onChange={e => chooseTemplate(row.id, e.target.value)}
            aria-label="Template"
            className="block w-full max-w-[220px] mt-1 px-1.5 py-1 border border-teal-200 bg-teal-50 rounded text-xs focus:ring-2 focus:ring-teal-500 outline-none"
          >
            <option value="">Use a template…</option>
            {matches.map(t => <option key={t.id} value={t.id}>{severalDoctors ? `${t.doctor_name}: ` : ''}{templateSummary(t)}</option>)}
          </select>
        )}
        {canSave && (
          <span className="flex flex-wrap gap-x-3 mt-0.5">
            {edited && <button type="button" onClick={() => saveRowAsTemplate(row, edited.id)} className={linkClass}>Update template</button>}
            <button type="button" onClick={() => saveRowAsTemplate(row)} className={linkClass} title={`Saved for ${doctors[0].name}`}>
              {edited ? 'Save as new' : 'Save as template'}
            </button>
          </span>
        )}
      </>
    );
  };

  const handleNameChange = (rowId, value) => {
    setRows(rows.map(r => r.id === rowId ? withInstructions({ ...withoutTemplate(r), item_name: value, item_code: '', mrp: 0, inventory_id: '', pack_size: 0, ml_used: '' }) : r));
    openDropdownFor(rowId);
  };

  const handleSelectMedicine = (rowId, med) => {
    let updated = rows.map(r =>
      r.id === rowId
        ? withTemplate(withInstructions({ ...withoutTemplate(r), item_name: med.item_name || med.item_code, item_code: med.item_code || '', mrp: Number(med.mrp) || 0, inventory_id: med.id, pack_size: hasPack(med) ? Number(med.pack_size) : 0, pack_unit: med.pack_unit || 'ml', ml_used: '' }, med))
        : r
    );
    if (updated[updated.length - 1].id === rowId) updated = [...updated, emptyRow()];
    setRows(updated);
    setOpenDropdown(null);
    focusField(rowId, 'dose');
  };

  const handleFieldChange = (rowId, field, value) => {
    setRows(rows.map(r => r.id === rowId ? { ...r, [field]: value } : r));
  };

  const handleRemoveRow = (rowId) => {
    setRows(rows.length > 1 ? rows.filter(r => r.id !== rowId) : [emptyRow()]);
  };

  const chooseInstruction = (rowId, value) => {
    if (value !== '__custom') {
      handleFieldChange(rowId, 'instructions', value);
      return;
    }
    setCustomRows(c => ({ ...c, [rowId]: true }));
    handleFieldChange(rowId, 'instructions', '');
    setTimeout(() => focusField(rowId, 'instructions'), 0);
  };

  const focusField = (rowId, field) => {
    const el = fieldRefs.current[`${rowId}_${field}`];
    if (el) { el.focus(); if (el.select) el.select(); }
  };

  const showUsage = trackUsage && rows.some(r => Number(r.pack_size) > 0);
  const BASE_ORDER = ['item_name', 'dose', 'frequency', 'instructions', 'days'];
  // The ml column only exists (and takes focus) on liquid rows.
  const orderFor = (rowId) => showUsage && Number(rows.find(r => r.id === rowId)?.pack_size) > 0 ? [...BASE_ORDER, 'ml_used'] : BASE_ORDER;

  const advanceWithinRow = (rowId, field) => (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    // Keep row navigation self-contained — don't let the outer case sheet's
    // tab-level Enter-to-advance also react to this keypress.
    e.stopPropagation();
    const order = orderFor(rowId);
    const idx = order.indexOf(field);
    if (idx < order.length - 1) {
      focusField(rowId, order[idx + 1]);
      return;
    }
    // Last field in the row (Days) — move to (or create) the next row.
    const rowIdx = rows.findIndex(r => r.id === rowId);
    if (rowIdx === rows.length - 1) {
      const next = emptyRow();
      setRows([...rows, next]);
      setTimeout(() => focusField(next.id, 'item_name'), 0);
    } else {
      focusField(rows[rowIdx + 1].id, 'item_name');
    }
  };

  return (
    <div ref={containerRef}>
      <div className="flex items-center justify-between mb-1">
        <label className="block text-sm font-semibold text-gray-700">{label}</label>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowTemplates(true)}
            disabled={doctors.length === 0}
            title={doctors.length === 0 ? 'Choose a doctor to use medicine templates' : `Templates of ${doctors.map(d => d.name).join(', ')}`}
            className="flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 hover:bg-teal-50 px-2 py-1 rounded disabled:opacity-50 disabled:hover:bg-transparent"
          >
            <BookmarkPlus className="w-3.5 h-3.5" /> Templates
          </button>
          <button
            type="button"
            onClick={() => setRows([...rows, emptyRow()])}
            className="flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 hover:bg-teal-50 px-2 py-1 rounded"
          >
            <Plus className="w-3.5 h-3.5" /> Add Row
          </button>
        </div>
      </div>
      {templateError && <p className="text-xs text-red-600 mb-1">{templateError}</p>}
      {showTemplates && doctors.length > 0 && (
        <MedicineTemplatesDialog
          doctors={doctors}
          templates={templates}
          inventory={inventory}
          saveTemplate={saveTemplate}
          deleteTemplate={deleteTemplate}
          onClose={() => setShowTemplates(false)}
        />
      )}
      <div className="overflow-x-auto border border-gray-200 rounded-lg">
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-2 py-1.5 text-left text-xs font-medium text-gray-500 uppercase w-8">#</th>
              <th className="px-2 py-1.5 text-left text-xs font-medium text-gray-500 uppercase min-w-[180px]">Medicine</th>
              <th className="px-2 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Dose</th>
              <th className="px-2 py-1.5 text-left text-xs font-medium text-gray-500 uppercase">Frequency</th>
              <th className="px-2 py-1.5 text-left text-xs font-medium text-gray-500 uppercase min-w-[260px]">Instructions</th>
              <th className="px-2 py-1.5 text-left text-xs font-medium text-gray-500 uppercase w-20">Days</th>
              {showUsage && <th className="px-2 py-1.5 text-left text-xs font-medium text-amber-700 uppercase w-28" title="Internal stock tracking only — not billed or printed">Used (ml)</th>}
              <th className="px-2 py-1.5 w-8"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((row, i) => {
              const status = stockLabel(inventory.find(m => m.item_code && m.item_code === row.item_code));
              const rowSuggestions = getSuggestions(row.item_name);
              // A drop-down only where there is a choice, and only while the
              // field holds nothing the user wrote themselves.
              const options = STANDARD_INSTRUCTIONS[row.med_form || medicineForm(row.item_name)]?.options || [];
              const chosen = options.find(o => o.text === row.instructions);
              const showSelect = options.length > 1 && !customRows[row.id] && (!row.instructions || chosen);
              return (
                <tr key={row.id}>
                  <td className="px-2 py-1.5 text-gray-400 align-top pt-2.5">{i + 1}</td>
                  <td className="px-2 py-1.5 relative align-top">
                    <input
                      type="text"
                      value={row.item_name}
                      onChange={e => handleNameChange(row.id, e.target.value)}
                      onFocus={() => openDropdownFor(row.id)}
                      onKeyDown={advanceWithinRow(row.id, 'item_name')}
                      onBlur={handleNameBlur(row.id)}
                      ref={el => { fieldRefs.current[`${row.id}_item_name`] = el; }}
                      placeholder="Search medicine…"
                      className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                    />
                    {status && <span className={`block text-[11px] mt-0.5 ${status.className}`}>{status.text}</span>}
                    {templateControls(row)}
                    {openDropdown === row.id && row.item_name.length >= 2 && dropdownRect && createPortal(
                      <div
                        ref={dropdownRef}
                        className="fixed z-50 bg-white border border-gray-200 rounded-lg shadow-lg max-h-80 overflow-y-auto"
                        style={{ top: dropdownRect.top, left: dropdownRect.left, width: dropdownRect.width }}
                      >
                        {loadingInventory ? (
                          <p className="text-xs text-gray-400 text-center py-3">Loading medicines…</p>
                        ) : rowSuggestions.length === 0 ? (
                          <p className="text-xs text-gray-400 text-center py-3">No medicines found</p>
                        ) : (
                          rowSuggestions.map(m => {
                            const st = stockLabel(m);
                            return (
                              <button
                                type="button"
                                key={m.id}
                                onClick={() => handleSelectMedicine(row.id, m)}
                                className="w-full flex flex-col items-start px-3 py-2 text-xs text-left hover:bg-teal-50 border-b border-gray-50 last:border-0"
                              >
                                <span className="text-gray-800 font-medium">{m.item_name}</span>
                                <span className="flex items-center gap-2">
                                  <span className="text-gray-400">₹{Number(m.mrp || 0).toLocaleString('en-IN')}</span>
                                  {st && <span className={st.className}>{st.text}</span>}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>,
                      document.body
                    )}
                  </td>
                  <td className="px-2 py-1.5 align-top">
                    <input
                      type="text"
                      value={row.dose}
                      onChange={e => handleFieldChange(row.id, 'dose', e.target.value)}
                      onKeyDown={advanceWithinRow(row.id, 'dose')}
                      ref={el => { fieldRefs.current[`${row.id}_dose`] = el; }}
                      placeholder="e.g. 2-0-2"
                      className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                    />
                  </td>
                  <td className="px-2 py-1.5 align-top">
                    <input
                      type="text"
                      value={row.frequency}
                      onChange={e => handleFieldChange(row.id, 'frequency', e.target.value)}
                      onKeyDown={advanceWithinRow(row.id, 'frequency')}
                      ref={el => { fieldRefs.current[`${row.id}_frequency`] = el; }}
                      placeholder="e.g. BD A/F"
                      className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                    />
                  </td>
                  <td className="px-2 py-1.5 align-top">
                    {showSelect ? (
                      <>
                      <select
                        value={row.instructions || ''}
                        onChange={e => chooseInstruction(row.id, e.target.value)}
                        onKeyDown={advanceWithinRow(row.id, 'instructions')}
                        ref={el => { fieldRefs.current[`${row.id}_instructions`] = el; }}
                        className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm bg-white focus:ring-2 focus:ring-teal-500 outline-none"
                      >
                        <option value="">Select instructions…</option>
                        {options.map(o => <option key={o.text} value={o.text}>{o.label}</option>)}
                        <option value="__custom">Type my own…</option>
                      </select>
                      {chosen && chosen.label !== chosen.text && (
                        <span className="block text-[11px] text-gray-500 mt-0.5">{chosen.text}</span>
                      )}
                      </>
                    ) : (
                      <textarea
                        rows={(row.instructions || '').length > 40 ? 3 : 1}
                        value={row.instructions || ''}
                        onChange={e => handleFieldChange(row.id, 'instructions', e.target.value)}
                        onKeyDown={advanceWithinRow(row.id, 'instructions')}
                        ref={el => { fieldRefs.current[`${row.id}_instructions`] = el; }}
                        placeholder="e.g. with hot water"
                        className="block w-full px-2 py-1.5 border border-gray-300 rounded text-sm resize-y focus:ring-2 focus:ring-teal-500 outline-none"
                      />
                    )}
                  </td>
                  <td className="px-2 py-1.5 align-top">
                    <input
                      type="number"
                      min="0"
                      value={row.days}
                      onChange={e => handleFieldChange(row.id, 'days', e.target.value)}
                      onKeyDown={advanceWithinRow(row.id, 'days')}
                      ref={el => { fieldRefs.current[`${row.id}_days`] = el; }}
                      className="w-full px-2 py-1.5 border border-gray-300 rounded text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                    />
                  </td>
                  {showUsage && (
                    <td className="px-2 py-1.5 align-top">
                      {Number(row.pack_size) > 0 ? (
                        <>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={row.ml_used ?? ''}
                            onChange={e => handleFieldChange(row.id, 'ml_used', e.target.value)}
                            onKeyDown={advanceWithinRow(row.id, 'ml_used')}
                            ref={el => { fieldRefs.current[`${row.id}_ml_used`] = el; }}
                            placeholder={`of ${row.pack_size}`}
                            className="w-full px-2 py-1.5 border border-amber-300 bg-amber-50 rounded text-sm focus:ring-2 focus:ring-amber-500 outline-none"
                          />
                          {(() => {
                            const inv = inventory.find(m => m.id === row.inventory_id);
                            if (!inv) return null;
                            const v = mlValue(inv, row.ml_used);
                            return (
                              <>
                                <span className="block text-[11px] text-gray-500 mt-0.5">{liquidStockLabel(inv)}</span>
                                <span className="block text-[11px] text-amber-700" title="Internal only — not billed or printed">
                                  ₹{sellPerMl(inv).toFixed(4)}/ml{Number(row.ml_used) > 0 ? ` · ${row.ml_used} ml ≈ ₹${v.sell.toFixed(2)} (cost ₹${v.cost.toFixed(2)})` : ''}
                                </span>
                              </>
                            );
                          })()}
                        </>
                      ) : null}
                    </td>
                  )}
                  <td className="px-2 py-1.5 align-top pt-2.5">
                    <button type="button" onClick={() => handleRemoveRow(row.id)} className="text-gray-400 hover:text-red-600">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default MedicineTable;
