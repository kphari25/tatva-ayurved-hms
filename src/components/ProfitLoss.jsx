import React, { useState, useEffect, useMemo } from 'react';
import { IndianRupee, TrendingUp, TrendingDown, Calendar, Download, RefreshCw, ChevronDown, ChevronRight } from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { EXPENSE_CATEGORIES, categoryLabel, paymentModeLabel } from '../lib/expenses';
import { profitLossLines, linesBetween, profitLossTotals, dayKey } from '../lib/accounts';
import { live } from '../lib/payments';
import { formatDateOnly } from '../lib/formatDate';
import { BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import * as XLSX from 'xlsx';
import { getPLStartDate, setPLStartDate } from '../lib/appSettings';
import { saleQtyLabel } from '../lib/saleQty';
import ProfitLossDetails from './ProfitLossDetails';

// Categories added after the statement's fixed lines; each gets a line of its own.
const EXTRA_COLORS = ['#0ea5e9', '#65a30d', '#8b5cf6', '#d946ef', '#0891b2', '#b45309', '#64748b', '#be123c', '#0f766e', '#a16207', '#4f46e5', '#db2777', '#475569'];

const ProfitLoss = ({ isAdmin = false }) => {
  const [loading, setLoading] = useState(true);
  // P&L "books start" date (YYYY-MM-DD, '' = no cut-off); undefined until loaded.
  const [plStartDate, setPlStartDateState] = useState(undefined);
  const [startDateDraft, setStartDateDraft] = useState('');
  const [savingStartDate, setSavingStartDate] = useState(false);
  const [dateFilter, setDateFilter] = useState('month'); // today, week, month, year, custom
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [expandedDay, setExpandedDay] = useState(null);
  const [detail, setDetail] = useState(null); // which total's breakdown is open

  const [plData, setPLData] = useState({
    // Revenue
    patientRevenue: 0,
    medicineRevenue: 0,
    totalRevenue: 0,

    // Cost of Goods Sold (Medicine Purchase)
    medicinePurchaseCost: 0,

    // Gross Profit
    grossProfit: 0,
    grossProfitMargin: 0,

    // Expenses
    messExpense: 0,
    salaryExpense: 0,
    electricityExpense: 0,
    rentExpense: 0,
    maintenanceExpense: 0,
    marketingExpense: 0,
    utilitiesExpense: 0,
    suppliesExpense: 0,
    equipmentExpense: 0,
    groceryExpense: 0,
    extraExpenses: [],
    miscExpense: 0,
    otherExpense: 0,
    totalExpenses: 0,

    // Net Profit
    netProfit: 0,
    netProfitMargin: 0,

    // Detailed breakdowns (for on-screen charts)
    revenueBreakdown: [],
    expenseBreakdown: [],

    // Raw line items for this period, kept for the Excel export
    invoiceLines: [],
    medicineSaleLines: [],
    expenseLines: [],
    messExpenseLines: [],
    inventoryLines: [],
    // One entry per expense counted in Operating Expenses (for the daily view)
    expenseEntries: [],
    // The period's money lines and its dates, for the totals' breakdowns
    lines: [],
    period: '',
  });

  useEffect(() => {
    getPLStartDate().then(d => { setPlStartDateState(d); setStartDateDraft(d); });
  }, []);

  useEffect(() => {
    if (plStartDate === undefined) return; // wait for the start date to load
    loadPLData();
  }, [dateFilter, customStartDate, customEndDate, plStartDate]);

  const saveStartDate = async (value) => {
    try {
      setSavingStartDate(true);
      await setPLStartDate(value);
      setPlStartDateState(value);
      setStartDateDraft(value);
    } catch (error) {
      console.error('Error saving P&L start date:', error);
      alert('Could not save the start date: ' + error.message);
    } finally {
      setSavingStartDate(false);
    }
  };

  const getDateRange = () => {
    const now = new Date();
    let startDate, endDate;

    switch (dateFilter) {
      case 'today':
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
        break;
      case 'week':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        endDate = now;
        break;
      case 'month':
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        endDate = now;
        break;
      case 'year':
        startDate = new Date(now.getFullYear(), 0, 1);
        endDate = now;
        break;
      case 'custom':
        startDate = customStartDate ? new Date(customStartDate) : new Date(now.getFullYear(), now.getMonth(), 1);
        endDate = customEndDate ? new Date(customEndDate) : now;
        break;
      default:
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        endDate = now;
    }

    // Entries dated before the P&L start date are left out (not deleted). Compared
    // as UTC midnight, the same way the stored YYYY-MM-DD dates are parsed.
    if (plStartDate) {
      const floor = new Date(plStartDate);
      if (!isNaN(floor) && startDate < floor) startDate = floor;
    }

    return { startDate, endDate };
  };

  const loadPLData = async () => {
    try {
      setLoading(true);
      const { startDate, endDate } = getDateRange();
      const from = dateFilter === 'custom' && customStartDate ? customStartDate : dayKey(startDate);
      const to = dateFilter === 'custom' && customEndDate ? customEndDate : dayKey(endDate);

      // Load all data sources
      const [invoices, inventory, messExpenses, expenses, medicineSales, internalUse, usage] = (await Promise.all([
        getDocs(collection(db, 'invoices')),
        getDocs(collection(db, 'inventory')),
        getDocs(collection(db, 'mess_expenses')),
        getDocs(collection(db, 'expenses')),
        getDocs(collection(db, 'medicine_sales')),
        getDocs(collection(db, 'internal_use_bills')),
        getDocs(collection(db, 'inventory_usage')),
      ])).map(snap => snap.docs.map(d => ({ ...d.data(), id: d.id })));

      // The figures come from the same calculation as the Financials page
      // (lib/accounts.js); the lines below are only for the Excel export and
      // the daily view.
      const lines = linesBetween(
        profitLossLines({ invoices, inventory, messExpenses, expenses, medicineSales, internalUse, usage }, plStartDate),
        from, to,
      );
      const totals = profitLossTotals(lines);
      const recordsOf = (source) => lines.filter(l => l.source === source).map(l => l.record);

      const patientRevenue = totals.income.op + totals.income.ip;
      const medicineRevenue = totals.income.medicine;
      const medicinePurchaseCost = totals.cost;

      const invoiceLines = recordsOf('invoice').map(invoice => ({
        Date: invoice.invoice_date || invoice.created_at,
        Type: invoice.invoice_type || '',
        Patient: invoice.patient_name || '',
        'Patient No': invoice.patient_number || invoice.mrd_number || '',
        'Treatment Charges': parseFloat(invoice.treatment_charges) || 0,
        'Room Rent (per day)': parseFloat(invoice.room_rent) || 0,
        Days: parseFloat(invoice.days) || 0,
        'Registration Fee': parseFloat(invoice.registration_fee) || 0,
        'Lab Charges': parseFloat(invoice.lab_test_charges) || 0,
        'Doctor Fees': parseFloat(invoice.doctor_fees) || 0,
        'Nursing Fees': parseFloat(invoice.nursing_fees) || 0,
        'Laundry Charges': parseFloat(invoice.laundry_charges) || 0,
        GST: parseFloat(invoice.gst_amount) || 0,
        Discount: parseFloat(invoice.discount) || 0,
        'Total Amount': parseFloat(invoice.total_amount) || 0,
        'Payment Mode': invoice.payment_mode || '',
      }));

      const medicineSaleLines = recordsOf('sale').map(sale => ({
        Date: sale.sale_date || sale.created_at,
        'Bill No': sale.bill_number || '',
        Customer: sale.customer_name || '',
        Items: (sale.items || []).map(it => `${it.name} x${saleQtyLabel(it)}`).join(', '),
        Subtotal: parseFloat(sale.subtotal) || 0,
        GST: parseFloat(sale.gst_amount) || 0,
        Discount: parseFloat(sale.discount) || 0,
        'Total Amount': parseFloat(sale.total_amount) || 0,
        'Payment Mode': sale.payment_mode || '',
      }));

      const inventoryLines = lines.filter(l => l.source === 'purchase').map(({ date, record }) => ({
        Item: record.item,
        Batch: record.batch,
        'Purchase Date': date,
        Qty: record.qty,
        'Purchase Price': record.price,
        'Purchase Value': record.value,
      }));

      const itemsText = (e) => (e.items || []).map(it => `${it.name} (${it.quantity} ${it.unit})`).join(', ');
      const messExpenseLines = recordsOf('mess').map(e => ({
        Date: e.date,
        Items: itemsText(e),
        'Total Amount': parseFloat(e.total_amount) || 0,
      }));

      const expenseEntries = lines.filter(l => l.group === 'expense').map(({ date, source, amount, record }) => ({
        date,
        category: source === 'mess' ? 'Mess' : categoryLabel(record.category),
        description: source === 'mess' ? itemsText(record) : record.description || '',
        paymentMode: source === 'mess' ? '' : paymentModeLabel(record.payment_mode),
        amount,
        addedBy: record.created_by_name || record.created_by || '',
        source: source === 'mess' ? 'Mess Expense tracker' : 'Expenses',
      }));

      // Every expense record of the period, medicine purchases included.
      const expenseLines = linesBetween(
        live(expenses).map(e => ({ ...e, date: dayKey(e.date || e.created_at) }))
          .filter(e => e.date && (!plStartDate || e.date >= plStartDate)),
        from, to,
      ).map(e => ({
        Date: e.date,
        Category: e.category || '',
        Amount: parseFloat(e.amount) || 0,
        Description: e.description || '',
        'Payment Mode': e.payment_mode || '',
      }));

      const NAMED = ['mess', 'salary', 'electricity', 'utilities', 'rent', 'maintenance', 'marketing', 'supplies', 'equipment', 'grocery', 'misc', 'other'];
      const by = totals.byCategory;
      const messExpense = by.mess || 0;
      const salaryExpense = by.salary || 0;
      const electricityExpense = by.electricity || 0;
      const utilitiesExpense = by.utilities || 0;
      const rentExpense = by.rent || 0;
      const maintenanceExpense = by.maintenance || 0;
      const marketingExpense = by.marketing || 0;
      const suppliesExpense = by.supplies || 0;
      const equipmentExpense = by.equipment || 0;
      const groceryExpense = by.grocery || 0;
      const otherExpense = by.other || 0;
      const extraCategories = EXPENSE_CATEGORIES.filter(c => !NAMED.includes(c.value) && c.value !== 'medicine_purchase');
      const extraExpenses = extraCategories
        .map((c, i) => ({ name: c.label, value: by[c.value] || 0, color: EXTRA_COLORS[i % EXTRA_COLORS.length] }))
        .filter(item => item.value !== 0);
      const ownLine = [...NAMED, ...extraCategories.map(c => c.value)];
      // Anything without a line of its own is shown under Miscellaneous.
      const miscExpense = (by.misc || 0)
        + Object.entries(by).filter(([c]) => !ownLine.includes(c)).reduce((s, [, v]) => s + v, 0);

      // Calculate totals
      const totalRevenue = totals.totalIncome;
      const grossProfit = totals.grossProfit;
      const grossProfitMargin = totalRevenue > 0 ? (grossProfit / totalRevenue * 100) : 0;
      const totalExpenses = totals.totalExpenses;
      const netProfit = totals.netProfit;
      const netProfitMargin = totalRevenue > 0 ? (netProfit / totalRevenue * 100) : 0;

      // Prepare breakdown data for charts
      const revenueBreakdown = [
        { name: 'Patient Invoices', value: patientRevenue, color: '#3b82f6' },
        { name: 'Medicine Sales', value: medicineRevenue, color: '#10b981' },
      ].filter(item => item.value > 0);

      const expenseBreakdown = [
        { name: 'Medicine Purchase', value: medicinePurchaseCost, color: '#ef4444' },
        { name: 'Mess Expense', value: messExpense, color: '#f59e0b' },
        { name: 'Salaries', value: salaryExpense, color: '#ec4899' },
        { name: 'Electricity', value: electricityExpense, color: '#14b8a6' },
        { name: 'Rent', value: rentExpense, color: '#6366f1' },
        { name: 'Maintenance', value: maintenanceExpense, color: '#f97316' },
        { name: 'Marketing', value: marketingExpense, color: '#06b6d4' },
        { name: 'Grocery', value: groceryExpense, color: '#22c55e' },
        ...extraExpenses,
        { name: 'Miscellaneous', value: miscExpense, color: '#84cc16' }
      ].filter(item => item.value > 0);

      setPLData({
        patientRevenue,
        medicineRevenue,
        totalRevenue,
        medicinePurchaseCost,
        grossProfit,
        grossProfitMargin,
        messExpense,
        salaryExpense,
        electricityExpense,
        rentExpense,
        maintenanceExpense,
        marketingExpense,
        utilitiesExpense,
        suppliesExpense,
        equipmentExpense,
        groceryExpense,
        extraExpenses,
        miscExpense,
        otherExpense,
        totalExpenses,
        netProfit,
        netProfitMargin,
        revenueBreakdown,
        expenseBreakdown,
        invoiceLines,
        medicineSaleLines,
        expenseLines,
        messExpenseLines,
        inventoryLines,
        expenseEntries,
        lines,
        period: `${formatDateOnly(from)} to ${formatDateOnly(to)}`,
      });

      console.log('✅ P&L data loaded');

    } catch (error) {
      console.error('Error loading P&L data:', error);
      alert('Failed to load P&L data: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleExport = () => {
    const summaryData = [
      { Category: 'REVENUE', Description: '', Amount: '' },
      { Category: '', Description: 'Patient Invoices (OP/IP)', Amount: plData.patientRevenue },
      { Category: '', Description: 'Medicine Sales', Amount: plData.medicineRevenue },
      { Category: '', Description: 'Total Revenue', Amount: plData.totalRevenue },
      { Category: '', Description: '', Amount: '' },
      { Category: 'COST OF GOODS SOLD', Description: '', Amount: '' },
      { Category: '', Description: 'Medicine Purchase (purchased in period)', Amount: plData.medicinePurchaseCost },
      { Category: '', Description: '', Amount: '' },
      { Category: 'GROSS PROFIT', Description: '', Amount: plData.grossProfit },
      { Category: '', Description: `Gross Margin: ${plData.grossProfitMargin.toFixed(1)}%`, Amount: '' },
      { Category: '', Description: '', Amount: '' },
      { Category: 'OPERATING EXPENSES', Description: '', Amount: '' },
      { Category: '', Description: 'Mess Expense', Amount: plData.messExpense },
      { Category: '', Description: 'Salaries', Amount: plData.salaryExpense },
      { Category: '', Description: 'Electricity', Amount: plData.electricityExpense },
      { Category: '', Description: 'Utilities', Amount: plData.utilitiesExpense },
      { Category: '', Description: 'Rent', Amount: plData.rentExpense },
      { Category: '', Description: 'Maintenance', Amount: plData.maintenanceExpense },
      { Category: '', Description: 'Supplies', Amount: plData.suppliesExpense },
      { Category: '', Description: 'Equipment', Amount: plData.equipmentExpense },
      { Category: '', Description: 'Grocery', Amount: plData.groceryExpense },
      { Category: '', Description: 'Marketing', Amount: plData.marketingExpense },
      ...plData.extraExpenses.map(e => ({ Category: '', Description: e.name, Amount: e.value })),
      { Category: '', Description: 'Miscellaneous', Amount: plData.miscExpense },
      { Category: '', Description: 'Other', Amount: plData.otherExpense },
      { Category: '', Description: 'Total Expenses', Amount: plData.totalExpenses },
      { Category: '', Description: '', Amount: '' },
      { Category: 'NET PROFIT', Description: '', Amount: plData.netProfit },
      { Category: '', Description: `Net Margin: ${plData.netProfitMargin.toFixed(1)}%`, Amount: '' }
    ];

    const sheet = (rows, emptyLabel) =>
      XLSX.utils.json_to_sheet(rows.length ? rows : [{ Note: emptyLabel }]);

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryData), 'Summary');
    XLSX.utils.book_append_sheet(wb, sheet(plData.invoiceLines, 'No patient invoices in this period'), 'Patient Invoices');
    XLSX.utils.book_append_sheet(wb, sheet(plData.medicineSaleLines, 'No medicine sales in this period'), 'Medicine Sales');
    XLSX.utils.book_append_sheet(wb, sheet(
      [...plData.expenseEntries]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(e => ({
          Date: e.date,
          Category: e.category,
          Description: e.description,
          'Payment Mode': e.paymentMode,
          Amount: e.amount,
          'Added By': e.addedBy,
          Source: e.source,
        })),
      'No expenses in this period'
    ), 'Daily Expenses');
    XLSX.utils.book_append_sheet(wb, sheet(plData.expenseLines, 'No expenses in this period'), 'Expenses');
    XLSX.utils.book_append_sheet(wb, sheet(plData.messExpenseLines, 'No mess expenses in this period'), 'Mess Expenses');
    XLSX.utils.book_append_sheet(wb, sheet(plData.inventoryLines, 'No medicine purchases in this period'), 'Medicine Purchases (COGS)');
    XLSX.writeFile(wb, `PL_Statement_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  // Operating expenses grouped by day, newest first (medicine purchases are
  // in COGS, so they're not here — the days add up to Total Expenses).
  const dailyExpenses = useMemo(() => {
    const byDay = new Map();
    plData.expenseEntries.forEach(e => {
      if (!byDay.has(e.date)) byDay.set(e.date, { date: e.date, total: 0, entries: [] });
      const day = byDay.get(e.date);
      day.total += e.amount;
      day.entries.push(e);
    });
    return [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [plData.expenseEntries]);

  const StatCard = ({ title, value, icon: Icon, color, subtitle, trend, onClick }) => (
    <button type="button" onClick={onClick} title={`Show ${title} details`}
      className="text-left bg-white rounded-xl shadow-md p-6 border-l-4 cursor-pointer hover:shadow-lg focus:outline-none focus:ring-2 focus:ring-green-500" style={{ borderColor: color }}>
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-medium text-gray-600">{title}</p>
        <div className="w-12 h-12 rounded-full flex items-center justify-center" style={{ backgroundColor: `${color}20` }}>
          <Icon className="w-6 h-6" style={{ color }} />
        </div>
      </div>
      <p className="text-3xl font-bold text-gray-900">{value}</p>
      {subtitle && <p className="text-xs text-gray-500 mt-1">{subtitle}</p>}
      {trend !== undefined && (
        <div className={`mt-2 flex items-center gap-1 text-xs ${trend >= 0 ? 'text-green-600' : 'text-red-600'}`}>
          {trend >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
          <span>{Math.abs(trend).toFixed(1)}%</span>
        </div>
      )}
      <p className="text-xs text-blue-600 mt-2">View details</p>
    </button>
  );

  const COLORS = ['#3b82f6', '#10b981', '#8b5cf6', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#6366f1'];

  return (
    <div className="p-6 bg-gray-50 min-h-screen">
      {/* Header */}
      <div className="mb-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <IndianRupee className="w-8 h-8 text-green-600" />
            <div>
              <h1 className="text-3xl font-bold text-gray-800">Profit & Loss Statement</h1>
              <p className="text-gray-600 text-sm">Real-time financial performance overview</p>
            </div>
          </div>
          <div className="flex gap-3">
            <button
              onClick={loadPLData}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2"
            >
              <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={handleExport}
              className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 flex items-center gap-2"
            >
              <Download className="w-5 h-5" />
              Export
            </button>
          </div>
        </div>
      </div>

      {/* P&L start date — books start from this date; earlier entries are not deleted */}
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 mb-6 flex flex-wrap items-center gap-3 text-sm text-blue-900">
        <Calendar className="w-5 h-5 text-blue-600 shrink-0" />
        <span className="flex-1 min-w-[16rem]">
          {plStartDate
            ? <>Profit &amp; Loss counts invoices, medicine sales and expenses from <strong>{new Date(plStartDate + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</strong> onwards. Earlier entries are not deleted — they are only left out of this page.</>
            : <>Profit &amp; Loss is counting <strong>all dates</strong> (no start date set).</>}
        </span>
        {isAdmin ? (
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={startDateDraft}
            onChange={(e) => setStartDateDraft(e.target.value)}
            className="px-3 py-1.5 border border-blue-300 rounded-lg bg-white text-gray-800"
          />
          <button
            onClick={() => saveStartDate(startDateDraft)}
            disabled={savingStartDate || startDateDraft === plStartDate}
            className="px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            Save start date
          </button>
          {plStartDate && (
            <button
              onClick={() => saveStartDate('')}
              disabled={savingStartDate}
              className="px-3 py-1.5 border border-blue-300 text-blue-800 rounded-lg hover:bg-blue-100 disabled:opacity-50"
            >
              Show all dates
            </button>
          )}
        </div>
        ) : (
          <span className="text-xs text-blue-700">Only an admin can change this date.</span>
        )}
      </div>

      {/* Date Filter */}
      <div className="bg-white rounded-xl shadow-md p-4 mb-6">
        <div className="flex items-center gap-4">
          <Calendar className="w-5 h-5 text-gray-400" />
          <div className="flex gap-2">
            {['today', 'week', 'month', 'year', 'custom'].map(filter => (
              <button
                key={filter}
                onClick={() => setDateFilter(filter)}
                className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                  dateFilter === filter
                    ? 'bg-green-600 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {filter.charAt(0).toUpperCase() + filter.slice(1)}
              </button>
            ))}
          </div>
          {dateFilter === 'custom' && (
            <div className="flex gap-2 ml-4">
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="px-3 py-2 border border-gray-300 rounded-lg"
              />
              <span className="self-center">to</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="px-3 py-2 border border-gray-300 rounded-lg"
              />
            </div>
          )}
        </div>
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-6">
        <StatCard
          title="Total Revenue"
          onClick={() => setDetail('revenue')}
          value={`₹${plData.totalRevenue.toLocaleString()}`}
          icon={IndianRupee}
          color="#10b981"
          subtitle="All income sources"
        />
        <StatCard
          title="Gross Profit"
          onClick={() => setDetail('gross')}
          value={`₹${plData.grossProfit.toLocaleString()}`}
          icon={TrendingUp}
          color="#3b82f6"
          subtitle={`${plData.grossProfitMargin.toFixed(1)}% margin`}
        />
        <StatCard
          title="Total Expenses"
          onClick={() => setDetail('expenses')}
          value={`₹${plData.totalExpenses.toLocaleString()}`}
          icon={TrendingDown}
          color="#ef4444"
          subtitle="Operating costs"
        />
        <StatCard
          title="Net Profit"
          onClick={() => setDetail('net')}
          value={`₹${plData.netProfit.toLocaleString()}`}
          icon={IndianRupee}
          color={plData.netProfit >= 0 ? '#10b981' : '#ef4444'}
          subtitle={`${plData.netProfitMargin.toFixed(1)}% margin`}
        />
      </div>

      {detail && (
        <ProfitLossDetails kind={detail} lines={plData.lines} period={plData.period} onClose={() => setDetail(null)} />
      )}

      {/* Main P&L Statement */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        {/* P&L Table */}
        <div className="lg:col-span-2 bg-white rounded-xl shadow-md overflow-hidden">
          <div className="bg-gradient-to-r from-green-600 to-green-700 px-6 py-4">
            <h2 className="text-xl font-bold text-white">Statement Details</h2>
          </div>
          <div className="p-6">
            {/* Revenue Section */}
            <div className="mb-6">
              <h3 className="font-bold text-gray-800 mb-3 text-lg border-b pb-2">REVENUE</h3>
              <div className="space-y-2">
                <div className="flex justify-between">
                  <span className="text-gray-700">Patient Invoices (OP/IP)</span>
                  <span className="font-semibold text-gray-900">₹{plData.patientRevenue.toLocaleString()}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-700">Medicine Sales</span>
                  <span className="font-semibold text-gray-900">₹{plData.medicineRevenue.toLocaleString()}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-gray-200">
                  <span className="font-bold text-gray-900">Total Revenue</span>
                  <span className="font-bold text-green-600 text-lg">₹{plData.totalRevenue.toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* COGS Section */}
            <div className="mb-6">
              <h3 className="font-bold text-gray-800 mb-3 text-lg border-b pb-2">COST OF GOODS SOLD</h3>
              <div className="space-y-2">
                <div className="flex justify-between">
                  <span className="text-gray-700">Medicine Purchase</span>
                  <span className="font-semibold text-gray-900">₹{plData.medicinePurchaseCost.toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* Gross Profit */}
            <div className="mb-6 p-4 bg-blue-50 rounded-lg">
              <div className="flex justify-between items-center">
                <div>
                  <span className="font-bold text-gray-900 text-lg">GROSS PROFIT</span>
                  <p className="text-xs text-gray-600 mt-1">Margin: {plData.grossProfitMargin.toFixed(1)}%</p>
                </div>
                <span className="font-bold text-blue-600 text-2xl">₹{plData.grossProfit.toLocaleString()}</span>
              </div>
            </div>

            {/* Operating Expenses */}
            <div className="mb-6">
              <h3 className="font-bold text-gray-800 mb-3 text-lg border-b pb-2">OPERATING EXPENSES</h3>
              <div className="space-y-2">
                {plData.messExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Mess Expense</span>
                    <span className="font-semibold text-gray-900">₹{plData.messExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.salaryExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Salaries</span>
                    <span className="font-semibold text-gray-900">₹{plData.salaryExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.electricityExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Electricity</span>
                    <span className="font-semibold text-gray-900">₹{plData.electricityExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.utilitiesExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Utilities</span>
                    <span className="font-semibold text-gray-900">₹{plData.utilitiesExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.rentExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Rent</span>
                    <span className="font-semibold text-gray-900">₹{plData.rentExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.maintenanceExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Maintenance</span>
                    <span className="font-semibold text-gray-900">₹{plData.maintenanceExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.suppliesExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Supplies</span>
                    <span className="font-semibold text-gray-900">₹{plData.suppliesExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.equipmentExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Equipment</span>
                    <span className="font-semibold text-gray-900">₹{plData.equipmentExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.groceryExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Grocery</span>
                    <span className="font-semibold text-gray-900">₹{plData.groceryExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.marketingExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Marketing</span>
                    <span className="font-semibold text-gray-900">₹{plData.marketingExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.extraExpenses.map(e => (
                  <div key={e.name} className="flex justify-between">
                    <span className="text-gray-700">{e.name}</span>
                    <span className="font-semibold text-gray-900">₹{e.value.toLocaleString()}</span>
                  </div>
                ))}
                {plData.miscExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Miscellaneous</span>
                    <span className="font-semibold text-gray-900">₹{plData.miscExpense.toLocaleString()}</span>
                  </div>
                )}
                {plData.otherExpense > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-700">Other</span>
                    <span className="font-semibold text-gray-900">₹{plData.otherExpense.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-gray-200">
                  <span className="font-bold text-gray-900">Total Expenses</span>
                  <span className="font-bold text-red-600 text-lg">₹{plData.totalExpenses.toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* Net Profit */}
            <div className={`p-4 rounded-lg ${plData.netProfit >= 0 ? 'bg-green-50' : 'bg-red-50'}`}>
              <div className="flex justify-between items-center">
                <div>
                  <span className="font-bold text-gray-900 text-xl">NET PROFIT</span>
                  <p className="text-xs text-gray-600 mt-1">Margin: {plData.netProfitMargin.toFixed(1)}%</p>
                </div>
                <span className={`font-bold text-3xl ${plData.netProfit >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                  ₹{plData.netProfit.toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Charts Column */}
        <div className="space-y-6">
          {/* Revenue Breakdown */}
          <div className="bg-white rounded-xl shadow-md p-6">
            <h3 className="font-bold text-gray-800 mb-4">Revenue Breakdown</h3>
            <ResponsiveContainer width="100%" height={250}>
              <PieChart>
                <Pie
                  data={plData.revenueBreakdown}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={({ name, percent }) => `${name}: ${(percent * 100).toFixed(0)}%`}
                  outerRadius={80}
                  fill="#8884d8"
                  dataKey="value"
                >
                  {plData.revenueBreakdown.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => `₹${value.toLocaleString()}`} />
              </PieChart>
            </ResponsiveContainer>
          </div>

          {/* Expense Breakdown */}
          <div className="bg-white rounded-xl shadow-md p-6">
            <h3 className="font-bold text-gray-800 mb-4">Expense Breakdown</h3>
            <ResponsiveContainer width="100%" height={250}>
              <PieChart>
                <Pie
                  data={plData.expenseBreakdown}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={({ name, percent }) => `${(percent * 100).toFixed(0)}%`}
                  outerRadius={80}
                  fill="#8884d8"
                  dataKey="value"
                >
                  {plData.expenseBreakdown.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => `₹${value.toLocaleString()}`} />
              </PieChart>
            </ResponsiveContainer>
            <div className="mt-4 space-y-1">
              {plData.expenseBreakdown.map((item, index) => (
                <div key={index} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded" style={{ backgroundColor: item.color }}></div>
                    <span className="text-gray-700">{item.name}</span>
                  </div>
                  <span className="font-semibold">₹{item.value.toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Daily Expenses */}
      <div className="bg-white text-gray-900 rounded-xl shadow-md overflow-hidden mb-6">
        <div className="bg-gradient-to-r from-orange-500 to-orange-600 px-6 py-4 flex items-center justify-between">
          <h2 className="text-xl font-bold text-white">Daily Expenses</h2>
          <span className="text-orange-100 text-sm">{dailyExpenses.length} day{dailyExpenses.length === 1 ? '' : 's'} · {plData.expenseEntries.length} entr{plData.expenseEntries.length === 1 ? 'y' : 'ies'}</span>
        </div>
        <div className="p-6">
          {dailyExpenses.length === 0 ? (
            <p className="text-center text-gray-500 py-6">No operating expenses in this period</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-600 border-b">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Entries</th>
                  <th className="py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {dailyExpenses.map(day => {
                  const open = expandedDay === day.date;
                  return (
                    <React.Fragment key={day.date}>
                      <tr
                        onClick={() => setExpandedDay(open ? null : day.date)}
                        className="border-b cursor-pointer hover:bg-gray-50"
                      >
                        <td className="py-2 pr-3 font-medium">
                          <span className="inline-flex items-center gap-1">
                            {open ? <ChevronDown className="w-4 h-4 text-gray-500" /> : <ChevronRight className="w-4 h-4 text-gray-500" />}
                            {new Date(day.date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-gray-600">{day.entries.length}</td>
                        <td className="py-2 text-right font-semibold">₹{day.total.toLocaleString('en-IN')}</td>
                      </tr>
                      {open && (
                        <tr className="bg-gray-50">
                          <td colSpan={3} className="px-4 py-3">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="text-left text-gray-500">
                                  <th className="py-1 pr-3">Category</th>
                                  <th className="py-1 pr-3">Description</th>
                                  <th className="py-1 pr-3">Mode</th>
                                  <th className="py-1 pr-3">Added by</th>
                                  <th className="py-1 text-right">Amount</th>
                                </tr>
                              </thead>
                              <tbody>
                                {day.entries.map((e, i) => (
                                  <tr key={i} className="border-t border-gray-200 align-top">
                                    <td className="py-1 pr-3 whitespace-nowrap">{e.category}</td>
                                    <td className="py-1 pr-3 whitespace-pre-line break-words">{e.description || '—'}</td>
                                    <td className="py-1 pr-3">{e.paymentMode || '—'}</td>
                                    <td className="py-1 pr-3">{e.addedBy || '—'}</td>
                                    <td className="py-1 text-right font-semibold whitespace-nowrap">₹{e.amount.toLocaleString('en-IN')}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2">
                  <td className="py-2 pr-3 font-bold" colSpan={2}>Total Operating Expenses</td>
                  <td className="py-2 text-right font-bold text-red-600">₹{plData.totalExpenses.toLocaleString('en-IN')}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </div>

    </div>
  );
};

export default ProfitLoss;
