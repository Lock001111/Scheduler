import type ExcelJS from 'exceljs';
import { expandTabs } from './outputView';

export interface RichTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string; // #rrggbb
  bg?: string; // #rrggbb
}

export type RichFormatAction =
  | { type: 'bold' }
  | { type: 'italic' }
  | { type: 'underline' }
  | { type: 'strike' }
  | { type: 'color'; hex: string }
  | { type: 'bg'; hex: string }
  | { type: 'clear' };

export const TEXT_COLOR_PRESETS = [
  { label: 'Hitam', hex: '#1e293b' },
  { label: 'Merah', hex: '#dc2626' },
  { label: 'Biru', hex: '#1d4ed8' },
  { label: 'Hijau', hex: '#15803d' },
  { label: 'Oranye', hex: '#c2410c' },
  { label: 'Ungu', hex: '#7e22ce' },
  { label: 'Abu', hex: '#64748b' },
] as const;

export const HIGHLIGHT_PRESETS = [
  { label: 'Kuning', hex: '#fef08a' },
  { label: 'Hijau Muda', hex: '#bbf7d0' },
  { label: 'Biru Muda', hex: '#bfdbfe' },
  { label: 'Merah Muda', hex: '#fecaca' },
  { label: 'Ungu Muda', hex: '#e9d5ff' },
] as const;

