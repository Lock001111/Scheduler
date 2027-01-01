import type { ScheduleSpanConfig, ShiftDefinition } from '../types/schedule';

export const DAY_LABELS: Record<string, string> = {
  '-1': 'Minggu',
  '0': 'Senin',
  '1': 'Selasa',
  '2': 'Rabu',
  '3': 'Kamis',
  '4': 'Jumat',
  '5': 'Sabtu',
  '6': 'Minggu',
};

export function uid(prefix = 'id'): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
}

export function getDayName(ds: string): string {
  if (!ds) return '';
  const d = new Date(`${ds}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][d.getDay()];
}

export function getLocalDateStr(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateID(ds: string): string {
  if (!ds) return '-';
  const d = new Date(`${ds}T00:00:00`);
  if (Number.isNaN(d.getTime())) return ds;
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function parseTimeMins(ts: string): number {
  const [h, m] = String(ts || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function getActualWeekInfo(): { week: number; year: number } {
  const n = new Date();
  const t = new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));
  const dn = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dn);
  const y = t.getUTCFullYear();
  const ys = new Date(Date.UTC(y, 0, 1));
  return {
    week: Math.ceil(((t.getTime() - ys.getTime()) / 86400000 + 1) / 7),
    year: y,
  };
}

export function getISOWeeksInYear(y: number): number {
  const d = new Date(Date.UTC(y, 11, 28));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  return Math.ceil(((d.getTime() - new Date(Date.UTC(d.getUTCFullYear(), 0, 1)).getTime()) / 86400000 + 1) / 7);
}

export function getMondayOfISOWeek(w: number, y: number): Date {
  const s = new Date(Date.UTC(y, 0, 1 + (w - 1) * 7));
  const m = new Date(s);
  m.setUTCDate(s.getUTCDay() <= 4 ? s.getUTCDate() - s.getUTCDay() + 1 : s.getUTCDate() + 8 - s.getUTCDay());
  return m;
}

export function stepWeekPair(w: number, y: number, delta: number): { week: number; year: number } {
  let week = w + delta;
  let year = y;
  while (week < 1) {
    year--;
    week += getISOWeeksInYear(year);
  }
  while (week > getISOWeeksInYear(year)) {
    week -= getISOWeeksInYear(year);
    year++;
  }
  return { week, year };
}

export function getWeekDiff(w1: number, y1: number, w2: number, y2: number): number {
  return Math.round((getMondayOfISOWeek(w2, y2).getTime() - getMondayOfISOWeek(w1, y1).getTime()) / (7 * 86400000));
}

export function computeSpanDatesForWeek(
  w: number,
  y: number,
  spanCfg?: ScheduleSpanConfig,
  shiftsRef?: ShiftDefinition[]
) {
  const cfg: ScheduleSpanConfig = spanCfg || {
    startDayOffset: -1,
    startShiftId: 'sh-s3a',
    startTime: '22:30',
    endDayOffset: 4,
    endShiftId: 'sh-s2a',
    endTime: '23:00',
  };
  const shifts = shiftsRef || [];
  const mon = getMondayOfISOWeek(w, y);
  const sd = new Date(mon);
  sd.setUTCDate(mon.getUTCDate() + parseInt(String(cfg.startDayOffset), 10));
  const ed = new Date(mon);
  ed.setUTCDate(mon.getUTCDate() + parseInt(String(cfg.endDayOffset), 10));
  const ss = shifts.find((s) => s.id === cfg.startShiftId);
  const es = shifts.find((s) => s.id === cfg.endShiftId);
  return {
    startDate: sd.toISOString().slice(0, 10),
    endDate: ed.toISOString().slice(0, 10),
    startDayName: DAY_LABELS[String(cfg.startDayOffset)] || '',
    endDayName: DAY_LABELS[String(cfg.endDayOffset)] || '',
    startShiftName: ss ? ss.name : 'Shift Mulai',
    endShiftName: es ? es.name : 'Shift Selesai',
    startTime: cfg.startTime || (ss ? ss.start : '22:30'),
    endTime: cfg.endTime || (es ? es.end : '23:00'),
  };
}

export function getISOWeekInfoFromDate(ds: string): {
  week: number;
  year: number;
  dayOfWeek: number;
  dayName: string;
} {
  const fallback = getActualWeekInfo();
  if (!ds) return { ...fallback, dayOfWeek: 6, dayName: 'Sabtu' };
  const parts = ds.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return { ...fallback, dayOfWeek: 6, dayName: 'Sabtu' };
  }
  const [yy, mm, dd] = parts;
  const t = new Date(Date.UTC(yy, mm - 1, dd));
  const dow = t.getUTCDay();
  const dn = dow || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dn);
  const isoYear = t.getUTCFullYear();
  const ys = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((t.getTime() - ys.getTime()) / 86400000 + 1) / 7);
  const dayNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  return {
    week,
    year: isoYear,
    dayOfWeek: dow,
    dayName: dayNames[dow] || '',
  };
}

export function getDateForWeekDay(
  w: number,
  y: number,
  dayName: 'Senin' | 'Selasa' | 'Rabu' | 'Kamis' | 'Jumat' | 'Sabtu' | 'Minggu' = 'Sabtu'
): string {
  const offsetMap: Record<string, number> = {
    Senin: 0,
    Selasa: 1,
    Rabu: 2,
    Kamis: 3,
    Jumat: 4,
    Sabtu: 5,
    Minggu: 6,
  };
  const mon = getMondayOfISOWeek(w, y);
  const d = new Date(mon);
  d.setUTCDate(mon.getUTCDate() + (offsetMap[dayName] ?? 5));
  return d.toISOString().slice(0, 10);
}

export function getWeekendDateForWeek(w: number, y: number, dayType: 'Sabtu' | 'Minggu' = 'Sabtu'): string {
  return getDateForWeekDay(w, y, dayType);
}

export function diffCalendarDays(startDate: string, endDate: string): number {
  if (!startDate || !endDate) return 0;
  const s = new Date(`${startDate}T00:00:00Z`);
  const e = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 0;
  return Math.round((e.getTime() - s.getTime()) / 86400000);
}

export function addDaysISO(dateStr: string, days: number): string {
  if (!dateStr || !days) return dateStr;
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function computeSpanDurationHours(
  startDate: string,
  startTime: string,
  endDate: string,
  endTime: string
): number {
  if (!startDate || !endDate || !startTime || !endTime) return 0;
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  const dayDiff = diffCalendarDays(startDate, endDate);
  const startTotalMins = (sh || 0) * 60 + (sm || 0);
  const endTotalMins = dayDiff * 1440 + (eh || 0) * 60 + (em || 0);
  return Math.round(((endTotalMins - startTotalMins) / 60) * 10) / 10;
}

export function computeGrossDurationHours(start: string, end: string): number {
  const s = parseTimeMins(start);
  let e = parseTimeMins(end);
  if (e <= s) e += 1440;
  return Math.round(((e - s) / 60) * 100) / 100;
}

export function getWorkBreakHours(grossHours: number): number {
  if (grossHours <= 0) return 0;
  if (Math.abs(grossHours - 8.5) < 0.001) return 0.5;
  if (Math.abs(grossHours - 9) < 0.001) return 1;
  if (grossHours > 8.5) return 0.5;
  return 0;
}

export function computeDurationHours(start: string, end: string): number {
  const gross = computeGrossDurationHours(start, end);
  const breakHours = getWorkBreakHours(gross);
  return Math.round(Math.max(0, gross - breakHours) * 10) / 10;
}


