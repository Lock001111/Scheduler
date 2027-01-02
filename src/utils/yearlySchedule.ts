import ExcelJS from 'exceljs';
import type {
  AppState,
  Department,
  ScheduleRecord,
  ShiftDefinition,
  SpecialAssignment,
  Technician,
} from '../types/schedule';
import {
  computeSpanDatesForWeek,
  formatDateID,
  getActualWeekInfo,
  getISOWeeksInYear,
  getMondayOfISOWeek,
  getWeekDiff,
  stepWeekPair,
} from './dates';
import { triggerBlobDownload } from './exportUtils';
import {
  buildScheduleRecord,
  findShiftForSchedule,
  getEffectiveAssignments,
  isNonShiftObj,
  isShift1Obj,
  isShift2Obj,
  isShift3Obj,
} from './scheduler';

export type YearlyShiftBucket = 'shift1' | 'shift2' | 'shift3' | 'nonshift';
export type YearlyCellStatus =
  | 'normal'
  | 'swap'
  | 'special'
  | 'leave'
  | 'backup'
  | 'manual'
  | 'fixed'
  | 'empty';

export type YearlyMatrixMode = 'tech_x_week' | 'shift_x_week';

export type YearlyPeriodPreset =
  | 'next_3m'
  | 'next_6m'
  | 'this_month'
  | 'last_month'
  | 'next_month'
  | 'prev_3m'
  | 'prev_6m'
  | 'full_year'
  | 'custom';

export type YearlyPdfChunkMode = '3m' | '6m' | 'full_year';

export const YEARLY_SHIFT_BUCKETS: {
  key: YearlyShiftBucket;
  short: string;
  label: string;
}[] = [
  { key: 'shift1', short: 'S1', label: 'Shift 1' },
  { key: 'shift2', short: 'S2', label: 'Shift 2' },
  { key: 'shift3', short: 'S3', label: 'Shift 3' },
  { key: 'nonshift', short: 'NS', label: 'Non-Shift' },
];

export const YEARLY_SHIFT_SHORT_MAP: Record<YearlyShiftBucket, string> = {
  shift1: 'S1',
  shift2: 'S2',
  shift3: 'S3',
  nonshift: 'NS',
};

export const YEARLY_STATUS_META: Record<
  YearlyCellStatus,
  {
    label: string;
    shortDesc: string;
    cellClass: string;
    predCellClass: string;
    badgeClass: string;
    excelBg: string;
    excelText: string;
  }
> = {
  normal: {
    label: 'Normal / Rotasi',
    shortDesc: 'Jadwal rotasi reguler tanpa perubahan khusus',
    cellClass: 'bg-white text-slate-900',
    predCellClass: 'bg-slate-50/75 text-slate-700',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    excelBg: 'FFFFFFFF',
    excelText: 'FF0F172A',
  },
  swap: {
    label: 'Tukar Shift',
    shortDesc: 'Teknisi bertukar jadwal dengan rekan lain',
    cellClass: 'bg-amber-100/90 text-amber-950 font-bold',
    predCellClass: 'bg-amber-50 text-amber-900 font-bold',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
    excelBg: 'FFFEF3C7',
    excelText: 'FF78350F',
  },
  leave: {
    label: 'Cuti / Izin (CT)',
    shortDesc: 'Teknisi tidak bertugas karena cuti atau izin',
    cellClass: 'bg-rose-100/90 text-rose-900 font-bold',
    predCellClass: 'bg-rose-50 text-rose-800 font-bold',
    badgeClass: 'bg-rose-100 text-rose-900 border-rose-300',
    excelBg: 'FFFFE4E6',
    excelText: 'FF881337',
  },
  special: {
    label: 'Tugas Khusus (TK)',
    shortDesc: 'Teknisi mendapat penugasan khusus di luar rotasi',
    cellClass: 'bg-teal-100/90 text-teal-950 font-bold',
    predCellClass: 'bg-teal-50 text-teal-900 font-bold',
    badgeClass: 'bg-teal-100 text-teal-900 border-teal-300',
    excelBg: 'FFCCFBF1',
    excelText: 'FF134E4A',
  },
  backup: {
    label: 'Backup / Pengisi Kosong',
    shortDesc: 'Mengisi slot kosong atau menggantikan teknisi lain',
    cellClass: 'bg-sky-100/90 text-sky-950 font-semibold',
    predCellClass: 'bg-sky-50 text-sky-900 font-semibold',
    badgeClass: 'bg-sky-100 text-sky-900 border-sky-300',
    excelBg: 'FFE0F2FE',
    excelText: 'FF0C4A6E',
  },
  manual: {
    label: 'Rotasi Manual / Override',
    shortDesc: 'Posisi minggu ini diubah secara manual pada urutan rotasi',
    cellClass: 'bg-indigo-100/90 text-indigo-950 font-bold',
    predCellClass: 'bg-indigo-50 text-indigo-900 font-bold',
    badgeClass: 'bg-indigo-100 text-indigo-900 border-indigo-300',
    excelBg: 'FFE0E7FF',
    excelText: 'FF312E81',
  },
  fixed: {
    label: 'Shift Tetap (Fixed)',
    shortDesc: 'Teknisi dengan shift permanen (non-rotasi)',
    cellClass: 'bg-violet-50 text-violet-950',
    predCellClass: 'bg-violet-50/60 text-violet-900',
    badgeClass: 'bg-violet-50 text-violet-900 border-violet-300',
    excelBg: 'FFF5F3FF',
    excelText: 'FF4C1D95',
  },
  empty: {
    label: 'Belum Ada Acuan',
    shortDesc: 'Minggu sebelum jadwal tersimpan pertama',
    cellClass: 'bg-slate-50 text-slate-400',
    predCellClass: 'bg-slate-50 text-slate-400',
    badgeClass: 'bg-slate-50 text-slate-500 border-slate-200',
    excelBg: 'FFF8FAFC',
    excelText: 'FF94A3B8',
  },
};

