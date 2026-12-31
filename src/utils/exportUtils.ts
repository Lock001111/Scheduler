import ExcelJS from 'exceljs';
import html2canvas from 'html2canvas';
import type { ActivityLogEntry, AppState, OutputDisplayOptions, OutputMode, ScheduleRecord } from '../types/schedule';
import { getLocalDateStr } from './dates';
import { ACTIVITY_CATEGORY_LABELS } from './activityLogger';
import { normalizeOutputStyleConfig } from './defaults';
import {
  applyTextTransform,
  buildMatrixRowRuns,
  buildModeDeptStructure,
  buildModeShiftStructure,
  expandTabs,
  formatAssignmentTags,
  formatSchedulePeriodText,
  getGeneralNoteColumns,
  getMatrixShiftMetas,
  splitShiftLabelAndTime,
} from './outputView';
import { getEffectiveAssignments } from './scheduler';
import { formatOvertimePlanPeriod, getDistinctShiftKeysFromPlan } from './overtimeSync';
import { buildTechTransitionLogs } from './transitions';
import { sanitizeWorksheetStrings, stripRichText, toExcelRichTextOrPlain } from './richText';

export type ExcelExportModel = 'single_week' | 'yearly_new' | 'yearly_update';

export interface YearlyExcelExportResult {
  fileName: string;
  savedInPlace: boolean;
  updatedWeeks: number[];
  totalWeekSheets: number;
  preservedOtherSheets: number;
}

interface CellMergeRect {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export function getWeekSheetName(weekNumber: number, year: number): string {
  const padded = String(weekNumber).padStart(2, '0');
  return `W${padded} (${year})`;
}

export function parseWeekFromSheetName(name: string): { week: number; year: number } | null {
  const trimmed = String(name || '').trim();
  const m1 = trimmed.match(/^W#?(\d{1,2})[\s_-]*\((\d{4})\)$/i);
  if (m1) return { week: Number(m1[1]), year: Number(m1[2]) };
  const m2 = trimmed.match(/^W#?(\d{1,2})[-_\s]+(\d{4})$/i);
  if (m2) return { week: Number(m2[1]), year: Number(m2[2]) };
  const m3 = trimmed.match(/^(\d{4})[-_\s]+W#?(\d{1,2})$/i);
  if (m3) return { week: Number(m3[2]), year: Number(m3[1]) };
  return null;
}

export function supportsDirectFileSavePicker(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { showOpenFilePicker?: unknown };
  if (typeof w.showOpenFilePicker !== 'function') return false;
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
}

export const MAX_XLSX_UPLOAD_BYTES = 20 * 1024 * 1024;

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}

function triggerExcelDownload(buf: ArrayBuffer | Uint8Array, fileName: string): void {
  const blob = new Blob([buf as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, fileName);
}

export function autoFitSimpleTableSheet(
  ws: ExcelJS.Worksheet,
  colCount: number,
  options: { minColWidth?: number; maxColWidth?: number; headerRowCount?: number } = {}
): void {
  const { minColWidth = 10, maxColWidth = 56, headerRowCount = 1 } = options;
  const colWidths = Array.from({ length: colCount + 1 }, () => minColWidth);

  ws.eachRow((row, rowNumber) => {
    for (let c = 1; c <= colCount; c++) {
      const cell = row.getCell(c);
      const txt = extractCellPlainText(cell.value);
      if (!txt) continue;
      const lineLen = measureLongestLineChars(txt);
      const boost = cell.font?.bold || rowNumber <= headerRowCount ? 1.08 : 1;
      const needed = Math.ceil(lineLen * boost + 3.5);
      colWidths[c] = Math.max(colWidths[c], Math.min(maxColWidth, needed));
    }
  });

  for (let c = 1; c <= colCount; c++) {
    ws.getColumn(c).width = Math.round(colWidths[c] * 10) / 10;
  }

  ws.eachRow((row, rowNumber) => {
    let maxLines = 1;
    for (let c = 1; c <= colCount; c++) {
      const cell = row.getCell(c);
      const txt = extractCellPlainText(cell.value);
      if (!txt) continue;
      const lines = estimateWrappedLinesForWidth(txt, colWidths[c]);
      if (lines > maxLines) maxLines = lines;
      cell.alignment = {
        ...(cell.alignment || {}),
        wrapText: true,
        vertical: cell.alignment?.vertical || 'middle',
      };
    }
    if (rowNumber <= headerRowCount) {
      row.height = Math.max(24, maxLines * 16 + 8);
    } else if (maxLines > 1) {
      row.height = Math.max(20, maxLines * 15 + 8);
    }
  });
}

function extractCellPlainText(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return expandTabs(val, 4);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date) return val.toLocaleDateString('id-ID');
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return expandTabs(val.richText.map((r) => r.text || '').join(''), 4);
    }
    if ('text' in val && typeof val.text === 'string') {
      return expandTabs(val.text, 4);
    }
    if ('result' in val && val.result !== undefined) {
      return extractCellPlainText(val.result as ExcelJS.CellValue);
    }
  }
  return '';
}

function measureLongestLineChars(text: string): number {
  if (!text) return 0;
  return text.split('\n').reduce((mx, ln) => Math.max(mx, ln.trimEnd().length), 0);
}

function estimateWrappedLinesForWidth(text: string, colWidthChars: number): number {
  if (!text) return 1;
  const effectiveCols = Math.max(10, colWidthChars * 0.88 - 1.2);
  return text.split('\n').reduce((sum, rawLine) => {
    const line = rawLine.trimEnd();
    if (!line) return sum + 1;
    // Word-aware soft wrap estimate + safety margin
    const words = line.split(/(\s+)/);
    let linesInPara = 1;
    let curLen = 0;
    for (const part of words) {
      if (part.length > effectiveCols) {
        if (curLen > 0) {
          linesInPara += 1;
          curLen = 0;
        }
        const chunks = Math.ceil(part.length / effectiveCols);
        linesInPara += chunks - 1;
        curLen = part.length % effectiveCols || effectiveCols;
      } else if (curLen + part.length > effectiveCols) {
        linesInPara += 1;
        curLen = part.trimStart().length;
      } else {
        curLen += part.length;
      }
    }
    return sum + Math.max(1, linesInPara);
  }, 0);
}

function autoFitScheduleSheet(
  ws: ExcelJS.Worksheet,
  tCols: number,
  merges: CellMergeRect[],
  options: {
    headerStartRow: number;
    tableEndRow: number;
    lastContentRow: number;
    colMinWidths: number[];
    colMaxWidths: number[];
    colDefaultWidths: number[];
    minTotalTableChars?: number;
    baseFontPt?: number;
  }
): void {
  const {
    headerStartRow,
    tableEndRow,
    lastContentRow,
    colMinWidths,
    colMaxWidths,
    colDefaultWidths,
    minTotalTableChars = 68,
    baseFontPt = 11,
  } = options;

  // Build quick lookup from top-left merged anchor to its merge rectangle
  const anchorMap = new Map<string, CellMergeRect>();
  const coveredNonAnchor = new Set<string>();
  for (const m of merges) {
    anchorMap.set(`${m.r1}:${m.c1}`, m);
    for (let r = m.r1; r <= m.r2; r++) {
      for (let c = m.c1; c <= m.c2; c++) {
        if (r !== m.r1 || c !== m.c1) coveredNonAnchor.add(`${r}:${c}`);
      }
    }
  }

  // Pass 1: Compute optimal column widths solely from table content (rows headerStartRow..tableEndRow)
  // so footer/banner merges never distort column proportions
  const colWidths = Array.from({ length: tCols + 1 }, (_, i) =>
    Math.max(colMinWidths[i] ?? 16, colDefaultWidths[i] ?? 22)
  );
  const deferredHorizontalMerges: Array<{ m: CellMergeRect; chars: number }> = [];

  for (let r = headerStartRow; r <= tableEndRow; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= tCols; c++) {
      const key = `${r}:${c}`;
      if (coveredNonAnchor.has(key)) continue;
      const cell = row.getCell(c);
      const text = extractCellPlainText(cell.value);
      if (!text) continue;
      const merge = anchorMap.get(key);
      const c2 = merge ? merge.c2 : c;
      const lineChars = measureLongestLineChars(text);
      const fontPt = cell.font?.size || baseFontPt;
      const fontScale = Math.max(0.95, fontPt / 11);
      const boldBoost = cell.font?.bold ? 1.06 : 1;
      const needed = Math.ceil(lineChars * fontScale * boldBoost + 3.5);

      if (c2 === c) {
        const minW = colMinWidths[c] ?? 16;
        const maxW = colMaxWidths[c] ?? 48;
        colWidths[c] = Math.max(colWidths[c], Math.min(maxW, Math.max(minW, needed)));
      } else {
        deferredHorizontalMerges.push({
          m: { r1: r, c1: c, r2: merge ? merge.r2 : r, c2 },
          chars: needed,
        });
      }
    }
  }

  // Ensure horizontally merged table cells (e.g., building headers or wide merged runs) have room
  for (const item of deferredHorizontalMerges) {
    const { c1, c2 } = item.m;
    let currentSum = 0;
    let maxCapSum = 0;
    for (let c = c1; c <= c2; c++) {
      currentSum += colWidths[c];
      maxCapSum += colMaxWidths[c] ?? 48;
    }
    const target = Math.min(maxCapSum, item.chars);
    if (currentSum < target) {
      let remaining = target - currentSum;
      const spanCols = Array.from({ length: c2 - c1 + 1 }, (_, k) => c1 + k);
      for (let pass = 0; pass < 2 && remaining > 0.5; pass++) {
        const growable = spanCols.filter((c) => colWidths[c] < (colMaxWidths[c] ?? 48));
        if (growable.length === 0) break;
        const each = remaining / growable.length;
        for (const c of growable) {
          const room = (colMaxWidths[c] ?? 48) - colWidths[c];
          const add = Math.min(room, each);
          colWidths[c] += add;
          remaining -= add;
        }
      }
    }
  }

  // Ensure narrow tables (e.g., 2-3 cols) still have enough total width for banner header & notes
  let totalW = 0;
  for (let c = 1; c <= tCols; c++) totalW += colWidths[c];
  if (totalW < minTotalTableChars && tCols > 0) {
    const extraPerCol = (minTotalTableChars - totalW) / tCols;
    for (let c = 1; c <= tCols; c++) {
      colWidths[c] = Math.min((colMaxWidths[c] ?? 54) + 10, colWidths[c] + extraPerCol);
    }
  }

