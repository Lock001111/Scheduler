import React from 'react';
import { CalendarClock, Pencil, Trash2 } from 'lucide-react';
import type {
  AppState,
  OutputTableStyleConfig,
  OutputTableTextSize,
  ScheduleOvertimePlan,
  ScheduleRecord,
} from '../types/schedule';
import { normalizeOutputStyleConfig } from '../utils/defaults';
import {
  formatOvertimePlanPeriod,
  getDistinctShiftKeysFromPlan,
  groupOvertimeAssignmentsForDisplay,
} from '../utils/overtimeSync';
import { RichText } from './RichText';

interface OvertimeOutputBlockProps {
  schedule: ScheduleRecord | null;
  state: AppState;
  canEdit?: boolean;
  techFilterUid?: string;
  styleConfigOverride?: OutputTableStyleConfig;
  onEditPlan?: (plan: ScheduleOvertimePlan) => void;
  onDeletePlan?: (plan: ScheduleOvertimePlan) => void;
}

const OT_FONT_CLASSES: Record<
  OutputTableTextSize,
  { header: string; row: string; th: string; td: string }
> = {
  sm: {
    header: 'text-[11px]',
    row: 'text-[10.5px]',
    th: 'text-[10.5px]',
    td: 'text-[10.5px]',
  },
  md: {
    header: 'text-xs',
    row: 'text-[11.5px]',
    th: 'text-[11.5px]',
    td: 'text-[11.5px]',
  },
  lg: {
    header: 'text-[13px]',
    row: 'text-[12.5px]',
    th: 'text-[12.5px]',
    td: 'text-[12.5px]',
  },
};