export interface WeekKeyPair {
  week: number;
  year: number;
}

export interface YearlyTechCell {
  techUid: string;
  week: number;
  year: number;
  weekKey: string;
  weekStatus: 'saved' | 'predicted' | 'empty';
  code: string; // e.g. 'S1', 'S1 (I)', 'S1/S2', 'CT', 'TK', '-'
  shifts: YearlyShiftBucket[];
  shiftLabels: string[];
  areas: string[]; // e.g. ['Gedung A · Line 1']
  isIndependent: boolean;
  isRangkap: boolean;
  status: YearlyCellStatus;
  note: string;
}

export interface YearlyShiftTechChip {
  techUid: string;
  name: string;
  displayName: string; // includes '(I)' if independent
  isIndependent: boolean;
  status: YearlyCellStatus;
  note: string;
}

export interface YearlyWeekData {
  week: number;
  year: number;
  key: string; // `${year}-${week}`
  monthIndex: number; // 0..11 (based on ISO week Thursday)
  monthYear: number;
  monthLabel: string; // e.g. 'Jan', 'Feb'
  startDate: string;
  endDate: string;
  shortDateLabel: string; // e.g. '04/01'
  status: 'saved' | 'predicted' | 'empty';
  isCurrentWeek: boolean;
  isNextWeek: boolean;
  refScheduleLabel: string | null; // e.g. 'W#20/2026'
  schedule: ScheduleRecord | null;
  techCells: Record<string, YearlyTechCell>;
  shiftBuckets: Record<YearlyShiftBucket, YearlyShiftTechChip[]>;
  leaveChips: YearlyShiftTechChip[];
  specialOnlyChips: YearlyShiftTechChip[];
}

export interface YearlyTechSummary {
  techUid: string;
  s1: number;
  s2: number;
  s3: number;
  ns: number;
  ct: number;
  tk: number;
  changes: number; // swap + special + leave + backup + manual
  scheduled: number;
}

export interface MonthGroupSpan {
  key: string;
  label: string;
  monthIndex: number;
  year: number;
  count: number;
}

const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export const YEARLY_PERIOD_OPTIONS: { value: YearlyPeriodPreset; label: string }[] = [
  { value: 'next_3m', label: '3 Bulan ke Depan' },
  { value: 'next_6m', label: '6 Bulan ke Depan' },
  { value: 'this_month', label: 'Bulan Ini' },
  { value: 'next_month', label: 'Bulan Depan' },
  { value: 'last_month', label: 'Bulan Lalu' },
  { value: 'prev_3m', label: '3 Bulan Lalu' },
  { value: 'prev_6m', label: '6 Bulan Lalu' },
  { value: 'full_year', label: '1 Tahun Penuh' },
  { value: 'custom', label: 'Rentang Minggu Kustom' },
];

export function getISOWeekMonthInfo(week: number, year: number): {
  monthIndex: number;
  monthYear: number;
  monthLabel: string;
  mondayStr: string;
  sundayStr: string;
  shortDateLabel: string;
} {
  const mon = getMondayOfISOWeek(week, year);
  const thu = new Date(mon);
  thu.setUTCDate(mon.getUTCDate() + 3);
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  const monthIndex = thu.getUTCMonth();
  const monthYear = thu.getUTCFullYear();
  const dd = String(mon.getUTCDate()).padStart(2, '0');
  const mm = String(mon.getUTCMonth() + 1).padStart(2, '0');
  return {
    monthIndex,
    monthYear,
    monthLabel: MONTH_SHORT_ID[monthIndex] || '-',
    mondayStr: mon.toISOString().slice(0, 10),
    sundayStr: sun.toISOString().slice(0, 10),
    shortDateLabel: `${dd}/${mm}`,
  };
}

export function getAllWeeksOfYear(year: number): WeekKeyPair[] {
  const count = getISOWeeksInYear(year);
  const out: WeekKeyPair[] = [];
  for (let w = 1; w <= count; w++) {
    out.push({ week: w, year });
  }
  return out;
}

export function getWeeksForMonth(monthIndex: number, year: number): WeekKeyPair[] {
  const out: WeekKeyPair[] = [];
  const candidateYears = [year - 1, year, year + 1];
  candidateYears.forEach((y) => {
    const total = getISOWeeksInYear(y);
    for (let w = 1; w <= total; w++) {
      const info = getISOWeekMonthInfo(w, y);
      if (info.monthIndex === monthIndex && info.monthYear === year) {
        out.push({ week: w, year: y });
      }
    }
  });
  return out;
}

