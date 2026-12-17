import React, { useState, useEffect, useRef } from 'react';
import { Plus, Save, X, Package, IndianRupee, Calendar, Barcode, Tag, FileText, AlertCircle, CheckCircle, Search } from 'lucide-react';
import { collection, addDoc, updateDoc, doc, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { GST_CATEGORIES, rateForGSTCategory, splitGST } from '../lib/gstCategories';
import ManualEntryGrid from './ManualEntryGrid';
import { stockWithFree, validFree } from '../lib/freeBottles';

// Passing `item` switches this into edit mode for that existing inventory
// document — same form, but it updates the item's master fields (price, MRP,
// category, etc.) in place instead of creating a new inventory row. Batch/
// stock history is left untouched here; that's owned by the Goods Receipt /
// Import Invoice flows so multi-batch tracking doesn't get clobbered.
const AddMedicine = ({ item, onClose, onSuccess }) => {
  const isEditMode = !!item;
  const [gridMode, setGridMode] = useState(null); // null | 'purchase' (Manual Entry) | 'opening' (Opening Balance)
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [existingMedicines, setExistingMedicines] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const suggestionsRef = useRef(null);

  const [formData, setFormData] = useState(() => item ? {
    item_name: item.item_name || '',
    item_code: item.item_code || '',
    category: item.category || '',
    manufacturer: item.manufacturer || '',
    hsn_code: item.hsn_code || '',

    purchase_price: (item.purchase_price ?? item.purchase_rate ?? '').toString(),
    MRP: (item.MRP ?? item.mrp ?? '').toString(),
    discount_percentage: (item.discount_percentage ?? '').toString(),
    gst_category: item.gst_category || '',
    gst_percentage: (item.gst_percentage ?? 12).toString(),
    cgst_percentage: (item.cgst_percentage ?? (item.gst_percentage ? item.gst_percentage / 2 : 6)).toString(),
    sgst_percentage: (item.sgst_percentage ?? (item.gst_percentage ? item.gst_percentage / 2 : 6)).toString(),

    stock_quantity: (item.stock_quantity ?? '').toString(),
    reorder_level: (item.reorder_level ?? '').toString(),
    unit_of_measurement: item.unit_of_measurement || 'Nos',
    pack_size: (item.pack_size ?? '').toString(),
    pack_unit: item.pack_unit || 'ml',

    batch_number: '',
    manufacturing_date: '',
    expiry_date: '',

    storage_location: item.storage_location || '',
    rack_number: item.rack_number || '',

    composition: item.composition || '',
    dosage_form: item.dosage_form || '',
    strength: item.strength || '',

    supplier_name: item.supplier_name || '',
    supplier_contact: item.supplier_contact || '',

    description: item.description || '',
    usage_instructions: item.usage_instructions || '',
    side_effects: item.side_effects || '',
    contraindications: item.contraindications || '',

    is_active: item.is_active !== false,
    prescription_required: item.prescription_required || false
  } : {
    // Basic Information
    item_name: '',
    item_code: '',
    category: '',
    manufacturer: '',
    hsn_code: '',

    // Pricing
    purchase_price: '',
    MRP: '',
    discount_percentage: '',
    gst_category: '',
    gst_percentage: '12', // Total GST
    cgst_percentage: '6',  // Central GST (half of total)
    sgst_percentage: '6',  // State GST (half of total)

    // Stock Information
    stock_quantity: '',
    free_quantity: '', // bottles that came free with the purchase (adds stock, not cost)
    reorder_level: '',
    unit_of_measurement: 'Nos',
    pack_size: '',
    pack_unit: 'ml',

    // Batch Information
    batch_number: '',
    manufacturing_date: '',
    expiry_date: '',

    // Storage
    storage_location: '',
    rack_number: '',

    // Medicine Details
    composition: '',
    dosage_form: '',
    strength: '',

    // Supplier Information
    supplier_name: '',
    supplier_contact: '',

    // Additional Information
    description: '',
    usage_instructions: '',
    side_effects: '',
    contraindications: '',

    // Status
    is_active: true,
    prescription_required: false
  });

  const categories = [
    'Ayurvedic Powders',
    'Ayurvedic Tablets',
    'Ayurvedic Capsules',
    'Ayurvedic Syrups',
    'Ayurvedic Oils',
    'Ayurvedic Creams/Ointments',
    'Ayurvedic Churna',
    'Ayurvedic Kwath',
    'Ayurvedic Ark/Asava',
    'Ayurvedic Ghrita',
    'Herbal Extracts',
    'General Medicines',
    'Surgical Items',
    'Consumables',
    'Other'
  ];

  const dosageForms = [
    'Tablet',
    'Capsule',
    'Syrup',
    'Powder (Churna)',
    'Oil',
    'Cream',
    'Ointment',
    'Drops',
    'Injection',
    'Kwath',
    'Asava/Arishta',
    'Ghrita',
    'Other'
  ];

  const units = [
    'Nos',
    'Box',
    'Strip',
    'Bottle',
    'Tube',
    'Jar',
    'Packet',
    'Kg',
    'Grams',
    'Liters',
    'ML'
  ];

  const handleChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    setError('');
  };

  // Load existing medicines for auto-complete — only useful in add mode,
  // where searching lets you copy fields from an existing item.
  useEffect(() => {
    if (isEditMode) return;
    const loadExistingMedicines = async () => {
      try {
        const inventoryRef = collection(db, 'inventory');
        const snapshot = await getDocs(inventoryRef);
        const medicines = snapshot.docs.map(doc => ({
          docId: doc.id,
          ...doc.data()
        }));
        console.log('✅ Loaded', medicines.length, 'existing medicines for auto-complete');
        setExistingMedicines(medicines);
      } catch (err) {
        console.error('Error loading existing medicines:', err);
      }
    };
    loadExistingMedicines();
  }, []);

  // Close suggestions when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (suggestionsRef.current && !suggestionsRef.current.contains(event.target)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Handle medicine name search/auto-complete
  const handleMedicineNameChange = (value) => {
    handleChange('item_name', value);
    
    if (value.trim().length >= 2) {
      const searchTerm = value.toLowerCase();
      const matches = existingMedicines
        .filter(med => 
          (med.item_name && med.item_name.toLowerCase().includes(searchTerm)) ||
          (med.item_code && String(med.item_code).toLowerCase().includes(searchTerm))
        )
        .slice(0, 10); // Show max 10 suggestions
      
      setSuggestions(matches);
      setShowSuggestions(matches.length > 0);
    } else {
      setSuggestions([]);
      setShowSuggestions(false);
    }
  };

  // Auto-populate all fields from selected existing medicine
  const handleSelectExistingMedicine = (medicine) => {
    setFormData(prev => ({
      ...prev,
      item_name: medicine.item_name || '',
      item_code: medicine.item_code || '',
      category: medicine.category || '',
      manufacturer: medicine.manufacturer || '',
      hsn_code: medicine.hsn_code || '',
      
      // Pricing
      purchase_price: medicine.purchase_price?.toString() || medicine.purchase_rate?.toString() || '',
      MRP: medicine.MRP?.toString() || medicine.mrp?.toString() || '',
      discount_percentage: medicine.discount_percentage?.toString() || '',
      gst_category: medicine.gst_category || '',
      gst_percentage: medicine.gst_percentage?.toString() || '12',
      cgst_percentage: medicine.cgst_percentage?.toString() || (medicine.gst_percentage ? (medicine.gst_percentage / 2).toString() : '6'),
      sgst_percentage: medicine.sgst_percentage?.toString() || (medicine.gst_percentage ? (medicine.gst_percentage / 2).toString() : '6'),
      
      // Stock - keep empty so user enters new stock
      stock_quantity: '',
      reorder_level: medicine.reorder_level?.toString() || '',
      unit_of_measurement: medicine.unit_of_measurement || 'Nos',
      
      // Batch - keep empty for new batch
      batch_number: '',
      manufacturing_date: '',
      expiry_date: '',
      
      // Storage
      storage_location: medicine.storage_location || '',
      rack_number: medicine.rack_number || '',
      
      // Medicine Details
      composition: medicine.composition || '',
      dosage_form: medicine.dosage_form || '',
      strength: medicine.strength || '',
      
      // Supplier
      supplier_name: medicine.supplier_name || '',
      supplier_contact: medicine.supplier_contact || '',
      
      // Additional
      description: medicine.description || '',
      usage_instructions: medicine.usage_instructions || '',
      side_effects: medicine.side_effects || '',
      contraindications: medicine.contraindications || '',
      
      // Status
      is_active: medicine.is_active !== false,
      prescription_required: medicine.prescription_required || false
    }));
    
    setShowSuggestions(false);
    setSuggestions([]);
    
    // Show confirmation
    console.log('✅ Auto-populated from:', medicine.item_name);
  };

  const calculateSellingPrice = () => {
    if (formData.purchase_price && formData.MRP) {
      const margin = ((parseFloat(formData.MRP) - parseFloat(formData.purchase_price)) / parseFloat(formData.purchase_price) * 100).toFixed(2);
      return margin;
    }
    return '0';
  };

  const validateForm = () => {
    if (!formData.item_name.trim()) {
      setError('Medicine name is required');
      return false;
    }
    if (!isEditMode && !formData.item_code.trim()) {
      setError('Item code is required');
      return false;
    }
    if (!isEditMode && !formData.category) {
      setError('Category is required');
      return false;
    }
    if (!formData.purchase_price || parseFloat(formData.purchase_price) <= 0) {
      setError('Valid purchase price is required');
      return false;
    }
    if (!formData.MRP || parseFloat(formData.MRP) <= 0) {
      setError('Valid MRP is required');
      return false;
    }
    if (!formData.stock_quantity || parseInt(formData.stock_quantity) < 0) {
      setError('Valid stock quantity is required');
      return false;
    }
    if (!isEditMode && !validFree(formData.free_quantity)) {
      setError('Free quantity must be a whole number (or left empty)');
      return false;
    }
    return true;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    
    if (!validateForm()) {
      return;
    }

    try {
      setSaving(true);
      setError('');

      // Free bottles add stock but not cost: the price paid is spread over every bottle,
      // so stock value (quantity x purchase price) is the same as without them.
      const bought = stockWithFree({ ...formData, free_quantity: isEditMode ? '' : formData.free_quantity });
      const medicineData = {
        // Basic Information
        item_name: formData.item_name.trim(),
        item_code: formData.item_code.trim().toUpperCase(),
        category: formData.category,
        manufacturer: formData.manufacturer || '',
        hsn_code: formData.hsn_code || '',
        
        // Pricing
        purchase_price: isEditMode ? parseFloat(formData.purchase_price) : bought.unitCost,
        MRP: parseFloat(formData.MRP),
        discount_percentage: parseFloat(formData.discount_percentage) || 0,
        gst_category: formData.gst_category || '',
        gst_percentage: parseFloat(formData.gst_percentage) || 12,
        cgst_percentage: parseFloat(formData.cgst_percentage) || 6,
        sgst_percentage: parseFloat(formData.sgst_percentage) || 6,
        margin: calculateSellingPrice(),
        
        // Stock Information
        stock_quantity: isEditMode ? parseInt(formData.stock_quantity) : bought.qty,
        reorder_level: parseInt(formData.reorder_level) || 10,
        unit_of_measurement: formData.unit_of_measurement,
        // Liquids measured in ml: bottle size enables partial-use tracking from
        // the daily logs. 0 = ordinary item counted in whole units.
        pack_size: parseFloat(formData.pack_size) > 0 ? parseFloat(formData.pack_size) : 0,
        pack_unit: formData.pack_unit || 'ml',
        ...(parseFloat(formData.pack_size) > 0 ? { open_balance: Number(item?.open_balance) || 0 } : {}),

        // Storage
        storage_location: formData.storage_location || '',
        rack_number: formData.rack_number || '',
        
        // Medicine Details
        composition: formData.composition || '',
        dosage_form: formData.dosage_form || '',
        strength: formData.strength || '',
        
        // Supplier Information
        supplier_name: formData.supplier_name || '',
        supplier_contact: formData.supplier_contact || '',
        
        // Additional Information
        description: formData.description || '',
        usage_instructions: formData.usage_instructions || '',
        side_effects: formData.side_effects || '',
        contraindications: formData.contraindications || '',
        
        // Status
        is_active: formData.is_active,
        prescription_required: formData.prescription_required,

        last_updated: new Date().toISOString(),
      };

      if (isEditMode) {
        // Batches/stock history is owned by Goods Receipt / Import Invoice —
        // leave it untouched here so editing price fields can't wipe out a
        // multi-batch item's existing batch records.
        await updateDoc(doc(db, 'inventory', item.firebaseId), medicineData);
        alert(`✅ Medicine updated successfully!\n\nItem: ${medicineData.item_name}\nCode: ${medicineData.item_code}`);
      } else {
        medicineData.batches = formData.batch_number ? [{
          batch_number: formData.batch_number,
          quantity: bought.qty,
          manufacturing_date: formData.manufacturing_date || null,
          expiry_date: formData.expiry_date || null,
          purchase_price: bought.unitCost,
          mrp: parseFloat(formData.MRP)
        }] : [];
        medicineData.created_at = new Date().toISOString();
        medicineData.created_by = JSON.parse(localStorage.getItem('currentUser') || '{}').email;
        medicineData.last_purchase_date = new Date().toISOString().split('T')[0];

        await addDoc(collection(db, 'inventory'), medicineData);
        alert(`✅ Medicine added successfully!\n\nItem: ${medicineData.item_name}\nCode: ${medicineData.item_code}\nStock: ${medicineData.stock_quantity} ${medicineData.unit_of_measurement}`);
      }

      if (onSuccess) onSuccess(medicineData);
      if (onClose) onClose();

    } catch (err) {
      console.error(`Error ${isEditMode ? 'updating' : 'adding'} medicine:`, err);
      setError(`Failed to ${isEditMode ? 'update' : 'add'} medicine: ` + err.message);
    } finally {
      setSaving(false);
    }
  };

  if (gridMode && !isEditMode) {
    return <ManualEntryGrid key={gridMode} mode={gridMode} onClose={onClose} onSuccess={onSuccess} onSwitchToForm={() => setGridMode(null)} onSwitchMode={setGridMode} />;
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl max-w-6xl w-full my-8">
        {/* Header */}
        <div className="sticky top-0 bg-blue-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl z-10">
          <div className="flex items-center gap-3">
            <Package className="w-6 h-6" />
            <div>
              <h2 className="text-xl font-bold">{isEditMode ? 'Edit Medicine' : 'Add New Medicine'}</h2>
              <p className="text-sm text-blue-100">{isEditMode ? `Editing ${item.item_name}` : 'Complete medicine entry form'}</p>
            </div>
          </div>
          <button onClick={onClose} className="hover:bg-blue-700 p-2 rounded">
            <X className="w-6 h-6" />
          </button>
        </div>

        {!isEditMode && (
          <div className="flex gap-1 px-6 pt-3 border-b border-gray-200">
            <button className="px-4 py-2 text-sm font-medium text-blue-700 border-b-2 border-blue-600">Single Entry Form</button>
            <button type="button" onClick={() => setGridMode('purchase')} className="px-4 py-2 text-sm font-medium text-gray-500 hover:text-gray-700 border-b-2 border-transparent">Manual Entry</button>
            <button type="button" onClick={() => setGridMode('opening')} className="px-4 py-2 text-sm font-medium text-gray-500 hover:text-gray-700 border-b-2 border-transparent">Opening Balance</button>
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="mx-6 mt-4 p-4 bg-red-50 border border-red-200 rounded-lg flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-red-600" />
            <p className="text-red-800">{error}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-6 space-y-6 max-h-[calc(100vh-200px)] overflow-y-auto">
          {/* Basic Information */}
          <div className="bg-gray-50 rounded-lg p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-4 flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600" />
              Basic Information
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="relative" ref={suggestionsRef}>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Medicine Name *
                </label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    type="text"
                    value={formData.item_name}
                    onChange={(e) => handleMedicineNameChange(e.target.value)}
                    onFocus={() => {
                      if (formData.item_name.trim().length >= 2 && suggestions.length > 0) {
                        setShowSuggestions(true);
                      }
                    }}
                    className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder={isEditMode ? 'Medicine name' : 'Start typing to search existing medicines...'}
                    required
                    autoComplete="off"
                  />
                </div>
                {existingMedicines.length > 0 && (
                  <p className="text-xs text-green-600 mt-1">
                    {existingMedicines.length} medicines available for auto-complete
                  </p>
                )}
                
                {/* Auto-Complete Suggestions Dropdown */}
                {showSuggestions && suggestions.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-white border border-gray-300 rounded-lg shadow-lg max-h-64 overflow-y-auto">
                    <div className="p-2 bg-blue-50 border-b text-xs text-blue-700 font-medium">
                      Found {suggestions.length} matching medicines - Click to auto-fill all fields
                    </div>
                    {suggestions.map((med, idx) => (
                      <div
                        key={med.docId || idx}
                        className="px-4 py-3 hover:bg-blue-50 cursor-pointer border-b border-gray-100 last:border-b-0 transition-colors"
                        onClick={() => handleSelectExistingMedicine(med)}
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="font-semibold text-gray-900">{med.item_name}</p>
                            <p className="text-xs text-gray-500 mt-0.5">
                              Code: {med.item_code || '-'} 
                              {med.category && ` | Category: ${med.category}`}
                              {med.manufacturer && ` | ${med.manufacturer}`}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="text-sm font-medium text-green-700">
                              ₹{(med.purchase_price || med.purchase_rate || 0).toFixed(2)}
                            </p>
                            <p className="text-xs text-gray-500">
                              MRP: ₹{(med.MRP || med.mrp || 0).toFixed(2)}
                            </p>
                            <p className={`text-xs font-medium mt-0.5 ${
                              (med.stock_quantity || 0) === 0 ? 'text-red-600' :
                              (med.stock_quantity || 0) < (med.reorder_level || 10) ? 'text-orange-600' :
                              'text-green-600'
                            }`}>
                              Stock: {med.stock_quantity || 0} {med.unit_of_measurement || 'Nos'}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Item Code {!isEditMode && '*'}
                </label>
                <input
                  type="text"
                  value={formData.item_code}
                  onChange={(e) => handleChange('item_code', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="ASH-001"
                  required={!isEditMode}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Category {!isEditMode && '*'}
                </label>
                <select
                  value={formData.category}
                  onChange={(e) => handleChange('category', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  required={!isEditMode}
                >
                  <option value="">Select Category</option>
                  {categories.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Manufacturer
                </label>
                <input
                  type="text"
                  value={formData.manufacturer}
                  onChange={(e) => handleChange('manufacturer', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="Company Name"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  HSN Code
                </label>
                <input
                  type="text"
                  value={formData.hsn_code}
                  onChange={(e) => handleChange('hsn_code', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="30049099"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Dosage Form
                </label>
                <select
                  value={formData.dosage_form}
                  onChange={(e) => handleChange('dosage_form', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Select Form</option>
                  {dosageForms.map(form => (
                    <option key={form} value={form}>{form}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Pricing Information */}
          <div className="bg-gray-50 rounded-lg p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-4 flex items-center gap-2">
              <IndianRupee className="w-5 h-5 text-green-600" />
              Pricing Information
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Purchase Price *
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={formData.purchase_price}
                  onChange={(e) => handleChange('purchase_price', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="250.00"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  MRP *
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={formData.MRP}
                  onChange={(e) => handleChange('MRP', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="500.00"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Discount %
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={formData.discount_percentage}
                  onChange={(e) => handleChange('discount_percentage', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="0.00"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  GST Category
                </label>
                <select
                  value={formData.gst_category}
                  onChange={(e) => {
                    const key = e.target.value;
                    handleChange('gst_category', key);
                    const rate = rateForGSTCategory(key);
                    if (rate == null) return; // "Other / Custom" — leave GST%/CGST/SGST as-is for manual entry below
                    const { cgst, sgst } = splitGST(rate);
                    handleChange('gst_percentage', rate.toString());
                    handleChange('cgst_percentage', cgst.toString());
                    handleChange('sgst_percentage', sgst.toString());
                  }}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Other / Custom</option>
                  {GST_CATEGORIES.map(c => (
                    <option key={c.key} value={c.key}>{c.label} — {c.rate}%</option>
                  ))}
                </select>
                <p className="text-xs text-gray-500 mt-1">
                  Sets Total GST / CGST / SGST below — you can still fine-tune them manually.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Total GST %
                </label>
                <select
                  value={formData.gst_percentage}
                  onChange={(e) => {
                    const totalGST = parseFloat(e.target.value);
                    const halfGST = totalGST / 2;
                    handleChange('gst_percentage', e.target.value);
                    handleChange('cgst_percentage', halfGST.toString());
                    handleChange('sgst_percentage', halfGST.toString());
                  }}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                >
                  <option value="0">0%</option>
                  <option value="5">5%</option>
                  <option value="12">12%</option>
                  <option value="18">18%</option>
                  <option value="28">28%</option>
                </select>
                <p className="text-xs text-gray-500 mt-1">
                  CGST: {formData.cgst_percentage}% + SGST: {formData.sgst_percentage}%
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  CGST % (Central)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={formData.cgst_percentage}
                  onChange={(e) => {
                    const cgst = parseFloat(e.target.value) || 0;
                    const sgst = parseFloat(formData.sgst_percentage) || 0;
                    handleChange('cgst_percentage', e.target.value);
                    handleChange('gst_percentage', (cgst + sgst).toString());
                  }}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="6"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  SGST % (State)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={formData.sgst_percentage}
                  onChange={(e) => {
                    const sgst = parseFloat(e.target.value) || 0;
                    const cgst = parseFloat(formData.cgst_percentage) || 0;
                    handleChange('sgst_percentage', e.target.value);
                    handleChange('gst_percentage', (cgst + sgst).toString());
                  }}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="6"
                />
              </div>
            </div>

            {formData.purchase_price && formData.MRP && (
              <div className="mt-4 p-3 bg-green-50 rounded-lg">
                <p className="text-sm text-green-800">
                  <strong>Margin:</strong> {calculateSellingPrice()}%
                  {' | '}
                  <strong>Profit per unit:</strong> ₹{(parseFloat(formData.MRP) - parseFloat(formData.purchase_price)).toFixed(2)}
                </p>
              </div>
            )}
          </div>

          {/* Stock Information */}
          <div className="bg-gray-50 rounded-lg p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-4 flex items-center gap-2">
              <Package className="w-5 h-5 text-purple-600" />
              Stock Information
            </h3>
            {isEditMode && (
              <p className="text-xs text-gray-500 mb-4 -mt-2">
                This is a direct stock correction. To receive new stock, use Goods Receipt / Import Invoice instead so batch history stays accurate.
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Stock Quantity *
                </label>
                <input
                  type="number"
                  value={formData.stock_quantity}
                  onChange={(e) => handleChange('stock_quantity', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="100"
                  required
                />
              </div>

              {!isEditMode && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Free Quantity
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={formData.free_quantity}
                    onChange={(e) => handleChange('free_quantity', e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder="0"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    {parseInt(formData.free_quantity) > 0
                      ? `Stock will be ${stockWithFree(formData).qty} (${stockWithFree(formData).paid} paid + ${stockWithFree(formData).free} free). Total price stays the same.`
                      : 'Bottles that came free with this purchase. Adds stock, not cost.'}
                  </p>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Unit of Measurement
                </label>
                <select
                  value={formData.unit_of_measurement}
                  onChange={(e) => handleChange('unit_of_measurement', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                >
                  {units.map(unit => (
                    <option key={unit} value={unit}>{unit}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Reorder Level
                </label>
                <input
                  type="number"
                  value={formData.reorder_level}
                  onChange={(e) => handleChange('reorder_level', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="10"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Bottle Size (liquids only)
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={formData.pack_size}
                    onChange={(e) => handleChange('pack_size', e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. 100"
                  />
                  <select
                    value={formData.pack_unit}
                    onChange={(e) => handleChange('pack_unit', e.target.value)}
                    className="px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="ml">ml</option>
                  </select>
                </div>
                <p className="text-xs text-gray-500 mt-1">Set this to track partial use (e.g. 25 ml per patient) from the daily logs. Stock Quantity stays the number of sealed bottles.</p>
              </div>
            </div>
          </div>

          {/* Batch Information — add mode only; editing an existing item
              shouldn't create an ad-hoc batch. Receive new stock via
              Goods Receipt / Import Invoice so batch history stays accurate. */}
          {!isEditMode && (
            <div className="bg-gray-50 rounded-lg p-6">
              <h3 className="text-lg font-bold text-gray-800 mb-4 flex items-center gap-2">
                <Barcode className="w-5 h-5 text-orange-600" />
                Batch Information
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Batch Code
                  </label>
                  <input
                    type="text"
                    value={formData.batch_number}
                    onChange={(e) => handleChange('batch_number', e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    placeholder="BATCH-2026-001"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Manufacturing Date
                  </label>
                  <input
                    type="date"
                    value={formData.manufacturing_date}
                    onChange={(e) => handleChange('manufacturing_date', e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Expiry Date
                  </label>
                  <input
                    type="date"
                    value={formData.expiry_date}
                    onChange={(e) => handleChange('expiry_date', e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Storage Information */}
          <div className="bg-gray-50 rounded-lg p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-4 flex items-center gap-2">
              <Tag className="w-5 h-5 text-indigo-600" />
              Storage & Location
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Storage Location
                </label>
                <input
                  type="text"
                  value={formData.storage_location}
                  onChange={(e) => handleChange('storage_location', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="Shelf A"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Rack Number
                </label>
                <input
                  type="text"
                  value={formData.rack_number}
                  onChange={(e) => handleChange('rack_number', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="R-12"
                />
              </div>
            </div>
          </div>

          {/* Medicine Details */}
          <div className="bg-gray-50 rounded-lg p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-4">Medicine Details</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Composition
                </label>
                <textarea
                  value={formData.composition}
                  onChange={(e) => handleChange('composition', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  rows="2"
                  placeholder="Active ingredients and composition..."
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Strength
                </label>
                <input
                  type="text"
                  value={formData.strength}
                  onChange={(e) => handleChange('strength', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="500mg, 10ml, etc."
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Description
                </label>
                <textarea
                  value={formData.description}
                  onChange={(e) => handleChange('description', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  rows="2"
                  placeholder="Brief description of the medicine..."
                />
              </div>
            </div>
          </div>

          {/* Supplier Information */}
          <div className="bg-gray-50 rounded-lg p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-4">Supplier Information</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Supplier Name
                </label>
                <input
                  type="text"
                  value={formData.supplier_name}
                  onChange={(e) => handleChange('supplier_name', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="ABC Pharma Distributors"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Supplier Contact
                </label>
                <input
                  type="text"
                  value={formData.supplier_contact}
                  onChange={(e) => handleChange('supplier_contact', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="+91 98765 43210"
                />
              </div>
            </div>
          </div>

          {/* Additional Information */}
          <div className="bg-gray-50 rounded-lg p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-4">Additional Information</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Usage Instructions
                </label>
                <textarea
                  value={formData.usage_instructions}
                  onChange={(e) => handleChange('usage_instructions', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  rows="2"
                  placeholder="How to use this medicine..."
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Side Effects
                </label>
                <textarea
                  value={formData.side_effects}
                  onChange={(e) => handleChange('side_effects', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  rows="2"
                  placeholder="Possible side effects..."
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Contraindications
                </label>
                <textarea
                  value={formData.contraindications}
                  onChange={(e) => handleChange('contraindications', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  rows="2"
                  placeholder="When not to use..."
                />
              </div>
            </div>
          </div>

          {/* Status Toggles */}
          <div className="bg-gray-50 rounded-lg p-6">
            <h3 className="text-lg font-bold text-gray-800 mb-4">Status</h3>
            <div className="flex gap-6">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.is_active}
                  onChange={(e) => handleChange('is_active', e.target.checked)}
                  className="w-5 h-5 text-blue-600"
                />
                <span className="text-sm font-medium text-gray-700">Active Item</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.prescription_required}
                  onChange={(e) => handleChange('prescription_required', e.target.checked)}
                  className="w-5 h-5 text-blue-600"
                />
                <span className="text-sm font-medium text-gray-700">Prescription Required</span>
              </label>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex justify-end gap-3 pt-4 sticky bottom-0 bg-white border-t pb-4">
            <button
              type="button"
              onClick={onClose}
              className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
            >
              <Save className="w-5 h-5" />
              {saving ? 'Saving...' : isEditMode ? 'Save Changes' : 'Add Medicine'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AddMedicine;
