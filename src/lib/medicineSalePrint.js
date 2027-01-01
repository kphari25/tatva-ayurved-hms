import { formatDateOnly } from './formatDate';
import { fitToPageCss, fitToPageScript } from './printFit';
import { escapeHtml as esc, escapeHtmlMultiline } from './escapeHtml';
import { billDue, billPaid } from './payments';
import { isMlLine, saleQtyLabel } from './saleQty';

export const HOSPITAL = {
  name: 'Tatva Ayurved',
  tagline: 'Ayurveda for Health & Happiness',
  address: 'Thekkuveedu Lane, Kannur Road, Kozhikode',
  phone: '9895112264, 0495 2766717',
  website: 'www.tatvaayurved.com',
  regNo: 'BFHP03-C110100-00061-2025',
};

// The item's own GST rate (set directly, or via its GST Category in Add/Edit
// Medicine) — falls back to 5% for older items saved before GST categories
// existed, matching this app's previous flat-5% assumption. A stored 0 with
// no GST Category is treated the same as "not set": Add/Edit Medicine can't
// save 0%, so it only ever comes from an Excel import whose sheet had no
// SGST/CGST columns (SGST + CGST = 0), and billing it at 0% printed
// CGST/SGST as ₹0 on every bill.
export const gstPercentForItem = (item) => {
  const v = parseFloat(item?.gst_percentage);
  if (!Number.isFinite(v) || (v === 0 && !item?.gst_category)) return 5;
  return v;
};

// Every batch number recorded on an inventory item (its batches[] from
// Goods Receipt / Import Invoice / Excel import, plus the legacy top-level
// batch_number), deduped — newest-received last, as they were appended.
export const batchesForItem = (item) => {
  const seen = new Map();
  (item?.batches || []).forEach(b => {
    const num = String(b?.batch_number || '').trim();
    if (num && !seen.has(num)) seen.set(num, { batch_number: num, expiry_date: b.expiry_date || '' });
  });
  const legacy = String(item?.batch_number || '').trim();
  if (legacy && !seen.has(legacy)) seen.set(legacy, { batch_number: legacy, expiry_date: item.expiry_date || '' });
  return [...seen.values()];
};

// Default batch to bill from: the earliest-expiring batch that hasn't
// expired yet (first-expiry-first-out), else the most recently received one.
export const defaultBatchForItem = (item) => {
  const batches = batchesForItem(item);
  if (batches.length === 0) return '';
  const today = new Date().toISOString().split('T')[0];
  const live = batches
    .filter(b => b.expiry_date && String(b.expiry_date) >= today)
    .sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date)));
  return (live[0] || batches[batches.length - 1]).batch_number;
};

// Sale price is the item's MRP (not purchase price) — MRP is tax-inclusive,
// so the price shown/billed per unit is MRP backed out to its GST-exclusive
// base: GST Amount = (MRP × GST Rate) ÷ (100 + GST Rate), Base Price = MRP −
// GST Amount. GST is added back on top per line when totals are calculated.
export const basePriceFromMRP = (item) => {
  const mrp = parseFloat(item?.MRP ?? item?.mrp) || 0;
  const gstPct = gstPercentForItem(item);
  const gstAmount = (mrp * gstPct) / (100 + gstPct);
  return Math.round((mrp - gstAmount) * 100) / 100;
};

// Splits a tax-inclusive MRP into the GST-exclusive price and the GST itself
// so that price + GST equals the MRP exactly: price = MRP − MRP×g/(100+g),
// rounded to 2 decimals, and GST is whatever remains. An item with no GST rate
// (e.g. no inventory match) keeps its MRP as the price with zero GST.
export const splitMrpGst = (mrp, gstPct) => {
  const m = Number(mrp) || 0;
  const g = Number(gstPct) || 0;
  if (!(g > 0) || !(m > 0)) return { base: m, gst: 0 };
  const base = Math.round((m - (m * g) / (100 + g)) * 100) / 100;
  return { base, gst: Math.round((m - base) * 100) / 100 };
};

