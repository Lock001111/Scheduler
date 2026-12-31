import React from 'react';
import { CalendarClock, Pencil, Trash2 } from 'lucide-react';
import type { AppState, ScheduleOvertimePlan, ScheduleRecord } from '../types/schedule';
import { formatOvertimePlanPeriod, getDistinctShiftKeysFromPlan } from '../utils/overtimeSync';
import { RichText } from './RichText';

interface OvertimeOutputBlockProps {
  schedule: ScheduleRecord | null;
  state: AppState;
  canEdit?: boolean;
  techFilterUid?: string;
  onEditPlan?: (plan: ScheduleOvertimePlan) => void;
  onDeletePlan?: (plan: ScheduleOvertimePlan) => void;
}

export const OvertimeOutputBlock: React.FC<OvertimeOutputBlockProps> = ({
  schedule,
  state,
  canEdit = false,
  techFilterUid = '',
  onEditPlan,
  onDeletePlan,
}) => {
  const overtimes = schedule?.overtimes;
  if (!schedule || !Array.isArray(overtimes) || overtimes.length === 0) {
    return null;
  }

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
        const firstAsg = plan.assignments[0];

        return (
          <div
            key={plan.id}
            className="rounded-lg border border-amber-300/90 bg-amber-50/45 overflow-hidden text-xs"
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
                      className="rounded border border-amber-300 bg-white p-1 text-slate-700 hover:bg-blue-50 hover:text-blue-900"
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
            {plan.assignments.length === 0 ? (
              <div className="px-3 py-2 text-xs italic text-slate-500">
                Belum ada teknisi lembur pada jadwal ini.
              </div>
            ) : isSingleShift ? (
              <div className="px-3 py-2 bg-white/90 space-y-1.5">
                {firstAsg && (
                  <div className="flex flex-wrap items-center gap-x-2 text-[11.5px] text-slate-700">
                    <span className="font-bold text-blue-950">Jam Kerja:</span>
                    <span className="font-mono-data font-bold text-blue-900">
                      {firstAsg.shiftLabel}
                    </span>
                  </div>
                )}
                <div className="space-y-1">
                  {plan.assignments.map((asg) => {
                    const tech = state.technicians.find((t) => t.uid === asg.techUid);
                    const techName = tech?.name || '(Teknisi Dihapus)';
                    const areaText = asg.isMergedBuildingSlot
                      ? `${asg.buildingName} (Gabungan)`
                      : `${asg.buildingName} · ${asg.deptLabel}`;
                    const isHighlighted = Boolean(techFilterUid && techFilterUid === asg.techUid);
                    const isDimmed = Boolean(techFilterUid && techFilterUid !== asg.techUid);

                    return (
                      <div
                        key={asg.id}
                        className={`flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded px-2 py-1 text-[11.5px] leading-snug ${
                          isHighlighted
                            ? 'bg-blue-50 ring-1 ring-blue-300'
                            : isDimmed
                              ? 'opacity-45'
                              : 'bg-slate-50/80'
                        }`}
                      >
                        <span className="text-slate-700">
                          <span className="font-semibold text-slate-500">Bagian:</span>{' '}
                          <span className="font-semibold text-slate-900">{areaText}</span>
                        </span>
                        <span className="text-slate-300">|</span>
                        <span className="text-slate-800">
                          <span className="font-semibold text-slate-500">Teknisi:</span>{' '}
                          <strong className="text-blue-950">{techName}</strong>
                        </span>
                        <span className="text-slate-300">|</span>
                        <span className="text-slate-700">
                          <span className="font-semibold text-slate-500">Catatan:</span>{' '}
                          {asg.note?.trim() ? (
                            <RichText text={asg.note} tabSize={4} />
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
                <table className="w-full border-collapse text-[11.5px]">
                  <thead>
                    <tr className="bg-slate-800 text-slate-50">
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
                    {plan.assignments.map((asg, idx) => {
                      const tech = state.technicians.find((t) => t.uid === asg.techUid);
                      const techName = tech?.name || '(Teknisi Dihapus)';
                      const areaText = asg.isMergedBuildingSlot
                        ? `${asg.buildingName} (Gabungan)`
                        : `${asg.buildingName} · ${asg.deptLabel}`;
                      const isHighlighted = Boolean(techFilterUid && techFilterUid === asg.techUid);
                      const isDimmed = Boolean(techFilterUid && techFilterUid !== asg.techUid);

                      return (
                        <tr
                          key={asg.id}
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
                          <td className="border border-slate-300 px-2.5 py-1.5 font-mono-data font-semibold text-blue-950 whitespace-nowrap">
                            {asg.shiftLabel}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-semibold text-slate-800">
                            {areaText}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 font-bold text-slate-900">
                            {techName}
                          </td>
                          <td className="border border-slate-300 px-2.5 py-1.5 text-slate-700">
                            {asg.note?.trim() ? (
                              <RichText text={asg.note} tabSize={4} />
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