  for (let c = 1; c <= tCols; c++) {
    ws.getColumn(c).width = Math.round(colWidths[c] * 10) / 10;
  }

  // Pass 2: Compute exact row heights after column widths are finalized
  const verticalMerges: Array<{ m: CellMergeRect; neededH: number }> = [];

  for (let r = headerStartRow; r <= lastContentRow; r++) {
    const row = ws.getRow(r);
    // Keep spacer rows compact if explicitly small
    const hasAnyValue = Array.from({ length: tCols }, (_, k) =>
      extractCellPlainText(row.getCell(k + 1).value)
    ).some(Boolean);
    if (!hasAnyValue) {
      if (!row.height) row.height = 10;
      continue;
    }

    const isHeaderRow = r >= headerStartRow && r <= headerStartRow + 1;
    let maxRowH = isHeaderRow ? 26 : 25;

    for (let c = 1; c <= tCols; c++) {
      const key = `${r}:${c}`;
      if (coveredNonAnchor.has(key)) continue;
      const cell = row.getCell(c);
      const text = extractCellPlainText(cell.value);
      if (!text) continue;
      const merge = anchorMap.get(key);
      const c2 = merge ? merge.c2 : c;
      const r2 = merge ? merge.r2 : r;

      let spanWidth = 0;
      for (let cc = c; cc <= c2; cc++) spanWidth += colWidths[cc];

      const fontPt = cell.font?.size || baseFontPt;
      const linePt = Math.max(13.5, fontPt * 1.42);
      const wrappedLines = estimateWrappedLinesForWidth(text, spanWidth);
      const neededH = Math.ceil(wrappedLines * linePt + (isHeaderRow ? 10 : 11));

      if (r2 > r) {
        verticalMerges.push({ m: { r1: r, c1: c, r2, c2 }, neededH });
      } else {
        maxRowH = Math.max(maxRowH, neededH);
      }
    }

    row.height = maxRowH;
  }

  // Distribute any vertical-merge height deficit evenly across spanned rows
  for (const vm of verticalMerges) {
    const { r1, r2 } = vm.m;
    let sumH = 0;
    for (let r = r1; r <= r2; r++) sumH += ws.getRow(r).height || 25;
    if (sumH < vm.neededH) {
      const deficitPerRow = Math.ceil((vm.neededH - sumH) / (r2 - r1 + 1));
      for (let r = r1; r <= r2; r++) {
        ws.getRow(r).height = (ws.getRow(r).height || 25) + deficitPerRow;
      }
    }
  }
}