// Module-level (not a component closure) so a saved bill can be reprinted
// from anywhere — e.g. clicking a bill number in Inventory's Sales History —
// without reopening the full Medicine Sale form.
export const buildMedicineSalePrintHTML = (saleData, pageSize = 'A4', orientation = 'portrait') => {
  // A5 is roughly half of A4 (148 x 210mm vs 210 x 297mm) — short bills
  // (a handful of items) fit comfortably on it, so margins shrink to match
  // rather than eating into the smaller page. .print-footer's fixed
  // left/right/bottom must track the same numbers so it still lines up
  // with the page's own margins once pinned to the bottom for print.
  const pageMargin = pageSize === 'A5' ? { v: '10mm', h: '8mm' } : { v: '15mm', h: '12mm' };
  const pageSizeRule = orientation === 'landscape' ? `${pageSize} landscape` : pageSize;
  // Printable height in mm (paper minus the @page top/bottom margins). The
  // sticky-footer body is sized to exactly this — never to 100vh, whose value
  // in print differs between browsers and, if even slightly taller than the
  // printable area, pushes a one-page bill's footer onto a second page.
  const paperMm = pageSize === 'A5' ? { w: 148, h: 210 } : { w: 210, h: 297 };
  const paperH = orientation === 'landscape' ? paperMm.w : paperMm.h;
  const paperW = orientation === 'landscape' ? paperMm.h : paperMm.w;
  const marginVmm = parseFloat(pageMargin.v);
  const printableH = paperH - 2 * marginVmm - 4; // 4mm safety so it can never tip over
  const rowsHTML = saleData.items.map((r, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${esc(r.name)}</td>
        <td style="text-align:center">${esc(r.batch_number || '—')}</td>
        <td style="text-align:center">${esc(saleQtyLabel(r))}</td>
        <td style="text-align:right">₹${isMlLine(r) ? `${parseFloat(r.rate).toFixed(4)}/${esc(r.pack_unit || 'ml')}` : parseFloat(r.rate).toFixed(2)}</td>
        <td style="text-align:center">${r.gst_percentage != null ? `${esc(r.gst_percentage)}%` : '—'}</td>
        <td style="text-align:right">₹${(r.quantity * r.rate).toFixed(2)}</td>
      </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
  <title>Medicine Sale - ${esc(saleData.bill_number)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @media print { html { height: auto; } }
    /* Sticky footer: body is a full-page-tall flex column, .page-content
       (flex:1) soaks up whatever's left so .print-footer always lands at
       the very bottom for a short bill, but for a long one that already
       fills (or overflows) the page, .page-content simply can't grow any
       further and the footer follows right after it — no fixed positioning,
       no guessed reserved padding, so it never clips or overlaps either way. */
    body { font-family: Arial, sans-serif; font-size: 15px; line-height: 1.4; padding: ${pageMargin.v} ${pageMargin.h}; color: #1a1a1a; min-height: ${paperH}mm; display: flex; flex-direction: column; }
    /* In print the @page margin already provides the margins, so the body
       drops its own padding and is exactly the printable height. */
    @media print { body { padding: 0; } }
    ${fitToPageCss(printableH)}
    .page-content { flex: 1 0 auto; }
    @page { size: ${pageSizeRule}; margin: ${pageMargin.v} ${pageMargin.h}; }
    .header { text-align: center; border-bottom: 3px solid #0d9488; padding-bottom: 14px; margin-bottom: 18px; }
    .header h1 { color: #0d9488; font-size: 28px; margin: 8px 0 4px; }
    .header .tagline { color: #666; font-size: 14px; }
    .badge { display: inline-block; border: 2px solid #0d9488; color: #000; padding: 4px 16px; border-radius: 20px; font-size: 13px; font-weight: bold; margin-bottom: 14px; }
    .info { display: flex; justify-content: space-between; margin-bottom: 18px; }
    .info-block { font-size: 15px; line-height: 1.8; }
    .info-block b { color: #0d9488; }
    .customer-line { font-size: 18px; font-weight: bold; }
    .customer-line b { font-size: 15px; }
    .mrd-line { font-size: 12px; color: #666; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
    th { background: #e6f7f4; color: #000; border-bottom: 2px solid #0d9488; padding: 8px 10px; text-align: left; font-size: 14px; }
    td { border: 1px solid #ddd; padding: 8px 10px; font-size: 14px; }
    tr:nth-child(even) td { background: #f0fdfa; }
    .totals { float: right; width: 280px; page-break-inside: avoid; }
    .totals table { margin: 0; }
    .totals td { border: none; border-bottom: 1px solid #eee; padding: 6px 8px; }
    /* The zebra stripe above (tr:nth-child(even) td) would otherwise paint the
       TOTAL row's cells pale mint whenever it lands on an even row, leaving
       its white text invisible — so the totals table opts out of it. */
    .totals tr:nth-child(even) td { background: transparent; }
    .totals .grand, .totals .grand td { background: #e6f7f4; color: #000; font-size: 16px; font-weight: bold; }
    /* Signature/thank-you/address block — the last flex child, always
       pushed to the page's bottom edge by .page-content above soaking up
       the leftover space (see body/.page-content above). */
    .print-footer { flex-shrink: 0; margin-top: 40px; padding: 0 3mm; break-inside: avoid; page-break-inside: avoid; }
    .sig-block { text-align: right; margin-bottom: 18px; }
    .sig-line { border-top: 1px solid #000; width: 200px; margin-top: 40px; margin-left: auto; margin-bottom: 4px; }
    .sig-block .doctor-name { font-weight: bold; font-size: 14px; }
    .sig-block .reg { font-size: 12px; color: #555; }
    .thank-you { text-align: center; font-size: 13px; color: #888; margin-bottom: 10px; }
    .page-footer { text-align: center; font-size: 12px; color: #555; border-top: 1px solid #ddd; padding-top: 8px; }
    .footer-bar { height: 6px; background: #0d9488; margin-top: 10px; }
  </style>
</head>
<body>
  <div class="page-content">
  <div class="header">
    <img src="/logo.png" alt="Tatva Ayurved" onerror="this.style.display='none'" style="height:95px;margin-bottom:6px">
    <h1>${HOSPITAL.name}</h1>
    <div class="tagline">${HOSPITAL.tagline}</div>
  </div>

  <div style="text-align:center;margin-bottom:14px">
    <span class="badge">MEDICINE SALE BILL</span>
  </div>

  <div class="info">
    <div class="info-block">
      <div class="customer-line"><b>Customer:</b> ${esc(saleData.customer_name || 'Walk-in Customer')}</div>
      ${saleData.mrd_number ? `<div class="mrd-line"><b>MRD No:</b> ${esc(saleData.mrd_number)}</div>` : ''}
      ${saleData.phone ? `<div><b>Phone:</b> ${esc(saleData.phone)}</div>` : ''}
    </div>
    <div class="info-block" style="text-align:right">
      <div><b>Bill No:</b> ${esc(saleData.bill_number)}</div>
      <div><b>Date:</b> ${formatDateOnly(saleData.sale_date, { day: 'numeric', month: 'numeric', year: 'numeric' })}</div>
      <div><b>Payment:</b> ${esc(saleData.payment_mode)}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>#</th><th>Medicine</th>
        <th style="text-align:center">Batch</th>
        <th style="text-align:center">Qty</th>
        <th style="text-align:right">Price (₹)</th>
        <th style="text-align:center">GST</th>
        <th style="text-align:right">Amount (₹)</th>
      </tr>
    </thead>
    <tbody>${rowsHTML}</tbody>
  </table>

  <div class="totals-wrap">
  <div class="totals">
    <table>
      ${saleData.cgst_amount != null ? `
      <tr><td>Taxable Amount</td><td style="text-align:right">₹${(saleData.taxable_amount ?? saleData.subtotal).toFixed(2)}</td></tr>
      <tr><td>CGST</td><td style="text-align:right">₹${saleData.cgst_amount.toFixed(2)}</td></tr>
      <tr><td>SGST</td><td style="text-align:right">₹${saleData.sgst_amount.toFixed(2)}</td></tr>
      ` : `
      <tr><td>Subtotal</td><td style="text-align:right">₹${saleData.subtotal.toFixed(2)}</td></tr>
      ${saleData.gst_percentage > 0 ? `<tr><td>GST (${saleData.gst_percentage}%)</td><td style="text-align:right">₹${saleData.gst_amount.toFixed(2)}</td></tr>` : ''}
      `}
      ${saleData.discount > 0 ? `<tr><td style="color:red">Discount${saleData.discount_percentage ? ` (${saleData.discount_percentage}%)` : ''}</td><td style="text-align:right;color:red">-₹${saleData.discount.toFixed(2)}</td></tr>` : ''}
      ${saleData.round_off ? `<tr><td>Round Off</td><td style="text-align:right">${saleData.round_off > 0 ? '+' : '-'}₹${Math.abs(saleData.round_off).toFixed(2)}</td></tr>` : ''}
      <tr class="grand"><td>TOTAL</td><td style="text-align:right">₹${saleData.total_amount.toFixed(2)}</td></tr>
      ${billDue(saleData) > 0 ? `
      <tr><td>Received</td><td style="text-align:right">₹${billPaid(saleData).toFixed(2)}</td></tr>
      <tr><td><b>Balance Due</b></td><td style="text-align:right"><b>₹${billDue(saleData).toFixed(2)}</b></td></tr>` : ''}
      ${saleData.cancelled_at ? '<tr><td colspan="2" style="color:#b91c1c;font-weight:bold;text-align:right">CANCELLED</td></tr>' : ''}
    </table>
  </div>
  <div style="clear:both"></div>
  </div>
  ${saleData.notes ? `<div style="margin-top:16px"><b>Notes:</b> ${escapeHtmlMultiline(saleData.notes)}</div>` : ''}
  </div>

  <div class="print-footer">
    <div class="sig-block">
      <div class="sig-line"></div>
      <p class="reg">Cashier</p>
    </div>
    <div class="thank-you">
      <p>Thank you for choosing ${HOSPITAL.name}!</p>
    </div>
    <div class="footer-bar"></div>
    <div class="page-footer">
      ${HOSPITAL.address} &nbsp;|&nbsp; ${HOSPITAL.phone} &nbsp;|&nbsp; ${HOSPITAL.website}<br>
      Reg No: ${HOSPITAL.regNo}
    </div>
  </div>
  ${fitToPageScript({ printableMm: printableH, measureWidthMm: paperW })}
</body>
</html>`;
};
