import { formatDateOnly } from './formatDate';
import { fitSheetScript } from './printFit';
import { escapeHtml as esc, escapeHtmlMultiline } from './escapeHtml';
import { buildChargeLines, dietDays } from './invoiceCharges';
import { billPaid } from './payments';

export const HOSPITAL = {
  name: 'Tatva Ayurved',
  tagline: 'Ayurveda for Health & Happiness',
  address: 'Thekkuveedu Lane, Kannur Road, Kozhikode',
  phone: '9895112264, 0495 2766717',
  website: 'www.tatvaayurved.com',
  regNo: 'BFHP03-C110100-00061-2025',
};

// Module-level (not a component closure) so the printed markup is reusable
// wherever an invoice needs reprinting, same reasoning as
// buildMedicineSalePrintHTML in medicineSalePrint.js — and rendered the same
// way, via an in-page iframe printed through its own contentWindow.print(),
// instead of window.open()+document.write() (unreliable across Chrome/Safari;
// see medicineSalePrint.js's print-footer comment for the history).
// A5 is roughly half of A4 (148 x 210mm vs 210 x 297mm) — a short invoice
// (registration/consultation fee only, a couple of line items) fits on it,
// so margins shrink to match rather than eating into the smaller page. A
// long IP invoice with room rent/mess/many line items may still spill onto
// a second page on A5 — that's expected, same tradeoff as any short-vs-long
// document choosing a smaller page.
const pageMarginFor = (pageSize) => (pageSize === 'A5' ? { v: '10mm', h: '8mm' } : { v: '15mm', h: '12mm' });

// Treatment line items carry a per-visit `price` and, where they came from a
// dated Visit Log / Daily Progress entry rather than the case sheet itself, a
// `date` — see InvoiceModal's loadTreatmentItems. Three ways to print them,
// picked via data.treatment_display, because a single lump total hides which
// actual treatments (a "Consultation" price-list pick included) made up the
// charge, and a multi-day IP stay is easier to read grouped by day than as
// one flat list:
//   'summary' — one row, the old behavior, for when the total is all that matters.
//   'by_day'  — one row per date, treatment names joined together with a day subtotal.
//   'itemized' (default) — one row per distinct treatment, its Quantity/Days
//     column holding an actual count (e.g. Abhyangam given on 3 different
//     days prints as one "Abhyangam · 3 · rate · rate×3" line) rather than a
//     date, so Amount is always a real Quantity × Rate multiplication.
const buildTreatmentRows = (data) => {
  const items = data.treatment_items || [];
  if (items.length === 0) return '';
  const style = data.treatment_display || 'itemized';

  if (style === 'summary') {
    const total = items.reduce((sum, it) => sum + (Number(it.price) || 0), 0);
    return `
      <tr>
        <td>Treatment Charges</td>
        <td>-</td>
        <td>-</td>
        <td>₹${total.toFixed(2)}</td>
      </tr>
    `;
  }

  if (style === 'by_day') {
    const byDate = {};
    items.forEach(it => { (byDate[it.date || 'Undated'] = byDate[it.date || 'Undated'] || []).push(it); });
    return Object.keys(byDate).sort().map(dateKey => {
      const dayItems = byDate[dateKey];
      const total = dayItems.reduce((sum, it) => sum + (Number(it.price) || 0), 0);
      // A single treatment that day has one clean per-item rate to show;
      // several treatments grouped into one line have no single rate that
      // means anything, so only the combined amount is shown for those.
      const rate = dayItems.length === 1 ? `₹${Number(dayItems[0].price || 0).toFixed(2)}` : '-';
      return `
        <tr>
          <td>Treatment: ${dayItems.map(it => esc(it.name)).join(', ')}</td>
          <td>${dateKey === 'Undated' ? '-' : formatDateOnly(dateKey)}</td>
          <td>${rate}</td>
          <td>₹${total.toFixed(2)}</td>
        </tr>
      `;
    }).join('');
  }

  // itemized — group same-name-and-rate occurrences into one row with a
  // real quantity (grouping on rate too, not just name, so a price change
  // between visits still lands on its own correctly-priced line rather
  // than being averaged away).
  const groups = {};
  items.forEach(it => {
    const rate = Number(it.price) || 0;
    const batch = it.batch_number || '';
    const key = `${it.name}__${rate}__${batch}`;
    if (!groups[key]) groups[key] = { name: it.name, rate, qty: 0 };
    groups[key].qty += 1;
  });
  return Object.values(groups).map(g => `
    <tr>
      <td>${esc(g.name)}</td>
      <td>${g.qty}</td>
      <td>₹${g.rate.toFixed(2)}</td>
      <td>₹${(g.qty * g.rate).toFixed(2)}</td>
    </tr>
  `).join('');
};

