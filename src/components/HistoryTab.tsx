import React, { useMemo, useState } from 'react';
import { BarChart3, Eye, Pencil, Plus, Trash2 } from 'lucide-react';
import type { AppState, OutputMode, OvertimeLogEntry, ScheduleRecord, SpecialLogEntry, SwapLogEntry } from '../types/schedule';
import { appendActivityLog, appendScheduleChangeLog } from '../utils/activityLogger';
import {
  addDaysISO,
  computeSpanDatesForWeek,
  diffCalendarDays,
  formatDateID,
  getActualWeekInfo,
  getDateForWeekDay,
  getDayName,
  getWeekDiff,
  stepWeekPair,
} from '../utils/dates';
import { getGeneralNoteColumns } from '../utils/outputView';
import {
  removeLinkedOvertimeLogsForSchedule,
  syncLogEntryDeleteToSchedule,
  syncLogEntryUpdateToSchedule,
  syncScheduleOvertimesToLogs,
} from '../utils/overtimeSync';
import {
  applyAutoCustomShiftNotes,
  buildScheduleRecord,
  findShiftForSchedule,
  getBuildingGroups,
  getScheduleShiftPool,
  getShiftGroupKey,
  sortShiftIdsByScheduleStart,
  isBuildingMerged,
} from '../utils/scheduler';
import { Modal } from './Modal';
import { OvertimeFormModal } from './OvertimeModals';
import { OvertimeOutputBlock } from './OvertimeOutputBlock';
import { PaginationBar, type PageSizeOption } from './PaginationBar';
import { RichText } from './RichText';
import { WeekNavigator } from './WeekNavigator';