export function buildWeekRangeForPreset(
  preset: YearlyPeriodPreset,
  selectedYear: number,
  customStartWeek = 1,
  customEndWeek = 13
): { weeks: WeekKeyPair[]; label: string } {
  const actual = getActualWeekInfo();
  const isCurrentYear = selectedYear === actual.year;
  const maxW = getISOWeeksInYear(selectedYear);

  const stepRange = (start: WeekKeyPair, count: number): WeekKeyPair[] => {
    const out: WeekKeyPair[] = [];
    for (let i = 0; i < count; i++) {
      out.push(stepWeekPair(start.week, start.year, i));
    }
    return out;
  };

  if (preset === 'full_year') {
    return {
      weeks: getAllWeeksOfYear(selectedYear),
      label: `Tahun ${selectedYear} (W#1–W#${maxW})`,
    };
  }

  if (preset === 'custom') {
    const s = Math.max(1, Math.min(maxW, Math.round(customStartWeek || 1)));
    const e = Math.max(s, Math.min(maxW, Math.round(customEndWeek || s)));
    const weeks: WeekKeyPair[] = [];
    for (let w = s; w <= e; w++) weeks.push({ week: w, year: selectedYear });
    return {
      weeks,
      label: `W#${s}–W#${e} (${selectedYear})`,
    };
  }

  if (preset === 'this_month') {
    const now = new Date();
    const m = isCurrentYear ? now.getMonth() : 0;
    const weeks = getWeeksForMonth(m, selectedYear);
    return {
      weeks: weeks.length ? weeks : stepRange({ week: 1, year: selectedYear }, 4),
      label: `${MONTH_SHORT_ID[m]} ${selectedYear}`,
    };
  }

  if (preset === 'last_month') {
    const now = new Date();
    const baseYear = isCurrentYear ? now.getFullYear() : selectedYear;
    const baseMonth = isCurrentYear ? now.getMonth() : 0;
    const d = new Date(Date.UTC(baseYear, baseMonth - 1, 1));
    const m = d.getUTCMonth();
    const y = d.getUTCFullYear();
    const weeks = getWeeksForMonth(m, y);
    return {
      weeks,
      label: `${MONTH_SHORT_ID[m]} ${y}`,
    };
  }

  if (preset === 'next_month') {
    const now = new Date();
    const baseYear = isCurrentYear ? now.getFullYear() : selectedYear;
    const baseMonth = isCurrentYear ? now.getMonth() : 0;
    const d = new Date(Date.UTC(baseYear, baseMonth + 1, 1));
    const m = d.getUTCMonth();
    const y = d.getUTCFullYear();
    const weeks = getWeeksForMonth(m, y);
    return {
      weeks,
      label: `${MONTH_SHORT_ID[m]} ${y}`,
    };
  }

  if (preset === 'next_3m') {
    const anchor = isCurrentYear ? actual : { week: 1, year: selectedYear };
    const weeks = stepRange(anchor, 13);
    const last = weeks[weeks.length - 1];
    return {
      weeks,
      label: `3 Bulan (W#${anchor.week}/${anchor.year} – W#${last.week}/${last.year})`,
    };
  }

  if (preset === 'next_6m') {
    const anchor = isCurrentYear ? actual : { week: 1, year: selectedYear };
    const weeks = stepRange(anchor, 26);
    const last = weeks[weeks.length - 1];
    return {
      weeks,
      label: `6 Bulan (W#${anchor.week}/${anchor.year} – W#${last.week}/${last.year})`,
    };
  }

  if (preset === 'prev_3m') {
    const endAnchor = isCurrentYear ? actual : { week: Math.min(13, maxW), year: selectedYear };
    const startAnchor = stepWeekPair(endAnchor.week, endAnchor.year, -12);
    const weeks = stepRange(startAnchor, 13);
    return {
      weeks,
      label: `3 Bulan Lalu (W#${startAnchor.week}/${startAnchor.year} – W#${endAnchor.week}/${endAnchor.year})`,
    };
  }

  // prev_6m
  const endAnchor = isCurrentYear ? actual : { week: Math.min(26, maxW), year: selectedYear };
  const startAnchor = stepWeekPair(endAnchor.week, endAnchor.year, -25);
  const weeks = stepRange(startAnchor, 26);
  return {
    weeks,
    label: `6 Bulan Lalu (W#${startAnchor.week}/${startAnchor.year} – W#${endAnchor.week}/${endAnchor.year})`,
  };
}

export function buildMonthGroupSpans(weeks: YearlyWeekData[]): MonthGroupSpan[] {
  const spans: MonthGroupSpan[] = [];
  weeks.forEach((w) => {
    const mKey = `${w.monthYear}-${w.monthIndex}`;
    const last = spans[spans.length - 1];
    if (last && last.key === mKey) {
      last.count += 1;
    } else {
      spans.push({
        key: mKey,
        label: `${w.monthLabel} ${w.monthYear !== weeks[0]?.year ? String(w.monthYear).slice(-2) : ''}`.trim(),
        monthIndex: w.monthIndex,
        year: w.monthYear,
        count: 1,
      });
    }
  });
  return spans;
}

export function chunkWeeksForPdf(
  weeks: YearlyWeekData[],
  mode: YearlyPdfChunkMode
): { title: string; weeks: YearlyWeekData[] }[] {
  if (weeks.length === 0) return [];
  if (mode === 'full_year' || weeks.length <= 14) {
    const first = weeks[0];
    const last = weeks[weeks.length - 1];
    return [
      {
        title: `W#${first.week}/${first.year} – W#${last.week}/${last.year}`,
        weeks,
      },
    ];
  }
  const chunkSize = mode === '6m' ? 26 : 13;
  const chunks: { title: string; weeks: YearlyWeekData[] }[] = [];
  for (let i = 0; i < weeks.length; i += chunkSize) {
    const slice = weeks.slice(i, i + chunkSize);
    if (slice.length === 0) continue;
    const first = slice[0];
    const last = slice[slice.length - 1];
    chunks.push({
      title: `W#${first.week}/${first.year} – W#${last.week}/${last.year}`,
      weeks: slice,
    });
  }
  return chunks;
}

function resolveShiftBucket(sh?: ShiftDefinition | null): YearlyShiftBucket | null {
  if (!sh) return null;
  if (isShift1Obj(sh)) return 'shift1';
  if (isShift2Obj(sh)) return 'shift2';
  if (isShift3Obj(sh)) return 'shift3';
  if (isNonShiftObj(sh)) return 'nonshift';
  return null;
}

function getActiveRecurringForWeek(state: AppState, week: number, year: number): SpecialAssignment[] {
  return (state.recurringSpecials || []).filter((sa) => {
    const diff = getWeekDiff(sa.startWeek, sa.startYear, week, year);
    return diff >= 0 && diff < (sa.durationWeeks || 1);
  });
}

function compareWeekPairs(a: WeekKeyPair, b: WeekKeyPair): number {
  return a.year - b.year || a.week - b.week;
}

