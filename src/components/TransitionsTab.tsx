import React, { useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import { AlertTriangle, ArrowRight, Eye, FileSpreadsheet } from 'lucide-react';
import type { AppState, TechTransitionRow, TransitionCategory } from '../types/schedule';
import { formatDateID, getActualWeekInfo, stepWeekPair } from '../utils/dates';
import { buildTechFairnessStats, buildTechTransitionLogs } from '../utils/transitions';
import { Modal } from './Modal';
import { PaginationBar, type PageSizeOption } from './PaginationBar';
import { WeekNavigator } from './WeekNavigator';

interface TransitionsTabProps {
  state: AppState;
  dashboardWeek: number;
  dashboardYear: number;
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
  onNotify,
}) => {
  const actual = getActualWeekInfo();
  const nextActual = stepWeekPair(actual.week, actual.year, 1);

  const availableYears = useMemo(
    () =>
      [...new Set(state.history.map((h) => h.year).concat([dashboardYear, actual.year]))].sort((a, b) => a - b),
    [state.history, dashboardYear, actual.year]
  );

  // Independent week navigators per section/table, seeded from Dashboard week upon entry
  const [logNav, setLogNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [logShowAll, setLogShowAll] = useState(true);
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState<PageSizeOption>(10);

  const [fairNav, setFairNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [fairShowAll, setFairShowAll] = useState(true);

  // Filters & week detail modal
  const [filterTechUid, setFilterTechUid] = useState('');
  const [filterBuilding, setFilterBuilding] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [detailWeekKey, setDetailWeekKey] = useState<string | null>(null);

  const allRows = useMemo(() => buildTechTransitionLogs(state), [state]);
  const fairnessRows = useMemo(
    () => buildTechFairnessStats(state, fairShowAll ? { year: fairNav.year } : fairNav),
    [state, fairShowAll, fairNav]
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

  const exportTransitionsExcel = async (rowsToExport: TechTransitionRow[] = filteredRows) => {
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

    const buf = await wb.xlsx.writeBuffer();
    const bl = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(bl);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Log_Pergeseran_Shift_Teknisi.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Log pergeseran shift berhasil diexport ke Excel.', 'success');
  };

  const logHasSaved = state.history.some((h) => h.weekNumber === logNav.week && h.year === logNav.year);
  const fairHasSaved = state.history.some((h) => h.weekNumber === fairNav.week && h.year === fairNav.year);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Log Pergeseran Mingguan (Grouped Compact View + Detail Modal) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 border-b border-slate-200 pb-3.5 mb-4">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Log Histori Pergeseran Shift per Minggu
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dikelompokkan per minggu agar ringkas. Klik baris minggu atau <strong>Lihat Detail</strong> untuk membuka rincian pergeseran tiap teknisi aktif &amp; terjadwal.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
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
              onClick={() => void exportTransitionsExcel(filteredRows)}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export Log (.xlsx)
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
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
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 border-b border-slate-200 pb-3 mb-4">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Rekap Distribusi Shift &amp; Keadilan Rotasi Teknisi
              {fairShowAll ? ` (Semua Minggu ${fairNav.year})` : ` (W#${fairNav.week}/${fairNav.year})`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Menampilkan status mingguan atau akumulasi tahun terpilih untuk memastikan pembagian shift dan tugas rangkap merata (hanya teknisi aktif).
            </p>
          </div>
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
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => activeDetailGroup && void exportTransitionsExcel(activeDetailGroup.rows)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export Minggu Ini (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => setDetailWeekKey(null)}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Tutup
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
    </div>
  );
};
