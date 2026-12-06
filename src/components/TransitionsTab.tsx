import React, { useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import { AlertTriangle, ArrowRight, FileSpreadsheet } from 'lucide-react';
import type { AppState, TransitionCategory } from '../types/schedule';
import { buildTechFairnessStats, buildTechTransitionLogs } from '../utils/transitions';

interface TransitionsTabProps {
  state: AppState;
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

export const TransitionsTab: React.FC<TransitionsTabProps> = ({ state, onNotify }) => {
  const [filterTechUid, setFilterTechUid] = useState('');
  const [filterBuilding, setFilterBuilding] = useState('');
  const [filterWeekKey, setFilterWeekKey] = useState('');
  const [filterCat, setFilterCat] = useState('');

  const allRows = useMemo(() => buildTechTransitionLogs(state), [state]);
  const fairnessRows = useMemo(() => buildTechFairnessStats(state), [state]);

  const buildings = useMemo(
    () => [...new Set(state.departments.map((d) => d.building).filter(Boolean))],
    [state.departments]
  );

  const weekOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { key: string; label: string }[] = [];
    [...state.history]
      .sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber)
      .forEach((h) => {
        const key = `${h.year}-${h.weekNumber}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ key, label: `W#${h.weekNumber} (${h.year})` });
        }
      });
    return out;
  }, [state.history]);

  const filteredRows = useMemo(() => {
    return allRows.filter((r) => {
      if (filterTechUid && r.techUid !== filterTechUid) return false;
      if (filterBuilding && r.homeBuilding !== filterBuilding) return false;
      if (filterWeekKey && `${r.year}-${r.weekNumber}` !== filterWeekKey) return false;
      if (filterCat && r.category !== filterCat) return false;
      return true;
    });
  }, [allRows, filterTechUid, filterBuilding, filterWeekKey, filterCat]);

  const exportTransitionsExcel = async () => {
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
    filteredRows.forEach((r) => {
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

  return (
    <div className="space-y-6">
      {/* Log Pergeseran Mingguan */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5 mb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Log Histori Pergeseran Shift per Teknisi (Mingguan)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Memantau perpindahan shift masing-masing teknisi dari minggu sebelumnya ke minggu berjalan, termasuk tukar shift, tugas khusus, dan cuti.
            </p>
          </div>
          <button
            type="button"
            disabled={!filteredRows.length}
            onClick={exportTransitionsExcel}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export Log (.xlsx)
          </button>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Teknisi / Leader</label>
            <select
              value={filterTechUid}
              onChange={(e) => setFilterTechUid(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Semua Teknisi ({state.technicians.length})</option>
              {state.technicians.map((t) => (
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
              onChange={(e) => setFilterBuilding(e.target.value)}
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
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Minggu</label>
            <select
              value={filterWeekKey}
              onChange={(e) => setFilterWeekKey(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Semua Minggu ({weekOptions.length})</option>
              {weekOptions.map((w) => (
                <option key={w.key} value={w.key}>
                  {w.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">Jenis Pergeseran</label>
            <select
              value={filterCat}
              onChange={(e) => setFilterCat(e.target.value)}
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
                setFilterWeekKey('');
                setFilterCat('');
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Reset Filter
            </button>
          </div>
        </div>

        <div className="overflow-x-auto lg:overflow-x-visible rounded-lg border border-slate-300/80 bg-[#f4f7fb]">
          <table className="w-full border-collapse text-xs bg-[#fbfcfe]">
            <thead>
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-300/40 px-2.5 py-2.5 text-center">Minggu</th>
                <th className="border border-slate-300/40 px-2.5 py-2.5 text-left">Teknisi</th>
                <th className="border border-slate-300/40 px-2.5 py-2.5 text-left">Shift Minggu Lalu</th>
                <th className="border border-slate-300/40 px-2 py-2.5 text-center w-7"></th>
                <th className="border border-slate-300/40 px-2.5 py-2.5 text-left">Shift Minggu Ini</th>
                <th className="border border-slate-300/40 px-2.5 py-2.5 text-left">Lokasi Bagian</th>
                <th className="border border-slate-300/40 px-2.5 py-2.5 text-center">Status Pergeseran</th>
                <th className="border border-slate-300/40 px-2.5 py-2.5 text-left">Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    Belum ada data pergeseran shift yang sesuai filter.
                  </td>
                </tr>
              ) : (
                filteredRows.map((r, rIdx) => (
                  <tr key={r.id} className={rIdx % 2 === 0 ? 'bg-[#fbfcfe] hover:bg-slate-100/70' : 'bg-[#eff4fa] hover:bg-slate-100/70'}>
                    <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                      <div className="font-bold font-mono-data text-blue-900">
                        W#{r.weekNumber}/{r.year}
                      </div>
                      {r.prevWeekNumber && (
                        <div className="text-[10px] font-mono-data text-slate-400">
                          dari W#{r.prevWeekNumber}
                        </div>
                      )}
                    </td>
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Rekap Keadilan & Beban Kerja Teknisi */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="border-b border-slate-200 pb-3 mb-4">
          <h2 className="text-base font-bold text-slate-900">
            Rekap Distribusi Shift &amp; Keadilan Rotasi Teknisi
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Akumulasi seluruh jadwal tersimpan untuk memastikan pembagian Shift Pagi/Sore/Malam dan tugas rangkap merata.
          </p>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-xs bg-white">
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
              {fairnessRows.map((f) => (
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
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