export const OvertimeOutputBlock: React.FC<OvertimeOutputBlockProps> = ({
  schedule,
  state,
  canEdit = false,
  techFilterUid = '',
  styleConfigOverride,
  onEditPlan,
  onDeletePlan,
}) => {
  const overtimes = schedule?.overtimes;
  if (!schedule || !Array.isArray(overtimes) || overtimes.length === 0) {
    return null;
  }

  const styleCfg = normalizeOutputStyleConfig(styleConfigOverride || state.outputStyleConfig);
  const fCls = OT_FONT_CLASSES[styleCfg.fontSize];

  const sortedPlans = [...overtimes].sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      a.startTime.localeCompare(b.startTime) ||
      a.createdAt.localeCompare(b.createdAt)
  );

  return (
    <div className="mt-3 space-y-2.5">
      {sortedPlans.map((plan) => {
        const distinctShifts = getDistinctShiftKeysFromPlan(plan);
        const isSingleShift = distinctShifts.length <= 1;
        const groupedAssignments = groupOvertimeAssignmentsForDisplay(plan);
        const firstGrp = groupedAssignments[0];

        return (
          <div
            key={plan.id}
            className={`rounded-lg border border-amber-300/90 bg-amber-50/45 overflow-hidden ${fCls.header}`}
          >
            {/* Header Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/90 bg-amber-100/80 px-3 py-2">
              <div className="flex flex-wrap items-center gap-1.5 text-amber-950">
                <CalendarClock className="h-3.5 w-3.5 text-amber-800 shrink-0" />
                <span className="font-extrabold uppercase tracking-wide">
                  Jadwal Lembur · {plan.dayType}
                </span>
                <span className="text-amber-700 font-normal">|</span>
                <span className="font-semibold font-mono-data text-slate-800">
                  {formatOvertimePlanPeriod(plan)}
                </span>
                {plan.reason && (
                  <>
                    <span className="text-amber-700 font-normal">·</span>
                    <span className="font-medium text-slate-700">{plan.reason}</span>
                  </>
                )}
              </div>

              {canEdit && (onEditPlan || onDeletePlan) && (
                <div className="no-export inline-flex items-center gap-1 shrink-0">
                  {onEditPlan && (
                    <button
                      type="button"
                      onClick={() => onEditPlan(plan)}
                      className="rounded border border-violet-300 bg-white p-1 text-violet-700 hover:bg-violet-50 hover:text-violet-900"
                      title={`Edit Jadwal Lembur ${plan.dayType}`}
                      aria-label={`Edit Jadwal Lembur ${plan.dayType}`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {onDeletePlan && (
                    <button
                      type="button"
                      onClick={() => onDeletePlan(plan)}
                      className="rounded border border-red-200 bg-white p-1 text-red-600 hover:bg-red-50"
                      title={`Hapus Jadwal Lembur ${plan.dayType}`}
                      aria-label={`Hapus Jadwal Lembur ${plan.dayType}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Body: Single-Shift compact summary rows OR Multi-Shift table */}
            {groupedAssignments.length === 0 ? (
              <div className="px-3 py-2 text-xs italic text-slate-500">
                Belum ada teknisi lembur pada jadwal ini.
              </div>
            ) : isSingleShift ? (
              <div className="px-3 py-2 bg-white/90 space-y-1.5">
                {firstGrp && (
                  <div className={`flex flex-wrap items-center gap-x-2 text-slate-700 ${fCls.row}`}>
                    <span className="font-bold text-blue-950">Jam Kerja:</span>
                    <span className="font-mono-data font-bold text-blue-900">
                      {firstGrp.shiftLabel}
                    </span>
                  </div>
                )}
                <div className="space-y-1">
                  {groupedAssignments.map((grp) => {
                    const tech = state.technicians.find((t) => t.uid === grp.techUid);
                    const techName = tech?.name || '(Teknisi Dihapus)';
                    const isHighlighted = Boolean(techFilterUid && techFilterUid === grp.techUid);
                    const isDimmed = Boolean(techFilterUid && techFilterUid !== grp.techUid);

                    return (
                      <div
                        key={grp.key}
                        className={`flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded px-2 py-1 leading-snug ${fCls.row} ${
                          isHighlighted
                            ? 'bg-blue-50 ring-1 ring-blue-300'
                            : isDimmed
                              ? 'opacity-45'
                              : 'bg-slate-50/80'
                        }`}
                      >
                        <span className="text-slate-700">
                          <span className="font-semibold text-slate-500">Bagian:</span>{' '}
                          <span className="font-semibold text-slate-900">{grp.inlineAreaText}</span>
                        </span>
                        <span className="text-slate-300">|</span>
                        <span className="text-slate-800">
                          <span className="font-semibold text-slate-500">Teknisi:</span>{' '}
                          <strong className="text-blue-950">{techName}</strong>
                        </span>
                        <span className="text-slate-300">|</span>
                        <span className="text-slate-700">
                          <span className="font-semibold text-slate-500">Catatan:</span>{' '}
                          {grp.note?.trim() ? (
                            <RichText text={grp.note} tabSize={4} />
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto bg-white">
                <table className={`w-full border-collapse ${fCls.td}`}>
                  <thead>
                    <tr className={`bg-slate-800 text-slate-50 ${fCls.th}`}>
                      <th className="border border-slate-300/60 px-2.5 py-1.5 text-left font-bold whitespace-nowrap">
                        Jam Kerja
                      </th>
                      <th className="border border-slate-300/60 px-2.5 py-1.5 text-left font-bold">
                        Bagian Lembur
                      </th>
                      <th className="border border-slate-300/60 px-2.5 py-1.5 text-left font-bold">
                        Teknisi
                      </th>
                      <th className="border border-slate-300/60 px-2.5 py-1.5 text-left font-bold">
                        Catatan / Keterangan
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupedAssignments.map((grp, idx) => {
                      const tech = state.technicians.find((t) => t.uid === grp.techUid);
                      const techName = tech?.name || '(Teknisi Dihapus)';
                      const isHighlighted = Boolean(techFilterUid && techFilterUid === grp.techUid);
                      const isDimmed = Boolean(techFilterUid && techFilterUid !== grp.techUid);

                      return (
                        <tr
                          key={grp.key}
                          className={
                            isHighlighted
                              ? 'bg-blue-50'
                              : isDimmed
                                ? 'opacity-45 bg-white'
                                : idx % 2 === 0
                                  ? 'bg-white'
                                  : 'bg-slate-50/75'
                          }
                        >
                          <td className="border border-slate-300 px-2.5 py-1.5 font-mono-data font-semibold text-blue-950 whitespace-nowrap align-top">
                            {grp.shiftLabel}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-semibold text-slate-800 align-top">
                            {grp.tableAreaLines.length > 1 ? (
                              <div className="space-y-0.5 leading-snug">
                                {grp.tableAreaLines.map((line, lIdx) => (
                                  <div key={lIdx}>{line}</div>
                                ))}
                              </div>
                            ) : (
                              grp.tableAreaLines[0] || '-'
                            )}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-bold text-slate-900 align-top">
                            {techName}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 text-slate-700 align-top">
                            {grp.note?.trim() ? (
                              <RichText text={grp.note} tabSize={4} />
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
