import React, { useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarClock,
  CalendarRange,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  ShieldAlert,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import type {
  ActivityLogCategory,
  AppState,
  ScheduleRecord,
  TechTransitionRow,
  TransitionCategory,
} from '../types/schedule';
import { formatDateID, getActualWeekInfo, stepWeekPair } from '../utils/dates';
import { autoFitSimpleTableSheet, triggerBlobDownload } from '../utils/exportUtils';
import { buildYearlyOvertimeAnalysis } from '../utils/overtimeAnalysis';
import { buildTechFairnessStats, buildTechTransitionLogs } from '../utils/transitions';
import { buildWeeklyScheduleAnalysis, exportWeeklyAnalysisToExcel } from '../utils/weeklyAnalysis';
import { sanitizeWorksheetStrings } from '../utils/richText';
import { Modal } from './Modal';
import { OvertimeSection } from './OvertimeSection';
import { PaginationBar, type PageSizeOption } from './PaginationBar';
import { WeekNavigator } from './WeekNavigator';
import { YearlyScheduleTab } from './YearlyScheduleTab';

export type TransitionsSubTab = 'logs' | 'analysis' | 'overtime' | 'yearly';

interface TransitionsTabProps {
  state: AppState;
  dashboardWeek: number;
  dashboardYear: number;
  activeSubTab?: TransitionsSubTab;
  onChangeSubTab?: (sub: TransitionsSubTab) => void;
  onSaveState?: (next: AppState) => void;
  onOpenMasterLevels?: () => void;
  onOpenScheduleInTab?: (sch: ScheduleRecord) => void;
  onLogActivity?: (category: ActivityLogCategory, action: string, detail: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const CATEGORY_STYLES: Record<TransitionCategory, string> = {
  forward: 'bg-blue-50 text-blue-800 border-blue-200',
  backward: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  same: 'bg-slate-100 text-slate-700 border-slate-200',
  swap: 'bg-amber-50 text-amber-800 border-amber-200',
  special: 'bg-teal-50 text-teal-800 border-teal-200',
  leave: 'bg-rose-50 text-rose-800 border-rose-200',
  backup: 'bg-sky-50 text-sky-800 border-sky-200',
  fixed: 'bg-violet-50 text-violet-800 border-violet-200',
  initial: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  unscheduled: 'bg-slate-50 text-slate-500 border-slate-200',
};

interface WeeklyTransitionGroup {
  key: string;
  weekNumber: number;
  year: number;
  periodLabel: string;
  rows: TechTransitionRow[];
  rotatedCount: number;
  sameCount: number;
  specialOrSwapCount: number;
  leaveCount: number;
  shortRestCount: number;
}

export const TransitionsTab: React.FC<TransitionsTabProps> = ({
  state,
  dashboardWeek,
  dashboardYear,
  activeSubTab,
  onChangeSubTab,
  onSaveState,
  onOpenMasterLevels,
  onOpenScheduleInTab,
  onLogActivity,
  onNotify,
}) => {
  const actual = getActualWeekInfo();
  const nextActual = stepWeekPair(actual.week, actual.year, 1);

  const availableYears = useMemo(
    () =>
      [...new Set(state.history.map((h) => h.year).concat([dashboardYear, actual.year]))].sort((a, b) => a - b),
    [state.history, dashboardYear, actual.year]
  );

  // Sub-tab switcher: Yearly Schedule vs Transition Logs vs Overtime vs Weekly Analysis
  const [internalSubTab, setInternalSubTab] = useState<TransitionsSubTab>('yearly');
  const subTab = activeSubTab ?? internalSubTab;
  const setSubTab = onChangeSubTab ?? setInternalSubTab;

  const overtimeReviewBadgeCount = useMemo(
    () => buildYearlyOvertimeAnalysis(state, dashboardYear || actual.year).kpi.reviewTechCount,
    [state, dashboardYear, actual.year]
  );

  // Independent week navigators per section/table, seeded from Dashboard week upon entry
  const [logNav, setLogNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [logShowAll, setLogShowAll] = useState(true);
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState<PageSizeOption>(10);

  const [fairNav, setFairNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [fairShowAll, setFairShowAll] = useState(true);

  const [anNav, setAnNav] = useState(() => {
    const dashSaved = state.history.some((h) => h.weekNumber === dashboardWeek && h.year === dashboardYear);
    if (dashSaved || state.history.length === 0) return { week: dashboardWeek, year: dashboardYear };
    const latest = [...state.history].sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber)[0];
    return { week: latest.weekNumber, year: latest.year };
  });
  const [skillCatFilter, setSkillCatFilter] = useState('');
  const [onlyRiskSkills, setOnlyRiskSkills] = useState(false);
  const [workloadFilter, setWorkloadFilter] = useState<'all' | 'working' | 'rangkap' | 'leave' | 'standby'>('all');

  // Filters & week detail modal
  const [filterTechUid, setFilterTechUid] = useState('');
  const [filterBuilding, setFilterBuilding] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [detailWeekKey, setDetailWeekKey] = useState<string | null>(null);

  // Export Preview Modals
  const [logExportPreview, setLogExportPreview] = useState<{
    rows: TechTransitionRow[];
    filename: string;
    scopeLabel: string;
  } | null>(null);
  const [logPreviewSheet, setLogPreviewSheet] = useState<'log' | 'fairness'>('log');
  const [analysisExportPreviewOpen, setAnalysisExportPreviewOpen] = useState(false);
  const [analysisPreviewSheet, setAnalysisPreviewSheet] = useState<'summary' | 'shifts' | 'skills' | 'workload'>('summary');

  const allRows = useMemo(() => buildTechTransitionLogs(state), [state]);
  const fairnessRows = useMemo(
    () => buildTechFairnessStats(state, fairShowAll ? { year: fairNav.year } : fairNav),
    [state, fairShowAll, fairNav]
  );

  const targetAnalysisSchedule = useMemo(
    () => state.history.find((h) => h.weekNumber === anNav.week && h.year === anNav.year) || null,
    [state.history, anNav]
  );

  const weeklyAnalysis = useMemo(
    () => (targetAnalysisSchedule ? buildWeeklyScheduleAnalysis(targetAnalysisSchedule, state) : null),
    [targetAnalysisSchedule, state]
  );

  const recentSavedWeeks = useMemo(
    () => [...state.history].sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber).slice(0, 6),
    [state.history]
  );

  const buildings = useMemo(
    () => [...new Set(state.departments.map((d) => d.building).filter(Boolean))],
    [state.departments]
  );

  const filteredRows = useMemo(() => {
    return allRows.filter((r) => {
      if (logShowAll) {
        if (r.year !== logNav.year) return false;
      } else if (r.weekNumber !== logNav.week || r.year !== logNav.year) {
        return false;
      }
      if (filterTechUid && r.techUid !== filterTechUid) return false;
      if (filterBuilding && r.homeBuilding !== filterBuilding) return false;
      if (filterCat && r.category !== filterCat) return false;
      return true;
    });
  }, [allRows, logShowAll, logNav, filterTechUid, filterBuilding, filterCat]);

  const weeklyGroups = useMemo<WeeklyTransitionGroup[]>(() => {
    const map = new Map<string, TechTransitionRow[]>();
    filteredRows.forEach((r) => {
      const k = `${r.year}-${r.weekNumber}`;
      const list = map.get(k);
      if (list) list.push(r);
      else map.set(k, [r]);
    });

    const groups: WeeklyTransitionGroup[] = [];
    map.forEach((rows, key) => {
      const { weekNumber, year } = rows[0];
      const sch = state.history.find((h) => h.weekNumber === weekNumber && h.year === year);
      const periodLabel = sch ? `${formatDateID(sch.startDate)} – ${formatDateID(sch.endDate)}` : '-';
      groups.push({
        key,
        weekNumber,
        year,
        periodLabel,
        rows,
        rotatedCount: rows.filter((x) => x.category === 'forward' || x.category === 'backward').length,
        sameCount: rows.filter((x) => x.category === 'same' || x.category === 'fixed').length,
        specialOrSwapCount: rows.filter((x) => x.category === 'swap' || x.category === 'backup' || x.category === 'special').length,
        leaveCount: rows.filter((x) => x.category === 'leave').length,
        shortRestCount: rows.filter((x) => x.shortRestHours !== null).length,
      });
    });

    return groups.sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber);
  }, [filteredRows, state.history]);

  const totalLogPages = Math.max(1, Math.ceil(weeklyGroups.length / logPageSize));
  const safeLogPage = Math.min(logPage, totalLogPages);
  const paginatedWeeklyGroups = useMemo(() => {
    const start = (safeLogPage - 1) * logPageSize;
    return weeklyGroups.slice(start, start + logPageSize);
  }, [weeklyGroups, safeLogPage, logPageSize]);

  const activeDetailGroup = useMemo(
    () => (detailWeekKey ? weeklyGroups.find((g) => g.key === detailWeekKey) || null : null),
    [detailWeekKey, weeklyGroups]
  );

  const exportTransitionsExcel = async (
    rowsToExport: TechTransitionRow[] = filteredRows,
    filename = 'Log_Rotasi_Shift_Teknisi.xlsx'
  ) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Log Pergeseran Shift');
    ws.addRow([
      'Week',
      'ID',
      'Nama Teknisi',
      'Peran',
      'Gedung Utama',
      'Shift Minggu Lalu',
      'Lokasi Lalu',
      'Shift Minggu Ini',
      'Lokasi Sekarang',
      'Jenis Pergeseran',
      'Catatan',
    ]);
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    });
    rowsToExport.forEach((r) => {
      ws.addRow([
        `W#${r.weekNumber}/${r.year}`,
        r.empId,
        r.techName,
        r.role === 'leader' ? 'Leader' : 'Teknisi',
        r.homeBuilding === 'ALL' ? 'Semua Gedung' : r.homeBuilding,
        r.prevShiftLabel,
        r.prevLocation,
        r.currShiftLabel,
        r.currLocation,
        r.categoryLabel,
        r.note,
      ]);
    });
    ws.columns = [
      { width: 13 },
      { width: 11 },
      { width: 22 },
      { width: 10 },
      { width: 14 },
      { width: 24 },
      { width: 26 },
      { width: 24 },
      { width: 26 },
      { width: 18 },
      { width: 32 },
    ];

    const wsF = wb.addWorksheet('Rekap Distribusi Shift');
    wsF.addRow([
      'ID',
      'Nama',
      'Peran',
      'Gedung Utama',
      'Total Minggu',
      'Shift 1',
      'Shift 2',
      'Shift 3',
      'Non-Shift',
      'Rangkap',
      'Backup',
      'Tukar',
      'Cuti',
      'Istirahat <8j',
    ]);
    wsF.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    wsF.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    });
    fairnessRows.forEach((f) => {
      wsF.addRow([
        f.empId,
        f.techName,
        f.role === 'leader' ? 'Leader' : 'Teknisi',
        f.homeBuilding === 'ALL' ? 'Semua Gedung' : f.homeBuilding,
        f.totalWeeks,
        f.shift1Count,
        f.shift2Count,
        f.shift3Count,
        f.nonShiftCount,
        f.rangkapCount,
        f.backupCount,
        f.swapCount,
        f.leaveCount,
        f.shortRestCount,
      ]);
    });

    wsF.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      row.eachCell((c) => {
        c.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
      });
    });
    autoFitSimpleTableSheet(ws, 11, { minColWidth: 10, maxColWidth: 42, headerRowCount: 1 });
    autoFitSimpleTableSheet(wsF, 14, { minColWidth: 10, maxColWidth: 32, headerRowCount: 1 });

    sanitizeWorksheetStrings(ws);
    sanitizeWorksheetStrings(wsF);

    const buf = await wb.xlsx.writeBuffer();
    const bl = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    triggerBlobDownload(bl, filename);
    onLogActivity?.('ekspor', 'Export Log Rotasi (Excel)', `Mengunduh file ${filename} (${rowsToExport.length} baris).`);
    onNotify('Log rotasi shift berhasil diexport ke Excel.', 'success');
  };

  const logHasSaved = state.history.some((h) => h.weekNumber === logNav.week && h.year === logNav.year);
  const fairHasSaved = state.history.some((h) => h.weekNumber === fairNav.week && h.year === fairNav.year);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Sub-navigation bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-2.5 sm:p-3 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 lg:inline-flex gap-1.5 w-full lg:w-auto shrink-0">
          <button
            type="button"
            onClick={() => setSubTab('yearly')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 sm:px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'yearly'
                ? 'bg-blue-800 text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <CalendarRange className="h-3.5 w-3.5 shrink-0" />
            <span>Jadwal Tahunan</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('logs')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 sm:px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'logs'
                ? 'bg-blue-800 text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Users className="h-3.5 w-3.5 shrink-0" />
            <span>Log Rotasi</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('overtime')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 sm:px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'overtime'
                ? 'bg-blue-800 text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <CalendarClock className="h-3.5 w-3.5 shrink-0" />
            <span>Log &amp; Analisa Lembur</span>
            {overtimeReviewBadgeCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  subTab === 'overtime' ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-800'
                }`}
                title={`${overtimeReviewBadgeCount} teknisi perlu dikaji`}
              >
                {overtimeReviewBadgeCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('analysis')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 sm:px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'analysis'
                ? 'bg-blue-800 text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5 shrink-0" />
            <span>Analisa Jadwal Mingguan</span>
            {weeklyAnalysis && weeklyAnalysis.riskSummary.critical + weeklyAnalysis.riskSummary.warning > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  subTab === 'analysis'
                    ? 'bg-white/20 text-white'
                    : weeklyAnalysis.riskSummary.critical > 0
                      ? 'bg-rose-100 text-rose-800'
                      : 'bg-amber-100 text-amber-800'
                }`}
              >
                {weeklyAnalysis.riskSummary.critical + weeklyAnalysis.riskSummary.warning}
              </span>
            )}
          </button>
        </div>
        {subTab === 'yearly' && (
          <div className="text-[11px] font-medium text-slate-500 hidden xl:block text-right">
            Matriks jadwal aktual &amp; prediksi rotasi tahunan (S1, S2, S3, NS) dengan ekspor Excel, PNG &amp; PDF.
          </div>
        )}
        {subTab === 'overtime' && (
          <div className="text-[11px] font-medium text-slate-500 hidden xl:block text-right">
            Monitoring log lembur teknisi (Senin–Minggu) &amp; evaluasi teknisi yang paling sering lembur sepanjang tahun.
          </div>
        )}
        {subTab === 'analysis' && weeklyAnalysis && (
          <div className="text-[11px] font-medium text-slate-500 hidden xl:block text-right">
            Menganalisa kecukupan teknisi, sebaran spesialisasi, level &amp; skill per shift untuk W#{anNav.week}/{anNav.year}.
          </div>
        )}
      </div>

      {subTab === 'logs' && (
        <>
          {/* Log Pergeseran Mingguan (Grouped Compact View + Detail Modal) */}
          <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-3.5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Log Histori Pergeseran Shift per Minggu
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Klik baris minggu atau <strong>Lihat Detail</strong> untuk rincian pergeseran tiap teknisi aktif &amp; terjadwal.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
            <WeekNavigator
              week={logNav.week}
              year={logNav.year}
              onChange={(next) => {
                setLogNav(next);
                setLogPage(1);
              }}
              dashboardWeek={dashboardWeek}
              dashboardYear={dashboardYear}
              availableYears={availableYears}
              showAllToggle
              showAll={logShowAll}
              onToggleShowAll={(all) => {
                setLogShowAll(all);
                setLogPage(1);
              }}
              hasSavedSchedule={logHasSaved}
            />
            <button
              type="button"
              disabled={!filteredRows.length}
              onClick={() => {
                setLogPreviewSheet('log');
                setLogExportPreview({
                  rows: filteredRows,
                  filename: logShowAll
                    ? `Log_Rotasi_Semua_Minggu_${logNav.year}.xlsx`
                    : `Log_Rotasi_W${logNav.week}_${logNav.year}.xlsx`,
                  scopeLabel: logShowAll ? `Semua Minggu Tahun ${logNav.year}` : `Week #${logNav.week} (${logNav.year})`,
                });
              }}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export Log (.xlsx)
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Teknisi / Leader (Aktif)</label>
            <select
              value={filterTechUid}
              onChange={(e) => {
                setFilterTechUid(e.target.value);
                setLogPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Semua Teknisi Aktif ({state.technicians.filter((t) => t.isActive !== false).length})</option>
              {state.technicians
                .filter((t) => t.isActive !== false)
                .map((t) => (
                  <option key={t.uid} value={t.uid}>
                    {t.empId} — {t.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Gedung Utama</label>
            <select
              value={filterBuilding}
              onChange={(e) => {
                setFilterBuilding(e.target.value);
                setLogPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Semua Gedung</option>
              <option value="ALL">Semua Gedung (Leader)</option>
              {buildings.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Jenis Pergeseran</label>
            <select
              value={filterCat}
              onChange={(e) => {
                setFilterCat(e.target.value);
                setLogPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Semua Jenis</option>
              <option value="forward">Rotasi Maju</option>
              <option value="backward">Rotasi Mundur</option>
              <option value="same">Shift Tetap</option>
              <option value="swap">Tukar Shift</option>
              <option value="backup">Backup / Pengganti</option>
              <option value="special">Tugas Khusus</option>
              <option value="leave">Cuti / Izin</option>
              <option value="fixed">Fix (Non-Rotasi)</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => {
                setFilterTechUid('');
                setFilterBuilding('');
                setFilterCat('');
                setLogPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Reset Filter
            </button>
          </div>
        </div>

        <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
          <table className="w-full min-w-[700px] lg:min-w-0 border-collapse text-xs bg-[#fbfcfe]">
            <thead>
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-28">Minggu</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Periode Jadwal</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Terjadwal</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Rotasi Shift</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Tetap / Fix</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Tukar / Khusus / Cuti</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Peringatan</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-32">Detail</th>
              </tr>
            </thead>
            <tbody>
              {paginatedWeeklyGroups.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    {logShowAll
                      ? `Belum ada data pergeseran shift pada tahun ${logNav.year} yang sesuai filter.`
                      : `Belum ada data pergeseran shift tersimpan pada W#${logNav.week}/${logNav.year}. Klik "Semua Minggu" atau pilih tahun/minggu di atas.`}
                  </td>
                </tr>
              ) : (
                paginatedWeeklyGroups.map((g, gIdx) => {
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
                      onClick={() => setDetailWeekKey(g.key)}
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
                      <td className="border border-slate-200 px-3 py-2.5 text-slate-700 font-medium">
                        {g.periodLabel}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-bold text-slate-900">
                        {g.rows.length} teknisi
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data font-semibold text-blue-800">
                        {g.rotatedCount} orang
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data text-slate-700">
                        {g.sameCount} orang
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center font-mono-data text-slate-700">
                        {g.specialOrSwapCount + g.leaveCount > 0
                          ? [
                              g.specialOrSwapCount ? `${g.specialOrSwapCount} Khusus/Tukar` : '',
                              g.leaveCount ? `${g.leaveCount} Cuti` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : '-'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center">
                        {g.shortRestCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            <AlertTriangle className="h-3 w-3" />
                            {g.shortRestCount} (&lt;8j)
                          </span>
                        ) : (
                          <span className="text-slate-400">Aman</span>
                        )}
                      </td>
                      <td className="border border-slate-200 px-3 py-2.5 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailWeekKey(g.key);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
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
          totalItems={weeklyGroups.length}
          pageSize={logPageSize}
          currentPage={safeLogPage}
          onPageSizeChange={setLogPageSize}
          onPageChange={setLogPage}
          itemLabel="minggu"
        />
      </section>

      {/* Rekap Keadilan & Beban Kerja Teknisi */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-3.5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Rekap Distribusi Shift &amp; Keadilan Rotasi Teknisi
              {fairShowAll ? ` (Semua Minggu ${fairNav.year})` : ` (W#${fairNav.week}/${fairNav.year})`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Status mingguan atau akumulasi tahun terpilih untuk memantau pemerataan shift &amp; tugas rangkap (teknisi aktif).
            </p>
          </div>
          <div className="shrink-0">
            <WeekNavigator
              week={fairNav.week}
              year={fairNav.year}
              onChange={setFairNav}
              dashboardWeek={dashboardWeek}
              dashboardYear={dashboardYear}
              availableYears={availableYears}
              showAllToggle
              showAll={fairShowAll}
              onToggleShowAll={setFairShowAll}
              hasSavedSchedule={fairHasSaved}
            />
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[760px] lg:min-w-0 border-collapse text-xs bg-white">
            <thead>
              <tr className="bg-slate-900 text-white">
                <th className="border border-slate-700 px-3 py-2 text-left">ID</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Nama</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Gedung</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Minggu</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Shift 1</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Shift 2</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Shift 3</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Non-Shift</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Rangkap</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Backup</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Tukar</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Cuti</th>
                <th className="border border-slate-700 px-3 py-2 text-right">Istirahat &lt;8j</th>
              </tr>
            </thead>
            <tbody>
              {fairnessRows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-4 py-6 text-center text-slate-500">
                    Tidak ada teknisi aktif yang tampil.
                  </td>
                </tr>
              ) : (
                fairnessRows.map((f) => (
                  <tr key={f.techUid} className="hover:bg-slate-50">
                    <td className="border border-slate-200 px-3 py-2 font-mono-data font-bold text-slate-700">{f.empId}</td>
                    <td className="border border-slate-200 px-3 py-2 font-bold text-slate-900">
                      {f.techName} {f.role === 'leader' && <span className="text-blue-700 text-[11px]">(Leader)</span>}
                    </td>
                    <td className="border border-slate-200 px-3 py-2 text-slate-600">
                      {f.homeBuilding === 'ALL' ? 'Semua Gedung' : f.homeBuilding}
                    </td>
                    <td className="border border-slate-200 px-3 py-2 text-right font-mono-data font-bold">{f.totalWeeks}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right font-mono-data">{f.shift1Count}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right font-mono-data">{f.shift2Count}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right font-mono-data">{f.shift3Count}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right font-mono-data">{f.nonShiftCount}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right font-mono-data">{f.rangkapCount}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right font-mono-data">{f.backupCount}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right font-mono-data">{f.swapCount}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right font-mono-data">{f.leaveCount}</td>
                    <td
                      className={`border border-slate-200 px-3 py-2 text-right font-mono-data ${
                        f.shortRestCount > 0 ? 'font-bold text-amber-700 bg-amber-50' : 'text-slate-400'
                      }`}
                    >
                      {f.shortRestCount}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
        </>
      )}

      {/* ANALISA JADWAL MINGGUAN */}
      {subTab === 'analysis' && (
        <div className="space-y-4 sm:space-y-6">
          {/* Header & Week Picker */}
          <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
            <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Analisa Jadwal Mingguan — W#{anNav.week}/{anNav.year}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {weeklyAnalysis
                    ? weeklyAnalysis.periodText
                    : `Belum ada jadwal tersimpan pada W#${anNav.week}/${anNav.year}. Pilih minggu yang sudah tersimpan untuk melihat analisa lengkap.`}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-end gap-2 w-full lg:w-auto lg:ml-auto">
                <WeekNavigator
                  week={anNav.week}
                  year={anNav.year}
                  onChange={setAnNav}
                  dashboardWeek={dashboardWeek}
                  dashboardYear={dashboardYear}
                  availableYears={availableYears}
                  hasSavedSchedule={Boolean(targetAnalysisSchedule)}
                />
                <button
                  type="button"
                  disabled={!weeklyAnalysis}
                  onClick={() => {
                    if (!weeklyAnalysis) return;
                    setAnalysisPreviewSheet('summary');
                    setAnalysisExportPreviewOpen(true);
                  }}
                  className="w-full sm:w-auto sm:ml-auto lg:ml-0 justify-center inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Export Analisa (.xlsx)
                </button>
              </div>
            </div>

            {!weeklyAnalysis && recentSavedWeeks.length > 0 && (
              <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 space-y-2.5">
                <div className="text-xs font-semibold text-slate-700">
                  Pilih cepat dari jadwal minggu yang sudah tersimpan:
                </div>
                <div className="flex flex-wrap gap-2">
                  {recentSavedWeeks.map((sch) => (
                    <button
                      key={sch.id}
                      type="button"
                      onClick={() => setAnNav({ week: sch.weekNumber, year: sch.year })}
                      className="rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-50 font-mono-data"
                    >
                      W#{sch.weekNumber}/{sch.year} ({formatDateID(sch.startDate)})
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {weeklyAnalysis && (() => {
            const { kpi, deltas, risks, riskSummary, shiftRows, skillRows, techWorkloads, buildings, specialties, levels } =
              weeklyAnalysis;

            const fmtDelta = (val: number, invertGood = false) => {
              if (!deltas.hasPrev) return null;
              if (val === 0) return <span className="text-[11px] font-medium text-slate-400">Sama spt minggu lalu</span>;
              const isGood = invertGood ? val < 0 : val > 0;
              return (
                <span className={`text-[11px] font-semibold ${isGood ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {val > 0 ? `+${val}` : val} vs W#{weeklyAnalysis.prevSchedule?.weekNumber}
                </span>
              );
            };

            const filteredSkills = skillRows.filter((sk) => {
              if (skillCatFilter && sk.category !== skillCatFilter) return false;
              if (onlyRiskSkills) {
                const activeMainShifts = shiftRows.filter((sr) => !sr.isNonShift && sr.totalActiveDeptSlots > 0);
                const hasZeroGap =
                  sk.totalMasterTechs > 0 && activeMainShifts.some((sr) => (sk.perShiftCount[sr.meta.key] || 0) === 0);
                if (!hasZeroGap) return false;
              }
              return true;
            });

            const filteredWorkloads = techWorkloads.filter((w) => {
              if (workloadFilter === 'working') return w.status === 'Bertugas';
              if (workloadFilter === 'rangkap') return w.slotCount > 1 || w.flags.includes('Lintas Gedung');
              if (workloadFilter === 'leave') return w.status === 'Cuti / Izin';
              if (workloadFilter === 'standby') return w.status === 'Stand-by / Belum Terjadwal';
              return true;
            });

            return (
              <>
                {/* 1. Ringkasan Eksekutif KPI */}
                <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                    <div className="text-[11px] font-semibold text-slate-500">Okupansi Slot Aktif</div>
                    <div className="mt-1 text-xl font-extrabold text-blue-950 font-mono-data tabular-nums">
                      {kpi.slotFillRatePct}%
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-600">
                      <span className="font-mono-data">
                        {kpi.filledSlots}/{kpi.totalActiveSlots} slot terisi
                      </span>
                      {kpi.vacantSlots > 0 && (
                        <span className="font-semibold text-rose-700">{kpi.vacantSlots} kosong</span>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                    <div className="text-[11px] font-semibold text-slate-500">Teknisi Bertugas</div>
                    <div className="mt-1 text-xl font-extrabold text-slate-900 font-mono-data tabular-nums">
                      {kpi.assignedTechCount}{' '}
                      <span className="text-xs font-semibold text-slate-400">/ {kpi.activeTechTotal}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-600">
                      <span>
                        Cuti: <strong>{kpi.leaveTechCount}</strong> · Stand-by: <strong>{kpi.standbyTechCount}</strong>
                      </span>
                      {fmtDelta(deltas.assignedTechDelta)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                    <div className="text-[11px] font-semibold text-slate-500">Rangkap &amp; Lintas Gedung</div>
                    <div className="mt-1 text-xl font-extrabold text-slate-900 font-mono-data tabular-nums">
                      {kpi.rangkapTechCount}{' '}
                      <span className="text-xs font-semibold text-slate-500">orang</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-600">
                      <span>
                        Lintas: <strong>{kpi.crossBuildingTechCount}</strong>
                        {kpi.multi3PlusCount > 0 ? ` · ≥3 bag: ${kpi.multi3PlusCount}` : ''}
                      </span>
                      {fmtDelta(deltas.rangkapDelta, true)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
                    <div className="text-[11px] font-semibold text-slate-500">Tukar · Backup · Istirahat</div>
                    <div className="mt-1 text-xl font-extrabold text-slate-900 font-mono-data tabular-nums">
                      {kpi.swapCount + kpi.backupCount}{' '}
                      <span className="text-xs font-semibold text-slate-500">penyesuaian</span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      Tukar: <strong>{kpi.swapCount}</strong> · Backup: <strong>{kpi.backupCount}</strong> · &lt;8j:{' '}
                      <strong className={kpi.shortRestCount > 0 ? 'text-amber-700' : ''}>{kpi.shortRestCount}</strong>
                    </div>
                  </div>

                  <div
                    className={`col-span-2 lg:col-span-1 rounded-xl border p-3.5 shadow-xs ${
                      riskSummary.critical > 0
                        ? 'border-rose-300 bg-rose-50/70'
                        : riskSummary.warning > 0
                          ? 'border-amber-300 bg-amber-50/70'
                          : 'border-emerald-300 bg-emerald-50/70'
                    }`}
                  >
                    <div className="text-[11px] font-semibold text-slate-600">Status Kesiapan Minggu Ini</div>
                    <div
                      className={`mt-1 text-lg font-extrabold ${
                        riskSummary.critical > 0
                          ? 'text-rose-800'
                          : riskSummary.warning > 0
                            ? 'text-amber-900'
                            : 'text-emerald-800'
                      }`}
                    >
                      {riskSummary.critical > 0
                        ? `${riskSummary.critical} Kritis · ${riskSummary.warning} Perhatian`
                        : riskSummary.warning > 0
                          ? `${riskSummary.warning} Catatan Perhatian`
                          : 'Seimbang / Aman'}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600">
                      Leader aktif: <strong>{kpi.leaderAssignedCount}/{kpi.leaderTotalCount}</strong> · Tugas khusus:{' '}
                      <strong>{kpi.specialTechCount}</strong>
                    </div>
                  </div>
                </section>

                {/* 2. Deteksi Risiko & Rekomendasi */}
                <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Deteksi Risiko &amp; Kesenjangan Keahlian
                      </h3>
                      <p className="text-xs text-slate-500">
                        Evaluasi otomatis atas slot kosong, kekosongan spesialisasi/skill per shift, dominasi Junior, serta beban rangkap berlebih.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {risks.map((rk) => (
                      <div
                        key={rk.id}
                        className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
                          rk.severity === 'critical'
                            ? 'border-rose-300 bg-rose-50/80 text-rose-950'
                            : rk.severity === 'warning'
                              ? 'border-amber-300 bg-amber-50/75 text-amber-950'
                              : 'border-emerald-300 bg-emerald-50/75 text-emerald-950 md:col-span-2'
                        }`}
                      >
                        <div className="mt-0.5 shrink-0">
                          {rk.severity === 'critical' ? (
                            <ShieldAlert className="h-4 w-4 text-rose-700" />
                          ) : rk.severity === 'warning' ? (
                            <AlertTriangle className="h-4 w-4 text-amber-700" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[10.5px] font-bold uppercase tracking-wider opacity-75">
                            {rk.category}
                          </div>
                          <div className="font-bold text-xs leading-snug">{rk.title}</div>
                          <div className="text-[11px] opacity-90 mt-0.5 leading-relaxed">{rk.detail}</div>
                          {onOpenMasterLevels &&
                            (rk.id === 'risk-unmapped-levels' || rk.id.startsWith('risk-entry-only-')) && (
                              <button
                                type="button"
                                onClick={onOpenMasterLevels}
                                className="mt-1.5 inline-flex items-center gap-1 rounded border border-amber-400/70 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                              >
                                <SlidersHorizontal className="h-3 w-3" />
                                Sesuaikan Mapping Level
                              </button>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 3. Analisa Jumlah Teknisi: Shift x Gedung */}
                <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Analisa Jumlah &amp; Penempatan Teknisi (Shift × Gedung)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Menunjukkan jumlah personel fisik unik dan daftar keahliannya di tiap gedung per jam kerja (membedakan jumlah orang vs jumlah slot bagian jika merangkap).
                    </p>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
                    <table className="w-full min-w-[720px] lg:min-w-0 border-collapse text-xs bg-[#fbfcfe]">
                      <thead>
                        <tr className="bg-slate-800 text-slate-50">
                          <th className="border border-slate-300/40 px-3 py-2.5 text-left w-40">Jam Kerja</th>
                          {buildings.map((bn) => (
                            <th key={bn} className="border border-slate-300/40 px-3 py-2.5 text-left">
                              {bn}
                            </th>
                          ))}
                          <th className="border border-slate-300/40 px-3 py-2.5 text-center w-28">Total Pabrik</th>
                          <th className="border border-slate-300/40 px-3 py-2.5 text-center w-28">Slot Terisi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shiftRows.map((sr, sIdx) => {
                          const band = sIdx % 2 === 0 ? 'bg-[#fbfcfe]' : 'bg-[#eff4fa]';
                          return (
                            <tr key={sr.meta.key} className={band}>
                              <td className="border border-slate-200 px-3 py-2.5 align-top">
                                <span
                                  className="inline-block rounded-md px-2 py-1 text-[11px] font-bold font-mono-data leading-tight"
                                  style={{
                                    backgroundColor: `${sr.meta.color}14`,
                                    color: sr.meta.color,
                                    border: `1px solid ${sr.meta.color}38`,
                                  }}
                                >
                                  <div>{sr.shiftTitle}</div>
                                  {sr.timeRange && <div className="mt-0.5 text-[10px] opacity-85">{sr.timeRange}</div>}
                                </span>
                              </td>
                              {buildings.map((bn) => {
                                const cell = sr.byBuilding[bn];
                                if (!cell || (cell.activeDeptSlots === 0 && cell.uniqueTechCount === 0)) {
                                  return (
                                    <td
                                      key={bn}
                                      className="border border-slate-200 px-3 py-2.5 text-center text-slate-400 align-middle"
                                    >
                                      —
                                    </td>
                                  );
                                }
                                if (cell.uniqueTechCount === 0) {
                                  return (
                                    <td
                                      key={bn}
                                      className="border border-slate-200 px-3 py-2.5 bg-rose-50/80 text-rose-700 align-middle"
                                    >
                                      <div className="font-bold">0 orang (Kosong)</div>
                                      <div className="text-[10.5px]">
                                        0/{cell.activeDeptSlots} bagian aktif
                                        {cell.criticalVacantSlots > 0 ? ' · Kritis!' : ''}
                                      </div>
                                    </td>
                                  );
                                }
                                return (
                                  <td key={bn} className="border border-slate-200 px-3 py-2.5 align-top space-y-1.5">
                                    <div className="flex flex-wrap items-center justify-between gap-1">
                                      <span className="font-extrabold text-blue-950 font-mono-data">
                                        {cell.uniqueTechCount} orang
                                      </span>
                                      <span className="text-[10.5px] font-mono-data text-slate-500">
                                        {cell.filledDeptSlots}/{cell.activeDeptSlots} bagian
                                      </span>
                                    </div>
                                    <div className="space-y-0.5">
                                      {cell.techs.map((tc) => (
                                        <div key={tc.uid} className="text-[11px] leading-snug text-slate-700">
                                          <span className="font-semibold text-slate-900">{tc.name}</span>{' '}
                                          <span className="text-slate-500">
                                            ({tc.specialty} · {tc.level}
                                            {tc.slotCountInCell > 1 ? ` · ${tc.slotCountInCell} bag` : ''}
                                            {tc.isCrossBuilding ? ' · Lintas' : ''})
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </td>
                                );
                              })}
                              <td className="border border-slate-200 px-3 py-2.5 text-center align-middle">
                                <div className="font-extrabold text-slate-900 font-mono-data text-sm">
                                  {sr.totalUniqueTechs}
                                </div>
                                <div className="text-[10px] text-slate-500">orang unik</div>
                              </td>
                              <td className="border border-slate-200 px-3 py-2.5 text-center align-middle font-mono-data">
                                <span
                                  className={`font-bold ${
                                    sr.totalVacantDeptSlots > 0 ? 'text-rose-700' : 'text-emerald-700'
                                  }`}
                                >
                                  {sr.totalActiveDeptSlots - sr.totalVacantDeptSlots}/{sr.totalActiveDeptSlots}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* 4. Persebaran Spesialisasi, Level & Skill */}
                <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Persebaran Spesialisasi, Level &amp; Keterampilan per Shift
                      </h3>
                      <p className="text-xs text-slate-500">
                        Memastikan keseimbangan bidang keahlian, urutan &amp; komposisi level teknisi (sesuai Master Level), serta skill teknis di setiap jam kerja aktif.
                      </p>
                    </div>
                    {onOpenMasterLevels && (
                      <button
                        type="button"
                        onClick={onOpenMasterLevels}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Atur Master Level &amp; Mapping
                      </button>
                    )}
                  </div>

                  {/* 4A. Spesialisasi & Level per Shift */}
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full min-w-[680px] lg:min-w-0 border-collapse text-xs bg-white">
                      <thead>
                        <tr className="bg-slate-900 text-white">
                          <th rowSpan={2} className="border border-slate-700 px-3 py-2 text-left">
                            Shift
                          </th>
                          <th rowSpan={2} className="border border-slate-700 px-3 py-2 text-center w-20">
                            Unik
                          </th>
                          {specialties.length > 0 && (
                            <th
                              colSpan={specialties.length}
                              className="border border-slate-700 px-3 py-1.5 text-center bg-blue-950"
                            >
                              Bidang Spesialisasi
                            </th>
                          )}
                          {levels.length > 0 && (
                            <th
                              colSpan={levels.length}
                              className="border border-slate-700 px-3 py-1.5 text-center bg-slate-800"
                            >
                              Level Teknisi
                            </th>
                          )}
                        </tr>
                        <tr className="bg-slate-800 text-slate-100 text-[11px]">
                          {specialties.map((sp) => (
                            <th key={`h-sp-${sp}`} className="border border-slate-700 px-2.5 py-1.5 text-center">
                              {sp}
                            </th>
                          ))}
                          {levels.map((lv) => (
                            <th key={`h-lv-${lv}`} className="border border-slate-700 px-2.5 py-1.5 text-center">
                              {lv}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {shiftRows.map((sr) => {
                          const isMainActive = !sr.isNonShift && sr.totalActiveDeptSlots > 0;
                          return (
                            <tr key={`sp-row-${sr.meta.key}`} className="hover:bg-slate-50">
                              <td className="border border-slate-200 px-3 py-2 font-bold text-slate-900 whitespace-nowrap">
                                {sr.shiftTitle}{' '}
                                {sr.timeRange && (
                                  <span className="text-[10.5px] font-normal text-slate-500 font-mono-data">
                                    {sr.timeRange}
                                  </span>
                                )}
                              </td>
                              <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-extrabold text-blue-950">
                                {sr.totalUniqueTechs}
                              </td>
                              {specialties.map((sp) => {
                                const val = sr.specialtyCounts[sp] || 0;
                                const warn = isMainActive && val === 0;
                                return (
                                  <td
                                    key={`v-sp-${sp}`}
                                    className={`border border-slate-200 px-2.5 py-2 text-center font-mono-data font-bold ${
                                      warn
                                        ? 'bg-amber-50 text-amber-800'
                                        : val > 0
                                          ? 'text-slate-900'
                                          : 'text-slate-400'
                                    }`}
                                  >
                                    {val}
                                  </td>
                                );
                              })}
                              {levels.map((lv) => {
                                const val = sr.levelCounts[lv] || 0;
                                return (
                                  <td
                                    key={`v-lv-${lv}`}
                                    className={`border border-slate-200 px-2.5 py-2 text-center font-mono-data font-semibold ${
                                      val > 0 ? 'text-slate-800' : 'text-slate-300'
                                    }`}
                                  >
                                    {val}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* 4B. Cakupan Keterampilan (Skill Matrix) */}
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
                      <div className="text-xs font-bold text-slate-800">
                        Matriks Cakupan Keterampilan Spesifik per Shift
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={skillCatFilter}
                          onChange={(e) => setSkillCatFilter(e.target.value)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Semua Kategori Skill</option>
                          {weeklyAnalysis.skillCategoriesList.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={onlyRiskSkills}
                            onChange={(e) => setOnlyRiskSkills(e.target.checked)}
                            className="h-3.5 w-3.5 accent-amber-600"
                          />
                          <span>Hanya skill kosong (0) di shift utama</span>
                        </label>
                      </div>
                    </div>

                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full min-w-[660px] lg:min-w-0 border-collapse text-xs bg-white">
                        <thead>
                          <tr className="bg-slate-800 text-slate-50">
                            <th className="border border-slate-300/40 px-3 py-2 text-left">Kategori</th>
                            <th className="border border-slate-300/40 px-3 py-2 text-left">Keterampilan (Skill)</th>
                            <th className="border border-slate-300/40 px-2.5 py-2 text-center w-24">Master Aktif</th>
                            <th className="border border-slate-300/40 px-2.5 py-2 text-center w-24">Terjadwal</th>
                            {shiftRows.map((sr) => (
                              <th key={`sk-h-${sr.meta.key}`} className="border border-slate-300/40 px-2.5 py-2 text-center">
                                {sr.shiftTitle}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredSkills.length === 0 ? (
                            <tr>
                              <td colSpan={4 + shiftRows.length} className="px-4 py-6 text-center text-slate-500">
                                Tidak ada data skill yang sesuai filter.
                              </td>
                            </tr>
                          ) : (
                            filteredSkills.map((sk) => (
                              <tr key={`${sk.category}-${sk.skill}`} className="hover:bg-slate-50">
                                <td className="border border-slate-200 px-3 py-2 font-semibold text-slate-600">
                                  {sk.category}
                                </td>
                                <td className="border border-slate-200 px-3 py-2 font-bold text-slate-900">
                                  {sk.skill}
                                </td>
                                <td className="border border-slate-200 px-2.5 py-2 text-center font-mono-data text-slate-600">
                                  {sk.totalMasterTechs}
                                </td>
                                <td className="border border-slate-200 px-2.5 py-2 text-center font-mono-data font-bold text-blue-950">
                                  {sk.activeScheduledTechs}
                                </td>
                                {shiftRows.map((sr) => {
                                  const cnt = sk.perShiftCount[sr.meta.key] || 0;
                                  const isMainActive = !sr.isNonShift && sr.totalActiveDeptSlots > 0;
                                  const isGap = isMainActive && sk.totalMasterTechs > 0 && cnt === 0;
                                  return (
                                    <td
                                      key={`sk-c-${sk.skill}-${sr.meta.key}`}
                                      className={`border border-slate-200 px-2.5 py-2 text-center font-mono-data font-bold ${
                                        isGap
                                          ? 'bg-rose-50/80 text-rose-700'
                                          : cnt > 0
                                            ? 'bg-emerald-50/50 text-emerald-800'
                                            : 'text-slate-300'
                                      }`}
                                      title={
                                        cnt > 0 && sr.skillBuildings[sk.skill]?.length
                                          ? `Lokasi: ${sr.skillBuildings[sk.skill].join(', ')}`
                                          : undefined
                                      }
                                    >
                                      {cnt}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </section>

                {/* 5. Beban Kerja Individu Teknisi Minggu Ini */}
                <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Beban Kerja Individu Teknisi — W#{anNav.week}/{anNav.year}
                      </h3>
                      <p className="text-xs text-slate-500">
                        Diurutkan dari beban tertinggi (jumlah bagian dirangkap, lintas gedung, shift malam, dan transisi istirahat).
                      </p>
                    </div>
                    <select
                      value={workloadFilter}
                      onChange={(e) =>
                        setWorkloadFilter(e.target.value as 'all' | 'working' | 'rangkap' | 'leave' | 'standby')
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                    >
                      <option value="all">Semua Teknisi Aktif ({techWorkloads.length})</option>
                      <option value="working">Bertugas ({techWorkloads.filter((w) => w.status === 'Bertugas').length})</option>
                      <option value="rangkap">
                        Rangkap / Lintas Gedung (
                        {techWorkloads.filter((w) => w.slotCount > 1 || w.flags.includes('Lintas Gedung')).length})
                      </option>
                      <option value="leave">Cuti / Izin ({techWorkloads.filter((w) => w.status === 'Cuti / Izin').length})</option>
                      <option value="standby">
                        Stand-by / Belum Terjadwal (
                        {techWorkloads.filter((w) => w.status === 'Stand-by / Belum Terjadwal').length})
                      </option>
                    </select>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full min-w-[780px] lg:min-w-0 border-collapse text-xs bg-white">
                      <thead>
                        <tr className="bg-slate-900 text-white">
                          <th className="border border-slate-700 px-3 py-2 text-left">Teknisi</th>
                          <th className="border border-slate-700 px-3 py-2 text-left">Level &amp; Keahlian</th>
                          <th className="border border-slate-700 px-3 py-2 text-left">Status &amp; Shift</th>
                          <th className="border border-slate-700 px-3 py-2 text-center w-24">Jml Bagian</th>
                          <th className="border border-slate-700 px-3 py-2 text-left">Lokasi Bagian Ditangani</th>
                          <th className="border border-slate-700 px-3 py-2 text-left">Beban / Keterangan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredWorkloads.map((w) => {
                          const isHeavy = w.slotCount >= 3 || (w.slotCount >= 2 && w.buildingsCovered.length >= 2);
                          return (
                            <tr
                              key={w.uid}
                              className={
                                w.status === 'Cuti / Izin'
                                  ? 'bg-rose-50/40'
                                  : isHeavy
                                    ? 'bg-amber-50/45'
                                    : 'hover:bg-slate-50'
                              }
                            >
                              <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">
                                <div className="font-bold text-slate-900">
                                  {w.name} {w.role === 'leader' && <span className="text-blue-700">(Leader)</span>}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono-data">
                                  {w.empId} · {w.homeBuilding === 'ALL' ? 'Semua Gedung' : w.homeBuilding}
                                </div>
                              </td>
                              <td className="border border-slate-200 px-3 py-2">
                                <div className="font-semibold text-slate-800">
                                  {w.level} · {w.specialty}
                                </div>
                                <div className="text-[11px] text-slate-500">{w.skills.join(', ') || '-'}</div>
                              </td>
                              <td className="border border-slate-200 px-3 py-2">
                                <div
                                  className={`font-bold ${
                                    w.status === 'Cuti / Izin'
                                      ? 'text-rose-700'
                                      : w.status === 'Stand-by / Belum Terjadwal'
                                        ? 'text-slate-500'
                                        : 'text-blue-950'
                                  }`}
                                >
                                  {w.status === 'Bertugas' ? w.shiftsText : w.status}
                                </div>
                                {w.status === 'Cuti / Izin' && (
                                  <div className="text-[11px] text-rose-600">{w.shiftsText}</div>
                                )}
                              </td>
                              <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-extrabold text-slate-900">
                                {w.slotCount > 0 ? w.slotCount : '-'}
                              </td>
                              <td className="border border-slate-200 px-3 py-2 text-slate-700">
                                {w.deptsCovered.length > 0 ? (
                                  <>
                                    <div className="font-semibold text-slate-800">
                                      {w.buildingsCovered.join(', ')}
                                    </div>
                                    <div className="text-[11px] text-slate-500">{w.deptsCovered.join(', ')}</div>
                                  </>
                                ) : (
                                  '-'
                                )}
                              </td>
                              <td className="border border-slate-200 px-3 py-2">
                                <span
                                  className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${
                                    isHeavy || w.hasShortRest
                                      ? 'bg-amber-100 text-amber-900'
                                      : w.status === 'Cuti / Izin'
                                        ? 'bg-rose-100 text-rose-800'
                                        : w.slotCount > 1
                                          ? 'bg-blue-50 text-blue-800'
                                          : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {w.flags.join(' · ')}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            );
          })()}
        </div>
      )}

      {/* Weekly Transition Detail Pop-up */}
      <Modal
        open={Boolean(activeDetailGroup)}
        onClose={() => setDetailWeekKey(null)}
        title={
          activeDetailGroup
            ? `Detail Pergeseran Shift — W#${activeDetailGroup.weekNumber}/${activeDetailGroup.year} (${activeDetailGroup.periodLabel})`
            : 'Detail Pergeseran Shift'
        }
        size="xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setDetailWeekKey(null)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={() => {
                if (!activeDetailGroup) return;
                setLogPreviewSheet('log');
                setLogExportPreview({
                  rows: activeDetailGroup.rows,
                  filename: `Log_Rotasi_W${activeDetailGroup.weekNumber}_${activeDetailGroup.year}.xlsx`,
                  scopeLabel: `Week #${activeDetailGroup.weekNumber} (${activeDetailGroup.year})`,
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export Minggu Ini (.xlsx)
            </button>
          </div>
        }
      >
        {activeDetailGroup && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span>
                Menampilkan <strong>{activeDetailGroup.rows.length}</strong> teknisi aktif yang terjadwal / cuti pada{' '}
                <strong className="font-mono-data text-blue-900">
                  W#{activeDetailGroup.weekNumber}/{activeDetailGroup.year}
                </strong>
                . Teknisi nonaktif atau tidak terjadwal disembunyikan.
              </span>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
              <table className="w-full border-collapse text-xs bg-[#fbfcfe]">
                <thead>
                  <tr className="bg-slate-800 text-slate-50">
                    <th className="border border-slate-300/40 px-2.5 py-2 text-left">Teknisi</th>
                    <th className="border border-slate-300/40 px-2.5 py-2 text-left">Shift Minggu Lalu</th>
                    <th className="border border-slate-300/40 px-2 py-2 text-center w-7"></th>
                    <th className="border border-slate-300/40 px-2.5 py-2 text-left">Shift Minggu Ini</th>
                    <th className="border border-slate-300/40 px-2.5 py-2 text-left">Lokasi Bagian</th>
                    <th className="border border-slate-300/40 px-2.5 py-2 text-center">Status Pergeseran</th>
                    <th className="border border-slate-300/40 px-2.5 py-2 text-left">Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {activeDetailGroup.rows.map((r, rIdx) => (
                    <tr
                      key={r.id}
                      className={
                        rIdx % 2 === 0
                          ? 'bg-[#fbfcfe] hover:bg-slate-100/70'
                          : 'bg-[#eff4fa] hover:bg-slate-100/70'
                      }
                    >
                      <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">
                        <div className="font-bold text-slate-900">{r.techName}</div>
                        <div className="text-[11px] text-slate-500 font-mono-data">
                          {r.empId} · {r.role === 'leader' ? 'Leader' : r.homeBuilding}
                        </div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        <div className="font-medium text-slate-700 font-mono-data">{r.prevShiftLabel}</div>
                        {r.prevLocation !== '-' && (
                          <div className="text-[11px] text-slate-400">{r.prevLocation}</div>
                        )}
                      </td>
                      <td className="border border-slate-200 px-1.5 py-2 text-center text-slate-400">
                        <ArrowRight className="h-3.5 w-3.5 mx-auto" />
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        <div className="font-bold text-slate-900 font-mono-data">{r.currShiftLabel}</div>
                        {r.shortRestHours !== null && (
                          <div className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-semibold text-amber-700">
                            <AlertTriangle className="h-3 w-3" />
                            Istirahat {r.shortRestHours} jam
                          </div>
                        )}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-slate-700">{r.currLocation}</td>
                      <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${CATEGORY_STYLES[r.category]}`}
                        >
                          {r.categoryLabel}
                        </span>
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-slate-600">{r.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* Preview Export Modal: Log Rotasi (.xlsx) */}
      <Modal
        open={Boolean(logExportPreview)}
        onClose={() => setLogExportPreview(null)}
        title="Preview Export Log Rotasi (.xlsx)"
        size="xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setLogExportPreview(null)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!logExportPreview) return;
                const { rows, filename } = logExportPreview;
                setLogExportPreview(null);
                await exportTransitionsExcel(rows, filename);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Download .xlsx
            </button>
          </div>
        }
      >
        {logExportPreview && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="space-y-0.5">
                <div className="font-mono-data font-semibold text-slate-700 break-all">
                  File: {logExportPreview.filename}
                </div>
                <div className="text-[11px] text-slate-500">
                  Cakupan: {logExportPreview.scopeLabel} · {logExportPreview.rows.length} baris log
                </div>
              </div>
              <div className="inline-flex rounded-lg bg-slate-200/80 p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setLogPreviewSheet('log')}
                  className={`rounded-md px-3 py-1 text-[11px] font-semibold whitespace-nowrap ${
                    logPreviewSheet === 'log' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Sheet 1: Log Pergeseran ({logExportPreview.rows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLogPreviewSheet('fairness')}
                  className={`rounded-md px-3 py-1 text-[11px] font-semibold whitespace-nowrap ${
                    logPreviewSheet === 'fairness' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Sheet 2: Rekap Distribusi ({fairnessRows.length})
                </button>
              </div>
            </div>

            {logPreviewSheet === 'log' ? (
              <div className="overflow-x-auto rounded-lg border border-slate-300">
                <table className="w-full min-w-[920px] border-collapse text-[11px] bg-white">
                  <thead>
                    <tr className="bg-blue-950 text-white">
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Week</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">ID</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Nama Teknisi</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Peran</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Gedung Utama</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Shift Minggu Lalu</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Lokasi Lalu</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Shift Minggu Ini</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Lokasi Sekarang</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Jenis Pergeseran</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Catatan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logExportPreview.rows.map((r, idx) => (
                      <tr key={r.id} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-mono-data font-semibold whitespace-nowrap">
                          W#{r.weekNumber}/{r.year}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-mono-data">{r.empId}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-semibold text-slate-900 whitespace-nowrap">
                          {r.techName}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5">
                          {r.role === 'leader' ? 'Leader' : 'Teknisi'}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5">
                          {r.homeBuilding === 'ALL' ? 'Semua Gedung' : r.homeBuilding}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-mono-data">{r.prevShiftLabel}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5">{r.prevLocation}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-mono-data font-semibold">
                          {r.currShiftLabel}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5">{r.currLocation}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-semibold">{r.categoryLabel}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-slate-600">{r.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-300">
                <table className="w-full min-w-[760px] border-collapse text-[11px] bg-white">
                  <thead>
                    <tr className="bg-slate-900 text-white">
                      <th className="border border-slate-700 px-2.5 py-2 text-left">ID</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Nama</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Peran</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Gedung Utama</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Total Minggu</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Shift 1</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Shift 2</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Shift 3</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Non-Shift</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Rangkap</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Backup</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Tukar</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Cuti</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-right">Istirahat &lt;8j</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fairnessRows.map((f, idx) => (
                      <tr key={f.techUid} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-mono-data">{f.empId}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-semibold text-slate-900">
                          {f.techName}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5">
                          {f.role === 'leader' ? 'Leader' : 'Teknisi'}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5">
                          {f.homeBuilding === 'ALL' ? 'Semua Gedung' : f.homeBuilding}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data font-bold">
                          {f.totalWeeks}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">{f.shift1Count}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">{f.shift2Count}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">{f.shift3Count}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">{f.nonShiftCount}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">{f.rangkapCount}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">{f.backupCount}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">{f.swapCount}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">{f.leaveCount}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">{f.shortRestCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Preview Export Modal: Analisa Jadwal Mingguan (.xlsx) */}
      <Modal
        open={analysisExportPreviewOpen && Boolean(weeklyAnalysis)}
        onClose={() => setAnalysisExportPreviewOpen(false)}
        title={
          weeklyAnalysis
            ? `Preview Export Analisa Jadwal — W#${weeklyAnalysis.schedule.weekNumber}/${weeklyAnalysis.schedule.year}`
            : 'Preview Export Analisa Jadwal'
        }
        size="xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setAnalysisExportPreviewOpen(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!weeklyAnalysis) return;
                setAnalysisExportPreviewOpen(false);
                await exportWeeklyAnalysisToExcel(weeklyAnalysis);
                onLogActivity?.(
                  'ekspor',
                  'Export Analisa Jadwal (Excel)',
                  `Analisa mingguan W#${weeklyAnalysis.schedule.weekNumber}/${weeklyAnalysis.schedule.year} diunduh.`
                );
                onNotify(
                  `Laporan analisa W#${weeklyAnalysis.schedule.weekNumber}/${weeklyAnalysis.schedule.year} berhasil diexport ke Excel.`,
                  'success'
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Download .xlsx
            </button>
          </div>
        }
      >
        {weeklyAnalysis && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="space-y-0.5">
                <div className="font-mono-data font-semibold text-slate-700 break-all">
                  File: Analisa_Jadwal_W{weeklyAnalysis.schedule.weekNumber}_{weeklyAnalysis.schedule.year}.xlsx
                </div>
                <div className="text-[11px] text-slate-500">{weeklyAnalysis.periodText} · 4 Sheet Excel</div>
              </div>
              <div className="flex flex-wrap rounded-lg bg-slate-200/80 p-1 gap-1">
                {(
                  [
                    ['summary', '1. Ringkasan & Risiko'],
                    ['shifts', '2. Shift × Gedung'],
                    ['skills', '3. Spesialisasi, Level & Skill'],
                    ['workload', '4. Beban Teknisi'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAnalysisPreviewSheet(key)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${
                      analysisPreviewSheet === key ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {analysisPreviewSheet === 'summary' && (
              <div className="space-y-4">
                <div className="overflow-x-auto rounded-lg border border-slate-300">
                  <table className="w-full min-w-[600px] border-collapse text-[11px] bg-white">
                    <thead>
                      <tr className="bg-slate-900 text-white">
                        <th className="border border-slate-700 px-3 py-2 text-left">Metrik Utama</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Nilai</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Keterangan / Delta Minggu Lalu</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        [
                          'Total Teknisi Aktif',
                          String(weeklyAnalysis.kpi.activeTechTotal),
                          `Leader: ${weeklyAnalysis.kpi.leaderAssignedCount}/${weeklyAnalysis.kpi.leaderTotalCount} bertugas`,
                        ],
                        [
                          'Teknisi Bertugas',
                          String(weeklyAnalysis.kpi.assignedTechCount),
                          weeklyAnalysis.deltas.hasPrev
                            ? `Delta vs minggu lalu: ${weeklyAnalysis.deltas.assignedTechDelta >= 0 ? '+' : ''}${weeklyAnalysis.deltas.assignedTechDelta}`
                            : 'Minggu awal',
                        ],
                        [
                          'Cuti / Izin',
                          String(weeklyAnalysis.kpi.leaveTechCount),
                          weeklyAnalysis.deltas.hasPrev
                            ? `Delta: ${weeklyAnalysis.deltas.leaveDelta >= 0 ? '+' : ''}${weeklyAnalysis.deltas.leaveDelta}`
                            : '-',
                        ],
                        ['Stand-by / Belum Terjadwal', String(weeklyAnalysis.kpi.standbyTechCount), '-'],
                        [
                          'Okupansi Slot Aktif',
                          `${weeklyAnalysis.kpi.filledSlots} / ${weeklyAnalysis.kpi.totalActiveSlots} (${weeklyAnalysis.kpi.slotFillRatePct}%)`,
                          `Kosong: ${weeklyAnalysis.kpi.vacantSlots} (Kritis: ${weeklyAnalysis.kpi.criticalVacantSlots})`,
                        ],
                        [
                          'Teknisi Rangkap',
                          String(weeklyAnalysis.kpi.rangkapTechCount),
                          `Rangkap ≥3 bagian: ${weeklyAnalysis.kpi.multi3PlusCount} orang`,
                        ],
                        [
                          'Lintas Gedung / Backup / Tukar',
                          `${weeklyAnalysis.kpi.crossBuildingTechCount} lintas · ${weeklyAnalysis.kpi.backupCount} backup · ${weeklyAnalysis.kpi.swapCount} tukar`,
                          `Istirahat <8j: ${weeklyAnalysis.kpi.shortRestCount} orang`,
                        ],
                      ].map(([m, v, note]) => (
                        <tr key={m} className="hover:bg-slate-50">
                          <td className="border border-slate-200 px-3 py-1.5 font-semibold text-slate-800">{m}</td>
                          <td className="border border-slate-200 px-3 py-1.5 font-mono-data font-bold text-slate-900">{v}</td>
                          <td className="border border-slate-200 px-3 py-1.5 text-slate-600">{note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-300">
                  <table className="w-full min-w-[640px] border-collapse text-[11px] bg-white">
                    <thead>
                      <tr className="bg-amber-700 text-white">
                        <th className="border border-amber-800 px-3 py-2 text-left w-24">Level Risiko</th>
                        <th className="border border-amber-800 px-3 py-2 text-left w-40">Kategori</th>
                        <th className="border border-amber-800 px-3 py-2 text-left">Temuan</th>
                        <th className="border border-amber-800 px-3 py-2 text-left">Detail &amp; Rekomendasi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {weeklyAnalysis.risks.map((rk) => (
                        <tr key={rk.id} className="hover:bg-slate-50">
                          <td className="border border-slate-200 px-3 py-1.5 font-bold">
                            {rk.severity === 'critical' ? 'KRITIS' : rk.severity === 'warning' ? 'PERHATIAN' : 'AMAN'}
                          </td>
                          <td className="border border-slate-200 px-3 py-1.5 font-semibold text-slate-700">{rk.category}</td>
                          <td className="border border-slate-200 px-3 py-1.5 font-semibold text-slate-900">{rk.title}</td>
                          <td className="border border-slate-200 px-3 py-1.5 text-slate-600">{rk.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {analysisPreviewSheet === 'shifts' && (
              <div className="overflow-x-auto rounded-lg border border-slate-300">
                <table className="w-full min-w-[760px] border-collapse text-[11px] bg-white">
                  <thead>
                    <tr className="bg-blue-950 text-white">
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Jam Kerja / Shift</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Waktu</th>
                      {weeklyAnalysis.buildings.map((bn) => (
                        <th key={bn} className="border border-slate-700 px-2.5 py-2 text-left">
                          {bn}
                        </th>
                      ))}
                      <th className="border border-slate-700 px-2.5 py-2 text-center">Total Unik</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-center">Slot Terisi / Aktif</th>
                    </tr>
                  </thead>
                  <tbody>
                    {weeklyAnalysis.shiftRows.map((sr) => (
                      <tr key={sr.meta.key} className="hover:bg-slate-50 align-top">
                        <td className="border border-slate-200 px-2.5 py-2 font-bold text-slate-900">{sr.shiftTitle}</td>
                        <td className="border border-slate-200 px-2.5 py-2 font-mono-data text-slate-600">
                          {sr.timeRange || '-'}
                        </td>
                        {weeklyAnalysis.buildings.map((bn) => {
                          const cell = sr.byBuilding[bn];
                          if (!cell || (cell.activeDeptSlots === 0 && cell.uniqueTechCount === 0)) {
                            return (
                              <td key={bn} className="border border-slate-200 px-2.5 py-2 text-slate-400 text-center">
                                —
                              </td>
                            );
                          }
                          const names = cell.techs.map((t) => `${t.name} (${t.specialty}/${t.level})`).join(', ');
                          return (
                            <td key={bn} className="border border-slate-200 px-2.5 py-2">
                              <div className="font-bold text-slate-900">
                                {cell.uniqueTechCount} org ({cell.filledDeptSlots}/{cell.activeDeptSlots} slot)
                              </div>
                              <div className="text-slate-600">{names || 'Kosong'}</div>
                            </td>
                          );
                        })}
                        <td className="border border-slate-200 px-2.5 py-2 text-center font-mono-data font-bold">
                          {sr.totalUniqueTechs}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-2 text-center font-mono-data font-bold">
                          {sr.totalActiveDeptSlots - sr.totalVacantDeptSlots} / {sr.totalActiveDeptSlots}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {analysisPreviewSheet === 'skills' && (
              <div className="space-y-4">
                <div className="overflow-x-auto rounded-lg border border-slate-300">
                  <table className="w-full min-w-[660px] border-collapse text-[11px] bg-white">
                    <thead>
                      <tr className="bg-blue-800 text-white">
                        <th className="border border-blue-900 px-2.5 py-2 text-left">Shift</th>
                        <th className="border border-blue-900 px-2.5 py-2 text-center">Total Unik</th>
                        {weeklyAnalysis.specialties.map((s) => (
                          <th key={`p-sp-${s}`} className="border border-blue-900 px-2.5 py-2 text-center">
                            Spesialisasi: {s}
                          </th>
                        ))}
                        {weeklyAnalysis.levels.map((l) => (
                          <th key={`p-lv-${l}`} className="border border-blue-900 px-2.5 py-2 text-center">
                            Level: {l}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {weeklyAnalysis.shiftRows.map((sr) => (
                        <tr key={`p-sr-${sr.meta.key}`} className="hover:bg-slate-50">
                          <td className="border border-slate-200 px-2.5 py-1.5 font-bold">{sr.shiftTitle}</td>
                          <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data font-bold">
                            {sr.totalUniqueTechs}
                          </td>
                          {weeklyAnalysis.specialties.map((s) => (
                            <td key={`pv-sp-${s}`} className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data">
                              {sr.specialtyCounts[s] || 0}
                            </td>
                          ))}
                          {weeklyAnalysis.levels.map((l) => (
                            <td key={`pv-lv-${l}`} className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data">
                              {sr.levelCounts[l] || 0}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-300">
                  <table className="w-full min-w-[660px] border-collapse text-[11px] bg-white">
                    <thead>
                      <tr className="bg-slate-900 text-white">
                        <th className="border border-slate-700 px-2.5 py-2 text-left">Kategori</th>
                        <th className="border border-slate-700 px-2.5 py-2 text-left">Keterampilan (Skill)</th>
                        <th className="border border-slate-700 px-2.5 py-2 text-center">Master Aktif</th>
                        <th className="border border-slate-700 px-2.5 py-2 text-center">Terjadwal</th>
                        {weeklyAnalysis.shiftRows.map((sr) => (
                          <th key={`p-skh-${sr.meta.key}`} className="border border-slate-700 px-2.5 py-2 text-center">
                            {sr.shiftTitle}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {weeklyAnalysis.skillRows.map((sk) => (
                        <tr key={`p-skr-${sk.category}-${sk.skill}`} className="hover:bg-slate-50">
                          <td className="border border-slate-200 px-2.5 py-1.5">{sk.category}</td>
                          <td className="border border-slate-200 px-2.5 py-1.5 font-bold">{sk.skill}</td>
                          <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data">
                            {sk.totalMasterTechs}
                          </td>
                          <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data font-bold">
                            {sk.activeScheduledTechs}
                          </td>
                          {weeklyAnalysis.shiftRows.map((sr) => (
                            <td
                              key={`p-skv-${sk.skill}-${sr.meta.key}`}
                              className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data"
                            >
                              {sk.perShiftCount[sr.meta.key] || 0}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {analysisPreviewSheet === 'workload' && (
              <div className="overflow-x-auto rounded-lg border border-slate-300">
                <table className="w-full min-w-[920px] border-collapse text-[11px] bg-white">
                  <thead>
                    <tr className="bg-blue-950 text-white">
                      <th className="border border-slate-700 px-2.5 py-2 text-left">ID</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Nama</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Peran</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Level</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Spesialisasi</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Skills</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Status</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Shift</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Gedung</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-center">Jml Bagian</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Bagian Ditangani</th>
                      <th className="border border-slate-700 px-2.5 py-2 text-left">Atribut / Catatan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {weeklyAnalysis.techWorkloads.map((w, idx) => (
                      <tr key={w.uid} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-mono-data">{w.empId}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5 font-bold">{w.name}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5">
                          {w.role === 'leader' ? 'Leader' : 'Teknisi'}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5">{w.level}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5">{w.specialty}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5">{w.skills.join(', ') || '-'}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5">{w.status}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5">{w.shiftsText}</td>
                        <td className="border border-slate-200 px-2.5 py-1.5">
                          {w.buildingsCovered.join(', ') || '-'}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data font-bold">
                          {w.slotCount}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5">
                          {w.deptsCovered.join(', ') || '-'}
                        </td>
                        <td className="border border-slate-200 px-2.5 py-1.5">{w.flags.join(' · ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      {subTab === 'overtime' && (
        <OvertimeSection
          state={state}
          dashboardWeek={dashboardWeek}
          dashboardYear={dashboardYear}
          onSaveState={(next) => onSaveState?.(next)}
          onLogActivity={onLogActivity}
          onNotify={onNotify}
        />
      )}

      {subTab === 'yearly' && (
        <YearlyScheduleTab
          state={state}
          dashboardYear={dashboardYear}
          onOpenScheduleInTab={onOpenScheduleInTab}
          onLogActivity={onLogActivity}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
