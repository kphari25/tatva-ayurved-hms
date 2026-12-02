// Vercel serverless function — translates dictated Malayalam (or mixed
// Malayalam/English) clinical speech into clear English for the free-text
// boxes in the IP and OP logs. The Anthropic API key stays server-side
// (ANTHROPIC_API_KEY, same one check-writing / parse-invoice use); only the
// dictated text is sent — no patient name, ID or other context.

import { verifySessionToken } from './_lib/session.js';

const MAX_CHARS = 4000;
const MODEL = process.env.TRANSLATE_MODEL || 'claude-sonnet-5-5';

const SYSTEM_PROMPT = `You translate dictated clinical speech from doctors at an Ayurveda hospital in Kerala into English for a patient record. The input is speech-recognition output: Malayalam (possibly in Malayalam script, or Malayalam written in English letters), often mixed with English medical words, and may contain recognition errors.

Rules:
- Produce concise, clinically-worded English, the way a doctor would write it in notes. Short fragments are fine (e.g. "c/o back pain x 3 wks").
- Translate the meaning faithfully. Do NOT add facts, diagnoses, doses or advice that were not spoken. Do NOT omit anything clinically relevant.
- Keep Ayurvedic and medical terms, medicine/drug names and treatment names (e.g. Abhyanga, Shirodhara, Panchakarma, Kampavata, Vata prakopa, Kashayam, Lehyam) in their standard English/Sanskrit spelling rather than literal translation.
- Keep numbers, doses, units and dosage shorthand (1-0-1, BD, TDS, mg, ml) exactly; convert spoken numbers to digits.
- If a word is unclear or likely misrecognised, give your best clinical reading and list it in "uncertain" so the doctor can check it. If the input is already English, just tidy it.
- Output English only in "english".
Call the record_translation tool.`;

const TOOL = {
  name: 'record_translation',
  description: 'Return the English text for the dictated speech.',
  input_schema: {
    type: 'object',
    properties: {
      english: { type: 'string', description: 'The English clinical note text.' },
      uncertain: {
        type: 'array',
        items: { type: 'string' },
        description: 'Short phrases (original word + your reading) the doctor should double-check. Empty if none.',
      },
    },
    required: ['english', 'uncertain'],
  },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    res.status(500).json({ success: false, error: 'Anthropic API key not configured on the server. Set ANTHROPIC_API_KEY.' });
    return;
  }

  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!verifySessionToken(bearer)) {
    res.status(403).json({ success: false, error: 'Not authorized. Please log in again and retry.' });
    return;
  }

  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  if (!text.trim()) {
    res.status(400).json({ success: false, error: 'Nothing to translate.' });
    return;
  }
  if (text.length > MAX_CHARS) {
    res.status(400).json({ success: false, error: `Dictation is too long (max ${MAX_CHARS} characters). Dictate in shorter parts.` });
    return;
  }

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 2048,
        system: SYSTEM_PROMPT,
        tools: [TOOL],
        // Newer models reject a forced tool_choice; the system prompt tells the
        // model to call the tool and the response is checked below.
        tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content: text }],
      }),
    });

    if (!response.ok) {
      const errBody = await response.text();
      res.status(response.status).json({ success: false, error: `Translation failed (${response.status}): ${errBody.slice(0, 300)}` });
      return;
    }

    const data = await response.json();
    const toolUse = data.content?.find(b => b.type === 'tool_use' && b.name === 'record_translation');
    if (!toolUse || typeof toolUse.input?.english !== 'string') {
      res.status(502).json({ success: false, error: 'The translation returned an unexpected response. Please try again.' });
      return;
    }

    res.status(200).json({
      success: true,
      english: toolUse.input.english,
      uncertain: Array.isArray(toolUse.input.uncertain) ? toolUse.input.uncertain : [],
    });
  } catch (error) {
    console.error('Error translating speech:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}
