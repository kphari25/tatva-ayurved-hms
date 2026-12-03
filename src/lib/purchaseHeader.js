// Header of a supplier purchase bill, entered in the ribbon above the Manual
// Entry grid. The hospital is in Kerala (GST state code 32), so a supplier from
// any other state makes the purchase inter-state.
export const HOME_STATE = '32';

export const emptyPurchaseHeader = (date) => ({
  invoice_no: '', ref_no: '', mop: 'Cash', cost_centre: '<MAIN>', tax_mode: 'GST',
  party: '', party_address: '', invoice_date: date, stock_date: date, agent: '',
  collect_flood_cess: false, bill_type: 'Regular Purchase', tax_type: 'GSTR1 B2CS',
  place_of_sale: HOME_STATE, party_gstin: '',
});

// A GSTIN starts with the supplier's state code; without one, fall back to
// Place of Sale.
export const supplyType = (h) => {
  const fromGstin = /^\d{2}/.exec(h.party_gstin.trim())?.[0];
  return (fromGstin || h.place_of_sale) === HOME_STATE ? 'INTRA STATE' : 'INTER STATE';
};