interface HistoryTabProps {
  state: AppState;
  outputMode?: OutputMode;
  dashboardWeek: number;
  dashboardYear: number;
  onViewSchedule: (sch: ScheduleRecord) => void;
  onPrepareNewWeek: () => void;
  onOpenOvertimeAnalysis?: () => void;
  onSaveState: (next: AppState) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface WeeklySpecialGroup {
  key: string;
  weekNumber: number;
  year: number;
  periodLabel: string;
  entries: SpecialLogEntry[];
  specialCount: number;
  leaveCount: number;
  activeCount: number;
}

interface WeeklySwapGroup {
  key: string;
  weekNumber: number;
  year: number;
  periodLabel: string;
  entries: SwapLogEntry[];
  activeCount: number;
  cancelledCount: number;
  participantCount: number;
}

export const HistoryTab: React.FC<HistoryTabProps> = ({
  state,
  outputMode,
  dashboardWeek,
  dashboardYear,
  onViewSchedule,
  onPrepareNewWeek,
  onOpenOvertimeAnalysis,
  onSaveState,
  onNotify,
}) => {
  const actual = getActualWeekInfo();
  const nextActual = stepWeekPair(actual.week, actual.year, 1);

  const availableYears = useMemo(
    () =>
      [
        ...new Set([
          ...state.history.map((h) => h.year),
          ...state.specialLogs.map((l) => l.startYear),
          ...state.swapLogs.map((l) => l.year),
          ...(state.overtimeLogs || []).map((l) => l.year),
          dashboardYear,
          actual.year,
        ]),
      ].sort((a, b) => a - b),
    [state.history, state.specialLogs, state.swapLogs, state.overtimeLogs, dashboardYear, actual.year]
  );

  // Independent week navigators per table, seeded from Dashboard week on menu entry
  const [histNav, setHistNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [histShowAll, setHistShowAll] = useState(true);
  const [histPage, setHistPage] = useState(1);
  const [histPageSize, setHistPageSize] = useState<PageSizeOption>(10);

  const [specialNav, setSpecialNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [specialShowAll, setSpecialShowAll] = useState(true);
  const [specialPage, setSpecialPage] = useState(1);
  const [specialPageSize, setSpecialPageSize] = useState<PageSizeOption>(10);

  const [swapNav, setSwapNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [swapShowAll, setSwapShowAll] = useState(true);
  const [swapPage, setSwapPage] = useState(1);
  const [swapPageSize, setSwapPageSize] = useState<PageSizeOption>(10);

  const [otNav, setOtNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [otShowAll, setOtShowAll] = useState(true);
  const [otPage, setOtPage] = useState(1);
  const [otPageSize, setOtPageSize] = useState<PageSizeOption>(10);
  const [otFormOpen, setOtFormOpen] = useState(false);
  const [otEditing, setOtEditing] = useState<OvertimeLogEntry | null>(null);
  const [otConfirmDelete, setOtConfirmDelete] = useState<OvertimeLogEntry | null>(null);

  // Detail modal state per section
  const [detailScheduleId, setDetailScheduleId] = useState<string | null>(null);
  const [detailSpecialGroupKey, setDetailSpecialGroupKey] = useState<string | null>(null);
  const [detailSwapGroupKey, setDetailSwapGroupKey] = useState<string | null>(null);

  const getWeekPeriodLabel = (week: number, year: number): string => {
    const saved = state.history.find((h) => h.weekNumber === week && h.year === year);
    if (saved) return `${formatDateID(saved.startDate)} – ${formatDateID(saved.endDate)}`;
    const sp = computeSpanDatesForWeek(week, year, state.scheduleSpanConfig, state.shifts);
    return `${formatDateID(sp.startDate)} – ${formatDateID(sp.endDate)}`;
  };

  const sortedHist = useMemo(
    () => [...state.history].sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber),
    [state.history]
  );

  const displayedHist = useMemo(() => {
    if (histShowAll) return sortedHist.filter((h) => h.year === histNav.year);
    return sortedHist.filter((h) => h.weekNumber === histNav.week && h.year === histNav.year);
  }, [sortedHist, histShowAll, histNav]);

  const totalHistPages = Math.max(1, Math.ceil(displayedHist.length / histPageSize));
  const safeHistPage = Math.min(histPage, totalHistPages);
  const paginatedHist = useMemo(() => {
    const start = (safeHistPage - 1) * histPageSize;
    return displayedHist.slice(start, start + histPageSize);
  }, [displayedHist, safeHistPage, histPageSize]);

  const activeDetailSchedule = useMemo(
    () => (detailScheduleId ? state.history.find((h) => h.id === detailScheduleId) || null : null),
    [detailScheduleId, state.history]
  );

  const specialWeeklyGroups = useMemo<WeeklySpecialGroup[]>(() => {
    const existingSaIds = new Set<string>();
    state.history.forEach((sch) => {
      (sch.specialAssignments || []).forEach((sa) => existingSaIds.add(sa.id));
    });
    (state.recurringSpecials || []).forEach((sa) => existingSaIds.add(sa.id));

    const rev = [...state.specialLogs]
      .reverse()
      .filter((l) => l.status === 'Aktif' && existingSaIds.has(l.saId));

    if (!specialShowAll) {
      const activeForWeek = rev.filter((l) => {
        const diff = getWeekDiff(l.startWeek, l.startYear, specialNav.week, specialNav.year);
        return diff >= 0 && diff < l.durationWeeks;
      });
      if (!activeForWeek.length) return [];
      return [
        {
          key: `${specialNav.year}-${specialNav.week}`,
          weekNumber: specialNav.week,
          year: specialNav.year,
          periodLabel: getWeekPeriodLabel(specialNav.week, specialNav.year),
          entries: activeForWeek,
          specialCount: activeForWeek.filter((l) => l.kind !== 'leave').length,
          leaveCount: activeForWeek.filter((l) => l.kind === 'leave').length,
          activeCount: activeForWeek.length,
        },
      ];
    }

    const map = new Map<string, SpecialLogEntry[]>();
    rev
      .filter((l) => l.startYear === specialNav.year)
      .forEach((l) => {
        const k = `${l.startYear}-${l.startWeek}`;
        const list = map.get(k);
        if (list) list.push(l);
        else map.set(k, [l]);
      });

    const groups: WeeklySpecialGroup[] = [];
    map.forEach((entries, key) => {
      const { startWeek, startYear } = entries[0];
      groups.push({
        key,
        weekNumber: startWeek,
        year: startYear,
        periodLabel: getWeekPeriodLabel(startWeek, startYear),
        entries,
        specialCount: entries.filter((l) => l.kind !== 'leave').length,
        leaveCount: entries.filter((l) => l.kind === 'leave').length,
        activeCount: entries.length,
      });
    });

    return groups.sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber);
  }, [state.specialLogs, state.recurringSpecials, state.history, state.scheduleSpanConfig, state.shifts, specialShowAll, specialNav]);

  const totalSpecialPages = Math.max(1, Math.ceil(specialWeeklyGroups.length / specialPageSize));
  const safeSpecialPage = Math.min(specialPage, totalSpecialPages);
  const paginatedSpecialGroups = useMemo(() => {
    const start = (safeSpecialPage - 1) * specialPageSize;
    return specialWeeklyGroups.slice(start, start + specialPageSize);
  }, [specialWeeklyGroups, safeSpecialPage, specialPageSize]);

  const activeDetailSpecialGroup = useMemo(
    () => (detailSpecialGroupKey ? specialWeeklyGroups.find((g) => g.key === detailSpecialGroupKey) || null : null),
    [detailSpecialGroupKey, specialWeeklyGroups]
  );

  const swapWeeklyGroups = useMemo<WeeklySwapGroup[]>(() => {
    const rev = [...state.swapLogs].reverse();
    const filtered = swapShowAll
      ? rev.filter((l) => l.year === swapNav.year)
      : rev.filter((l) => l.weekNumber === swapNav.week && l.year === swapNav.year);

    const map = new Map<string, SwapLogEntry[]>();
    filtered.forEach((l) => {
      const k = `${l.year}-${l.weekNumber}`;
      const list = map.get(k);
      if (list) list.push(l);
      else map.set(k, [l]);
    });

    const groups: WeeklySwapGroup[] = [];
    map.forEach((entries, key) => {
      const { weekNumber, year } = entries[0];
      const names = new Set<string>();
      entries.forEach((e) =>
        (e.steps || []).forEach((s) => {
          if (s.techName) names.add(s.techName);
          if (s.toTechName) names.add(s.toTechName);
        })
      );
      groups.push({
        key,
        weekNumber,
        year,
        periodLabel: getWeekPeriodLabel(weekNumber, year),
        entries,
        activeCount: entries.filter((e) => e.status === 'Aktif').length,
        cancelledCount: entries.filter((e) => e.status === 'Dibatalkan').length,
        participantCount: names.size,
      });
    });

    return groups.sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber);
  }, [state.swapLogs, state.history, state.scheduleSpanConfig, state.shifts, swapShowAll, swapNav]);

  const totalSwapPages = Math.max(1, Math.ceil(swapWeeklyGroups.length / swapPageSize));
  const safeSwapPage = Math.min(swapPage, totalSwapPages);
  const paginatedSwapGroups = useMemo(() => {
    const start = (safeSwapPage - 1) * swapPageSize;
    return swapWeeklyGroups.slice(start, start + swapPageSize);
  }, [swapWeeklyGroups, safeSwapPage, swapPageSize]);

  const activeDetailSwapGroup = useMemo(
    () => (detailSwapGroupKey ? swapWeeklyGroups.find((g) => g.key === detailSwapGroupKey) || null : null),
    [detailSwapGroupKey, swapWeeklyGroups]
  );

  const filteredOvertimeLogs = useMemo(() => {
    const all = [...(state.overtimeLogs || [])].sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
    );
    if (otShowAll) return all.filter((l) => l.year === otNav.year);
    return all.filter((l) => l.weekNumber === otNav.week && l.year === otNav.year);
  }, [state.overtimeLogs, otShowAll, otNav]);

  const totalOtPages = Math.max(1, Math.ceil(filteredOvertimeLogs.length / otPageSize));
  const safeOtPage = Math.min(otPage, totalOtPages);
  const paginatedOvertimeLogs = useMemo(() => {
    const start = (safeOtPage - 1) * otPageSize;
    return filteredOvertimeLogs.slice(start, start + otPageSize);
  }, [filteredOvertimeLogs, safeOtPage, otPageSize]);

  const handleSaveOvertime = (entry: OvertimeLogEntry, isEdit: boolean) => {
    const techName = state.technicians.find((t) => t.uid === entry.techUid)?.name || '-';
    let nextState: AppState;
    if (isEdit) {
      const synced = syncLogEntryUpdateToSchedule(entry, state);
      nextState = {
        ...state,
        history: synced.nextHistory,
        overtimeLogs: synced.nextOvertimeLogs,
      };
    } else {
      nextState = {
        ...state,
        overtimeLogs: [entry, ...(state.overtimeLogs || [])],
      };
    }
    onSaveState(
      appendActivityLog(
        nextState,
        'lembur',
        isEdit ? 'Edit Log Lembur' : 'Tambah Log Lembur',
        `${techName} · ${entry.dayType} ${formatDateID(entry.date)} (${entry.durationHours} jam)`
      )
    );
    onNotify(
      isEdit
        ? entry.sourceScheduleId
          ? 'Log lembur diperbarui & disinkronkan ke Jadwal Mingguan.'
          : 'Log lembur diperbarui.'
        : 'Log lembur ditambahkan.',
      'success'
    );
  };

  const handleDeleteOvertime = () => {
    if (!otConfirmDelete) return;
    const techName = state.technicians.find((t) => t.uid === otConfirmDelete.techUid)?.name || '-';
    const synced = syncLogEntryDeleteToSchedule(otConfirmDelete, state);
    onSaveState(
      appendActivityLog(
        {
          ...state,
          history: synced.nextHistory,
          overtimeLogs: synced.nextOvertimeLogs,
        },
        'lembur',
        'Hapus Log Lembur',
        `${techName} · ${otConfirmDelete.dayType} ${formatDateID(otConfirmDelete.date)}`
      )
    );
    setOtConfirmDelete(null);
    onNotify(
      otConfirmDelete.sourceScheduleId
        ? 'Log lembur dihapus & disinkronkan ke Jadwal Mingguan.'
        : 'Log lembur dihapus.',
      'info'
    );
  };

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

  const editShiftPool = useMemo(
    () => (editingSch ? getScheduleShiftPool(editingSch, state) : state.shifts),
    [editingSch, state]
  );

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
      const ts = editShiftPool.find((s) => s.id === shiftId);
      const tg = getShiftGroupKey(ts);
      if (arr.some((id) => getShiftGroupKey(editShiftPool.find((s) => s.id === id)) === tg)) {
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
    let updated = buildScheduleRecord(state, {
      id: editingSch.id,
      weekNumber: editWeek,
      year: editYear,
      startDate: editingSch.isCustomPeriod ? editingSch.startDate : sp.startDate,
      endDate: editingSch.isCustomPeriod ? editingSch.endDate : sp.endDate,
      startTime: editingSch.isCustomPeriod ? editingSch.startTime : sp.startTime,
      endTime: editingSch.isCustomPeriod ? editingSch.endTime : sp.endTime,
      isCustomPeriod: editingSch.isCustomPeriod,
      customPeriodNote: editingSch.customPeriodNote,
      useCustomShifts: Boolean(editingSch.useCustomShifts),
      customShifts: editingSch.useCustomShifts ? editingSch.customShifts || [] : [],
      deptSelections: editSelections,
      specialAssignments: editingSch.specialAssignments || [],
      swaps: editingSch.swaps || [],
      generalNote: editingSch.generalNote || '',
      generalNoteColumns: editingSch.generalNoteColumns,
      generalNotePosition: editingSch.generalNotePosition,
      manualNotes: editingSch.manualNotes || {},
      autoCustomShiftNoteKeys: editingSch.autoCustomShiftNoteKeys,
    });

    const activeOutputMode = outputMode || state.defaultOutputMode;
    if (activeOutputMode === 'matrix') {
      updated = applyAutoCustomShiftNotes(updated, editingSch.autoCustomShiftNoteKeys).schedule;
    }

    if (editingSch.overtimes?.length) {
      const movedWeek = editWeek !== editingSch.weekNumber || editYear !== editingSch.year;
      updated.overtimes = movedWeek
        ? editingSch.overtimes.map((plan) => {
            const spanDays = Math.max(0, Math.min(1, diffCalendarDays(plan.startDate, plan.endDate)));
            const nextStart = getDateForWeekDay(editWeek, editYear, plan.dayType);
            const nextEnd = spanDays > 0 ? addDaysISO(nextStart, spanDays) : nextStart;
            return {
              ...plan,
              startDate: nextStart,
              endDate: nextEnd,
              updatedAt: new Date().toISOString(),
            };
          })
        : editingSch.overtimes;
    }

    updated = appendScheduleChangeLog(
      {
        ...updated,
        createdAt: editingSch.createdAt,
        ...(editingSch.changeLog ? { changeLog: editingSch.changeLog } : {}),
      },
      'histori',
      'Edit dari Tab Histori',
      editWeek !== editingSch.weekNumber || editYear !== editingSch.year
        ? `Dipindahkan dari W#${editingSch.weekNumber}/${editingSch.year} ke W#${editWeek}/${editYear}.`
        : `Memperbarui jam kerja jadwal W#${editWeek}/${editYear}.`
    );

    const nextHistory = state.history.map((h) => (h.id === editingSch.id ? updated : h));
    const nextOvertimeLogs = updated.overtimes?.length
      ? syncScheduleOvertimesToLogs(updated, state.overtimeLogs || [])
      : state.overtimeLogs || [];
    onSaveState(
      appendActivityLog(
        { ...state, history: nextHistory, overtimeLogs: nextOvertimeLogs },
        'jadwal',
        'Edit Histori Jadwal',
        `Memperbarui histori jadwal W#${editWeek}/${editYear}.`
      )
    );
    setEditingSch(null);
    onNotify(`Histori W#${editWeek}/${editYear} diperbarui.`, 'success');
  };

  const handleDeleteHistory = () => {
    if (!confirmDelete) return;
    const nextHistory = state.history.filter((h) => h.id !== confirmDelete.id);
    const remainingSaIds = new Set<string>();
    nextHistory.forEach((h) => (h.specialAssignments || []).forEach((sa) => remainingSaIds.add(sa.id)));
    (state.recurringSpecials || []).forEach((sa) => remainingSaIds.add(sa.id));
    const nextSpecialLogs = state.specialLogs.filter(
      (l) => l.status === 'Aktif' && remainingSaIds.has(l.saId)
    );
    const nextOvertimeLogs = removeLinkedOvertimeLogsForSchedule(confirmDelete.id, state.overtimeLogs || []);
    const nextActiveId =
      state.activeScheduleId === confirmDelete.id ? nextHistory[nextHistory.length - 1]?.id || null : state.activeScheduleId;
    if (detailScheduleId === confirmDelete.id) setDetailScheduleId(null);
    onSaveState(
      appendActivityLog(
        {
          ...state,
          history: nextHistory,
          specialLogs: nextSpecialLogs,
          overtimeLogs: nextOvertimeLogs,
          activeScheduleId: nextActiveId,
        },
        'jadwal',
        'Hapus Histori Jadwal',
        `Menghapus jadwal tersimpan W#${confirmDelete.weekNumber}/${confirmDelete.year}.`
      )
    );
    setConfirmDelete(null);
    onNotify('Histori jadwal & log lembur terkait dihapus.', 'info');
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
    <div className="space-y-4 sm:space-y-6">
      {/* 1. Weekly Schedule History (Compact Weekly Summary + Detail Modal) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 border-b border-slate-200 pb-3.5 mb-4">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Histori Jadwal Mingguan
              {histShowAll ? ` (Semua Minggu ${histNav.year})` : ` (W#${histNav.week}/${histNav.year})`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dikelompokkan per minggu agar ringkas. Klik baris minggu atau <strong>Lihat Detail</strong> untuk rincian jam kerja, tugas/cuti, dan aksi jadwal.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
            <WeekNavigator
              week={histNav.week}
              year={histNav.year}
              onChange={(next) => {
                setHistNav(next);
                setHistPage(1);
              }}
              dashboardWeek={dashboardWeek}
              dashboardYear={dashboardYear}
              availableYears={availableYears}
              showAllToggle
              showAll={histShowAll}
              onToggleShowAll={(all) => {
                setHistShowAll(all);
                setHistPage(1);
              }}
              hasSavedSchedule={histHasSaved}
            />
            <button
              type="button"
              onClick={onPrepareNewWeek}
              className="w-full sm:w-auto justify-center inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Siapkan Minggu Baru
            </button>
          </div>
        </div>

        <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
          <table className="w-full min-w-[680px] lg:min-w-0 border-collapse text-xs bg-[#fbfcfe]">
            <thead>
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-28">Minggu</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Periode Jadwal</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Bagian Aktif</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Personel Terjadwal</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Tugas / Cuti / Backup</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Tukar Shift</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-32">Detail</th>
              </tr>
            </thead>
            <tbody>
              {paginatedHist.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    {histShowAll
                      ? `Belum ada histori jadwal tersimpan pada tahun ${histNav.year}.`
                      : `Belum ada histori jadwal tersimpan pada W#${histNav.week}/${histNav.year}. Klik "Semua Minggu" atau geser navigasi minggu di atas.`}
                  </td>
                </tr>
              ) : (
                paginatedHist.map((sch, idx) => {
                  const isCur = sch.weekNumber === actual.week && sch.year === actual.year;
                  const isNxt = sch.weekNumber === nextActual.week && sch.year === nextActual.year;
                  const isAct = sch.id === state.activeScheduleId;
                  const activeDeptCount = Object.values(sch.deptSelections || {}).filter((arr) => arr && arr.length > 0).length;
                  const uniqueTechCount = new Set(sch.baseAssignments.map((a) => a.techUid)).size;
                  const spCount = sch.specialAssignments.length;
                  const bkCount = sch.baseAssignments.filter((a) => a.isBackup).length;
                  const otCount = sch.overtimes?.length || 0;
                  const hasNote = Boolean(getGeneralNoteColumns(sch).length > 0 || Object.keys(sch.manualNotes || {}).length);

                  const rowBg = isCur
                    ? 'bg-emerald-50/75 hover:bg-emerald-100/70'
                    : isNxt
                      ? 'bg-sky-50/75 hover:bg-sky-100/70'
                      : idx % 2 === 0
                        ? 'bg-[#fbfcfe] hover:bg-blue-50/70'
                        : 'bg-[#eff4fa] hover:bg-blue-50/70';

                  const weekCellBg = isCur
                    ? 'bg-emerald-100/90 text-emerald-950'
                    : isNxt
                      ? 'bg-sky-100/90 text-sky-950'
                      : 'text-blue-900';

                  return (
                    <tr key={sch.id} onClick={() => setDetailScheduleId(sch.id)} className={`cursor-pointer transition-colors ${rowBg}`}>
                      <td className={`border border-slate-200 px-3 py-2.5 text-center whitespace-nowrap ${weekCellBg}`}>
                        <div className="font-bold font-mono-data">
                          W#{sch.weekNumber}/{sch.year}
                        </div>
                        {(isCur || isNxt || isAct || sch.isCustomPeriod) && (
                          <div className="text-[10px] font-semibold mt-0.5">
                            {isCur ? 'Minggu Ini' : isNxt ? 'Minggu Depan' : isAct ? 'Dibuka' : 'Periode Khusus'}
                          </div>
                        )}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-slate-700 font-medium whitespace-nowrap">
                        <div>
                          {getDayName(sch.startDate)}, {formatDateID(sch.startDate)} – {getDayName(sch.endDate)}, {formatDateID(sch.endDate)}
                        </div>
                        <div className="text-[11px] font-mono-data text-slate-500">
                          {sch.startTime} s/d {sch.endTime}
                        </div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-semibold text-slate-800">
                        {activeDeptCount} bagian
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-bold text-slate-900">
                        {uniqueTechCount} teknisi
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center text-[11px] text-slate-700">
                        {[
                          spCount ? `${spCount} Tugas/Cuti` : '',
                          bkCount ? `${bkCount} Backup` : '',
                          otCount ? `${otCount} Lembur` : '',
                          hasNote ? 'Catatan' : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || '-'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-semibold text-slate-800">
                        {sch.swaps.length ? `${sch.swaps.length}x` : '0'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailScheduleId(sch.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Lihat Detail
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          totalItems={displayedHist.length}
          pageSize={histPageSize}
          currentPage={safeHistPage}
          onPageSizeChange={setHistPageSize}
          onPageChange={setHistPage}
          itemLabel="minggu"
        />
      </section>

      {/* 2. Special Assignment & Leave Logs (Compact Weekly Summary + Detail Modal) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 border-b border-slate-200 pb-3.5 mb-4">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Log Histori Penugasan Khusus &amp; Cuti / Izin
              {specialShowAll ? ` (Semua Minggu ${specialNav.year})` : ` (W#${specialNav.week}/${specialNav.year})`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dikelompokkan per minggu agar ringkas. Klik baris minggu atau <strong>Lihat Detail</strong> untuk melihat seluruh entri penugasan khusus &amp; cuti.
            </p>
          </div>
          <WeekNavigator
            week={specialNav.week}
            year={specialNav.year}
            onChange={(next) => {
              setSpecialNav(next);
              setSpecialPage(1);
            }}
            dashboardWeek={dashboardWeek}
            dashboardYear={dashboardYear}
            availableYears={availableYears}
            showAllToggle
            showAll={specialShowAll}
            onToggleShowAll={(all) => {
              setSpecialShowAll(all);
              setSpecialPage(1);
            }}
            hasSavedSchedule={specialHasSaved}
          />
        </div>

        <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
          <table className="w-full min-w-[680px] lg:min-w-0 border-collapse text-xs bg-[#fbfcfe]">
            <thead>
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-28">Minggu</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Periode Jadwal</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Total Entri</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Tugas Khusus</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Cuti / Izin</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Status Aktif</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-32">Detail</th>
              </tr>
            </thead>
            <tbody>
              {paginatedSpecialGroups.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    {specialShowAll
                      ? `Belum ada log penugasan khusus atau cuti pada tahun ${specialNav.year}.`
                      : `Tidak ada penugasan khusus atau cuti aktif pada W#${specialNav.week}/${specialNav.year}. Klik "Semua Minggu" untuk melihat seluruh histori.`}
                  </td>
                </tr>
              ) : (
                paginatedSpecialGroups.map((g, gIdx) => {
                  const isCur = g.weekNumber === actual.week && g.year === actual.year;
                  const isNxt = g.weekNumber === nextActual.week && g.year === nextActual.year;
                  const rowBg = isCur
                    ? 'bg-emerald-50/75 hover:bg-emerald-100/70'
                    : isNxt
                      ? 'bg-sky-50/75 hover:bg-sky-100/70'
                      : gIdx % 2 === 0
                        ? 'bg-[#fbfcfe] hover:bg-blue-50/70'
                        : 'bg-[#eff4fa] hover:bg-blue-50/70';
                  const weekCellBg = isCur
                    ? 'bg-emerald-100/90 text-emerald-950'
                    : isNxt
                      ? 'bg-sky-100/90 text-sky-950'
                      : 'text-blue-900';

                  return (
                    <tr
                      key={g.key}
                      onClick={() => setDetailSpecialGroupKey(g.key)}
                      className={`cursor-pointer transition-colors ${rowBg}`}
                    >
                      <td className={`border border-slate-200 px-3 py-2.5 text-center whitespace-nowrap ${weekCellBg}`}>
                        <div className="font-bold font-mono-data">
                          W#{g.weekNumber}/{g.year}
                        </div>
                        {(isCur || isNxt) && (
                          <div className="text-[10px] font-semibold mt-0.5">
                            {isCur ? 'Minggu Ini' : 'Minggu Depan'}
                          </div>
                        )}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-slate-700 font-medium">{g.periodLabel}</td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-bold text-slate-900">
                        {g.entries.length} entri
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-semibold text-teal-800">
                        {g.specialCount ? `${g.specialCount} tugas` : '-'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-semibold text-rose-700">
                        {g.leaveCount ? `${g.leaveCount} cuti` : '-'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-semibold text-emerald-700">
                        {g.activeCount} Aktif
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailSpecialGroupKey(g.key);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Lihat Detail
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          totalItems={specialWeeklyGroups.length}
          pageSize={specialPageSize}
          currentPage={safeSpecialPage}
          onPageSizeChange={setSpecialPageSize}
          onPageChange={setSpecialPage}
          itemLabel="minggu"
        />
      </section>

      {/* 3. Swap Logs (Compact Weekly Summary + Detail Modal) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 border-b border-slate-200 pb-3.5 mb-4">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Log Histori Tukar Shift Teknisi
              {swapShowAll ? ` (Semua Minggu ${swapNav.year})` : ` (W#${swapNav.week}/${swapNav.year})`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dikelompokkan per minggu agar ringkas. Klik baris minggu atau <strong>Lihat Detail</strong> untuk melihat detail peserta pertukaran shift.
            </p>
          </div>
          <WeekNavigator
            week={swapNav.week}
            year={swapNav.year}
            onChange={(next) => {
              setSwapNav(next);
              setSwapPage(1);
            }}
            dashboardWeek={dashboardWeek}
            dashboardYear={dashboardYear}
            availableYears={availableYears}
            showAllToggle
            showAll={swapShowAll}
            onToggleShowAll={(all) => {
              setSwapShowAll(all);
              setSwapPage(1);
            }}
            hasSavedSchedule={swapHasSaved}
          />
        </div>

        <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
          <table className="w-full min-w-[640px] lg:min-w-0 border-collapse text-xs bg-[#fbfcfe]">
            <thead>
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-28">Minggu</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Periode Jadwal</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Total Transaksi</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Teknisi Terlibat</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Status</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-32">Detail</th>
              </tr>
            </thead>
            <tbody>
              {paginatedSwapGroups.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    {swapShowAll
                      ? `Belum ada transaksi tukar shift pada tahun ${swapNav.year}.`
                      : `Belum ada transaksi tukar shift pada W#${swapNav.week}/${swapNav.year}. Klik "Semua Minggu" untuk melihat seluruh histori.`}
                  </td>
                </tr>
              ) : (
                paginatedSwapGroups.map((g, gIdx) => {
                  const isCur = g.weekNumber === actual.week && g.year === actual.year;
                  const isNxt = g.weekNumber === nextActual.week && g.year === nextActual.year;
                  const rowBg = isCur
                    ? 'bg-emerald-50/75 hover:bg-emerald-100/70'
                    : isNxt
                      ? 'bg-sky-50/75 hover:bg-sky-100/70'
                      : gIdx % 2 === 0
                        ? 'bg-[#fbfcfe] hover:bg-blue-50/70'
                        : 'bg-[#eff4fa] hover:bg-blue-50/70';
                  const weekCellBg = isCur
                    ? 'bg-emerald-100/90 text-emerald-950'
                    : isNxt
                      ? 'bg-sky-100/90 text-sky-950'
                      : 'text-blue-900';

                  return (
                    <tr
                      key={g.key}
                      onClick={() => setDetailSwapGroupKey(g.key)}
                      className={`cursor-pointer transition-colors ${rowBg}`}
                    >
                      <td className={`border border-slate-200 px-3 py-2.5 text-center whitespace-nowrap ${weekCellBg}`}>
                        <div className="font-bold font-mono-data">
                          W#{g.weekNumber}/{g.year}
                        </div>
                        {(isCur || isNxt) && (
                          <div className="text-[10px] font-semibold mt-0.5">
                            {isCur ? 'Minggu Ini' : 'Minggu Depan'}
                          </div>
                        )}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-slate-700 font-medium">{g.periodLabel}</td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-bold text-slate-900">
                        {g.entries.length}x tukar
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data text-slate-700">
                        {g.participantCount} teknisi
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data text-slate-700">
                        {[
                          g.activeCount ? `${g.activeCount} Aktif` : '',
                          g.cancelledCount ? `${g.cancelledCount} Dibatalkan` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || '-'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailSwapGroupKey(g.key);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Lihat Detail
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          totalItems={swapWeeklyGroups.length}
          pageSize={swapPageSize}
          currentPage={safeSwapPage}
          onPageSizeChange={setSwapPageSize}
          onPageChange={setSwapPage}
          itemLabel="minggu"
        />
      </section>

      {/* 4. Weekend Overtime Logs (Sabtu / Minggu) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 border-b border-slate-200 pb-3.5 mb-4">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Log Lembur Teknisi
              {otShowAll ? ` (Semua Minggu ${otNav.year})` : ` (W#${otNav.week}/${otNav.year})`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Catatan lembur dari jadwal lembur maupun input manual sebagai arsip dan bahan evaluasi tahunan beban lembur teknisi.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
            <WeekNavigator
              week={otNav.week}
              year={otNav.year}
              onChange={(next) => {
                setOtNav(next);
                setOtPage(1);
              }}
              dashboardWeek={dashboardWeek}
              dashboardYear={dashboardYear}
              availableYears={availableYears}
              showAllToggle
              showAll={otShowAll}
              onToggleShowAll={(all) => {
                setOtShowAll(all);
                setOtPage(1);
              }}
              hasSavedSchedule={state.history.some((h) => h.weekNumber === otNav.week && h.year === otNav.year)}
            />
            {onOpenOvertimeAnalysis && (
              <button
                type="button"
                onClick={onOpenOvertimeAnalysis}
                className="w-full sm:w-auto justify-center inline-flex h-9 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Analisa Tahunan
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setOtEditing(null);
                setOtFormOpen(true);
              }}
              className="w-full sm:w-auto justify-center inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Input Lembur Manual
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
          <table className="w-full min-w-[740px] lg:min-w-0 border-collapse text-xs bg-[#fbfcfe]">
            <thead>
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Tanggal / Hari</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Minggu</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Teknisi</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Gedung / Bagian</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Jam &amp; Durasi</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Keperluan</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Status</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-24">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {paginatedOvertimeLogs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    {otShowAll
                      ? `Belum ada catatan lembur teknisi pada tahun ${otNav.year}.`
                      : `Belum ada catatan lembur teknisi pada W#${otNav.week}/${otNav.year}.`}
                  </td>
                </tr>
              ) : (
                paginatedOvertimeLogs.map((l, idx) => {
                  const tech = state.technicians.find((t) => t.uid === l.techUid);
                  const dept = state.departments.find((d) => d.id === l.deptId);
                  return (
                    <tr
                      key={l.id}
                      className={
                        l.status === 'Dibatalkan'
                          ? 'opacity-60 bg-slate-50'
                          : idx % 2 === 0
                            ? 'bg-[#fbfcfe] hover:bg-blue-50/70'
                            : 'bg-[#eff4fa] hover:bg-blue-50/70'
                      }
                    >
                      <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">
                        <div className="font-mono-data font-bold text-slate-900">{formatDateID(l.date)}</div>
                        <div className="text-[11px] font-semibold text-blue-800">{l.dayType}</div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-semibold text-slate-700 whitespace-nowrap">
                        W#{l.weekNumber}/{l.year}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 font-bold text-slate-900">
                        {tech?.name || '(Teknisi Dihapus)'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-slate-700">
                        {dept ? `${dept.building} · ${dept.name}` : l.building || 'Umum / Lintas'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data whitespace-nowrap">
                        {l.startTime}-{l.endTime} (<strong>{l.durationHours}j</strong>)
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        <div className="font-semibold text-slate-900">{l.reason}</div>
                        {l.note && <div className="text-[11px] text-slate-500">{l.note}</div>}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-semibold">{l.status}</td>
                      <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setOtEditing(l);
                              setOtFormOpen(true);
                            }}
                            className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                            title="Edit"
                            aria-label="Edit"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setOtConfirmDelete(l)}
                            className="rounded p-1.5 text-red-600 hover:bg-red-50"
                            title="Hapus"
                            aria-label="Hapus"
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
        <PaginationBar
          totalItems={filteredOvertimeLogs.length}
          pageSize={otPageSize}
          currentPage={safeOtPage}
          onPageSizeChange={setOtPageSize}
          onPageChange={setOtPage}
          itemLabel="log lembur"
        />
      </section>

      {/* Weekly Schedule Detail Pop-up */}
      <Modal
        open={Boolean(activeDetailSchedule)}
        onClose={() => setDetailScheduleId(null)}
        title={
          activeDetailSchedule
            ? `Detail Histori Jadwal — W#${activeDetailSchedule.weekNumber}/${activeDetailSchedule.year} (${formatDateID(activeDetailSchedule.startDate)} – ${formatDateID(activeDetailSchedule.endDate)})`
            : 'Detail Histori Jadwal'
        }
        size="xl"
        footer={
          activeDetailSchedule && (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = activeDetailSchedule;
                    setDetailScheduleId(null);
                    onViewSchedule(target);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Buka di Output Jadwal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = activeDetailSchedule;
                    setDetailScheduleId(null);
                    openEdit(target);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Jam Kerja
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(activeDetailSchedule)}
                  className="inline-flex items-center justify-center rounded-lg border border-red-300 bg-white p-2 text-red-700 hover:bg-red-50"
                  title="Hapus"
                  aria-label="Hapus"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setDetailScheduleId(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Tutup
              </button>
            </div>
          )
        }
      >
        {activeDetailSchedule && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <div className="text-[11px] font-semibold text-slate-500">Periode Jadwal</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {getDayName(activeDetailSchedule.startDate)}, {formatDateID(activeDetailSchedule.startDate)} ({activeDetailSchedule.startTime})
                </div>
                <div className="text-[11px] text-slate-600">
                  s/d {getDayName(activeDetailSchedule.endDate)}, {formatDateID(activeDetailSchedule.endDate)} ({activeDetailSchedule.endTime})
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-slate-500">Ringkasan Penempatan</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {new Set(activeDetailSchedule.baseAssignments.map((a) => a.techUid)).size} teknisi terjadwal
                </div>
                <div className="text-[11px] text-slate-600">
                  {activeDetailSchedule.baseAssignments.length} slot tugas · {activeDetailSchedule.swaps.length}x tukar shift
                  {activeDetailSchedule.overtimes?.length
                    ? ` · ${activeDetailSchedule.overtimes.length} hari lembur`
                    : ''}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold text-slate-500">Catatan Umum</div>
                <div className="text-slate-700 mt-0.5 whitespace-pre-wrap break-words font-mono-data text-[11px]">
                  {(() => {
                    const cols = getGeneralNoteColumns(activeDetailSchedule);
                    if (cols.length > 0) {
                      return cols.map((c, idx) => (
                        <React.Fragment key={idx}>
                          {idx > 0 && <div className="my-1 border-t border-slate-200" />}
                          <RichText text={c} tabSize={4} />
                        </React.Fragment>
                      ));
                    }
                    return activeDetailSchedule.customPeriodNote?.trim() || '-';
                  })()}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-xs bg-white">
                <thead>
                  <tr className="bg-slate-800 text-slate-50">
                    <th className="border border-slate-700 px-3 py-2 text-left">Bagian</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Gedung</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Jam Kerja Aktif</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Teknisi Bertugas</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(activeDetailSchedule.deptSelections || {})
                    .filter(([, arr]) => arr && arr.length > 0)
                    .map(([deptId, shiftIds], idx) => {
                      const dept = state.departments.find((d) => d.id === deptId);
                      const sortedShifts = sortShiftIdsByScheduleStart(
                        shiftIds,
                        activeDetailSchedule.startTime,
                        state,
                        activeDetailSchedule
                      );
                      const bGroupDepts = dept
                        ? state.departments.filter((d) => d.building === dept.building)
                        : [];
                      const shiftGroupSet = new Set(
                        shiftIds.map((id) =>
                          getShiftGroupKey(findShiftForSchedule(id, activeDetailSchedule, state))
                        )
                      );
                      const asgs = activeDetailSchedule.baseAssignments.filter((a) => {
                        if (a.deptId === deptId) return true;
                        if (!a.isMergedBuildingSlot || !dept?.building) return false;
                        const matchesBuilding =
                          a.buildingName === dept.building ||
                          (!a.buildingName && bGroupDepts.some((bd) => bd.id === a.deptId));
                        if (!matchesBuilding) return false;
                        if (!a.shiftId) return true;
                        return (
                          shiftIds.includes(a.shiftId) ||
                          shiftGroupSet.has(
                            getShiftGroupKey(findShiftForSchedule(a.shiftId, activeDetailSchedule, state))
                          )
                        );
                      });
                      const hasMergedAsg = asgs.some((a) => a.isMergedBuildingSlot);
                      return (
                        <tr key={deptId} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
                          <td className="border border-slate-200 px-3 py-2 font-bold text-slate-900">
                            {dept?.name || deptId}
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-slate-600">
                            {dept?.building || '-'}
                            {hasMergedAsg && (
                              <span className="ml-1 text-[10px] font-semibold text-indigo-700">
                                (Gabungan)
                              </span>
                            )}
                          </td>
                          <td className="border border-slate-200 px-3 py-2 font-mono-data text-slate-700">
                            {sortedShifts
                              .map((id) => findShiftForSchedule(id, activeDetailSchedule, state)?.code || '?')
                              .join(', ')}
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-slate-800">
                            {asgs.length === 0 ? (
                              <span className="text-slate-400">-</span>
                            ) : (
                              <div className="flex flex-wrap gap-x-3 gap-y-1">
                                {asgs.map((a, aIdx) => {
                                  const tName = state.technicians.find((t) => t.uid === a.techUid)?.name || a.techUid;
                                  const shCode = a.shiftId
                                    ? findShiftForSchedule(a.shiftId, activeDetailSchedule, state)?.code || '?'
                                    : a.manualShiftLabel || 'Khusus';
                                  return (
                                    <span key={`${a.techUid}-${aIdx}`}>
                                      <span className="font-mono-data font-semibold text-blue-900">{shCode}:</span>{' '}
                                      <span className="font-semibold">{tName}</span>
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {activeDetailSchedule.overtimes && activeDetailSchedule.overtimes.length > 0 && (
              <OvertimeOutputBlock schedule={activeDetailSchedule} state={state} canEdit={false} />
            )}
          </div>
        )}
      </Modal>

      {/* Weekly Special Assignment & Leave Detail Pop-up */}
      <Modal
        open={Boolean(activeDetailSpecialGroup)}
        onClose={() => setDetailSpecialGroupKey(null)}
        title={
          activeDetailSpecialGroup
            ? `Detail Penugasan Khusus & Cuti — W#${activeDetailSpecialGroup.weekNumber}/${activeDetailSpecialGroup.year} (${activeDetailSpecialGroup.periodLabel})`
            : 'Detail Penugasan Khusus & Cuti'
        }
        size="xl"
        footer={
          <button
            type="button"
            onClick={() => setDetailSpecialGroupKey(null)}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Tutup
          </button>
        }
      >
        {activeDetailSpecialGroup && (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-xs bg-white">
              <thead>
                <tr className="bg-slate-800 text-slate-50">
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
                {activeDetailSpecialGroup.entries.map((l, i) => {
                  let status = l.status;
                  if (
                    status === 'Aktif' &&
                    getWeekDiff(l.startWeek, l.startYear, activeDetailSpecialGroup.weekNumber, activeDetailSpecialGroup.year) >=
                      l.durationWeeks
                  ) {
                    status = 'Selesai';
                  }
                  return (
                    <tr key={l.id} className={status === 'Dihapus' ? 'opacity-60' : i % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data">
                        {activeDetailSpecialGroup.entries.length - i}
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
                })}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* Weekly Swap Detail Pop-up */}
      <Modal
        open={Boolean(activeDetailSwapGroup)}
        onClose={() => setDetailSwapGroupKey(null)}
        title={
          activeDetailSwapGroup
            ? `Detail Tukar Shift Teknisi — W#${activeDetailSwapGroup.weekNumber}/${activeDetailSwapGroup.year} (${activeDetailSwapGroup.periodLabel})`
            : 'Detail Tukar Shift Teknisi'
        }
        size="xl"
        footer={
          <button
            type="button"
            onClick={() => setDetailSwapGroupKey(null)}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Tutup
          </button>
        }
      >
        {activeDetailSwapGroup && (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-xs bg-white">
              <thead>
                <tr className="bg-slate-800 text-slate-50">
                  <th className="border border-slate-700 px-3 py-2 text-center w-12">No</th>
                  <th className="border border-slate-700 px-3 py-2 text-left">Waktu Input</th>
                  <th className="border border-slate-700 px-3 py-2 text-left">Peserta &amp; Perubahan Jadwal</th>
                  <th className="border border-slate-700 px-3 py-2 text-left">Catatan</th>
                  <th className="border border-slate-700 px-3 py-2 text-center">Status</th>
                </tr>
              </thead>
              <tbody>
                {activeDetailSwapGroup.entries.map((l, i) => (
                  <tr
                    key={l.id}
                    className={
                      l.status === 'Dibatalkan' ? 'opacity-60 bg-slate-50' : i % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'
                    }
                  >
                    <td className="border border-slate-200 px-3 py-2 text-center font-mono-data">
                      {activeDetailSwapGroup.entries.length - i}
                    </td>
                    <td className="border border-slate-200 px-3 py-2 whitespace-nowrap font-mono-data text-slate-600">
                      {new Date(l.timestamp).toLocaleString('id-ID')}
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
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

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
                  {editShiftPool.map((sh) => {
                    const grp = getShiftGroupKey(sh);
                    const isCustom = Boolean(editingSch?.useCustomShifts && editingSch.customShifts?.some((c) => c.id === sh.id));
                    return (
                      <tr key={sh.id} className={isCustom ? 'bg-amber-50/40' : ''}>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-semibold">
                          {sh.name} ({sh.start}-{sh.end})
                          {isCustom && (
                            <span className="ml-1.5 text-[10px] font-bold text-amber-800">[Custom Minggu Ini]</span>
                          )}
                        </td>
                        {matrixCols.map((col) => {
                          const arr = editSelections[col.deptIds[0]] || [];
                          const chk = arr.includes(sh.id);
                          const disabled =
                            (!chk && arr.length >= 3) ||
                            (!chk && arr.some((id) => getShiftGroupKey(editShiftPool.find((s) => s.id === id)) === grp));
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

      <OvertimeFormModal
        open={otFormOpen}
        onClose={() => setOtFormOpen(false)}
        state={state}
        defaultWeek={otNav.week}
        defaultYear={otNav.year}
        editingEntry={otEditing}
        onSave={handleSaveOvertime}
      />

      <Modal
        open={Boolean(otConfirmDelete)}
        onClose={() => setOtConfirmDelete(null)}
        title="Hapus Log Lembur Teknisi"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setOtConfirmDelete(null)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleDeleteOvertime}
              className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
            >
              Ya, Hapus
            </button>
          </>
        }
      >
        <p className="text-xs text-slate-700">
          Hapus log lembur <strong>{otConfirmDelete?.dayType}</strong> tanggal{' '}
          <strong>{otConfirmDelete ? formatDateID(otConfirmDelete.date) : ''}</strong>?
        </p>
      </Modal>
    </div>
  );
};
