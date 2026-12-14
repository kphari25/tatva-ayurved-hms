import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { searchInstructions, splitInstructions } from '../lib/medicineInstructions';

const LIST_WIDTH = 460;
const LIST_HEIGHT = 280;

// The Instructions box: free text, with the standard sentences as a drop-down
// that narrows as the user types. `form` is the kind of medicine, listed first.
const InstructionsInput = ({ value, form, onChange, onKeyDown, inputRef, placeholder = 'Type or pick instructions' }) => {
  // null = closed; 'search' = matches for what is typed; 'all' = the whole list.
  const [mode, setMode] = useState(null);
  const [active, setActive] = useState(-1);
  const [place, setPlace] = useState(null);
  const boxRef = useRef(null);
  const textRef = useRef(null);
  const listRef = useRef(null);

  const { chosen, typed } = splitInstructions(value);
  const options = mode === 'all' || (mode === 'search' && !value) ? searchInstructions('', form)
    : mode === 'search' && typed.trim().length >= 2 ? searchInstructions(typed, form)
      : [];
  const open = options.length > 0 && !!place;

  const show = (next) => {
    const r = boxRef.current.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, LIST_WIDTH), window.innerWidth - 16);
    const below = window.innerHeight - r.bottom - 8;
    const up = below < LIST_HEIGHT && r.top > below;
    setPlace({
      width,
      left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
      maxHeight: Math.min(LIST_HEIGHT, up ? r.top - 8 : below),
      ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
    });
    setActive(-1);
    setMode(next);
  };

  const close = () => { setMode(null); setActive(-1); };

  // A sentence picked for newly typed words is added after the ones already
  // there; otherwise it takes the box over.
  const pick = (text) => {
    onChange(chosen && typed.trim() ? `${chosen} ${text}` : text);
    close();
    textRef.current?.focus();
  };

  const move = (step) => {
    const next = (active + step + options.length) % options.length;
    setActive(next);
    listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!open) {
        // Inside typed text the arrows still move the cursor.
        if (e.key === 'ArrowDown' && !value) { e.preventDefault(); show('all'); }
        return;
      }
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : (active < 0 ? 0 : -1));
      return;
    }
    if (open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (open && e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      e.stopPropagation();
      pick(options[active]);
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') close();
    onKeyDown?.(e);
  };

  return (
    <div ref={boxRef} className="relative">
      <textarea
        rows={Math.min(5, Math.max(1, Math.ceil((value || '').length / 36)))}
        value={value}
        onChange={e => { onChange(e.target.value); show('search'); }}
        onFocus={() => { if (!value) show('search'); }}
        onBlur={close}
        onKeyDown={handleKeyDown}
        ref={el => { textRef.current = el; inputRef?.(el); }}
        placeholder={placeholder}
        aria-label="Instructions"
        aria-expanded={open}
        className="block w-full pl-2 pr-7 py-1.5 border border-gray-300 rounded text-sm bg-white resize-y focus:ring-2 focus:ring-teal-500 outline-none"
      />
      <button
        type="button"
        tabIndex={-1}
        // Keep the focus in the box, so the list doesn't close before the click.
        onMouseDown={e => e.preventDefault()}
        onClick={() => { textRef.current?.focus(); if (open && mode === 'all') close(); else show('all'); }}
        className="absolute top-1.5 right-1.5 p-0 border-0 bg-transparent text-gray-400 hover:text-teal-700"
        aria-label="Show all instructions"
        title="Show all instructions"
      >
        <ChevronDown className="w-4 h-4" />
      </button>
      {open && createPortal(
        <ul
          ref={listRef}
          role="listbox"
          onMouseDown={e => e.preventDefault()}
          className="fixed z-[80] bg-white border border-gray-200 rounded-lg shadow-lg overflow-y-auto"
          style={place}
        >
          {options.map((text, i) => (
            <li
              key={text}
              role="option"
              aria-selected={i === active}
              onClick={() => pick(text)}
              onMouseEnter={() => setActive(i)}
              className={`px-3 py-2 text-xs text-gray-800 cursor-pointer border-b border-gray-50 last:border-0 ${i === active ? 'bg-teal-100' : ''}`}
            >
              {text}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
};

export default InstructionsInput;
