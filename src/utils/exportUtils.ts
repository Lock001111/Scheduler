import ExcelJS from 'exceljs';
import html2canvas from 'html2canvas';
import type { ActivityLogEntry, AppState, OutputDisplayOptions, OutputMode, ScheduleRecord } from '../types/schedule';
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
import { buildTechTransitionLogs } from './transitions';
import { stripRichText, toExcelRichTextOrPlain } from './richText';

export async function exportScheduleToExcel(
  schedule: ScheduleRecord,
  state: AppState,
  outputMode: OutputMode,
  displayOptions?: OutputDisplayOptions,
  isCompact = false
): Promise<void> {
  const fileName = `Jadwal_Shift_W${schedule.weekNumber}_${schedule.year}.xlsx`;
  const wb = new ExcelJS.Workbook();

  const styleCfg = normalizeOutputStyleConfig(state.outputStyleConfig);
  const fontDelta = styleCfg.fontSize === 'sm' ? -1.5 : styleCfg.fontSize === 'lg' ? 2 : 0;
  const sz = (base: number) => Math.max(8, base + fontDelta);
  const colTxt = (s: string) => applyTextTransform(s, styleCfg.textTransformCols);
  const rowTxt = (s: string) => applyTextTransform(s, styleCfg.textTransformRows);
  const cellTxt = (s: string) => applyTextTransform(s, styleCfg.textTransformCells);
  const techAlign = styleCfg.techNameAlign;
  const showDeptPriority = displayOptions?.showDeptPriority !== false;
  const widthScale = (styleCfg.tableScaleWidth ?? 100) / 100;
  const heightScale = (styleCfg.tableScaleHeight ?? 100) / 100;
  const colW = styleCfg.tableColWidths;
  const pxToExcelW = (px: number) => Math.max(8, Math.round(px / 7));
  const scaledH = (baseH: number) => Math.max(18, Math.round(baseH * heightScale));
  const scaledW = (baseW: number) => Math.max(8, Math.round(baseW * widthScale));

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

  const ws = wb.addWorksheet('Jadwal Shift', {
    views: [{ state: 'frozen', ySplit: outputMode === 'matrix' && hasSub ? 5 : 4 }],
  });

  const bThin: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };

  ws.mergeCells(1, 1, 1, tCols);
  const tc = ws.getCell(1, 1);
  tc.value = `${styleCfg.outputTitle} — WEEK #${schedule.weekNumber} (${schedule.year})`;
  tc.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  tc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  tc.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(1).height = 30;

  ws.mergeCells(2, 1, 2, tCols);
  const sc = ws.getCell(2, 1);
  const periodPt =
    styleCfg.periodFontSize === 'sm'
      ? 10
      : styleCfg.periodFontSize === 'lg'
        ? 13
        : styleCfg.periodFontSize === 'xl'
          ? 14.5
          : 11.5;
  sc.value = formatSchedulePeriodText(schedule, state);
  sc.font = {
    name: 'Calibri',
    size: periodPt,
    bold: styleCfg.periodWeight !== 'normal',
    color: { argb: 'FF1E293B' },
  };
  sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
  sc.alignment = { vertical: 'middle', horizontal: styleCfg.periodPosition };
  ws.getRow(2).height = styleCfg.periodFontSize === 'xl' ? 28 : styleCfg.periodFontSize === 'lg' ? 26 : 24;
  ws.getRow(3).height = 8;

  let cRow = 5;

  if (outputMode === 'matrix') {
    const eff = getEffectiveAssignments(schedule);
    const metas = getMatrixShiftMetas(schedule, state);
    if (hasSub) ws.mergeCells(4, 1, 5, 1);
    const hs = ws.getCell(4, 1);
    hs.value = colTxt('Jam Kerja Aktif');
    hs.font = { name: 'Calibri', size: sz(12), bold: true, color: { argb: 'FFFFFFFF' } };
    hs.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    hs.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    hs.border = bThin;
    if (hasSub) ws.getCell(5, 1).border = bThin;

    let cp = 2;
    bData.forEach((bg) => {
      if (bg.isMergedBuilding) {
        if (hasSub) ws.mergeCells(4, cp, 5, cp);
        const bc = ws.getCell(4, cp);
        bc.value = colTxt(bg.building);
        bc.font = { name: 'Calibri', size: sz(11), bold: true, color: { argb: 'FFFFFFFF' } };
        bc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
        bc.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        bc.border = bThin;
        if (hasSub) ws.getCell(5, cp).border = bThin;
        cp++;
      } else {
        if (bg.deptBlocks.length > 1) ws.mergeCells(4, cp, 4, cp + bg.deptBlocks.length - 1);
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

    ws.getRow(4).height = 24;
    if (hasSub) ws.getRow(5).height = 24;
    cRow = hasSub ? 6 : 5;

    metas.forEach((m, si) => {
      const bgH = si % 2 === 0 ? 'FFFBFCFE' : 'FFEFF4FA';
      const r = ws.getRow(cRow);
      const c1 = r.getCell(1);
      c1.value = fmtShift(m.label, m.start, m.end);
      c1.font = { name: 'Calibri', size: sz(12), bold: true, color: { argb: 'FF1E3A8A' } };
      c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgH } };
      c1.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      c1.border = bThin;

      const runs = buildMatrixRowRuns(schedule, m, bData, eff, state, {
        foldCustomShifts: true,
        rowShiftMetas: metas,
      });
      let ci = 2;
      let maxL = 2;

      runs.forEach((run) => {
        const scCol = ci;
        const ecCol = ci + run.span - 1;
        if (run.span > 1) ws.mergeCells(cRow, scCol, cRow, ecCol);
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
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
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
            plainLines.push(info.manualNote ? `${mainText} (Catatan: ${stripRichText(info.manualNote)})` : mainText);
            if (idx > 0) richParts.push({ text: '\n', font: baseCellFont });
            richParts.push({ text: mainText, font: baseCellFont });
            if (info.manualNote) {
              hasRich = true;
              const noteFont: Partial<ExcelJS.Font> = {
                name: 'Calibri',
                size: Math.max(8, sz(9.5)),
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
          maxL = Math.max(maxL, plainLines.length + (hasRich ? 1 : 0));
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

      r.height = scaledH(Math.max(32, maxL * 20));
      cRow++;
    });

    const mCw = colW?.matrix || {};
    ws.getColumn(1).width = mCw.shift ? scaledW(pxToExcelW(mCw.shift)) : scaledW(24);
    let colIdx = 2;
    bData.forEach((bg) => {
      if (bg.isMergedBuilding) {
        const px = mCw[`bldg:${bg.building}`];
        ws.getColumn(colIdx).width = px ? scaledW(pxToExcelW(px)) : scaledW(26);
        colIdx++;
      } else {
        bg.deptBlocks.forEach((db) => {
          const px = mCw[`dept:${db.dept.id}`];
          ws.getColumn(colIdx).width = px ? scaledW(pxToExcelW(px)) : scaledW(26);
          colIdx++;
        });
      }
    });
  } else if (isCompact) {
    const hr = ws.getRow(4);
    hr.values = (
      outputMode === 'shift'
        ? ['Jam Kerja Aktif', 'Lokasi Gedung', 'Nama Teknisi']
        : ['Lokasi Gedung', 'Jam Kerja Aktif', 'Nama Teknisi']
    ).map(colTxt);
    hr.height = 26;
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
            c.font = { name: 'Calibri', size: sz(cn === 1 ? 12 : 11), bold: cn === 1 };
            c.alignment = { vertical: 'middle', horizontal: cn === 3 ? techAlign : 'left', wrapText: true };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
          });
          r.height = 30;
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
                  ws.mergeCells(runStartRow, 3, cRow - 1, 3);
                }
                runTechUid = null;
                runStartRow = cRow + 1;
                r.values = [jl, bldgLabel, cellTxt('(Belum ada teknisi)')];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 1 ? 12 : 11), bold: cn <= 2, italic: cn === 3 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 3 ? techAlign : 'left', wrapText: true };
                  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
                });
              } else {
                if (a.techUid !== runTechUid) {
                  if (runTechUid && cRow - 1 > runStartRow) {
                    ws.mergeCells(runStartRow, 3, cRow - 1, 3);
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
                  c.font = { name: 'Calibri', size: sz(cn === 1 ? 12 : 11), bold: true };
                  c.alignment = { vertical: 'middle', horizontal: cn === 3 ? techAlign : 'left', wrapText: true };
                  c.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: inf.isSwapped && cn === 3 ? 'FFFEF9E7' : bg },
                  };
                });
              }
              r.height = scaledH(30);
              cRow++;
              vi++;
            });
            if (cRow - 1 > ds) ws.mergeCells(ds, 2, cRow - 1, 2);
          });
        });
        if (runTechUid && cRow - 1 > runStartRow) {
          ws.mergeCells(runStartRow, 3, cRow - 1, 3);
        }
        if (cRow - 1 > ss) ws.mergeCells(ss, 1, cRow - 1, 1);
      });
      const scW = colW?.shiftCompact;
      ws.columns = [
        { width: scaledW(scW?.[0] ? pxToExcelW(scW[0]) : 24) },
        { width: scaledW(scW?.[1] ? pxToExcelW(scW[1]) : 28) },
        { width: scaledW(scW?.[2] ? pxToExcelW(scW[2]) : 38) },
      ];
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
                  c.font = { name: 'Calibri', size: sz(cn === 2 ? 12 : 11), bold: cn <= 2, italic: cn === 3 };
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
                  c.font = { name: 'Calibri', size: sz(cn === 2 ? 12 : 11), bold: true };
                  c.alignment = { vertical: 'middle', horizontal: cn === 3 ? techAlign : 'left', wrapText: true };
                  c.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: inf.isSwapped && cn === 3 ? 'FFFEF9E7' : bgc },
                  };
                });
              }
              r.height = scaledH(30);
              cRow++;
              vi++;
            });
            if (cRow - 1 > ss) ws.mergeCells(ss, 2, cRow - 1, 2);
          });
          if (cRow - 1 > ds) ws.mergeCells(ds, 1, cRow - 1, 1);
        });
      });
      const dcW = colW?.deptCompact;
      ws.columns = [
        { width: scaledW(dcW?.[0] ? pxToExcelW(dcW[0]) : 28) },
        { width: scaledW(dcW?.[1] ? pxToExcelW(dcW[1]) : 24) },
        { width: scaledW(dcW?.[2] ? pxToExcelW(dcW[2]) : 38) },
      ];
    }
  } else {
    const hr = ws.getRow(4);
    hr.values = (
      outputMode === 'shift'
        ? ['Jam Kerja Aktif', 'Lokasi Gedung', 'Bagian Produksi', 'Nama Teknisi', 'Keterangan']
        : ['Lokasi Gedung', 'Bagian Produksi', 'Jam Kerja Aktif', 'Nama Teknisi', 'Keterangan']
    ).map(colTxt);
    hr.height = 26;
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
            c.font = { name: 'Calibri', size: sz(cn === 1 ? 12 : 11), bold: cn === 1, italic: cn === 3 };
            c.alignment = { vertical: 'middle', horizontal: cn === 4 ? techAlign : 'left', wrapText: true };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
          });
          r.height = 30;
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
                  ws.mergeCells(runStartRow, 4, cRow - 1, 4);
                  ws.mergeCells(runStartRow, 5, cRow - 1, 5);
                }
                runTechUid = null;
                runStartRow = cRow + 1;
                r.values = [jl, rowTxt(bb.building), rowTxt(db.dept.name), cellTxt('(Belum ada teknisi)'), cellTxt('-')];
                r.eachCell((c, cn) => {
                  c.border = bThin;
                  c.font = { name: 'Calibri', size: sz(cn === 1 ? 12 : 11), bold: cn === 1, italic: cn === 4 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 4 ? techAlign : 'left', wrapText: true };
                  c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
                });
              } else {
                if (a.techUid !== runTechUid) {
                  if (runTechUid && cRow - 1 > runStartRow) {
                    ws.mergeCells(runStartRow, 4, cRow - 1, 4);
                    ws.mergeCells(runStartRow, 5, cRow - 1, 5);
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
                  c.font = { name: 'Calibri', size: sz(cn === 1 ? 12 : 11), bold: cn <= 4 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 4 ? techAlign : 'left', wrapText: true };
                  c.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: inf.isSwapped && cn >= 4 ? 'FFFEF9E7' : bg },
                  };
                });
              }
              r.height = scaledH(30);
              cRow++;
              vi++;
            });
            if (cRow - 1 > ds) ws.mergeCells(ds, 3, cRow - 1, 3);
          });
          if (cRow - 1 > bs) ws.mergeCells(bs, 2, cRow - 1, 2);
        });
        if (runTechUid && cRow - 1 > runStartRow) {
          ws.mergeCells(runStartRow, 4, cRow - 1, 4);
          ws.mergeCells(runStartRow, 5, cRow - 1, 5);
        }
        if (cRow - 1 > ss) ws.mergeCells(ss, 1, cRow - 1, 1);
      });
      const ssW = colW?.shiftStd;
      ws.columns = [
        { width: scaledW(ssW?.[0] ? pxToExcelW(ssW[0]) : 24) },
        { width: scaledW(ssW?.[1] ? pxToExcelW(ssW[1]) : 20) },
        { width: scaledW(ssW?.[2] ? pxToExcelW(ssW[2]) : 28) },
        { width: scaledW(ssW?.[3] ? pxToExcelW(ssW[3]) : 26) },
        { width: scaledW(ssW?.[4] ? pxToExcelW(ssW[4]) : 42) },
      ];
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
                  c.font = { name: 'Calibri', size: sz(cn === 3 ? 12 : 11), bold: cn <= 3, italic: cn === 4 };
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
                  c.font = { name: 'Calibri', size: sz(cn === 3 ? 12 : 11), bold: cn <= 4 };
                  c.alignment = { vertical: 'middle', horizontal: cn === 4 ? techAlign : 'left', wrapText: true };
                  c.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: inf.isSwapped && cn >= 4 ? 'FFFEF9E7' : bgc },
                  };
                });
              }
              r.height = scaledH(30);
              cRow++;
              vi++;
            });
            if (cRow - 1 > ss) ws.mergeCells(ss, 3, cRow - 1, 3);
          });
          if (cRow - 1 > ds) ws.mergeCells(ds, 2, cRow - 1, 2);
        });
        if (cRow - 1 > bs) ws.mergeCells(bs, 1, cRow - 1, 1);
      });
      const dsW = colW?.deptStd;
      ws.columns = [
        { width: scaledW(dsW?.[0] ? pxToExcelW(dsW[0]) : 20) },
        { width: scaledW(dsW?.[1] ? pxToExcelW(dsW[1]) : 28) },
        { width: scaledW(dsW?.[2] ? pxToExcelW(dsW[2]) : 24) },
        { width: scaledW(dsW?.[3] ? pxToExcelW(dsW[3]) : 26) },
        { width: scaledW(dsW?.[4] ? pxToExcelW(dsW[4]) : 42) },
      ];
    }
  }

  const noteColumns = getGeneralNoteColumns(schedule);
  if (noteColumns.length > 0) {
    const estimateWrappedLines = (text: string, colWidthChars: number): number => {
      const effectiveCols = Math.max(16, colWidthChars * 0.92);
      return text.split('\n').reduce((sum, line) => {
        const len = Math.max(1, line.length);
        return sum + Math.max(1, Math.ceil(len / effectiveCols));
      }, 0);
    };

    ws.getRow(cRow).height = 8;
    cRow++;

    // Header row for Catatan Tambahan
    if (tCols > 1) ws.mergeCells(cRow, 1, cRow, tCols);
    for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
    const nh = ws.getCell(cRow, 1);
    nh.value = 'Catatan Tambahan:';
    nh.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF1E3A8A' } };
    nh.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
    nh.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    ws.getRow(cRow).height = 22;
    cRow++;

    // Body row: single merged block or evenly split side-by-side columns
    const getColWidth = (colIdx: number) => ws.getColumn(colIdx).width || 22;

    const noteBodyFont: Partial<ExcelJS.Font> = {
      name: 'Consolas',
      size: 10,
      bold: false,
      color: { argb: 'FF1E293B' },
    };

    if (noteColumns.length === 1 || tCols < noteColumns.length) {
      const joinedRaw = noteColumns.join('\n\n');
      const combinedPlain = expandTabs(stripRichText(joinedRaw), 4);
      if (tCols > 1) ws.mergeCells(cRow, 1, cRow, tCols);
      for (let c = 1; c <= tCols; c++) ws.getCell(cRow, c).border = bThin;
      const nc = ws.getCell(cRow, 1);
      nc.value = toExcelRichTextOrPlain(joinedRaw, noteBodyFont, 4);
      nc.font = noteBodyFont;
      nc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      nc.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
      let totalWidth = 0;
      for (let c = 1; c <= tCols; c++) totalWidth += getColWidth(c);
      ws.getRow(cRow).height = Math.max(28, estimateWrappedLines(combinedPlain, totalWidth) * 15.5 + 12);
    } else {
      const n = noteColumns.length;
      const baseSpan = Math.floor(tCols / n);
      const remainder = tCols % n;
      let curCol = 1;
      let maxLines = 1;
      noteColumns.forEach((rawCol, i) => {
        const span = baseSpan + (i < remainder ? 1 : 0);
        const sc = curCol;
        const ec = curCol + span - 1;
        if (ec > sc) ws.mergeCells(cRow, sc, cRow, ec);
        for (let c = sc; c <= ec; c++) ws.getCell(cRow, c).border = bThin;
        const expandedPlain = expandTabs(stripRichText(rawCol), 4);
        const cell = ws.getCell(cRow, sc);
        cell.value = toExcelRichTextOrPlain(rawCol, noteBodyFont, 4);
        cell.font = noteBodyFont;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        let segWidth = 0;
        for (let c = sc; c <= ec; c++) segWidth += getColWidth(c);
        maxLines = Math.max(maxLines, estimateWrappedLines(expandedPlain, segWidth));
        curCol = ec + 1;
      });
      ws.getRow(cRow).height = Math.max(28, maxLines * 15.5 + 12);
    }
  }

  // Sheet 2: Pergeseran Shift Teknisi (minggu aktif)
  const transitions = buildTechTransitionLogs(state).filter((t) => t.scheduleId === schedule.id);
  if (transitions.length) {
    const wsTr = wb.addWorksheet('Pergeseran Shift Teknisi');
    wsTr.addRow([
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
    wsTr.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    wsTr.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    });
    transitions.forEach((tr) => {
      wsTr.addRow([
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
    });
    wsTr.columns = [
      { width: 12 },
      { width: 22 },
      { width: 12 },
      { width: 24 },
      { width: 28 },
      { width: 24 },
      { width: 28 },
      { width: 18 },
      { width: 34 },
    ];
  }

  // Sheet 3: Log Tukar Shift
  const wLogs = (state.swapLogs || []).filter((l) => l.scheduleId === schedule.id);
  if (wLogs.length) {
    const wsSw = wb.addWorksheet('Log Tukar Shift');
    wsSw.addRow(['No', 'Waktu', 'Week', 'Detail Pergeseran', 'Catatan', 'Status']);
    wsSw.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    wsSw.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB45309' } };
    });
    wLogs.forEach((l, i) => {
      const detail = (l.steps || [])
        .map((st) => `${st.techName} (${st.fromLocation} · ${st.fromShift}) -> ${st.toTechName}`)
        .join(' | ');
      wsSw.addRow([
        i + 1,
        new Date(l.timestamp).toLocaleString('id-ID'),
        `W#${l.weekNumber}/${l.year}`,
        detail || '-',
        l.note || '-',
        l.status,
      ]);
    });
    wsSw.columns = [{ width: 6 }, { width: 20 }, { width: 12 }, { width: 64 }, { width: 28 }, { width: 14 }];
  }

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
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

  // Ensure webfonts are loaded so html2canvas FontMetrics measures exact baselines
  if (document.fonts && typeof document.fonts.ready?.then === 'function') {
    try {
      await document.fonts.ready;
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
  logs.forEach((l, idx) => {
    ws.addRow([
      idx + 1,
      new Date(l.timestamp).toLocaleString('id-ID'),
      ACTIVITY_CATEGORY_LABELS[l.category] || l.category,
      l.action,
      l.detail,
    ]);
  });
  ws.columns = [{ width: 6 }, { width: 22 }, { width: 18 }, { width: 30 }, { width: 58 }];
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Log_Aktivitas_ShiftTeknisi_${new Date().toISOString().slice(0, 10)}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
