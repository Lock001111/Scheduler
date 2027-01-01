import React, { useEffect, useState } from 'react';
import { AlertTriangle, FileSpreadsheet } from 'lucide-react';
import type {
  AppState,
  OvertimeDayType,
  OvertimeLogEntry,
  OvertimeStatus,
} from '../types/schedule';
import {
  computeDurationHours,
  computeGrossDurationHours,
  formatDateID,
  getActualWeekInfo,
  getISOWeekInfoFromDate,
  getWeekendDateForWeek,
  getWorkBreakHours,
  uid,
} from '../utils/dates';
import {
  MONTH_SHORT_ID,
  type TechOvertimeYearlyRow,
  type YearlyOvertimeAnalysis,
} from '../utils/overtimeAnalysis';
import { WEEK_DAY_OPTIONS } from '../utils/overtimeSync';
import { getDepartmentsGroupedOrder } from '../utils/scheduler';
import { Modal } from './Modal';

interface OvertimeFormModalProps {
  open: boolean;
  onClose: () => void;
  state: AppState;
  defaultWeek: number;
  defaultYear: number;
  editingEntry: OvertimeLogEntry | null;
  onSave: (entry: OvertimeLogEntry, isEdit: boolean) => void;
}

export const OvertimeFormModal: React.FC<OvertimeFormModalProps> = ({
  open,
  onClose,
  state,
  defaultWeek,
  defaultYear,
  editingEntry,
  onSave,
}) => {
  const activeTechs = state.technicians
    .filter((t) => t.isActive !== false)
    .sort((a, b) => a.name.localeCompare(b.name));
  const activeDepts = getDepartmentsGroupedOrder(state, true);

  const [techUid, setTechUid] = useState('');
  const [date, setDate] = useState('');
  const [dayType, setDayType] = useState<OvertimeDayType>('Sabtu');
  const [deptId, setDeptId] = useState('');
  const [building, setBuilding] = useState('');
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('16:00');
  const [durationHours, setDurationHours] = useState(8);
  const [reason, setReason] = useState('PM / Perbaikan Mesin');
  const [status, setStatus] = useState<OvertimeStatus>('Selesai');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    if (editingEntry) {
      setTechUid(editingEntry.techUid);
      setDate(editingEntry.date);
      setDayType(editingEntry.dayType);
      setDeptId(editingEntry.deptId || '');
      setBuilding(editingEntry.building || '');
      setStartTime(editingEntry.startTime || '08:00');
      setEndTime(editingEntry.endTime || '16:00');
      setDurationHours(editingEntry.durationHours || 8);
      setReason(editingEntry.reason || '');
      setStatus(editingEntry.status || 'Selesai');
      setNote(editingEntry.note || '');
    } else {
      const actual = getActualWeekInfo();
      const targetW = defaultWeek || actual.week;
      const targetY = defaultYear || actual.year;
      const satDate = getWeekendDateForWeek(targetW, targetY, 'Sabtu');
      const firstTech = activeTechs[0];
      setTechUid(firstTech?.uid || '');
      setDate(satDate);
      setDayType('Sabtu');
      setDeptId('');
      setBuilding(firstTech?.homeBuilding === 'ALL' ? '' : firstTech?.homeBuilding || '');
      setStartTime('08:00');
      setEndTime('16:00');
      setDurationHours(8);
      setReason('PM / Perbaikan Mesin');
      setStatus('Selesai');
      setNote('');
    }
  }, [open, editingEntry, defaultWeek, defaultYear]);

  const dateInfo = getISOWeekInfoFromDate(date);

  const DAY_OF_WEEK_TO_TYPE: Record<number, OvertimeDayType> = {
    0: 'Minggu',
    1: 'Senin',
    2: 'Selasa',
    3: 'Rabu',
    4: 'Kamis',
    5: 'Jumat',
    6: 'Sabtu',
  };

  const handleDateChange = (nextDate: string) => {
    setDate(nextDate);
    const info = getISOWeekInfoFromDate(nextDate);
    const mapped = DAY_OF_WEEK_TO_TYPE[info.dayOfWeek];
    if (mapped) setDayType(mapped);
  };

  const handleDeptChange = (nextDeptId: string) => {
    setDeptId(nextDeptId);
    const d = state.departments.find((x) => x.id === nextDeptId);
    if (d?.building) setBuilding(d.building);
  };

  const handleTechChange = (nextTechUid: string) => {
    setTechUid(nextTechUid);
    if (!deptId) {
      const t = state.technicians.find((x) => x.uid === nextTechUid);
      if (t && t.homeBuilding && t.homeBuilding !== 'ALL') {
        setBuilding(t.homeBuilding);
      }
    }
  };

  const handleTimeChange = (nextStart: string, nextEnd: string) => {
    setStartTime(nextStart);
    setEndTime(nextEnd);
    if (nextStart && nextEnd) {
      setDurationHours(computeDurationHours(nextStart, nextEnd));
    }
  };

  const handleSubmit = () => {
    if (!techUid) {
      setErr('Pilih teknisi yang lembur.');
      return;
    }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setErr('Pilih tanggal lembur yang valid.');
      return;
    }
    if (!startTime || !endTime) {
      setErr('Isi jam mulai dan jam selesai lembur.');
      return;
    }
    if (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 24) {
      setErr('Durasi lembur harus antara 0.5 hingga 24 jam per entri.');
      return;
    }
    if (!reason.trim()) {
      setErr('Isi keperluan atau jenis pekerjaan lembur.');
      return;
    }

    const weekInfo = getISOWeekInfoFromDate(date);
    const resolvedDept = state.departments.find((d) => d.id === deptId);
    const resolvedTech = state.technicians.find((t) => t.uid === techUid);
    const nowIso = new Date().toISOString();

    const entry: OvertimeLogEntry = {
      id: editingEntry?.id || uid('ot'),
      techUid,
      date,
      dayType,
      weekNumber: weekInfo.week,
      year: weekInfo.year,
      deptId,
      building: building.trim() || resolvedDept?.building || (resolvedTech?.homeBuilding !== 'ALL' ? resolvedTech?.homeBuilding : '') || '-',
      startTime,
      endTime,
      durationHours: Math.round(durationHours * 10) / 10,
      reason: reason.trim(),
      note: note.trim(),
      status,
      createdAt: editingEntry?.createdAt || nowIso,
      updatedAt: editingEntry ? nowIso : undefined,
      ...(editingEntry?.sourceScheduleId ? { sourceScheduleId: editingEntry.sourceScheduleId } : {}),
      ...(editingEntry?.sourceOvertimePlanId ? { sourceOvertimePlanId: editingEntry.sourceOvertimePlanId } : {}),
      ...(editingEntry?.sourceOvertimeAssignmentId
        ? { sourceOvertimeAssignmentId: editingEntry.sourceOvertimeAssignmentId }
        : {}),
      ...(editingEntry?.sourceOvertimeAssignmentIds?.length
        ? { sourceOvertimeAssignmentIds: editingEntry.sourceOvertimeAssignmentIds }
        : {}),
    };
    onSave(entry, Boolean(editingEntry));
    onClose();
  };

  const buildings = [...new Set(state.departments.map((d) => d.building).filter(Boolean))];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingEntry ? 'Edit Log Lembur Teknisi' : 'Input Manual Lembur Teknisi'}
      size="lg"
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
            onClick={handleSubmit}
            className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
          >
            {editingEntry ? 'Simpan Perubahan' : 'Simpan Log Lembur'}
          </button>
        </>
      }
    >
      <div className="space-y-3.5 text-xs">
        {err && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-medium text-red-700">
            {err}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Teknisi / Leader</label>
            <select
              value={techUid}
              onChange={(e) => handleTechChange(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              {techUid && !activeTechs.some((t) => t.uid === techUid) && (() => {
                const inactiveTech = state.technicians.find((t) => t.uid === techUid);
                return (
                  <option value={techUid}>
                    {inactiveTech
                      ? `${inactiveTech.empId} — ${inactiveTech.name} (Nonaktif)`
                      : `${techUid} (Tidak ditemukan)`}
                  </option>
                );
              })()}
              {activeTechs.map((t) => (
                <option key={t.uid} value={t.uid}>
                  {t.empId} — {t.name} ({t.role === 'leader' ? 'Leader' : t.homeBuilding})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Status Lembur</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as OvertimeStatus)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="Selesai">Selesai (Terlaksana)</option>
              <option value="Terjadwal">Terjadwal (Rencana)</option>
              <option value="Dibatalkan">Dibatalkan</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Tanggal Lembur</label>
            <input
              type="date"
              value={date}
              onChange={(e) => handleDateChange(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-data"
            />
            {date && (
              <div className="mt-1 text-[11px] text-slate-500">
                {dateInfo.dayName} · <span className="font-mono-data font-semibold">W#{dateInfo.week}/{dateInfo.year}</span>
              </div>
            )}
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Hari Lembur</label>
            <select
              value={dayType}
              onChange={(e) => setDayType(e.target.value as OvertimeDayType)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
            >
              {WEEK_DAY_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col justify-end gap-1">
            <span className="block font-semibold text-slate-600">Pilih Cepat Akhir Pekan W#{dateInfo.week}</span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const s = getWeekendDateForWeek(dateInfo.week, dateInfo.year, 'Sabtu');
                  setDate(s);
                  setDayType('Sabtu');
                }}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Sabtu
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = getWeekendDateForWeek(dateInfo.week, dateInfo.year, 'Minggu');
                  setDate(s);
                  setDayType('Minggu');
                }}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Minggu
              </button>
            </div>
          </div>
        </div>

        {editingEntry?.sourceScheduleId && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
            <span>
              Entri ini terhubung otomatis dengan <strong>Jadwal Lembur W#{editingEntry.weekNumber}/{editingEntry.year}</strong>. Perubahan atau penghapusan akan langsung menyinkronkan jadwal lembur di tab Jadwal.
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Bagian / Area Pekerjaan</label>
            <select
              value={deptId}
              onChange={(e) => handleDeptChange(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">Umum / Lintas Bagian</option>
              {deptId && !activeDepts.some((d) => d.id === deptId) && (() => {
                const inactiveDept = state.departments.find((d) => d.id === deptId);
                return (
                  <option value={deptId}>
                    {inactiveDept
                      ? `${inactiveDept.building} — ${inactiveDept.name} (Nonaktif)`
                      : `${deptId} (Nonaktif)`}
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
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Gedung</label>
            <select
              value={building}
              onChange={(e) => setBuilding(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">Semua / Lintas Gedung</option>
              {buildings.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Jam Mulai</label>
            <input
              type="time"
              value={startTime}
              onChange={(e) => handleTimeChange(e.target.value, endTime)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-data"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Jam Selesai</label>
            <input
              type="time"
              value={endTime}
              onChange={(e) => handleTimeChange(startTime, e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-data"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Durasi (Jam)</label>
            <input
              type="number"
              min={0.5}
              max={24}
              step={0.5}
              value={durationHours}
              onChange={(e) => {
                const parsed = parseFloat(e.target.value);
                setDurationHours(Number.isFinite(parsed) ? parsed : 0);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-data tabular-nums"
            />
          </div>
        </div>
        {startTime && endTime && (() => {
          const gross = computeGrossDurationHours(startTime, endTime);
          const breakH = getWorkBreakHours(gross);
          const net = computeDurationHours(startTime, endTime);
          if (breakH <= 0) return null;
          return (
            <p className="text-[11px] text-slate-500 -mt-1">
              Rentang <span className="font-mono-data font-semibold text-slate-700">{gross} jam</span> − istirahat{' '}
              <span className="font-semibold text-slate-700">{breakH === 1 ? '1 jam' : '30 menit'}</span> ={' '}
              <span className="font-mono-data font-bold text-blue-900">{net} jam kerja efektif</span>.
            </p>
          );
        })()}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Keperluan / Jenis Pekerjaan</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Misal: Preventive Maintenance, Trouble Mesin, Overhaul"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Catatan Tambahan (Opsional)</label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Keterangan ekstra / instruksi..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            />
          </div>
        </div>
      </div>
    </Modal>
  );
};

interface TechOvertimeDetailModalProps {
  open: boolean;
  onClose: () => void;
  row: TechOvertimeYearlyRow | null;
  year: number;
  state: AppState;
}

export const TechOvertimeDetailModal: React.FC<TechOvertimeDetailModalProps> = ({
  open,
  onClose,
  row,
  year,
  state,
}) => {
  if (!row) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Rincian Lembur Teknisi ${year} — ${row.techName}`}
      size="xl"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          Tutup
        </button>
      }
    >
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div>
            <div className="text-[11px] font-semibold text-slate-500">Total Lembur</div>
            <div className="text-base font-extrabold text-slate-900 font-mono-data tabular-nums">
              {row.totalCount}× ({row.totalHours} jam)
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold text-slate-500">Hari Sabtu</div>
            <div className="text-base font-bold text-blue-900 font-mono-data tabular-nums">
              {row.saturdayCount}× ({row.saturdayHours} jam)
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold text-slate-500">Hari Minggu</div>
            <div className="text-base font-bold text-indigo-900 font-mono-data tabular-nums">
              {row.sundayCount}× ({row.sundayHours} jam)
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold text-slate-500">Evaluasi Kajian</div>
            <div
              className={`font-bold mt-0.5 ${
                row.reviewStatus === 'perlu_dikaji'
                  ? 'text-rose-700'
                  : row.reviewStatus === 'pantau'
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              {row.reviewStatus === 'perlu_dikaji'
                ? 'Perlu Dikaji'
                : row.reviewStatus === 'pantau'
                  ? 'Pantau'
                  : 'Normal'}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <div className="text-[11px] font-bold text-slate-600 mb-2">Sebaran Bulanan {year}</div>
          <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
            {MONTH_SHORT_ID.map((mName, idx) => {
              const cnt = row.monthlyCounts[idx];
              const hrs = row.monthlyHours[idx];
              return (
                <div
                  key={mName}
                  className={`rounded-md border px-2 py-1.5 text-center ${
                    cnt >= 2
                      ? 'border-rose-300 bg-rose-50 text-rose-900'
                      : cnt === 1
                        ? 'border-blue-200 bg-blue-50 text-blue-900'
                        : 'border-slate-200 bg-slate-50 text-slate-400'
                  }`}
                >
                  <div className="text-[10px] font-semibold">{mName}</div>
                  <div className="font-mono-data font-bold text-xs tabular-nums">{cnt}×</div>
                  <div className="text-[10px] font-mono-data tabular-nums">{hrs}j</div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-xs bg-white">
            <thead>
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-700 px-3 py-2 text-left">Tanggal</th>
                <th className="border border-slate-700 px-3 py-2 text-center">Hari</th>
                <th className="border border-slate-700 px-3 py-2 text-center">Week</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Bagian / Gedung</th>
                <th className="border border-slate-700 px-3 py-2 text-center">Jam &amp; Durasi</th>
                <th className="border border-slate-700 px-3 py-2 text-left">Keperluan</th>
                <th className="border border-slate-700 px-3 py-2 text-center">Status</th>
              </tr>
            </thead>
            <tbody>
              {row.entries.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    Belum ada catatan lembur pada tahun {year}.
                  </td>
                </tr>
              ) : (
                row.entries.map((e, i) => {
                  const dept = state.departments.find((d) => d.id === e.deptId);
                  return (
                    <tr
                      key={e.id}
                      className={e.status === 'Dibatalkan' ? 'opacity-55 bg-slate-50' : i % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}
                    >
                      <td className="border border-slate-200 px-3 py-2 font-mono-data font-semibold whitespace-nowrap">
                        {formatDateID(e.date)}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-semibold">{e.dayType}</td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data">
                        W#{e.weekNumber}/{e.year}
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        {dept ? `${dept.building} · ${dept.name}` : e.building || 'Umum'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-mono-data whitespace-nowrap">
                        {e.startTime}-{e.endTime} ({e.durationHours}j)
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        <div className="font-semibold text-slate-900">{e.reason}</div>
                        {e.note && <div className="text-[11px] text-slate-500">{e.note}</div>}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-center font-semibold">{e.status}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
};

interface OvertimeExportPreviewModalProps {
  open: boolean;
  onClose: () => void;
  analysis: YearlyOvertimeAnalysis;
  entries: OvertimeLogEntry[];
  state: AppState;
  onDownload: () => Promise<void>;
}

export const OvertimeExportPreviewModal: React.FC<OvertimeExportPreviewModalProps> = ({
  open,
  onClose,
  analysis,
  entries,
  state,
  onDownload,
}) => {
  const [sheet, setSheet] = useState<'summary' | 'logs'>('summary');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Preview Export Log & Analisa Lembur ${analysis.year} (.xlsx)`}
      size="xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Tutup
          </button>
          <button
            type="button"
            onClick={() => void onDownload()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Download .xlsx
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div>
            <div className="font-mono-data font-semibold text-slate-700">
              File: Log_Analisa_Lembur_Teknisi_{analysis.year}.xlsx
            </div>
            <div className="text-[11px] text-slate-500">
              2 Sheet · {analysis.techRows.length} teknisi dianalisa · {entries.length} entri log lembur
            </div>
          </div>
          <div className="inline-flex rounded-lg bg-slate-200/80 p-1 gap-1">
            <button
              type="button"
              onClick={() => setSheet('summary')}
              className={`rounded-md px-3 py-1 text-[11px] font-semibold ${
                sheet === 'summary' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
              }`}
            >
              Sheet 1: Analisa Tahunan ({analysis.techRows.length})
            </button>
            <button
              type="button"
              onClick={() => setSheet('logs')}
              className={`rounded-md px-3 py-1 text-[11px] font-semibold ${
                sheet === 'logs' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
              }`}
            >
              Sheet 2: Log Lembur ({entries.length})
            </button>
          </div>
        </div>

        {sheet === 'summary' ? (
          <div className="overflow-x-auto rounded-lg border border-slate-300">
            <table className="w-full min-w-[820px] border-collapse text-[11px] bg-white">
              <thead>
                <tr className="bg-blue-950 text-white">
                  <th className="border border-slate-700 px-2.5 py-2 text-center">#</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-left">ID</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-left">Nama</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-center">Total</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-center">Sabtu</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-center">Minggu</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-right">Jam</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-center">Status Kajian</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-left">Evaluasi</th>
                </tr>
              </thead>
              <tbody>
                {analysis.techRows.map((r, i) => (
                  <tr key={r.techUid} className={i % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data">{i + 1}</td>
                    <td className="border border-slate-200 px-2.5 py-1.5 font-mono-data">{r.empId}</td>
                    <td className="border border-slate-200 px-2.5 py-1.5 font-semibold">{r.techName}</td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data font-bold">
                      {r.totalCount}
                    </td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data">
                      {r.saturdayCount}
                    </td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data">
                      {r.sundayCount}
                    </td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-right font-mono-data">
                      {r.totalHours}
                    </td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-center font-bold">
                      {r.reviewStatus === 'perlu_dikaji'
                        ? 'PERLU DIKAJI'
                        : r.reviewStatus === 'pantau'
                          ? 'Pantau'
                          : 'Normal'}
                    </td>
                    <td className="border border-slate-200 px-2.5 py-1.5 text-slate-600">{r.reviewReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-300">
            <table className="w-full min-w-[780px] border-collapse text-[11px] bg-white">
              <thead>
                <tr className="bg-slate-900 text-white">
                  <th className="border border-slate-700 px-2.5 py-2 text-left">Tanggal</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-center">Hari</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-center">Week</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-left">Teknisi</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-left">Bagian / Gedung</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-center">Jam &amp; Durasi</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-left">Keperluan</th>
                  <th className="border border-slate-700 px-2.5 py-2 text-center">Status</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e, i) => {
                  const tech = state.technicians.find((t) => t.uid === e.techUid);
                  const dept = state.departments.find((d) => d.id === e.deptId);
                  return (
                    <tr key={e.id} className={i % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
                      <td className="border border-slate-200 px-2.5 py-1.5 font-mono-data">
                        {formatDateID(e.date)}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-1.5 text-center">{e.dayType}</td>
                      <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data">
                        W#{e.weekNumber}/{e.year}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-1.5 font-semibold">
                        {tech?.name || '-'}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-1.5">
                        {dept ? `${dept.building} · ${dept.name}` : e.building || 'Umum'}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-1.5 text-center font-mono-data">
                        {e.startTime}-{e.endTime} ({e.durationHours}j)
                      </td>
                      <td className="border border-slate-200 px-2.5 py-1.5">{e.reason}</td>
                      <td className="border border-slate-200 px-2.5 py-1.5 text-center font-semibold">
                        {e.status}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
};
