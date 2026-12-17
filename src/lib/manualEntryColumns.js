// Spreadsheet-style bulk entry for inventory. Column order here is also the
// order cells are filled when pasting from Excel (tab-separated).
export const COLUMNS = [
  { key: 'item_name', label: 'Medicine Name', width: 'min-w-[200px]' },
  { key: 'item_code', label: 'Item Code', width: 'min-w-[110px]' },
  { key: 'batch_number', label: 'Batch Code', width: 'min-w-[110px]' },
  { key: 'manufacturer', label: 'Manufacturer', width: 'min-w-[150px]' },
  { key: 'hsn_code', label: 'HSN Code', width: 'min-w-[100px]' },
  { key: 'purchase_price', label: 'Purchase Price', type: 'number', width: 'min-w-[110px]' },
  { key: 'MRP', label: 'MRP', type: 'number', width: 'min-w-[90px]' },
  { key: 'discount_percentage', label: 'Discount %', type: 'number', width: 'min-w-[90px]' },
  { key: 'gst_category', label: 'GST Category', type: 'select', width: 'min-w-[200px]' },
  { key: 'stock_quantity', label: 'Stock Qty', type: 'number', width: 'min-w-[90px]' },
  { key: 'pack_size', label: 'Bottle Size (ml)', type: 'number', width: 'min-w-[110px]' },
  { key: 'entry_date', label: 'Entry Date', type: 'date', width: 'min-w-[140px]' },
  { key: 'manufacturing_date', label: 'Mfg Date', type: 'date', width: 'min-w-[140px]' },
  { key: 'expiry_date', label: 'Expiry Date', type: 'date', width: 'min-w-[140px]' },
  // Last, so pasting rows copied from Excel keeps working. Extra bottles that came
  // free: they add to stock but not to the total price (see lib/freeBottles.js).
  { key: 'free_quantity', label: 'Free Qty', type: 'number', width: 'min-w-[90px]' },
];
