import React from 'react';
import type { Technician } from '../types/schedule';
import {
  YEARLY_SHIFT_BUCKETS,
  YEARLY_STATUS_META,
  buildMonthGroupSpans,
  type YearlyMatrixMode,
  type YearlyShiftTechChip,
  type YearlyTechSummary,
  type YearlyWeekData,
} from '../utils/yearlySchedule';

interface YearlyMatrixTableProps {
  weeks: YearlyWeekData[];
  technicians: Technician[];
  matrixMode: YearlyMatrixMode;
  summaries: Record<string, YearlyTechSummary>;
  highlightedTechUids?: string[];
  compact?: boolean;
  showSummaryCols?: boolean;
  interactive?: boolean;
  onClickWeek?: (weekData: YearlyWeekData) => void;
  onClickTech?: (tech: Technician) => void;
}

export const YearlyMatrixTable: React.FC<YearlyMatrixTableProps> = ({
  weeks,
  technicians,
  matrixMode,
  summaries,
  highlightedTechUids = [],
  compact = false,
  showSummaryCols = true,
  interactive = true,
  onClickWeek,
  onClickTech,
}) => {
  const monthSpans = buildMonthGroupSpans(weeks);
  const hlSet = new Set(highlightedTechUids);
  const hasHighlight = hlSet.size > 0;

  const techMap = new Map(technicians.map((t) => [t.uid, t]));
  const isDense = compact || weeks.length > 20;

  const cellPad = isDense ? 'px-1 py-1 text-[10px]' : 'px-1.5 py-1.5 text-[11px]';
  const weekColW =
    matrixMode === 'shift_x_week'
      ? isDense
        ? 'min-w-[84px]'
        : 'min-w-[116px]'
      : isDense
        ? 'min-w-[46px]'
        : 'min-w-[58px]';

  const shiftRows: {
    key: string;
    label: string;
    short: string;
    rowBg: string;
    getChips: (w: YearlyWeekData) => YearlyShiftTechChip[];
  }[] = [
    ...YEARLY_SHIFT_BUCKETS.map((b) => ({
      key: b.key,
      label: b.label,
      short: b.short,
      rowBg:
        b.key === 'shift1'
          ? 'bg-blue-50/75 text-blue-950'
          : b.key === 'shift2'
            ? 'bg-amber-50/75 text-amber-950'
            : b.key === 'shift3'
              ? 'bg-violet-50/75 text-violet-950'
              : 'bg-teal-50/75 text-teal-950',
      getChips: (w: YearlyWeekData) => w.shiftBuckets[b.key],
    })),
    {
      key: 'tk',
      label: 'Tugas Khusus',
      short: 'TK',
      rowBg: 'bg-teal-100/70 text-teal-950',
      getChips: (w: YearlyWeekData) => w.specialOnlyChips,
    },
    {
      key: 'ct',
      label: 'Cuti / Izin',
      short: 'CT',
      rowBg: 'bg-rose-100/70 text-rose-950',
      getChips: (w: YearlyWeekData) => w.leaveChips,
    },
  ];

  const hasAnySpecialOrLeave =
    weeks.some((w) => w.specialOnlyChips.length > 0 || w.leaveChips.length > 0);
  const visibleShiftRows = hasAnySpecialOrLeave
    ? shiftRows
    : shiftRows.slice(0, 4);

  return (
    <table className="w-full border-collapse text-xs bg-white">
      <thead>
        {/* Month Group Row */}
        <tr>
          <th
            rowSpan={2}
            className={`border border-slate-300 bg-slate-900 text-slate-50 font-bold text-left px-2.5 py-2 whitespace-nowrap ${
              interactive ? 'sticky left-0 z-20' : ''
            } ${matrixMode === 'tech_x_week' ? 'min-w-[155px]' : 'min-w-[130px]'}`}
          >
            {matrixMode === 'tech_x_week' ? 'Teknisi' : 'Shift'}
          </th>
          {monthSpans.map((ms) => (
            <th
              key={ms.key}
              colSpan={ms.count}
              className="border border-slate-300 bg-blue-900 text-white px-1.5 py-1 text-[10px] font-bold uppercase tracking-wide text-center"
            >
              {ms.label}
            </th>
          ))}
          {matrixMode === 'tech_x_week' && showSummaryCols && (
            <th
              colSpan={6}
              className="border border-slate-300 bg-slate-700 text-white px-1.5 py-1 text-[10px] font-bold uppercase tracking-wide text-center"
            >
              Rekap
            </th>
          )}
        </tr>

        {/* Week Numbers Row */}
        <tr>
          {weeks.map((w) => {
            const headerBg = w.isCurrentWeek
              ? 'bg-emerald-700 text-white'
              : w.status === 'saved'
                ? 'bg-slate-800 text-white'
                : w.status === 'predicted'
                  ? 'bg-slate-500 text-white'
                  : 'bg-slate-300 text-slate-600';
            const titleText =
              w.status === 'saved'
                ? `W#${w.week}/${w.year} (${w.startDate} s/d ${w.endDate}) — Jadwal Tersimpan`
                : w.status === 'predicted'
                  ? `W#${w.week}/${w.year} (${w.startDate} s/d ${w.endDate}) — Prediksi (Acuan shift: ${w.refScheduleLabel})`
                  : `W#${w.week}/${w.year} — Belum ada jadwal acuan`;

            return (
              <th
                key={w.key}
                title={titleText}
                className={`border border-slate-300 ${headerBg} ${weekColW} px-1 py-1 text-center align-middle transition-colors ${
                  w.isCurrentWeek ? 'ring-2 ring-inset ring-emerald-300' : ''
                }`}
              >
                {interactive && onClickWeek ? (
                  <button
                    type="button"
                    onClick={() => onClickWeek(w)}
                    className="w-full cursor-pointer hover:underline underline-offset-2 focus:outline-none"
                  >
                    <div className="font-mono-data font-extrabold text-[10.5px] leading-tight">
                      W{w.week}
                      {w.status === 'predicted' && (
                        <span className="ml-0.5 text-[9px] text-amber-200">*</span>
                      )}
                    </div>
                    <div className="font-mono-data text-[9px] opacity-85 leading-tight mt-0.5">
                      {w.isCurrentWeek ? 'Kini' : w.shortDateLabel}
                    </div>
                  </button>
                ) : (
                  <div>
                    <div className="font-mono-data font-extrabold text-[10px] leading-tight">
                      W{w.week}
                      {w.status === 'predicted' && (
                        <span className="ml-0.5 text-[8.5px] text-amber-200">*</span>
                      )}
                    </div>
                    <div className="font-mono-data text-[8.5px] opacity-85 leading-tight">
                      {w.isCurrentWeek ? 'Kini' : w.shortDateLabel}
                    </div>
                  </div>
                )}
              </th>
            );
          })}
          {matrixMode === 'tech_x_week' &&
            showSummaryCols &&
            ['S1', 'S2', 'S3', 'NS', 'CT', 'TK'].map((lbl) => (
              <th
                key={lbl}
                className="border border-slate-300 bg-slate-600 text-white px-1 py-1 text-[10px] font-bold text-center min-w-[30px]"
              >
                {lbl}
              </th>
            ))}
        </tr>
      </thead>

      <tbody>
        {matrixMode === 'tech_x_week' ? (
          technicians.length === 0 ? (
            <tr>
              <td
                colSpan={1 + weeks.length + (showSummaryCols ? 6 : 0)}
                className="border border-slate-200 px-4 py-8 text-center text-slate-500"
              >
                Tidak ada teknisi yang sesuai filter tampilan.
              </td>
            </tr>
          ) : (
            technicians.map((tech, tIdx) => {
              const isHighlighted = hasHighlight && hlSet.has(tech.uid);
              const isDimmed = hasHighlight && !hlSet.has(tech.uid);
              const sum = summaries[tech.uid];
              const rowBg = isHighlighted
                ? 'bg-blue-100/90'
                : tIdx % 2 === 0
                  ? 'bg-white'
                  : 'bg-slate-50/70';
              const roleBadge =
                tech.role === 'leader'
                  ? 'L'
                  : tech.placementMode === 'fixed'
                    ? 'F'
                    : null;

              return (
                <tr
                  key={tech.uid}
                  className={`${rowBg} transition-opacity ${isDimmed ? 'opacity-35' : ''} ${
                    isHighlighted ? 'ring-2 ring-inset ring-blue-500' : ''
                  }`}
                >
                  <td
                    className={`border border-slate-200 px-2.5 py-1.5 font-semibold text-slate-900 whitespace-nowrap ${
                      interactive ? 'sticky left-0 z-10' : ''
                    } ${
                      isHighlighted
                        ? 'bg-blue-100 text-blue-950'
                        : tIdx % 2 === 0
                          ? 'bg-white'
                          : 'bg-slate-50'
                    }`}
                  >
                    {interactive && onClickTech ? (
                      <button
                        type="button"
                        onClick={() => onClickTech(tech)}
                        title={`Klik untuk melihat jadwal lengkap ${tech.name}`}
                        className="inline-flex items-center gap-1.5 text-left hover:text-blue-800 hover:underline underline-offset-2 cursor-pointer"
                      >
                        <span>{tech.name}</span>
                        {roleBadge && (
                          <span
                            className={`rounded px-1 py-0 text-[9px] font-bold border ${
                              roleBadge === 'L'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-violet-50 text-violet-800 border-violet-200'
                            }`}
                          >
                            {roleBadge}
                          </span>
                        )}
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <span>{tech.name}</span>
                        {roleBadge && (
                          <span className="text-[9px] font-bold text-slate-500">({roleBadge})</span>
                        )}
                      </span>
                    )}
                  </td>

                  {weeks.map((w) => {
                    const cell = w.techCells[tech.uid];
                    if (!cell || w.status === 'empty') {
                      return (
                        <td
                          key={w.key}
                          className={`border border-slate-200 ${cellPad} text-center text-slate-300 bg-slate-50/70 font-mono-data ${
                            w.isCurrentWeek ? 'border-x-2 border-x-emerald-400/70' : ''
                          }`}
                        >
                          -
                        </td>
                      );
                    }
                    const meta = YEARLY_STATUS_META[cell.status];
                    const cls = w.status === 'predicted' ? meta.predCellClass : meta.cellClass;
                    const tooltipLines = [
                      `${tech.name} · W#${w.week}/${w.year} (${w.status === 'saved' ? 'Tersimpan' : `Prediksi, acuan ${w.refScheduleLabel}`})`,
                      cell.shiftLabels.length ? `Shift: ${cell.shiftLabels.join(', ')}` : `Status: ${meta.label}`,
                      cell.areas.length ? `Area: ${cell.areas.join(', ')}` : '',
                      cell.note ? `Ket: ${cell.note}` : '',
                    ]
                      .filter(Boolean)
                      .join('\n');

                    return (
                      <td
                        key={w.key}
                        title={tooltipLines}
                        className={`border border-slate-200 ${cellPad} text-center font-mono-data whitespace-nowrap ${cls} ${
                          w.status === 'predicted' ? 'border-dashed' : ''
                        } ${w.isCurrentWeek ? 'border-x-2 border-x-emerald-500/70' : ''} ${
                          isHighlighted ? 'ring-1 ring-inset ring-blue-400/60' : ''
                        }`}
                      >
                        <span className={w.status === 'predicted' ? 'italic' : ''}>{cell.code}</span>
                      </td>
                    );
                  })}

                  {showSummaryCols && (
                    <>
                      {[sum?.s1 || 0, sum?.s2 || 0, sum?.s3 || 0, sum?.ns || 0, sum?.ct || 0, sum?.tk || 0].map(
                        (v, idx) => (
                          <td
                            key={idx}
                            className={`border border-slate-200 px-1 py-1 text-center font-mono-data text-[10.5px] tabular-nums ${
                              v > 0
                                ? idx === 4
                                  ? 'font-bold text-rose-700 bg-rose-50/40'
                                  : idx === 5
                                    ? 'font-bold text-teal-800 bg-teal-50/40'
                                    : 'font-bold text-slate-800'
                                : 'text-slate-300'
                            }`}
                          >
                            {v}
                          </td>
                        )
                      )}
                    </>
                  )}
                </tr>
              );
            })
          )
        ) : (
          visibleShiftRows.map((rowDef) => (
            <tr key={rowDef.key} className="align-top">
              <td
                className={`border border-slate-200 px-2.5 py-2 font-bold whitespace-nowrap ${rowDef.rowBg} ${
                  interactive ? 'sticky left-0 z-10' : ''
                }`}
              >
                <div>{rowDef.label}</div>
                <div className="text-[10px] font-mono-data font-normal opacity-75">({rowDef.short})</div>
              </td>
              {weeks.map((w) => {
                if (w.status === 'empty') {
                  return (
                    <td
                      key={w.key}
                      className={`border border-slate-200 px-1.5 py-2 text-center text-slate-300 bg-slate-50/70 ${
                        w.isCurrentWeek ? 'border-x-2 border-x-emerald-400/70' : ''
                      }`}
                    >
                      -
                    </td>
                  );
                }
                const chips = rowDef.getChips(w);
                return (
                  <td
                    key={w.key}
                    className={`border border-slate-200 px-1 py-1 align-top ${
                      w.status === 'predicted' ? 'bg-slate-50/60 border-dashed' : 'bg-white'
                    } ${w.isCurrentWeek ? 'border-x-2 border-x-emerald-500/70' : ''}`}
                  >
                    {chips.length === 0 ? (
                      <div className="text-center text-slate-300 py-1">-</div>
                    ) : (
                      <div className="flex flex-col gap-0.5">
                        {chips.map((ch) => {
                          const isHl = hasHighlight && hlSet.has(ch.techUid);
                          const isDim = hasHighlight && !hlSet.has(ch.techUid);
                          const meta = YEARLY_STATUS_META[ch.status];
                          const techObj = techMap.get(ch.techUid);
                          const tip = [
                            `${ch.displayName} · W#${w.week}/${w.year}`,
                            ch.note || meta.label,
                          ]
                            .filter(Boolean)
                            .join('\n');

                          const chipClass = `text-left rounded border px-1.5 py-0.5 leading-tight text-[10px] transition-all ${
                            isHl
                              ? 'bg-blue-700 text-white border-blue-900 font-bold ring-1 ring-blue-400'
                              : `${meta.badgeClass} ${w.status === 'predicted' ? 'italic' : ''}`
                          } ${isDim ? 'opacity-25' : ''}`;

                          return interactive && onClickTech && techObj ? (
                            <button
                              key={`${w.key}-${rowDef.key}-${ch.techUid}`}
                              type="button"
                              title={tip}
                              onClick={() => onClickTech(techObj)}
                              className={`${chipClass} cursor-pointer hover:brightness-95`}
                            >
                              {ch.displayName}
                            </button>
                          ) : (
                            <div
                              key={`${w.key}-${rowDef.key}-${ch.techUid}`}
                              title={tip}
                              className={chipClass}
                            >
                              {ch.displayName}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))
        )}
      </tbody>
    </table>
  );
};
