import React, { useMemo, useState } from 'react';
import { Eye, Pencil, Plus, Trash2 } from 'lucide-react';
import type { AppState, ScheduleRecord } from '../types/schedule';
import { computeSpanDatesForWeek, formatDateID, getActualWeekInfo, getDayName, getWeekDiff, stepWeekPair } from '../utils/dates';
import { buildScheduleRecord, getBuildingGroups, getShiftGroupKey, isBuildingMerged, sortShiftIdsByScheduleStart } from '../utils/scheduler';
import { Modal } from './Modal';
import { WeekNavigator } from './WeekNavigator';

interface HistoryTabProps {
  state: AppState;
  dashboardWeek: number;
  dashboardYear: number;
  onViewSchedule: (sch: ScheduleRecord) => void;
  onPrepareNewWeek: () => void;
  onSaveState: (next: AppState) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const HistoryTab: React.FC<HistoryTabProps> = ({
  state,
  dashboardWeek,
  dashboardYear,
  onViewSchedule,
  onPrepareNewWeek,
  onSaveState,
  onNotify,
}) => {
  const actual = getActualWeekInfo();
  const nextActual = stepWeekPair(actual.week, actual.year, 1);

  // Independent week navigators per table, seeded from Dashboard week on menu entry
  const [histNav, setHistNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [histShowAll, setHistShowAll] = useState(false);

  const [specialNav, setSpecialNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [specialShowAll, setSpecialShowAll] = useState(false);

  const [swapNav, setSwapNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [swapShowAll, setSwapShowAll] = useState(false);

  const sortedHist = useMemo(
    () => [...state.history].sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber),
    [state.history]
  );

  const displayedHist = useMemo(() => {
    if (histShowAll) return sortedHist;
    return sortedHist.filter((h) => h.weekNumber === histNav.week && h.year === histNav.year);
  }, [sortedHist, histShowAll, histNav]);

  const displayedSpecialLogs = useMemo(() => {
    const rev = [...state.specialLogs].reverse();
    if (specialShowAll) return rev;
    return rev.filter((l) => {
      const diff = getWeekDiff(l.startWeek, l.startYear, specialNav.week, specialNav.year);
      return diff >= 0 && diff < l.durationWeeks;
    });
  }, [state.specialLogs, specialShowAll, specialNav]);

  const displayedSwapLogs = useMemo(() => {
    const rev = [...state.swapLogs].reverse();
    if (swapShowAll) return rev;
    return rev.filter((l) => l.weekNumber === swapNav.week && l.year === swapNav.year);
  }, [state.swapLogs, swapShowAll, swapNav]);

  const [editingSch, setEditingSch] = useState<ScheduleRecord | null>(null);
  const [editWeek, setEditWeek] = useState(1);
  const [editYear, setEditYear] = useState(actual.year);
  const [editSelections, setEditSelections] = useState<Record<string, string[]>>({});
  const [confirmDelete, setConfirmDelete] = useState<ScheduleRecord | null>(null);

  const openEdit = (sch: ScheduleRecord) => {
    setEditingSch(sch);
    setEditWeek(sch.weekNumber);
    setEditYear(sch.year);
    setEditSelections(JSON.parse(JSON.stringify(sch.deptSelections || {})));
  };

  const toggleEditCell = (deptIds: string[], shiftId: string) => {
    const primary = deptIds[0];
    const nextSel = { ...editSelections };
    const arr = nextSel[primary] || [];
    if (arr.includes(shiftId)) {
      deptIds.forEach((id) => {
        nextSel[id] = (nextSel[id] || []).filter((x) => x !== shiftId);
      });
    } else {
      if (arr.length >= 3) {
        onNotify('Maksimal 3 jam kerja per bagian/kolom.', 'error');
        return;
      }
      const ts = state.shifts.find((s) => s.id === shiftId);
      const tg = getShiftGroupKey(ts);
      if (arr.some((id) => getShiftGroupKey(state.shifts.find((s) => s.id === id)) === tg)) {
        onNotify(`Grup shift sama (${ts?.shiftGroup || ts?.name})!`, 'error');
        return;
      }
      deptIds.forEach((id) => {
        nextSel[id] = [...(nextSel[id] || []), shiftId];
      });
    }
    setEditSelections(nextSel);
  };

  const handleSaveEditedHistory = () => {
    if (!editingSch) return;
    const conflict = state.history.find(
      (h) => h.id !== editingSch.id && h.weekNumber === editWeek && h.year === editYear
    );
    if (conflict) {
      onNotify(`W#${editWeek}/${editYear} sudah dipakai oleh jadwal lain.`, 'error');
      return;
    }
    const sp = computeSpanDatesForWeek(editWeek, editYear, state.scheduleSpanConfig, state.shifts);
    const updated = buildScheduleRecord(state, {
      id: editingSch.id,
      weekNumber: editWeek,
      year: editYear,
      startDate: editingSch.isCustomPeriod ? editingSch.startDate : sp.startDate,
      endDate: editingSch.isCustomPeriod ? editingSch.endDate : sp.endDate,
      startTime: editingSch.isCustomPeriod ? editingSch.startTime : sp.startTime,
      endTime: editingSch.isCustomPeriod ? editingSch.endTime : sp.endTime,
      isCustomPeriod: editingSch.isCustomPeriod,
      customPeriodNote: editingSch.customPeriodNote,
      deptSelections: editSelections,
      specialAssignments: editingSch.specialAssignments || [],
      swaps: editingSch.swaps || [],
      generalNote: editingSch.generalNote || '',
      manualNotes: editingSch.manualNotes || {},
    });

    const nextHistory = state.history.map((h) => (h.id === editingSch.id ? updated : h));
    onSaveState({ ...state, history: nextHistory });
    setEditingSch(null);
    onNotify(`Histori W#${editWeek}/${editYear} diperbarui.`, 'success');
  };

  const handleDeleteHistory = () => {
    if (!confirmDelete) return;
    const nextHistory = state.history.filter((h) => h.id !== confirmDelete.id);
    const nextActiveId =
      state.activeScheduleId === confirmDelete.id ? nextHistory[nextHistory.length - 1]?.id || null : state.activeScheduleId;
    onSaveState({ ...state, history: nextHistory, activeScheduleId: nextActiveId });
    setConfirmDelete(null);
    onNotify('Histori jadwal dihapus.', 'info');
  };

  const bGroups = getBuildingGroups(state, true);
  const matrixCols: { building: string; deptIds: string[]; label: string }[] = [];
  bGroups.forEach((g) => {
    if (isBuildingMerged(g.building, state)) {
      matrixCols.push({
        building: g.building,
        deptIds: g.depts.map((d) => d.id),
        label: `Gabungan (${g.depts.map((d) => d.name).join(', ')})`,
      });
    } else {
      g.depts.forEach((d) => matrixCols.push({ building: g.building, deptIds: [d.id], label: d.name }));
    }
  });

  const editSpan = computeSpanDatesForWeek(editWeek, editYear, state.scheduleSpanConfig, state.shifts);
  const histHasSaved = state.history.some((h) => h.weekNumber === histNav.week && h.year === histNav.year);
  const specialHasSaved = state.history.some((h) => h.weekNumber === specialNav.week && h.year === specialNav.year);
  const swapHasSaved = state.history.some((h) => h.weekNumber === swapNav.week && h.year === swapNav.year);

  return (
    <div className="space-y-6">
      {/* Weekly Schedule History */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5 mb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">Histori Jadwal Mingguan</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Baris hijau menandakan minggu berjalan saat ini; biru menandakan minggu depan.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <WeekNavigator
              week={histNav.week}
              year={histNav.year}
              onChange={setHistNav}
              dashboardWeek={dashboardWeek}
              dashboardYear={dashboardYear}
              showAllToggle
              showAll={histShowAll}
              onToggleShowAll={setHistShowAll}
              hasSavedSchedule={histHasSaved}
            />
            <button
              type="button"
              onClick={onPrepareNewWeek}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900"
            >
              <Plus className="h-3.5 w-3.5" />
              Siapkan Minggu Baru
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-xs bg-white">
            <thead>
              <tr className="bg-blue-950 text-white">
                <th className="border border-slate-700 px-3 py-2.5 text-center w-12">No</th>
                <th className="border border-slate-700 px-3 py-2.5 text-center">Week #</th>
                <th className="border border-slate-700 px-3 py-2.5 text-left">Rentang Tanggal &amp; Waktu</th>
                <th className="border border-slate-700 px-3 py-2.5 text-left">Bagian &amp; Jam Kerja Aktif</th>
                <th className="border border-slate-700 px-3 py-2.5 text-left">Tugas / Backup / Catatan</th>
                <th className="border border-slate-700 px-3 py-2.5 text-center">Tukar</th>
                <th className="border border-slate-700 px-3 py-2.5 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {displayedHist.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    {histShowAll
                      ? 'Belum ada histori jadwal.'
                      : `Belum ada histori jadwal tersimpan pada W#${histNav.week}/${histNav.year}. Klik "Lihat Semua" untuk melihat seluruh minggu.`}
                  </td>
                </tr>
              ) : (
                displayedHist.map((sch, idx) => {
                  const isCur = sch.weekNumber === actual.week && sch.year === actual.year;
                  const isNxt = sch.weekNumber === nextActual.week && sch.year === nextActual.year;
                  const isAct = sch.id === state.activeScheduleId;
                  const spCount = sch.specialAssignments.length;
                  const bkCount = sch.baseAssignments.filter((a) => a.isBackup).length;
                  const hasNote = Boolean(sch.generalNote?.trim() || Object.keys(sch.manualNotes || {}).length);

                  return (
                    <tr
                      key={sch.id}
                      className={
                        isCur
                          ? 'bg-emerald-50/70'
                          : isNxt
                          ? 'bg-blue-50/60'
                          : isAct
                          ? 'bg-slate-50'
                          : 'hover:bg-slate-50'
                      }
                    >
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data">
                        {displayedHist.length - idx}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center whitespace-nowrap">
                        <div className="font-bold font-mono-data text-blue-900">
                          W#{sch.weekNumber} ({sch.year})
                        </div>
                        <div className="text-[11px] font-semibold text-slate-600">
                          {isCur ? 'Minggu Ini' : isNxt ? 'Minggu Depan' : isAct ? 'Dibuka' : ''}
                          {sch.isCustomPeriod ? ' · Khusus' : ''}
                        </div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {getDayName(sch.startDate)}, {formatDateID(sch.startDate)} ({sch.startTime})
                        </div>
                        <div className="text-[11px] text-slate-500">
                          s/d {getDayName(sch.endDate)}, {formatDateID(sch.endDate)} ({sch.endTime})
                        </div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5">
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-700">
                          {Object.entries(sch.deptSelections || {})
                            .filter(([, arr]) => arr && arr.length)
                            .map(([dId, arr]) => {
                              const deptName = state.departments.find((d) => d.id === dId)?.name || dId;
                              const codes = sortShiftIdsByScheduleStart(arr, sch.startTime, state)
                                .map((id) => state.shifts.find((s) => s.id === id)?.code || '?')
                                .join(', ');
                              return (
                                <span key={dId}>
                                  <strong>{deptName}:</strong> <span className="font-mono-data">{codes}</span>
                                </span>
                              );
                            })}
                        </div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-[11px] text-slate-700">
                        {[
                          spCount ? `${spCount} Tugas/Cuti` : '',
                          bkCount ? `${bkCount} Backup` : '',
                          hasNote ? 'Catatan Manual' : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || '-'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-semibold">
                        {sch.swaps.length ? `${sch.swaps.length}x` : '0'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onViewSchedule(sch)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <Eye className="h-3 w-3" />
                            Lihat
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(sch)}
                            className="inline-flex items-center gap-1 rounded bg-blue-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-900"
                          >
                            <Pencil className="h-3 w-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(sch)}
                            className="rounded p-1 text-red-600 hover:bg-red-50"
                            title="Hapus"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Special Assignment & Leave Logs */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 mb-4">
          <h2 className="text-base font-bold text-slate-900">
            Log Histori Penugasan Khusus &amp; Cuti / Izin
            {!specialShowAll && ` (Aktif pada W#${specialNav.week}/${specialNav.year})`}
          </h2>
          <WeekNavigator
            week={specialNav.week}
            year={specialNav.year}
            onChange={setSpecialNav}
            dashboardWeek={dashboardWeek}
            dashboardYear={dashboardYear}
            showAllToggle
            showAll={specialShowAll}
            onToggleShowAll={setSpecialShowAll}
            hasSavedSchedule={specialHasSaved}
          />
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-xs bg-white">
            <thead>
              <tr className="bg-slate-900 text-white">
                <th className="border border-slate-700 px-3 py-2 text-center w-12">No</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Waktu Input</th>
                <th className="border border-slate-700 px-3 py-2 text-center">Mulai</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Jenis</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Teknisi</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Tujuan / Status</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Jam / Keterangan</th>
                <th className="border border-slate-700 px-3 py-2 text-center">Lama</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Pengganti</th>
                <th className="border border-slate-700 px-3 py-2 text-center">Status</th>
              </tr>
            </thead>
            <tbody>
              {displayedSpecialLogs.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-6 text-center text-slate-500">
                    {specialShowAll
                      ? 'Belum ada log penugasan khusus atau cuti.'
                      : `Tidak ada penugasan khusus atau cuti aktif pada W#${specialNav.week}/${specialNav.year}.`}
                  </td>
                </tr>
              ) : (
                displayedSpecialLogs.map((l, i) => {
                  const refW = specialShowAll ? actual.week : specialNav.week;
                  const refY = specialShowAll ? actual.year : specialNav.year;
                  let status = l.status;
                  if (status === 'Aktif' && getWeekDiff(l.startWeek, l.startYear, refW, refY) >= l.durationWeeks) {
                    status = 'Selesai';
                  }
                  return (
                    <tr key={l.id} className={status === 'Dihapus' ? 'opacity-60' : ''}>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data">
                        {displayedSpecialLogs.length - i}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 whitespace-nowrap font-mono-data text-slate-600">
                        {new Date(l.timestamp).toLocaleString('id-ID')}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-semibold">
                        W#{l.startWeek}/{l.startYear}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 font-semibold">
                        {l.kind === 'leave' ? 'Cuti / Izin' : 'Tugas Khusus'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 font-bold text-slate-900">{l.techName}</td>
                      <td className="border border-slate-200 px-3 py-2">{l.deptName}</td>
                      <td className="border border-slate-200 px-3 py-2">{l.timeInfo}</td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data">{l.durationWeeks} Mg</td>
                      <td className="border border-slate-200 px-3 py-2">{l.replacementText}</td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-semibold">{status}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Swap Logs */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 mb-4">
          <h2 className="text-base font-bold text-slate-900">
            Log Histori Tukar Shift Teknisi
            {!swapShowAll && ` (W#${swapNav.week}/${swapNav.year})`}
          </h2>
          <WeekNavigator
            week={swapNav.week}
            year={swapNav.year}
            onChange={setSwapNav}
            dashboardWeek={dashboardWeek}
            dashboardYear={dashboardYear}
            showAllToggle
            showAll={swapShowAll}
            onToggleShowAll={setSwapShowAll}
            hasSavedSchedule={swapHasSaved}
          />
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-xs bg-white">
            <thead>
              <tr className="bg-slate-900 text-white">
                <th className="border border-slate-700 px-3 py-2 text-center w-12">No</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Waktu Input</th>
                <th className="border border-slate-700 px-3 py-2 text-center">Week #</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Peserta &amp; Perubahan Jadwal</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Catatan</th>
                <th className="border border-slate-700 px-3 py-2 text-center">Status</th>
              </tr>
            </thead>
            <tbody>
              {displayedSwapLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    {swapShowAll
                      ? 'Belum ada transaksi tukar shift.'
                      : `Belum ada transaksi tukar shift pada W#${swapNav.week}/${swapNav.year}.`}
                  </td>
                </tr>
              ) : (
                displayedSwapLogs.map((l, i) => (
                  <tr key={l.id} className={l.status === 'Dibatalkan' ? 'opacity-60 bg-slate-50' : ''}>
                    <td className="border border-slate-200 px-3 py-2 text-center font-mono-data">
                      {displayedSwapLogs.length - i}
                    </td>
                    <td className="border border-slate-200 px-3 py-2 whitespace-nowrap font-mono-data text-slate-600">
                      {new Date(l.timestamp).toLocaleString('id-ID')}
                    </td>
                    <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-semibold">
                      W#{l.weekNumber}/{l.year}
                    </td>
                    <td className="border border-slate-200 px-3 py-2 space-y-1">
                      {(l.steps || []).map((st, sIdx) => (
                        <div key={sIdx}>
                          <strong>{st.techName}</strong> ({st.fromLocation} · {st.fromShift}) →{' '}
                          <strong>{st.toTechName}</strong>
                        </div>
                      ))}
                    </td>
                    <td className="border border-slate-200 px-3 py-2">{l.note || '-'}</td>
                    <td className="border border-slate-200 px-3 py-2 text-center font-semibold">{l.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Edit History Modal */}
      <Modal
        open={Boolean(editingSch)}
        onClose={() => setEditingSch(null)}
        title="Edit Histori Jadwal Mingguan"
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditingSch(null)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSaveEditedHistory}
              className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
            >
              Simpan Perubahan
            </button>
          </>
        }
      >
        {editingSch && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Week</label>
                <input
                  type="number"
                  min={1}
                  max={53}
                  value={editWeek}
                  onChange={(e) => setEditWeek(Math.min(53, Math.max(1, parseInt(e.target.value, 10) || 1)))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-data"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Tahun</label>
                <input
                  type="number"
                  min={2020}
                  max={2099}
                  value={editYear}
                  onChange={(e) => setEditYear(Math.min(2099, Math.max(2020, parseInt(e.target.value, 10) || 2026)))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-data"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Mulai</label>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold">
                  {editSpan.startDayName}, {formatDateID(editSpan.startDate)}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Selesai</label>
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold">
                  {editSpan.endDayName}, {formatDateID(editSpan.endDate)}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-xs bg-white">
                <thead>
                  <tr className="bg-blue-950 text-white">
                    <th className="border border-slate-700 px-2.5 py-2 text-left">Jam Kerja</th>
                    {matrixCols.map((c) => (
                      <th key={c.deptIds.join(',')} className="border border-slate-700 px-2.5 py-2 text-center">
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {state.shifts.map((sh) => {
                    const grp = getShiftGroupKey(sh);
                    return (
                      <tr key={sh.id}>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-semibold">
                          {sh.name} ({sh.start}-{sh.end})
                        </td>
                        {matrixCols.map((col) => {
                          const arr = editSelections[col.deptIds[0]] || [];
                          const chk = arr.includes(sh.id);
                          const disabled =
                            (!chk && arr.length >= 3) ||
                            (!chk && arr.some((id) => getShiftGroupKey(state.shifts.find((s) => s.id === id)) === grp));
                          return (
                            <td
                              key={col.deptIds.join(',')}
                              onClick={() => !disabled && toggleEditCell(col.deptIds, sh.id)}
                              className={`border border-slate-200 text-center py-1.5 ${
                                chk ? 'bg-blue-100' : disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                              }`}
                            >
                              <input type="checkbox" checked={chk} disabled={disabled} onChange={() => {}} className="h-4 w-4 accent-blue-700" />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Confirmation */}
      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Hapus Histori Jadwal"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleDeleteHistory}
              className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
            >
              Ya, Hapus
            </button>
          </>
        }
      >
        <p className="text-xs text-slate-700">
          Hapus jadwal tersimpan untuk <strong>W#{confirmDelete?.weekNumber}/{confirmDelete?.year}</strong>?
        </p>
      </Modal>
    </div>
  );
};
