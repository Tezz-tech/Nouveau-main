import { useId, useState } from 'react';

/** Markets starting with what was typed come first, then any that contain it. "btc/usd" works too. */
export function matchSymbols(symbols, typed) {
  const q = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!q) return symbols;
  const starts = symbols.filter((s) => s.startsWith(q));
  return [...starts, ...symbols.filter((s) => !s.startsWith(q) && s.includes(q))];
}

/** A dropdown of every market that narrows as you type. Arrow keys move, Enter or Tab picks. */
export default function SymbolPicker({ symbols, value, onChange, className }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // Null until the arrows or mouse move: the chosen market, else the closest match, is highlighted.
  const [moved, setActive] = useState(null);
  // A market already picked in full shows the whole list again, to change it easily.
  const matches = matchSymbols(symbols, symbols.includes(value) ? '' : value);
  const active = Math.min(moved ?? Math.max(0, matches.indexOf(value)), matches.length - 1);
  const show = open && matches.length > 0;
  const pick = (s) => {
    onChange(s);
    setActive(null);
    setOpen(false);
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') return setOpen(false);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!show) return setOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const next = (active + step + matches.length) % matches.length;
      setActive(next);
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if ((e.key === 'Enter' || e.key === 'Tab') && show && value) {
      if (e.key === 'Enter') e.preventDefault();
      pick(matches[active]);
    }
  };
  return (
    <div className="relative">
      <input
        role="combobox"
        aria-label="Market"
        aria-expanded={show}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={show ? `${id}-${active}` : undefined}
        value={value}
        maxLength={200}
        autoComplete="off"
        placeholder="Type to search, e.g. BTC"
        className={className}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          onChange(e.target.value);
          setActive(null);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />
      {show && (
        <ul
          id={`${id}-list`}
          role="listbox"
          className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-navy-700 bg-navy-900 py-1 shadow-xl"
        >
          {matches.map((s, i) => (
            <li
              key={s}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown, not click: the input's blur would close the list first
              onMouseDown={(e) => {
                e.preventDefault();
                pick(s);
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-1.5 text-sm ${i === active ? 'bg-navy-800 text-gold-400' : 'text-ink-100'}`}
            >
              {s}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
