import type {
  ActivityLogCategory,
  ActivityLogEntry,
  AppState,
  ScheduleChangeCategory,
  ScheduleChangeLogEntry,
  ScheduleRecord,
} from '../types/schedule';
import { uid } from './dates';

export const MAX_ACTIVITY_LOGS = 500;
export const MAX_SCHEDULE_CHANGE_LOGS = 200;

export const ACTIVITY_CATEGORY_LABELS: Record<ActivityLogCategory, string> = {
  jadwal: 'Jadwal Mingguan',
  master: 'Data Master',
  rotasi: 'Urutan Rotasi',
  tukar_shift: 'Tukar Shift',
  lembur: 'Lembur Teknisi',
  keamanan: 'Keamanan & Akses',
  pengaturan: 'Pengaturan',
  backup: 'Backup & Restore',
  ekspor: 'Ekspor File',
};

export const SCHEDULE_CHANGE_CATEGORY_LABELS: Record<ScheduleChangeCategory, string> = {
  generate: 'Generate Awal',
  edit_jadwal: 'Edit Jadwal',
  quick_edit: 'Edit Cepat Sel',
  tukar_shift: 'Tukar Shift',
  lembur: 'Jadwal Lembur',
  catatan: 'Catatan / Keterangan',
  histori: 'Edit Histori',
};

export function createActivityLogEntry(
  category: ActivityLogCategory,
  action: string,
  detail: string
): ActivityLogEntry {
  return {
    id: uid('act'),
    timestamp: new Date().toISOString(),
    category,
    action,
    detail,
  };
}

export function appendActivityLog(
  state: AppState,
  category: ActivityLogCategory,
  action: string,
  detail: string
): AppState {
  const entry = createActivityLogEntry(category, action, detail);
  const existing = Array.isArray(state.activityLogs) ? state.activityLogs : [];
  return {
    ...state,
    activityLogs: [entry, ...existing].slice(0, MAX_ACTIVITY_LOGS),
  };
}

export function appendScheduleChangeLog(
  schedule: ScheduleRecord,
  category: ScheduleChangeCategory,
  action: string,
  detail: string,
  timestampOverride?: string
): ScheduleRecord {
  const nowIso = timestampOverride || new Date().toISOString();
  const baseLogs: ScheduleChangeLogEntry[] = Array.isArray(schedule.changeLog)
    ? [...schedule.changeLog]
    : [];

  // Seed initial creation record for older schedules created before changeLog existed
  if (baseLogs.length === 0 && category !== 'generate') {
    baseLogs.push({
      id: uid('chg'),
      timestamp: schedule.createdAt || nowIso,
      category: 'generate',
      action: 'Jadwal Dibuat / Digenerate Awal',
      detail: `Week #${schedule.weekNumber}/${schedule.year} (${schedule.startDate} s/d ${schedule.endDate}).`,
    });
  }

  const entry: ScheduleChangeLogEntry = {
    id: uid('chg'),
    timestamp: nowIso,
    category,
    action,
    detail,
  };

  // Keep newest entries at front, capped at MAX_SCHEDULE_CHANGE_LOGS
  // Always keep initial generate entry if cap is hit
  const combined = [entry, ...baseLogs];
  let nextLogs = combined;
  if (combined.length > MAX_SCHEDULE_CHANGE_LOGS) {
    const oldest = combined[combined.length - 1];
    nextLogs =
      oldest?.category === 'generate'
        ? [...combined.slice(0, MAX_SCHEDULE_CHANGE_LOGS - 1), oldest]
        : combined.slice(0, MAX_SCHEDULE_CHANGE_LOGS);
  }

  return {
    ...schedule,
    updatedAt: category === 'generate' && !schedule.updatedAt ? schedule.createdAt || nowIso : nowIso,
    changeLog: nextLogs,
  };
}
