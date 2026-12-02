import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Check, X, Loader2, AlertCircle } from 'lucide-react';
import { translateSpeech } from '../lib/translateSpeech';

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
const LANG_KEY = 'dictationLang';

// Appends dictated text to what is already in the box.
const appendText = (current, add) => {
  const base = (current || '').replace(/\s+$/, '');
  if (!base) return add;
  return base + ' ' + add;
};

// Adds a "Dictate" button (Malayalam -> English, or plain English) and a
// review panel to a text box.
//   const dict = useDictation(value, onChange);
//   ...put {dict.button} next to the label and {dict.panel} under the box.
// Nothing is written to the box until the user clicks Insert.
export const useDictation = (value, onApply) => {
  const [lang, setLang] = useState(() => localStorage.getItem(LANG_KEY) || 'ml'); // ml | en
  const [state, setState] = useState({ status: 'idle' }); // idle | listening | translating | review | error
  const [live, setLive] = useState({ final: '', interim: '' });
  const recRef = useRef(null);
  const wantRef = useRef(false);   // user wants it to keep listening
  const finalRef = useRef('');

  useEffect(() => () => { wantRef.current = false; try { recRef.current?.abort(); } catch { /* ignore */ } }, []);

  const changeLang = (l) => { setLang(l); localStorage.setItem(LANG_KEY, l); };

  const finish = async () => {
    wantRef.current = false;
    try { recRef.current?.stop(); } catch { /* ignore */ }
    const spoken = (finalRef.current + ' ' + (live.interim || '')).trim();
    if (!spoken) { setState({ status: 'idle' }); return; }
    if (lang === 'en') { setState({ status: 'review', original: spoken, english: spoken, uncertain: [] }); return; }
    setState({ status: 'translating', original: spoken });
    const r = await translateSpeech(spoken);
    if (!r.success) { setState({ status: 'error', message: r.error, original: spoken }); return; }
    setState({ status: 'review', original: spoken, english: r.english, uncertain: r.uncertain });
  };

  const start = () => {
    if (!SR) { setState({ status: 'error', message: 'Voice dictation needs Google Chrome or Microsoft Edge.' }); return; }
    finalRef.current = '';
    setLive({ final: '', interim: '' });
    const rec = new SR();
    rec.lang = lang === 'ml' ? 'ml-IN' : 'en-IN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalRef.current += (finalRef.current ? ' ' : '') + t.trim();
        else interim += t;
      }
      setLive({ final: finalRef.current, interim });
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return; // 'end' will restart/stop
      wantRef.current = false;
      const msg = e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'Microphone access is blocked. Allow the microphone for this site (lock icon in the address bar) and try again.'
        : e.error === 'network' ? 'Speech recognition needs an internet connection.'
        : e.error === 'language-not-supported' ? 'This browser does not support Malayalam dictation.'
        : `Dictation error: ${e.error}`;
      setState({ status: 'error', message: msg });
    };
    rec.onend = () => {
      // Chrome ends the session after a pause even in continuous mode — restart while the user is still dictating.
      if (wantRef.current) { try { rec.start(); } catch { /* ignore */ } }
    };
    recRef.current = rec;
    wantRef.current = true;
    try { rec.start(); setState({ status: 'listening' }); }
    catch { setState({ status: 'error', message: 'Could not start the microphone. Please try again.' }); }
  };

  const busy = state.status === 'translating';
  const listening = state.status === 'listening';

  const button = (
    <span className="inline-flex items-center">
      <select
        value={lang}
        onChange={e => changeLang(e.target.value)}
        disabled={listening || busy}
        title="Spoken language"
        className="text-[11px] text-gray-600 border border-gray-200 rounded px-1 py-0.5 mr-1 bg-white disabled:opacity-40"
      >
        <option value="ml">മലയാളം → English</option>
        <option value="en">English</option>
      </select>
      <button
        type="button"
        onClick={listening ? finish : start}
        disabled={busy}
        title={listening ? 'Stop dictation' : 'Dictate by voice'}
        className={`flex items-center gap-1 text-xs font-medium px-2 py-1 rounded disabled:opacity-40 ${listening ? 'bg-red-100 text-red-700 hover:bg-red-200' : 'text-teal-700 hover:text-teal-900 hover:bg-teal-50'}`}
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : listening ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
        {busy ? 'Translating…' : listening ? 'Stop' : 'Dictate'}
      </button>
    </span>
  );

  let panel = null;
  if (state.status === 'listening') {
    panel = (
      <div className="mt-1.5 border border-red-200 bg-red-50/60 rounded-lg px-3 py-2 text-sm">
        <p className="text-xs font-semibold text-red-700 mb-1 flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> Listening ({lang === 'ml' ? 'Malayalam' : 'English'})… click Stop when done
        </p>
        <p className="text-gray-800 whitespace-pre-wrap">
          {live.final}{live.final && live.interim ? ' ' : ''}<span className="text-gray-400">{live.interim}</span>
          {!live.final && !live.interim && <span className="text-gray-400">Speak now…</span>}
        </p>
      </div>
    );
  } else if (state.status === 'error') {
    panel = (
      <div className="mt-1.5 flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
        <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
        <div className="flex-1">
          <span>{state.message}</span>
          {state.original && <p className="mt-1 text-gray-600">Heard: {state.original}</p>}
        </div>
        <button type="button" onClick={() => setState({ status: 'idle' })} className="text-red-400 hover:text-red-700"><X className="w-3.5 h-3.5" /></button>
      </div>
    );
  } else if (state.status === 'review') {
    panel = (
      <div className="mt-1.5 border border-teal-200 bg-teal-50/60 rounded-lg px-3 py-2.5 text-sm">
        {lang === 'ml' && (
          <>
            <p className="text-xs font-semibold text-gray-500 mb-0.5">Heard (Malayalam)</p>
            <p className="text-gray-600 whitespace-pre-wrap mb-2" lang="ml">{state.original}</p>
          </>
        )}
        <p className="text-xs font-semibold text-teal-800 mb-0.5">English — edit if needed, then Insert</p>
        <textarea
          value={state.english}
          onChange={e => setState(s => ({ ...s, english: e.target.value }))}
          rows={Math.min(6, Math.max(2, Math.ceil(state.english.length / 70)))}
          spellCheck
          lang="en"
          className="w-full px-2 py-1.5 border border-teal-200 rounded-lg text-sm bg-white focus:ring-2 focus:ring-teal-500 outline-none resize-y"
        />
        {state.uncertain.length > 0 && (
          <p className="mt-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
            Please double-check: {state.uncertain.join('; ')}
          </p>
        )}
        <div className="flex gap-2 mt-2.5">
          <button
            type="button"
            onClick={() => { if (state.english.trim()) onApply(appendText(value, state.english.trim())); setState({ status: 'idle' }); }}
            className="flex items-center gap-1 px-3 py-1 bg-teal-600 text-white rounded-lg text-xs font-medium hover:bg-teal-700"
          >
            <Check className="w-3.5 h-3.5" /> Insert
          </button>
          <button
            type="button"
            onClick={() => setState({ status: 'idle' })}
            className="px-3 py-1 border border-gray-300 bg-white rounded-lg text-xs hover:bg-gray-50"
          >
            Discard
          </button>
        </div>
      </div>
    );
  }

  return { button, panel };
};
