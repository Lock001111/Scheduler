import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Columns2, FileSpreadsheet, FolderSync, Layers, RefreshCw, Trash2, Upload } from 'lucide-react';
import type {
  AppState,
  EffectiveAssignment,
  GeneralNotePosition,
  OutputMode,
  ScheduleAssignment,
  ScheduleRecord,
  ShiftDefinition,
  SpecialAssignment,
  SwapStepDetail,
  VacantSlotInfo,
} from '../types/schedule';
import { uid } from '../utils/dates';
import {
  getWeekSheetName,
  supportsDirectFileSavePicker,
  type ExcelExportModel,
} from '../utils/exportUtils';
import {
  applyRichFormatToRange,
  hasRichTextFormatting,
  type RichFormatAction,
} from '../utils/richText';
import {
  formatCompactShiftLabel,
  getAssignmentShiftMeta,
  getDepartmentsGroupedOrder,
  getDeptMinMax,
  getEffectiveAssignments,
  getSlotNote,
  makeStableKey,
} from '../utils/scheduler';
import { getGeneralNoteColumns } from '../utils/outputView';
import { normalizeOutputStyleConfig } from '../utils/defaults';
import { formatOvertimePlanPeriod } from '../utils/overtimeSync';
import { GeneralNoteBlock } from './GeneralNoteBlock';
import { Modal } from './Modal';
import { OutputHeaderBanner } from './OutputHeaderBanner';
import { OutputTable } from './OutputTable';
import { OvertimeOutputBlock } from './OvertimeOutputBlock';
import { RichFormatToolbar, RichText } from './RichText';

/* 1. SPECIAL ASSIGNMENT / LEAVE MODAL */
interface SpecialAssignModalProps {
  open: boolean;
  onClose: () => void;
  state: AppState;
  weekNumber: number;
  year: number;
  deptSelections: Record<string, string[]>;
  customShifts?: ShiftDefinition[];
  existingList: SpecialAssignment[];
  editingItem: SpecialAssignment | null;
  onSave: (item: SpecialAssignment) => void;
}

