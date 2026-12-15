// Sends an approved WhatsApp template from server-side code (a scheduled job, not
// a logged-in user). Same Meta Cloud API call and phone rule as send-whatsapp.js.

export const normalizePhone = (raw) => {
  const s = String(raw || '').trim();
  const digits = s.replace(/\D/g, '');
  if (!digits) return '';
  let out = '';
  if (s.startsWith('+')) out = digits;
  else if (digits.startsWith('00')) out = digits.slice(2);
  else if (digits.length === 10) out = `91${digits}`;
  else if (digits.length === 11 && digits.startsWith('0')) out = `91${digits.slice(1)}`;
  else if (digits.length >= 11) out = digits;
  return out.length >= 8 && out.length <= 15 ? out : '';
};

export const sendTemplateMessage = async (phone, template) => {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v21.0';
  if (!token || !phoneNumberId) return { success: false, error: 'WhatsApp is not configured on the server.' };
  const to = normalizePhone(phone);
  if (!to) return { success: false, error: 'No valid phone number on file.' };
  try {
    const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: template.name,
          language: { code: 'en' },
          components: [{ type: 'body', parameters: template.params.map((p) => ({ type: 'text', text: String(p) })) }],
        },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { success: false, error: data?.error?.message || `WhatsApp API error (${response.status})` };
    return { success: true, id: data?.messages?.[0]?.id };
  } catch (error) {
    return { success: false, error: error.message };
  }
};
