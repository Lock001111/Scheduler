import React, { useMemo, useState } from 'react';
import { ArrowDownUp, CalendarClock, FileEdit, History, MessageSquareText, Pencil, Repeat, Sparkles } from 'lucide-react';
import type { ScheduleChangeCategory, ScheduleChangeLogEntry, ScheduleRecord } from '../types/schedule';
import { SCHEDULE_CHANGE_CATEGORY_LABELS } from '../utils/activityLogger';
import { Modal } from './Modal';

interface ScheduleChangeLogModalProps {
  open: boolean;
  onClose: () => void;
  schedule: ScheduleRecord | null;
}

const CATEGORY_STYLES: Record<ScheduleChangeCategory, { text: string; dot: string; icon: React.ReactNode }> = {
  generate: {
    text: 'text-emerald-800',
    dot: 'bg-emerald-500',
    icon: <Sparkles className="h-3.5 w-3.5 text-emerald-700" />,
  },
  edit_jadwal: {
    text: 'text-amber-800',
    dot: 'bg-amber-500',
    icon: <Pencil className="h-3.5 w-3.5 text-amber-700" />,
  },
  quick_edit: {
    text: 'text-sky-800',
    dot: 'bg-sky-500',
    icon: <FileEdit className="h-3.5 w-3.5 text-sky-700" />,
  },
  tukar_shift: {
    text: 'text-indigo-800',
    dot: 'bg-indigo-500',
    icon: <Repeat className="h-3.5 w-3.5 text-indigo-700" />,
  },
  lembur: {
    text: 'text-violet-800',
    dot: 'bg-violet-600',
    icon: <CalendarClock className="h-3.5 w-3.5 text-violet-700" />,
  },
  catatan: {
    text: 'text-teal-800',
    dot: 'bg-teal-600',
    icon: <MessageSquareText className="h-3.5 w-3.5 text-teal-700" />,
  },
  histori: {
    text: 'text-slate-700',
    dot: 'bg-slate-500',
    icon: <History className="h-3.5 w-3.5 text-slate-600" />,
  },
};

function formatDateTimeID(iso: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const ScheduleChangeLogModal: React.FC<ScheduleChangeLogModalProps> = ({
  open,
  onClose,
  schedule,
}) => {
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  const entries = useMemo<ScheduleChangeLogEntry[]>(() => {
    if (!schedule) return [];
    const raw: ScheduleChangeLogEntry[] = Array.isArray(schedule.changeLog) && schedule.changeLog.length > 0
      ? [...schedule.changeLog]
      : [
          {
            id: `initial-${schedule.id}`,
            timestamp: schedule.createdAt,
            category: 'generate',
            action: 'Jadwal Dibuat / Digenerate Awal',
            detail: `Week #${schedule.weekNumber}/${schedule.year} (${schedule.startDate} s/d ${schedule.endDate}).`,
          },
        ];
    raw.sort((a, b) => {
      const ta = new Date(a.timestamp).getTime() || 0;
      const tb = new Date(b.timestamp).getTime() || 0;
      return sortOrder === 'newest' ? tb - ta : ta - tb;
    });
    return raw;
  }, [schedule, sortOrder]);

  if (!schedule) return null;

  const firstCreatedEntry = [...entries].sort(
    (a, b) => (new Date(a.timestamp).getTime() || 0) - (new Date(b.timestamp).getTime() || 0)
  )[0];
  const latestUpdateTs = schedule.updatedAt || entries[0]?.timestamp || schedule.createdAt;
  const revisionCount = Math.max(0, entries.length - 1);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Riwayat Perubahan Jadwal · Week #${schedule.weekNumber} (${schedule.year})`}
      size="lg"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg bg-slate-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
        >
          Tutup
        </button>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
              Pertama Digenerate
            </div>
            <div className="mt-0.5 text-xs font-bold font-mono-data text-slate-800">
              {formatDateTimeID(firstCreatedEntry?.timestamp || schedule.createdAt)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
              Terakhir Diperbarui
            </div>
            <div className="mt-0.5 text-xs font-bold font-mono-data text-blue-900">
              {formatDateTimeID(latestUpdateTs)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
              Jumlah Perubahan
            </div>
            <div className="mt-0.5 text-xs font-bold font-mono-data text-slate-900">
              {revisionCount} perubahan setelah generate awal
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
          <span className="text-xs font-semibold text-slate-600">
            Menampilkan {entries.length} catatan waktu untuk W#{schedule.weekNumber}/{schedule.year}
          </span>
          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowDownUp className="h-3 w-3" />
            {sortOrder === 'newest' ? 'Terbaru di Atas' : 'Terlama di Atas'}
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto pr-1">
          <ol className="relative border-l border-slate-200 ml-2.5 space-y-3">
            {entries.map((entry) => {
              const style = CATEGORY_STYLES[entry.category] || CATEGORY_STYLES.edit_jadwal;
              const isInitial = entry.category === 'generate';
              return (
                <li key={entry.id} className="ml-4">
                  <span
                    className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${style.dot}`}
                  />
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                        {style.icon}
                        <span>{entry.action}</span>
                        {isInitial && (
                          <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                            Awal
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono-data text-slate-500">
                        {formatDateTimeID(entry.timestamp)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-[11px]">
                      <span className={`font-semibold ${style.text}`}>
                        {SCHEDULE_CHANGE_CATEGORY_LABELS[entry.category] || 'Perubahan'}
                      </span>
                      {entry.detail && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-600">{entry.detail}</span>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        {!Array.isArray(schedule.changeLog) || schedule.changeLog.length === 0 ? (
          <p className="text-[11px] text-slate-500 italic">
            Jadwal ini dibuat sebelum fitur riwayat perubahan aktif. Setiap perubahan berikutnya akan tercatat otomatis di sini.
          </p>
        ) : null}
      </div>
    </Modal>
  );
};