function buildWeekDataFromSchedule(
  weekPair: WeekKeyPair,
  status: 'saved' | 'predicted',
  schedule: ScheduleRecord,
  refScheduleLabel: string | null,
  state: AppState,
  deptMap: Map<string, Department>,
  techMap: Map<string, Technician>,
  actual: WeekKeyPair,
  nextActual: WeekKeyPair
): YearlyWeekData {
  const mInfo = getISOWeekMonthInfo(weekPair.week, weekPair.year);
  const eff = getEffectiveAssignments(schedule);
  const weekKey = `${weekPair.year}-${weekPair.week}`;
  const manualOverrides = state.manualRotationOverrides?.[weekKey] || {};

  // Build leave & special maps from schedule.specialAssignments
  const leaveMap = new Map<string, SpecialAssignment>();
  const specialMap = new Map<string, SpecialAssignment>();
  (schedule.specialAssignments || []).forEach((sa) => {
    if (sa.kind === 'leave') leaveMap.set(sa.techUid, sa);
    else specialMap.set(sa.techUid, sa);
  });

  // Group effective assignments per technician
  const asgsByTech = new Map<string, typeof eff>();
  eff.forEach((a) => {
    if (!a.techUid) return;
    if (!asgsByTech.has(a.techUid)) asgsByTech.set(a.techUid, []);
    asgsByTech.get(a.techUid)!.push(a);
  });

  const techCells: Record<string, YearlyTechCell> = {};
  const shiftBuckets: Record<YearlyShiftBucket, YearlyShiftTechChip[]> = {
    shift1: [],
    shift2: [],
    shift3: [],
    nonshift: [],
  };
  const leaveChips: YearlyShiftTechChip[] = [];
  const specialOnlyChips: YearlyShiftTechChip[] = [];

  // Process all technicians referenced in state or schedule
  const relevantTechUids = new Set<string>([
    ...state.technicians.map((t) => t.uid),
    ...asgsByTech.keys(),
    ...leaveMap.keys(),
    ...specialMap.keys(),
  ]);

  const bucketOrder: Record<YearlyShiftBucket, number> = {
    shift1: 1,
    shift2: 2,
    shift3: 3,
    nonshift: 4,
  };

  relevantTechUids.forEach((uid) => {
    const tech = techMap.get(uid);
    const techName = tech?.name || '(Teknisi Dihapus)';
    const leaveSa = leaveMap.get(uid);
    const specialSa = specialMap.get(uid);
    const techAsgs = asgsByTech.get(uid) || [];
    const hasManualOv = Boolean(manualOverrides[uid]);

    // Case 1: Leave / Cuti
    if (leaveSa) {
      const note = leaveSa.leaveReason
        ? `Cuti / Izin: ${leaveSa.leaveReason}${leaveSa.note ? ` · ${leaveSa.note}` : ''}`
        : leaveSa.note || 'Cuti / Izin';
      techCells[uid] = {
        techUid: uid,
        week: weekPair.week,
        year: weekPair.year,
        weekKey,
        weekStatus: status,
        code: 'CT',
        shifts: [],
        shiftLabels: ['Cuti / Izin'],
        areas: ['Off / Cuti'],
        isIndependent: false,
        isRangkap: false,
        status: 'leave',
        note,
      };
      leaveChips.push({
        techUid: uid,
        name: techName,
        displayName: techName,
        isIndependent: false,
        status: 'leave',
        note,
      });
      return;
    }

    // Collect shifts, areas, flags
    const bucketSet = new Set<YearlyShiftBucket>();
    const shiftLabelSet = new Set<string>();
    const areaSet = new Set<string>();
    let isIndependent = false;
    let isSwap = false;
    let isBackup = false;
    let isFixed = tech?.placementMode === 'fixed';
    let isSpecial = Boolean(specialSa);
    const notes: string[] = [];

    techAsgs.forEach((a) => {
      const dept = deptMap.get(a.deptId);
      if (dept?.isIndependentTech) isIndependent = true;

      if (a.isMergedBuildingSlot) {
        areaSet.add(`${a.buildingName || dept?.building || '-'} (Gabungan)`);
      } else if (dept) {
        areaSet.add(`${dept.building} · ${dept.name}${dept.isIndependentTech ? ' (I)' : ''}`);
      } else if (a.buildingName) {
        areaSet.add(a.buildingName);
      }

      if (a.swappedFromDeptId || a.swapNote) {
        isSwap = true;
        if (a.swapNote) notes.push(`Tukar: ${a.swapNote}`);
      }
      if (a.isBackup) {
        isBackup = true;
        notes.push(a.backupMode === 'move' ? 'Dipindah untuk isi kosong' : 'Backup / isi kosong');
      }
      if (a.isSpecial) {
        isSpecial = true;
        if (a.specialNote) notes.push(`Tugas Khusus: ${a.specialNote}`);
      }
      if (a.isFixed) isFixed = true;
      if (a.isRangkap && !notes.includes('Rangkap bagian')) notes.push('Rangkap bagian');

      const sh = findShiftForSchedule(a.shiftId, schedule, state);
      const bucket = resolveShiftBucket(sh);
      if (bucket) {
        bucketSet.add(bucket);
      }
      if (sh) {
        shiftLabelSet.add(`${sh.shiftGroup || sh.name} (${sh.start}-${sh.end})`);
      } else if (a.manualShiftLabel) {
        shiftLabelSet.add(
          `${a.manualShiftLabel}${a.manualStart && a.manualEnd ? ` (${a.manualStart}-${a.manualEnd})` : ''}`
        );
      }
    });

    if (specialSa) {
      notes.unshift(
        specialSa.mode === 'manual'
          ? `Tugas Khusus: ${specialSa.manualLabel || 'Manual'}${specialSa.note ? ` · ${specialSa.note}` : ''}`
          : `Tugas Khusus${specialSa.note ? `: ${specialSa.note}` : ''}`
      );
    }
    if (hasManualOv) {
      const ov = manualOverrides[uid];
      notes.push(`Rotasi manual (${ov.scope === 'this_week' ? 'khusus minggu ini' : 'berlanjut'})`);
    }

    const sortedBuckets = [...bucketSet].sort((a, b) => bucketOrder[a] - bucketOrder[b]);
    const isRangkap = techAsgs.some((a) => a.isRangkap) || areaSet.size > 1;

    // Resolve status color priority
    let cellStatus: YearlyCellStatus = 'normal';
    if (isSpecial) cellStatus = 'special';
    else if (isSwap) cellStatus = 'swap';
    else if (hasManualOv) cellStatus = 'manual';
    else if (isBackup) cellStatus = 'backup';
    else if (isFixed) cellStatus = 'fixed';

    // Determine cell code
    let code = '-';
    if (isSpecial) {
      code = 'TK';
    } else if (sortedBuckets.length > 0) {
      code = sortedBuckets.map((b) => YEARLY_SHIFT_SHORT_MAP[b]).join('/');
      if (isIndependent) code = `${code} (I)`;
    } else if (techAsgs.length > 0) {
      code = isIndependent ? 'KH (I)' : 'KH';
    }

    if (code === '-' && techAsgs.length === 0 && !specialSa) {
      return; // leave unscheduled in techCells undefined -> rendered as '-'
    }

    const uniqueNotes = [...new Set(notes.filter(Boolean))];
    const cellNote = uniqueNotes.join(' · ');

    techCells[uid] = {
      techUid: uid,
      week: weekPair.week,
      year: weekPair.year,
      weekKey,
      weekStatus: status,
      code,
      shifts: sortedBuckets,
      shiftLabels: [...shiftLabelSet],
      areas: [...areaSet],
      isIndependent,
      isRangkap,
      status: cellStatus,
      note: cellNote,
    };

    const chipName = isIndependent ? `${techName} (I)` : techName;
    if (sortedBuckets.length > 0) {
      sortedBuckets.forEach((b) => {
        shiftBuckets[b].push({
          techUid: uid,
          name: techName,
          displayName: isSpecial ? `${chipName} [TK]` : chipName,
          isIndependent,
          status: cellStatus,
          note: cellNote,
        });
      });
    } else if (isSpecial) {
      specialOnlyChips.push({
        techUid: uid,
        name: techName,
        displayName: chipName,
        isIndependent,
        status: 'special',
        note: cellNote,
      });
    }
  });

  // Sort chips inside each shift bucket alphabetically for consistent reading
  const sortChips = (arr: YearlyShiftTechChip[]) =>
    arr.sort((a, b) => a.name.localeCompare(b.name));
  YEARLY_SHIFT_BUCKETS.forEach((b) => sortChips(shiftBuckets[b.key]));
  sortChips(leaveChips);
  sortChips(specialOnlyChips);

  return {
    week: weekPair.week,
    year: weekPair.year,
    key: weekKey,
    monthIndex: mInfo.monthIndex,
    monthYear: mInfo.monthYear,
    monthLabel: mInfo.monthLabel,
    startDate: schedule.startDate || mInfo.mondayStr,
    endDate: schedule.endDate || mInfo.sundayStr,
    shortDateLabel: mInfo.shortDateLabel,
    status,
    isCurrentWeek: weekPair.week === actual.week && weekPair.year === actual.year,
    isNextWeek: weekPair.week === nextActual.week && weekPair.year === nextActual.year,
    refScheduleLabel,
    schedule,
    techCells,
    shiftBuckets,
    leaveChips,
    specialOnlyChips,
  };
}