export function buildScheduleWorksheet(
  wb: ExcelJS.Workbook,
  sheetName: string,
  schedule: ScheduleRecord,
  state: AppState,
  outputMode: OutputMode,
  displayOptions?: OutputDisplayOptions,
  isCompact = false
): ExcelJS.Worksheet {
  const styleCfg = normalizeOutputStyleConfig(state.outputStyleConfig);
  // Clamp Excel typography cleanly independent of PNG screen scaling
  const fontDelta = styleCfg.fontSize === 'sm' ? -1 : styleCfg.fontSize === 'lg' ? 1.5 : 0;
  const sz = (base: number) => Math.max(9, Math.min(14, base + fontDelta));
  const colTxt = (s: string) => applyTextTransform(s, styleCfg.textTransformCols);
  const rowTxt = (s: string) => applyTextTransform(s, styleCfg.textTransformRows);
  const cellTxt = (s: string) => applyTextTransform(s, styleCfg.textTransformCells);
  const techAlign = styleCfg.techNameAlign;
  const showDeptPriority = displayOptions?.showDeptPriority !== false;
  const showSwapStatus = displayOptions?.showSwapStatus !== false;

  const formatNoteSuffixForExcel = (
    prefixLines: string[],
    manualNote: string,
    baseFont: Partial<ExcelJS.Font>,
    sep = '\nCatatan: '
  ): string | ExcelJS.CellRichTextValue => {
    const joined = prefixLines.join('\n');
    if (!manualNote) return joined;
    const rt = toExcelRichTextOrPlain(manualNote, baseFont, 4);
    if (typeof rt === 'string') {
      return joined ? `${joined}${sep}${rt}` : `Catatan: ${rt}`;
    }
    const prefixText = joined ? `${joined}${sep}` : 'Catatan: ';
    return {
      richText: [{ text: prefixText, font: baseFont }, ...rt.richText],
    };
  };

  const fmtShift = (label: string, start?: string, end?: string) => {
    const p = splitShiftLabelAndTime(label, start, end);
    return rowTxt(p.timeRange ? `${p.title}\n${p.timeRange}` : p.title);
  };

  const bData = buildModeDeptStructure(schedule, state, isCompact);
  const nonMergedDepts = bData.filter((b) => !b.isMergedBuilding).flatMap((b) => b.deptBlocks.map((d) => d.dept));
  const hasSub = nonMergedDepts.length > 0;
  const matrixColsCount = 1 + bData.reduce((s, b) => s + (b.isMergedBuilding ? 1 : b.deptBlocks.length), 0);
  const tCols = Math.max(2, outputMode === 'matrix' ? matrixColsCount : isCompact ? 3 : 5);

  const ws = wb.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: outputMode === 'matrix' && hasSub ? 5 : 4, showGridLines: true }],
  });

  const merges: CellMergeRect[] = [];
  const mergeRange = (r1: number, c1: number, r2: number, c2: number) => {
    if (r2 > r1 || c2 > c1) {
      ws.mergeCells(r1, c1, r2, c2);
      merges.push({ r1, c1, r2, c2 });
    }
  };

  const bThin: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };

  mergeRange(1, 1, 1, tCols);
  const tc = ws.getCell(1, 1);
  tc.value = `${styleCfg.outputTitle} — WEEK #${schedule.weekNumber} (${schedule.year})`;
  tc.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  tc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  tc.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  ws.getRow(1).height = 30;

  mergeRange(2, 1, 2, tCols);
  const sc = ws.getCell(2, 1);
  const periodPt =
    styleCfg.periodFontSize === 'sm'
      ? 10
      : styleCfg.periodFontSize === 'lg'
        ? 12.5
        : styleCfg.periodFontSize === 'xl'
          ? 13.5
          : 11;
  sc.value = formatSchedulePeriodText(schedule, state);
  sc.font = {
    name: 'Calibri',
    size: periodPt,
    bold: styleCfg.periodWeight !== 'normal',
    color: { argb: 'FF1E293B' },
  };
  sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
  sc.alignment = { vertical: 'middle', horizontal: styleCfg.periodPosition, wrapText: true };
  ws.getRow(2).height = styleCfg.periodFontSize === 'xl' ? 28 : styleCfg.periodFontSize === 'lg' ? 26 : 24;
  ws.getRow(3).height = 8;

  let cRow = 5;
  let colMinWidths: number[] = [];
  let colMaxWidths: number[] = [];
  let colDefaultWidths: number[] = [];

  if (outputMode === 'matrix') {
    const eff = getEffectiveAssignments(schedule);
    const metas = getMatrixShiftMetas(schedule, state);
    if (hasSub) mergeRange(4, 1, 5, 1);
    const hs = ws.getCell(4, 1);
    hs.value = colTxt('Jam Kerja Aktif');
    hs.font = { name: 'Calibri', size: sz(11.5), bold: true, color: { argb: 'FFFFFFFF' } };
    hs.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    hs.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    hs.border = bThin;
    if (hasSub) ws.getCell(5, 1).border = bThin;

    let cp = 2;
    bData.forEach((bg) => {
      if (bg.isMergedBuilding) {
        if (hasSub) mergeRange(4, cp, 5, cp);
        const bc = ws.getCell(4, cp);
        bc.value = colTxt(bg.building);
        bc.font = { name: 'Calibri', size: sz(11), bold: true, color: { argb: 'FFFFFFFF' } };
        bc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
        bc.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        bc.border = bThin;
        if (hasSub) ws.getCell(5, cp).border = bThin;
        cp++;
      } else {
        if (bg.deptBlocks.length > 1) mergeRange(4, cp, 4, cp + bg.deptBlocks.length - 1);
        const bc = ws.getCell(4, cp);
        bc.value = colTxt(bg.building);
        bc.font = { name: 'Calibri', size: sz(11), bold: true, color: { argb: 'FFFFFFFF' } };
        bc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
        bc.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        bg.deptBlocks.forEach((db) => {
          ws.getCell(4, cp).border = bThin;
          const dc = ws.getCell(5, cp);
          const indepSuffix = isCompact && db.dept.isIndependentTech ? ' [INDEPENDEN]' : '';
          const prioSuffix = showDeptPriority && db.dept.priorityTier === 'critical' ? ' [PRIORITAS]' : '';
          dc.value = colTxt(`${db.dept.name}${indepSuffix}${prioSuffix}`);
          dc.font = { name: 'Calibri', size: sz(10.5), bold: true, color: { argb: 'FFFFFFFF' } };
          dc.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: db.dept.priorityTier === 'critical' ? 'FFB45309' : 'FF1D4ED8' },
          };
          dc.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
          dc.border = bThin;
          cp++;
        });
      }
    });

    cRow = hasSub ? 6 : 5;

    metas.forEach((m, si) => {
      const bgH = si % 2 === 0 ? 'FFFBFCFE' : 'FFEFF4FA';
      const r = ws.getRow(cRow);
      const c1 = r.getCell(1);
      c1.value = fmtShift(m.label, m.start, m.end);
      c1.font = { name: 'Calibri', size: sz(11.5), bold: true, color: { argb: 'FF1E3A8A' } };
      c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgH } };
      c1.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      c1.border = bThin;

      const runs = buildMatrixRowRuns(schedule, m, bData, eff, state, {
        foldCustomShifts: true,
        rowShiftMetas: metas,
      });
      let ci = 2;

      runs.forEach((run) => {
        const scCol = ci;
        const ecCol = ci + run.span - 1;
        if (run.span > 1) mergeRange(cRow, scCol, cRow, ecCol);
        for (let c = scCol; c <= ecCol; c++) r.getCell(c).border = bThin;
        const cell = r.getCell(scCol);

        if (run.sig === 'INACTIVE') {
          cell.value = '—';
          cell.font = { name: 'Calibri', size: sz(11), color: { argb: 'FF94A3B8' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else if (run.sig === 'EMPTY') {
          const isCritical = run.depts.some((d) => d.priorityTier === 'critical');
          cell.value = cellTxt(isCritical && showDeptPriority ? '(Kosong — Prioritas)' : '(Kosong)');
          cell.font = { name: 'Calibri', size: sz(10.5), italic: true, color: { argb: 'FFDC2626' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF2F2' } };
          cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        } else {
          const hSw = run.asgs.some((a) => a.swappedTakenFromUid);
          const hSp = run.asgs.some((a) => a.isSpecial);
          const hBk = run.asgs.some((a) => a.isBackup);
          const hFx = run.asgs.some((a) => a.isFixed);
          const refDeptId = run.depts[0]?.compactDeptIds?.[0] || run.depts[0]?.id || '';
          const cellFontColor = hSw ? 'FF92400E' : hSp ? 'FF0F766E' : hBk ? 'FF0369A1' : hFx ? 'FF5B21B6' : 'FF0F172A';
          const baseCellFont: Partial<ExcelJS.Font> = {
            name: 'Calibri',
            size: sz(11),
            bold: true,
            color: { argb: cellFontColor },
          };
          const richParts: ExcelJS.RichText[] = [];
          let hasRich = false;
          const plainLines: string[] = [];
          run.asgs.forEach((a, idx) => {
            const info = formatAssignmentTags(a, refDeptId, schedule, state, run.span, displayOptions);
            const mainText = cellTxt(`${info.prefix}${info.techName}${info.tags.length ? ` (${info.tags.join(' · ')})` : ''}`);
            plainLines.push(info.manualNote ? `${mainText}\nCatatan: ${stripRichText(info.manualNote)}` : mainText);
            if (idx > 0) richParts.push({ text: '\n', font: baseCellFont });
            richParts.push({ text: mainText, font: baseCellFont });
            if (info.manualNote) {
              hasRich = true;
              const noteFont: Partial<ExcelJS.Font> = {
                name: 'Calibri',
                size: Math.max(8.5, sz(9.5)),
                bold: false,
                color: { argb: 'FF334155' },
              };
              const noteRt = toExcelRichTextOrPlain(info.manualNote, noteFont, 4);
              richParts.push({ text: '\nCatatan: ', font: { ...noteFont, bold: true } });
              if (typeof noteRt === 'string') {
                richParts.push({ text: noteRt, font: noteFont });
              } else {
                richParts.push(...noteRt.richText);
              }
            }
          });
          cell.value = hasRich ? { richText: richParts } : plainLines.join('\n');
          cell.font = baseCellFont;
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: hSw ? 'FFFEF9E7' : hSp ? 'FFF0FDFA' : hBk ? 'FFE0F2FE' : hFx ? 'FFF5F3FF' : bgH },
          };
          cell.alignment = { vertical: 'middle', horizontal: techAlign, wrapText: true };
        }
        ci += run.span;
      });

      cRow++;
    });

    colMinWidths = Array.from({ length: tCols + 1 }, (_, idx) => (idx === 1 ? 21 : 20));
    colDefaultWidths = Array.from({ length: tCols + 1 }, (_, idx) => (idx === 1 ? 23 : 24));
    colMaxWidths = Array.from({ length: tCols + 1 }, (_, idx) => (idx === 1 ? 30 : 42));
  } else if (isCompact) {
    const hr = ws.getRow(4);
    hr.values = (
      outputMode === 'shift'
        ? ['Jam Kerja Aktif', 'Lokasi Gedung', 'Nama Teknisi']
        : ['Lokasi Gedung', 'Jam Kerja Aktif', 'Nama Teknisi']
    ).map(colTxt);
    hr.eachCell((c) => {
      c.font = { name: 'Calibri', size: sz(11.5), bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
      c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      c.border = bThin;
    });

    let vi = 0;
    if (outputMode === 'shift') {
      buildModeShiftStructure(schedule, state, true).forEach((sg, si) => {
        const ss = cRow;
        const odd = (si + 1) % 2 === 1;
        const jl = fmtShift(sg.shiftMeta.label, sg.shiftMeta.start, sg.shiftMeta.end);
        if (!sg.buildingBlocks.length) {
          const bg = odd ? (vi % 2 ? 'FFF8FAFC' : 'FFFFFFFF') : vi % 2 ? 'FFE4EEFE' : 'FFEFF6FF';
          const r = ws.getRow(cRow);
          r.values = [jl, rowTxt('—'), cellTxt('—')];
          r.eachCell((c, cn) => {
            c.border = bThin;
            c.font = { name: 'Calibri', size: sz(cn === 1 ? 11.5 : 11), bold: cn === 1 };
            c.alignment = { vertical: 'middle', horizontal: cn === 3 ? techAlign : 'left', wrapText: true };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
          });
          cRow++;
          vi++;
          return;
        }
        let runTechUid: string | null = null;
        let runStartRow = cRow;
        sg.buildingBlocks.forEach((bb) => {
          bb.deptBlocks.forEach((db) => {
            const ds = cRow;
            const bldgLabel = rowTxt(
              db.dept.isIndependentTech && db.dept.name
                ? `${bb.building}\n(${db.dept.name} · Independen)`
                : bb.building
            );
            (db.assigned.length ? db.assigned : [null]).forEach((a) => {
              const bg = odd ? (vi % 2 ? 'FFF8FAFC' : 'FFFFFFFF') : vi % 2 ? 'FFE4EEFE' : 'FFEFF6FF';
              const r = ws.getRow(cRow);
              if (!a) {
                if (runTechUid && cRow - 1 > runStartRow) {
                  mergeRange(runStartRow, 3, cRow - 1, 3);
                }
                runTechUid = null;
                runStartRow = cRow + 1;
                r.values = [jl, bldgLabel, cellTxt('(Belum ada teknisi)')];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 1 ? 11.5 : 11), bold: cn <= 2, italic: cn === 3 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 3 ? techAlign : 'left', wrapText: true };
                  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
                });
              } else {
                if (a.techUid !== runTechUid) {
                  if (runTechUid && cRow - 1 > runStartRow) {
                    mergeRange(runStartRow, 3, cRow - 1, 3);
                  }
                  runTechUid = a.techUid;
                  runStartRow = cRow;
                }
                const inf = formatAssignmentTags(a, db.dept.id, schedule, state, 1, displayOptions);
                const techVal = cellTxt(
                  `${inf.prefix}${inf.techName}${inf.tags.length ? `\n(${inf.tags.join(' · ')})` : ''}`
                );
                const techCellFont: Partial<ExcelJS.Font> = { name: 'Calibri', size: sz(11), bold: true };
                r.values = [
                  jl,
                  bldgLabel,
                  formatNoteSuffixForExcel([techVal], inf.manualNote, techCellFont),
                ];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 1 ? 11.5 : 11), bold: true };
                  c.alignment = { vertical: 'middle', horizontal: cn === 3 ? techAlign : 'left', wrapText: true };
                  c.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: inf.isSwapped && cn === 3 ? 'FFFEF9E7' : bg },
                  };
                });
              }
              cRow++;
              vi++;
            });
            if (cRow - 1 > ds) mergeRange(ds, 2, cRow - 1, 2);
          });
        });
        if (runTechUid && cRow - 1 > runStartRow) {
          mergeRange(runStartRow, 3, cRow - 1, 3);
        }
        if (cRow - 1 > ss) mergeRange(ss, 1, cRow - 1, 1);
      });
      colMinWidths = [0, 22, 22, 30];
      colDefaultWidths = [0, 24, 26, 36];
      colMaxWidths = [0, 30, 36, 54];
    } else {
      let dn = 0;
      bData.forEach((bg) => {
        bg.deptBlocks.forEach((db) => {
          dn++;
          const ds = cRow;
          const odd = dn % 2 === 1;
          const bldgLabel = rowTxt(
            db.dept.isIndependentTech
              ? `${bg.building}\n(${db.dept.name} · Independen)`
              : !bg.isMergedBuilding && bg.deptBlocks.some((x) => x.dept.isIndependentTech)
                ? `${bg.building}\n(Umum / Reguler)`
                : bg.building
          );
          const targetDeptId = db.dept.compactDeptIds?.[0] || db.dept.id;
          db.shiftBlocks.forEach((sb) => {
            const ss = cRow;
            const jl = fmtShift(sb.label);
            (sb.assigned.length ? sb.assigned : [null]).forEach((a) => {
              const bgc = odd ? (vi % 2 ? 'FFF8FAFC' : 'FFFFFFFF') : vi % 2 ? 'FFE4EEFE' : 'FFEFF6FF';
              const r = ws.getRow(cRow);
              if (!a) {
                r.values = [bldgLabel, jl, cellTxt('(Belum ada teknisi)')];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 2 ? 11.5 : 11), bold: cn <= 2, italic: cn === 3 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 3 ? techAlign : 'left', wrapText: true };
                  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgc } };
                });
              } else {
                const inf = formatAssignmentTags(a, targetDeptId, schedule, state, 1, displayOptions);
                const techVal = cellTxt(
                  `${inf.prefix}${inf.techName}${inf.tags.length ? `\n(${inf.tags.join(' · ')})` : ''}`
                );
                const techCellFont: Partial<ExcelJS.Font> = { name: 'Calibri', size: sz(11), bold: true };
                r.values = [
                  bldgLabel,
                  jl,
                  formatNoteSuffixForExcel([techVal], inf.manualNote, techCellFont),
                ];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 2 ? 11.5 : 11), bold: true };
                  c.alignment = { vertical: 'middle', horizontal: cn === 3 ? techAlign : 'left', wrapText: true };
                  c.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: inf.isSwapped && cn === 3 ? 'FFFEF9E7' : bgc },
                  };
                });
              }
              cRow++;
              vi++;
            });
            if (cRow - 1 > ss) mergeRange(ss, 2, cRow - 1, 2);
          });
          if (cRow - 1 > ds) mergeRange(ds, 1, cRow - 1, 1);
        });
      });
      colMinWidths = [0, 22, 22, 30];
      colDefaultWidths = [0, 26, 24, 36];
      colMaxWidths = [0, 36, 30, 54];
    }
  } else {
    const hr = ws.getRow(4);
    hr.values = (
      outputMode === 'shift'
        ? ['Jam Kerja Aktif', 'Lokasi Gedung', 'Bagian Produksi', 'Nama Teknisi', 'Keterangan']
        : ['Lokasi Gedung', 'Bagian Produksi', 'Jam Kerja Aktif', 'Nama Teknisi', 'Keterangan']
    ).map(colTxt);
    hr.eachCell((c) => {
      c.font = { name: 'Calibri', size: sz(11.5), bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
      c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      c.border = bThin;
    });

    let vi = 0;
    if (outputMode === 'shift') {
      buildModeShiftStructure(schedule, state).forEach((sg, si) => {
        const ss = cRow;
        const odd = (si + 1) % 2 === 1;
        const jl = fmtShift(sg.shiftMeta.label, sg.shiftMeta.start, sg.shiftMeta.end);
        if (!sg.buildingBlocks.length) {
          const bg = odd ? (vi % 2 ? 'FFF8FAFC' : 'FFFFFFFF') : vi % 2 ? 'FFE4EEFE' : 'FFEFF6FF';
          const r = ws.getRow(cRow);
          r.values = [jl, rowTxt('—'), rowTxt('Tidak ada bagian dijadwalkan'), cellTxt('—'), cellTxt('-')];
          r.eachCell((c, cn) => {
            c.border = bThin;
            c.font = { name: 'Calibri', size: sz(cn === 1 ? 11.5 : 11), bold: cn === 1, italic: cn === 3 };
            c.alignment = { vertical: 'middle', horizontal: cn === 4 ? techAlign : 'left', wrapText: true };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
          });
          cRow++;
          vi++;
          return;
        }
        let runTechUid: string | null = null;
        let runStartRow = cRow;
        sg.buildingBlocks.forEach((bb) => {
          const bs = cRow;
          bb.deptBlocks.forEach((db) => {
            const ds = cRow;
            (db.assigned.length ? db.assigned : [null]).forEach((a) => {
              const bg = odd ? (vi % 2 ? 'FFF8FAFC' : 'FFFFFFFF') : vi % 2 ? 'FFE4EEFE' : 'FFEFF6FF';
              const r = ws.getRow(cRow);
              if (!a) {
                if (runTechUid && cRow - 1 > runStartRow) {
                  mergeRange(runStartRow, 4, cRow - 1, 4);
                  mergeRange(runStartRow, 5, cRow - 1, 5);
                }
                runTechUid = null;
                runStartRow = cRow + 1;
                r.values = [jl, rowTxt(bb.building), rowTxt(db.dept.name), cellTxt('(Belum ada teknisi)'), cellTxt('-')];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 1 ? 11.5 : 11), bold: cn === 1, italic: cn === 4 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 4 ? techAlign : 'left', wrapText: true };
                  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
                });
              } else {
                if (a.techUid !== runTechUid) {
                  if (runTechUid && cRow - 1 > runStartRow) {
                    mergeRange(runStartRow, 4, cRow - 1, 4);
                    mergeRange(runStartRow, 5, cRow - 1, 5);
                  }
                  runTechUid = a.techUid;
                  runStartRow = cRow;
                }
                const inf = formatAssignmentTags(a, db.dept.id, schedule, state, 1, displayOptions);
                const noteFont: Partial<ExcelJS.Font> = { name: 'Calibri', size: sz(10.5), bold: false, color: { argb: 'FF334155' } };
                const ketVal =
                  inf.tags.length || inf.manualNote
                    ? formatNoteSuffixForExcel(
                        inf.tags.length ? [cellTxt(inf.tags.join(' | '))] : [],
                        inf.manualNote,
                        noteFont,
                        ' | Catatan: '
                      )
                    : cellTxt('-');
                r.values = [
                  jl,
                  rowTxt(bb.building),
                  rowTxt(db.dept.name),
                  cellTxt(`${inf.prefix}${inf.techName}`),
                  ketVal,
                ];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 1 ? 11.5 : 11), bold: cn <= 4 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 4 ? techAlign : 'left', wrapText: true };
                  c.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: inf.isSwapped && cn >= 4 ? 'FFFEF9E7' : bg },
                  };
                });
              }
              cRow++;
              vi++;
            });
            if (cRow - 1 > ds) mergeRange(ds, 3, cRow - 1, 3);
          });
          if (cRow - 1 > bs) mergeRange(bs, 2, cRow - 1, 2);
        });
        if (runTechUid && cRow - 1 > runStartRow) {
          mergeRange(runStartRow, 4, cRow - 1, 4);
          mergeRange(runStartRow, 5, cRow - 1, 5);
        }
        if (cRow - 1 > ss) mergeRange(ss, 1, cRow - 1, 1);
      });
      colMinWidths = [0, 21, 16, 22, 22, 30];
      colDefaultWidths = [0, 23, 18, 25, 25, 36];
      colMaxWidths = [0, 30, 26, 36, 36, 56];
    } else {
      let dn = 0;
      bData.forEach((bg) => {
        const bs = cRow;
        bg.deptBlocks.forEach((db) => {
          dn++;
          const ds = cRow;
          const odd = dn % 2 === 1;
          const rawDName = db.dept.isMergedPlaceholder ? 'Semua Bagian (Gabungan)' : db.dept.name;
          const dName = rowTxt(
            showDeptPriority && db.dept.priorityTier === 'critical'
              ? `${rawDName} · Prioritas Kritis`
              : rawDName
          );
          db.shiftBlocks.forEach((sb) => {
            const ss = cRow;
            const jl = fmtShift(sb.label);
            (sb.assigned.length ? sb.assigned : [null]).forEach((a) => {
              const bgc = odd ? (vi % 2 ? 'FFF8FAFC' : 'FFFFFFFF') : vi % 2 ? 'FFE4EEFE' : 'FFEFF6FF';
              const r = ws.getRow(cRow);
              if (!a) {
                r.values = [rowTxt(bg.building), dName, jl, cellTxt('(Belum ada teknisi)'), cellTxt('-')];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 3 ? 11.5 : 11), bold: cn <= 3, italic: cn === 4 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 4 ? techAlign : 'left', wrapText: true };
                  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgc } };
                });
              } else {
                const inf = formatAssignmentTags(a, db.dept.id, schedule, state, 1, displayOptions);
                const noteFont: Partial<ExcelJS.Font> = { name: 'Calibri', size: sz(10.5), bold: false, color: { argb: 'FF334155' } };
                const ketVal =
                  inf.tags.length || inf.manualNote
                    ? formatNoteSuffixForExcel(
                        inf.tags.length ? [cellTxt(inf.tags.join(' | '))] : [],
                        inf.manualNote,
                        noteFont,
                        ' | Catatan: '
                      )
                    : cellTxt('-');
                r.values = [
                  rowTxt(bg.building),
                  dName,
                  jl,
                  cellTxt(`${inf.prefix}${inf.techName}`),
                  ketVal,
                ];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 3 ? 11.5 : 11), bold: cn <= 4 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 4 ? techAlign : 'left', wrapText: true };
                  c.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: inf.isSwapped && cn >= 4 ? 'FFFEF9E7' : bgc },
                  };
                });
              }
              cRow++;
              vi++;
            });
            if (cRow - 1 > ss) mergeRange(ss, 3, cRow - 1, 3);
          });
          if (cRow - 1 > ds) mergeRange(ds, 2, cRow - 1, 2);
        });
        if (cRow - 1 > bs) mergeRange(bs, 1, cRow - 1, 1);
      });
      colMinWidths = [0, 16, 22, 21, 22, 30];
      colDefaultWidths = [0, 18, 25, 23, 25, 36];
      colMaxWidths = [0, 26, 36, 30, 36, 56];
    }
  }

  const tableEndRow = Math.max(4, cRow - 1);

  // Keterangan Tukar Shift (bila aktif dan ada data)
  if (showSwapStatus && schedule.swaps && schedule.swaps.length > 0) {
    ws.getRow(cRow).height = 8;
    cRow++;

    mergeRange(cRow, 1, cRow, tCols);
    for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
    const sh = ws.getCell(cRow, 1);
    sh.value = 'Keterangan Tukar Shift (⇄):';
    sh.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF92400E' } };
    sh.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
    sh.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cRow++;

    const swapLines = schedule.swaps.map((sw) => {
      const names = sw.participants
        .map((id) => `⇄ ${state.technicians.find((t) => t.uid === id)?.name || '-'}`)
        .join(' → ');
      return `• ${names}${sw.note ? ` — ${sw.note}` : ''}`;
    });
    mergeRange(cRow, 1, cRow, tCols);
    for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
    const sbCell = ws.getCell(cRow, 1);
    sbCell.value = swapLines.join('\n');
    sbCell.font = { name: 'Calibri', size: 10.5, bold: false, color: { argb: 'FF78350F' } };
    sbCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
    sbCell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
    cRow++;
  }

  // Catatan Tambahan Umum
  const noteColumns = getGeneralNoteColumns(schedule);
  if (noteColumns.length > 0) {
    ws.getRow(cRow).height = 8;
    cRow++;

    mergeRange(cRow, 1, cRow, tCols);
    for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
    const nh = ws.getCell(cRow, 1);
    nh.value = 'Catatan Tambahan:';
    nh.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF1E3A8A' } };
    nh.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
    nh.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cRow++;

    const noteBodyFont: Partial<ExcelJS.Font> = {
      name: 'Consolas',
      size: 10,
      bold: false,
      color: { argb: 'FF1E293B' },
    };

    const isNoteRightPos = schedule.generalNotePosition === 'right';
    if (isNoteRightPos || noteColumns.length === 1 || tCols < noteColumns.length) {
      const joinedRaw = noteColumns.join('\n\n');
      mergeRange(cRow, 1, cRow, tCols);
      for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
      const nc = ws.getCell(cRow, 1);
      nc.value = toExcelRichTextOrPlain(joinedRaw, noteBodyFont, 4);
      nc.font = noteBodyFont;
      nc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      nc.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
      cRow++;
    } else {
      const n = noteColumns.length;
      const baseSpan = Math.floor(tCols / n);
      const remainder = tCols % n;
      let curCol = 1;
      noteColumns.forEach((rawCol, i) => {
        const span = baseSpan + (i < remainder ? 1 : 0);
        const scCol = curCol;
        const ecCol = curCol + span - 1;
        mergeRange(cRow, scCol, cRow, ecCol);
        for (let c = scCol; c <= ecCol; c++) ws.getCell(cRow, c).border = bThin;
        const cell = ws.getCell(cRow, scCol);
        cell.value = toExcelRichTextOrPlain(rawCol, noteBodyFont, 4);
        cell.font = noteBodyFont;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        curCol = ecCol + 1;
      });
      cRow++;
    }
  }

  // Jadwal Lembur Teknisi (bila ada rencana lembur pada minggu ini)
  if (Array.isArray(schedule.overtimes) && schedule.overtimes.length > 0) {
    const sortedOvertimes = [...schedule.overtimes].sort(
      (a, b) =>
        a.startDate.localeCompare(b.startDate) ||
        a.startTime.localeCompare(b.startTime) ||
        a.createdAt.localeCompare(b.createdAt)
    );

    sortedOvertimes.forEach((plan) => {
      ws.getRow(cRow).height = 8;
      cRow++;

      mergeRange(cRow, 1, cRow, tCols);
      for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
      const otHeader = ws.getCell(cRow, 1);
      otHeader.value = `JADWAL LEMBUR · ${plan.dayType.toUpperCase()} — ${formatOvertimePlanPeriod(plan)}${
        plan.reason ? ` (${plan.reason})` : ''
      }`;
      otHeader.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF92400E' } };
      otHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      otHeader.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      cRow++;

      const distinctShifts = getDistinctShiftKeysFromPlan(plan);
      const isSingleShift = distinctShifts.length <= 1;

      if (!plan.assignments || plan.assignments.length === 0) {
        mergeRange(cRow, 1, cRow, tCols);
        for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
        const emptyCell = ws.getCell(cRow, 1);
        emptyCell.value = 'Belum ada teknisi lembur pada jadwal ini.';
        emptyCell.font = { name: 'Calibri', size: 10.5, italic: true, color: { argb: 'FF64748B' } };
        emptyCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
        cRow++;
        return;
      }

      if (isSingleShift) {
        const firstAsg = plan.assignments[0];
        if (firstAsg) {
          mergeRange(cRow, 1, cRow, tCols);
          for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
          const shCell = ws.getCell(cRow, 1);
          shCell.value = `Jam Kerja: ${firstAsg.shiftLabel}`;
          shCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF1E3A8A' } };
          shCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
          shCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          cRow++;
        }

        plan.assignments.forEach((asg, aIdx) => {
          const tech = state.technicians.find((t) => t.uid === asg.techUid);
          const techName = tech?.name || '(Teknisi Dihapus)';
          const areaText = asg.isMergedBuildingSlot
            ? `${asg.buildingName} (Gabungan)`
            : `${asg.buildingName} · ${asg.deptLabel}`;
          const baseFont: Partial<ExcelJS.Font> = {
            name: 'Calibri',
            size: 10.5,
            bold: false,
            color: { argb: 'FF0F172A' },
          };
          const richParts: ExcelJS.RichText[] = [
            { text: '• Bagian: ', font: { ...baseFont, color: { argb: 'FF475569' } } },
            { text: `${areaText}   |   `, font: { ...baseFont, bold: true } },
            { text: 'Teknisi: ', font: { ...baseFont, color: { argb: 'FF475569' } } },
            { text: `${techName}`, font: { ...baseFont, bold: true, color: { argb: 'FF1E3A8A' } } },
            { text: '   |   Catatan: ', font: { ...baseFont, color: { argb: 'FF475569' } } },
          ];
          const trimmedNote = asg.note?.trim() || '';
          if (trimmedNote) {
            const noteRt = toExcelRichTextOrPlain(trimmedNote, baseFont, 4);
            if (typeof noteRt === 'string') {
              richParts.push({ text: noteRt, font: baseFont });
            } else {
              richParts.push(...noteRt.richText);
            }
          } else {
            richParts.push({ text: '-', font: { ...baseFont, color: { argb: 'FF94A3B8' } } });
          }

          mergeRange(cRow, 1, cRow, tCols);
          for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
          const lineCell = ws.getCell(cRow, 1);
          lineCell.value = { richText: richParts };
          lineCell.font = baseFont;
          lineCell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: aIdx % 2 === 0 ? 'FFFFFFFF' : 'FFFFFBEB' },
          };
          lineCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          cRow++;
        });
      } else {
        // Multi-shift overtime table aligned within 1..tCols
        type ColSpan = { c1: number; c2: number };
        const spans: ColSpan[] = [];
        if (tCols >= 4) {
          const rest = tCols - 1;
          const w2 = Math.max(1, Math.floor(rest / 3));
          const w3 = Math.max(1, Math.floor((rest - w2) / 2));
          spans.push(
            { c1: 1, c2: 1 },
            { c1: 2, c2: 1 + w2 },
            { c1: 2 + w2, c2: 1 + w2 + w3 },
            { c1: 2 + w2 + w3, c2: tCols }
          );
        } else if (tCols === 3) {
          spans.push({ c1: 1, c2: 1 }, { c1: 2, c2: 2 }, { c1: 3, c2: 3 });
        } else {
          spans.push({ c1: 1, c2: 1 }, { c1: 2, c2: tCols });
        }

        const headers =
          tCols >= 4
            ? ['Jam Kerja', 'Bagian Lembur', 'Teknisi', 'Catatan / Keterangan']
            : tCols === 3
              ? ['Jam Kerja', 'Bagian Lembur', 'Teknisi & Catatan']
              : ['Jam Kerja & Bagian', 'Teknisi & Catatan'];

        headers.forEach((hTitle, hIdx) => {
          const sp = spans[hIdx];
          mergeRange(cRow, sp.c1, cRow, sp.c2);
          for (let c = sp.c1; c <= sp.c2; c++) ws.getCell(cRow, c).border = bThin;
          const hc = ws.getCell(cRow, sp.c1);
          hc.value = hTitle;
          hc.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
          hc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
          hc.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        });
        cRow++;

        plan.assignments.forEach((asg, aIdx) => {
          const tech = state.technicians.find((t) => t.uid === asg.techUid);
          const techName = tech?.name || '(Teknisi Dihapus)';
          const areaText = asg.isMergedBuildingSlot
            ? `${asg.buildingName} (Gabungan)`
            : `${asg.buildingName} · ${asg.deptLabel}`;
          const rowFill = aIdx % 2 === 0 ? 'FFFFFFFF' : 'FFF8FAFC';
          const trimmedNote = asg.note?.trim() || '';
          const cellFont: Partial<ExcelJS.Font> = {
            name: 'Calibri',
            size: 10.5,
            bold: false,
            color: { argb: 'FF1E293B' },
          };

          const setSpanCell = (spIdx: number, val: ExcelJS.CellValue, bold = false, colorArgb = 'FF0F172A') => {
            const sp = spans[spIdx];
            mergeRange(cRow, sp.c1, cRow, sp.c2);
            for (let c = sp.c1; c <= sp.c2; c++) ws.getCell(cRow, c).border = bThin;
            const c = ws.getCell(cRow, sp.c1);
            c.value = val;
            c.font = { name: 'Calibri', size: 10.5, bold, color: { argb: colorArgb } };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFill } };
            c.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
          };

          if (tCols >= 4) {
            setSpanCell(0, asg.shiftLabel, true, 'FF1E3A8A');
            setSpanCell(1, areaText, true, 'FF1E293B');
            setSpanCell(2, techName, true, 'FF0F172A');
            setSpanCell(
              3,
              trimmedNote ? toExcelRichTextOrPlain(trimmedNote, cellFont, 4) : '-',
              false,
              trimmedNote ? 'FF334155' : 'FF94A3B8'
            );
          } else if (tCols === 3) {
            setSpanCell(0, asg.shiftLabel, true, 'FF1E3A8A');
            setSpanCell(1, areaText, true, 'FF1E293B');
            setSpanCell(
              2,
              trimmedNote
                ? formatNoteSuffixForExcel([techName], trimmedNote, { ...cellFont, bold: true })
                : techName,
              true,
              'FF0F172A'
            );
          } else {
            setSpanCell(0, `${asg.shiftLabel}\n${areaText}`, true, 'FF1E3A8A');
            setSpanCell(
              1,
              trimmedNote
                ? formatNoteSuffixForExcel([techName], trimmedNote, { ...cellFont, bold: true })
                : techName,
              true,
              'FF0F172A'
            );
          }
          cRow++;
        });
      }
    });
  }

  const lastContentRow = Math.max(tableEndRow, cRow - 1);

  autoFitScheduleSheet(ws, tCols, merges, {
    headerStartRow: 4,
    tableEndRow,
    lastContentRow,
    colMinWidths,
    colMaxWidths,
    colDefaultWidths,
    minTotalTableChars: outputMode === 'matrix' ? 88 : 96,
    baseFontPt: sz(11),
  });

  ws.pageSetup = {
    paperSize: 9,
    orientation: tCols >= 5 ? 'landscape' : 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: {
      left: 0.35,
      right: 0.35,
      top: 0.45,
      bottom: 0.45,
      header: 0.2,
      footer: 0.2,
    },
  };

  sanitizeWorksheetStrings(ws);
  return ws;
}

