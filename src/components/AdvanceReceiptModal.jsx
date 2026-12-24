// The printable receipt for money taken before there is an invoice.
import React, { useRef } from 'react';
import { Printer, X } from 'lucide-react';
import { buildAdvanceReceiptHTML, advanceReceiptNumber } from '../lib/advanceReceiptPrint';
import { previewIframeStyle } from '../lib/printPreviewSize';

const AdvanceReceiptModal = ({ advance, onClose }) => {
  const frameRef = useRef(null);
  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[92vh] flex flex-col">
        <div className="bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
          <h2 className="text-xl font-bold">Receipt {advanceReceiptNumber(advance)}</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => { frameRef.current?.contentWindow?.focus(); frameRef.current?.contentWindow?.print(); }}
              className="flex items-center gap-2 px-4 py-2 bg-white text-teal-700 rounded-lg text-sm font-medium"
            >
              <Printer className="w-4 h-4" /> Print
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className="p-2 rounded hover:bg-teal-700"><X className="w-5 h-5" /></button>
          </div>
        </div>
        <div className="flex-1 overflow-auto bg-gray-200 p-6 flex justify-center">
          <iframe ref={frameRef} title="Receipt" srcDoc={buildAdvanceReceiptHTML(advance)} className="bg-white shadow-lg" style={previewIframeStyle('A5', 'portrait')} />
        </div>
      </div>
    </div>
  );
};

export default AdvanceReceiptModal;