/**
 * Generates actual + sequentially projected YearlyWeekData for every week in `targetWeeks`.
 * - Saved schedules are used verbatim (status: 'saved').
 * - Missing weeks AFTER the earliest saved schedule are predicted sequentially week-by-week
 *   so rotation advances accurately while active shifts & departments follow the latest prior saved schedule.
 * - Missing weeks BEFORE the earliest saved schedule are marked status: 'empty' ('-').
 */
export function buildYearlyScheduleProjection(
  state: AppState,
  targetWeeks: WeekKeyPair[]
): YearlyWeekData[] {
  if (targetWeeks.length === 0) return [];
  const actual = getActualWeekInfo();
  const nextActual = stepWeekPair(actual.week, actual.year, 1);

  const deptMap = new Map(state.departments.map((d) => [d.id, d]));
  const techMap = new Map(state.technicians.map((t) => [t.uid, t]));

  const savedByKey = new Map<string, ScheduleRecord>();
  const savedSorted = [...state.history].sort((a, b) => a.year - b.year || a.weekNumber - b.weekNumber);
  savedSorted.forEach((sch) => {
    savedByKey.set(`${sch.year}-${sch.weekNumber}`, sch);
  });

  const sortedTargets = [...targetWeeks].sort(compareWeekPairs);
  const firstTarget = sortedTargets[0];
  const lastTarget = sortedTargets[sortedTargets.length - 1];
  const earliestSaved = savedSorted[0] || null;

  const builtByKey = new Map<string, YearlyWeekData>();

  // If no saved schedules at all, return empty weeks
  if (!earliestSaved) {
    return targetWeeks.map((wk) => {
      const mInfo = getISOWeekMonthInfo(wk.week, wk.year);
      return {
        week: wk.week,
        year: wk.year,
        key: `${wk.year}-${wk.week}`,
        monthIndex: mInfo.monthIndex,
        monthYear: mInfo.monthYear,
        monthLabel: mInfo.monthLabel,
        startDate: mInfo.mondayStr,
        endDate: mInfo.sundayStr,
        shortDateLabel: mInfo.shortDateLabel,
        status: 'empty',
        isCurrentWeek: wk.week === actual.week && wk.year === actual.year,
        isNextWeek: wk.week === nextActual.week && wk.year === nextActual.year,
        refScheduleLabel: null,
        schedule: null,
        techCells: {},
        shiftBuckets: { shift1: [], shift2: [], shift3: [], nonshift: [] },
        leaveChips: [],
        specialOnlyChips: [],
      };
    });
  }

  // Find latest saved schedule at or before firstTarget (fallback: earliestSaved)
  const priorSaved = [...savedSorted]
    .reverse()
    .find((s) => compareWeekPairs({ week: s.weekNumber, year: s.year }, firstTarget) <= 0);

  let simStart: WeekKeyPair = priorSaved
    ? { week: priorSaved.weekNumber, year: priorSaved.year }
    : { week: earliestSaved.weekNumber, year: earliestSaved.year };

  // Safety cap so far-future targets don't run unbounded simulations
  const maxSteps = 140;
  let simHistory: ScheduleRecord[] = [...savedSorted];
  let lastSavedAnchor: ScheduleRecord | null = priorSaved || null;

  // Walk sequentially from simStart up to lastTarget
  let cur: WeekKeyPair = simStart;
  let steps = 0;
  const targetKeySet = new Set(targetWeeks.map((w) => `${w.year}-${w.week}`));

  while (compareWeekPairs(cur, lastTarget) <= 0 && steps < maxSteps) {
    const key = `${cur.year}-${cur.week}`;
    const saved = savedByKey.get(key);

    if (saved) {
      lastSavedAnchor = saved;
      if (targetKeySet.has(key)) {
        builtByKey.set(
          key,
          buildWeekDataFromSchedule(
            cur,
            'saved',
            saved,
            null,
            state,
            deptMap,
            techMap,
            actual,
            nextActual
          )
        );
      }
    } else if (lastSavedAnchor) {
      // Simulate week using latest saved schedule's active shifts & departments
      const sp = computeSpanDatesForWeek(
        cur.week,
        cur.year,
        state.scheduleSpanConfig,
        state.shifts
      );
      const activeRecurring = getActiveRecurringForWeek(state, cur.week, cur.year);
      const tempState: AppState = {
        ...state,
        history: simHistory,
      };
      const predicted = buildScheduleRecord(tempState, {
        id: `pred-${cur.year}-${cur.week}`,
        weekNumber: cur.week,
        year: cur.year,
        startDate: sp.startDate,
        endDate: sp.endDate,
        startTime: sp.startTime,
        endTime: sp.endTime,
        isCustomPeriod: false,
        customPeriodNote: '',
        deptSelections: lastSavedAnchor.deptSelections || {},
        useCustomShifts: Boolean(lastSavedAnchor.useCustomShifts),
        customShifts: lastSavedAnchor.useCustomShifts ? lastSavedAnchor.customShifts || [] : [],
        specialAssignments: activeRecurring,
        swaps: [],
        generalNote: '',
        manualNotes: {},
      });
      simHistory = [...simHistory, predicted];

      if (targetKeySet.has(key)) {
        builtByKey.set(
          key,
          buildWeekDataFromSchedule(
            cur,
            'predicted',
            predicted,
            `W#${lastSavedAnchor.weekNumber}/${lastSavedAnchor.year}`,
            state,
            deptMap,
            techMap,
            actual,
            nextActual
          )
        );
      }
    }

    cur = stepWeekPair(cur.week, cur.year, 1);
    steps += 1;
  }

  return targetWeeks.map((wk) => {
    const key = `${wk.year}-${wk.week}`;
    const existing = builtByKey.get(key);
    if (existing) return existing;
    const mInfo = getISOWeekMonthInfo(wk.week, wk.year);
    return {
      week: wk.week,
      year: wk.year,
      key,
      monthIndex: mInfo.monthIndex,
      monthYear: mInfo.monthYear,
      monthLabel: mInfo.monthLabel,
      startDate: mInfo.mondayStr,
      endDate: mInfo.sundayStr,
      shortDateLabel: mInfo.shortDateLabel,
      status: 'empty',
      isCurrentWeek: wk.week === actual.week && wk.year === actual.year,
      isNextWeek: wk.week === nextActual.week && wk.year === nextActual.year,
      refScheduleLabel: null,
      schedule: null,
      techCells: {},
      shiftBuckets: { shift1: [], shift2: [], shift3: [], nonshift: [] },
      leaveChips: [],
      specialOnlyChips: [],
    };
  });
}