function appendTransitionAndSwapSheets(
  wb: ExcelJS.Workbook,
  schedule: ScheduleRecord,
  state: AppState
): void {
  const bThin: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };

  // Sheet 2: Pergeseran Shift Teknisi (minggu aktif)
  const transitions = buildTechTransitionLogs(state).filter((t) => t.scheduleId === schedule.id);
  if (transitions.length) {
    const wsTr = wb.addWorksheet('Pergeseran Shift Teknisi', {
      views: [{ state: 'frozen', ySplit: 1, showGridLines: true }],
    });
    const hRow = wsTr.addRow([
      'ID',
      'Nama Teknisi',
      'Peran',
      'Shift Minggu Lalu',
      'Lokasi Lalu',
      'Shift Minggu Ini',
      'Lokasi Sekarang',
      'Jenis Pergeseran',
      'Catatan',
    ]);
    hRow.height = 24;
    hRow.eachCell((c) => {
      c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      c.border = bThin;
    });
    transitions.forEach((tr) => {
      const r = wsTr.addRow([
        tr.empId,
        tr.techName,
        tr.role === 'leader' ? 'Leader' : 'Teknisi',
        tr.prevShiftLabel,
        tr.prevLocation,
        tr.currShiftLabel,
        tr.currLocation,
        tr.categoryLabel,
        tr.note,
      ]);
      r.eachCell((c) => {
        c.font = { name: 'Calibri', size: 10.5 };
        c.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        c.border = bThin;
      });
    });
    autoFitScheduleSheet(wsTr, 9, [], {
      headerStartRow: 1,
      tableEndRow: wsTr.rowCount,
      lastContentRow: wsTr.rowCount,
      colMinWidths: [0, 10, 20, 11, 20, 24, 20, 24, 18, 28],
      colDefaultWidths: [0, 12, 22, 12, 24, 28, 24, 28, 19, 32],
      colMaxWidths: [0, 16, 30, 14, 30, 36, 30, 36, 24, 52],
      baseFontPt: 10.5,
    });
    wsTr.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    sanitizeWorksheetStrings(wsTr);
  }

  // Sheet 3: Log Tukar Shift
  const wLogs = (state.swapLogs || []).filter((l) => l.scheduleId === schedule.id);
  if (wLogs.length) {
    const wsSw = wb.addWorksheet('Log Tukar Shift', {
      views: [{ state: 'frozen', ySplit: 1, showGridLines: true }],
    });
    const hRow = wsSw.addRow(['No', 'Waktu', 'Week', 'Detail Pergeseran', 'Catatan', 'Status']);
    hRow.height = 24;
    hRow.eachCell((c) => {
      c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB45309' } };
      c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      c.border = bThin;
    });
    wLogs.forEach((l, i) => {
      const detail = (l.steps || [])
        .map((st) => `${st.techName} (${st.fromLocation} · ${st.fromShift}) -> ${st.toTechName}`)
        .join('\n');
      const r = wsSw.addRow([
        i + 1,
        new Date(l.timestamp).toLocaleString('id-ID'),
        `W#${l.weekNumber}/${l.year}`,
        detail || '-',
        l.note || '-',
        l.status,
      ]);
      r.eachCell((c, cn) => {
        c.font = { name: 'Calibri', size: 10.5 };
        c.alignment = { vertical: 'middle', horizontal: cn === 1 ? 'center' : 'left', wrapText: true };
        c.border = bThin;
      });
    });
    autoFitScheduleSheet(wsSw, 6, [], {
      headerStartRow: 1,
      tableEndRow: wsSw.rowCount,
      lastContentRow: wsSw.rowCount,
      colMinWidths: [0, 6, 18, 12, 38, 22, 12],
      colDefaultWidths: [0, 6, 20, 13, 52, 26, 14],
      colMaxWidths: [0, 8, 24, 16, 68, 42, 16],
      baseFontPt: 10.5,
    });
    wsSw.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    sanitizeWorksheetStrings(wsSw);
  }
}