const TAG_TOKEN_RE = /\[(\/?)(b|i|u|s|c|bg)(?:=(#[0-9a-fA-F]{6}))?\]/g;
const STRIP_TAGS_RE = /\[\/?(?:b|i|u|s|c|bg)(?:=#[0-9a-fA-F]{6})?\]/g;
const HAS_TAGS_RE = /\[(?:b|i|u|s|c=#[0-9a-fA-F]{6}|bg=#[0-9a-fA-F]{6})\]/;

export function hasRichTextFormatting(text: string | null | undefined): boolean {
  if (!text) return false;
  return HAS_TAGS_RE.test(text);
}

export function stripRichText(text: string | null | undefined): string {
  if (!text) return '';
  return text.replace(STRIP_TAGS_RE, '');
}

interface StyleState {
  bold: number;
  italic: number;
  underline: number;
  strike: number;
  colorStack: string[];
  bgStack: string[];
}

function buildRunFromState(text: string, st: StyleState): RichTextRun {
  const run: RichTextRun = { text };
  if (st.bold > 0) run.bold = true;
  if (st.italic > 0) run.italic = true;
  if (st.underline > 0) run.underline = true;
  if (st.strike > 0) run.strike = true;
  if (st.colorStack.length > 0) run.color = st.colorStack[st.colorStack.length - 1];
  if (st.bgStack.length > 0) run.bg = st.bgStack[st.bgStack.length - 1];
  return run;
}

/**
 * Parses safe inline formatting tags ([b], [i], [u], [s], [c=#rrggbb], [bg=#rrggbb]) into styled runs.
 * Expands literal tabs using tab stops across the plain visible characters (never counting markup tags).
 */
export function parseRichText(text: string | null | undefined, tabSize = 4): RichTextRun[] {
  if (!text) return [];
  if (!hasRichTextFormatting(text)) {
    return [{ text: tabSize > 0 ? expandTabs(text, tabSize) : text }];
  }

  const runs: RichTextRun[] = [];
  const st: StyleState = {
    bold: 0,
    italic: 0,
    underline: 0,
    strike: 0,
    colorStack: [],
    bgStack: [],
  };

  let lastIndex = 0;
  let lineCol = 0;

  const pushTextChunk = (rawChunk: string) => {
    if (!rawChunk) return;
    let out = '';
    for (let i = 0; i < rawChunk.length; i++) {
      const ch = rawChunk[i];
      if (ch === '\n') {
        out += '\n';
        lineCol = 0;
      } else if (ch === '\t' && tabSize > 0) {
        const spaces = tabSize - (lineCol % tabSize);
        out += ' '.repeat(spaces);
        lineCol += spaces;
      } else {
        out += ch;
        lineCol += 1;
      }
    }
    if (!out) return;
    runs.push(buildRunFromState(out, st));
  };

  TAG_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG_TOKEN_RE.exec(text)) !== null) {
    const [full, slash, tag, hex] = m;
    const isClosing = slash === '/';
    // Validate opening color/bg tags have a hex value
    if (!isClosing && (tag === 'c' || tag === 'bg') && !hex) {
      continue;
    }
    if (isClosing && hex) {
      continue;
    }
    if (m.index > lastIndex) {
      pushTextChunk(text.slice(lastIndex, m.index));
    }
    if (tag === 'b') {
      st.bold = isClosing ? Math.max(0, st.bold - 1) : st.bold + 1;
    } else if (tag === 'i') {
      st.italic = isClosing ? Math.max(0, st.italic - 1) : st.italic + 1;
    } else if (tag === 'u') {
      st.underline = isClosing ? Math.max(0, st.underline - 1) : st.underline + 1;
    } else if (tag === 's') {
      st.strike = isClosing ? Math.max(0, st.strike - 1) : st.strike + 1;
    } else if (tag === 'c') {
      if (isClosing) st.colorStack.pop();
      else if (hex) st.colorStack.push(hex.toLowerCase());
    } else if (tag === 'bg') {
      if (isClosing) st.bgStack.pop();
      else if (hex) st.bgStack.push(hex.toLowerCase());
    }
    lastIndex = m.index + full.length;
  }

  if (lastIndex < text.length) {
    pushTextChunk(text.slice(lastIndex));
  }

  return runs;
}

const FORMULA_PREFIX_RE = /^[\t\r\n ]*[=+@-]/;

/**
 * Neutralizes spreadsheet formula injection on plain text cells (leading =, +, -, @)
 * while leaving harmless dash placeholders ('-', '--', '—') unchanged.
 */
export function sanitizeSpreadsheetText(value: string | null | undefined): string {
  if (!value) return '';
  const str = String(value);
  const trimmed = str.trim();
  if (trimmed === '-' || trimmed === '--' || trimmed === '—') return str;
  if (FORMULA_PREFIX_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Sanitizes all plain-text and rich-text string cells in a generated ExcelJS worksheet
 * against formula injection before writing out to .xlsx.
 */
export function sanitizeWorksheetStrings(ws: ExcelJS.Worksheet): void {
  ws.eachRow((row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      const val = cell.value;
      if (typeof val === 'string') {
        const safe = sanitizeSpreadsheetText(val);
        if (safe !== val) cell.value = safe;
      } else if (val && typeof val === 'object' && 'richText' in val && Array.isArray(val.richText)) {
        const runs = val.richText;
        const firstNonEmpty = runs.findIndex((r) => Boolean(r.text));
        if (firstNonEmpty >= 0) {
          const safe = sanitizeSpreadsheetText(runs[firstNonEmpty].text);
          if (safe !== runs[firstNonEmpty].text) {
            runs[firstNonEmpty] = { ...runs[firstNonEmpty], text: safe };
          }
        }
      }
    });
  });
}

/**
 * Converts a formatted string to an ExcelJS richText value ({ richText: [...] }).
 * If the text has no inline formatting tags, returns plain expanded text string.
 */
export function toExcelRichTextOrPlain(
  text: string | null | undefined,
  baseFont: Partial<ExcelJS.Font>,
  tabSize = 4
): string | ExcelJS.CellRichTextValue {
  if (!text) return '';
  if (!hasRichTextFormatting(text)) {
    return sanitizeSpreadsheetText(tabSize > 0 ? expandTabs(text, tabSize) : text);
  }
  const runs = parseRichText(text, tabSize);
  const firstNonEmpty = runs.findIndex((r) => Boolean(r.text));
  if (firstNonEmpty >= 0) {
    runs[firstNonEmpty] = {
      ...runs[firstNonEmpty],
      text: sanitizeSpreadsheetText(runs[firstNonEmpty].text),
    };
  }
  const toArgb = (hex: string) => `FF${hex.replace('#', '').toUpperCase()}`;
  return {
    richText: runs.map((r) => ({
      text: r.text,
      font: {
        ...baseFont,
        ...(r.bold ? { bold: true } : {}),
        ...(r.italic ? { italic: true } : {}),
        ...(r.underline ? { underline: true } : {}),
        ...(r.strike ? { strike: true } : {}),
        ...(r.color ? { color: { argb: toArgb(r.color) } } : {}),
      },
    })),
  };
}

/**
 * Wraps or toggles safe inline formatting tags around a text selection inside a textarea/input.
 */
export function applyRichFormatToRange(
  value: string,
  start: number,
  end: number,
  action: RichFormatAction
): { value: string; nextStart: number; nextEnd: number } {
  if (action.type === 'clear') {
    if (start === end) {
      const stripped = stripRichText(value);
      return { value: stripped, nextStart: stripped.length, nextEnd: stripped.length };
    }
    const sel = value.slice(start, end);
    const stripped = stripRichText(sel);
    return {
      value: value.slice(0, start) + stripped + value.slice(end),
      nextStart: start,
      nextEnd: start + stripped.length,
    };
  }

  let openTag = '';
  let closeTag = '';
  if (action.type === 'bold') {
    openTag = '[b]';
    closeTag = '[/b]';
  } else if (action.type === 'italic') {
    openTag = '[i]';
    closeTag = '[/i]';
  } else if (action.type === 'underline') {
    openTag = '[u]';
    closeTag = '[/u]';
  } else if (action.type === 'strike') {
    openTag = '[s]';
    closeTag = '[/s]';
  } else if (action.type === 'color') {
    const clean = /^#[0-9a-fA-F]{6}$/.test(action.hex) ? action.hex.toLowerCase() : '#1e293b';
    openTag = `[c=${clean}]`;
    closeTag = '[/c]';
  } else if (action.type === 'bg') {
    const clean = /^#[0-9a-fA-F]{6}$/.test(action.hex) ? action.hex.toLowerCase() : '#fef08a';
    openTag = `[bg=${clean}]`;
    closeTag = '[/bg]';
  }

  const sel = value.slice(start, end);

  // Toggle off if exact wrapper is right around selection
  const before = value.slice(Math.max(0, start - openTag.length), start);
  const after = value.slice(end, end + closeTag.length);
  if (start !== end && before === openTag && after === closeTag) {
    const nextVal = value.slice(0, start - openTag.length) + sel + value.slice(end + closeTag.length);
    return {
      value: nextVal,
      nextStart: start - openTag.length,
      nextEnd: end - openTag.length,
    };
  }

  // Toggle off if exact wrapper is inside selection
  if (start !== end && sel.startsWith(openTag) && sel.endsWith(closeTag) && sel.length >= openTag.length + closeTag.length) {
    const inner = sel.slice(openTag.length, sel.length - closeTag.length);
    return {
      value: value.slice(0, start) + inner + value.slice(end),
      nextStart: start,
      nextEnd: start + inner.length,
    };
  }

  // Wrap selection (or insert empty pair placing caret inside when no text selected)
  const nextVal = value.slice(0, start) + openTag + sel + closeTag + value.slice(end);
  if (start === end) {
    const caret = start + openTag.length;
    return { value: nextVal, nextStart: caret, nextEnd: caret };
  }
  return {
    value: nextVal,
    nextStart: start + openTag.length,
    nextEnd: end + openTag.length,
  };
}
