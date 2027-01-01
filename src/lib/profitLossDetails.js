// The records behind the Profit & Loss totals, grouped for display. Built from
// the same lines the totals are added up from (lib/accounts.js), so a breakdown
// always adds up to its figure.
import { categoryLabel } from './expenses';
import { formatDateOnly } from './formatDate';

const INCOME = { op: 'OP Invoices', ip: 'IP Invoices', medicine: 'Medicine Sales' };

const describe = ({ source, record }) => {
  if (source === 'invoice') return [record.invoice_number, record.patient_name];
  if (source === 'sale') return [record.bill_number, record.customer_name];
  if (source === 'purchase') return [record.item, record.batch && `Batch ${record.batch}`, `${record.qty} × ₹${record.price}`];
  if (source === 'mess') return [(record.items || []).map(i => `${i.name} (${i.quantity} ${i.unit})`).join(', ')];
  return [record.description, record.created_by_name || record.created_by];
};

const groupName = ({ group, category }) => {
  if (group === 'income') return INCOME[category];
  if (group === 'cost') return 'Medicine Purchase';
  return category === 'mess' ? 'Mess Expense' : categoryLabel(category);
};

const section = (title, lines) => {
  const groups = new Map();
  [...lines].sort((a, b) => b.date.localeCompare(a.date)).forEach(line => {
    const name = groupName(line);
    if (!groups.has(name)) groups.set(name, { name, total: 0, rows: [] });
    const g = groups.get(name);
    g.total += line.amount;
    g.rows.push({ date: formatDateOnly(line.date), text: describe(line).filter(Boolean).join(' · '), amount: line.amount });
  });
  return {
    title,
    total: lines.reduce((s, l) => s + l.amount, 0),
    groups: [...groups.values()].sort((a, b) => b.total - a.total),
  };
};

// kind: 'revenue' | 'gross' | 'expenses' | 'net'
export const profitLossDetails = (kind, lines = []) => {
  const of = (group) => lines.filter(l => l.group === group);
  const revenue = section('Revenue', of('income'));
  const cost = section('Cost of Goods Sold', of('cost'));
  const expenses = section('Operating Expenses', of('expense'));
  const gross = revenue.total - cost.total;

  if (kind === 'revenue') return { title: 'Total Revenue', total: revenue.total, sections: [revenue], steps: [] };
  if (kind === 'expenses') return { title: 'Total Expenses', total: expenses.total, sections: [expenses], steps: [] };
  const grossSteps = [['Revenue', revenue.total], ['Less: Cost of Goods Sold', -cost.total]];
  if (kind === 'gross') return { title: 'Gross Profit', total: gross, sections: [revenue, cost], steps: grossSteps };
  return {
    title: 'Net Profit',
    total: gross - expenses.total,
    sections: [revenue, cost, expenses],
    steps: [...grossSteps, ['Less: Operating Expenses', -expenses.total]],
  };
};