function buildYearlySummaryWorksheet(
  wb: ExcelJS.Workbook,
  targetYear: number,
  schedulesDesc: ScheduleRecord[],
  state: AppState
): ExcelJS.Worksheet {
  const sheetName = `Ringkasan ${targetYear}`;
  const existing = wb.getWorksheet(sheetName);
  if (existing) wb.removeWorksheet(existing.id);

  const ws = wb.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
  });

  const bThin: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };

  const merges: CellMergeRect[] = [];
  const mergeRange = (r1: number, c1: number, r2: number, c2: number) => {
    if (r2 > r1 || c2 > c1) {
      ws.mergeCells(r1, c1, r2, c2);
      merges.push({ r1, c1, r2, c2 });
    }
  };

  const styleCfg = normalizeOutputStyleConfig(state.outputStyleConfig);
  const tCols = 8;

  mergeRange(1, 1, 1, tCols);
  const tCell = ws.getCell(1, 1);
  tCell.value = `ARSIP JADWAL TAHUN ${targetYear} — ${styleCfg.outputTitle}`;
  tCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  tCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  tCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  ws.getRow(1).height = 30;

  mergeRange(2, 1, 2, tCols);
  const sCell = ws.getCell(2, 1);
  sCell.value = `Total ${schedulesDesc.length} minggu tercatat (diurutkan dari jadwal terbaru di tab paling depan)`;
  sCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF1E293B' } };
  sCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
  sCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  ws.getRow(2).height = 22;
  ws.getRow(3).height = 8;

  const hRow = ws.getRow(4);
  hRow.values = [
    'Sheet Week',
    'Periode Jadwal',
    'Teknisi Bertugas',
    'Tugas Khusus / Cuti',
    'Tukar Shift',
    'Lembur',
    'Ringkasan Catatan Umum',
    'Terakhir Disimpan',
  ];
  hRow.eachCell((c) => {
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = bThin;
  });

  let cRow = 5;
  schedulesDesc.forEach((sch, idx) => {
    const eff = getEffectiveAssignments(sch);
    const uniqueTechs = new Set(eff.map((a) => a.techUid)).size;
    const otPlans = sch.overtimes || [];
    const otAsgCount = otPlans.reduce((sum, p) => sum + (p.assignments?.length || 0), 0);
    const otSummary = otPlans.length > 0 ? `${otPlans.length} jadwal (${otAsgCount} org)` : '0';
    const noteCols = getGeneralNoteColumns(sch);
    const plainNote = noteCols.length
      ? noteCols.map((n) => stripRichText(n).trim()).filter(Boolean).join('\n')
      : '-';
    const bg = idx % 2 === 0 ? 'FFFFFFFF' : 'FFF8FAFC';

    const r = ws.getRow(cRow);
    r.values = [
      getWeekSheetName(sch.weekNumber, sch.year),
      formatSchedulePeriodText(sch, state),
      uniqueTechs,
      sch.specialAssignments?.length || 0,
      sch.swaps?.length || 0,
      otSummary,
      plainNote,
      sch.createdAt ? new Date(sch.createdAt).toLocaleString('id-ID') : '-',
    ];
    r.eachCell((c, cn) => {
      c.border = bThin;
      c.font = { name: 'Calibri', size: 10.5, bold: cn === 1 };
      c.alignment = {
        vertical: 'middle',
        horizontal: cn === 1 || (cn >= 3 && cn <= 6) ? 'center' : 'left',
        wrapText: true,
      };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
    });
    cRow++;
  });

  autoFitScheduleSheet(ws, tCols, merges, {
    headerStartRow: 4,
    tableEndRow: Math.max(4, cRow - 1),
    lastContentRow: Math.max(4, cRow - 1),
    colMinWidths: [0, 14, 28, 15, 16, 12, 16, 32, 20],
    colDefaultWidths: [0, 15, 34, 16, 18, 13, 19, 44, 22],
    colMaxWidths: [0, 18, 46, 18, 20, 15, 24, 62, 26],
    baseFontPt: 10.5,
  });

  ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  sanitizeWorksheetStrings(ws);
  return ws;
}