export function computeYearlyTechSummaries(
  weeks: YearlyWeekData[],
  techUids: string[]
): Record<string, YearlyTechSummary> {
  const map: Record<string, YearlyTechSummary> = {};
  techUids.forEach((uid) => {
    map[uid] = { techUid: uid, s1: 0, s2: 0, s3: 0, ns: 0, ct: 0, tk: 0, changes: 0, scheduled: 0 };
  });

  weeks.forEach((w) => {
    if (w.status === 'empty') return;
    techUids.forEach((uid) => {
      const cell = w.techCells[uid];
      if (!cell) return;
      const sum = map[uid];
      if (cell.status === 'leave') {
        sum.ct += 1;
        sum.changes += 1;
        return;
      }
      if (cell.status === 'special') {
        sum.tk += 1;
        sum.changes += 1;
      } else if (
        cell.status === 'swap' ||
        cell.status === 'backup' ||
        cell.status === 'manual'
      ) {
        sum.changes += 1;
      }
      if (cell.shifts.length > 0) sum.scheduled += 1;
      cell.shifts.forEach((b) => {
        if (b === 'shift1') sum.s1 += 1;
        else if (b === 'shift2') sum.s2 += 1;
        else if (b === 'shift3') sum.s3 += 1;
        else if (b === 'nonshift') sum.ns += 1;
      });
    });
  });

  return map;
}

