import React, { useEffect, useRef, useState } from 'react';
import { Bold, Highlighter, Italic, Palette, RemoveFormatting, Strikethrough, Underline } from 'lucide-react';
import {
  HIGHLIGHT_PRESETS,
  parseRichText,
  TEXT_COLOR_PRESETS,
  type RichFormatAction,
} from '../utils/richText';

interface RichTextProps {
  text: string | null | undefined;
  tabSize?: number;
  className?: string;
}

/**
 * Safely renders inline rich-text formatting runs as pure React elements (no dangerouslySetInnerHTML).
 */
export const RichText: React.FC<RichTextProps> = ({ text, tabSize = 4, className }) => {
  const runs = parseRichText(text, tabSize);
  if (runs.length === 0) return null;

  const content = runs.map((run, idx) => {
    const hasDecoration = Boolean(run.underline || run.strike);
    const hasStyle = Boolean(
      run.bold || run.italic || hasDecoration || run.color || run.bg
    );
    if (!hasStyle) {
      return <React.Fragment key={idx}>{run.text}</React.Fragment>;
    }
    const textDecoration = [run.underline ? 'underline' : '', run.strike ? 'line-through' : '']
      .filter(Boolean)
      .join(' ');
    return (
      <span
        key={idx}
        style={{
          fontWeight: run.bold ? 700 : undefined,
          fontStyle: run.italic ? 'italic' : undefined,
          textDecoration: textDecoration || undefined,
          color: run.color || undefined,
          backgroundColor: run.bg || undefined,
          borderRadius: run.bg ? '2px' : undefined,
          paddingInline: run.bg ? '2px' : undefined,
        }}
      >
        {run.text}
      </span>
    );
  });

  if (className) {
    return <span className={className}>{content}</span>;
  }
  return <>{content}</>;
};

interface RichFormatToolbarProps {
  onApply: (action: RichFormatAction) => void;
  compact?: boolean;
  label?: string;
  disabled?: boolean;
}

export const RichFormatToolbar: React.FC<RichFormatToolbarProps> = ({
  onApply,
  compact = false,
  label,
  disabled = false,
}) => {
  const [openMenu, setOpenMenu] = useState<'color' | 'bg' | null>(null);
  const [customHex, setCustomHex] = useState('#dc2626');
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const close = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [openMenu]);

  const btnCls = compact
    ? 'inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-blue-50 hover:text-blue-900 hover:border-blue-300 disabled:opacity-40 transition-colors'
    : 'inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-blue-50 hover:text-blue-900 hover:border-blue-300 disabled:opacity-40 transition-colors';
  const iconCls = compact ? 'h-3 w-3' : 'h-3.5 w-3.5';

  const trigger = (action: RichFormatAction) => {
    if (disabled) return;
    onApply(action);
  };

  return (
    <div
      ref={barRef}
      className={`relative flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 ${
        compact ? 'px-1.5 py-1' : 'px-2 py-1.5'
      }`}
    >
      {label && <span className="mr-1 text-[10.5px] font-semibold text-slate-500 whitespace-nowrap">{label}</span>}
      <button
        type="button"
        disabled={disabled}
        onMouseDown={(e) => {
          e.preventDefault();
          trigger({ type: 'bold' });
        }}
        className={btnCls}
        title="Tebal (Bold) — Ctrl+B"
        aria-label="Bold"
      >
        <Bold className={iconCls} />
      </button>
      <button
        type="button"
        disabled={disabled}
        onMouseDown={(e) => {
          e.preventDefault();
          trigger({ type: 'italic' });
        }}
        className={btnCls}
        title="Miring (Italic) — Ctrl+I"
        aria-label="Italic"
      >
        <Italic className={iconCls} />
      </button>
      <button
        type="button"
        disabled={disabled}
        onMouseDown={(e) => {
          e.preventDefault();
          trigger({ type: 'underline' });
        }}
        className={btnCls}
        title="Garis Bawah (Underline) — Ctrl+U"
        aria-label="Underline"
      >
        <Underline className={iconCls} />
      </button>
      <button
        type="button"
        disabled={disabled}
        onMouseDown={(e) => {
          e.preventDefault();
          trigger({ type: 'strike' });
        }}
        className={btnCls}
        title="Coret (Strikethrough)"
        aria-label="Strikethrough"
      >
        <Strikethrough className={iconCls} />
      </button>

      <div className="mx-0.5 h-4 w-px bg-slate-300" />

      {/* Text Color */}
      <div className="relative">
        <button
          type="button"
          disabled={disabled}
          onMouseDown={(e) => {
            e.preventDefault();
            setOpenMenu(openMenu === 'color' ? null : 'color');
          }}
          className={`${btnCls} ${openMenu === 'color' ? 'border-blue-400 bg-blue-50 text-blue-900' : ''}`}
          title="Warna Teks"
          aria-label="Warna Teks"
        >
          <Palette className={iconCls} />
        </button>
        {openMenu === 'color' && (
          <div className="absolute left-0 top-full z-40 mt-1 w-48 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Warna Teks</div>
            <div className="flex flex-wrap gap-1.5">
              {TEXT_COLOR_PRESETS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    trigger({ type: 'color', hex: c.hex });
                    setOpenMenu(null);
                  }}
                  className="h-6 w-6 rounded-full border border-slate-300 hover:scale-110 transition-transform"
                  style={{ backgroundColor: c.hex }}
                  title={c.label}
                  aria-label={c.label}
                />
              ))}
            </div>
            <div className="mt-2 flex items-center gap-1.5 border-t border-slate-100 pt-2">
              <input
                type="color"
                value={customHex}
                onChange={(e) => setCustomHex(e.target.value)}
                className="h-6 w-7 cursor-pointer rounded border border-slate-300 p-0"
                title="Pilih warna kustom"
              />
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  trigger({ type: 'color', hex: customHex });
                  setOpenMenu(null);
                }}
                className="flex-1 rounded bg-slate-800 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-slate-900"
              >
                Terapkan Warna
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Highlight Color */}
      <div className="relative">
        <button
          type="button"
          disabled={disabled}
          onMouseDown={(e) => {
            e.preventDefault();
            setOpenMenu(openMenu === 'bg' ? null : 'bg');
          }}
          className={`${btnCls} ${openMenu === 'bg' ? 'border-amber-400 bg-amber-50 text-amber-900' : ''}`}
          title="Stabilo / Warna Latar Teks"
          aria-label="Highlight"
        >
          <Highlighter className={iconCls} />
        </button>
        {openMenu === 'bg' && (
          <div className="absolute left-0 top-full z-40 mt-1 w-44 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Stabilo / Latar</div>
            <div className="flex flex-wrap gap-1.5">
              {HIGHLIGHT_PRESETS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    trigger({ type: 'bg', hex: c.hex });
                    setOpenMenu(null);
                  }}
                  className="h-6 w-6 rounded border border-slate-300 hover:scale-110 transition-transform"
                  style={{ backgroundColor: c.hex }}
                  title={c.label}
                  aria-label={c.label}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="mx-0.5 h-4 w-px bg-slate-300" />

      <button
        type="button"
        disabled={disabled}
        onMouseDown={(e) => {
          e.preventDefault();
          trigger({ type: 'clear' });
        }}
        className={btnCls}
        title="Hapus Format Teks"
        aria-label="Hapus Format"
      >
        <RemoveFormatting className={iconCls} />
      </button>
    </div>
  );
};
