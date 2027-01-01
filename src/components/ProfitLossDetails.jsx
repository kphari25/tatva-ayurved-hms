import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { profitLossDetails } from '../lib/profitLossDetails';

const rupees = (n) => `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// The breakdown of one Profit & Loss total. Each group opens to its entries.
const ProfitLossDetails = ({ kind, lines, period, onClose }) => {
  const details = useMemo(() => profitLossDetails(kind, lines), [kind, lines]);
  const [open, setOpen] = useState({});

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={`${details.title} details`} onClick={e => e.stopPropagation()}
        className="bg-white text-gray-900 rounded-xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b">
          <div>
            <h2 className="text-xl font-bold">{details.title}: {rupees(details.total)}</h2>
            <p className="text-xs text-gray-500">{period}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded hover:bg-gray-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-4 space-y-5">
          {details.steps.length > 0 && (
            <div className="bg-gray-50 rounded-lg p-4 text-sm space-y-1">
              {details.steps.map(([label, amount]) => (
                <div key={label} className="flex justify-between"><span>{label}</span><span className="font-semibold">{rupees(amount)}</span></div>
              ))}
              <div className="flex justify-between border-t pt-1 font-bold"><span>{details.title}</span><span>{rupees(details.total)}</span></div>
            </div>
          )}

          {details.sections.map(section => (
            <div key={section.title}>
              <div className="flex justify-between font-bold border-b pb-1 mb-1">
                <span>{section.title}</span><span>{rupees(section.total)}</span>
              </div>
              {section.groups.length === 0 && <p className="text-sm text-gray-500 py-2">No entries in this period</p>}
              {section.groups.map(group => {
                const key = `${section.title}|${group.name}`;
                return (
                  <div key={key} className="border-b border-gray-100">
                    <button type="button" aria-expanded={!!open[key]} onClick={() => setOpen(o => ({ ...o, [key]: !o[key] }))}
                      className="w-full flex items-center justify-between py-2 text-sm hover:bg-gray-50">
                      <span className="flex items-center gap-1">
                        {open[key] ? <ChevronDown className="w-4 h-4 text-gray-500" /> : <ChevronRight className="w-4 h-4 text-gray-500" />}
                        {group.name} <span className="text-gray-400">({group.rows.length})</span>
                      </span>
                      <span className="font-semibold">{rupees(group.total)}</span>
                    </button>
                    {open[key] && (
                      <table className="w-full text-xs mb-2 bg-gray-50">
                        <tbody>
                          {group.rows.map((row, i) => (
                            <tr key={i} className="border-t border-gray-200 align-top">
                              <td className="py-1 px-2 whitespace-nowrap">{row.date}</td>
                              <td className="py-1 px-2 w-full break-words">{row.text || '—'}</td>
                              <td className="py-1 px-2 text-right font-medium whitespace-nowrap">{rupees(row.amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ProfitLossDetails;
