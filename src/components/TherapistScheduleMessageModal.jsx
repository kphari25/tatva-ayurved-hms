import React, { useEffect, useMemo, useState } from 'react';
import { X, Copy, Check, MessageCircle } from 'lucide-react';
import { buildTherapistScheduleMessage } from '../lib/therapistScheduleMessage';
import { loadTherapistContacts } from '../lib/therapistScheduleNotify';
import { buildTherapistDayMessage, therapistDay } from '../lib/therapistSchedule';
import { openWhatsAppChat } from '../lib/whatsapp';

// The day's schedule for every therapist as one message, ready for the
// therapists' WhatsApp group. The app cannot post into a group itself, so the
// message is copied, or opened in WhatsApp to choose the group there.
const TherapistScheduleMessageModal = ({ date, appointments, therapists, onClose }) => {
  const generated = useMemo(() => buildTherapistScheduleMessage({ date, appointments, therapists }), [date, appointments, therapists]);
  // Editable, so a note can be added before sending.
  const [edited, setEdited] = useState(null);
  const message = edited ?? generated;
  const [copied, setCopied] = useState(false);
  const [contacts, setContacts] = useState(null);
  const [contactsFailed, setContactsFailed] = useState(false);

  useEffect(() => {
    loadTherapistContacts().then(setContacts).catch(e => { console.error('Error loading therapist numbers:', e); setContactsFailed(true); });
  }, []);
  const withSessions = (contacts || [])
    .map(t => ({ ...t, count: therapistDay(appointments, t.id, date).length }))
    .filter(t => t.count > 0);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
    } catch {
      // Older browsers / blocked clipboard: select the text so Ctrl+C works.
      document.getElementById('therapist-schedule-text')?.select();
      document.execCommand('copy');
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const openWhatsApp = () => window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 bg-green-600 text-white rounded-t-xl">
          <div>
            <h2 className="text-xl font-bold">Therapist schedule for WhatsApp</h2>
            <p className="text-green-100 text-sm">To each therapist, or one message for the group</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-2 rounded hover:bg-green-700"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 overflow-y-auto">
          <h3 className="text-sm font-bold text-gray-900 mb-1">Send to each therapist</h3>
          {contactsFailed ? (
            <p className="text-sm text-red-600 mb-4">Therapist numbers could not be loaded.</p>
          ) : !contacts ? (
            <p className="text-sm text-gray-500 mb-4">Loading…</p>
          ) : !withSessions.length ? (
            <p className="text-sm text-gray-500 mb-4">No therapist has a session on this day.</p>
          ) : (
            <ul className="divide-y divide-gray-100 border border-gray-200 rounded-lg mb-4">
              {withSessions.map(t => (
                <li key={t.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="flex-1 min-w-0">
                    <span className="block font-medium text-gray-900 truncate">{t.name}</span>
                    <span className="block text-xs text-gray-500">{t.count} session{t.count === 1 ? '' : 's'} · {t.phone || 'no number in HR & Payroll'}</span>
                  </span>
                  <button type="button" disabled={!t.phone} onClick={() => openWhatsAppChat(t.phone, buildTherapistDayMessage(t, date, appointments))}
                    className="flex items-center gap-1 px-3 py-1.5 bg-green-600 text-white rounded-lg text-xs font-medium hover:bg-green-700 disabled:opacity-40">
                    <MessageCircle className="w-3.5 h-3.5" /> Send
                  </button>
                </li>
              ))}
            </ul>
          )}
          <h3 className="text-sm font-bold text-gray-900 mb-1">Group message</h3>
          <textarea
            id="therapist-schedule-text"
            value={message}
            onChange={(e) => setEdited(e.target.value)}
            rows={10}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono"
          />
          <p className="text-xs text-gray-500 mt-2">
            You can edit the message before sending. <strong>Open WhatsApp</strong> asks which chat to send it to, so choose the group there. Or copy it and paste it into the group.
          </p>
        </div>
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-200">
          {edited !== null && edited !== generated && (
            <button onClick={() => setEdited(null)} className="mr-auto text-sm text-gray-500 hover:text-gray-800">Reset message</button>
          )}
          <button onClick={copy} className="flex items-center gap-2 px-4 py-2 border border-green-600 text-green-700 rounded-lg text-sm font-medium hover:bg-green-50">
            {copied ? <><Check className="w-4 h-4" /> Copied</> : <><Copy className="w-4 h-4" /> Copy</>}
          </button>
          <button onClick={openWhatsApp} className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-medium hover:bg-green-700">
            <MessageCircle className="w-4 h-4" /> Open WhatsApp
          </button>
        </div>
      </div>
    </div>
  );
};

export default TherapistScheduleMessageModal;