// Medicines administered per the daily log / visit log — synced onto the
// invoice the same way treatments are (see InvoiceModal's loadTreatmentItems),
// one entry per occurrence, so grouping by name+rate here turns "given on 4
// different days" into a real quantity of 4 rather than 4 repeated rows.
const buildMedicineRows = (data) => {
  const items = data.medicine_items || [];
  if (items.length === 0) return '';
  const groups = {};
  items.forEach(it => {
    // New invoices store the GST-exclusive price in base_price (price + GST =
    // MRP); older ones only have the MRP in price and print as before.
    const rate = Number(it.base_price ?? it.price) || 0;
    const batch = it.batch_number || '';
    const key = `${it.name}__${rate}__${batch}`;
    if (!groups[key]) groups[key] = { name: it.name, rate, qty: 0, batch, gst_percentage: it.gst_percentage ?? null };
    groups[key].qty += 1;
  });
  return Object.values(groups).map(g => `
    <tr>
      <td>${esc(g.name)}${g.batch ? ` <span style="font-size:0.8em;color:#888;">(Batch ${esc(g.batch)})</span>` : ''}${g.gst_percentage != null ? ` <span style="font-size:0.8em;color:#888;">(GST ${esc(g.gst_percentage)}%)</span>` : ''}</td>
      <td>${g.qty}</td>
      <td>₹${g.rate.toFixed(2)}</td>
      <td>₹${(g.qty * g.rate).toFixed(2)}</td>
    </tr>
  `).join('');
};

// Current layout: one line per charge with its days and amount, no medicines or
// GST. Invoices saved before it keep the older layout below, since their totals
// include medicines and GST.
const buildSummaryRows = (data) => (data.day_lines || buildChargeLines(data)).map(l => `
  <tr>
    <td>${esc(l.label)}${l.alreadyPaid ? ' <span style="font-size:0.85em;color:#0d9488;font-style:italic;">(already paid at registration)</span>' : ''}</td>
    <td>${l.days ?? '-'}</td>
    <td>${l.rate !== null ? `₹${l.rate.toFixed(2)}` : '-'}</td>
    <td>₹${l.amount.toFixed(2)}</td>
  </tr>
`).join('');

