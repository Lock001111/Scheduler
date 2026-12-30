import React from 'react';
import { Pencil } from 'lucide-react';
import type {
  AppState,
  OutputDisplayOptions,
  OutputMode,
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
import { getEffectiveAssignments } from '../utils/scheduler';
import { RichText } from './RichText';

interface OutputTableProps {
  schedule: ScheduleRecord | null;
  state: AppState;
  outputMode: OutputMode;
  isCompact?: boolean;
  techFilterUid?: string;
  displayOptions?: OutputDisplayOptions;
  canQuickEdit?: boolean;
  onQuickEditSlot?: (deptId: string, shiftId: string | null, deptLabel: string, shiftLabel: string) => void;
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

const FONT_SCALE = {
  sm: {
    table: 'text-[11px] sm:text-xs',
    th: 'text-[10px] sm:text-[11px]',
    subTh: 'text-[10px]',
    subNote: 'text-[9.5px]',
    badge: 'text-[10px]',
    cellMain: 'text-[10.5px] xl:text-[11px]',
    cellTag: 'text-[9.5px] xl:text-[10px]',
    listTag: 'text-[10px]',
    empty: 'text-[10px]',
  },
  md: {
    table: 'text-xs sm:text-[13px]',
    th: 'text-[11px] sm:text-xs',
    subTh: 'text-[11px]',
    subNote: 'text-[10px]',
    badge: 'text-[10.5px] sm:text-[11px]',
    cellMain: 'text-[11px] xl:text-xs',
    cellTag: 'text-[10px] xl:text-[11px]',
    listTag: 'text-[11px]',
    empty: 'text-[11px]',
  },
  lg: {
    table: 'text-[13px] sm:text-sm',
    th: 'text-xs sm:text-[13px]',
    subTh: 'text-xs',
    subNote: 'text-[11px]',
    badge: 'text-xs sm:text-[12.5px]',
    cellMain: 'text-xs sm:text-[13px] xl:text-sm',
    cellTag: 'text-[11px] xl:text-xs',
    listTag: 'text-xs',
    empty: 'text-xs',
  },
} as const;

interface ShiftBadgeProps {
  label: string;
  start?: string;
  end?: string;
  color: string;
  sizeClass: string;
  rowCaseClass: string;
}

const ShiftBadge: React.FC<ShiftBadgeProps> = ({
  label,
  start,
  end,
  color,
  sizeClass,
  rowCaseClass,
}) => {
  const parts = splitShiftLabelAndTime(label, start, end);
  return (
    <span
      className={`inline-block rounded-md px-1.5 sm:px-2 py-1 ${sizeClass} font-bold font-mono-data leading-tight ${rowCaseClass}`}
      style={{
        backgroundColor: `${color}14`,
        color,
        border: `1px solid ${color}38`,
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
  canQuickEdit = false,
  onQuickEditSlot,
}) => {
  if (!schedule) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-6 sm:p-8 text-center text-xs sm:text-sm text-slate-500">
        Belum ada jadwal tersimpan pada minggu ini. Centang jam kerja di atas lalu klik Generate &amp; Simpan Jadwal.
      </div>
    );
  }

  const styleCfg = normalizeOutputStyleConfig(state.outputStyleConfig);
  const fs = FONT_SCALE[styleCfg.fontSize];
  const alignClass = getAlignClass(styleCfg.techNameAlign);
  const colCaseClass = getTextCaseClass(styleCfg.textTransformCols);
  const rowCaseClass = getTextCaseClass(styleCfg.textTransformRows);
  const cellCaseClass = getTextCaseClass(styleCfg.textTransformCells);
  const showDeptPriority = displayOptions?.showDeptPriority !== false;

  const widthPct = styleCfg.tableScaleWidth ?? 100;
  const heightPct = styleCfg.tableScaleHeight ?? 100;
  const cellPadY = Math.max(3, Math.round((8 * heightPct) / 100));
  const cellStyle: React.CSSProperties = {
    paddingTop: `${cellPadY}px`,
    paddingBottom: `${cellPadY}px`,
  };
  const tableStyle: React.CSSProperties | undefined =
    widthPct !== 100
      ? { width: `${widthPct}%`, minWidth: widthPct > 100 ? `${widthPct}%` : undefined }
      : undefined;
  const colW = styleCfg.tableColWidths;

  const matchesFilter = (uid: string) => !techFilterUid || uid === techFilterUid;

  const renderManualNoteInline = (noteText: string, cls: string) => {
    if (!noteText) return null;
    return (
      <div className={`${cls} mt-0.5 text-slate-700`}>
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
        ? [{ key: `bldg:${b.building}` }]
        : b.deptBlocks.map((db) => ({ key: `dept:${db.dept.id}` }))
    );
    const mWidths = colW?.matrix || {};
    const shiftColPx = mWidths.shift;
    const hasCustomMatrixWidth = Boolean(shiftColPx || matrixColsMeta.some((c) => mWidths[c.key]));

    return (
      <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
        <table
          className={`w-full border-collapse ${hasCustomMatrixWidth || widthPct !== 100 ? 'table-fixed' : 'lg:table-fixed'} ${fs.table} bg-[#f9fbfd]`}
          style={tableStyle}
        >
          <colgroup>
            <col
              className={shiftColPx ? undefined : 'w-[115px] sm:w-[155px] xl:w-[175px]'}
              style={shiftColPx ? { width: `${shiftColPx}px` } : undefined}
            />
            {matrixColsMeta.map((mc) => (
              <col
                key={mc.key}
                style={mWidths[mc.key] ? { width: `${mWidths[mc.key]}px` } : undefined}
              />
            ))}
          </colgroup>
          <thead className={colCaseClass}>
            <tr>
              <th
                rowSpan={hasSub ? 2 : 1}
                className={`border border-slate-300/40 bg-slate-800 px-2 sm:px-2.5 py-2 sm:py-2.5 text-left ${fs.th} font-semibold text-slate-50 min-w-[115px] lg:min-w-0`}
              >
                Jam Kerja Aktif
              </th>
              {bData.map((b) =>
                b.isMergedBuilding ? (
                  <th
                    key={b.building}
                    rowSpan={hasSub ? 2 : 1}
                    className={`border border-slate-300/40 bg-slate-700 px-2 sm:px-2.5 py-2 sm:py-2.5 text-center ${fs.th} font-semibold text-slate-50 min-w-[120px] lg:min-w-0`}
                  >
                    {b.building}
                  </th>
                ) : (
                  <th
                    key={b.building}
                    colSpan={b.deptBlocks.length}
                    className={`border border-slate-300/40 bg-slate-700 px-2 sm:px-2.5 py-2 text-center ${fs.th} font-semibold text-slate-50 min-w-[120px] lg:min-w-0`}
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
                      className={`border border-slate-300/40 px-2 py-2 text-center ${fs.subTh} font-semibold leading-tight break-words min-w-[112px] lg:min-w-0 ${
                        d.priorityTier === 'critical'
                          ? 'bg-amber-800/90 text-amber-50'
                          : d.priorityTier === 'priority'
                            ? 'bg-slate-600 text-slate-50'
                            : 'bg-slate-600/90 text-slate-100'
                      }`}
                    >
                      <div>{d.name}</div>
                      {subParts.length > 0 && (
                        <div className={`mt-0.5 ${fs.subNote} font-medium text-amber-100/90`}>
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
                  <td className="border border-slate-200/90 px-2 align-middle" style={cellStyle}>
                    <ShiftBadge
                      label={m.label}
                      start={m.start}
                      end={m.end}
                      color={m.color}
                      sizeClass={fs.badge}
                      rowCaseClass={rowCaseClass}
                    />
                  </td>
                  {runs.map((run, rIdx) => {
                    if (run.sig === 'INACTIVE') {
                      return (
                        <td
                          key={rIdx}
                          colSpan={run.span}
                          className="border border-slate-200/90 bg-slate-100/75 px-2 text-center text-slate-400"
                          style={cellStyle}
                        >
                          —
                        </td>
                      );
                    }
                    const primaryDept = run.depts[0];
                    const editableDeptId = primaryDept?.compactDeptIds?.[0] || primaryDept?.id || '';
                    const deptLabel = run.depts.map((d) => d.name).join(', ');
                    const isCritical = run.depts.some((d) => d.priorityTier === 'critical');

                    if (run.sig === 'EMPTY') {
                      return (
                        <td
                          key={rIdx}
                          colSpan={run.span}
                          className={`group relative border border-slate-200/90 px-2 text-center ${fs.empty} italic ${cellCaseClass} ${
                            isCritical ? 'bg-rose-50/85 text-rose-700 font-semibold' : 'text-slate-500'
                          }`}
                          style={cellStyle}
                        >
                          <span>{isCritical && showDeptPriority ? '(Kosong — Prioritas)' : '(Kosong)'}</span>
                          {canQuickEdit && onQuickEditSlot && shiftId && editableDeptId && (
                            <button
                              type="button"
                              onClick={() => onQuickEditSlot(editableDeptId, shiftId, deptLabel, m.label)}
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

                    return (
                      <td
                        key={rIdx}
                        colSpan={run.span}
                        className={`group relative border border-slate-200/90 px-2 align-middle break-words ${alignClass} ${cellCaseClass} ${cellBg}`}
                        style={cellStyle}
                      >
                        <div className={`space-y-1 pr-4 sm:pr-0 ${alignClass}`}>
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
                              <div key={a.slotId} className={`${fs.cellMain} leading-snug`}>
                                <div className="font-semibold text-slate-800">
                                  {info.prefix}
                                  {info.techName}
                                </div>
                                {info.tags.length > 0 && (
                                  <div className={`${fs.cellTag} font-medium text-slate-600`}>
                                    {info.tags.join(' · ')}
                                  </div>
                                )}
                                {renderManualNoteInline(info.manualNote, fs.cellTag)}
                              </div>
                            );
                          })}
                        </div>
                        {canQuickEdit && onQuickEditSlot && shiftId && editableDeptId && (
                          <button
                            type="button"
                            onClick={() => {
                              const cellShiftId = visibleAsgs.find((a) => a.shiftId)?.shiftId || shiftId;
                              onQuickEditSlot(editableDeptId, cellShiftId, deptLabel, m.label);
                            }}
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
    return (
      <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
        <table
          className={`w-full border-collapse ${shWidths || widthPct !== 100 ? 'table-fixed' : 'lg:table-fixed'} ${fs.table} bg-[#f9fbfd]`}
          style={tableStyle}
        >
          {isCompact ? (
            <colgroup>
              <col
                className={shWidths?.[0] ? undefined : 'w-[155px] sm:w-[200px]'}
                style={shWidths?.[0] ? { width: `${shWidths[0]}px` } : undefined}
              />
              <col
                className={shWidths?.[1] ? undefined : 'w-[140px] sm:w-[210px]'}
                style={shWidths?.[1] ? { width: `${shWidths[1]}px` } : undefined}
              />
              <col style={shWidths?.[2] ? { width: `${shWidths[2]}px` } : undefined} />
            </colgroup>
          ) : (
            <colgroup>
              <col
                className={shWidths?.[0] ? undefined : 'w-[180px]'}
                style={shWidths?.[0] ? { width: `${shWidths[0]}px` } : undefined}
              />
              <col
                className={shWidths?.[1] ? undefined : 'w-[130px]'}
                style={shWidths?.[1] ? { width: `${shWidths[1]}px` } : undefined}
              />
              <col
                className={shWidths?.[2] ? undefined : 'w-[210px]'}
                style={shWidths?.[2] ? { width: `${shWidths[2]}px` } : undefined}
              />
              <col
                className={shWidths?.[3] ? undefined : 'w-[200px]'}
                style={shWidths?.[3] ? { width: `${shWidths[3]}px` } : undefined}
              />
              <col style={shWidths?.[4] ? { width: `${shWidths[4]}px` } : undefined} />
            </colgroup>
          )}
          <thead className={colCaseClass}>
            <tr className={`bg-slate-800 text-slate-50 ${fs.th}`}>
              <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[135px] lg:min-w-0">
                Jam Kerja Aktif
              </th>
              <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[125px] lg:min-w-0">
                Lokasi Gedung
              </th>
              {!isCompact && (
                <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[150px] lg:min-w-0">
                  Bagian Produksi
                </th>
              )}
              <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[150px] lg:min-w-0">
                Nama Teknisi
              </th>
              {!isCompact && (
                <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[170px] lg:min-w-0">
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
                    <td className="border border-slate-200/90 px-2.5 py-2">
                      <ShiftBadge
                        label={sg.shiftMeta.label}
                        start={sg.shiftMeta.start}
                        end={sg.shiftMeta.end}
                        color={sg.shiftMeta.color}
                        sizeClass={fs.badge}
                        rowCaseClass={rowCaseClass}
                      />
                    </td>
                    <td className={`border border-slate-200/90 px-2.5 py-2 text-slate-400 text-center ${rowCaseClass}`}>
                      —
                    </td>
                    {!isCompact && (
                      <td className={`border border-slate-200/90 px-2.5 py-2 italic text-slate-400 ${rowCaseClass}`}>
                        Tidak ada bagian dijadwalkan
                      </td>
                    )}
                    <td className={`border border-slate-200/90 px-2.5 py-2 text-slate-400 ${alignClass} ${cellCaseClass}`}>
                      —
                    </td>
                    {!isCompact && (
                      <td className={`border border-slate-200/90 px-2.5 py-2 text-slate-400 ${cellCaseClass}`}>-</td>
                    )}
                  </tr>
                );
              }

              // Flatten rows within this shift group so adjacent same-tech cells (e.g. cross-building rangkap) can merge vertically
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
                      <td rowSpan={sg.rowSpan} className="border border-slate-200/90 px-2.5" style={cellStyle}>
                        <ShiftBadge
                          label={sg.shiftMeta.label}
                          start={sg.shiftMeta.start}
                          end={sg.shiftMeta.end}
                          color={sg.shiftMeta.color}
                          sizeClass={fs.badge}
                          rowCaseClass={rowCaseClass}
                        />
                      </td>
                    )}
                    {isCompact ? (
                      fr.firstD && (
                        <td
                          rowSpan={fr.dSpan}
                          className={`border border-slate-200/90 px-2.5 font-bold text-slate-800 ${rowCaseClass}`}
                          style={cellStyle}
                        >
                          <div>{fr.building}</div>
                          {fr.isIndependentTech && fr.deptName && (
                            <div className={`mt-0.5 ${fs.listTag} font-semibold text-blue-800`}>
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
                            className={`border border-slate-200/90 px-2.5 font-bold text-slate-800 ${rowCaseClass}`}
                            style={cellStyle}
                          >
                            {fr.building}
                          </td>
                        )}
                        {fr.firstD && (
                          <td
                            rowSpan={fr.dSpan}
                            className={`border border-slate-200/90 px-2.5 font-semibold text-slate-800 ${rowCaseClass}`}
                            style={cellStyle}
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
                          className={`border border-slate-200/90 px-2.5 align-middle ${alignClass} ${cellCaseClass}`}
                          style={cellStyle}
                        >
                          {info ? (
                            <div>
                              <div className="font-bold text-slate-800">
                                {info.prefix}
                                {info.techName}
                              </div>
                              {info.tags.length > 0 && (
                                <div className={`mt-0.5 ${fs.listTag} font-medium text-slate-600`}>
                                  {info.tags.join(' · ')}
                                </div>
                              )}
                              {renderManualNoteInline(info.manualNote, fs.listTag)}
                            </div>
                          ) : (
                            <span className="italic text-slate-400">Belum ada teknisi</span>
                          )}
                        </td>
                      ) : (
                        <>
                          <td
                            rowSpan={tSpan}
                            className={`border border-slate-200/90 px-2.5 font-bold text-slate-800 align-middle ${alignClass} ${cellCaseClass}`}
                            style={cellStyle}
                          >
                            {info ? (
                              `${info.prefix}${info.techName}`
                            ) : (
                              <span className="italic text-slate-400">Belum ada teknisi</span>
                            )}
                          </td>
                          <td
                            rowSpan={tSpan}
                            className={`border border-slate-200/90 px-2.5 ${fs.listTag} text-slate-600 align-middle ${cellCaseClass}`}
                            style={cellStyle}
                          >
                            {info && (info.tags.length > 0 || info.manualNote) ? (
                              <div>
                                {info.tags.length > 0 && <div>{info.tags.join(' · ')}</div>}
                                {renderManualNoteInline(info.manualNote, fs.listTag)}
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
  return (
    <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
      <table
        className={`w-full border-collapse ${dpWidths || widthPct !== 100 ? 'table-fixed' : 'lg:table-fixed'} ${fs.table} bg-[#f9fbfd]`}
        style={tableStyle}
      >
        {isCompact ? (
          <colgroup>
            <col
              className={dpWidths?.[0] ? undefined : 'w-[155px] sm:w-[210px]'}
              style={dpWidths?.[0] ? { width: `${dpWidths[0]}px` } : undefined}
            />
            <col
              className={dpWidths?.[1] ? undefined : 'w-[155px] sm:w-[200px]'}
              style={dpWidths?.[1] ? { width: `${dpWidths[1]}px` } : undefined}
            />
            <col style={dpWidths?.[2] ? { width: `${dpWidths[2]}px` } : undefined} />
          </colgroup>
        ) : (
          <colgroup>
            <col
              className={dpWidths?.[0] ? undefined : 'w-[130px]'}
              style={dpWidths?.[0] ? { width: `${dpWidths[0]}px` } : undefined}
            />
            <col
              className={dpWidths?.[1] ? undefined : 'w-[210px]'}
              style={dpWidths?.[1] ? { width: `${dpWidths[1]}px` } : undefined}
            />
            <col
              className={dpWidths?.[2] ? undefined : 'w-[180px]'}
              style={dpWidths?.[2] ? { width: `${dpWidths[2]}px` } : undefined}
            />
            <col
              className={dpWidths?.[3] ? undefined : 'w-[200px]'}
              style={dpWidths?.[3] ? { width: `${dpWidths[3]}px` } : undefined}
            />
            <col style={dpWidths?.[4] ? { width: `${dpWidths[4]}px` } : undefined} />
          </colgroup>
        )}
        <thead className={colCaseClass}>
          <tr className={`bg-slate-800 text-slate-50 ${fs.th}`}>
            <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[130px] lg:min-w-0">
              Lokasi Gedung
            </th>
            {!isCompact && (
              <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[150px] lg:min-w-0">
                Bagian Produksi
              </th>
            )}
            <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[140px] lg:min-w-0">
              Jam Kerja Aktif
            </th>
            <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[155px] lg:min-w-0">
              Nama Teknisi
            </th>
            {!isCompact && (
              <th className="border border-slate-300/40 px-2.5 sm:px-3 py-2 sm:py-2.5 text-left min-w-[170px] lg:min-w-0">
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
                            className={`border border-slate-200/90 px-2.5 font-bold text-slate-800 ${rowCaseClass}`}
                            style={cellStyle}
                          >
                            <div>{bg.building}</div>
                            {db.dept.isIndependentTech && (
                              <div className={`mt-0.5 ${fs.listTag} font-semibold text-blue-800`}>
                                {db.dept.name} · Independen
                              </div>
                            )}
                            {!db.dept.isIndependentTech &&
                              !bg.isMergedBuilding &&
                              bg.deptBlocks.some((x) => x.dept.isIndependentTech) && (
                                <div className={`mt-0.5 ${fs.listTag} font-medium text-slate-500`}>Umum / Reguler</div>
                              )}
                          </td>
                        )
                      ) : (
                        <>
                          {firstB && (
                            <td
                              rowSpan={bg.totalRowsInBuilding}
                              className={`border border-slate-200/90 px-2.5 font-bold text-slate-800 ${rowCaseClass}`}
                              style={cellStyle}
                            >
                              {bg.building}
                            </td>
                          )}
                          {firstD && (
                            <td
                              rowSpan={db.totalRowsInDept}
                              className={`border border-slate-200/90 px-2.5 font-semibold text-slate-800 ${rowCaseClass}`}
                              style={cellStyle}
                            >
                              {db.dept.isMergedPlaceholder ? 'Semua Bagian (Gabungan)' : db.dept.name}
                              {showDeptPriority && db.dept.priorityTier === 'critical' && (
                                <span className={`ml-1.5 ${fs.listTag} font-semibold text-amber-700`}>
                                  · Prioritas Kritis
                                </span>
                              )}
                            </td>
                          )}
                        </>
                      )}
                      {aIdx === 0 && (
                        <td rowSpan={rc} className="border border-slate-200/90 px-2.5" style={cellStyle}>
                          <ShiftBadge
                            label={sb.label}
                            color={sb.color}
                            sizeClass={fs.badge}
                            rowCaseClass={rowCaseClass}
                          />
                        </td>
                      )}
                      {isCompact ? (
                        <td
                          className={`border border-slate-200/90 px-2.5 ${alignClass} ${cellCaseClass}`}
                          style={cellStyle}
                        >
                          {info ? (
                            <div>
                              <div className="font-bold text-slate-800">
                                {info.prefix}
                                {info.techName}
                              </div>
                              {info.tags.length > 0 && (
                                <div className={`mt-0.5 ${fs.listTag} font-medium text-slate-600`}>
                                  {info.tags.join(' · ')}
                                </div>
                              )}
                              {renderManualNoteInline(info.manualNote, fs.listTag)}
                            </div>
                          ) : (
                            <span className="italic text-slate-400">Belum ada teknisi</span>
                          )}
                        </td>
                      ) : (
                        <>
                          <td
                            className={`border border-slate-200/90 px-2.5 font-bold text-slate-800 ${alignClass} ${cellCaseClass}`}
                            style={cellStyle}
                          >
                            {info ? (
                              `${info.prefix}${info.techName}`
                            ) : (
                              <span className="italic text-slate-400">Belum ada teknisi</span>
                            )}
                          </td>
                          <td
                            className={`border border-slate-200/90 px-2.5 ${fs.listTag} text-slate-600 ${cellCaseClass}`}
                            style={cellStyle}
                          >
                            {info && (info.tags.length > 0 || info.manualNote) ? (
                              <div>
                                {info.tags.length > 0 && <div>{info.tags.join(' · ')}</div>}
                                {renderManualNoteInline(info.manualNote, fs.listTag)}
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
