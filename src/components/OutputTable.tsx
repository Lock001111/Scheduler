import React from 'react';
import { Pencil } from 'lucide-react';
import type { AppState, OutputMode, ScheduleRecord } from '../types/schedule';
import {
  buildMatrixRowRuns,
  buildModeDeptStructure,
  buildModeShiftStructure,
  formatAssignmentTags,
  getAllSortedShiftMetas,
} from '../utils/outputView';
import { getEffectiveAssignments } from '../utils/scheduler';

interface OutputTableProps {
  schedule: ScheduleRecord | null;
  state: AppState;
  outputMode: OutputMode;
  techFilterUid?: string;
  canQuickEdit?: boolean;
  onQuickEditSlot?: (deptId: string, shiftId: string | null, deptLabel: string, shiftLabel: string) => void;
}

export const OutputTable: React.FC<OutputTableProps> = ({
  schedule,
  state,
  outputMode,
  techFilterUid = '',
  canQuickEdit = false,
  onQuickEditSlot,
}) => {
  if (!schedule) {
    return (
      <div className="rounded-lg border border-slate-200 p-8 text-center text-sm text-slate-500">
        Belum ada jadwal tersimpan pada minggu ini. Centang jam kerja di atas lalu klik Generate &amp; Simpan Jadwal.
      </div>
    );
  }

  const matchesFilter = (uid: string) => !techFilterUid || uid === techFilterUid;

  if (outputMode === 'matrix') {
    const eff = getEffectiveAssignments(schedule);
    const bData = buildModeDeptStructure(schedule, state);
    const metas = getAllSortedShiftMetas(schedule, state);
    const nonM = bData.filter((b) => !b.isMergedBuilding).flatMap((b) => b.deptBlocks.map((d) => d.dept));

    if (!bData.length || !metas.length) {
      return <div className="p-6 text-center text-sm text-slate-500">Tidak ada jam kerja aktif.</div>;
    }

    const hasSub = nonM.length > 0;

    return (
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-sm bg-white">
          <thead>
            <tr>
              <th
                rowSpan={hasSub ? 2 : 1}
                className="border border-slate-700 bg-blue-950 px-3 py-2.5 text-left text-xs font-semibold text-white min-w-[195px]"
              >
                Jam Kerja Aktif
              </th>
              {bData.map((b) =>
                b.isMergedBuilding ? (
                  <th
                    key={b.building}
                    rowSpan={hasSub ? 2 : 1}
                    className="border border-slate-700 bg-slate-900 px-3 py-2.5 text-center text-xs font-semibold text-white min-w-[160px]"
                  >
                    {b.building}
                  </th>
                ) : (
                  <th
                    key={b.building}
                    colSpan={b.deptBlocks.length}
                    className="border border-slate-700 bg-slate-900 px-3 py-2 text-center text-xs font-semibold text-white"
                  >
                    {b.building}
                  </th>
                )
              )}
            </tr>
            {hasSub && (
              <tr>
                {nonM.map((d) => (
                  <th
                    key={d.id}
                    className={`border border-blue-900 px-3 py-2 text-center text-xs font-semibold text-white min-w-[140px] ${
                      d.priorityTier === 'critical' ? 'bg-amber-700' : 'bg-blue-900'
                    }`}
                  >
                    <div>{d.name}</div>
                    {(d.priorityTier === 'critical' || d.isFixedNoRotation) && (
                      <div className="mt-0.5 text-[10px] font-medium opacity-90">
                        {d.priorityTier === 'critical' ? 'Prioritas Kritis' : ''}
                        {d.priorityTier === 'critical' && d.isFixedNoRotation ? ' · ' : ''}
                        {d.isFixedNoRotation ? 'Fix Non-Rotasi' : ''}
                      </div>
                    )}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {metas.map((m, i) => {
              const bandClass = i % 2 === 0 ? 'bg-white' : 'bg-blue-50/40';
              const runs = buildMatrixRowRuns(schedule, m, bData, eff, state);
              const shiftId = m.key.startsWith('sh:') ? m.key.slice(3) : null;

              return (
                <tr key={m.key} className={bandClass}>
                  <td className="border border-slate-200 px-3 py-2.5 whitespace-nowrap">
                    <span
                      className="inline-block rounded-md px-2.5 py-1 text-xs font-bold font-mono-data"
                      style={{
                        backgroundColor: `${m.color}18`,
                        color: m.color,
                        border: `1px solid ${m.color}40`,
                      }}
                    >
                      {m.label}
                    </span>
                  </td>
                  {runs.map((run, rIdx) => {
                    if (run.sig === 'INACTIVE') {
                      return (
                        <td
                          key={rIdx}
                          colSpan={run.span}
                          className="border border-slate-200 bg-slate-50 px-3 py-2.5 text-center text-slate-400"
                        >
                          —
                        </td>
                      );
                    }
                    const primaryDept = run.depts[0];
                    const deptLabel = run.depts.map((d) => d.name).join(', ');
                    const isCritical = run.depts.some((d) => d.priorityTier === 'critical');

                    if (run.sig === 'EMPTY') {
                      return (
                        <td
                          key={rIdx}
                          colSpan={run.span}
                          className={`group relative border border-slate-200 px-3 py-2.5 text-center text-xs italic ${
                            isCritical ? 'bg-red-50 text-red-700 font-semibold' : 'text-slate-500'
                          }`}
                        >
                          <span>{isCritical ? '(Kosong — Prioritas Kritis)' : '(Kosong)'}</span>
                          {canQuickEdit && onQuickEditSlot && shiftId && primaryDept && (
                            <button
                              type="button"
                              onClick={() => onQuickEditSlot(primaryDept.id, shiftId, deptLabel, m.label)}
                              className="no-export ml-1.5 inline-flex items-center rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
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
                        ? 'bg-amber-50'
                        : hasSp
                        ? 'bg-teal-50'
                        : hasBk
                        ? 'bg-sky-50'
                        : hasFx
                        ? 'bg-violet-50'
                        : '';

                    return (
                      <td
                        key={rIdx}
                        colSpan={run.span}
                        className={`group relative border border-slate-200 px-3 py-2 align-middle min-w-[140px] ${cellBg}`}
                      >
                        <div className="space-y-1.5">
                          {visibleAsgs.map((a) => {
                            const info = formatAssignmentTags(a, primaryDept?.id || '', schedule, state, run.span);
                            return (
                              <div key={a.slotId} className="text-xs leading-snug">
                                <div className="font-bold text-slate-900">
                                  {info.prefix}
                                  {info.techName}
                                </div>
                                {info.tags.length > 0 && (
                                  <div className="text-[11px] font-medium text-slate-600">{info.tags.join(' · ')}</div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        {canQuickEdit && onQuickEditSlot && shiftId && primaryDept && (
                          <button
                            type="button"
                            onClick={() => onQuickEditSlot(primaryDept.id, shiftId, deptLabel, m.label)}
                            className="no-export absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity rounded p-1 bg-white/90 border border-slate-200 text-slate-600 hover:text-blue-700"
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
    const groups = buildModeShiftStructure(schedule, state);
    return (
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-sm bg-white">
          <thead>
            <tr className="bg-blue-950 text-white text-xs">
              <th className="border border-slate-700 px-3 py-2.5 text-left">Jam Kerja Aktif</th>
              <th className="border border-slate-700 px-3 py-2.5 text-left">Lokasi Gedung</th>
              <th className="border border-slate-700 px-3 py-2.5 text-left">Bagian Produksi</th>
              <th className="border border-slate-700 px-3 py-2.5 text-left">Nama Teknisi</th>
              <th className="border border-slate-700 px-3 py-2.5 text-left">Keterangan</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((sg, si) => {
              const band = si % 2 === 0 ? 'bg-white' : 'bg-blue-50/35';
              let firstS = true;
              return sg.buildingBlocks.map((bb) => {
                let firstB = true;
                return bb.deptBlocks.map((db) => {
                  let firstD = true;
                  const rows = db.assigned.length ? db.assigned : [null];
                  return rows.map((a, idx) => {
                    const dim = a && techFilterUid && !matchesFilter(a.techUid);
                    const info = a ? formatAssignmentTags(a, db.dept.id, schedule, state) : null;
                    const row = (
                      <tr
                        key={`${sg.shiftMeta.key}-${bb.building}-${db.dept.id}-${idx}`}
                        className={`${band} ${info?.isSwapped ? 'bg-amber-50' : ''} ${dim ? 'opacity-30' : ''}`}
                      >
                        {firstS && (
                          <td rowSpan={sg.rowSpan} className="border border-slate-200 px-3 py-2.5 whitespace-nowrap">
                            <span
                              className="inline-block rounded-md px-2.5 py-1 text-xs font-bold font-mono-data"
                              style={{
                                backgroundColor: `${sg.shiftMeta.color}18`,
                                color: sg.shiftMeta.color,
                                border: `1px solid ${sg.shiftMeta.color}40`,
                              }}
                            >
                              {sg.shiftMeta.label}
                            </span>
                          </td>
                        )}
                        {firstB && (
                          <td rowSpan={bb.rowSpan} className="border border-slate-200 px-3 py-2.5 font-bold text-slate-900">
                            {bb.building}
                          </td>
                        )}
                        {firstD && (
                          <td rowSpan={db.rowSpan} className="border border-slate-200 px-3 py-2.5 font-semibold text-blue-950">
                            {db.dept.name}
                          </td>
                        )}
                        <td className="border border-slate-200 px-3 py-2.5 font-bold text-slate-900">
                          {info ? `${info.prefix}${info.techName}` : <span className="italic text-slate-400">Belum ada teknisi</span>}
                        </td>
                        <td className="border border-slate-200 px-3 py-2.5 text-xs text-slate-600">
                          {info && info.tags.length ? info.tags.join(' · ') : '-'}
                        </td>
                      </tr>
                    );
                    firstS = false;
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
  }

  // Dept mode
  const bGroups = buildModeDeptStructure(schedule, state);
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full border-collapse text-sm bg-white">
        <thead>
          <tr className="bg-blue-950 text-white text-xs">
            <th className="border border-slate-700 px-3 py-2.5 text-left">Lokasi Gedung</th>
            <th className="border border-slate-700 px-3 py-2.5 text-left">Bagian Produksi</th>
            <th className="border border-slate-700 px-3 py-2.5 text-left">Jam Kerja Aktif</th>
            <th className="border border-slate-700 px-3 py-2.5 text-left">Nama Teknisi</th>
            <th className="border border-slate-700 px-3 py-2.5 text-left">Keterangan</th>
          </tr>
        </thead>
        <tbody>
          {bGroups.map((bg) => {
            let firstB = true;
            return bg.deptBlocks.map((db, dIdx) => {
              let firstD = true;
              const band = dIdx % 2 === 0 ? 'bg-white' : 'bg-blue-50/35';
              return db.shiftBlocks.map((sb) => {
                const rc = Math.max(1, sb.assigned.length);
                const rows = sb.assigned.length ? sb.assigned : [null];
                return rows.map((a, aIdx) => {
                  const dim = a && techFilterUid && !matchesFilter(a.techUid);
                  const info = a ? formatAssignmentTags(a, db.dept.id, schedule, state) : null;
                  const row = (
                    <tr
                      key={`${bg.building}-${db.dept.id}-${sb.key}-${aIdx}`}
                      className={`${band} ${info?.isSwapped ? 'bg-amber-50' : ''} ${dim ? 'opacity-30' : ''}`}
                    >
                      {firstB && (
                        <td rowSpan={bg.totalRowsInBuilding} className="border border-slate-200 px-3 py-2.5 font-bold text-slate-900">
                          {bg.building}
                        </td>
                      )}
                      {firstD && (
                        <td rowSpan={db.totalRowsInDept} className="border border-slate-200 px-3 py-2.5 font-semibold text-blue-950">
                          {db.dept.isMergedPlaceholder ? 'Semua Bagian (Gabungan)' : db.dept.name}
                          {db.dept.priorityTier === 'critical' && (
                            <span className="ml-1.5 text-[11px] font-semibold text-amber-700">· Prioritas Kritis</span>
                          )}
                        </td>
                      )}
                      {aIdx === 0 && (
                        <td rowSpan={rc} className="border border-slate-200 px-3 py-2.5 whitespace-nowrap">
                          <span
                            className="inline-block rounded-md px-2.5 py-1 text-xs font-bold font-mono-data"
                            style={{
                              backgroundColor: `${sb.color}18`,
                              color: sb.color,
                              border: `1px solid ${sb.color}40`,
                            }}
                          >
                            {sb.label}
                          </span>
                        </td>
                      )}
                      <td className="border border-slate-200 px-3 py-2.5 font-bold text-slate-900">
                        {info ? `${info.prefix}${info.techName}` : <span className="italic text-slate-400">Belum ada teknisi</span>}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-xs text-slate-600">
                        {info && info.tags.length ? info.tags.join(' · ') : '-'}
                      </td>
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
