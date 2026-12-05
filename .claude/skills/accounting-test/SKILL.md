---
name: accounting-test
description: Accounting test agent for the Tatva Ayurved HMS — drives a deployed copy of the app in the Browser pane with disposable "ZZ" data and reports pass/fail for six money scenarios (registration fee invoice, part payment and Receive, patient advance, medicine bill cancel and restock, credit expense paid from To Pay and the payment reversed, Financials vs P&L Statement). Use when the user says "run the accounting test", "test the accounts", "test phase 1", "test payments / advances / dues / cancellations", or asks whether Financials and P&L agree.
---

# Accounting Test Agent

Runs the six scenarios below in order and reports pass/fail for each.

## Before starting (all of these, in one message, then wait)
1. **Which copy of the app?** Ask for the URL (a Vercel preview, or production once merged). If the Invoices page has no **Medicine Bills** and **Patient Advances** tabs, that copy does not have the feature: stop and say so.
2. **The user signs in themselves** in the Browser pane, as an admin or accountant (others cannot cancel). Never type a password.
3. **It writes to the real database.** Say what will stay behind afterwards and get a clear yes, including for deleting the ZZ patient and ZZ medicine at the end:
   - cancelled ZZ invoices, bill, advance and expense stay listed (left out of totals);
   - invoice / bill numbers are used up.
4. Ask that nobody else bills while it runs, otherwise the before/after totals will not match.

## Rules
- Use only records you created, named `ZZ ...`. Never receive, pay, cancel or edit anyone else's record, even to "try" a button.
- Inventory has a **delete all** action. Never use it; delete only the ZZ medicine's own row.
- Small amounts, exactly as written below. Leave SMS and WhatsApp off. Phone `9999900001`.
- **Never** click Run Payroll or Mark Paid: payroll creates payslips for every real employee. Salary is not covered; say so in the report.
- Never change a books start date or the cash book opening balance.
- Never commit, deploy or change code during a run. Report what fails.
- Invoice and bill numbers, names and amounts you create go in a list as you go; cleanup works from that list.

## Pane setup (repeat after every reload)
```js
window.__set=(e,v)=>{const p=e.tagName==='SELECT'?HTMLSelectElement.prototype:e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,v);e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}))};
window.__alerts=[];window.alert=(m)=>window.__alerts.push(m);window.confirm=()=>true;
// "Save & Print" prints automatically, which freezes the pane. Block it first.
Object.defineProperty(HTMLIFrameElement.prototype,'contentWindow',{configurable:true,get(){return {focus(){},print(){window.__printBlocked=true}}}});
```
Read a print preview with `document.querySelector('iframe').contentDocument.body.innerText`. Keep each `javascript_exec` short (a few seconds): a hidden pane runs timers slowly, and a call that times out keeps running and collides with the next one. After a save, wait and re-read once before calling it a failure.

Learned on the first run (all six passed):
- On the registration form, untick **Send Welcome SMS** and the WhatsApp consent box (both start ticked), and the phone can stay blank.
- After registering, Patient Portal reopens the registration form; press its **Cancel** to get the list back.
- Delete Patient's confirmation does not name the patient. Search `ZZ Accounts` first and check the one remaining row is your MRD number before confirming.

## Baseline
Open **Financials** → This Month, and note Total Revenue, Total Expenses, Net Profit. Note the number of items shown in Inventory.

## Scenarios

### 1. Registration fee is charged
Patient Portal → Register New Patient: `ZZ Accounts`, OP, registration fee `10`. Then **Generate Registration Invoice** → Save & Print.
Pass: TOTAL ₹10 (not ₹0), Received ₹10, Balance Due ₹0; Invoices list shows ₹10, **Paid**.

### 2. Part payment, then Receive
New Invoice → Patient Invoice → ZZ Accounts. Lab Test Charges `100`, Amount received now `40`, Save & Print.
Pass: **Part paid**, Due ₹60, and it appears with "Only invoices with a balance due" ticked.
Then **Receive** `61` → refused ("cannot be more than ₹60"). Receive `60` → **Paid**, no due.

### 3. Advance is offered and used
Patient Advances → Receive advance → ZZ Accounts, `50`, Cash.
New invoice for the same patient, Lab Test Charges `30`, amount received blank.
Pass: "Use this patient's advance of ₹50" shown and ticked; saved invoice is **Paid** with payment mode **Advance**; the advance shows Used ₹30, Balance ₹20.

### 4. Cancel a medicine bill, stock returns
Inventory → Add Medicine: `ZZ Test Oil`, stock `10`, purchase price `1`, MRP `5`.
New Invoice → Medicine Sale: that medicine, quantity `1`, Save & Print. Pass: stock 9.
Invoices → Medicine Bills → **Cancel bill** on that bill only, reason `ZZ test`.
Pass: **Cancelled** with the reason shown, stock back to 10, bill not in "Total due".

### 5. Credit expense paid from To Pay
Expenses → Add Expense: category Other, amount `1`, mode **Credit (pay later)**, vendor `ZZ Supplier`.
Pass: listed in **To Pay** with Due ₹1; Cash & Bank Book does not show it as a payment yet.
Pay ₹1 by Cash. Pass: gone from To Pay; Expenses shows Paid; Cash & Bank Book shows ₹1 cash out today (only if the book has been set up and started by today).
Then Expenses → **Payments** on that row → **Reverse**, reason `ZZ test`.
Pass: the payment shows struck through with the reason; the bill is due ₹1 again and back in To Pay; the ₹1 is gone from the Cash & Bank Book.
(Run scenario 6 now, while this expense still counts.)

### 6. Financials and P&L Statement agree
Compare both for the same dates. This Month / Month works if both start dates (shown in the blue banner) are on or before the 1st; otherwise use Custom on both, from the later start date to today.
- Financials Total Revenue = P&L Total Revenue
- Financials Total Expenses = P&L Medicine Purchase **+** P&L Total Expenses
- Financials Net Profit = P&L Net Profit

## Cleanup (always, even after a failure), in this order
1. Cancel any ZZ medicine bill not yet cancelled.
2. Invoices → **Cancel** every ZZ invoice (reason `ZZ test`). A refund mode of Cash is fine.
3. Patient Advances → Cancel the ZZ advance (possible only once the invoice that used it is cancelled).
4. Expenses → **Cancel** the ZZ expense (reverse its payment first if scenario 5 stopped halfway).
5. Inventory → expand ZZ Test Oil → Delete. Patient Portal → Delete Patient for ZZ Accounts.
6. Financials → This Month again. Pass: Revenue, Total Expenses and the Inventory item count all equal the baseline.

## Report
A table of scenario → pass/fail, with what was seen against what was expected for each failure; the list of records left behind (with numbers); anything skipped, salary included.
