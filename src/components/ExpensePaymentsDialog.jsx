// The payments made against one credit expense. A payment entered by mistake is
// reversed: it stays listed with the reason, and the amount becomes due again.
import React, { useState } from 'react';
import { X } from 'lucide-react';
import { formatDateOnly } from '../lib/formatDate';
import { expenseDue, formatRupees, isReversed } from '../lib/payments';
import { canCancelRecords, categoryLabel, getCurrentUser, paymentModeLabel } from '../lib/expenses';
import { reverseExpensePayment } from '../lib/billing';
import { CancelDialog } from './MoneyDialogs';

const ExpensePaymentsDialog = ({ expense, onClose }) => {
  const canReverse = canCancelRecords(getCurrentUser());
  const [reversing, setReversing] = useState(null);

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white text-gray-900 rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto text-left">
        <div className="bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
          <h2 className="text-lg font-bold">Payments made</h2>
          <button onClick={() => onClose(false)} aria-label="Close" className="p-1 rounded hover:bg-teal-700"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6">
          <p className="text-sm text-gray-600 mb-3">
            {expense.vendor || categoryLabel(expense.category)} · bill {formatRupees(expense.amount)} dated {formatDateOnly(expense.date)} · due {formatRupees(expenseDue(expense))}
          </p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-600 border-b">
                <th className="py-2 pr-3">Date paid</th>
                <th className="py-2 pr-3">Mode</th>
                <th className="py-2 pr-3 text-right">Amount</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody>
              {(expense.payments || []).map(p => (
                <tr key={p.id} className={`border-b last:border-0 align-top ${isReversed(p) ? 'text-gray-400' : ''}`}>
                  <td className="py-2 pr-3 whitespace-nowrap">{formatDateOnly(p.date)}</td>
                  <td className="py-2 pr-3">
                    {paymentModeLabel(p.mode)}
                    {p.note && <div className="text-xs text-gray-500">{p.note}</div>}
                    {isReversed(p) && <div className="text-xs">Reversed: {p.reverse_reason} ({p.reversed_by})</div>}
                  </td>
                  <td className={`py-2 pr-3 text-right font-semibold ${isReversed(p) ? 'line-through' : ''}`}>{formatRupees(p.amount)}</td>
                  <td className="py-2 text-right">
                    {canReverse && !isReversed(p) && (
                      <button onClick={() => setReversing(p)} className="px-3 py-1 border border-red-300 text-red-700 rounded-lg hover:bg-red-50">Reverse</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!canReverse && <p className="mt-3 text-xs text-gray-500">Only an admin or the accountant can reverse a payment.</p>}
        </div>
      </div>
      {reversing && (
        <CancelDialog
          title="Reverse payment"
          summary={`${formatRupees(reversing.amount)} paid by ${paymentModeLabel(reversing.mode)} on ${formatDateOnly(reversing.date)}`}
          explanation="Use this only for a payment entered by mistake. The amount becomes due again and the payment is removed from the Cash & Bank Book. This cannot be undone."
          submitLabel="Reverse payment"
          onSave={(details) => reverseExpensePayment(expense.id, reversing.id, details)}
          onClose={(saved) => { setReversing(null); if (saved) onClose(true); }}
        />
      )}
    </div>
  );
};

export default ExpensePaymentsDialog;
