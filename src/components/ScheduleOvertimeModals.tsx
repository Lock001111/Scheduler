import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Plus, Trash2 } from 'lucide-react';
import type {
  AppState,
  OvertimeDayType,
  ScheduleOvertimeAssignment,
  ScheduleOvertimePlan,
  ScheduleRecord,
  ShiftDefinition,
} from '../types/schedule';
import { formatDateID, getDayName, uid } from '../utils/dates';
import {
  formatCompactShiftLabel,
  getDepartmentsGroupedOrder,
  getScheduleShiftPool,
} from '../utils/scheduler';
import {
  getDefaultOvertimeWindowForDay,
  getTechYearlyOvertimeStats,
  validateOvertimeWindow,
  WEEK_DAY_OPTIONS,
  type OvertimeSlotDescriptor,
} from '../utils/overtimeSync';
import { Modal } from './Modal';

/* 1. OVERTIME MANUAL ASSIGNMENT MODAL (after clicking Generate Lembur) */
interface SlotTechEntry {
  tempId: string;
  techUid: string;
  note: string;
}

interface OvertimeAssignModalProps {
  open: boolean;
  onClose: () => void;
  weekNumber: number;
  year: number;
  dayType: OvertimeDayType;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  slots: OvertimeSlotDescriptor[];
  schedule: ScheduleRecord | null;
  state: AppState;
  onConfirm: (payload: { reason: string; assignments: ScheduleOvertimeAssignment[] }) => void;
}

