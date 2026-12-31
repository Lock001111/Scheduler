import React, { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import type {
  AppState,
  OutputDisplayOptions,
  OutputMode,
  OutputTableStyleConfig,
  OutputTextAlign,
  OutputTextCase,
  ScheduleRecord,
} from '../types/schedule';
import { normalizeOutputStyleConfig } from '../utils/defaults';
import {
  buildMatrixRowRuns,
  buildModeDeptStructure,
  buildModeShiftStructure,
  formatAssignmentTags,
  getMatrixShiftMetas,
  splitShiftLabelAndTime,
} from '../utils/outputView';
import {
  findShiftForSchedule,
  formatCompactShiftLabel,
  getEffectiveAssignments,
  isNonShiftObj,
  isShift1Obj,
  isShift2Obj,
  isShift3Obj,
} from '../utils/scheduler';
import { RichText } from './RichText';

export interface QuickSlotEditTarget {
  deptId: string;
  deptIds?: string[];
  shiftId: string;
  deptLabel: string;
  shiftLabel: string;
  isMergedBuildingSlot?: boolean;
  buildingName?: string;
}

interface OutputTableProps {
  schedule: ScheduleRecord | null;
  state: AppState;
  outputMode: OutputMode;
  isCompact?: boolean;
  techFilterUid?: string;
  displayOptions?: OutputDisplayOptions;
  styleConfigOverride?: OutputTableStyleConfig;
  canQuickEdit?: boolean;
  onQuickEditSlot?: (target: QuickSlotEditTarget) => void;
}

function getTextCaseClass(c: OutputTextCase): string {
  if (c === 'uppercase') return 'uppercase';
  if (c === 'capitalize') return 'capitalize';
  return '';
}

function getAlignClass(a: OutputTextAlign): string {
  if (a === 'center') return 'text-center';
  if (a === 'right') return 'text-right';
  return 'text-left';
}

const FONT_PX = {
  sm: {
    table: 11.5,
    th: 10.5,
    subTh: 10,
    subNote: 9.5,
    badge: 10,
    cellMain: 10.5,
    cellTag: 9.5,
    listTag: 10,
    empty: 10,
  },
  md: {
    table: 12.5,
    th: 11.5,
    subTh: 11,
    subNote: 10,
    badge: 10.5,
    cellMain: 11.5,
    cellTag: 10.5,
    listTag: 11,
    empty: 11,
  },
  lg: {
    table: 13.5,
    th: 12.5,
    subTh: 12,
    subNote: 11,
    badge: 12,
    cellMain: 13,
    cellTag: 11.5,
    listTag: 12,
    empty: 12,
  },
} as const;

interface ShiftBadgeProps {
  label: string;
  start?: string;
  end?: string;
  color: string;
  fontSizePx: number;
  padY: number;
  padX: number;
  rowCaseClass: string;
}

const ShiftBadge: React.FC<ShiftBadgeProps> = ({
  label,
  start,
  end,
  color,
  fontSizePx,
  padY,
  padX,
  rowCaseClass,
}) => {
  const parts = splitShiftLabelAndTime(label, start, end);
  return (
    <span
      className={`inline-block rounded-md font-bold font-mono-data leading-tight ${rowCaseClass}`}
      style={{
        backgroundColor: `${color}14`,
        color,
        border: `1px solid ${color}38`,
        fontSize: `${fontSizePx}px`,
        paddingTop: `${padY}px`,
        paddingBottom: `${padY}px`,
        paddingLeft: `${padX}px`,
        paddingRight: `${padX}px`,
      }}
    >
      <div>{parts.title}</div>
      {parts.timeRange && (
        <div className="mt-0.5 text-[0.92em] font-semibold opacity-85">{parts.timeRange}</div>
      )}
    </span>
  );
};

export const OutputTable: React.FC<OutputTableProps> = ({
  schedule,
  state,
  outputMode,
  isCompact = false,
  techFilterUid = '',
  displayOptions,
  styleConfigOverride,
  canQuickEdit = false,
  onQuickEditSlot,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [measuredW, setMeasuredW] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setMeasuredW(w);
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(() => update());
    ro.observe(el);
    return () => ro.disconnect();
  }, [schedule?.id, outputMode, isCompact]);

  if (!schedule) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-6 sm:p-8 text-center text-xs sm:text-sm text-slate-500">
        Belum ada jadwal tersimpan pada minggu ini. Centang jam kerja di atas lalu klik Generate &amp; Simpan Jadwal.
      </div>
    );
  }

  const styleCfg = normalizeOutputStyleConfig(styleConfigOverride || state.outputStyleConfig);
  const fp = FONT_PX[styleCfg.fontSize];
  const alignClass = getAlignClass(styleCfg.techNameAlign);
  const colCaseClass = getTextCaseClass(styleCfg.textTransformCols);
  const rowCaseClass = getTextCaseClass(styleCfg.textTransformRows);
  const cellCaseClass = getTextCaseClass(styleCfg.textTransformCells);
  const showDeptPriority = displayOptions?.showDeptPriority !== false;

  const widthPct = styleCfg.tableScaleWidth ?? 100;
  const heightPct = styleCfg.tableScaleHeight ?? 100;
  const fitMode = styleCfg.tableFitMode === 'fit_container' ? 'fit_container' : 'scale_to_container';
  const colW = styleCfg.tableColWidths;

  const matchesFilter = (uid: string) => !techFilterUid || uid === techFilterUid;

  const computeScaling = (rawColsPx: number[]) => {
    const sumRawW = Math.max(240, rawColsPx.reduce((a, b) => a + b, 0));
    const designW = sumRawW * (widthPct / 100);
    const isScaleToContainer = fitMode === 'scale_to_container';
    const rawRatio = isScaleToContainer && measuredW > 0 ? measuredW / designW : 1;
    const scaleFactor = isScaleToContainer ? Math.min(1.85, Math.max(0.45, rawRatio)) : 1;

    const sx = (px: number, min = 7.5) =>
      `${Math.max(min, Math.round(px * scaleFactor * 10) / 10)}px`;
    const numSx = (px: number, min = 7.5) =>
      Math.max(min, Math.round(px * scaleFactor * 10) / 10);

    const cellPadY = Math.max(2, Math.round(8 * (heightPct / 100) * scaleFactor));
    const cellPadX = Math.max(3, Math.round(8 * scaleFactor));
    const thPadY = Math.max(3, Math.round(8 * (heightPct / 100) * scaleFactor));
    const badgePadY = Math.max(2, Math.round(4 * scaleFactor));
    const badgePadX = Math.max(4, Math.round(7 * scaleFactor));

    const cellStyle: React.CSSProperties = {
      paddingTop: `${cellPadY}px`,
      paddingBottom: `${cellPadY}px`,
      paddingLeft: `${cellPadX}px`,
      paddingRight: `${cellPadX}px`,
    };
    const thStyle: React.CSSProperties = {
      paddingTop: `${thPadY}px`,
      paddingBottom: `${thPadY}px`,
      paddingLeft: `${cellPadX}px`,
      paddingRight: `${cellPadX}px`,
      fontSize: sx(fp.th, 8),
    };
    const subThStyle: React.CSSProperties = {
      paddingTop: `${Math.max(2, Math.round(6 * (heightPct / 100) * scaleFactor))}px`,
      paddingBottom: `${Math.max(2, Math.round(6 * (heightPct / 100) * scaleFactor))}px`,
      paddingLeft: `${cellPadX}px`,
      paddingRight: `${cellPadX}px`,
      fontSize: sx(fp.subTh, 7.5),
    };

    const tableStyle: React.CSSProperties = isScaleToContainer
      ? {
          width: rawRatio < 0.45 && measuredW > 0 ? `${Math.round(designW * 0.45)}px` : '100%',
          fontSize: sx(fp.table, 8),
        }
      : {
          width: `${Math.round(designW)}px`,
          fontSize: sx(fp.table, 8),
        };

    const colPcts = rawColsPx.map((w) => `${((w / sumRawW) * 100).toFixed(3)}%`);

    return {
      isScaleToContainer,
      scaleFactor,
      cellStyle,
      thStyle,
      subThStyle,
      tableStyle,
      colPcts,
      badgeFontPx: numSx(fp.badge, 7.5),
      badgePadY,
      badgePadX,
      subNoteFont: sx(fp.subNote, 7),
      cellMainFont: sx(fp.cellMain, 7.5),
      cellTagFont: sx(fp.cellTag, 7),
      listTagFont: sx(fp.listTag, 7.5),
      emptyFont: sx(fp.empty, 7.5),
      wrapperClass: isScaleToContainer
        ? 'w-full overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]'
        : 'w-fit max-w-full overflow-x-auto rounded-lg border border-slate-300/80 bg-[#f4f7fb]',
    };
  };

  const renderManualNoteInline = (noteText: string, fontSize: string) => {
    if (!noteText) return null;
    return (
      <div className="mt-0.5 text-slate-700 leading-snug" style={{ fontSize }}>
        <span className="font-semibold text-slate-500">Catatan: </span>
        <RichText text={noteText} tabSize={4} />
      </div>
    );
  };

  if (outputMode === 'matrix') {
    const eff = getEffectiveAssignments(schedule);
    const bData = buildModeDeptStructure(schedule, state, isCompact);
    const metas = getMatrixShiftMetas(schedule, state);
    const nonM = bData.filter((b) => !b.isMergedBuilding).flatMap((b) => b.deptBlocks.map((d) => d.dept));

    if (!bData.length || !metas.length) {
      return <div className="p-6 text-center text-sm text-slate-500">Tidak ada jam kerja aktif.</div>;
    }

    const hasSub = nonM.length > 0;
    const matrixColsMeta = bData.flatMap((b) =>
      b.isMergedBuilding
        ? [{ key: `bldg:${b.building}`, defaultPx: 150 }]
        : b.deptBlocks.map((db) => ({ key: `dept:${db.dept.id}`, defaultPx: 145 }))
    );
    const mWidths = colW?.matrix || {};
    const rawColsPx = [
      mWidths.shift || 165,
      ...matrixColsMeta.map((mc) => mWidths[mc.key] || mc.defaultPx),
    ];
    const sc = computeScaling(rawColsPx);

    return (
      <div ref={wrapRef} className={sc.wrapperClass}>
        <table className="border-collapse table-fixed bg-[#f9fbfd]" style={sc.tableStyle}>
          <colgroup>
            {sc.colPcts.map((pct, i) => (
              <col key={i} style={{ width: pct }} />
            ))}
          </colgroup>
          <thead className={colCaseClass}>
            <tr>
              <th
                rowSpan={hasSub ? 2 : 1}
                className="border border-slate-300/40 bg-slate-800 text-left font-semibold text-slate-50"
                style={sc.thStyle}
              >
                Jam Kerja Aktif
              </th>
              {bData.map((b) =>
                b.isMergedBuilding ? (
                  <th
                    key={b.building}
                    rowSpan={hasSub ? 2 : 1}
                    className="border border-slate-300/40 bg-slate-700 text-center font-semibold text-slate-50"
                    style={sc.thStyle}
                  >
                    {b.building}
                  </th>
                ) : (
                  <th
                    key={b.building}
                    colSpan={b.deptBlocks.length}
                    className="border border-slate-300/40 bg-slate-700 text-center font-semibold text-slate-50"
                    style={sc.thStyle}
                  >
                    {b.building}
                  </th>
                )
              )}
            </tr>
            {hasSub && (
              <tr>
                {nonM.map((d) => {
                  const subParts = [
                    isCompact && d.isIndependentTech ? 'Independen' : '',
                    showDeptPriority && d.priorityTier === 'critical' ? 'Prioritas Kritis' : '',
                    d.isFixedNoRotation ? 'Fix Non-Rotasi' : '',
                  ].filter(Boolean);
                  return (
                    <th
                      key={d.id}
                      className={`border border-slate-300/40 text-center font-semibold leading-tight break-words ${
                        d.priorityTier === 'critical'
                          ? 'bg-amber-800/90 text-amber-50'
                          : d.priorityTier === 'priority'
                            ? 'bg-slate-600 text-slate-50'
                            : 'bg-slate-600/90 text-slate-100'
                      }`}
                      style={sc.subThStyle}
                    >
                      <div>{d.name}</div>
                      {subParts.length > 0 && (
                        <div className="mt-0.5 font-medium text-amber-100/90" style={{ fontSize: sc.subNoteFont }}>
                          {subParts.join(' · ')}
                        </div>
                      )}
                    </th>
                  );
                })}
              </tr>
            )}
          </thead>
          <tbody>
            {metas.map((m, i) => {
              const bandClass = i % 2 === 0 ? 'bg-[#fbfcfe]' : 'bg-[#eff4fa]';
              const runs = buildMatrixRowRuns(schedule, m, bData, eff, state, {
                foldCustomShifts: true,
                rowShiftMetas: metas,
              });
              const shiftId = m.key.startsWith('sh:') ? m.key.slice(3) : null;

              return (
                <tr key={m.key} className={bandClass}>
                  <td className="border border-slate-200/90 align-middle" style={sc.cellStyle}>
                    <ShiftBadge
                      label={m.label}
                      start={m.start}
                      end={m.end}
                      color={m.color}
                      fontSizePx={sc.badgeFontPx}
                      padY={sc.badgePadY}
                      padX={sc.badgePadX}
                      rowCaseClass={rowCaseClass}
                    />
                  </td>
                  {runs.map((run, rIdx) => {
                    if (run.sig === 'INACTIVE') {
                      return (
                        <td
                          key={rIdx}
                          colSpan={run.span}
                          className="border border-slate-200/90 bg-slate-100/75 text-center text-slate-400"
                          style={sc.cellStyle}
                        >
                          —
                        </td>
                      );
                    }
                    const primaryDept = run.depts[0];
                    const targetDeptIds = [
                      ...new Set(
                        run.depts.flatMap((d) => (d.compactDeptIds && d.compactDeptIds.length ? d.compactDeptIds : [d.id]))
                      ),
                    ];
                    const editableDeptId = targetDeptIds[0] || primaryDept?.id || '';
                    const isMergedBldg = Boolean(
                      run.depts.some((d) => d.isMergedPlaceholder) || run.asgs.some((a) => a.isMergedBuildingSlot)
                    );
                    const bldgName =
                      primaryDept?.building || run.asgs.find((a) => a.buildingName)?.buildingName || '';
                    const deptLabel = run.depts.map((d) => d.name).join(', ');
                    const isCritical = run.depts.some((d) => d.priorityTier === 'critical');

                    const resolveCellShiftInfo = (): { effShiftId: string | null; effShiftLabel: string } => {
                      const fromAsg = run.asgs.find((a) => a.shiftId)?.shiftId;
                      if (fromAsg) {
                        const sh = findShiftForSchedule(fromAsg, schedule, state);
                        return { effShiftId: fromAsg, effShiftLabel: sh ? formatCompactShiftLabel(sh) : m.label };
                      }
                      if (!shiftId) return { effShiftId: null, effShiftLabel: m.label };
                      const hasBaseSelected = targetDeptIds.some((did) =>
                        (schedule.deptSelections?.[did] || []).includes(shiftId)
                      );
                      if (hasBaseSelected) {
                        return { effShiftId: shiftId, effShiftLabel: m.label };
                      }
                      const rowSh = findShiftForSchedule(shiftId, schedule, state);
                      const customIds = new Set((schedule.customShifts || []).map((c) => c.id));
                      for (const did of targetDeptIds) {
                        for (const sid of schedule.deptSelections?.[did] || []) {
                          if (!customIds.has(sid)) continue;
                          const csh = findShiftForSchedule(sid, schedule, state);
                          if (!csh || !rowSh) continue;
                          const sameGroup =
                            (isShift1Obj(rowSh) && isShift1Obj(csh)) ||
                            (isShift2Obj(rowSh) && isShift2Obj(csh)) ||
                            (isShift3Obj(rowSh) && isShift3Obj(csh)) ||
                            (isNonShiftObj(rowSh) && isNonShiftObj(csh));
                          if (sameGroup) {
                            return { effShiftId: sid, effShiftLabel: formatCompactShiftLabel(csh) };
                          }
                        }
                      }
                      return { effShiftId: shiftId, effShiftLabel: m.label };
                    };

                    if (run.sig === 'EMPTY') {
                      const { effShiftId, effShiftLabel } = resolveCellShiftInfo();
                      return (
                        <td
                          key={rIdx}
                          colSpan={run.span}
                          className={`group relative border border-slate-200/90 text-center italic ${cellCaseClass} ${
                            isCritical ? 'bg-rose-50/85 text-rose-700 font-semibold' : 'text-slate-500'
                          }`}
                          style={{ ...sc.cellStyle, fontSize: sc.emptyFont }}
                        >
                          <span>{isCritical && showDeptPriority ? '(Kosong — Prioritas)' : '(Kosong)'}</span>
                          {canQuickEdit && onQuickEditSlot && effShiftId && editableDeptId && (
                            <button
                              type="button"
                              onClick={() =>
                                onQuickEditSlot({
                                  deptId: editableDeptId,
                                  deptIds: targetDeptIds,
                                  shiftId: effShiftId,
                                  deptLabel,
                                  shiftLabel: effShiftLabel,
                                  isMergedBuildingSlot: isMergedBldg,
                                  buildingName: bldgName,
                                })
                              }
                              className="no-export ml-1 inline-flex items-center rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                              title="Edit slot ini"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          )}
                        </td>
                      );
                    }

                    const visibleAsgs = run.asgs.filter((a) => matchesFilter(a.techUid));
                    const hasSw = visibleAsgs.some((a) => a.swappedTakenFromUid);
                    const hasSp = visibleAsgs.some((a) => a.isSpecial);
                    const hasBk = visibleAsgs.some((a) => a.isBackup);
                    const hasFx = visibleAsgs.some((a) => a.isFixed);

                    const cellBg =
                      techFilterUid && !visibleAsgs.length
                        ? 'opacity-30'
                        : hasSw
                          ? 'bg-amber-50/85'
                          : hasSp
                            ? 'bg-teal-50/80'
                            : hasBk
                              ? 'bg-sky-50/80'
                              : hasFx
                                ? 'bg-violet-50/80'
                                : '';

                    const { effShiftId, effShiftLabel } = resolveCellShiftInfo();

                    return (
                      <td
                        key={rIdx}
                        colSpan={run.span}
                        className={`group relative border border-slate-200/90 align-middle break-words ${alignClass} ${cellCaseClass} ${cellBg}`}
                        style={sc.cellStyle}
                      >
                        <div className={`space-y-1 ${alignClass}`}>
                          {visibleAsgs.map((a) => {
                            const info = formatAssignmentTags(
                              a,
                              editableDeptId,
                              schedule,
                              state,
                              run.span,
                              displayOptions
                            );
                            return (
                              <div key={a.slotId} className="leading-snug" style={{ fontSize: sc.cellMainFont }}>
                                <div className="font-semibold text-slate-800">
                                  {info.prefix}
                                  {info.techName}
                                </div>
                                {info.tags.length > 0 && (
                                  <div className="font-medium text-slate-600" style={{ fontSize: sc.cellTagFont }}>
                                    {info.tags.join(' · ')}
                                  </div>
                                )}
                                {renderManualNoteInline(info.manualNote, sc.cellTagFont)}
                              </div>
                            );
                          })}
                        </div>
                        {canQuickEdit && onQuickEditSlot && effShiftId && editableDeptId && (
                          <button
                            type="button"
                            onClick={() =>
                              onQuickEditSlot({
                                deptId: editableDeptId,
                                deptIds: targetDeptIds,
                                shiftId: effShiftId,
                                deptLabel,
                                shiftLabel: effShiftLabel,
                                isMergedBuildingSlot: isMergedBldg,
                                buildingName: bldgName,
                              })
                            }
                            className="no-export absolute top-1 right-1 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity rounded p-1 bg-white/90 border border-slate-200 text-slate-600 hover:text-blue-700"
                            title="Edit cepat sel ini"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  if (outputMode === 'shift') {
    const groups = buildModeShiftStructure(schedule, state, isCompact);
    const shWidths = isCompact ? colW?.shiftCompact : colW?.shiftStd;
    const rawColsPx = isCompact
      ? [shWidths?.[0] || 200, shWidths?.[1] || 210, shWidths?.[2] || 280]
      : [
          shWidths?.[0] || 180,
          shWidths?.[1] || 130,
          shWidths?.[2] || 210,
          shWidths?.[3] || 200,
          shWidths?.[4] || 260,
        ];
    const sc = computeScaling(rawColsPx);

    return (
      <div ref={wrapRef} className={sc.wrapperClass}>
        <table className="border-collapse table-fixed bg-[#f9fbfd]" style={sc.tableStyle}>
          <colgroup>
            {sc.colPcts.map((pct, i) => (
              <col key={i} style={{ width: pct }} />
            ))}
          </colgroup>
          <thead className={colCaseClass}>
            <tr className="bg-slate-800 text-slate-50">
              <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
                Jam Kerja Aktif
              </th>
              <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
                Lokasi Gedung
              </th>
              {!isCompact && (
                <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
                  Bagian Produksi
                </th>
              )}
              <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
                Nama Teknisi
              </th>
              {!isCompact && (
                <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
                  Keterangan
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {groups.map((sg, si) => {
              const band = si % 2 === 0 ? 'bg-[#fbfcfe]' : 'bg-[#eff4fa]';
              if (sg.buildingBlocks.length === 0) {
                return (
                  <tr key={sg.shiftMeta.key} className={band}>
                    <td className="border border-slate-200/90" style={sc.cellStyle}>
                      <ShiftBadge
                        label={sg.shiftMeta.label}
                        start={sg.shiftMeta.start}
                        end={sg.shiftMeta.end}
                        color={sg.shiftMeta.color}
                        fontSizePx={sc.badgeFontPx}
                        padY={sc.badgePadY}
                        padX={sc.badgePadX}
                        rowCaseClass={rowCaseClass}
                      />
                    </td>
                    <td
                      className={`border border-slate-200/90 text-slate-400 text-center ${rowCaseClass}`}
                      style={sc.cellStyle}
                    >
                      —
                    </td>
                    {!isCompact && (
                      <td
                        className={`border border-slate-200/90 italic text-slate-400 ${rowCaseClass}`}
                        style={sc.cellStyle}
                      >
                        Tidak ada bagian dijadwalkan
                      </td>
                    )}
                    <td
                      className={`border border-slate-200/90 text-slate-400 ${alignClass} ${cellCaseClass}`}
                      style={sc.cellStyle}
                    >
                      —
                    </td>
                    {!isCompact && (
                      <td
                        className={`border border-slate-200/90 text-slate-400 ${cellCaseClass}`}
                        style={sc.cellStyle}
                      >
                        -
                      </td>
                    )}
                  </tr>
                );
              }

              const flatRows: {
                key: string;
                firstS: boolean;
                firstB: boolean;
                firstD: boolean;
                bSpan: number;
                dSpan: number;
                building: string;
                deptId: string;
                deptName: string;
                isIndependentTech?: boolean;
                asg: (typeof sg.buildingBlocks)[number]['deptBlocks'][number]['assigned'][number] | null;
                techSig: string | null;
              }[] = [];

              let firstS = true;
              sg.buildingBlocks.forEach((bb) => {
                let firstB = true;
                bb.deptBlocks.forEach((db) => {
                  let firstD = true;
                  const rows = db.assigned.length ? db.assigned : [null];
                  rows.forEach((a, idx) => {
                    flatRows.push({
                      key: `${sg.shiftMeta.key}-${bb.building}-${db.dept.id}-${idx}`,
                      firstS,
                      firstB,
                      firstD,
                      bSpan: bb.rowSpan,
                      dSpan: db.rowSpan,
                      building: bb.building,
                      deptId: db.dept.id,
                      deptName: db.dept.name,
                      isIndependentTech: db.dept.isIndependentTech,
                      asg: a,
                      techSig: a ? a.techUid : null,
                    });
                    firstS = false;
                    firstB = false;
                    firstD = false;
                  });
                });
              });

              const techRowSpans = flatRows.map(() => 0);
              let rIdx = 0;
              while (rIdx < flatRows.length) {
                const sig = flatRows[rIdx].techSig;
                if (!sig) {
                  techRowSpans[rIdx] = 1;
                  rIdx++;
                  continue;
                }
                let j = rIdx + 1;
                while (j < flatRows.length && flatRows[j].techSig === sig) j++;
                techRowSpans[rIdx] = j - rIdx;
                rIdx = j;
              }

              return flatRows.map((fr, idx) => {
                const dim = fr.asg && techFilterUid && !matchesFilter(fr.asg.techUid);
                const tSpan = techRowSpans[idx];
                const info = fr.asg
                  ? formatAssignmentTags(
                      fr.asg,
                      fr.deptId,
                      schedule,
                      state,
                      tSpan > 1 ? tSpan : 1,
                      displayOptions
                    )
                  : null;
                return (
                  <tr
                    key={fr.key}
                    className={`${band} ${info?.isSwapped ? 'bg-amber-50/85' : ''} ${dim ? 'opacity-30' : ''}`}
                  >
                    {fr.firstS && (
                      <td rowSpan={sg.rowSpan} className="border border-slate-200/90" style={sc.cellStyle}>
                        <ShiftBadge
                          label={sg.shiftMeta.label}
                          start={sg.shiftMeta.start}
                          end={sg.shiftMeta.end}
                          color={sg.shiftMeta.color}
                          fontSizePx={sc.badgeFontPx}
                          padY={sc.badgePadY}
                          padX={sc.badgePadX}
                          rowCaseClass={rowCaseClass}
                        />
                      </td>
                    )}
                    {isCompact ? (
                      fr.firstD && (
                        <td
                          rowSpan={fr.dSpan}
                          className={`border border-slate-200/90 font-bold text-slate-800 ${rowCaseClass}`}
                          style={sc.cellStyle}
                        >
                          <div>{fr.building}</div>
                          {fr.isIndependentTech && fr.deptName && (
                            <div className="mt-0.5 font-semibold text-blue-800" style={{ fontSize: sc.listTagFont }}>
                              {fr.deptName} · Independen
                            </div>
                          )}
                        </td>
                      )
                    ) : (
                      <>
                        {fr.firstB && (
                          <td
                            rowSpan={fr.bSpan}
                            className={`border border-slate-200/90 font-bold text-slate-800 ${rowCaseClass}`}
                            style={sc.cellStyle}
                          >
                            {fr.building}
                          </td>
                        )}
                        {fr.firstD && (
                          <td
                            rowSpan={fr.dSpan}
                            className={`border border-slate-200/90 font-semibold text-slate-800 ${rowCaseClass}`}
                            style={sc.cellStyle}
                          >
                            {fr.deptName}
                          </td>
                        )}
                      </>
                    )}
                    {tSpan > 0 &&
                      (isCompact ? (
                        <td
                          rowSpan={tSpan}
                          className={`border border-slate-200/90 align-middle break-words ${alignClass} ${cellCaseClass}`}
                          style={sc.cellStyle}
                        >
                          {info ? (
                            <div>
                              <div className="font-bold text-slate-800">
                                {info.prefix}
                                {info.techName}
                              </div>
                              {info.tags.length > 0 && (
                                <div className="mt-0.5 font-medium text-slate-600" style={{ fontSize: sc.listTagFont }}>
                                  {info.tags.join(' · ')}
                                </div>
                              )}
                              {renderManualNoteInline(info.manualNote, sc.listTagFont)}
                            </div>
                          ) : (
                            <span className="italic text-slate-400">Belum ada teknisi</span>
                          )}
                        </td>
                      ) : (
                        <>
                          <td
                            rowSpan={tSpan}
                            className={`border border-slate-200/90 font-bold text-slate-800 align-middle break-words ${alignClass} ${cellCaseClass}`}
                            style={sc.cellStyle}
                          >
                            {info ? (
                              `${info.prefix}${info.techName}`
                            ) : (
                              <span className="italic text-slate-400">Belum ada teknisi</span>
                            )}
                          </td>
                          <td
                            rowSpan={tSpan}
                            className={`border border-slate-200/90 text-slate-600 align-middle break-words ${cellCaseClass}`}
                            style={{ ...sc.cellStyle, fontSize: sc.listTagFont }}
                          >
                            {info && (info.tags.length > 0 || info.manualNote) ? (
                              <div>
                                {info.tags.length > 0 && <div>{info.tags.join(' · ')}</div>}
                                {renderManualNoteInline(info.manualNote, sc.listTagFont)}
                              </div>
                            ) : (
                              '-'
                            )}
                          </td>
                        </>
                      ))}
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
      </div>
    );
  }

  // Dept mode (or Compact Gedung x Jam Kerja mode)
  const bGroups = buildModeDeptStructure(schedule, state, isCompact);
  const dpWidths = isCompact ? colW?.deptCompact : colW?.deptStd;
  const rawColsPx = isCompact
    ? [dpWidths?.[0] || 210, dpWidths?.[1] || 200, dpWidths?.[2] || 280]
    : [
        dpWidths?.[0] || 130,
        dpWidths?.[1] || 210,
        dpWidths?.[2] || 180,
        dpWidths?.[3] || 200,
        dpWidths?.[4] || 260,
      ];
  const sc = computeScaling(rawColsPx);

  return (
    <div ref={wrapRef} className={sc.wrapperClass}>
      <table className="border-collapse table-fixed bg-[#f9fbfd]" style={sc.tableStyle}>
        <colgroup>
          {sc.colPcts.map((pct, i) => (
            <col key={i} style={{ width: pct }} />
          ))}
        </colgroup>
        <thead className={colCaseClass}>
          <tr className="bg-slate-800 text-slate-50">
            <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
              Lokasi Gedung
            </th>
            {!isCompact && (
              <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
                Bagian Produksi
              </th>
            )}
            <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
              Jam Kerja Aktif
            </th>
            <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
              Nama Teknisi
            </th>
            {!isCompact && (
              <th className="border border-slate-300/40 text-left" style={sc.thStyle}>
                Keterangan
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {bGroups.map((bg) => {
            let firstB = true;
            return bg.deptBlocks.map((db, dIdx) => {
              let firstD = true;
              const band = dIdx % 2 === 0 ? 'bg-[#fbfcfe]' : 'bg-[#eff4fa]';
              const targetDeptId = db.dept.compactDeptIds?.[0] || db.dept.id;
              return db.shiftBlocks.map((sb) => {
                const rc = Math.max(1, sb.assigned.length);
                const rows = sb.assigned.length ? sb.assigned : [null];
                return rows.map((a, aIdx) => {
                  const dim = a && techFilterUid && !matchesFilter(a.techUid);
                  const info = a
                    ? formatAssignmentTags(a, targetDeptId, schedule, state, 1, displayOptions)
                    : null;
                  const row = (
                    <tr
                      key={`${bg.building}-${db.dept.id}-${sb.key}-${aIdx}`}
                      className={`${band} ${info?.isSwapped ? 'bg-amber-50/85' : ''} ${dim ? 'opacity-30' : ''}`}
                    >
                      {isCompact ? (
                        firstD && (
                          <td
                            rowSpan={db.totalRowsInDept}
                            className={`border border-slate-200/90 font-bold text-slate-800 ${rowCaseClass}`}
                            style={sc.cellStyle}
                          >
                            <div>{bg.building}</div>
                            {db.dept.isIndependentTech && (
                              <div className="mt-0.5 font-semibold text-blue-800" style={{ fontSize: sc.listTagFont }}>
                                {db.dept.name} · Independen
                              </div>
                            )}
                            {!db.dept.isIndependentTech &&
                              !bg.isMergedBuilding &&
                              bg.deptBlocks.some((x) => x.dept.isIndependentTech) && (
                                <div className="mt-0.5 font-medium text-slate-500" style={{ fontSize: sc.listTagFont }}>
                                  Umum / Reguler
                                </div>
                              )}
                          </td>
                        )
                      ) : (
                        <>
                          {firstB && (
                            <td
                              rowSpan={bg.totalRowsInBuilding}
                              className={`border border-slate-200/90 font-bold text-slate-800 ${rowCaseClass}`}
                              style={sc.cellStyle}
                            >
                              {bg.building}
                            </td>
                          )}
                          {firstD && (
                            <td
                              rowSpan={db.totalRowsInDept}
                              className={`border border-slate-200/90 font-semibold text-slate-800 ${rowCaseClass}`}
                              style={sc.cellStyle}
                            >
                              {db.dept.isMergedPlaceholder ? 'Semua Bagian (Gabungan)' : db.dept.name}
                              {showDeptPriority && db.dept.priorityTier === 'critical' && (
                                <span className="ml-1.5 font-semibold text-amber-700" style={{ fontSize: sc.listTagFont }}>
                                  · Prioritas Kritis
                                </span>
                              )}
                            </td>
                          )}
                        </>
                      )}
                      {aIdx === 0 && (
                        <td rowSpan={rc} className="border border-slate-200/90" style={sc.cellStyle}>
                          <ShiftBadge
                            label={sb.label}
                            color={sb.color}
                            fontSizePx={sc.badgeFontPx}
                            padY={sc.badgePadY}
                            padX={sc.badgePadX}
                            rowCaseClass={rowCaseClass}
                          />
                        </td>
                      )}
                      {isCompact ? (
                        <td
                          className={`border border-slate-200/90 break-words ${alignClass} ${cellCaseClass}`}
                          style={sc.cellStyle}
                        >
                          {info ? (
                            <div>
                              <div className="font-bold text-slate-800">
                                {info.prefix}
                                {info.techName}
                              </div>
                              {info.tags.length > 0 && (
                                <div className="mt-0.5 font-medium text-slate-600" style={{ fontSize: sc.listTagFont }}>
                                  {info.tags.join(' · ')}
                                </div>
                              )}
                              {renderManualNoteInline(info.manualNote, sc.listTagFont)}
                            </div>
                          ) : (
                            <span className="italic text-slate-400">Belum ada teknisi</span>
                          )}
                        </td>
                      ) : (
                        <>
                          <td
                            className={`border border-slate-200/90 font-bold text-slate-800 break-words ${alignClass} ${cellCaseClass}`}
                            style={sc.cellStyle}
                          >
                            {info ? (
                              `${info.prefix}${info.techName}`
                            ) : (
                              <span className="italic text-slate-400">Belum ada teknisi</span>
                            )}
                          </td>
                          <td
                            className={`border border-slate-200/90 text-slate-600 break-words ${cellCaseClass}`}
                            style={{ ...sc.cellStyle, fontSize: sc.listTagFont }}
                          >
                            {info && (info.tags.length > 0 || info.manualNote) ? (
                              <div>
                                {info.tags.length > 0 && <div>{info.tags.join(' · ')}</div>}
                                {renderManualNoteInline(info.manualNote, sc.listTagFont)}
                              </div>
                            ) : (
                              '-'
                            )}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                  firstB = false;
                  firstD = false;
                  return row;
                });
              });
            });
          })}
        </tbody>
      </table>
    </div>
  );
};