export function filterTechniciansForYearly(
  state: AppState,
  opts: {
    showFixed: boolean;
    showLeaders: boolean;
    searchQuery?: string;
  }
): Technician[] {
  const q = (opts.searchQuery || '').trim().toLowerCase();
  return state.technicians
    .filter((t) => {
      if (!t.isActive) return false;
      if (!opts.showFixed && t.placementMode === 'fixed') return false;
      if (!opts.showLeaders && (t.role === 'leader' || t.placementMode === 'flexible')) return false;
      if (q) {
        return (
          t.name.toLowerCase().includes(q) ||
          t.empId.toLowerCase().includes(q) ||
          (t.homeBuilding || '').toLowerCase().includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => {
      // Group regulars first, then fixed, then leaders; within each sort by homeBuilding & empId
      const rank = (t: Technician) => {
        if (t.role === 'leader' || t.placementMode === 'flexible') return 2;
        if (t.placementMode === 'fixed') return 1;
        return 0;
      };
      const dr = rank(a) - rank(b);
      if (dr !== 0) return dr;
      const db = (a.homeBuilding || '').localeCompare(b.homeBuilding || '');
      if (db !== 0) return db;
      return a.empId.localeCompare(b.empId);
    });
}

export async function exportYearlyScheduleToExcel(params: {
  weeks: YearlyWeekData[];
  technicians: Technician[];
  matrixMode: YearlyMatrixMode;
  periodLabel: string;
  summaries: Record<string, YearlyTechSummary>;
  fileName: string;
}): Promise<void> {
  const { weeks, technicians, matrixMode, periodLabel, summaries, fileName } = params;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(
    matrixMode === 'tech_x_week' ? 'Matriks Teknisi x Minggu' : 'Matriks Shift x Minggu'
  );

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };

  const monthSpans = buildMonthGroupSpans(weeks);
  const summaryCols = matrixMode === 'tech_x_week' ? ['S1', 'S2', 'S3', 'NS', 'CT', 'TK'] : [];
  const totalCols = 1 + weeks.length + summaryCols.length;

  // Row 1: Title
  ws.mergeCells(1, 1, 1, totalCols);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `JADWAL TAHUNAN TEKNISI (${matrixMode === 'tech_x_week' ? 'MATRIKS TEKNISI × WEEK' : 'MATRIKS SHIFT × WEEK'}) — ${periodLabel}`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 26;

  // Row 2: Subtitle / Legend Hint
  ws.mergeCells(2, 1, 2, totalCols);
  const subCell = ws.getCell(2, 1);
  subCell.value = `Dicetak: ${formatDateID(new Date().toISOString().slice(0, 10))} | (I) = Bagian Independen · CT = Cuti/Izin · TK = Tugas Khusus · Kolom bertanda * = Prediksi Rotasi`;
  subCell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF334155' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(2).height = 18;

  // Row 3: Month Group Header
  ws.getCell(3, 1).value = matrixMode === 'tech_x_week' ? 'TEKNISI' : 'SHIFT';
  ws.getCell(3, 1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getCell(3, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  ws.getCell(3, 1).alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getCell(3, 1).border = thinBorder;
  ws.mergeCells(3, 1, 4, 1);

  let colCursor = 2;
  monthSpans.forEach((ms) => {
    if (ms.count > 1) {
      ws.mergeCells(3, colCursor, 3, colCursor + ms.count - 1);
    }
    const mc = ws.getCell(3, colCursor);
    mc.value = ms.label.toUpperCase();
    mc.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    mc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E40AF' } };
    mc.alignment = { vertical: 'middle', horizontal: 'center' };
    for (let c = colCursor; c < colCursor + ms.count; c++) {
      ws.getCell(3, c).border = thinBorder;
    }
    colCursor += ms.count;
  });

  if (summaryCols.length > 0) {
    ws.mergeCells(3, colCursor, 3, colCursor + summaryCols.length - 1);
    const sc = ws.getCell(3, colCursor);
    sc.value = 'REKAP';
    sc.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
    sc.alignment = { vertical: 'middle', horizontal: 'center' };
    for (let i = 0; i < summaryCols.length; i++) {
      ws.getCell(3, colCursor + i).border = thinBorder;
      const sh = ws.getCell(4, colCursor + i);
      sh.value = summaryCols[i];
      sh.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
      sh.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF475569' } };
      sh.alignment = { vertical: 'middle', horizontal: 'center' };
      sh.border = thinBorder;
    }
  }
  ws.getRow(3).height = 20;

  // Row 4: Week Numbers
  weeks.forEach((w, idx) => {
    const col = 2 + idx;
    const cell = ws.getCell(4, col);
    cell.value = `W${w.week}${w.status === 'predicted' ? '*' : ''}\n${w.shortDateLabel}`;
    const bg = w.isCurrentWeek
      ? 'FF047857'
      : w.status === 'saved'
        ? 'FF1E293B'
        : w.status === 'predicted'
          ? 'FF64748B'
          : 'FF94A3B8';
    cell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = thinBorder;
  });
  ws.getRow(4).height = 28;

  // Body Rows
  let rCursor = 5;
  if (matrixMode === 'tech_x_week') {
    technicians.forEach((tech, tIdx) => {
      const nameCell = ws.getCell(rCursor, 1);
      const roleTag =
        tech.role === 'leader'
          ? ' (Leader)'
          : tech.placementMode === 'fixed'
            ? ' (Fix)'
            : '';
      nameCell.value = `${tech.name}${roleTag}`;
      nameCell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
      nameCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: tIdx % 2 === 0 ? 'FFF8FAFC' : 'FFEFF6FF' },
      };
      nameCell.alignment = { vertical: 'middle', horizontal: 'left' };
      nameCell.border = thinBorder;

      weeks.forEach((w, wIdx) => {
        const col = 2 + wIdx;
        const c = ws.getCell(rCursor, col);
        const data = w.techCells[tech.uid];
        if (!data || w.status === 'empty') {
          c.value = '-';
          c.font = { name: 'Calibri', size: 9, color: { argb: 'FF94A3B8' } };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        } else {
          const meta = YEARLY_STATUS_META[data.status];
          c.value = data.code;
          c.font = {
            name: 'Calibri',
            size: 9,
            bold: data.status !== 'normal' && data.status !== 'fixed',
            italic: w.status === 'predicted',
            color: { argb: meta.excelText },
          };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: meta.excelBg } };
        }
        c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        c.border = thinBorder;
      });

      const sum = summaries[tech.uid];
      const vals = [sum?.s1 || 0, sum?.s2 || 0, sum?.s3 || 0, sum?.ns || 0, sum?.ct || 0, sum?.tk || 0];
      vals.forEach((v, i) => {
        const sc = ws.getCell(rCursor, 2 + weeks.length + i);
        sc.value = v;
        sc.font = { name: 'Calibri', size: 9, bold: v > 0, color: { argb: v > 0 ? 'FF0F172A' : 'FF94A3B8' } };
        sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: tIdx % 2 === 0 ? 'FFFFFFFF' : 'FFF8FAFC' } };
        sc.alignment = { vertical: 'middle', horizontal: 'center' };
        sc.border = thinBorder;
      });

      ws.getRow(rCursor).height = 20;
      rCursor++;
    });
  } else {
    // Shift x Week
    const rows: { label: string; bg: string; getChips: (w: YearlyWeekData) => YearlyShiftTechChip[] }[] = [
      ...YEARLY_SHIFT_BUCKETS.map((b) => ({
        label: `${b.label} (${b.short})`,
        bg:
          b.key === 'shift1'
            ? 'FFEFF6FF'
            : b.key === 'shift2'
              ? 'FFFEFCE8'
              : b.key === 'shift3'
                ? 'FFF5F3FF'
                : 'FFF0FDFA',
        getChips: (w: YearlyWeekData) => w.shiftBuckets[b.key],
      })),
      {
        label: 'Tugas Khusus (TK)',
        bg: 'FFCCFBF1',
        getChips: (w: YearlyWeekData) => w.specialOnlyChips,
      },
      {
        label: 'Cuti / Izin (CT)',
        bg: 'FFFFE4E6',
        getChips: (w: YearlyWeekData) => w.leaveChips,
      },
    ];

    rows.forEach((rowDef) => {
      const labelCell = ws.getCell(rCursor, 1);
      labelCell.value = rowDef.label;
      labelCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      labelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowDef.bg } };
      labelCell.alignment = { vertical: 'middle', horizontal: 'left' };
      labelCell.border = thinBorder;

      let maxLines = 1;
      weeks.forEach((w, wIdx) => {
        const col = 2 + wIdx;
        const c = ws.getCell(rCursor, col);
        if (w.status === 'empty') {
          c.value = '-';
          c.font = { name: 'Calibri', size: 9, color: { argb: 'FF94A3B8' } };
          c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        } else {
          const chips = rowDef.getChips(w);
          const text = chips.length > 0 ? chips.map((ch) => ch.displayName).join('\n') : '-';
          if (chips.length > maxLines) maxLines = chips.length;
          c.value = text;
          c.font = {
            name: 'Calibri',
            size: 8.5,
            italic: w.status === 'predicted',
            color: { argb: chips.length > 0 ? 'FF0F172A' : 'FF94A3B8' },
          };
          c.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: w.status === 'predicted' ? 'FFF8FAFC' : 'FFFFFFFF' },
          };
        }
        c.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        c.border = thinBorder;
      });
      ws.getRow(rCursor).height = Math.max(22, maxLines * 14 + 6);
      rCursor++;
    });
  }

  // Column widths & frozen panes
  ws.getColumn(1).width = matrixMode === 'tech_x_week' ? 24 : 20;
  weeks.forEach((_, idx) => {
    ws.getColumn(2 + idx).width = matrixMode === 'tech_x_week' ? 8.5 : 15;
  });
  summaryCols.forEach((_, idx) => {
    ws.getColumn(2 + weeks.length + idx).width = 5.5;
  });
  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 4 }];
  ws.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: weeks.length > 26 ? 2 : 1,
    fitToHeight: 1,
  };

  // Sheet 2: Rekap & Legenda
  const ws2 = wb.addWorksheet('Rekap & Legenda');
  ws2.addRow(['LEGENDA WARNA & STATUS JADWAL TAHUNAN']);
  ws2.mergeCells(1, 1, 1, 3);
  ws2.getCell(1, 1).font = { bold: true, size: 12, color: { argb: 'FF0F172A' } };

  ws2.addRow(['Status', 'Kode / Warna', 'Keterangan']);
  ws2.getRow(2).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  for (let c = 1; c <= 3; c++) {
    ws2.getCell(2, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    ws2.getCell(2, c).border = thinBorder;
  }

  Object.entries(YEARLY_STATUS_META).forEach(([, meta]) => {
    const r = ws2.addRow([meta.label, meta.label, meta.shortDesc]);
    r.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: meta.excelBg } };
    r.getCell(2).font = { color: { argb: meta.excelText }, bold: true };
    for (let c = 1; c <= 3; c++) r.getCell(c).border = thinBorder;
  });

  ws2.addRow([]);
  const recHeader = ws2.addRow(['ID', 'Nama Teknisi', 'Gedung Utama', 'S1', 'S2', 'S3', 'NS', 'CT', 'TK', 'Total Perubahan']);
  recHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  for (let c = 1; c <= 10; c++) {
    recHeader.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    recHeader.getCell(c).border = thinBorder;
  }

  technicians.forEach((t) => {
    const s = summaries[t.uid];
    const row = ws2.addRow([
      t.empId,
      t.name,
      t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding,
      s?.s1 || 0,
      s?.s2 || 0,
      s?.s3 || 0,
      s?.ns || 0,
      s?.ct || 0,
      s?.tk || 0,
      s?.changes || 0,
    ]);
    for (let c = 1; c <= 10; c++) row.getCell(c).border = thinBorder;
  });

  ws2.columns = [
    { width: 22 },
    { width: 24 },
    { width: 42 },
    { width: 6 },
    { width: 6 },
    { width: 6 },
    { width: 6 },
    { width: 6 },
    { width: 6 },
    { width: 16 },
  ];

  const buffer = await wb.xlsx.writeBuffer();
  triggerBlobDownload(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    fileName
  );
}