export const OvertimeAssignModal: React.FC<OvertimeAssignModalProps> = ({
  open,
  onClose,
  weekNumber,
  year,
  dayType,
  startDate,
  startTime,
  endDate,
  endTime,
  slots,
  schedule,
  state,
  onConfirm,
}) => {
  const [reason, setReason] = useState('Lembur Produksi');
  const [slotEntries, setSlotEntries] = useState<Record<string, SlotTechEntry[]>>({});
  const [activeSlotKeys, setActiveSlotKeys] = useState<string[]>([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    setReason(`Lembur ${dayType}`);
    const init: Record<string, SlotTechEntry[]> = {};
    const keys: string[] = [];
    slots.forEach((sl) => {
      keys.push(sl.slotKey);
      init[sl.slotKey] = [{ tempId: uid('otrow'), techUid: '', note: '' }];
    });
    setActiveSlotKeys(keys);
    setSlotEntries(init);
  }, [open, slots, dayType]);

  const yearlyStats = useMemo(() => getTechYearlyOvertimeStats(state, year), [state, year]);

  const specialTechMap = useMemo(() => {
    const m = new Map<string, string>();
    (schedule?.specialAssignments || []).forEach((sa) => {
      m.set(sa.techUid, sa.kind === 'leave' ? `Cuti/Izin (${sa.leaveReason || 'Off'})` : 'Tugas Khusus');
    });
    return m;
  }, [schedule]);

  const sortedTechs = useMemo(() => {
    return state.technicians
      .filter((t) => t.isActive !== false)
      .sort((a, b) => {
        const ca = yearlyStats[a.uid]?.count ?? 0;
        const cb = yearlyStats[b.uid]?.count ?? 0;
        if (ca !== cb) return ca - cb;
        if (a.role !== b.role) return a.role === 'technician' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [state.technicians, yearlyStats]);

  const visibleSlots = slots.filter((s) => activeSlotKeys.includes(s.slotKey));

  // Count how many times each technician is chosen across slots in this modal
  const selectedCountMap = useMemo(() => {
    const counts: Record<string, number> = {};
    visibleSlots.forEach((sl) => {
      (slotEntries[sl.slotKey] || []).forEach((ent) => {
        if (ent.techUid) counts[ent.techUid] = (counts[ent.techUid] || 0) + 1;
      });
    });
    return counts;
  }, [visibleSlots, slotEntries]);

  const handleAddTechRow = (slotKey: string) => {
    setSlotEntries((prev) => ({
      ...prev,
      [slotKey]: [...(prev[slotKey] || []), { tempId: uid('otrow'), techUid: '', note: '' }],
    }));
  };

  const handleRemoveTechRow = (slotKey: string, tempId: string) => {
    setSlotEntries((prev) => {
      const nextList = (prev[slotKey] || []).filter((r) => r.tempId !== tempId);
      return {
        ...prev,
        [slotKey]: nextList.length > 0 ? nextList : [{ tempId: uid('otrow'), techUid: '', note: '' }],
      };
    });
  };

  const handleRemoveSlot = (slotKey: string) => {
    setActiveSlotKeys((prev) => prev.filter((k) => k !== slotKey));
  };

  const handleSubmit = () => {
    if (visibleSlots.length === 0) {
      setErr('Tidak ada slot bagian/jam kerja lembur yang tersisa.');
      return;
    }

    const assignments: ScheduleOvertimeAssignment[] = [];
    for (const sl of visibleSlots) {
      const rows = (slotEntries[sl.slotKey] || []).filter((r) => Boolean(r.techUid));
      if (rows.length === 0) {
        setErr(
          `Pilih minimal 1 teknisi untuk ${sl.buildingName} — ${sl.deptLabel} (${sl.shiftLabel}), atau hapus slot jika tidak dibutuhkan.`
        );
        return;
      }
      const seenTechInSlot = new Set<string>();
      for (const r of rows) {
        if (seenTechInSlot.has(r.techUid)) {
          const tName = state.technicians.find((t) => t.uid === r.techUid)?.name || '-';
          setErr(`Teknisi "${tName}" tercantum ganda pada slot ${sl.deptLabel} (${sl.shiftLabel}).`);
          return;
        }
        seenTechInSlot.add(r.techUid);
        assignments.push({
          id: uid('ota'),
          logId: uid('ot'),
          deptId: sl.deptId,
          ...(sl.deptIds.length > 1 ? { deptIds: sl.deptIds } : {}),
          deptLabel: sl.deptLabel,
          buildingName: sl.buildingName,
          ...(sl.isMergedBuildingSlot ? { isMergedBuildingSlot: true } : {}),
          shiftId: sl.shiftId,
          shiftLabel: sl.shiftLabel,
          startTime: sl.startTime,
          endTime: sl.endTime,
          techUid: r.techUid,
          note: r.note.trim(),
        });
      }
    }

    onConfirm({
      reason: reason.trim() || `Lembur ${dayType}`,
      assignments,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Penentuan Manual Teknisi Lembur — ${dayType} (W#${weekNumber}/${year})`}
      size="xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Kembali Edit Jam
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700"
          >
            Simpan Jadwal Lembur
          </button>
        </>
      }
    >
      <div className="space-y-3.5 text-xs">
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950 space-y-1">
          <div className="flex flex-wrap items-center gap-2 font-bold">
            <CalendarClock className="h-4 w-4 text-amber-700 shrink-0" />
            <span>
              {dayType}: {getDayName(startDate)}, {formatDateID(startDate)} ({startTime}) s/d{' '}
              {getDayName(endDate)}, {formatDateID(endDate)} ({endTime})
            </span>
          </div>
          <p className="text-[11px] text-amber-900 leading-snug">
            Teknisi lembur diisi manual (tanpa rotasi otomatis). Daftar teknisi diurutkan dari frekuensi lembur paling sedikit pada tahun <strong>{year}</strong> agar pembagian lembur lebih adil.
          </p>
        </div>

        {err && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-medium text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{err}</span>
          </div>
        )}

        <div>
          <label className="block font-semibold text-slate-700 mb-1">
            Keperluan / Jenis Pekerjaan Lembur (Opsional)
          </label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Misal: Lembur Produksi, Preventive Maintenance, Overhaul..."
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
          />
        </div>

        <div className="space-y-2.5">
          {visibleSlots.map((sl) => {
            const entries = slotEntries[sl.slotKey] || [];
            return (
              <div
                key={sl.slotKey}
                className={`rounded-lg border p-3 space-y-2.5 ${
                  sl.priorityTier === 'critical'
                    ? 'border-amber-300 bg-amber-50/35'
                    : 'border-slate-200 bg-slate-50/75'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">
                      {sl.buildingName}
                      {sl.priorityTier === 'critical' ? ' · Prioritas Kritis' : ''}
                    </div>
                    <div className="text-sm font-bold text-slate-900">{sl.deptLabel}</div>
                    <div className="text-xs font-mono-data font-bold text-blue-900">{sl.shiftLabel}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleAddTechRow(sl.slotKey)}
                      className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-50"
                    >
                      <Plus className="h-3 w-3" />
                      Tambah Teknisi
                    </button>
                    {visibleSlots.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSlot(sl.slotKey)}
                        className="rounded-md border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50"
                        title="Hapus Slot Ini"
                        aria-label="Hapus Slot Ini"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  {entries.map((ent, idx) => {
                    const specialTag = ent.techUid ? specialTechMap.get(ent.techUid) : undefined;
                    const dupAcrossSlots = ent.techUid && (selectedCountMap[ent.techUid] || 0) > 1;
                    const st = ent.techUid ? yearlyStats[ent.techUid] : undefined;
                    return (
                      <div key={ent.tempId} className="space-y-1">
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                          <div className="md:col-span-6">
                            <select
                              value={ent.techUid}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSlotEntries((prev) => ({
                                  ...prev,
                                  [sl.slotKey]: (prev[sl.slotKey] || []).map((row) =>
                                    row.tempId === ent.tempId ? { ...row, techUid: val } : row
                                  ),
                                }));
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="">-- Pilih Teknisi Lembur #{idx + 1} --</option>
                              {sortedTechs.map((t) => {
                                const stat = yearlyStats[t.uid];
                                const cnt = stat?.count ?? 0;
                                const hrs = stat?.hours ?? 0;
                                const spInfo = specialTechMap.get(t.uid);
                                const bldg = t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding;
                                const isSameBldg = t.homeBuilding === 'ALL' || t.homeBuilding === sl.buildingName;
                                return (
                                  <option key={t.uid} value={t.uid}>
                                    {t.role === 'leader' ? '[Leader] ' : ''}
                                    {t.name} ({bldg}
                                    {isSameBldg ? '' : ' · Lintas'}) — {cnt}× / {hrs}j thn {year}
                                    {spInfo ? ` [${spInfo}]` : ''}
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                          <div className="md:col-span-5">
                            <input
                              type="text"
                              value={ent.note}
                              onChange={(e) => {
                                const val = e.target.value;
                                setSlotEntries((prev) => ({
                                  ...prev,
                                  [sl.slotKey]: (prev[sl.slotKey] || []).map((row) =>
                                    row.tempId === ent.tempId ? { ...row, note: val } : row
                                  ),
                                }));
                              }}
                              placeholder="Catatan / keterangan tugas lembur (opsional)..."
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="md:col-span-1 flex justify-end">
                            {entries.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveTechRow(sl.slotKey, ent.tempId)}
                                className="rounded p-1.5 text-red-600 hover:bg-red-50"
                                title="Hapus Baris Teknisi"
                                aria-label="Hapus Baris Teknisi"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        {(specialTag || dupAcrossSlots || st) && ent.techUid && (
                          <div className="flex flex-wrap gap-2 px-1 text-[11px]">
                            <span className="text-slate-600 font-mono-data">
                              Rekap {year}: <strong>{st?.count ?? 0}× lembur</strong> ({st?.hours ?? 0} jam
                              {st ? `, Sabtu ${st.saturdayCount}× / Minggu ${st.sundayCount}×` : ''})
                            </span>
                            {specialTag && (
                              <span className="font-semibold text-amber-800">
                                ⚠ Sedang {specialTag} pada minggu ini
                              </span>
                            )}
                            {dupAcrossSlots && (
                              <span className="font-semibold text-blue-800">
                                ℹ Dipilih pada lebih dari 1 slot di rencana lembur ini
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
};

/* 2. OVERTIME EDIT MODAL (from Edit icon on each Overtime Block in Output) */
interface OvertimeEditModalProps {
  open: boolean;
  onClose: () => void;
  plan: ScheduleOvertimePlan | null;
  schedule: ScheduleRecord | null;
  state: AppState;
  onSavePlan: (updatedPlan: ScheduleOvertimePlan) => void;
}

export const OvertimeEditModal: React.FC<OvertimeEditModalProps> = ({
  open,
  onClose,
  plan,
  schedule,
  state,
  onSavePlan,
}) => {
  const [dayType, setDayType] = useState<OvertimeDayType>('Sabtu');
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('07:00');
  const [endDate, setEndDate] = useState('');
  const [endTime, setEndTime] = useState('23:00');
  const [reason, setReason] = useState('');
  const [assignments, setAssignments] = useState<ScheduleOvertimeAssignment[]>([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open || !plan) return;
    setErr('');
    setDayType(plan.dayType);
    setStartDate(plan.startDate);
    setStartTime(plan.startTime);
    setEndDate(plan.endDate);
    setEndTime(plan.endTime);
    setReason(plan.reason || '');
    setAssignments(JSON.parse(JSON.stringify(plan.assignments || [])));
  }, [open, plan]);

  const activeDepts = useMemo(() => getDepartmentsGroupedOrder(state, true), [state]);
  const shiftPool = useMemo(() => {
    const base = schedule ? getScheduleShiftPool(schedule, state) : state.shifts;
    const extras = plan?.customShifts || [];
    const seen = new Set(base.map((s) => s.id));
    return [...base, ...extras.filter((s) => !seen.has(s.id))].filter((s) => s.isActive !== false);
  }, [schedule, plan, state]);

  const targetYear = schedule?.year || new Date().getFullYear();
  const yearlyStats = useMemo(() => getTechYearlyOvertimeStats(state, targetYear), [state, targetYear]);
  const sortedTechs = useMemo(() => {
    return state.technicians
      .filter((t) => t.isActive !== false)
      .sort((a, b) => {
        const ca = yearlyStats[a.uid]?.count ?? 0;
        const cb = yearlyStats[b.uid]?.count ?? 0;
        if (ca !== cb) return ca - cb;
        return a.name.localeCompare(b.name);
      });
  }, [state.technicians, yearlyStats]);

  if (!plan || !schedule) return null;

  const handleChangeDayType = (nextDay: OvertimeDayType) => {
    setDayType(nextDay);
    const win = getDefaultOvertimeWindowForDay(schedule.weekNumber, schedule.year, nextDay);
    setStartDate(win.startDate);
    setEndDate(win.endDate);
  };

  const handleAddRow = () => {
    const firstDept = activeDepts[0];
    const firstShift: ShiftDefinition | undefined = shiftPool[0];
    setAssignments((prev) => [
      ...prev,
      {
        id: uid('ota'),
        logId: uid('ot'),
        deptId: firstDept?.id || '',
        deptLabel: firstDept?.name || 'Umum',
        buildingName: firstDept?.building || '-',
        shiftId: firstShift?.id || '',
        shiftLabel: formatCompactShiftLabel(firstShift),
        startTime: firstShift?.start || startTime,
        endTime: firstShift?.end || endTime,
        techUid: '',
        note: '',
      },
    ]);
  };

  const handleSave = () => {
    const winCheck = validateOvertimeWindow(startDate, startTime, endDate, endTime);
    if (!winCheck.ok) {
      setErr(winCheck.error || 'Rentang waktu lembur tidak valid.');
      return;
    }
    if (assignments.length === 0) {
      setErr('Minimal harus ada 1 penugasan teknisi lembur (atau gunakan ikon Hapus untuk menghapus jadwal lembur ini).');
      return;
    }
    const seenSlotTech = new Set<string>();
    for (const a of assignments) {
      if (!a.techUid) {
        setErr('Semua baris harus memiliki teknisi yang dipilih.');
        return;
      }
      const areaKey = a.isMergedBuildingSlot ? `M:${a.buildingName}` : a.deptId || a.buildingName;
      const shiftKey = a.shiftId || `${a.startTime}-${a.endTime}`;
      const dupKey = `${areaKey}::${shiftKey}::${a.techUid}`;
      if (seenSlotTech.has(dupKey)) {
        const tName = state.technicians.find((t) => t.uid === a.techUid)?.name || a.techUid;
        setErr(`Teknisi "${tName}" tercantum ganda pada bagian dan jam kerja yang sama (${a.shiftLabel}).`);
        return;
      }
      seenSlotTech.add(dupKey);
    }

    // Rebuild deptSelections from edited assignments so matrix metadata stays accurate
    const rebuiltSel: Record<string, string[]> = {};
    assignments.forEach((a) => {
      const targetIds = a.deptIds && a.deptIds.length > 0 ? a.deptIds : a.deptId ? [a.deptId] : [];
      targetIds.forEach((did) => {
        if (!a.shiftId) return;
        const arr = rebuiltSel[did] || [];
        if (!arr.includes(a.shiftId)) arr.push(a.shiftId);
        rebuiltSel[did] = arr;
      });
    });

    onSavePlan({
      ...plan,
      dayType,
      startDate,
      startTime,
      endDate,
      endTime,
      reason: reason.trim() || `Lembur ${dayType}`,
      deptSelections: rebuiltSel,
      assignments: assignments.map((a) => ({ ...a, note: a.note.trim() })),
      updatedAt: new Date().toISOString(),
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Edit Jadwal Lembur · ${plan.dayType} (W#${schedule.weekNumber}/${schedule.year})`}
      size="xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
          >
            Simpan Perubahan Lembur
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {err && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-medium text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{err}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 rounded-lg border border-amber-200 bg-amber-50/65 p-3">
          <div className="sm:col-span-3">
            <label className="block font-semibold text-slate-700 mb-1">Hari Lembur</label>
            <select
              value={dayType}
              onChange={(e) => handleChangeDayType(e.target.value as OvertimeDayType)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
            >
              {WEEK_DAY_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-4">
            <label className="block font-semibold text-slate-700 mb-1">Tanggal &amp; Jam Mulai</label>
            <div className="flex gap-1.5">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-data"
              />
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-data"
              />
            </div>
          </div>
          <div className="sm:col-span-4">
            <label className="block font-semibold text-slate-700 mb-1">Tanggal &amp; Jam Selesai</label>
            <div className="flex gap-1.5">
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-data"
              />
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-data"
              />
            </div>
          </div>
          <div className="sm:col-span-12">
            <label className="block font-semibold text-slate-700 mb-1">Keperluan / Keterangan Umum Lembur</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-slate-800">Daftar Penugasan Teknisi Lembur ({assignments.length})</span>
          <button
            type="button"
            onClick={handleAddRow}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100"
          >
            <Plus className="h-3.5 w-3.5" />
            Tambah Baris Lembur
          </button>
        </div>

        <div className="space-y-2">
          {assignments.map((asg, idx) => (
            <div
              key={asg.id}
              className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end rounded-lg border border-slate-200 bg-slate-50/75 p-2.5"
            >
              <div className="md:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Jam Kerja</label>
                <select
                  value={asg.shiftId}
                  onChange={(e) => {
                    const sh = shiftPool.find((s) => s.id === e.target.value);
                    setAssignments((prev) =>
                      prev.map((row, rIdx) =>
                        rIdx === idx
                          ? {
                              ...row,
                              shiftId: e.target.value,
                              shiftLabel: sh ? formatCompactShiftLabel(sh) : row.shiftLabel,
                              startTime: sh?.start || row.startTime,
                              endTime: sh?.end || row.endTime,
                            }
                          : row
                      )
                    );
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {!shiftPool.some((s) => s.id === asg.shiftId) && asg.shiftId && (
                    <option value={asg.shiftId}>{asg.shiftLabel}</option>
                  )}
                  {shiftPool.map((sh) => (
                    <option key={sh.id} value={sh.id}>
                      {formatCompactShiftLabel(sh)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Bagian</label>
                <select
                  value={asg.isMergedBuildingSlot ? `MERGED::${asg.buildingName}` : asg.deptId}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.startsWith('MERGED::')) {
                      const bName = val.slice(8);
                      const bDepts = activeDepts.filter((d) => d.building === bName);
                      setAssignments((prev) =>
                        prev.map((row, rIdx) =>
                          rIdx === idx
                            ? {
                                ...row,
                                deptId: bDepts[0]?.id || '',
                                deptIds: bDepts.map((d) => d.id),
                                deptLabel: `${bName} (Gabungan)`,
                                buildingName: bName,
                                isMergedBuildingSlot: true,
                              }
                            : row
                        )
                      );
                    } else {
                      const d = activeDepts.find((x) => x.id === val);
                      setAssignments((prev) =>
                        prev.map((row, rIdx) =>
                          rIdx === idx
                            ? {
                                ...row,
                                deptId: val,
                                deptIds: undefined,
                                deptLabel: d?.name || '-',
                                buildingName: d?.building || '-',
                                isMergedBuildingSlot: false,
                              }
                            : row
                        )
                      );
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {asg.isMergedBuildingSlot && (
                    <option value={`MERGED::${asg.buildingName}`}>
                      {asg.buildingName} — Semua Bagian (Gabungan)
                    </option>
                  )}
                  {!asg.isMergedBuildingSlot &&
                    asg.deptId &&
                    !activeDepts.some((d) => d.id === asg.deptId) && (() => {
                      const inactiveDept = state.departments.find((d) => d.id === asg.deptId);
                      return (
                        <option value={asg.deptId}>
                          {inactiveDept
                            ? `${inactiveDept.building} — ${inactiveDept.name} (Nonaktif)`
                            : `${asg.deptLabel || asg.deptId} (Nonaktif)`}
                        </option>
                      );
                    })()}
                  {activeDepts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.building} — {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Teknisi</label>
                <select
                  value={asg.techUid}
                  onChange={(e) =>
                    setAssignments((prev) =>
                      prev.map((row, rIdx) => (rIdx === idx ? { ...row, techUid: e.target.value } : row))
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  <option value="">-- Pilih Teknisi --</option>
                  {asg.techUid &&
                    !sortedTechs.some((t) => t.uid === asg.techUid) && (() => {
                      const inactiveTech = state.technicians.find((t) => t.uid === asg.techUid);
                      return (
                        <option value={asg.techUid}>
                          {inactiveTech ? `${inactiveTech.name} (Nonaktif)` : `${asg.techUid} (Nonaktif)`}
                        </option>
                      );
                    })()}
                  {sortedTechs.map((t) => {
                    const st = yearlyStats[t.uid];
                    return (
                      <option key={t.uid} value={t.uid}>
                        {t.name} ({st?.count ?? 0}× / {st?.hours ?? 0}j)
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Catatan</label>
                <input
                  type="text"
                  value={asg.note}
                  onChange={(e) =>
                    setAssignments((prev) =>
                      prev.map((row, rIdx) => (rIdx === idx ? { ...row, note: e.target.value } : row))
                    )
                  }
                  placeholder="Catatan..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
              </div>

              <div className="md:col-span-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => setAssignments((prev) => prev.filter((_, rIdx) => rIdx !== idx))}
                  className="rounded border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50"
                  title="Hapus Baris"
                  aria-label="Hapus Baris"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
};