// letterhead=true skips the logo/contact header (already pre-printed on the
// hospital's letterhead stock) and pushes page-1 content down to clear that
// artwork — used when reprinting a saved invoice from Invoices Management.
export const buildInvoicePrintHTML = (data, pageSize = 'A4', orientation = 'portrait', letterhead = false) => {
  const pageMargin = pageMarginFor(pageSize);
  const pageSizeRule = orientation === 'landscape' ? `${pageSize} landscape` : pageSize;
  // Everything on the page is sized relative to the printed width (cqw on
  // .sheet, em below that), not in px. A4 and A5 have the same shape, so the
  // invoice fills either one the same way — including when the print dialog's
  // paper size differs from the one picked in the app.
  // `ratio` is page 1's printable height / width (a letterhead's first page has
  // a 45mm top margin); the sheet is at least that tall, so the footer sits at
  // the bottom of a short invoice.
  const paperMm = pageSize === 'A5' ? { w: 148, h: 210 } : { w: 210, h: 297 };
  const paperH = orientation === 'landscape' ? paperMm.w : paperMm.h;
  const paperW = orientation === 'landscape' ? paperMm.h : paperMm.w;
  const marginVmm = parseFloat(pageMargin.v);
  const firstTopMm = letterhead ? 45 : marginVmm;
  const printableH = paperH - firstTopMm - marginVmm - 4; // 4mm safety so it can never tip over
  const ratio = +(printableH / (paperW - 2 * parseFloat(pageMargin.h))).toFixed(4);
  // Base font size as a share of the width; landscape is much shorter.
  const baseFont = orientation === 'landscape' ? 1.75 : 2.45;
  return `<!DOCTYPE html>
<html>
<head>
  <title>${data.day_bill ? 'Day Bill' : 'Invoice'} - ${esc(data.invoice_number || data.patient_name || data.mrd_number || data.patient_number)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, sans-serif; margin: 0; padding: 5.5% 6%; }
    @media print { body { padding: 0; } }
    @page { size: ${pageSizeRule}; margin: ${pageMargin.v} ${pageMargin.h}; }
    ${letterhead ? '@page :first { margin-top: 45mm; }' : ''}
    .sheet { container-type: inline-size; width: calc(var(--fit, 1) * 100%); margin: 0 auto; }
    /* Sticky footer: .page-content soaks up the leftover height so the footer
       lands at the bottom; a long invoice just flows onto the next page. */
    .sheet-inner { display: flex; flex-direction: column; min-height: calc(100cqw * ${ratio}); font-size: ${baseFont}cqw; line-height: 1.3; }
    .page-content { flex: 1 0 auto; display: flex; flex-direction: column; }
    /* Share out some of the spare height between the sections. */
    .spacer { flex: 1 1 0; max-height: 2.5em; }
    p { margin: 0.8em 0; }
    h3 { margin: 0.8em 0 0; font-size: 1.15em; }
    .header { display: flex; align-items: center; justify-content: center; gap: 1em; margin-bottom: 0.9em; border-bottom: 0.15em solid #14b8a6; padding-bottom: 0.6em; }
    .header img { height: 4.6em; }
    .header-text { text-align: left; }
    .header h1 { color: #14b8a6; margin: 0; font-size: 2em; }
    .header .tagline { color: #666; margin: 0.1em 0; }
    .info { display: flex; justify-content: space-between; gap: 1em; margin-bottom: 0.6em; }
    .info-box { flex: 1; }
    .info-box h3 { margin: 0 0 0.35em 0; color: #14b8a6; font-size: 1.1em; }
    .info-box p { margin: 0.2em 0; }
    .badge { display: inline-block; padding: 0.3em 1em; border: 0.12em solid #14b8a6; color: #000; border-radius: 0.35em; font-weight: bold; }
    table { width: 100%; border-collapse: collapse; margin: 0.7em 0; }
    th, td { border: 1px solid #ddd; padding: 0.4em 0.6em; text-align: left; }
    th:last-child, td:last-child { white-space: nowrap; }
    /* Black text: browsers leave backgrounds off the printout by default, which
       turned white-on-teal headings pale grey on paper. */
    th { background: #e6f7f4; color: #000; border-bottom: 2px solid #14b8a6; }
    .totals { float: right; width: 55%; margin-top: 0.6em; }
    .totals table { margin: 0; }
    .totals .grand-total { background: #e6f7f4; color: #000; font-weight: bold; font-size: 1.2em; }
    .print-footer { flex-shrink: 0; margin-top: 1.5em; break-inside: avoid; page-break-inside: avoid; }
    .sig-block { text-align: right; margin-bottom: 0.8em; }
    .sig-block p { margin: 0; }
    .sig-line { border-top: 1px solid #000; width: 14em; margin-top: 2.5em; margin-left: auto; margin-bottom: 0.3em; }
    .sig-block .reg { font-size: 0.9em; color: #555; }
    .thank-you { text-align: center; color: #777; }
    .thank-you p { margin: 0 0 0.5em; }
    .page-footer { text-align: center; color: #444; border-top: 1px solid #ddd; padding-top: 0.5em; }
    .footer-bar { height: 0.4em; background: #14b8a6; }
    /* Shown on "Preview & Print" before the invoice is saved: the number on
       it is only the expected next one, not a reserved invoice number. */
    .draft-mark { text-align: center; color: #b91c1c; border: 2px dashed #b91c1c; font-weight: bold; letter-spacing: 2px; padding: 0.3em; margin-bottom: 0.6em; }
  </style>
</head>
<body>
  <div class="sheet">
  <div class="sheet-inner">
  ${data.is_draft ? '<div class="draft-mark">DRAFT — NOT A VALID INVOICE</div>' : ''}
  <div class="page-content">
  ${letterhead ? '' : `
  <div class="header">
    <img src="/logo.png" alt="Tatva Ayurved" onerror="this.style.display='none'">
    <div class="header-text">
      <h1>${HOSPITAL.name}</h1>
      <p class="tagline">${HOSPITAL.tagline}</p>
    </div>
  </div>
  `}

  <div style="text-align: center; margin-bottom: 1em;">
    <span class="badge">${data.invoice_type === 'OP' ? 'OUT PATIENT (O/P)' : 'IN PATIENT (I/P)'}${data.day_bill ? ' - DAY BILL' : ''}</span>
  </div>

  <div class="spacer"></div>
  <div class="info">
    <div class="info-box">
      <h3>Patient Details:</h3>
      <p><strong>Name:</strong> ${esc(data.patient_name)}</p>
      ${(data.mrd_number || data.patient_number) ? `<p><strong>MRD No:</strong> ${esc(data.mrd_number || data.patient_number)}</p>` : ''}
      ${data.ip_number ? `<p><strong>IP No:</strong> ${esc(data.ip_number)}</p>` : ''}
      <p><strong>Phone:</strong> ${esc(data.patient_phone || 'N/A')}</p>
      <p><strong>Address:</strong> ${esc(data.patient_address || 'N/A')}</p>
    </div>
    <div class="info-box" style="text-align: right;">
      <h3>${data.day_bill ? 'Bill' : 'Invoice'} Details:</h3>
      ${data.invoice_number ? `<p><strong>Invoice No:</strong> ${esc(data.invoice_number)}${data.is_draft ? ' <span style="color:#b91c1c;font-weight:bold;">(DRAFT)</span>' : ''}${data.cancelled_at ? ' <span style="color:#b91c1c;font-weight:bold;">(CANCELLED)</span>' : ''}</p>` : ''}
      <p><strong>${data.day_bill ? 'Charges for' : 'Date'}:</strong> ${formatDateOnly(data.invoice_date)}</p>
      <p><strong>Invoice Type:</strong> ${esc(data.invoice_type)}</p>
      ${data.invoice_type === 'IP' && data.admission_date ? `<p><strong>Admission Date:</strong> ${formatDateOnly(data.admission_date)}</p>` : ''}
      ${data.invoice_type === 'IP' && data.discharge_date ? `<p><strong>Discharge Date:</strong> ${formatDateOnly(data.discharge_date)}</p>` : ''}
      ${data.charge_layout === 'summary' && data.invoice_type === 'IP' && data.days > 0 ? `<p><strong>Total Days:</strong> ${esc(data.days)}</p>` : ''}
      ${data.day_bill ? '' : `<p><strong>Payment Mode:</strong> ${esc(data.payment_mode)}</p>`}
    </div>
  </div>

  <div class="spacer"></div>
  <h3>Charges Breakdown:</h3>
  <table>
    <thead>
      <tr>
        <th>Description</th>
        <th>${data.day_bill ? 'Quantity' : data.charge_layout === 'summary' ? 'No. of Days' : 'Quantity/Days'}</th>
        <th>${data.charge_layout === 'summary' && !data.day_bill ? 'Rate/Day (₹)' : 'Rate (₹)'}</th>
        <th>Amount (₹)</th>
      </tr>
    </thead>
    <tbody>
      ${data.charge_layout === 'summary' ? buildSummaryRows(data) : `
      ${data.registration_fee > 0 ? `
        <tr style="background:#f0fdfa;">
          <td><strong>Registration Fee</strong>${data.reg_fee_already_paid ? ' <span style="font-size:0.85em;color:#0d9488;font-style:italic;">(already paid at registration)</span>' : ''}</td>
          <td>-</td>
          <td>-</td>
          <td>₹${data.registration_fee.toFixed(2)}</td>
        </tr>
      ` : ''}
      ${data.invoice_type === 'IP' && data.room_rent > 0 ? `
        <tr>
          <td>Room Rent (${esc(data.room_type)})</td>
          <td>${data.days} days</td>
          <td>₹${data.room_rent.toFixed(2)}</td>
          <td>₹${(data.room_rent * data.days).toFixed(2)}</td>
        </tr>
      ` : ''}
      ${(data.doctor_fees || 0) > 0 ? `
        <tr>
          <td>Doctor's Fees</td>
          <td>-</td>
          <td>-</td>
          <td>₹${data.doctor_fees.toFixed(2)}</td>
        </tr>
      ` : ''}
      ${(data.nursing_fees || 0) > 0 ? `
        <tr>
          <td>Nursing Fees</td>
          <td>-</td>
          <td>-</td>
          <td>₹${data.nursing_fees.toFixed(2)}</td>
        </tr>
      ` : ''}
      ${(data.consultation_fees || 0) > 0 ? `
        <tr style="background:#f0fdfa;">
          <td><strong>Consultation Fee</strong></td>
          <td>-</td>
          <td>-</td>
          <td>₹${data.consultation_fees.toFixed(2)}</td>
        </tr>
      ` : ''}
      ${buildTreatmentRows(data)}
      ${buildMedicineRows(data)}
      ${(data.medicines_total || 0) > 0 ? `
        <tr>
          <td>Medicines Administered</td>
          <td>-</td>
          <td>-</td>
          <td>₹${data.medicines_total.toFixed(2)}</td>
        </tr>
      ` : ''}
      ${(data.additional_charges && data.additional_charges.length > 0) ? data.additional_charges.map(charge => `
        <tr>
          <td>${esc(charge.label || 'Additional Charge')}</td>
          <td>-</td>
          <td>-</td>
          <td>₹${Number(charge.amount || 0).toFixed(2)}</td>
        </tr>
      `).join('') : ''}
      ${(!data.treatment_items?.length && !data.additional_charges?.length && !(data.medicines_total > 0) && data.treatment_charges > 0) ? `
        <tr>
          <td>Treatment Charges</td>
          <td>-</td>
          <td>-</td>
          <td>₹${data.treatment_charges.toFixed(2)}</td>
        </tr>
      ` : ''}
      ${(data.lab_test_charges || 0) > 0 ? `
        <tr>
          <td>Lab Test Charges</td>
          <td>-</td>
          <td>-</td>
          <td>₹${data.lab_test_charges.toFixed(2)}</td>
        </tr>
      ` : ''}

      ${data.invoice_type === 'IP' && data.patient_mess_per_day > 0 ? `
        <tr>
          <td>Mess Charges - Patient</td>
          <td>${dietDays(data).patient} days</td>
          <td>₹${data.patient_mess_per_day.toFixed(2)}</td>
          <td>₹${(data.patient_mess_per_day * dietDays(data).patient).toFixed(2)}</td>
        </tr>
      ` : ''}
      ${data.invoice_type === 'IP' && data.bystander_mess_per_day > 0 ? `
        <tr>
          <td>Mess Charges - Bystander</td>
          <td>${dietDays(data).bystander} days</td>
          <td>₹${data.bystander_mess_per_day.toFixed(2)}</td>
          <td>₹${(data.bystander_mess_per_day * dietDays(data).bystander).toFixed(2)}</td>
        </tr>
      ` : ''}
      `}
    </tbody>
  </table>

  <div class="spacer"></div>
  <div class="totals-wrap">
  <div class="totals">
    <table>
      <tr>
        <td>Gross Total:</td>
        <td style="text-align: right;">₹${(data.gross_total || data.subtotal).toFixed(2)}</td>
      </tr>
      ${data.reg_fee_already_paid && data.registration_fee > 0 ? `
      <tr style="color:#0d9488;">
        <td>Less: Registration Fee (paid):</td>
        <td style="text-align: right;">-₹${data.registration_fee.toFixed(2)}</td>
      </tr>
      ` : ''}
      ${data.gst_percentage > 0 ? `
      <tr>
        <td>GST (${data.gst_percentage}%):</td>
        <td style="text-align: right;">₹${data.gst_amount.toFixed(2)}</td>
      </tr>
      ` : data.gst_amount > 0 ? `
      <tr>
        <td>CGST (medicines):</td>
        <td style="text-align: right;">₹${(data.gst_amount / 2).toFixed(2)}</td>
      </tr>
      <tr>
        <td>SGST (medicines):</td>
        <td style="text-align: right;">₹${(data.gst_amount / 2).toFixed(2)}</td>
      </tr>
      ` : ''}
      ${data.discount > 0 ? `
        <tr>
          <td>Discount:</td>
          <td style="text-align: right; color: red;">-₹${data.discount.toFixed(2)}</td>
        </tr>
      ` : ''}
      <tr class="grand-total">
        <td>${data.day_bill ? 'TOTAL FOR THE DAY' : Array.isArray(data.payments) ? 'TOTAL' : 'BALANCE DUE'}:</td>
        <td style="text-align: right;">₹${data.total_amount.toFixed(2)}</td>
      </tr>
      ${Array.isArray(data.payments) ? `
      <tr>
        <td>Received:</td>
        <td style="text-align: right;">₹${billPaid(data).toFixed(2)}</td>
      </tr>
      <tr>
        <td><strong>Balance Due:</strong></td>
        <td style="text-align: right;"><strong>₹${Math.max(0, data.total_amount - billPaid(data)).toFixed(2)}</strong></td>
      </tr>
      ` : ''}
    </table>
  </div>
  <div style="clear: both;"></div>
  </div>

  ${data.day_bill ? '<p>Charges for this day only. This is not the final invoice.</p>' : ''}

  ${data.notes ? `
    <div style="margin-top: 1.5em;">
      <strong>Notes:</strong>
      <p>${escapeHtmlMultiline(data.notes)}</p>
    </div>
  ` : ''}
  </div>

  <div class="print-footer">
    <div class="sig-block">
      <div class="sig-line"></div>
      <p class="reg">Cashier</p>
    </div>
    <div class="thank-you">
      <p>Thank you for choosing ${HOSPITAL.name} Hospital</p>
    </div>
    <div class="footer-bar"></div>
    <div class="page-footer">
      ${HOSPITAL.address}<br>
      ${HOSPITAL.phone} &nbsp;|&nbsp; ${HOSPITAL.website}<br>
      Reg No: ${HOSPITAL.regNo}
    </div>
  </div>
  </div>
  </div>
  ${fitSheetScript({ ratio, minScale: 0.65 })}
</body>
</html>`;
};