export const SpecialAssignModal: React.FC<SpecialAssignModalProps> = ({
  open,
  onClose,
  state,
  weekNumber,
  year,
  deptSelections,
  customShifts,
  existingList,
  editingItem,
  onSave,
}) => {
  const shiftPool = [...state.shifts, ...(customShifts || [])];
  const usedUids = new Set(existingList.filter((x) => x.id !== editingItem?.id).map((x) => x.techUid));
  const availTechs = state.technicians
    .filter((t) => t.isActive !== false && !usedUids.has(t.uid))
    .sort((a, b) => a.name.localeCompare(b.name));
  const activeDepts = getDepartmentsGroupedOrder(state, true);

  const [kind, setKind] = useState<'special' | 'leave'>('special');
  const [techUid, setTechUid] = useState('');
  const [deptId, setDeptId] = useState('');
  const [leaveReason, setLeaveReason] = useState('Cuti Tahunan');
  const [durationWeeks, setDurationWeeks] = useState(1);
  const [mode, setMode] = useState<'shift' | 'manual'>('shift');
  const [shiftId, setShiftId] = useState('');
  const [manualLabel, setManualLabel] = useState('Tugas Khusus');
  const [manualStart, setManualStart] = useState('08:00');
  const [manualEnd, setManualEnd] = useState('17:00');
  const [needReplacement, setNeedReplacement] = useState(false);
  const [replacementTechUid, setReplacementTechUid] = useState('auto');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setErr('');
    if (editingItem) {
      setKind(editingItem.kind || 'special');
      setTechUid(editingItem.techUid);
      setDeptId(editingItem.deptId || activeDepts[0]?.id || '');
      setLeaveReason(editingItem.leaveReason || 'Cuti Tahunan');
      setDurationWeeks(editingItem.durationWeeks || 1);
      setMode(editingItem.mode || 'shift');
      setShiftId(editingItem.shiftId || '');
      setManualLabel(editingItem.manualLabel || 'Tugas Khusus');
      setManualStart(editingItem.manualStart || '08:00');
      setManualEnd(editingItem.manualEnd || '17:00');
      setNeedReplacement(Boolean(editingItem.needReplacement));
      setReplacementTechUid(editingItem.replacementTechUid || 'auto');
      setNote(editingItem.note || '');
    } else {
      setKind('special');
      setTechUid(availTechs[0]?.uid || '');
      setDeptId(activeDepts[0]?.id || '');
      setLeaveReason('Cuti Tahunan');
      setDurationWeeks(1);
      setMode('shift');
      const firstDeptId = activeDepts[0]?.id || '';
      const checkedShifts = (deptSelections[firstDeptId] || []).filter((id) =>
        shiftPool.some((s) => s.id === id && s.isActive !== false)
      );
      setShiftId(checkedShifts[0] || '');
      setManualLabel('Tugas Khusus');
      setManualStart('08:00');
      setManualEnd('17:00');
      setNeedReplacement(false);
      setReplacementTechUid('auto');
      setNote('');
    }
  }, [open, editingItem]);

  const deptShifts = (deptSelections[deptId] || [])
    .map((id) => shiftPool.find((s) => s.id === id && s.isActive !== false))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));

  useEffect(() => {
    if (open && mode === 'shift' && !deptShifts.some((s) => s.id === shiftId)) {
      setShiftId(deptShifts[0]?.id || '');
    }
  }, [deptId, mode, open]);

  const replacementOptions = state.technicians
    .filter((t) => t.isActive !== false && t.uid !== techUid && !usedUids.has(t.uid))
    .sort((a, b) => (a.role === 'leader' ? -1 : b.role === 'leader' ? 1 : a.name.localeCompare(b.name)));

  const handleSubmit = () => {
    if (!techUid) {
      setErr('Pilih teknisi.');
      return;
    }
    if (kind === 'special' && !deptId) {
      setErr('Pilih bagian tujuan.');
      return;
    }
    if (kind === 'special' && mode === 'shift' && !shiftId) {
      setErr('Bagian tujuan belum punya jam kerja aktif tercentang di minggu ini.');
      return;
    }
    if (kind === 'special' && mode === 'manual' && (!manualStart || !manualEnd)) {
      setErr('Isi jam mulai dan selesai.');
      return;
    }
    onSave({
      id: editingItem?.id || uid('sa'),
      slotId: editingItem?.slotId || uid('slot'),
      kind,
      techUid,
      deptId: kind === 'special' ? deptId : '',
      leaveReason: kind === 'leave' ? leaveReason.trim() || 'Cuti / Izin' : undefined,
      mode: kind === 'leave' ? 'manual' : mode,
      shiftId: kind === 'special' && mode === 'shift' ? shiftId : '',
      manualLabel: kind === 'leave' ? leaveReason.trim() || 'Cuti' : manualLabel.trim() || 'Tugas Khusus',
      manualStart: kind === 'special' && mode === 'manual' ? manualStart : '00:00',
      manualEnd: kind === 'special' && mode === 'manual' ? manualEnd : '00:00',
      durationWeeks: Math.min(52, Math.max(1, durationWeeks)),
      startWeek: weekNumber,
      startYear: year,
      needReplacement,
      replacementTechUid: needReplacement ? replacementTechUid || 'auto' : '',
      note: note.trim(),
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingItem ? 'Edit Penugasan Khusus / Cuti' : 'Tambah Penugasan Khusus atau Cuti / Izin'}
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
            Batal
          </button>
          <button type="button" onClick={handleSubmit} className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900">
            Simpan
          </button>
        </>
      }
    >
      <div className="space-y-3.5 text-sm">
        {err && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{err}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setKind('special')}
            className={`rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
              kind === 'special' ? 'bg-white text-blue-950 shadow-sm' : 'text-slate-600'
            }`}
          >
            Penugasan Khusus (Proyek / Standby)
          </button>
          <button
            type="button"
            onClick={() => {
              setKind('leave');
              setNeedReplacement(true);
            }}
            className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
              kind === 'leave' ? 'bg-white text-blue-950 shadow-sm' : 'text-slate-600'
            }`}
          >
            Cuti / Izin / Sakit (Off Kerja)
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Teknisi</label>
            <select
              value={techUid}
              onChange={(e) => setTechUid(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              {availTechs.map((t) => (
                <option key={t.uid} value={t.uid}>
                  {t.name} ({t.role === 'leader' ? 'Leader' : t.homeBuilding} · {t.specialty})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Lama (Minggu)</label>
            <input
              type="number"
              min={1}
              max={52}
              value={durationWeeks}
              onChange={(e) => setDurationWeeks(parseInt(e.target.value, 10) || 1)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs tabular-nums"
            />
          </div>
        </div>

        {kind === 'special' ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Bagian Tujuan</label>
                <select
                  value={deptId}
                  onChange={(e) => setDeptId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  {activeDepts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.building} — {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Sumber Jam Kerja</label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as 'shift' | 'manual')}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="shift">Ikuti Jam Kerja Aktif Bagian</option>
                  <option value="manual">Tulis Jam Kerja Manual</option>
                </select>
              </div>
            </div>

            {mode === 'shift' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Jam Kerja Aktif</label>
                <select
                  value={shiftId}
                  onChange={(e) => setShiftId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  {deptShifts.length === 0 ? (
                    <option value="">-- Belum ada jam kerja dicentang pada bagian ini --</option>
                  ) : (
                    deptShifts.map((sh) => (
                      <option key={sh.id} value={sh.id}>
                        {formatCompactShiftLabel(sh)}
                      </option>
                    ))
                  )}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Label Tugas</label>
                  <input
                    type="text"
                    value={manualLabel}
                    onChange={(e) => setManualLabel(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Mulai</label>
                  <input
                    type="time"
                    value={manualStart}
                    onChange={(e) => setManualStart(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Selesai</label>
                  <input
                    type="time"
                    value={manualEnd}
                    onChange={(e) => setManualEnd(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>
            )}
          </>
        ) : (
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Alasan Cuti / Izin</label>
            <input
              type="text"
              value={leaveReason}
              onChange={(e) => setLeaveReason(e.target.value)}
              placeholder="Contoh: Cuti Tahunan / Sakit / Training Luar"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
        )}

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={needReplacement}
              onChange={(e) => setNeedReplacement(e.target.checked)}
              className="h-4 w-4 accent-blue-700"
            />
            Perlu digantikan teknisi lain pada bagian asalnya
          </label>
          {needReplacement && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Pilih Pengganti</label>
              <select
                value={replacementTechUid}
                onChange={(e) => setReplacementTechUid(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="auto">Otomatis (Cocok Prioritas, Gedung &amp; Skill / Leader)</option>
                {replacementOptions.map((t) => (
                  <option key={t.uid} value={t.uid}>
                    {t.role === 'leader' ? '[Leader Flexible] ' : ''}
                    {t.name} ({t.specialty} · {t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Catatan</label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Keterangan opsional..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
      </div>
    </Modal>
  );
};

/* 2. VACANT BACKUP CONFIRMATION MODAL */
interface VacantBackupModalProps {
  open: boolean;
  onClose: () => void;
  draft: ScheduleRecord | null;
  emptySlots: VacantSlotInfo[];
  state: AppState;
  onConfirm: (choices: { techUid: string; mode: 'backup' | 'move' }[]) => void;
}

export const VacantBackupModal: React.FC<VacantBackupModalProps> = ({
  open,
  onClose,
  draft,
  emptySlots,
  state,
  onConfirm,
}) => {
  const [selections, setSelections] = useState<{ techUid: string; mode: 'backup' | 'move' }[]>([]);

  const isDefaultFlexNonShiftOnly = (techUid: string): boolean => {
    if (!draft) return false;
    const asgs = draft.baseAssignments.filter((a) => a.techUid === techUid);
    return (
      asgs.length > 0 &&
      asgs.every(
        (a) => Boolean(a.isFlexible) && a.logicalShiftGroup === 'nonshift' && !a.isSpecial && !a.replacingForName
      )
    );
  };

  useEffect(() => {
    if (open) {
      // Pre-suggest Leader Flexible for the top critical slot if unscheduled or only on auto-default Non-Shift
      const leader = state.technicians.find(
        (t) =>
          t.isActive !== false &&
          t.role === 'leader' &&
          t.placementMode === 'flexible' &&
          !(draft?.specialAssignments || []).some((sa) => sa.techUid === t.uid) &&
          (!(draft?.baseAssignments || []).some((a) => a.techUid === t.uid) || isDefaultFlexNonShiftOnly(t.uid))
      );
      setSelections(
        emptySlots.map((sl, idx) => ({
          techUid: idx === 0 && sl.priorityTier === 'critical' && leader ? leader.uid : '',
          mode: idx === 0 && sl.priorityTier === 'critical' && leader && isDefaultFlexNonShiftOnly(leader.uid) ? 'move' : 'backup',
        }))
      );
    }
  }, [open, emptySlots]);

  if (!draft) return null;

  const spUids = new Set((draft.specialAssignments || []).map((x) => x.techUid));
  const actTechs = state.technicians
    .filter((t) => t.isActive !== false && !spUids.has(t.uid))
    .sort((a, b) => (a.role === 'leader' ? -1 : b.role === 'leader' ? 1 : a.name.localeCompare(b.name)));

  const scheduledMap: Record<string, { summary: string; hasCriticalOrigin: boolean }> = {};
  draft.baseAssignments.forEach((a) => {
    const d = state.departments.find((x) => x.id === a.deptId);
    const m = getAssignmentShiftMeta(a, state, draft);
    if (!scheduledMap[a.techUid]) {
      scheduledMap[a.techUid] = { summary: `${d?.name || '-'} (${m.label})`, hasCriticalOrigin: false };
    } else {
      scheduledMap[a.techUid].summary += `, ${d?.name || '-'} (${m.label})`;
    }
    if (d && !isDefaultFlexNonShiftOnly(a.techUid)) {
      const mm = getDeptMinMax(d, state);
      const cnt = draft.baseAssignments.filter((x) => x.deptId === d.id && x.shiftId === a.shiftId).length;
      if (mm.min > 0 && cnt <= mm.min) {
        scheduledMap[a.techUid].hasCriticalOrigin = true;
      }
    }
  });

  const moveViolations = selections
    .map((sel, i) => {
      if (!sel.techUid || sel.mode !== 'move') return null;
      if (scheduledMap[sel.techUid]?.hasCriticalOrigin) {
        const t = state.technicians.find((x) => x.uid === sel.techUid);
        return `Memindahkan penuh "${t?.name}" akan membuat bagian asalnya kekurangan teknisi di bawah Min (Slot #${i + 1}). Gunakan mode Backup (Rangkap).`;
      }
      return null;
    })
    .filter((x): x is string => Boolean(x));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Konfirmasi Kekosongan Teknisi (Min Belum Terpenuhi)"
      size="lg"
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
            Kembali Edit
          </button>
          <button
            type="button"
            onClick={() => onConfirm(selections)}
            className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
          >
            Konfirmasi &amp; Simpan Jadwal
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          Pilih teknisi pengisi (disarankan <strong>Leader Flexible</strong> atau teknisi standby/rangkap) untuk menutup slot yang masih di bawah batas minimum. Bagian dengan label <strong>Prioritas Kritis</strong> diurutkan paling atas.
        </div>

        {moveViolations.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-1">
            {moveViolations.map((w, i) => (
              <div key={i}>⚠ {w}</div>
            ))}
          </div>
        )}

        <div className="space-y-2.5">
          {emptySlots.map((sl, idx) => {
            const cur = selections[idx] || { techUid: '', mode: 'backup' };
            const selectedElsewhere = new Set(
              selections.filter((s, j) => j !== idx && s.techUid).map((s) => s.techUid)
            );
            const avail = actTechs.filter((t) => !selectedElsewhere.has(t.uid));
            const flexUnscheduled = avail.filter(
              (t) => t.placementMode === 'flexible' && (!scheduledMap[t.uid] || isDefaultFlexNonShiftOnly(t.uid))
            );
            const regUnscheduled = avail.filter((t) => t.placementMode !== 'flexible' && !scheduledMap[t.uid]);
            const alreadyScheduled = avail.filter(
              (t) => Boolean(scheduledMap[t.uid]) && !(t.placementMode === 'flexible' && isDefaultFlexNonShiftOnly(t.uid))
            );

            return (
              <div
                key={`${sl.deptId}-${sl.shiftId}`}
                className={`grid grid-cols-1 md:grid-cols-12 gap-3 items-center rounded-lg border p-3 ${
                  sl.priorityTier === 'critical' ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="md:col-span-5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    {sl.building}
                    {sl.priorityTier === 'critical' ? ' · Prioritas Kritis' : ''}
                  </div>
                  <div className="text-sm font-bold text-slate-900">{sl.deptName}</div>
                  <div className="mt-0.5 text-xs font-mono-data text-blue-800 font-semibold">
                    {sl.shiftLabel} ({sl.currentCount}/{sl.requiredMin} min)
                  </div>
                </div>
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Teknisi Pengisi</label>
                  <select
                    value={cur.techUid}
                    onChange={(e) => {
                      const val = e.target.value;
                      const next = [...selections];
                      next[idx] = {
                        ...cur,
                        techUid: val,
                        mode: val && isDefaultFlexNonShiftOnly(val) ? 'move' : cur.mode,
                      };
                      setSelections(next);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">-- Biarkan Kosong --</option>
                    {flexUnscheduled.length > 0 && (
                      <optgroup label="Leader & Teknisi Flexible (Standby)">
                        {flexUnscheduled.map((t) => (
                          <option key={t.uid} value={t.uid}>
                            {t.role === 'leader' ? '[Leader] ' : ''}
                            {t.name} ({t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {regUnscheduled.length > 0 && (
                      <optgroup label="Teknisi Reguler Belum Terjadwal">
                        {regUnscheduled.map((t) => (
                          <option key={t.uid} value={t.uid}>
                            {t.name} ({t.homeBuilding})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {alreadyScheduled.length > 0 && (
                      <optgroup label="Sudah Terjadwal (Backup / Pindah)">
                        {alreadyScheduled.map((t) => (
                          <option key={t.uid} value={t.uid}>
                            {t.name} — {scheduledMap[t.uid].summary}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Mode</label>
                  <select
                    value={cur.mode}
                    onChange={(e) => {
                      const next = [...selections];
                      next[idx] = { ...cur, mode: e.target.value as 'backup' | 'move' };
                      setSelections(next);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="backup">Backup (Rangkap)</option>
                    <option value="move">Pindah Penuh</option>
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
};

/* 3. SWAP MODAL */
interface SwapModalProps {
  open: boolean;
  onClose: () => void;
  schedule: ScheduleRecord | null;
  state: AppState;
  onConfirmSwap: (participants: string[], note: string, steps: SwapStepDetail[]) => void;
  onCancelSwap: (swapId: string) => void;
}

export const SwapModal: React.FC<SwapModalProps> = ({
  open,
  onClose,
  schedule,
  state,
  onConfirmSwap,
  onCancelSwap,
}) => {
  const [participants, setParticipants] = useState<string[]>([]);
  const [note, setNote] = useState('');

  const eff = schedule ? getEffectiveAssignments(schedule) : [];
  const techSummaryMap = new Map<string, { uid: string; name: string; loc: string; shift: string }>();
  eff.forEach((a) => {
    const t = state.technicians.find((x) => x.uid === a.techUid);
    if (!t) return;
    const d = state.departments.find((x) => x.id === a.deptId);
    const m = getAssignmentShiftMeta(a, state, schedule);
    const loc = a.isMergedBuildingSlot ? a.buildingName || '-' : d ? `${d.building} · ${d.name}` : '-';
    const cur = techSummaryMap.get(t.uid);
    if (!cur) {
      techSummaryMap.set(t.uid, { uid: t.uid, name: t.name, loc, shift: m.label });
    } else {
      if (!cur.loc.includes(loc)) cur.loc += `, ${loc}`;
      if (!cur.shift.includes(m.label)) cur.shift += `, ${m.label}`;
    }
  });
  const uniqueTechs = [...techSummaryMap.values()].sort((a, b) => a.name.localeCompare(b.name));

  useEffect(() => {
    if (open && uniqueTechs.length >= 2) {
      setParticipants([uniqueTechs[0].uid, uniqueTechs[1].uid]);
      setNote('');
    }
  }, [open, schedule?.id]);

  if (!schedule) return null;

  const steps: SwapStepDetail[] = participants.map((u, i) => {
    const nextU = participants[(i + 1) % participants.length];
    const fromT = techSummaryMap.get(u);
    const toT = techSummaryMap.get(nextU);
    return {
      techUid: u,
      techName: fromT?.name || '-',
      fromLocation: fromT?.loc || '-',
      fromShift: fromT?.shift || '-',
      toTechUid: nextU,
      toTechName: toT?.name || '-',
    };
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tukar Shift Teknisi"
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
            Tutup
          </button>
          <button
            type="button"
            disabled={participants.length < 2}
            onClick={() => {
              onConfirmSwap(participants, note.trim(), steps);
              onClose();
            }}
            className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
          >
            Proses Tukar Shift
          </button>
        </>
      }
    >
      <div className="space-y-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-700">Peserta Tukar (Berantai / Berpasangan):</span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setParticipants([...participants].reverse())}
              className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              ⇅ Balik Arah
            </button>
            <button
              type="button"
              onClick={() => {
                const next = uniqueTechs.find((t) => !participants.includes(t.uid));
                if (next) setParticipants([...participants, next.uid]);
              }}
              className="rounded-md bg-blue-800 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-900"
            >
              + Tambah Peserta
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {participants.map((u, idx) => {
            const others = new Set(participants.filter((_, j) => j !== idx));
            const curInfo = techSummaryMap.get(u);
            return (
              <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-blue-950">Teknisi #{idx + 1}</label>
                  {participants.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setParticipants(participants.filter((_, j) => j !== idx))}
                      className="rounded p-1 text-red-600 hover:bg-red-50"
                      title="Hapus"
                      aria-label="Hapus"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <select
                  value={u}
                  onChange={(e) => {
                    const next = [...participants];
                    next[idx] = e.target.value;
                    setParticipants(next);
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  {uniqueTechs
                    .filter((t) => !others.has(t.uid))
                    .map((t) => (
                      <option key={t.uid} value={t.uid}>
                        {t.name}
                      </option>
                    ))}
                </select>
                <div className="mt-1.5 text-xs text-slate-600">
                  {curInfo?.loc || '-'} · {curInfo?.shift || '-'}
                </div>
              </div>
            );
          })}
        </div>

        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs space-y-1">
          <div className="font-bold text-blue-950">Simulasi Tukar (Termasuk Slot Rangkap):</div>
          {steps.map((st, i) => {
            const toInfo = techSummaryMap.get(st.toTechUid);
            return (
              <div key={i} className="text-slate-700">
                <strong>⇄ {st.techName}</strong> menempati jadwal <strong>{st.toTechName}</strong> ({toInfo?.loc} ·{' '}
                {toInfo?.shift})
              </div>
            );
          })}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Alasan / Catatan Tukar</label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Misal: Tukar jadwal keperluan keluarga"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>

        {(schedule.swaps || []).length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-slate-200">
            <div className="text-xs font-bold text-slate-700">Tukar Shift Aktif Minggu Ini:</div>
            {schedule.swaps.map((sw) => (
              <div
                key={sw.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs"
              >
                <span>
                  {sw.participants
                    .map((id) => state.technicians.find((t) => t.uid === id)?.name || '?')
                    .join(' → ')}
                </span>
                <button
                  type="button"
                  onClick={() => onCancelSwap(sw.id)}
                  className="rounded px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  Batalkan
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
};

/* 4. MANUAL NOTES MODAL (keyed by stableKey, grouped & deduplicated per technician, multi-column Tab-enabled general note) */
interface ManualNotesModalProps {
  open: boolean;
  onClose: () => void;
  schedule: ScheduleRecord | null;
  state: AppState;
  onSaveNotes: (
    generalNote: string,
    slotNotes: Record<string, string>,
    generalNoteColumns?: string[],
    generalNotePosition?: GeneralNotePosition,
    overtimeNotes?: Record<string, string>
  ) => void;
}

interface GroupedTechEntry {
  techUid: string;
  techName: string;
  roleLabel: string;
  subtitle: string;
  assignments: EffectiveAssignment[];
  sortKey: string;
}

interface TechNoteGroup {
  groupKey: string;
  building: string;
  deptName: string;
  orderIdx: number;
  items: GroupedTechEntry[];
}

function handleEditorTabKey(
  e: React.KeyboardEvent<HTMLTextAreaElement>,
  value: string,
  setValue: (next: string) => void
) {
  if (e.key !== 'Tab') return;
  e.preventDefault();
  const el = e.currentTarget;
  const start = el.selectionStart;
  const end = el.selectionEnd;

  // Single caret Tab without Shift -> insert literal tab
  if (!e.shiftKey && start === end) {
    const next = value.slice(0, start) + '\t' + value.slice(end);
    setValue(next);
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + 1;
    });
    return;
  }

  // Multi-line selection or Shift+Tab -> indent / outdent full lines
  const effectiveEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const lineEndRaw = value.indexOf('\n', effectiveEnd);
  const lineEnd = lineEndRaw === -1 ? value.length : lineEndRaw;
  const lines = value.slice(lineStart, lineEnd).split('\n');

  let newStart = start;
  let newEnd = end;
  const updatedLines = lines.map((line, idx) => {
    if (e.shiftKey) {
      if (line.startsWith('\t')) {
        if (idx === 0) newStart = Math.max(lineStart, newStart - 1);
        newEnd = Math.max(lineStart, newEnd - 1);
        return line.slice(1);
      }
      const match = line.match(/^ {1,4}/);
      if (match) {
        const rem = match[0].length;
        if (idx === 0) newStart = Math.max(lineStart, newStart - rem);
        newEnd = Math.max(lineStart, newEnd - rem);
        return line.slice(rem);
      }
      return line;
    }
    if (idx === 0) newStart += 1;
    newEnd += 1;
    return '\t' + line;
  });

  const next = value.slice(0, lineStart) + updatedLines.join('\n') + value.slice(lineEnd);
  setValue(next);
  requestAnimationFrame(() => {
    el.selectionStart = Math.max(lineStart, newStart);
    el.selectionEnd = Math.max(lineStart, newEnd);
  });
}

export const ManualNotesModal: React.FC<ManualNotesModalProps> = ({
  open,
  onClose,
  schedule,
  state,
  onSaveNotes,
}) => {
  const [generalNote, setGeneralNote] = useState('');
  const [isMultiCol, setIsMultiCol] = useState(false);
  const [colCount, setColCount] = useState<2 | 3>(2);
  const [noteCols, setNoteCols] = useState<string[]>(['', '']);
  const [notePosition, setNotePosition] = useState<GeneralNotePosition>('bottom');
  const [techNotes, setTechNotes] = useState<Record<string, string>>({});
  const [initialTechNotes, setInitialTechNotes] = useState<Record<string, string>>({});
  const [initialNoteKeysByTech, setInitialNoteKeysByTech] = useState<Record<string, string[]>>({});
  const [activeColIdx, setActiveColIdx] = useState<number>(0);
  const [generalTab, setGeneralTab] = useState<'edit' | 'preview'>('edit');
  const [activeTechUid, setActiveTechUid] = useState<string | null>(null);
  const [overtimeNotes, setOvertimeNotes] = useState<Record<string, string>>({});
  const [activeOtAsgId, setActiveOtAsgId] = useState<string | null>(null);

  const singleNoteRef = useRef<HTMLTextAreaElement | null>(null);
  const colNoteRefs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const techInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const otInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const eff = useMemo(() => (schedule ? getEffectiveAssignments(schedule) : []), [schedule]);

  const { groups, techAssignmentsMap, totalUniqueTechs } = useMemo(() => {
    if (!schedule) {
      return { groups: [] as TechNoteGroup[], techAssignmentsMap: new Map<string, EffectiveAssignment[]>(), totalUniqueTechs: 0 };
    }
    const byTech = new Map<string, EffectiveAssignment[]>();
    eff.forEach((a) => {
      const list = byTech.get(a.techUid) || [];
      list.push(a);
      byTech.set(a.techUid, list);
    });

    const deptOrder = getDepartmentsGroupedOrder(state);
    const deptOrderIdx = new Map(deptOrder.map((d, i) => [d.id, i]));
    const bldgOrderIdx = new Map<string, number>();
    deptOrder.forEach((d) => {
      if (!bldgOrderIdx.has(d.building)) {
        bldgOrderIdx.set(d.building, bldgOrderIdx.size);
      }
    });

    const groupMap = new Map<string, TechNoteGroup>();

    byTech.forEach((asgs, techUid) => {
      const tech = state.technicians.find((x) => x.uid === techUid);
      const primary =
        asgs.find((a) => !a.isBackup && !a.isCrossBuilding) ||
        asgs.find((a) => !a.isBackup) ||
        asgs[0];
      const pDept = state.departments.find((x) => x.id === primary.deptId);
      const building = primary.isMergedBuildingSlot
        ? primary.buildingName || pDept?.building || 'Lainnya'
        : pDept?.building || primary.buildingName || 'Lainnya';
      const deptName = primary.isMergedBuildingSlot
        ? 'Semua Bagian (Gabungan)'
        : pDept?.name || 'Lainnya';
      const groupKey = `${building}::${primary.isMergedBuildingSlot ? '__MERGED__' : pDept?.id || '__OTHER__'}`;
      const orderIdx = primary.isMergedBuildingSlot
        ? (bldgOrderIdx.get(building) ?? 999) * 100
        : (bldgOrderIdx.get(building) ?? 999) * 100 + (deptOrderIdx.get(pDept?.id || '') ?? 99);

      const uniqueDepts = [
        ...new Set(
          asgs.map((a) =>
            a.isMergedBuildingSlot
              ? `${a.buildingName || building} (Gabungan)`
              : state.departments.find((d) => d.id === a.deptId)?.name || '-'
          )
        ),
      ];
      const uniqueShifts = [
        ...new Set(asgs.map((a) => getAssignmentShiftMeta(a, state, schedule).label)),
      ];
      const deptPart =
        uniqueDepts.length > 1
          ? `Rangkap: ${uniqueDepts.join(', ')}`
          : '';
      const subtitle = [deptPart, uniqueShifts.join(' / ')].filter(Boolean).join(' · ');

      const entry: GroupedTechEntry = {
        techUid,
        techName: tech?.name || '-',
        roleLabel: tech?.role === 'leader' ? 'Leader' : '',
        subtitle,
        assignments: asgs,
        sortKey: `${uniqueShifts[0] || ''}::${(tech?.name || '').toLowerCase()}`,
      };

      const existingGroup = groupMap.get(groupKey);
      if (existingGroup) {
        existingGroup.items.push(entry);
      } else {
        groupMap.set(groupKey, {
          groupKey,
          building,
          deptName,
          orderIdx,
          items: [entry],
        });
      }
    });

    const sortedGroups = [...groupMap.values()].sort((a, b) => a.orderIdx - b.orderIdx || a.deptName.localeCompare(b.deptName));
    sortedGroups.forEach((g) => g.items.sort((a, b) => a.sortKey.localeCompare(b.sortKey)));

    return {
      groups: sortedGroups,
      techAssignmentsMap: byTech,
      totalUniqueTechs: byTech.size,
    };
  }, [schedule, eff, state]);

  useEffect(() => {
    if (open && schedule) {
      const savedCols = Array.isArray(schedule.generalNoteColumns) ? schedule.generalNoteColumns : [];
      if (savedCols.length > 1) {
        const clamped: 2 | 3 = savedCols.length >= 3 ? 3 : 2;
        setIsMultiCol(true);
        setColCount(clamped);
        setNoteCols(
          clamped === 3
            ? [savedCols[0] || '', savedCols[1] || '', savedCols[2] || '']
            : [savedCols[0] || '', savedCols[1] || '']
        );
        setGeneralNote(schedule.generalNote || '');
      } else {
        setIsMultiCol(false);
        setColCount(2);
        setNoteCols([schedule.generalNote || '', '']);
        setGeneralNote(schedule.generalNote || '');
      }
      setNotePosition(schedule.generalNotePosition === 'right' ? 'right' : 'bottom');

      const initial: Record<string, string> = {};
      const initialKeys: Record<string, string[]> = {};
      techAssignmentsMap.forEach((asgs, techUid) => {
        const matchedKeys: string[] = [];
        let firstVal = '';
        asgs.forEach((a) => {
          const v = getSlotNote(schedule, a);
          if (v && v.trim().length > 0) {
            matchedKeys.push(a.stableKey);
            if (!firstVal) firstVal = v;
          }
        });
        if (firstVal) {
          initial[techUid] = firstVal;
          initialKeys[techUid] = matchedKeys;
        }
      });
      setTechNotes(initial);
      setInitialTechNotes(initial);
      setInitialNoteKeysByTech(initialKeys);
      const otInit: Record<string, string> = {};
      (schedule.overtimes || []).forEach((plan) => {
        (plan.assignments || []).forEach((asg) => {
          otInit[asg.id] = asg.note || '';
        });
      });
      setOvertimeNotes(otInit);
      setActiveColIdx(0);
      setGeneralTab('edit');
      setActiveTechUid(null);
      setActiveOtAsgId(null);
    }
  }, [open, schedule?.id]);

  const activeOvertimeTechName = useMemo(() => {
    if (!activeOtAsgId || !schedule?.overtimes) return '';
    for (const plan of schedule.overtimes) {
      const found = plan.assignments.find((a) => a.id === activeOtAsgId);
      if (found) {
        return state.technicians.find((t) => t.uid === found.techUid)?.name || '';
      }
    }
    return '';
  }, [activeOtAsgId, schedule?.overtimes, state.technicians]);

  if (!schedule) return null;

  const handleToggleMultiCol = (enable: boolean) => {
    if (enable === isMultiCol) return;
    if (enable) {
      const arr = colCount === 3 ? [generalNote, '', ''] : [generalNote, ''];
      setNoteCols(arr);
      setIsMultiCol(true);
    } else {
      const merged = noteCols.map((c) => c.replace(/\s+$/, '')).filter((c) => c.trim().length > 0).join('\n\n');
      setGeneralNote(merged);
      setIsMultiCol(false);
    }
  };

  const handleChangeColCount = (nextCount: 2 | 3) => {
    if (nextCount === colCount) return;
    if (nextCount === 3) {
      setNoteCols([noteCols[0] || '', noteCols[1] || '', '']);
    } else {
      const col2 = noteCols[1] || '';
      const col3 = noteCols[2] || '';
      const mergedCol2 =
        col3.trim().length > 0
          ? col2.trim().length > 0
            ? `${col2.replace(/\s+$/, '')}\n\n${col3.replace(/\s+$/, '')}`
            : col3
          : col2;
      setNoteCols([noteCols[0] || '', mergedCol2]);
    }
    setColCount(nextCount);
  };

  const handleSave = () => {
    const cleanedSlots: Record<string, string> = {};
    techAssignmentsMap.forEach((asgs, techUid) => {
      const nextVal = (techNotes[techUid] || '').trim();
      const origVal = (initialTechNotes[techUid] || '').trim();
      const origKeys = initialNoteKeysByTech[techUid] || [];

      if (nextVal === origVal) {
        asgs.forEach((a) => {
          const cur = getSlotNote(schedule, a);
          if (cur && cur.trim()) cleanedSlots[a.stableKey] = cur;
        });
        return;
      }

      if (!nextVal) return;

      const targetAsgs =
        origKeys.length > 0 && origKeys.length < asgs.length
          ? asgs.filter((a) => origKeys.includes(a.stableKey))
          : asgs;
      targetAsgs.forEach((a) => {
        cleanedSlots[a.stableKey] = nextVal;
      });
    });

    const cleanedOvertimeNotes: Record<string, string> = {};
    (schedule.overtimes || []).forEach((plan) => {
      (plan.assignments || []).forEach((asg) => {
        cleanedOvertimeNotes[asg.id] = (overtimeNotes[asg.id] || '').trim();
      });
    });

    if (isMultiCol) {
      const trimmedCols = noteCols.slice(0, colCount).map((c) => c.replace(/\s+$/, ''));
      const nonEmpty = trimmedCols.filter((c) => c.trim().length > 0);
      const joined = nonEmpty.join('\n\n');
      onSaveNotes(
        joined,
        cleanedSlots,
        nonEmpty.length > 1 ? trimmedCols : undefined,
        notePosition,
        cleanedOvertimeNotes
      );
    } else {
      onSaveNotes(
        generalNote.replace(/\s+$/, ''),
        cleanedSlots,
        undefined,
        notePosition,
        cleanedOvertimeNotes
      );
    }
    onClose();
  };

  const applyFormatToGeneral = (action: RichFormatAction) => {
    if (generalTab !== 'edit') setGeneralTab('edit');
    if (!isMultiCol) {
      const el = singleNoteRef.current;
      const start = el ? el.selectionStart : generalNote.length;
      const end = el ? el.selectionEnd : generalNote.length;
      const res = applyRichFormatToRange(generalNote, start, end, action);
      setGeneralNote(res.value);
      requestAnimationFrame(() => {
        if (singleNoteRef.current) {
          singleNoteRef.current.focus();
          singleNoteRef.current.selectionStart = res.nextStart;
          singleNoteRef.current.selectionEnd = res.nextEnd;
        }
      });
    } else {
      const idx = Math.min(activeColIdx, colCount - 1);
      const el = colNoteRefs.current[idx];
      const cur = noteCols[idx] || '';
      const start = el ? el.selectionStart : cur.length;
      const end = el ? el.selectionEnd : cur.length;
      const res = applyRichFormatToRange(cur, start, end, action);
      setNoteCols((prev) => {
        const next = [...prev];
        next[idx] = res.value;
        return next;
      });
      requestAnimationFrame(() => {
        const ref = colNoteRefs.current[idx];
        if (ref) {
          ref.focus();
          ref.selectionStart = res.nextStart;
          ref.selectionEnd = res.nextEnd;
        }
      });
    }
  };

  const applyFormatToTech = (action: RichFormatAction) => {
    if (activeOtAsgId) {
      const el = otInputRefs.current[activeOtAsgId];
      const cur = overtimeNotes[activeOtAsgId] || '';
      const start = el ? (el.selectionStart ?? cur.length) : cur.length;
      const end = el ? (el.selectionEnd ?? cur.length) : cur.length;
      const res = applyRichFormatToRange(cur, start, end, action);
      setOvertimeNotes((prev) => ({ ...prev, [activeOtAsgId]: res.value }));
      requestAnimationFrame(() => {
        const ref = otInputRefs.current[activeOtAsgId];
        if (ref) {
          ref.focus();
          ref.selectionStart = res.nextStart;
          ref.selectionEnd = res.nextEnd;
        }
      });
      return;
    }
    if (!activeTechUid) return;
    const el = techInputRefs.current[activeTechUid];
    const cur = techNotes[activeTechUid] || '';
    const start = el ? (el.selectionStart ?? cur.length) : cur.length;
    const end = el ? (el.selectionEnd ?? cur.length) : cur.length;
    const res = applyRichFormatToRange(cur, start, end, action);
    setTechNotes((prev) => ({ ...prev, [activeTechUid]: res.value }));
    requestAnimationFrame(() => {
      const ref = techInputRefs.current[activeTechUid];
      if (ref) {
        ref.focus();
        ref.selectionStart = res.nextStart;
        ref.selectionEnd = res.nextEnd;
      }
    });
  };

  const handleFormatShortcut = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>,
    applyFn: (action: RichFormatAction) => void
  ): boolean => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return false;
    const k = e.key.toLowerCase();
    if (k === 'b') {
      e.preventDefault();
      applyFn({ type: 'bold' });
      return true;
    }
    if (k === 'i') {
      e.preventDefault();
      applyFn({ type: 'italic' });
      return true;
    }
    if (k === 'u') {
      e.preventDefault();
      applyFn({ type: 'underline' });
      return true;
    }
    return false;
  };

  const activeTechName = activeOvertimeTechName
    ? `${activeOvertimeTechName} · Lembur`
    : activeTechUid
      ? state.technicians.find((t) => t.uid === activeTechUid)?.name || ''
      : '';
  const hasAnyGeneralPreview = !isMultiCol
    ? hasRichTextFormatting(generalNote)
    : noteCols.slice(0, colCount).some((c) => hasRichTextFormatting(c));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keterangan Manual Output"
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
            Simpan Keterangan
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Catatan Tambahan Umum */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <label className="block text-xs font-bold text-slate-800">
                Catatan Tambahan Umum (
                {notePosition === 'right'
                  ? 'Sisi Kanan Tabel — kolom menjadi baris'
                  : 'Di Bawah Tabel'}
                , Excel &amp; PNG)
              </label>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Tekan <kbd className="rounded border border-slate-300 bg-slate-100 px-1 py-0.5 font-mono text-[10px]">Tab</kbd> untuk indentasi sejajar ·{' '}
                <kbd className="rounded border border-slate-300 bg-slate-100 px-1 py-0.5 font-mono text-[10px]">Shift+Tab</kbd> untuk mengurangi indentasi.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-300 bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setNotePosition('bottom')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    notePosition === 'bottom' ? 'bg-white text-blue-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Tampilkan catatan di bawah tabel jadwal (multi-kolom ke samping)"
                >
                  Bawah Tabel
                </button>
                <button
                  type="button"
                  onClick={() => setNotePosition('right')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    notePosition === 'right' ? 'bg-white text-blue-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Tampilkan catatan di sisi kanan tabel (kolom otomatis menjadi baris)"
                >
                  Sisi Kanan
                </button>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={isMultiCol}
                  onChange={(e) => handleToggleMultiCol(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-800"
                />
                <Columns2 className="h-3.5 w-3.5 text-blue-800" />
                <span>Multi-Kolom</span>
              </label>
              {isMultiCol && (
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                  {([2, 3] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => handleChangeColCount(cnt)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        colCount === cnt ? 'bg-white text-blue-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {cnt} Kolom
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <RichFormatToolbar
              onApply={applyFormatToGeneral}
              label={isMultiCol ? `Format Kolom ${activeColIdx + 1}:` : 'Format:'}
            />
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
              <button
                type="button"
                onClick={() => setGeneralTab('edit')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  generalTab === 'edit' ? 'bg-white text-blue-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => setGeneralTab('preview')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  generalTab === 'preview' ? 'bg-white text-blue-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Preview
              </button>
            </div>
          </div>

          {generalTab === 'preview' ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 min-h-[160px]">
              <div className="font-bold text-blue-950 text-xs mb-1.5">Catatan Tambahan:</div>
              {!isMultiCol ? (
                generalNote.trim() ? (
                  <div className="whitespace-pre-wrap break-words font-mono-data text-[11.5px] leading-relaxed text-slate-800">
                    <RichText text={generalNote.replace(/\s+$/, '')} tabSize={4} />
                  </div>
                ) : (
                  <div className="text-xs italic text-slate-400">Belum ada catatan umum.</div>
                )
              ) : notePosition === 'right' ? (
                <div className="flex flex-col gap-2.5 max-w-[260px] rounded-md border border-slate-200 bg-white p-2.5">
                  {Array.from({ length: colCount }).map((_, idx) => (
                    <div
                      key={idx}
                      className={`whitespace-pre-wrap break-words font-mono-data text-[11px] leading-relaxed text-slate-800 ${
                        idx > 0 ? 'border-t border-slate-200 pt-2.5' : ''
                      }`}
                    >
                      {(noteCols[idx] || '').trim() ? (
                        <RichText text={(noteCols[idx] || '').replace(/\s+$/, '')} tabSize={4} />
                      ) : (
                        <span className="italic text-slate-400">(Baris {idx + 1} kosong)</span>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className={`grid grid-cols-1 gap-3 sm:gap-0 ${colCount === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                  {Array.from({ length: colCount }).map((_, idx) => (
                    <div
                      key={idx}
                      className={`whitespace-pre-wrap break-words font-mono-data text-[11.5px] leading-relaxed text-slate-800 ${
                        idx > 0 ? 'sm:border-l sm:border-slate-200 sm:pl-4 pt-2 sm:pt-0 border-t border-slate-200 sm:border-t-0' : ''
                      } ${idx < colCount - 1 ? 'sm:pr-4' : ''}`}
                    >
                      {(noteCols[idx] || '').trim() ? (
                        <RichText text={(noteCols[idx] || '').replace(/\s+$/, '')} tabSize={4} />
                      ) : (
                        <span className="italic text-slate-400">(Kolom {idx + 1} kosong)</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : !isMultiCol ? (
            <>
              <textarea
                ref={singleNoteRef}
                rows={9}
                value={generalNote}
                onChange={(e) => setGeneralNote(e.target.value)}
                onKeyDown={(e) => {
                  if (handleFormatShortcut(e, applyFormatToGeneral)) return;
                  handleEditorTabKey(e, generalNote, setGeneralNote);
                }}
                placeholder="Contoh:&#10;- Shift 1&#9;: Harap koordinasi sebelum serah terima&#10;- Note&#9;: Jadwal dapat berubah sewaktu-waktu"
                className="w-full min-h-[210px] resize-y rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono-data tab-4 text-[12px] leading-relaxed text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
              {hasAnyGeneralPreview && (
                <div className="rounded-md border border-blue-100 bg-blue-50/40 px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-blue-800 mb-1">Preview Hasil Format</div>
                  <div className="whitespace-pre-wrap break-words font-mono-data text-[11.5px] leading-relaxed text-slate-800">
                    <RichText text={generalNote.replace(/\s+$/, '')} tabSize={4} />
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className={`grid grid-cols-1 gap-3 ${colCount === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
                {Array.from({ length: colCount }).map((_, idx) => (
                  <div key={idx} className="space-y-1">
                    <div className={`text-[11px] font-bold ${activeColIdx === idx ? 'text-blue-800' : 'text-slate-600'}`}>
                      Kolom {idx + 1}
                      {idx === 0 ? ' (Kiri)' : idx === colCount - 1 ? ' (Kanan)' : ' (Tengah)'}
                    </div>
                    <textarea
                      ref={(el) => {
                        colNoteRefs.current[idx] = el;
                      }}
                      rows={8}
                      value={noteCols[idx] || ''}
                      onFocus={() => setActiveColIdx(idx)}
                      onChange={(e) => {
                        const next = [...noteCols];
                        next[idx] = e.target.value;
                        setNoteCols(next);
                      }}
                      onKeyDown={(e) => {
                        if (handleFormatShortcut(e, applyFormatToGeneral)) return;
                        handleEditorTabKey(e, noteCols[idx] || '', (val) => {
                          const next = [...noteCols];
                          next[idx] = val;
                          setNoteCols(next);
                        });
                      }}
                      placeholder={`Isi catatan kolom ${idx + 1}...`}
                      className={`w-full min-h-[190px] resize-y rounded-lg border bg-white px-3 py-2 font-mono-data tab-4 text-[11.5px] leading-relaxed text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100 ${
                        activeColIdx === idx ? 'border-blue-400' : 'border-slate-300'
                      }`}
                    />
                  </div>
                ))}
              </div>
              {hasAnyGeneralPreview && (
                <div className="rounded-md border border-blue-100 bg-blue-50/40 px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-blue-800 mb-1">Preview Hasil Format</div>
                  <div className={`grid grid-cols-1 gap-3 sm:gap-0 ${colCount === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                    {Array.from({ length: colCount }).map((_, idx) => (
                      <div
                        key={idx}
                        className={`whitespace-pre-wrap break-words font-mono-data text-[11.5px] leading-relaxed text-slate-800 ${
                          idx > 0 ? 'sm:border-l sm:border-blue-100 sm:pl-3' : ''
                        } ${idx < colCount - 1 ? 'sm:pr-3' : ''}`}
                      >
                        <RichText text={(noteCols[idx] || '').replace(/\s+$/, '')} tabSize={4} />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Keterangan per Teknisi (1x per teknisi, dikelompokkan per Gedung & Bagian) */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-bold text-slate-800">
              Keterangan per Teknisi
            </label>
            <span className="text-[11px] text-slate-500">
              {totalUniqueTechs} teknisi unik · {groups.length} bagian
            </span>
          </div>
          <RichFormatToolbar
            compact
            disabled={!activeTechUid && !activeOtAsgId}
            onApply={applyFormatToTech}
            label={activeTechName ? `Format (${activeTechName}):` : 'Klik kolom teknisi untuk format:'}
          />
          <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            {groups.length === 0 ? (
              <div className="py-4 text-center text-xs italic text-slate-500">
                Belum ada teknisi terjadwal pada minggu ini.
              </div>
            ) : (
              groups.map((grp) => (
                <div key={grp.groupKey} className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <div className="flex items-center justify-between bg-slate-100 border-b border-slate-200 px-3 py-1.5">
                    <div className="text-[11.5px] font-bold text-blue-950">
                      {grp.building} <span className="text-slate-400 font-normal">·</span> {grp.deptName}
                    </div>
                    <span className="text-[10.5px] font-semibold text-slate-600 whitespace-nowrap">
                      {grp.items.length} teknisi
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {grp.items.map((item) => {
                      const val = techNotes[item.techUid] || '';
                      const isFormatted = hasRichTextFormatting(val);
                      return (
                        <div
                          key={item.techUid}
                          className={`grid grid-cols-1 sm:grid-cols-12 gap-2 items-start px-3 py-2 ${
                            activeTechUid === item.techUid && !activeOtAsgId ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <div className="sm:col-span-5 pt-0.5">
                            <div className="text-xs font-bold text-slate-900">
                              {item.techName}
                              {item.roleLabel && (
                                <span className="ml-1.5 text-[10px] font-semibold text-amber-800">
                                  ({item.roleLabel})
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">{item.subtitle}</div>
                            {(() => {
                              const origKeys = initialNoteKeysByTech[item.techUid] || [];
                              if (origKeys.length > 0 && origKeys.length < item.assignments.length) {
                                const scopedLabels = item.assignments
                                  .filter((a) => origKeys.includes(a.stableKey))
                                  .map((a) => {
                                    const dName = state.departments.find((d) => d.id === a.deptId)?.name || '-';
                                    const sLbl = getAssignmentShiftMeta(a, state, schedule).label;
                                    return `${dName} (${sLbl})`;
                                  });
                                return (
                                  <div className="mt-0.5 text-[10px] font-semibold text-amber-800">
                                    Catatan khusus slot: {scopedLabels.join(', ')}
                                  </div>
                                );
                              }
                              return null;
                            })()}
                          </div>
                          <div className="sm:col-span-7 space-y-1">
                            <input
                              ref={(el) => {
                                techInputRefs.current[item.techUid] = el;
                              }}
                              type="text"
                              value={val}
                              onFocus={() => {
                                setActiveOtAsgId(null);
                                setActiveTechUid(item.techUid);
                              }}
                              onChange={(e) => setTechNotes({ ...techNotes, [item.techUid]: e.target.value })}
                              onKeyDown={(e) => handleFormatShortcut(e, applyFormatToTech)}
                              placeholder="Keterangan manual..."
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
                            />
                            {isFormatted && (
                              <div className="text-[11px] text-slate-700 px-1">
                                <span className="text-[10px] font-semibold text-slate-400 mr-1">Preview:</span>
                                <RichText text={val} tabSize={4} />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Keterangan Teknisi Lembur (muncul apabila ada jadwal lembur aktif minggu ini) */}
        {Array.isArray(schedule.overtimes) && schedule.overtimes.length > 0 && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-bold text-amber-950">
                Keterangan Teknisi Lembur (Minggu Ini)
              </label>
              <span className="text-[11px] text-amber-800 font-semibold">
                {schedule.overtimes.length} hari lembur ·{' '}
                {schedule.overtimes.reduce((s, p) => s + (p.assignments?.length || 0), 0)} penugasan
              </span>
            </div>
            <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/45 p-3">
              {schedule.overtimes.map((plan) => (
                <div key={plan.id} className="rounded-lg border border-amber-200 bg-white overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-100/75 border-b border-amber-200 px-3 py-1.5">
                    <div className="text-[11.5px] font-bold text-amber-950">
                      Lembur {plan.dayType} <span className="text-amber-700 font-normal">·</span>{' '}
                      <span className="font-mono-data">{formatOvertimePlanPeriod(plan)}</span>
                    </div>
                    <span className="text-[10.5px] font-semibold text-amber-900">
                      {plan.assignments.length} personel
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {plan.assignments.map((asg) => {
                      const t = state.technicians.find((x) => x.uid === asg.techUid);
                      const val = overtimeNotes[asg.id] || '';
                      const isFormatted = hasRichTextFormatting(val);
                      const areaLabel = asg.isMergedBuildingSlot
                        ? `${asg.buildingName} (Gabungan)`
                        : `${asg.buildingName} · ${asg.deptLabel}`;
                      return (
                        <div
                          key={asg.id}
                          className={`grid grid-cols-1 sm:grid-cols-12 gap-2 items-start px-3 py-2 ${
                            activeOtAsgId === asg.id ? 'bg-amber-50/60' : ''
                          }`}
                        >
                          <div className="sm:col-span-5 pt-0.5">
                            <div className="text-xs font-bold text-slate-900">{t?.name || '-'}</div>
                            <div className="text-[11px] text-slate-500">
                              {areaLabel} · <span className="font-mono-data">{asg.shiftLabel}</span>
                            </div>
                          </div>
                          <div className="sm:col-span-7 space-y-1">
                            <input
                              ref={(el) => {
                                otInputRefs.current[asg.id] = el;
                              }}
                              type="text"
                              value={val}
                              onFocus={() => {
                                setActiveTechUid(null);
                                setActiveOtAsgId(asg.id);
                              }}
                              onChange={(e) =>
                                setOvertimeNotes((prev) => ({ ...prev, [asg.id]: e.target.value }))
                              }
                              onKeyDown={(e) => handleFormatShortcut(e, applyFormatToTech)}
                              placeholder="Catatan / keterangan lembur teknisi..."
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-100"
                            />
                            {isFormatted && (
                              <div className="text-[11px] text-slate-700 px-1">
                                <span className="text-[10px] font-semibold text-slate-400 mr-1">Preview:</span>
                                <RichText text={val} tabSize={4} />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

/* 5. QUICK CELL EDIT MODAL (Edit Cepat Sel Langsung dari Output) */
interface QuickSlotEditModalProps {
  open: boolean;
  onClose: () => void;
  target: {
    deptId: string;
    deptIds?: string[];
    shiftId: string;
    deptLabel: string;
    shiftLabel: string;
    isMergedBuildingSlot?: boolean;
    buildingName?: string;
  } | null;
  schedule: ScheduleRecord | null;
  state: AppState;
  onUpdateSchedule: (updated: ScheduleRecord) => void;
}

export const QuickSlotEditModal: React.FC<QuickSlotEditModalProps> = ({
  open,
  onClose,
  target,
  schedule,
  state,
  onUpdateSchedule,
}) => {
  const [addTechUid, setAddTechUid] = useState('');
  const [addMode, setAddMode] = useState<'backup' | 'normal'>('backup');

  useEffect(() => {
    if (open) {
      const leader = state.technicians.find((t) => t.isActive !== false && t.role === 'leader');
      setAddTechUid(leader?.uid || state.technicians.find((t) => t.isActive !== false)?.uid || '');
      setAddMode('backup');
    }
  }, [open, target?.deptId, target?.shiftId]);

  if (!target || !schedule) return null;

  const targetDeptIds =
    target.deptIds && target.deptIds.length > 0 ? target.deptIds : [target.deptId];
  const deptIdSet = new Set(targetDeptIds);

  const slotAsgs = schedule.baseAssignments.filter((a) => {
    if (a.shiftId !== target.shiftId) return false;
    if (target.isMergedBuildingSlot && target.buildingName) {
      return (a.isMergedBuildingSlot && a.buildingName === target.buildingName) || deptIdSet.has(a.deptId);
    }
    return deptIdSet.has(a.deptId);
  });

  // Group assignments per technician so multi-dept merged runs display cleanly as 1 row per tech
  const groupedSlotTechs: Array<{
    techUid: string;
    slotIds: string[];
    isBackup: boolean;
    isFixed: boolean;
  }> = [];
  slotAsgs.forEach((a) => {
    const existing = groupedSlotTechs.find((g) => g.techUid === a.techUid);
    if (existing) {
      existing.slotIds.push(a.slotId);
      if (a.isBackup) existing.isBackup = true;
      if (a.isFixed) existing.isFixed = true;
    } else {
      groupedSlotTechs.push({
        techUid: a.techUid,
        slotIds: [a.slotId],
        isBackup: Boolean(a.isBackup),
        isFixed: Boolean(a.isFixed),
      });
    }
  });

  const handleRemoveTech = (slotIds: string[]) => {
    const removeSet = new Set(slotIds);
    const next: ScheduleRecord = {
      ...schedule,
      baseAssignments: schedule.baseAssignments.filter((a) => !removeSet.has(a.slotId)),
    };
    onUpdateSchedule(next);
  };

  const handleAdd = () => {
    if (!addTechUid) return;
    if (groupedSlotTechs.some((g) => g.techUid === addTechUid)) return;
    const tObj = state.technicians.find((t) => t.uid === addTechUid);

    if (target.isMergedBuildingSlot) {
      const dept = state.departments.find((d) => d.id === target.deptId);
      const buildingName = target.buildingName || dept?.building || '';
      const newAsg: ScheduleAssignment = {
        slotId: uid('slot'),
        stableKey: makeStableKey(target.deptId, target.shiftId, addTechUid),
        deptId: target.deptId,
        shiftId: target.shiftId,
        techUid: addTechUid,
        isBackup: addMode === 'backup',
        backupMode: addMode === 'backup' ? 'backup' : undefined,
        isFlexible: tObj?.placementMode === 'flexible',
        isMergedBuildingSlot: true,
        buildingName,
        isCrossBuilding: Boolean(
          tObj?.homeBuilding && tObj.homeBuilding !== 'ALL' && buildingName && tObj.homeBuilding !== buildingName
        ),
      };
      onUpdateSchedule({
        ...schedule,
        baseAssignments: [...schedule.baseAssignments, newAsg],
      });
      return;
    }

    // For multi-dept merged cells, insert for each covered department (active on this shift, or primary)
    const activeCoveredDepts = targetDeptIds.filter((did) =>
      (schedule.deptSelections?.[did] || []).includes(target.shiftId)
    );
    const deptsToAssign = activeCoveredDepts.length > 0 ? activeCoveredDepts : [target.deptId];
    const newAssignments: ScheduleAssignment[] = deptsToAssign.map((did) => {
      const dept = state.departments.find((d) => d.id === did);
      return {
        slotId: uid('slot'),
        stableKey: makeStableKey(did, target.shiftId, addTechUid),
        deptId: did,
        shiftId: target.shiftId,
        techUid: addTechUid,
        isBackup: addMode === 'backup',
        backupMode: addMode === 'backup' ? 'backup' : undefined,
        isFlexible: tObj?.placementMode === 'flexible',
        isRangkap: deptsToAssign.length > 1 ? true : undefined,
        buildingName: dept?.building || target.buildingName,
        isCrossBuilding: Boolean(
          tObj?.homeBuilding && tObj.homeBuilding !== 'ALL' && dept && tObj.homeBuilding !== dept.building
        ),
      };
    });
    onUpdateSchedule({
      ...schedule,
      baseAssignments: [...schedule.baseAssignments, ...newAssignments],
    });
  };

  return (
    <Modal open={open} onClose={onClose} title={`Edit Cepat: ${target.deptLabel}`} size="sm">
      <div className="space-y-4 text-xs">
        <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 font-semibold text-blue-950 font-mono-data">
          {target.shiftLabel}
        </div>

        <div className="space-y-1.5">
          <div className="font-bold text-slate-700">Teknisi Terdaftar pada Sel Ini:</div>
          {groupedSlotTechs.length === 0 ? (
            <div className="italic text-slate-500">Belum ada teknisi di slot ini.</div>
          ) : (
            groupedSlotTechs.map((g) => {
              const t = state.technicians.find((x) => x.uid === g.techUid);
              return (
                <div key={g.techUid} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2">
                  <span className="font-bold text-slate-900">
                    {t?.name || '-'} {g.isBackup ? '(Backup)' : ''} {g.isFixed ? '(Fix)' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveTech(g.slotIds)}
                    className="rounded p-1 text-red-600 hover:bg-red-50"
                    title="Hapus"
                    aria-label="Hapus"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="border-t border-slate-200 pt-3 space-y-2">
          <div className="font-bold text-slate-700">Tambah / Sisipkan Teknisi ke Sel Ini:</div>
          <div className="grid grid-cols-1 gap-2">
            <select
              value={addTechUid}
              onChange={(e) => setAddTechUid(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            >
              {state.technicians
                .filter((t) => t.isActive !== false && !groupedSlotTechs.some((g) => g.techUid === t.uid))
                .map((t) => (
                  <option key={t.uid} value={t.uid}>
                    {t.role === 'leader' ? '[Leader] ' : ''}
                    {t.name} ({t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding})
                  </option>
                ))}
            </select>
            <div className="flex gap-2">
              <select
                value={addMode}
                onChange={(e) => setAddMode(e.target.value as 'backup' | 'normal')}
                className="flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              >
                <option value="backup">Tandai sebagai Backup</option>
                <option value="normal">Penempatan Reguler</option>
              </select>
              <button
                type="button"
                onClick={handleAdd}
                className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
              >
                + Tambahkan
              </button>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

/* 6. EXPORT PREVIEW MODAL */
export type PngExportScope = 'both' | 'main' | 'overtime';

export interface ExcelExportActionConfig {
  model: ExcelExportModel;
  targetYear: number;
  includeSummarySheet: boolean;
  syncMissingWeeksOfYear: boolean;
  existingFile?: File;
}

interface ExportPreviewModalProps {
  open: boolean;
  onClose: () => void;
  type: 'excel' | 'image';
  schedule: ScheduleRecord | null;
  state: AppState;
  outputMode: OutputMode;
  displayOptions?: import('../types/schedule').OutputDisplayOptions;
  isCompact?: boolean;
  onToggleCompact?: () => void;
  onChangeMode: (m: OutputMode) => void;
  onDownload: (
    excelConfig?: ExcelExportActionConfig,
    pngScope?: PngExportScope
  ) => Promise<boolean | void> | void;
}

export const ExportPreviewModal: React.FC<ExportPreviewModalProps> = ({
  open,
  onClose,
  type,
  schedule,
  state,
  outputMode,
  displayOptions,
  isCompact = false,
  onToggleCompact,
  onChangeMode,
  onDownload,
}) => {
  const [excelModel, setExcelModel] = useState<ExcelExportModel>('single_week');
  const [includeSummarySheet, setIncludeSummarySheet] = useState(true);
  const [syncMissingWeeksOfYear, setSyncMissingWeeksOfYear] = useState(false);
  const [pngScope, setPngScope] = useState<PngExportScope>('both');
  const [isExporting, setIsExporting] = useState(false);
  const existingFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setIsExporting(false);
      setPngScope('both');
    }
  }, [open, type]);

  if (!schedule) return null;

  const hasOvertimes = Boolean(schedule.overtimes && schedule.overtimes.length > 0);
  const effectivePngScope: PngExportScope = type === 'image' && hasOvertimes ? pngScope : hasOvertimes ? 'both' : 'main';

  const targetYear = schedule.year;
  const yearWeekSet = new Set<number>([schedule.weekNumber]);
  state.history.forEach((h) => {
    if (h.year === targetYear) yearWeekSet.add(h.weekNumber);
  });
  const yearWeeksCount = yearWeekSet.size;
  const activeSheetName = getWeekSheetName(schedule.weekNumber, targetYear);
  const directSaveSupported = supportsDirectFileSavePicker();

  const fileName =
    type === 'image'
      ? effectivePngScope === 'overtime'
        ? `Jadwal_Lembur_W${schedule.weekNumber}_${targetYear}.png`
        : effectivePngScope === 'both'
          ? `Jadwal_Shift_Lembur_W${schedule.weekNumber}_${targetYear}.png`
          : `Jadwal_Shift_W${schedule.weekNumber}_${targetYear}.png`
      : excelModel === 'single_week'
        ? `Jadwal_Shift_W${schedule.weekNumber}_${targetYear}.xlsx`
        : excelModel === 'yearly_new'
          ? `Arsip_Jadwal_Shift_${targetYear}.xlsx`
          : `Update file .xlsx tahun ${targetYear} (tambah/perbarui sheet ${activeSheetName})`;

  const executeExcelAction = async (cfg: ExcelExportActionConfig) => {
    setIsExporting(true);
    try {
      const result = await onDownload(cfg);
      if (result !== false) {
        onClose();
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handlePrimaryDownload = () => {
    if (type === 'image') {
      onClose();
      void onDownload(undefined, effectivePngScope);
      return;
    }

    if (excelModel === 'yearly_update') {
      if (directSaveSupported) {
        void executeExcelAction({
          model: 'yearly_update',
          targetYear,
          includeSummarySheet,
          syncMissingWeeksOfYear,
        });
      } else {
        existingFileInputRef.current?.click();
      }
      return;
    }

    void executeExcelAction({
      model: excelModel,
      targetYear,
      includeSummarySheet,
      syncMissingWeeksOfYear,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={type === 'excel' ? 'Preview Export Excel (.xlsx)' : 'Preview Simpan Gambar (.png)'}
      size="xl"
      footer={
        <>
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            Tutup
          </button>
          {type === 'excel' && excelModel === 'yearly_update' && directSaveSupported && (
            <button
              type="button"
              disabled={isExporting}
              onClick={() => existingFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              title="Pilih file .xlsx via upload standar dan unduh file hasil penggabungan"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload &amp; Unduh Salinan</span>
            </button>
          )}
          <button
            type="button"
            disabled={isExporting}
            onClick={handlePrimaryDownload}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            {type === 'excel' && excelModel === 'yearly_update' ? (
              <>
                <FolderSync className="h-3.5 w-3.5" />
                <span>
                  {isExporting
                    ? 'Memproses...'
                    : directSaveSupported
                      ? 'Pilih & Update File .xlsx...'
                      : 'Pilih File .xlsx untuk Diupdate...'}
                </span>
              </>
            ) : type === 'excel' && excelModel === 'yearly_new' ? (
              <>
                <Layers className="h-3.5 w-3.5" />
                <span>{isExporting ? 'Menyusun...' : `Download Arsip ${targetYear} (.xlsx)`}</span>
              </>
            ) : (
              <span>{isExporting ? 'Memproses...' : `Download ${type === 'excel' ? '.xlsx' : '.png'}`}</span>
            )}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <input
          ref={existingFileInputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            void executeExcelAction({
              model: 'yearly_update',
              targetYear,
              includeSummarySheet,
              syncMissingWeeksOfYear,
              existingFile: file,
            });
          }}
        />

        {type === 'excel' && (
          <div className="rounded-lg border border-blue-200/80 bg-blue-50/50 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-blue-950 flex items-center gap-1.5">
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                Pilih Model Ekspor Excel
              </span>
              <span className="text-[11px] text-slate-600">
                Lebar kolom &amp; tinggi baris Excel disesuaikan otomatis agar rapi.
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setExcelModel('single_week')}
                className={`text-left rounded-lg border p-2.5 transition-all ${
                  excelModel === 'single_week'
                    ? 'border-blue-700 bg-white ring-2 ring-blue-100 shadow-xs'
                    : 'border-slate-200 bg-white/75 hover:bg-white'
                }`}
              >
                <div className="text-xs font-bold text-slate-900">Model 1 · Minggu Ini Saja</div>
                <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                  1 file khusus W#{schedule.weekNumber}/{targetYear} (+ log pergeseran &amp; tukar shift).
                </div>
              </button>

              <button
                type="button"
                onClick={() => setExcelModel('yearly_new')}
                className={`text-left rounded-lg border p-2.5 transition-all ${
                  excelModel === 'yearly_new'
                    ? 'border-blue-700 bg-white ring-2 ring-blue-100 shadow-xs'
                    : 'border-slate-200 bg-white/75 hover:bg-white'
                }`}
              >
                <div className="text-xs font-bold text-slate-900">Model 2A · Arsip Baru {targetYear}</div>
                <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                  Buat 1 file berisi {yearWeeksCount} sheet minggu tahun {targetYear} (terbaru di paling depan).
                </div>
              </button>

              <button
                type="button"
                onClick={() => setExcelModel('yearly_update')}
                className={`text-left rounded-lg border p-2.5 transition-all ${
                  excelModel === 'yearly_update'
                    ? 'border-blue-700 bg-white ring-2 ring-blue-100 shadow-xs'
                    : 'border-slate-200 bg-white/75 hover:bg-white'
                }`}
              >
                <div className="text-xs font-bold text-slate-900">Model 2B · Update File Ada</div>
                <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                  Sisipkan/update sheet {activeSheetName} di depan file .xlsx tahunan yang sudah ada.
                </div>
              </button>
            </div>

            {excelModel !== 'single_week' && (
              <div className="rounded-md border border-slate-200 bg-white px-3 py-2 space-y-1.5 text-[11.5px] text-slate-700">
                <label className="flex items-center gap-2 cursor-pointer font-semibold">
                  <input
                    type="checkbox"
                    checked={includeSummarySheet}
                    onChange={(e) => setIncludeSummarySheet(e.target.checked)}
                    className="h-3.5 w-3.5 accent-blue-700 shrink-0"
                  />
                  <span>Sertakan / perbarui sheet &ldquo;Ringkasan {targetYear}&rdquo;</span>
                </label>

                {excelModel === 'yearly_update' && (
                  <>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={syncMissingWeeksOfYear}
                        onChange={(e) => setSyncMissingWeeksOfYear(e.target.checked)}
                        className="h-3.5 w-3.5 accent-blue-700 shrink-0"
                      />
                      <span>
                        Sekaligus tambahkan minggu lain di tahun {targetYear} dari riwayat yang belum ada di file
                      </span>
                    </label>
                    <p className="text-[11px] text-slate-500 leading-snug pt-0.5">
                      Sheet lama dan sheet tambahan manual di file Anda tetap dijaga utuh; sheet minggu terbaru
                      selalu ditempatkan pada tab paling depan.
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {type === 'image' && hasOvertimes && (
          <div className="rounded-lg border border-amber-200/90 bg-amber-50/55 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <div className="text-xs font-extrabold text-amber-950">Pilih Bagian yang Diekspor ke PNG</div>
              <div className="text-[11px] text-amber-900">
                Minggu ini memiliki jadwal lembur aktif. Pilih konten yang ingin disimpan sebagai gambar.
              </div>
            </div>
            <div className="inline-flex flex-wrap rounded-lg border border-amber-300 bg-white p-1 gap-1">
              {(
                [
                  { id: 'both', label: 'Jadwal Utama & Lembur' },
                  { id: 'main', label: 'Jadwal Utama Saja' },
                  { id: 'overtime', label: 'Jadwal Lembur Saja' },
                ] as { id: PngExportScope; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPngScope(opt.id)}
                  className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    pngScope === opt.id
                      ? 'bg-blue-800 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
          <span className="text-xs font-mono-data text-slate-500 break-all">File: {fileName}</span>
          {effectivePngScope !== 'overtime' && (
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {onToggleCompact && (
                <button
                  type="button"
                  onClick={onToggleCompact}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    isCompact
                      ? 'border-blue-700 bg-blue-800 text-white hover:bg-blue-900'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                  title={
                    isCompact
                      ? 'Mode Compact aktif: hanya Gedung, Jam Kerja, Teknisi (kecuali bagian Independen). Klik untuk Standar.'
                      : 'Mode Standar aktif. Klik untuk ubah ke tampilan Compact.'
                  }
                >
                  <RefreshCw className={`h-3.5 w-3.5 transition-transform duration-200 ${isCompact ? 'rotate-180' : ''}`} />
                  <span>{isCompact ? 'Compact' : 'Standar'}</span>
                </button>
              )}
              <div className="grid grid-cols-3 sm:inline-flex w-full sm:w-auto rounded-lg bg-slate-100 p-1">
                {(['matrix', 'dept', 'shift'] as OutputMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeMode(m)}
                    className={`rounded-md px-2 sm:px-3 py-1 text-[11px] sm:text-xs font-semibold truncate ${
                      outputMode === m ? 'bg-white text-blue-950 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {m === 'matrix' ? 'Matriks' : m === 'dept' ? 'Per Bagian' : 'Per Jam Kerja'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {(() => {
          const previewStyleCfg = normalizeOutputStyleConfig(state.outputStyleConfig);
          const isFitContainer = previewStyleCfg.tableFitMode === 'fit_container';
          const hasNotes = getGeneralNoteColumns(schedule).length > 0;
          const isNoteRight = hasNotes && schedule.generalNotePosition === 'right';
          const showMainBlock = type === 'excel' || effectivePngScope !== 'overtime';
          const showOvertimeBlock = hasOvertimes && (type === 'excel' || effectivePngScope !== 'main');

          return (
            <div className="w-full rounded-lg border border-slate-200 bg-white p-2.5 sm:p-4">
              <OutputHeaderBanner
                schedule={schedule}
                state={state}
                fallbackWeek={schedule.weekNumber}
                fallbackYear={schedule.year}
                titleClassName="text-sm sm:text-base font-extrabold text-blue-950"
                borderClassName="border-b-2 border-blue-950 pb-3 mb-3"
                scopeBadge={
                  type === 'image' && effectivePngScope === 'overtime'
                    ? 'KHUSUS JADWAL LEMBUR'
                    : undefined
                }
              />
              <div className={isFitContainer && showMainBlock ? 'w-fit max-w-full mx-auto' : 'w-full'}>
                {showMainBlock && (
                  <>
                    {isNoteRight ? (
                      <div className="flex flex-col md:flex-row items-stretch justify-center gap-3">
                        <div className={isFitContainer ? 'min-w-0 max-w-full' : 'flex-1 min-w-0'}>
                          <OutputTable
                            schedule={schedule}
                            state={state}
                            outputMode={outputMode}
                            displayOptions={displayOptions}
                            isCompact={isCompact}
                          />
                        </div>
                        <GeneralNoteBlock schedule={schedule} position="right" />
                      </div>
                    ) : (
                      <OutputTable
                        schedule={schedule}
                        state={state}
                        outputMode={outputMode}
                        displayOptions={displayOptions}
                        isCompact={isCompact}
                      />
                    )}
                    {type === 'image' && schedule.swaps.length > 0 && (
                      <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                        <div className="font-bold mb-1">Keterangan Tukar Shift (⇄):</div>
                        <ul className="list-disc pl-5 space-y-0.5">
                          {schedule.swaps.map((sw) => (
                            <li key={sw.id}>
                              <strong>
                                {sw.participants
                                  .map((id) => `⇄ ${state.technicians.find((t) => t.uid === id)?.name || '-'}`)
                                  .join(' → ')}
                              </strong>
                              {sw.note ? ` — ${sw.note}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {!isNoteRight && <GeneralNoteBlock schedule={schedule} position="bottom" />}
                  </>
                )}

                {showOvertimeBlock && (
                  <OvertimeOutputBlock schedule={schedule} state={state} canEdit={false} />
                )}
              </div>
            </div>
          );
        })()}
      </div>
    </Modal>
  );
};
