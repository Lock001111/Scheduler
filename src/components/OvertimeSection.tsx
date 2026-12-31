import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  ActivityLogCategory,
  AppState,
  OvertimeDayType,
  OvertimeLogEntry,
} from '../types/schedule';
import { appendActivityLog } from '../utils/activityLogger';
import { formatDateID, getActualWeekInfo } from '../utils/dates';
import {
  buildYearlyOvertimeAnalysis,
  exportOvertimeToExcel,
  MONTH_SHORT_ID,
  type TechOvertimeYearlyRow,
} from '../utils/overtimeAnalysis';
import {
  syncLogEntryDeleteToSchedule,
  syncLogEntryUpdateToSchedule,
  WEEK_DAY_OPTIONS,
} from '../utils/overtimeSync';
import { Modal } from './Modal';
import {
  OvertimeExportPreviewModal,
  OvertimeFormModal,
  TechOvertimeDetailModal,
} from './OvertimeModals';
import { PaginationBar, type PageSizeOption } from './PaginationBar';

interface OvertimeSectionProps {
  state: AppState;
  dashboardWeek: number;
  dashboardYear: number;
  onSaveState: (next: AppState) => void;
  onLogActivity?: (category: ActivityLogCategory, action: string, detail: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const OvertimeSection: React.FC<OvertimeSectionProps> = ({
  state,
  dashboardWeek,
  dashboardYear,
  onSaveState,
  onLogActivity,
  onNotify,
}) => {
  const actual = getActualWeekInfo();
  const [selectedYear, setSelectedYear] = useState(dashboardYear || actual.year);

  const availableYears = useMemo(() => {
    const yrs = new Set<number>([
      actual.year - 1,
      actual.year,
      actual.year + 1,
      dashboardYear,
      ...(state.overtimeLogs || []).map((l) => l.year),
      ...state.history.map((h) => h.year),
    ]);
    return [...yrs].sort((a, b) => a - b);
  }, [actual.year, dashboardYear, state.overtimeLogs, state.history]);

  const analysis = useMemo(
    () => buildYearlyOvertimeAnalysis(state, selectedYear),
    [state, selectedYear]
  );

  const [thresholdCountInput, setThresholdCountInput] = useState(
    String(state.overtimeReviewThresholdCount ?? 6)
  );
  const [thresholdHoursInput, setThresholdHoursInput] = useState(
    String(state.overtimeReviewThresholdHours ?? 36)
  );
  const [showThresholdBar, setShowThresholdBar] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<OvertimeLogEntry | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<OvertimeLogEntry | null>(null);
  const [detailTechRow, setDetailTechRow] = useState<TechOvertimeYearlyRow | null>(null);
  const [exportPreviewOpen, setExportPreviewOpen] = useState(false);

  // Filters for Overtime Log table
  const [filterDay, setFilterDay] = useState<'' | OvertimeDayType | 'weekday'>('');
  const [filterTechUid, setFilterTechUid] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return analysis.yearEntries.filter((entry) => {
      if (filterDay === 'weekday') {
        if (entry.dayType === 'Sabtu' || entry.dayType === 'Minggu') return false;
      } else if (filterDay && entry.dayType !== filterDay) {
        return false;
      }
      if (filterTechUid && entry.techUid !== filterTechUid) return false;
      if (filterStatus && entry.status !== filterStatus) return false;
      if (q) {
        const techName = state.technicians.find((t) => t.uid === entry.techUid)?.name?.toLowerCase() || '';
        const deptName = state.departments.find((d) => d.id === entry.deptId)?.name?.toLowerCase() || '';
        const hay = `${techName} ${deptName} ${entry.building} ${entry.reason} ${entry.note}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [analysis.yearEntries, filterDay, filterTechUid, filterStatus, searchQuery, state.technicians, state.departments]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedLogs = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredLogs.slice(start, start + pageSize);
  }, [filteredLogs, safePage, pageSize]);

  const handleSaveEntry = (entry: OvertimeLogEntry, isEdit: boolean) => {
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
        `${techName} · ${entry.dayType} ${formatDateID(entry.date)} (${entry.durationHours} jam — ${entry.reason})`
      )
    );
    setSelectedYear(entry.year);
    onNotify(
      isEdit
        ? entry.sourceScheduleId
          ? 'Data lembur diperbarui & disinkronkan ke Jadwal Mingguan.'
          : 'Data lembur diperbarui.'
        : 'Log lembur ditambahkan.',
      'success'
    );
  };

  const handleDeleteEntry = () => {
    if (!confirmDelete) return;
    const techName = state.technicians.find((t) => t.uid === confirmDelete.techUid)?.name || '-';
    const synced = syncLogEntryDeleteToSchedule(confirmDelete, state);
    onSaveState(
      appendActivityLog(
        {
          ...state,
          history: synced.nextHistory,
          overtimeLogs: synced.nextOvertimeLogs,
        },
        'lembur',
        'Hapus Log Lembur',
        `${techName} · ${confirmDelete.dayType} ${formatDateID(confirmDelete.date)}`
      )
    );
    setConfirmDelete(null);
    onNotify(
      confirmDelete.sourceScheduleId
        ? 'Log lembur dihapus & disinkronkan ke Jadwal Mingguan.'
        : 'Log lembur dihapus.',
      'info'
    );
  };

  const handleSaveThresholds = () => {
    const cnt = Math.min(104, Math.max(1, parseInt(thresholdCountInput, 10) || 6));
    const hrs = Math.min(1000, Math.max(1, parseInt(thresholdHoursInput, 10) || 36));
    setThresholdCountInput(String(cnt));
    setThresholdHoursInput(String(hrs));
    onSaveState(
      appendActivityLog(
        {
          ...state,
          overtimeReviewThresholdCount: cnt,
          overtimeReviewThresholdHours: hrs,
        },
        'lembur',
        'Ubah Batas Kajian Lembur Tahunan',
        `Batas kajian ditetapkan: ≥ ${cnt} kali/tahun atau ≥ ${hrs} jam/tahun.`
      )
    );
    setShowThresholdBar(false);
    onNotify(`Ambang batas kajian lembur diperbarui (${cnt}× / ${hrs} jam).`, 'success');
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header & Toolbar */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Log &amp; Analisa Lembur Akhir Pekan (Sabtu / Minggu) — Tahun {selectedYear}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Catat lembur Sabtu/Minggu secara manual dan pantau teknisi yang paling sering lembur sepanjang tahun untuk bahan kajian beban kerja.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
            <select
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(parseInt(e.target.value, 10) || actual.year);
                setPage(1);
              }}
              aria-label="Pilih Tahun Analisa Lembur"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold font-mono-data"
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  Tahun {y}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowThresholdBar((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Batas Kajian ({analysis.thresholdCount}× / {analysis.thresholdHours}j)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingEntry(null);
                setFormOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Input Lembur Manual</span>
            </button>
            <button
              type="button"
              disabled={analysis.yearEntries.length === 0}
              onClick={() => setExportPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Export (.xlsx)</span>
            </button>
          </div>
        </div>

        {showThresholdBar && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 flex flex-col sm:flex-row sm:items-end gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Batas Frekuensi Perlu Dikaji (kali/tahun)
              </label>
              <input
                type="number"
                min={1}
                max={104}
                value={thresholdCountInput}
                onChange={(e) => setThresholdCountInput(e.target.value)}
                className="w-full sm:w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-data"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Batas Akumulasi Jam Perlu Dikaji (jam/tahun)
              </label>
              <input
                type="number"
                min={1}
                max={1000}
                value={thresholdHoursInput}
                onChange={(e) => setThresholdHoursInput(e.target.value)}
                className="w-full sm:w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-data"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveThresholds}
                className="rounded-lg bg-amber-700 px-3.5 py-1.5 font-semibold text-white hover:bg-amber-800"
              >
                Terapkan Batas
              </button>
              <button
                type="button"
                onClick={() => setShowThresholdBar(false)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Yearly KPI Summary Cards (4 clean cards) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500">Total Kejadian Lembur ({selectedYear})</div>
          <div className="mt-1 text-xl font-extrabold text-blue-950 font-mono-data tabular-nums">
            {analysis.kpi.totalEvents} <span className="text-xs font-semibold text-slate-500">kali</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            Sabtu: <strong>{analysis.kpi.saturdayEvents}×</strong> · Minggu: <strong>{analysis.kpi.sundayEvents}×</strong>
            {analysis.kpi.totalEvents > analysis.kpi.saturdayEvents + analysis.kpi.sundayEvents && (
              <>
                {' '}· Hari Kerja:{' '}
                <strong>{analysis.kpi.totalEvents - analysis.kpi.saturdayEvents - analysis.kpi.sundayEvents}×</strong>
              </>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500">Akumulasi Jam Lembur</div>
          <div className="mt-1 text-xl font-extrabold text-slate-900 font-mono-data tabular-nums">
            {analysis.kpi.totalHours} <span className="text-xs font-semibold text-slate-500">jam</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            Rata-rata: <strong>{analysis.kpi.avgHoursPerTech} jam</strong>/teknisi terlibat
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-slate-500">Teknisi Terlibat</div>
          <div className="mt-1 text-xl font-extrabold text-slate-900 font-mono-data tabular-nums">
            {analysis.kpi.involvedTechCount}{' '}
            <span className="text-xs font-semibold text-slate-400">
              / {state.technicians.filter((t) => t.isActive !== false).length}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            Rata-rata frekuensi: <strong>{analysis.kpi.avgCountPerTech}×</strong>/orang
          </div>
        </div>

        <div
          className={`rounded-xl border p-3.5 shadow-xs ${
            analysis.kpi.reviewTechCount > 0
              ? 'border-rose-300 bg-rose-50/75'
              : analysis.kpi.watchTechCount > 0
                ? 'border-amber-300 bg-amber-50/75'
                : 'border-emerald-300 bg-emerald-50/75'
          }`}
        >
          <div className="text-[11px] font-semibold text-slate-600">Teknisi Perlu Dikaji</div>
          <div
            className={`mt-1 text-xl font-extrabold font-mono-data tabular-nums ${
              analysis.kpi.reviewTechCount > 0
                ? 'text-rose-800'
                : analysis.kpi.watchTechCount > 0
                  ? 'text-amber-800'
                  : 'text-emerald-800'
            }`}
          >
            {analysis.kpi.reviewTechCount} <span className="text-xs font-semibold">orang</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-700">
            {analysis.kpi.reviewTechCount > 0
              ? `Pantau mendekati batas: ${analysis.kpi.watchTechCount} orang`
              : analysis.kpi.watchTechCount > 0
                ? `${analysis.kpi.watchTechCount} orang mendekati batas`
                : 'Distribusi lembur merata'}
          </div>
        </div>
      </section>

      {/* Spotlight Alert for Technicians Needing Review */}
      {analysis.reviewTargets.length > 0 ? (
        <section className="rounded-xl border border-rose-300 bg-rose-50/70 p-3.5 sm:p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-rose-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700" />
            <span>
              Rekomendasi Kajian Beban Lembur Akhir Pekan Tahun {selectedYear} ({analysis.reviewTargets.length} Teknisi):
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {analysis.reviewTargets.map((r) => (
              <div
                key={r.techUid}
                className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900">
                    {r.techName} <span className="font-mono-data text-rose-800">({r.totalCount}× / {r.totalHours} jam)</span>
                  </div>
                  <div className="text-[11px] text-slate-600">{r.reviewReason}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailTechRow(r)}
                  className="shrink-0 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                >
                  Rincian
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : (
        analysis.kpi.totalEvents > 0 && (
          <section className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>
              Pada tahun {selectedYear}, belum ada teknisi yang melewati ambang kajian lembur akhir pekan ({analysis.thresholdCount}× atau {analysis.thresholdHours} jam).
            </span>
          </section>
        )
      )}

      {/* Yearly Ranking & Monthly Distribution Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Analisa Peringkat &amp; Sebaran Lembur Teknisi Tahun {selectedYear}
          </h3>
          <p className="text-xs text-slate-500">
            Diurutkan berdasarkan status kajian, frekuensi lembur Sabtu/Minggu, dan total jam kerja lembur. Klik <strong>Rincian</strong> untuk melihat histori tiap teknisi.
          </p>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
          <table className="w-full min-w-[960px] border-collapse text-xs bg-[#fbfcfe]">
            <thead>
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-300/40 px-2.5 py-2 text-center w-10">#</th>
                <th className="border border-slate-300/40 px-2.5 py-2 text-left">Teknisi</th>
                <th className="border border-slate-300/40 px-2.5 py-2 text-center">Total</th>
                <th className="border border-slate-300/40 px-2.5 py-2 text-center">Sabtu / Minggu</th>
                <th className="border border-slate-300/40 px-2.5 py-2 text-right">Total Jam</th>
                {MONTH_SHORT_ID.map((m) => (
                  <th key={m} className="border border-slate-300/40 px-1.5 py-2 text-center w-9">
                    {m}
                  </th>
                ))}
                <th className="border border-slate-300/40 px-2.5 py-2 text-center">Status Kajian</th>
                <th className="border border-slate-300/40 px-2.5 py-2 text-center w-24">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {analysis.techRows.length === 0 ? (
                <tr>
                  <td colSpan={19} className="px-4 py-8 text-center text-slate-500">
                    Belum ada data teknisi atau log lembur untuk tahun {selectedYear}.
                  </td>
                </tr>
              ) : (
                analysis.techRows.map((row, idx) => {
                  const rowBg =
                    row.reviewStatus === 'perlu_dikaji'
                      ? 'bg-rose-50/75 hover:bg-rose-100/60'
                      : row.reviewStatus === 'pantau'
                        ? 'bg-amber-50/60 hover:bg-amber-100/50'
                        : idx % 2 === 0
                          ? 'bg-[#fbfcfe] hover:bg-blue-50/70'
                          : 'bg-[#eff4fa] hover:bg-blue-50/70';

                  return (
                    <tr key={row.techUid} className={rowBg}>
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono-data font-bold text-slate-700">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2">
                        <div className="font-bold text-slate-900">
                          {row.techName}{' '}
                          {row.role === 'leader' && (
                            <span className="text-[10.5px] font-semibold text-blue-700">(Leader)</span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono-data text-slate-500">
                          {row.empId} · {row.homeBuilding === 'ALL' ? 'Semua Gedung' : row.homeBuilding}
                        </div>
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono-data font-extrabold text-slate-900 tabular-nums">
                        {row.totalCount}×
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono-data text-slate-700 tabular-nums">
                        {row.saturdayCount} / {row.sundayCount}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-right font-mono-data font-bold text-blue-950 tabular-nums">
                        {row.totalHours} jam
                      </td>
                      {row.monthlyCounts.map((cnt, mIdx) => (
                        <td
                          key={mIdx}
                          className={`border border-slate-200 px-1 py-2 text-center font-mono-data tabular-nums ${
                            cnt >= 2
                              ? 'bg-rose-100/90 font-bold text-rose-900'
                              : cnt === 1
                                ? 'bg-blue-100/70 font-semibold text-blue-900'
                                : 'text-slate-300'
                          }`}
                          title={cnt > 0 ? `${MONTH_SHORT_ID[mIdx]}: ${cnt}× (${row.monthlyHours[mIdx]} jam)` : undefined}
                        >
                          {cnt > 0 ? cnt : '-'}
                        </td>
                      ))}
                      <td className="border border-slate-200 px-2.5 py-2 text-center whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            row.reviewStatus === 'perlu_dikaji'
                              ? 'text-rose-800'
                              : row.reviewStatus === 'pantau'
                                ? 'text-amber-800'
                                : row.totalCount === 0
                                  ? 'text-slate-400 font-normal'
                                  : 'text-emerald-700'
                          }`}
                          title={row.reviewReason}
                        >
                          {row.reviewStatus === 'perlu_dikaji'
                            ? 'Perlu Dikaji'
                            : row.reviewStatus === 'pantau'
                              ? 'Pantau'
                              : row.totalCount === 0
                                ? '-'
                                : 'Normal'}
                        </span>
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailTechRow(row)}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Rincian
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Weekend Overtime Log Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-blue-800 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Daftar Log Lembur Akhir Pekan Tahun {selectedYear}
              </h3>
              <p className="text-xs text-slate-500">
                Menampilkan {filteredLogs.length} dari {analysis.yearEntries.length} catatan lembur Sabtu/Minggu.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditingEntry(null);
              setFormOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Tambah Log Lembur
          </button>
        </div>

        {/* Filter Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Cari teknisi / pekerjaan / bagian..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 py-1.5 text-xs"
            />
          </div>
          <select
            value={filterTechUid}
            onChange={(e) => {
              setFilterTechUid(e.target.value);
              setPage(1);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Semua Teknisi</option>
            {state.technicians.map((t) => (
              <option key={t.uid} value={t.uid}>
                {t.empId} — {t.name}
              </option>
            ))}
          </select>
          <select
            value={filterDay}
            onChange={(e) => {
              setFilterDay(e.target.value as '' | OvertimeDayType | 'weekday');
              setPage(1);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Semua Hari</option>
            <option value="Sabtu">Khusus Sabtu</option>
            <option value="Minggu">Khusus Minggu</option>
            <option value="weekday">Hari Kerja (Senin – Jumat)</option>
            {WEEK_DAY_OPTIONS.filter((d) => d !== 'Sabtu' && d !== 'Minggu').map((d) => (
              <option key={d} value={d}>
                Khusus {d}
              </option>
            ))}
          </select>
          <select
            value={filterStatus}
            onChange={(e) => {
              setFilterStatus(e.target.value);
              setPage(1);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Semua Status</option>
            <option value="Selesai">Selesai</option>
            <option value="Terjadwal">Terjadwal</option>
            <option value="Dibatalkan">Dibatalkan</option>
          </select>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
          <table className="w-full min-w-[780px] border-collapse text-xs bg-[#fbfcfe]">
            <thead>
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Tanggal / Hari</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Week</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Teknisi</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Gedung / Bagian</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Jam &amp; Durasi</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-left">Keperluan</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center">Status</th>
                <th className="border border-slate-300/40 px-3 py-2.5 text-center w-24">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {paginatedLogs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    Belum ada log lembur akhir pekan pada tahun {selectedYear}. Klik <strong>Input Lembur Manual</strong> untuk menambahkan data.
                  </td>
                </tr>
              ) : (
                paginatedLogs.map((entry, idx) => {
                  const tech = state.technicians.find((t) => t.uid === entry.techUid);
                  const dept = state.departments.find((d) => d.id === entry.deptId);
                  return (
                    <tr
                      key={entry.id}
                      className={
                        entry.status === 'Dibatalkan'
                          ? 'opacity-60 bg-slate-50'
                          : idx % 2 === 0
                            ? 'bg-[#fbfcfe] hover:bg-blue-50/70'
                            : 'bg-[#eff4fa] hover:bg-blue-50/70'
                      }
                    >
                      <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">
                        <div className="font-mono-data font-bold text-slate-900">{formatDateID(entry.date)}</div>
                        <div className="text-[11px] font-semibold text-blue-800">{entry.dayType}</div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data text-slate-700 whitespace-nowrap">
                        W#{entry.weekNumber}/{entry.year}
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        <div className="font-bold text-slate-900">{tech?.name || '(Teknisi Dihapus)'}</div>
                        <div className="text-[11px] font-mono-data text-slate-500">{tech?.empId || '-'}</div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-slate-700">
                        {dept ? `${dept.building} · ${dept.name}` : entry.building || 'Umum / Lintas'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {entry.startTime} - {entry.endTime}
                        </div>
                        <div className="text-[11px] font-bold text-blue-800">{entry.durationHours} jam</div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        <div className="font-semibold text-slate-900">{entry.reason}</div>
                        {entry.note && <div className="text-[11px] text-slate-500">{entry.note}</div>}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-semibold">
                        <span
                          className={
                            entry.status === 'Selesai'
                              ? 'text-emerald-700'
                              : entry.status === 'Terjadwal'
                                ? 'text-blue-800'
                                : 'text-slate-500'
                          }
                        >
                          {entry.status}
                        </span>
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEntry(entry);
                              setFormOpen(true);
                            }}
                            className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100"
                            title="Edit Log Lembur"
                            aria-label="Edit Log Lembur"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(entry)}
                            className="rounded p-1.5 text-red-600 hover:bg-red-50"
                            title="Hapus Log Lembur"
                            aria-label="Hapus Log Lembur"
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
          totalItems={filteredLogs.length}
          pageSize={pageSize}
          currentPage={safePage}
          onPageSizeChange={setPageSize}
          onPageChange={setPage}
          itemLabel="log lembur"
        />
      </section>

      <OvertimeFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        state={state}
        defaultWeek={dashboardWeek}
        defaultYear={dashboardYear}
        editingEntry={editingEntry}
        onSave={handleSaveEntry}
      />

      <TechOvertimeDetailModal
        open={Boolean(detailTechRow)}
        onClose={() => setDetailTechRow(null)}
        row={detailTechRow}
        year={selectedYear}
        state={state}
      />

      <OvertimeExportPreviewModal
        open={exportPreviewOpen}
        onClose={() => setExportPreviewOpen(false)}
        analysis={analysis}
        entries={filteredLogs}
        state={state}
        onDownload={async () => {
          setExportPreviewOpen(false);
          try {
            const fn = await exportOvertimeToExcel(analysis, filteredLogs, state);
            onLogActivity?.(
              'ekspor',
              'Export Log & Analisa Lembur (Excel)',
              `Mengunduh ${fn} (${filteredLogs.length} entri lembur tahun ${selectedYear}).`
            );
            onNotify(`Laporan lembur akhir pekan ${selectedYear} berhasil diexport ke Excel.`, 'success');
          } catch (err) {
            onNotify(
              `Gagal mengexport laporan lembur: ${err instanceof Error ? err.message : 'Terjadi kesalahan.'}`,
              'error'
            );
          }
        }}
      />

      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Hapus Log Lembur Akhir Pekan"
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
              onClick={handleDeleteEntry}
              className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
            >
              Ya, Hapus
            </button>
          </>
        }
      >
        <p className="text-xs text-slate-700">
          Hapus log lembur <strong>{confirmDelete?.dayType}</strong> tanggal{' '}
          <strong>{confirmDelete ? formatDateID(confirmDelete.date) : ''}</strong> untuk{' '}
          <strong>
            {state.technicians.find((t) => t.uid === confirmDelete?.techUid)?.name || '-'}
          </strong>
          ?
        </p>
      </Modal>
    </div>
  );
};
