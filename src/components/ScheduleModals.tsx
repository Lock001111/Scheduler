import React, { useEffect, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import type {
  AppState,
  OutputMode,
  ScheduleAssignment,
  ScheduleRecord,
  SpecialAssignment,
  SwapStepDetail,
  VacantSlotInfo,
} from '../types/schedule';
import { uid } from '../utils/dates';
import { formatSchedulePeriodText } from '../utils/outputView';
import {
  formatCompactShiftLabel,
  getAssignmentShiftMeta,
  getDepartmentsGroupedOrder,
  getDeptMinMax,
  getEffectiveAssignments,
  getSlotNote,
  makeStableKey,
} from '../utils/scheduler';
import { Modal } from './Modal';
import { OutputTable } from './OutputTable';

/* 1. SPECIAL ASSIGNMENT / LEAVE MODAL */
interface SpecialAssignModalProps {
  open: boolean;
  onClose: () => void;
  state: AppState;
  weekNumber: number;
  year: number;
  deptSelections: Record<string, string[]>;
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
  existingList,
  editingItem,
  onSave,
}) => {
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
        state.shifts.some((s) => s.id === id && s.isActive !== false)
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
    .map((id) => state.shifts.find((s) => s.id === id && s.isActive !== false))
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
    const m = getAssignmentShiftMeta(a, state);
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
    const m = getAssignmentShiftMeta(a, state);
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

/* 4. MANUAL NOTES MODAL (keyed by stableKey so notes never orphan on edit!) */
interface ManualNotesModalProps {
  open: boolean;
  onClose: () => void;
  schedule: ScheduleRecord | null;
  state: AppState;
  onSaveNotes: (generalNote: string, slotNotes: Record<string, string>) => void;
}

export const ManualNotesModal: React.FC<ManualNotesModalProps> = ({
  open,
  onClose,
  schedule,
  state,
  onSaveNotes,
}) => {
  const [generalNote, setGeneralNote] = useState('');
  const [slotNotes, setSlotNotes] = useState<Record<string, string>>({});

  const eff = schedule ? getEffectiveAssignments(schedule) : [];

  useEffect(() => {
    if (open && schedule) {
      setGeneralNote(schedule.generalNote || '');
      const initial: Record<string, string> = {};
      eff.forEach((a) => {
        const val = getSlotNote(schedule, a);
        if (val) initial[a.stableKey] = val;
      });
      setSlotNotes(initial);
    }
  }, [open, schedule?.id]);

  if (!schedule) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keterangan Manual Output"
      size="lg"
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
            Batal
          </button>
          <button
            type="button"
            onClick={() => {
              const cleaned: Record<string, string> = {};
              Object.entries(slotNotes).forEach(([k, v]) => {
                if (v.trim()) cleaned[k] = v.trim();
              });
              onSaveNotes(generalNote.trim(), cleaned);
              onClose();
            }}
            className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900"
          >
            Simpan Keterangan
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Catatan Tambahan Umum (Muncul di Bawah Tabel, Excel &amp; PNG)
          </label>
          <textarea
            rows={3}
            value={generalNote}
            onChange={(e) => setGeneralNote(e.target.value)}
            placeholder="Catatan umum jadwal minggu ini..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-2">Keterangan per Teknisi</label>
          <div className="max-h-72 overflow-y-auto space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            {eff.map((a) => {
              const t = state.technicians.find((x) => x.uid === a.techUid);
              const d = state.departments.find((x) => x.id === a.deptId);
              const m = getAssignmentShiftMeta(a, state);
              return (
                <div
                  key={a.slotId}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-md border border-slate-200 bg-white px-3 py-2"
                >
                  <div className="sm:col-span-5">
                    <div className="text-xs font-bold text-slate-900">{t?.name || '-'}</div>
                    <div className="text-[11px] text-slate-500">
                      {a.isMergedBuildingSlot ? a.buildingName : d?.name || '-'} · {m.label}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={slotNotes[a.stableKey] || ''}
                    onChange={(e) => setSlotNotes({ ...slotNotes, [a.stableKey]: e.target.value })}
                    placeholder="Keterangan manual..."
                    className="sm:col-span-7 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Modal>
  );
};

/* 5. QUICK CELL EDIT MODAL (Edit Cepat Sel Langsung dari Output) */
interface QuickSlotEditModalProps {
  open: boolean;
  onClose: () => void;
  target: { deptId: string; shiftId: string; deptLabel: string; shiftLabel: string } | null;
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

  const slotAsgs = schedule.baseAssignments.filter(
    (a) => a.deptId === target.deptId && a.shiftId === target.shiftId
  );

  const handleRemove = (slotId: string) => {
    const next: ScheduleRecord = {
      ...schedule,
      baseAssignments: schedule.baseAssignments.filter((a) => a.slotId !== slotId),
    };
    onUpdateSchedule(next);
  };

  const handleAdd = () => {
    if (!addTechUid) return;
    if (slotAsgs.some((a) => a.techUid === addTechUid)) return;
    const tObj = state.technicians.find((t) => t.uid === addTechUid);
    const dept = state.departments.find((d) => d.id === target.deptId);
    const newAsg: ScheduleAssignment = {
      slotId: uid('slot'),
      stableKey: makeStableKey(target.deptId, target.shiftId, addTechUid),
      deptId: target.deptId,
      shiftId: target.shiftId,
      techUid: addTechUid,
      isBackup: addMode === 'backup',
      backupMode: addMode === 'backup' ? 'backup' : undefined,
      isFlexible: tObj?.placementMode === 'flexible',
      isCrossBuilding: Boolean(tObj?.homeBuilding && tObj.homeBuilding !== 'ALL' && dept && tObj.homeBuilding !== dept.building),
    };
    onUpdateSchedule({
      ...schedule,
      baseAssignments: [...schedule.baseAssignments, newAsg],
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
          {slotAsgs.length === 0 ? (
            <div className="italic text-slate-500">Belum ada teknisi di slot ini.</div>
          ) : (
            slotAsgs.map((a) => {
              const t = state.technicians.find((x) => x.uid === a.techUid);
              return (
                <div key={a.slotId} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2">
                  <span className="font-bold text-slate-900">
                    {t?.name || '-'} {a.isBackup ? '(Backup)' : ''} {a.isFixed ? '(Fix)' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemove(a.slotId)}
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
                .filter((t) => t.isActive !== false && !slotAsgs.some((a) => a.techUid === t.uid))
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
  onDownload: () => void;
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
  if (!schedule) return null;
  const fileName = `Jadwal_Shift_W${schedule.weekNumber}_${schedule.year}.${type === 'excel' ? 'xlsx' : 'png'}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={type === 'excel' ? 'Preview Export Excel (.xlsx)' : 'Preview Simpan Gambar (.png)'}
      size="xl"
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
            Tutup
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onDownload();
            }}
            className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            Download {type === 'excel' ? '.xlsx' : '.png'}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
          <span className="text-xs font-mono-data text-slate-500 break-all">File: {fileName}</span>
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
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-2.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-blue-950 pb-3 mb-3">
            <div>
              <h4 className="text-sm sm:text-base font-extrabold text-blue-950">JADWAL SHIFT TEKNISI PRODUKSI</h4>
              <p className="text-xs font-semibold text-slate-700 mt-0.5">{formatSchedulePeriodText(schedule, state)}</p>
            </div>
            <span className="text-xs font-bold font-mono-data text-blue-900">
              Week #{schedule.weekNumber} ({schedule.year})
            </span>
          </div>
          <OutputTable
            schedule={schedule}
            state={state}
            outputMode={outputMode}
            displayOptions={displayOptions}
            isCompact={isCompact}
          />
        </div>
      </div>
    </Modal>
  );
};
