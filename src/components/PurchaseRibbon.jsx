import React, { useEffect, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { HOME_STATE, supplyType } from '../lib/purchaseHeader';

// GST state codes.
const STATES = [
  ['01', 'Jammu & Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'],
  ['05', 'Uttarakhand'], ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'],
  ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'],
  ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'],
  ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'],
  ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'],
  ['26', 'Dadra & Nagar Haveli and Daman & Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'],
  ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'],
  ['34', 'Puducherry'], ['35', 'Andaman & Nicobar'], ['36', 'Telangana'],
  ['37', 'Andhra Pradesh'], ['38', 'Ladakh'],
];

const inputCls = 'w-full h-8 px-2 text-sm bg-white border border-gray-300 rounded focus:border-blue-500 focus:outline-none';

const Field = ({ label, className = '', children }) => (
  <label className={`flex flex-col gap-0.5 ${className}`}>
    <span className="text-xs font-medium text-gray-600">{label}</span>
    {children}
  </label>
);

const PurchaseRibbon = ({ value, onChange }) => {
  const [vendors, setVendors] = useState([]);

  useEffect(() => {
    getDocs(collection(db, 'vendors'))
      .then(snap => setVendors(snap.docs.map(d => d.data())))
      .catch(err => console.error('Error loading vendors:', err));
  }, []);

  const set = (patch) => onChange({ ...value, ...patch });
  const text = (key) => ({ value: value[key], onChange: e => set({ [key]: e.target.value }), className: inputCls, autoComplete: 'off' });

  // Picking a known vendor fills its GSTIN and address. Moving off a known
  // vendor clears them so they aren't saved against a different party.
  const setParty = (party) => {
    const find = (name) => vendors.find(v => String(v.name || '').toLowerCase() === name.trim().toLowerCase());
    const match = find(party);
    if (match) set({ party, party_gstin: match.gstin || '', party_address: match.address || '' });
    else if (find(value.party)) set({ party, party_gstin: '', party_address: '' });
    else set({ party });
  };

  const type = supplyType(value);

  return (
    <div className="mx-6 mt-3 p-3 bg-gray-100 border border-gray-300 rounded-lg space-y-2 flex-shrink-0">
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-[1fr_1fr_1fr_1fr_1fr_2.5fr] gap-2">
        <Field label="Invoice No"><input {...text('invoice_no')} /></Field>
        <Field label="Ref. No"><input {...text('ref_no')} /></Field>
        <Field label="MOP">
          <select {...text('mop')}>
            {['Cash', 'Credit', 'UPI', 'Card', 'Bank Transfer', 'Cheque'].map(o => <option key={o}>{o}</option>)}
          </select>
        </Field>
        <Field label="Cost Centre">
          <select {...text('cost_centre')}><option>&lt;MAIN&gt;</option></select>
        </Field>
        <Field label="Tax Mode">
          <select {...text('tax_mode')}>
            <option>GST</option>
            <option>Non-GST</option>
          </select>
        </Field>
        <Field label="Party" className="col-span-2 lg:col-span-1">
          <input value={value.party} onChange={e => setParty(e.target.value)} list="purchase-vendors" autoComplete="off" placeholder="Supplier name" className={inputCls} />
          <datalist id="purchase-vendors">
            {vendors.filter(v => v.name).map((v, i) => <option key={i} value={v.name} />)}
          </datalist>
        </Field>

        <Field label="Date"><input type="date" {...text('invoice_date')} /></Field>
        <Field label="Stock Date"><input type="date" {...text('stock_date')} /></Field>
        <Field label="Agent" className="col-span-2 lg:col-span-1"><input {...text('agent')} placeholder="Agent" /></Field>
        <Field label="Party Address" className="col-span-2 md:col-span-4 lg:col-start-6">
          <input {...text('party_address')} />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-700">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={value.collect_flood_cess} onChange={e => set({ collect_flood_cess: e.target.checked })} />
          Collect Flood Cess
        </label>
        <label className="flex items-center gap-2">
          Bill Type:
          <select {...text('bill_type')} className={`${inputCls} !w-44`}><option>Regular Purchase</option></select>
        </label>
        <label className="flex items-center gap-2">
          Tax Type:
          <select {...text('tax_type')} className={`${inputCls} !w-36`}>
            <option>GSTR1 B2CS</option>
            <option>GSTR1 B2B</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          Place Of Sale:
          <select {...text('place_of_sale')} className={`${inputCls} !w-40`}>
            {STATES.map(([code, name]) => <option key={code} value={code}>{name} - {code}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2">
          Party GSTIN:
          <input {...text('party_gstin')} onChange={e => set({ party_gstin: e.target.value.toUpperCase() })} maxLength={15} className={`${inputCls} !w-44`} />
        </label>
        <span className={`px-4 py-1 text-sm font-semibold border rounded ${type === 'INTRA STATE' ? 'bg-white border-gray-300 text-gray-700' : 'bg-amber-100 border-amber-400 text-amber-800'}`}>{type}</span>
      </div>
    </div>
  );
};

export default PurchaseRibbon;