function reorderArchiveWorkbookSheets(wb: ExcelJS.Workbook, targetYear: number): void {
  const weekEntries: Array<{ ws: ExcelJS.Worksheet; score: number }> = [];
  const summarySheets: ExcelJS.Worksheet[] = [];
  const otherSheets: ExcelJS.Worksheet[] = [];

  for (const ws of wb.worksheets) {
    const parsed = parseWeekFromSheetName(ws.name);
    if (parsed) {
      weekEntries.push({ ws, score: parsed.year * 100 + parsed.week });
    } else if (/^Ringkasan(?:\s+\d{4})?$/i.test(ws.name.trim())) {
      summarySheets.push(ws);
    } else {
      otherSheets.push(ws);
    }
  }

  // Sort newest week first (largest year*100 + week at index 0)
  weekEntries.sort((a, b) => b.score - a.score);
  // Put targetYear summary right before other summary sheets
  summarySheets.sort((a, b) => {
    const aMatch = a.name.trim() === `Ringkasan ${targetYear}` ? 0 : 1;
    const bMatch = b.name.trim() === `Ringkasan ${targetYear}` ? 0 : 1;
    return aMatch - bMatch;
  });

  const ordered = [
    ...weekEntries.map((e) => e.ws),
    ...summarySheets,
    ...otherSheets,
  ];
  ordered.forEach((ws, idx) => {
    (ws as ExcelJS.Worksheet & { orderNo: number }).orderNo = idx;
  });
  wb.views = [
    {
      x: 0,
      y: 0,
      width: 10000,
      height: 20000,
      firstSheet: 0,
      activeTab: 0,
      visibility: 'visible',
    },
  ];
}

export async function exportScheduleToExcel(
  schedule: ScheduleRecord,
  state: AppState,
  outputMode: OutputMode,
  displayOptions?: OutputDisplayOptions,
  isCompact = false
): Promise<string> {
  const fileName = `Jadwal_Shift_W${schedule.weekNumber}_${schedule.year}.xlsx`;
  const wb = new ExcelJS.Workbook();

  buildScheduleWorksheet(wb, 'Jadwal Shift', schedule, state, outputMode, displayOptions, isCompact);
  appendTransitionAndSwapSheets(wb, schedule, state);

  const buf = await wb.xlsx.writeBuffer();
  triggerExcelDownload(buf, fileName);
  return fileName;
}

