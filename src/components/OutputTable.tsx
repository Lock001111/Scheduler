import React from 'react';
import { Pencil } from 'lucide-react';
import type { AppState, OutputDisplayOptions, OutputMode, ScheduleRecord } from '../types/schedule';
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
  isCompact?: boolean;
  techFilterUid?: string;
  displayOptions?: OutputDisplayOptions;
  canQuickEdit?: boolean;
  onQuickEditSlot?: (deptId: string, shiftId: string | null, deptLabel: string, shiftLabel: string) => void;
}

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

  const matchesFilter = (uid: string) => !techFilterUid || uid === techFilterUid;

  if (outputMode === 'matrix') {
    const eff = getEffectiveAssignments(schedule);
    const bData = buildModeDeptStructure(schedule, state, isCompact);
    const metas = getAllSortedShiftMetas(schedule, state);
    const nonM = bData.filter((b) => !b.isMergedBuilding).flatMap((b) => b.deptBlocks.map((d) => d.dept));

    if (!bData.length || !metas.length) {
      return <div className="p-6 text-center text-sm text-slate-500">Tidak ada jam kerja aktif.</div>;
    }

    const hasSub = nonM.length > 0;
    const totalDataCols = bData.reduce((sum, b) => sum + (b.isMergedBuilding ? 1 : b.deptBlocks.length), 0);

    return (
      <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
        <table className="w-full border-collapse lg:table-fixed text-xs sm:text-[13px] bg-[#f9fbfd]">
          <colgroup>
            <col className="w-[115px] sm:w-[155px] xl:w-[175px]" />
            {Array.from({ length: totalDataCols }).map((_, idx) => (
              <col key={idx} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th
                rowSpan={hasSub ? 2 : 1}
                className="border border-slate-300/40 bg-slate-800 px-2 sm:px-2.5 py-2 sm:py-2.5 text-left text-[11px] sm:text-xs font-semibold text-slate-50 min-w-[115px] lg:min-w-0"
              >
                Jam Kerja Aktif
              </th>
              {bData.map((b) =>
                b.isMergedBuilding ? (
                  <th
                    key={b.building}
                    rowSpan={hasSub ? 2 : 1}
                    className="border border-slate-300/40 bg-slate-700 px-2 sm:px-2.5 py-2 sm:py-2.5 text-center text-[11px] sm:text-xs font-semibold text-slate-50 min-w-[120px] lg:min-w-0"
                  >
                    {b.building}
                  </th>
                ) : (
                  <th
                    key={b.building}
                    colSpan={b.deptBlocks.length}
                    className="border border-slate-300/40 bg-slate-700 px-2 sm:px-2.5 py-2 text-center text-[11px] sm:text-xs font-semibold text-slate-50 min-w-[120px] lg:min-w-0"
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
                    d.priorityTier === 'critical' ? 'Prioritas Kritis' : '',
                    d.isFixedNoRotation ? 'Fix Non-Rotasi' : '',
                  ].filter(Boolean);
                  return (
                    <th
                      key={d.id}
                      className={`border border-slate-300/40 px-2 py-2 text-center text-[11px] font-semibold leading-tight break-words min-w-[112px] lg:min-w-0 ${
                        d.priorityTier === 'critical'
                          ? 'bg-amber-800/90 text-amber-50'
                          : d.priorityTier === 'priority'
                            ? 'bg-slate-600 text-slate-50'
                            : 'bg-slate-600/90 text-slate-100'
                      }`}
                    >
                      <div>{d.name}</div>
                      {subParts.length > 0 && (
                        <div className="mt-0.5 text-[10px] font-medium text-amber-100/90">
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
              const runs = buildMatrixRowRuns(schedule, m, bData, eff, state);
              const shiftId = m.key.startsWith('sh:') ? m.key.slice(3) : null;

              return (
                <tr key={m.key} className={bandClass}>
                  <td className="border border-slate-200/90 px-2 py-2 align-middle">
                    <span
                      className="inline-block rounded-md px-1.5 sm:px-2 py-1 text-[10.5px] sm:text-[11px] font-bold font-mono-data leading-tight"
                      style={{
                        backgroundColor: `${m.color}14`,
                        color: m.color,
                        border: `1px solid ${m.color}38`,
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
                          className="border border-slate-200/90 bg-slate-100/75 px-2 py-2 text-center text-slate-400"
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
                          className={`group relative border border-slate-200/90 px-2 py-2 text-center text-[11px] italic ${
                            isCritical ? 'bg-rose-50/85 text-rose-700 font-semibold' : 'text-slate-500'
                          }`}
                        >
                          <span>{isCritical ? '(Kosong — Prioritas)' : '(Kosong)'}</span>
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
                        className={`group relative border border-slate-200/90 px-2 py-2 align-middle break-words ${cellBg}`}
                      >
                        <div className="space-y-1 pr-4 sm:pr-0">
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
                              <div key={a.slotId} className="text-[11px] xl:text-xs leading-snug">
                                <div className="font-semibold text-slate-800">
                                  {info.prefix}
                                  {info.techName}
                                </div>
                                {info.tags.length > 0 && (
                                  <div className="text-[10px] xl:text-[11px] font-medium text-slate-600">
                                    {info.tags.join(' · ')}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        {canQuickEdit && onQuickEditSlot && shiftId && editableDeptId && (
                          <button
                            type="button"
                            onClick={() => onQuickEditSlot(editableDeptId, shiftId, deptLabel, m.label)}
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
    return (
      <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
        <table className="w-full border-collapse lg:table-fixed text-xs sm:text-[13px] bg-[#f9fbfd]">
          {isCompact ? (
            <colgroup>
              <col className="w-[155px] sm:w-[200px]" />
              <col className="w-[140px] sm:w-[210px]" />
              <col />
            </colgroup>
          ) : (
            <colgroup>
              <col className="w-[180px]" />
              <col className="w-[130px]" />
              <col className="w-[210px]" />
              <col className="w-[200px]" />
              <col />
            </colgroup>
          )}
          <thead>
            <tr className="bg-slate-800 text-slate-50 text-[11px] sm:text-xs">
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
                      <span
                        className="inline-block rounded-md px-2 py-1 text-[11px] font-bold font-mono-data leading-tight"
                        style={{
                          backgroundColor: `${sg.shiftMeta.color}14`,
                          color: sg.shiftMeta.color,
                          border: `1px solid ${sg.shiftMeta.color}38`,
                        }}
                      >
                        {sg.shiftMeta.label}
                      </span>
                    </td>
                    <td className="border border-slate-200/90 px-2.5 py-2 text-slate-400 text-center">—</td>
                    {!isCompact && (
                      <td className="border border-slate-200/90 px-2.5 py-2 italic text-slate-400">
                        Tidak ada bagian dijadwalkan
                      </td>
                    )}
                    <td className="border border-slate-200/90 px-2.5 py-2 text-slate-400">—</td>
                    {!isCompact && <td className="border border-slate-200/90 px-2.5 py-2 text-slate-400">-</td>}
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
                      <td rowSpan={sg.rowSpan} className="border border-slate-200/90 px-2.5 py-2">
                        <span
                          className="inline-block rounded-md px-2 py-1 text-[11px] font-bold font-mono-data leading-tight"
                          style={{
                            backgroundColor: `${sg.shiftMeta.color}14`,
                            color: sg.shiftMeta.color,
                            border: `1px solid ${sg.shiftMeta.color}38`,
                          }}
                        >
                          {sg.shiftMeta.label}
                        </span>
                      </td>
                    )}
                    {isCompact ? (
                      fr.firstD && (
                        <td rowSpan={fr.dSpan} className="border border-slate-200/90 px-2.5 py-2 font-bold text-slate-800">
                          <div>{fr.building}</div>
                          {fr.isIndependentTech && fr.deptName && (
                            <div className="mt-0.5 text-[11px] font-semibold text-blue-800">
                              {fr.deptName} · Independen
                            </div>
                          )}
                        </td>
                      )
                    ) : (
                      <>
                        {fr.firstB && (
                          <td rowSpan={fr.bSpan} className="border border-slate-200/90 px-2.5 py-2 font-bold text-slate-800">
                            {fr.building}
                          </td>
                        )}
                        {fr.firstD && (
                          <td rowSpan={fr.dSpan} className="border border-slate-200/90 px-2.5 py-2 font-semibold text-slate-800">
                            {fr.deptName}
                          </td>
                        )}
                      </>
                    )}
                    {tSpan > 0 && (
                      isCompact ? (
                        <td rowSpan={tSpan} className="border border-slate-200/90 px-2.5 py-2 align-middle">
                          {info ? (
                            <div>
                              <div className="font-bold text-slate-800">
                                {info.prefix}
                                {info.techName}
                              </div>
                              {info.tags.length > 0 && (
                                <div className="mt-0.5 text-[11px] font-medium text-slate-600">
                                  {info.tags.join(' · ')}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="italic text-slate-400">Belum ada teknisi</span>
                          )}
                        </td>
                      ) : (
                        <>
                          <td rowSpan={tSpan} className="border border-slate-200/90 px-2.5 py-2 font-bold text-slate-800 align-middle">
                            {info ? (
                              `${info.prefix}${info.techName}`
                            ) : (
                              <span className="italic text-slate-400">Belum ada teknisi</span>
                            )}
                          </td>
                          <td rowSpan={tSpan} className="border border-slate-200/90 px-2.5 py-2 text-xs text-slate-600 align-middle">
                            {info && info.tags.length ? info.tags.join(' · ') : '-'}
                          </td>
                        </>
                      )
                    )}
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
  return (
    <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
      <table className="w-full border-collapse lg:table-fixed text-xs sm:text-[13px] bg-[#f9fbfd]">
        {isCompact ? (
          <colgroup>
            <col className="w-[155px] sm:w-[210px]" />
            <col className="w-[155px] sm:w-[200px]" />
            <col />
          </colgroup>
        ) : (
          <colgroup>
            <col className="w-[130px]" />
            <col className="w-[210px]" />
            <col className="w-[180px]" />
            <col className="w-[200px]" />
            <col />
          </colgroup>
        )}
        <thead>
          <tr className="bg-slate-800 text-slate-50 text-[11px] sm:text-xs">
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
                          <td rowSpan={db.totalRowsInDept} className="border border-slate-200/90 px-2.5 py-2 font-bold text-slate-800">
                            <div>{bg.building}</div>
                            {db.dept.isIndependentTech && (
                              <div className="mt-0.5 text-[11px] font-semibold text-blue-800">
                                {db.dept.name} · Independen
                              </div>
                            )}
                            {!db.dept.isIndependentTech && !bg.isMergedBuilding && bg.deptBlocks.some((x) => x.dept.isIndependentTech) && (
                              <div className="mt-0.5 text-[11px] font-medium text-slate-500">Umum / Reguler</div>
                            )}
                          </td>
                        )
                      ) : (
                        <>
                          {firstB && (
                            <td rowSpan={bg.totalRowsInBuilding} className="border border-slate-200/90 px-2.5 py-2 font-bold text-slate-800">
                              {bg.building}
                            </td>
                          )}
                          {firstD && (
                            <td rowSpan={db.totalRowsInDept} className="border border-slate-200/90 px-2.5 py-2 font-semibold text-slate-800">
                              {db.dept.isMergedPlaceholder ? 'Semua Bagian (Gabungan)' : db.dept.name}
                              {db.dept.priorityTier === 'critical' && (
                                <span className="ml-1.5 text-[11px] font-semibold text-amber-700">· Prioritas Kritis</span>
                              )}
                            </td>
                          )}
                        </>
                      )}
                      {aIdx === 0 && (
                        <td rowSpan={rc} className="border border-slate-200/90 px-2.5 py-2">
                          <span
                            className="inline-block rounded-md px-2 py-1 text-[11px] font-bold font-mono-data leading-tight"
                            style={{
                              backgroundColor: `${sb.color}14`,
                              color: sb.color,
                              border: `1px solid ${sb.color}38`,
                            }}
                          >
                            {sb.label}
                          </span>
                        </td>
                      )}
                      {isCompact ? (
                        <td className="border border-slate-200/90 px-2.5 py-2">
                          {info ? (
                            <div>
                              <div className="font-bold text-slate-800">
                                {info.prefix}
                                {info.techName}
                              </div>
                              {info.tags.length > 0 && (
                                <div className="mt-0.5 text-[11px] font-medium text-slate-600">
                                  {info.tags.join(' · ')}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="italic text-slate-400">Belum ada teknisi</span>
                          )}
                        </td>
                      ) : (
                        <>
                          <td className="border border-slate-200/90 px-2.5 py-2 font-bold text-slate-800">
                            {info ? `${info.prefix}${info.techName}` : <span className="italic text-slate-400">Belum ada teknisi</span>}
                          </td>
                          <td className="border border-slate-200/90 px-2.5 py-2 text-xs text-slate-600">
                            {info && info.tags.length ? info.tags.join(' · ') : '-'}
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
