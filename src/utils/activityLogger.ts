import type { ActivityLogCategory, ActivityLogEntry, AppState } from '../types/schedule';
import { uid } from './dates';

export const MAX_ACTIVITY_LOGS = 500;

export const ACTIVITY_CATEGORY_LABELS: Record<ActivityLogCategory, string> = {
  jadwal: 'Jadwal Mingguan',
  master: 'Data Master',
  rotasi: 'Urutan Rotasi',
  tukar_shift: 'Tukar Shift',
  lembur: 'Lembur Akhir Pekan',
  keamanan: 'Keamanan & Akses',
  pengaturan: 'Pengaturan',
  backup: 'Backup & Restore',
  ekspor: 'Ekspor File',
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