export async function exportYearlyArchiveToExcel(
  targetYear: number,
  state: AppState,
  outputMode: OutputMode,
  displayOptions?: OutputDisplayOptions,
  isCompact = false,
  includeSummarySheet = true
): Promise<{ fileName: string; weekCount: number }> {
  const yearSchedules = state.history
    .filter((h) => h.year === targetYear)
    .sort((a, b) => {
      if (b.weekNumber !== a.weekNumber) return b.weekNumber - a.weekNumber;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  if (yearSchedules.length === 0) {
    throw new Error(`Belum ada jadwal tersimpan untuk tahun ${targetYear}.`);
  }

  // Deduplicate by weekNumber (keep most recent entry)
  const seenWeeks = new Set<number>();
  const uniqueSchedules: ScheduleRecord[] = [];
  for (const sch of yearSchedules) {
    if (seenWeeks.has(sch.weekNumber)) continue;
    seenWeeks.add(sch.weekNumber);
    uniqueSchedules.push(sch);
  }

  const wb = new ExcelJS.Workbook();
  for (const sch of uniqueSchedules) {
    const sName = getWeekSheetName(sch.weekNumber, sch.year);
    buildScheduleWorksheet(wb, sName, sch, state, outputMode, displayOptions, isCompact);
  }

  if (includeSummarySheet) {
    buildYearlySummaryWorksheet(wb, targetYear, uniqueSchedules, state);
  }

  reorderArchiveWorkbookSheets(wb, targetYear);

  const fileName = `Arsip_Jadwal_Shift_${targetYear}.xlsx`;
  const buf = await wb.xlsx.writeBuffer();
  triggerExcelDownload(buf, fileName);
  return { fileName, weekCount: uniqueSchedules.length };
}

async function applyScheduleUpdateToExistingWorkbookBuffer(
  existingBuffer: ArrayBuffer,
  schedule: ScheduleRecord,
  state: AppState,
  outputMode: OutputMode,
  displayOptions?: OutputDisplayOptions,
  isCompact = false,
  options: {
    syncMissingWeeksOfYear?: boolean;
    includeSummarySheet?: boolean;
  } = {}
): Promise<{
  buffer: ArrayBuffer;
  updatedWeeks: number[];
  totalWeekSheets: number;
  preservedOtherSheets: number;
}> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(existingBuffer);

  const targetYear = schedule.year;
  const schedulesToWrite: ScheduleRecord[] = [schedule];
  const existingWeeksInFile = new Set<number>();

  wb.worksheets.forEach((ws) => {
    const parsed = parseWeekFromSheetName(ws.name);
    if (parsed && parsed.year === targetYear) {
      existingWeeksInFile.add(parsed.week);
    }
  });

  if (options.syncMissingWeeksOfYear) {
    const candidates = state.history
      .filter((h) => h.year === targetYear && h.weekNumber !== schedule.weekNumber)
      .sort((a, b) => b.weekNumber - a.weekNumber);
    const added = new Set<number>([schedule.weekNumber]);
    for (const h of candidates) {
      if (!existingWeeksInFile.has(h.weekNumber) && !added.has(h.weekNumber)) {
        schedulesToWrite.push(h);
        added.add(h.weekNumber);
      }
    }
  }

  // Replace or add each target week sheet while preserving all untouched sheets
  const updatedWeeks: number[] = [];
  for (const sch of schedulesToWrite) {
    const targetSheetName = getWeekSheetName(sch.weekNumber, sch.year);
    const toRemoveIds: number[] = [];
    wb.worksheets.forEach((ws) => {
      const parsed = parseWeekFromSheetName(ws.name);
      if (
        ws.name.trim().toLowerCase() === targetSheetName.toLowerCase() ||
        (parsed && parsed.year === sch.year && parsed.week === sch.weekNumber)
      ) {
        toRemoveIds.push(ws.id);
      }
    });
    toRemoveIds.forEach((id) => wb.removeWorksheet(id));
    buildScheduleWorksheet(wb, targetSheetName, sch, state, outputMode, displayOptions, isCompact);
    updatedWeeks.push(sch.weekNumber);
  }

  if (options.includeSummarySheet) {
    // Build summary from all weeks of targetYear currently in state.history (including updated schedule)
    const yearMap = new Map<number, ScheduleRecord>();
    state.history
      .filter((h) => h.year === targetYear)
      .forEach((h) => yearMap.set(h.weekNumber, h));
    yearMap.set(schedule.weekNumber, schedule);

    // Restrict summary rows to weeks present in the updated workbook for targetYear
    const weeksPresentNow = new Set<number>();
    wb.worksheets.forEach((ws) => {
      const parsed = parseWeekFromSheetName(ws.name);
      if (parsed && parsed.year === targetYear) weeksPresentNow.add(parsed.week);
    });
    const summarySchedules = [...yearMap.values()]
      .filter((sch) => weeksPresentNow.has(sch.weekNumber))
      .sort((a, b) => b.weekNumber - a.weekNumber);

    buildYearlySummaryWorksheet(wb, targetYear, summarySchedules, state);
  }

  reorderArchiveWorkbookSheets(wb, targetYear);

  let totalWeekSheets = 0;
  let preservedOtherSheets = 0;
  wb.worksheets.forEach((ws) => {
    if (parseWeekFromSheetName(ws.name)) totalWeekSheets++;
    else if (!/^Ringkasan(?:\s+\d{4})?$/i.test(ws.name.trim())) preservedOtherSheets++;
  });

  const outBuf = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  return {
    buffer: outBuf,
    updatedWeeks: updatedWeeks.sort((a, b) => b - a),
    totalWeekSheets,
    preservedOtherSheets,
  };
}

export async function updateExistingYearlyExcelFromFile(
  file: File,
  schedule: ScheduleRecord,
  state: AppState,
  outputMode: OutputMode,
  displayOptions?: OutputDisplayOptions,
  isCompact = false,
  options: {
    syncMissingWeeksOfYear?: boolean;
    includeSummarySheet?: boolean;
  } = {}
): Promise<YearlyExcelExportResult> {
  if (file.size > MAX_XLSX_UPLOAD_BYTES) {
    throw new Error('Ukuran file Excel melebihi batas maksimal 20 MB.');
  }
  const buf = await file.arrayBuffer();
  const res = await applyScheduleUpdateToExistingWorkbookBuffer(
    buf,
    schedule,
    state,
    outputMode,
    displayOptions,
    isCompact,
    options
  );
  triggerExcelDownload(res.buffer, file.name);
  return {
    fileName: file.name,
    savedInPlace: false,
    updatedWeeks: res.updatedWeeks,
    totalWeekSheets: res.totalWeekSheets,
    preservedOtherSheets: res.preservedOtherSheets,
  };
}

interface FsWritableStreamLike {
  write: (data: ArrayBuffer | Blob | Uint8Array) => Promise<void>;
  close: () => Promise<void>;
}

interface FsFileHandleLike {
  name: string;
  getFile: () => Promise<File>;
  createWritable?: () => Promise<FsWritableStreamLike>;
}

export async function updateExistingYearlyExcelViaPicker(
  schedule: ScheduleRecord,
  state: AppState,
  outputMode: OutputMode,
  displayOptions?: OutputDisplayOptions,
  isCompact = false,
  options: {
    syncMissingWeeksOfYear?: boolean;
    includeSummarySheet?: boolean;
  } = {}
): Promise<YearlyExcelExportResult | null> {
  const picker = (
    window as unknown as {
      showOpenFilePicker?: (opts?: {
        multiple?: boolean;
        types?: Array<{ description?: string; accept: Record<string, string[]> }>;
      }) => Promise<FsFileHandleLike[]>;
    }
  ).showOpenFilePicker;

  if (typeof picker !== 'function') {
    throw new Error('Browser tidak mendukung akses tulis langsung ke file lokal.');
  }

  let handles: FsFileHandleLike[];
  try {
    handles = await picker({
      multiple: false,
      types: [
        {
          description: 'Excel Workbook (.xlsx)',
          accept: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
          },
        },
      ],
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }

  const handle = handles?.[0];
  if (!handle) return null;

  const file = await handle.getFile();
  if (file.size > MAX_XLSX_UPLOAD_BYTES) {
    throw new Error('Ukuran file Excel melebihi batas maksimal 20 MB.');
  }
  const buf = await file.arrayBuffer();
  const res = await applyScheduleUpdateToExistingWorkbookBuffer(
    buf,
    schedule,
    state,
    outputMode,
    displayOptions,
    isCompact,
    options
  );

  let savedInPlace = false;
  if (typeof handle.createWritable === 'function') {
    try {
      const writable = await handle.createWritable();
      await writable.write(res.buffer);
      await writable.close();
      savedInPlace = true;
    } catch {
      savedInPlace = false;
    }
  }

  if (!savedInPlace) {
    triggerExcelDownload(res.buffer, file.name);
  }

  return {
    fileName: file.name,
    savedInPlace,
    updatedWeeks: res.updatedWeeks,
    totalWeekSheets: res.totalWeekSheets,
    preservedOtherSheets: res.preservedOtherSheets,
  };
}

const MODERN_COLOR_RE = /\b(?:oklch|oklab|lch|lab|color-mix|color)\(/i;

const COLOR_PROPS_TO_RESOLVE = [
  'color',
  'background-color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline-color',
  'text-decoration-color',
  'fill',
  'stroke',
  'caret-color',
  'column-rule-color',
  'accent-color',
  'stop-color',
  'flood-color',
  'lighting-color',
];

const COMPOSITE_COLOR_PROPS = [
  'box-shadow',
  'text-shadow',
  'background-image',
];

function replaceModernColorFunctions(
  input: string,
  resolve: (expr: string) => string
): string {
  if (!MODERN_COLOR_RE.test(input)) return input;
  const re = /\b(?:oklch|oklab|lch|lab|color-mix|color)\(/gi;
  let result = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input)) !== null) {
    const start = match.index;
    if (start < lastIdx) continue;
    let depth = 1;
    let i = start + match[0].length;
    while (i < input.length && depth > 0) {
      const ch = input[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      i++;
    }
    if (depth === 0) {
      const expr = input.slice(start, i);
      result += input.slice(lastIdx, start) + resolve(expr);
      lastIdx = i;
      re.lastIndex = i;
    }
  }
  result += input.slice(lastIdx);
  return result;
}

function createColorToRgbaConverter(doc: Document): {
  toRgba: (raw: string) => string;
  cleanup: () => void;
} {
  const cache = new Map<string, string>();
  const canvas = doc.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const probe = doc.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:fixed;left:-9999px;top:-9999px;width:0;height:0;pointer-events:none;visibility:hidden;';
  doc.body.appendChild(probe);

  const win = doc.defaultView;

  const toRgba = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return trimmed;
    if (/^(?:rgb|rgba)\(/i.test(trimmed) || /^#[0-9a-f]{3,8}$/i.test(trimmed)) {
      return trimmed;
    }
    const cached = cache.get(trimmed);
    if (cached !== undefined) return cached;

    let candidate = trimmed;
    if (win && /color-mix\(|var\(/i.test(candidate)) {
      try {
        probe.style.color = '';
        probe.style.color = candidate;
        const computed = win.getComputedStyle(probe).color;
        if (computed) candidate = computed;
      } catch {
        // ignore probe error
      }
    }

    if (/^(?:rgb|rgba)\(/i.test(candidate)) {
      cache.set(trimmed, candidate);
      return candidate;
    }

    if (!ctx) {
      return trimmed;
    }

    try {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#123456';
      ctx.fillStyle = candidate;
      const accepted = ctx.fillStyle !== '#123456';
      if (!accepted) {
        // Try probing through computed style once more
        if (win) {
          probe.style.color = '';
          probe.style.color = candidate;
          const computed2 = win.getComputedStyle(probe).color;
          if (computed2 && /^(?:rgb|rgba)\(/i.test(computed2)) {
            cache.set(trimmed, computed2);
            return computed2;
          }
          ctx.fillStyle = '#123456';
          ctx.fillStyle = computed2;
        }
      }
      ctx.fillRect(0, 0, 1, 1);
      const data = ctx.getImageData(0, 0, 1, 1).data;
      const r = data[0];
      const g = data[1];
      const b = data[2];
      const a = data[3];
      const out =
        a === 0
          ? 'rgba(0, 0, 0, 0)'
          : a === 255
            ? `rgb(${r}, ${g}, ${b})`
            : `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))})`;
      cache.set(trimmed, out);
      return out;
    } catch {
      return 'rgba(0, 0, 0, 0)';
    }
  };

  return {
    toRgba,
    cleanup: () => {
      probe.remove();
    },
  };
}

function sanitizeModernColorsInClone(clonedDoc: Document, clonedEl: HTMLElement): void {
  const win = clonedDoc.defaultView;
  if (!win) return;

  const { toRgba, cleanup } = createColorToRgbaConverter(clonedDoc);
  try {
    const targets = new Set<Element>();
    targets.add(clonedDoc.documentElement);
    targets.add(clonedDoc.body);

    let anc: HTMLElement | null = clonedEl;
    while (anc) {
      targets.add(anc);
      anc = anc.parentElement;
    }
    clonedEl.querySelectorAll('*').forEach((child) => targets.add(child));

    targets.forEach((node) => {
      const el = node as HTMLElement | SVGElement;
      if (!el.style) return;
      const cs = win.getComputedStyle(el);

      for (const prop of COLOR_PROPS_TO_RESOLVE) {
        const val = cs.getPropertyValue(prop);
        if (val && MODERN_COLOR_RE.test(val)) {
          el.style.setProperty(prop, toRgba(val), 'important');
        }
      }

      for (const prop of COMPOSITE_COLOR_PROPS) {
        const val = cs.getPropertyValue(prop);
        if (val && MODERN_COLOR_RE.test(val)) {
          const next = replaceModernColorFunctions(val, toRgba);
          if (next !== val) {
            el.style.setProperty(prop, next, 'important');
          }
        }
      }
    });

    // Also neutralize any raw modern color declarations left on root/body backgrounds
    const htmlBg = win.getComputedStyle(clonedDoc.documentElement).backgroundColor;
    if (!htmlBg || MODERN_COLOR_RE.test(htmlBg)) {
      clonedDoc.documentElement.style.setProperty('background-color', '#ffffff', 'important');
    }
    const bodyBg = win.getComputedStyle(clonedDoc.body).backgroundColor;
    if (!bodyBg || MODERN_COLOR_RE.test(bodyBg)) {
      clonedDoc.body.style.setProperty('background-color', '#ffffff', 'important');
    }
  } finally {
    cleanup();
  }
}

function triggerCanvasDownload(canvas: HTMLCanvasElement, fileName: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const clickAnchor = (href: string, revoke?: () => void) => {
      const a = document.createElement('a');
      a.download = fileName;
      a.href = href;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (revoke) {
        window.setTimeout(revoke, 2500);
      }
      resolve();
    };

    try {
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob(
          (blob) => {
            if (blob) {
              const url = URL.createObjectURL(blob);
              clickAnchor(url, () => URL.revokeObjectURL(url));
            } else {
              try {
                clickAnchor(canvas.toDataURL('image/png'));
              } catch (err) {
                reject(err);
              }
            }
          },
          'image/png'
        );
      } else {
        clickAnchor(canvas.toDataURL('image/png'));
      }
    } catch (err) {
      reject(err);
    }
  });
}

export async function exportElementToPng(element: HTMLElement, fileName: string): Promise<void> {
  const rect = element.getBoundingClientRect();
  const isFitContent = element.classList.contains('w-fit');
  const fullWidth = isFitContent
    ? Math.ceil(Math.max(rect.width, element.scrollWidth))
    : Math.ceil(Math.max(element.offsetWidth, rect.width));
  const fullHeight = Math.ceil(Math.max(element.scrollHeight, rect.height));
  const captureWinW = Math.max(document.documentElement.scrollWidth, fullWidth + 48);
  const captureWinH = Math.max(document.documentElement.scrollHeight, fullHeight + 120);
  const maxDim = 12000;
  const scale = Math.min(2, maxDim / Math.max(1, fullWidth), maxDim / Math.max(1, fullHeight));
  const safeScale = Math.max(1, scale);

  // Ensure webfonts are loaded (with offline safety timeout) so html2canvas FontMetrics measures baselines cleanly
  if (document.fonts && typeof document.fonts.ready?.then === 'function') {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
      ]);
    } catch {
      // ignore font loading errors
    }
  }

  // Temporarily guard original document/body backgroundColor and fix Tailwind v4 img { display: block }
  // which breaks html2canvas FontMetrics.parseMetrics() and shifts all rendered text downward.
  const origHtmlBg = document.documentElement.style.backgroundColor;
  const origBodyBg = document.body.style.backgroundColor;
  const metricFixStyle = document.createElement('style');
  metricFixStyle.setAttribute('data-html2canvas-metrics-fix', 'true');
  metricFixStyle.textContent =
    'body > div[style*="visibility: hidden"] > img[width="1"][height="1"] { display: inline !important; }';
  document.head.appendChild(metricFixStyle);

  const rootConv = createColorToRgbaConverter(document);
  try {
    const htmlCsBg = window.getComputedStyle(document.documentElement).backgroundColor;
    if (htmlCsBg && MODERN_COLOR_RE.test(htmlCsBg)) {
      document.documentElement.style.backgroundColor = rootConv.toRgba(htmlCsBg);
    }
    const bodyCsBg = window.getComputedStyle(document.body).backgroundColor;
    if (bodyCsBg && MODERN_COLOR_RE.test(bodyCsBg)) {
      document.body.style.backgroundColor = rootConv.toRgba(bodyCsBg);
    }
  } finally {
    rootConv.cleanup();
  }

  let canvas: HTMLCanvasElement;
  try {
    canvas = await html2canvas(element, {
      scale: safeScale,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
      scrollX: 0,
      scrollY: 0,
      width: fullWidth,
      height: fullHeight,
      windowWidth: captureWinW,
      windowHeight: captureWinH,
      ignoreElements: (el) => Boolean(el.classList && el.classList.contains('no-export')),
      onclone: (clonedDoc, clonedEl) => {
        const clonedFixStyle = clonedDoc.createElement('style');
        clonedFixStyle.textContent = 'img { display: inline !important; }';
        clonedDoc.head.appendChild(clonedFixStyle);

        // Clear Modal body scroll-lock styles so bottom sections (e.g. Catatan Tambahan) are never clipped
        clonedDoc.documentElement.style.overflow = 'visible';
        clonedDoc.body.style.overflow = 'visible';
        clonedDoc.body.style.position = 'static';
        clonedDoc.body.style.top = '0px';
        clonedDoc.body.style.left = '0px';
        clonedDoc.body.style.right = 'auto';
        clonedDoc.body.style.width = `${captureWinW}px`;
        let cur: HTMLElement | null = clonedEl;
        while (cur && cur !== clonedDoc.body) {
          if (cur.style.overflow && cur.style.overflow !== 'visible') {
            cur.style.overflow = 'visible';
          }
          if (cur.style.maxHeight && cur.style.maxHeight !== 'none') {
            cur.style.maxHeight = 'none';
          }
          cur = cur.parentElement;
        }
        clonedEl.style.overflow = 'visible';
        clonedEl.style.maxHeight = 'none';
        clonedEl.style.width = `${fullWidth}px`;
        clonedEl.style.maxWidth = 'none';
        clonedEl.style.boxSizing = 'border-box';
        clonedEl.style.flex = 'none';

        // Convert Tailwind v4 modern CSS colors (oklch, oklab, color-mix, etc.) to rgb/rgba for html2canvas
        sanitizeModernColorsInClone(clonedDoc, clonedEl);
      },
    });
  } finally {
    metricFixStyle.remove();
    document.documentElement.style.backgroundColor = origHtmlBg;
    document.body.style.backgroundColor = origBodyBg;
  }

  await triggerCanvasDownload(canvas, fileName);
}

export async function exportActivityLogsToExcel(logs: ActivityLogEntry[]): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Log Aktivitas Aplikasi');
  ws.addRow(['No', 'Waktu', 'Kategori', 'Aktivitas', 'Keterangan / Detail']);
  ws.getRow(1).font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    c.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };
  ws.getRow(1).eachCell((c) => {
    c.border = thinBorder;
  });
  logs.forEach((l, idx) => {
    const r = ws.addRow([
      idx + 1,
      new Date(l.timestamp).toLocaleString('id-ID'),
      ACTIVITY_CATEGORY_LABELS[l.category] || l.category,
      l.action,
      l.detail,
    ]);
    r.eachCell((c) => {
      c.border = thinBorder;
    });
  });
  autoFitSimpleTableSheet(ws, 5, { minColWidth: 8, maxColWidth: 64, headerRowCount: 1 });
  sanitizeWorksheetStrings(ws);
  const buf = await wb.xlsx.writeBuffer();
  triggerExcelDownload(buf as ArrayBuffer, `Log_Aktivitas_ShiftTeknisi_${getLocalDateStr()}.xlsx`);
}
