import type {
  ActivityLogCategory,
  ActivityLogEntry,
  AppLockConfig,
  AppState,
  Department,
  OutputPeriodFontSize,
  OutputPeriodPosition,
  OutputPeriodWeight,
  OutputTableStyleConfig,
  OvertimeDayType,
  OvertimeLogEntry,
  PriorityTier,
  ScheduleOvertimePlan,
  ScheduleRecord,
  ShiftDefinition,
  SwapLogEntry,
  TechLevelCategory,
  TechLevelDefinition,
  Technician,
} from '../types/schedule';
import { computeSpanDatesForWeek, getActualWeekInfo, getISOWeekInfoFromDate, getLocalDateStr, stepWeekPair } from './dates';
import { buildScheduleRecord } from './scheduler';

export const DEFAULT_TECH_LEVELS: TechLevelDefinition[] = [
  { id: 'lvl-lead', name: 'Lead', order: 1, category: 'senior' },
  { id: 'lvl-senior', name: 'Senior', order: 2, category: 'senior' },
  { id: 'lvl-middle', name: 'Middle', order: 3, category: 'middle' },
  { id: 'lvl-junior', name: 'Junior', order: 4, category: 'entry' },
];

export function inferTechLevelCategory(name: string): TechLevelCategory {
  const n = name.trim().toLowerCase();
  if (!n) return 'middle';
  if (/(lead|leader|senior|kepala|kabag|kasi|supervisor|spv|koordinator|utama|ahli)/i.test(n)) {
    return 'senior';
  }
  if (/(junior|pemula|trainee|magang|helper|asisten)/i.test(n)) {
    return 'entry';
  }
  return 'middle';
}

export function normalizeTechLevels(raw: unknown, technicians: Technician[] = []): TechLevelDefinition[] {
  const validCat = (c: unknown): TechLevelCategory =>
    c === 'senior' || c === 'middle' || c === 'entry' || c === 'neutral' ? c : 'middle';

  if (Array.isArray(raw)) {
    const seen = new Set<string>();
    const list: TechLevelDefinition[] = [];
    raw.forEach((item, idx) => {
      const r = (item && typeof item === 'object' ? item : {}) as Partial<TechLevelDefinition>;
      const name = String(r.name || '').trim();
      if (!name) return;
      const key = name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push({
        id: String(r.id || `lvl-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`),
        name,
        order: typeof r.order === 'number' ? r.order : idx + 1,
        category: r.category ? validCat(r.category) : inferTechLevelCategory(name),
      });
    });
    return list
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((item, idx) => ({ ...item, order: idx + 1 }));
  }

  // Legacy data without techLevels: check whether user already customized technician levels
  const usedNames: string[] = [];
  const seenUsed = new Set<string>();
  technicians.forEach((t) => {
    const lv = String(t.level || '').trim();
    if (lv && !seenUsed.has(lv.toLowerCase())) {
      seenUsed.add(lv.toLowerCase());
      usedNames.push(lv);
    }
  });

  const defaultByLower = new Map(DEFAULT_TECH_LEVELS.map((d) => [d.name.toLowerCase(), d]));
  const hasCustom = usedNames.some((n) => !defaultByLower.has(n.toLowerCase()));
  if (!hasCustom) {
    return DEFAULT_TECH_LEVELS.map((d) => ({ ...d }));
  }

  return usedNames
    .map((name, idx) => {
      const def = defaultByLower.get(name.toLowerCase());
      if (def) return { ...def };
      return {
        id: `lvl-migrated-${idx + 1}`,
        name,
        order: 100 + idx,
        category: inferTechLevelCategory(name),
      };
    })
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map((item, idx) => ({ ...item, order: idx + 1 }));
}

export const DEFAULT_OUTPUT_TITLE = 'JADWAL SHIFT TEKNISI PRODUKSI';

export const DEFAULT_OUTPUT_STYLE_CONFIG: OutputTableStyleConfig = {
  fontSize: 'md',
  techNameAlign: 'left',
  textTransformCols: 'normal',
  textTransformRows: 'normal',
  textTransformCells: 'normal',
  outputTitle: DEFAULT_OUTPUT_TITLE,
  periodFontSize: 'md',
  periodPosition: 'left',
  periodWeight: 'bold',
  periodTextCase: 'normal',
  periodIncludeTime: true,
  periodIncludeDayName: true,
  periodIncludeCustomNote: true,
  periodShowBox: true,
  tableScaleWidth: 100,
  tableScaleHeight: 100,
  tableFitMode: 'scale_to_container',
};

export function normalizeOutputStyleConfig(raw: unknown): OutputTableStyleConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<OutputTableStyleConfig>;
  const normalizeCase = (val: unknown) =>
    val === 'capitalize' || val === 'uppercase' ? val : 'normal';
  const normalizePeriodSize = (val: unknown): OutputPeriodFontSize =>
    val === 'sm' || val === 'lg' || val === 'xl' ? val : 'md';
  const normalizePeriodPos = (val: unknown): OutputPeriodPosition =>
    val === 'center' || val === 'right' ? val : 'left';
  const normalizePeriodWeight = (val: unknown): OutputPeriodWeight =>
    val === 'normal' || val === 'semibold' ? val : 'bold';
  const clampNum = (val: unknown, min: number, max: number, fallback: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  };
  const rawTitle = typeof r.outputTitle === 'string' ? r.outputTitle.trim() : '';

  const sanitizeMatrixMap = (obj: unknown): Record<string, number> | undefined => {
    if (!obj || typeof obj !== 'object') return undefined;
    const out: Record<string, number> = {};
    Object.entries(obj as Record<string, unknown>).forEach(([k, v]) => {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 70 && n <= 520) out[k] = Math.round(n);
    });
    return Object.keys(out).length > 0 ? out : undefined;
  };
  const sanitizeNumArr = (arr: unknown): number[] | undefined => {
    if (!Array.isArray(arr)) return undefined;
    const out = arr.map((v) => clampNum(v, 70, 560, 0));
    return out.some((x) => x > 0) ? out : undefined;
  };
  const rawCw = r.tableColWidths && typeof r.tableColWidths === 'object' ? r.tableColWidths : null;
  const cleanedCw = rawCw
    ? {
        ...(sanitizeMatrixMap(rawCw.matrix) ? { matrix: sanitizeMatrixMap(rawCw.matrix) } : {}),
        ...(sanitizeNumArr(rawCw.shiftStd) ? { shiftStd: sanitizeNumArr(rawCw.shiftStd) } : {}),
        ...(sanitizeNumArr(rawCw.shiftCompact) ? { shiftCompact: sanitizeNumArr(rawCw.shiftCompact) } : {}),
        ...(sanitizeNumArr(rawCw.deptStd) ? { deptStd: sanitizeNumArr(rawCw.deptStd) } : {}),
        ...(sanitizeNumArr(rawCw.deptCompact) ? { deptCompact: sanitizeNumArr(rawCw.deptCompact) } : {}),
      }
    : null;

  return {
    fontSize: r.fontSize === 'sm' || r.fontSize === 'lg' ? r.fontSize : 'md',
    techNameAlign:
      r.techNameAlign === 'center' || r.techNameAlign === 'right' ? r.techNameAlign : 'left',
    textTransformCols: normalizeCase(r.textTransformCols),
    textTransformRows: normalizeCase(r.textTransformRows),
    textTransformCells: normalizeCase(r.textTransformCells),
    outputTitle: rawTitle || DEFAULT_OUTPUT_TITLE,
    periodFontSize: normalizePeriodSize(r.periodFontSize),
    periodPosition: normalizePeriodPos(r.periodPosition),
    periodWeight: normalizePeriodWeight(r.periodWeight),
    periodTextCase: normalizeCase(r.periodTextCase),
    periodIncludeTime: typeof r.periodIncludeTime === 'boolean' ? r.periodIncludeTime : true,
    periodIncludeDayName: typeof r.periodIncludeDayName === 'boolean' ? r.periodIncludeDayName : true,
    periodIncludeCustomNote: typeof r.periodIncludeCustomNote === 'boolean' ? r.periodIncludeCustomNote : true,
    periodShowBox: typeof r.periodShowBox === 'boolean' ? r.periodShowBox : true,
    tableScaleWidth: clampNum(r.tableScaleWidth, 60, 140, 100),
    tableScaleHeight: clampNum(r.tableScaleHeight, 60, 160, 100),
    tableFitMode: r.tableFitMode === 'fit_container' ? 'fit_container' : 'scale_to_container',
    ...(cleanedCw && Object.keys(cleanedCw).length > 0 ? { tableColWidths: cleanedCw } : {}),
  };
}

export function createEmptyAppLock(): AppLockConfig {
  return {
    enabled: false,
    idleMinutes: 5,
    lockOnLeave: true,
    recoveryQuestion: 'Kode pabrik atau nama supervisor?',
    pinSalt: '',
    pinVerifier: '',
    wrappedDekByPin: '',
    answerSalt: '',
    answerVerifier: '',
    wrappedDekByAnswer: '',
    recoverySalt: '',
    recoveryVerifier: '',
    wrappedDekByRecovery: '',
  };
}

export function createDefaultState(): AppState {
  const departments: Department[] = [
    {
      id: 'dept-inj',
      building: 'Gedung A',
      name: 'Injection Molding',
      desc: 'Mesin cetak plastik & mold',
      order: 1,
      isActive: true,
      isFixedNoRotation: false,
      priorityTier: 'priority',
      useCustomMinMax: false,
      minTech: null,
      maxTech: null,
    },
    {
      id: 'dept-asm',
      building: 'Gedung A',
      name: 'Assembly Line',
      desc: 'Perakitan & sub-assembly',
      order: 2,
      isActive: true,
      isFixedNoRotation: false,
      priorityTier: 'normal',
      useCustomMinMax: false,
      minTech: null,
      maxTech: null,
    },
    {
      id: 'dept-fill',
      building: 'Gedung B',
      name: 'Filling & Sealing (Prioritas)',
      desc: 'Lini kritis — wajib selalu terisi teknisi',
      order: 3,
      isActive: true,
      isFixedNoRotation: false,
      priorityTier: 'critical',
      useCustomMinMax: false,
      minTech: null,
      maxTech: null,
      isIndependentTech: true,
    },
    {
      id: 'dept-pkg',
      building: 'Gedung B',
      name: 'Packaging & QC',
      desc: 'Pengemasan & inspeksi akhir',
      order: 4,
      isActive: true,
      isFixedNoRotation: false,
      priorityTier: 'priority',
      useCustomMinMax: false,
      minTech: null,
      maxTech: null,
      isIndependentTech: false,
    },
    {
      id: 'dept-crt',
      building: 'Gedung B',
      name: 'Cartoning & Palletizing',
      desc: 'Pengepakan karton sekunder',
      order: 5,
      isActive: true,
      isFixedNoRotation: false,
      priorityTier: 'normal',
      useCustomMinMax: false,
      minTech: null,
      maxTech: null,
      isIndependentTech: false,
    },
    {
      id: 'dept-utl',
      building: 'Gedung C',
      name: 'Utility & Chiller',
      desc: 'Pendingin, AHU & kelistrikan',
      order: 6,
      isActive: true,
      isFixedNoRotation: false,
      priorityTier: 'priority',
      useCustomMinMax: false,
      minTech: null,
      maxTech: null,
    },
    {
      id: 'dept-blr',
      building: 'Gedung C',
      name: 'Boiler & Compressor',
      desc: 'Steam boiler & kompresor udara',
      order: 7,
      isActive: true,
      isFixedNoRotation: false,
      priorityTier: 'normal',
      useCustomMinMax: false,
      minTech: null,
      maxTech: null,
    },
  ];

  const buildingSettings = {
    'Gedung A': { isActive: true, mergeSchedule: false, minTech: 1, maxTech: null, priorityTier: 'priority' as PriorityTier },
    'Gedung B': { isActive: true, mergeSchedule: false, minTech: 1, maxTech: null, priorityTier: 'critical' as PriorityTier },
    'Gedung C': { isActive: true, mergeSchedule: false, minTech: 1, maxTech: null, priorityTier: 'normal' as PriorityTier },
  };

  const shifts: ShiftDefinition[] = [
    { id: 'sh-s1a', code: 'S1-A', shiftGroup: 'Shift 1', name: 'Shift 1 (Pagi A)', start: '07:00', end: '15:30', color: '#2563eb', isActive: true },
    { id: 'sh-s1b', code: 'S1-B', shiftGroup: 'Shift 1', name: 'Shift 1 (Pagi Awal)', start: '06:00', end: '14:30', color: '#0284c7', isActive: true },
    { id: 'sh-s2a', code: 'S2-A', shiftGroup: 'Shift 2', name: 'Shift 2 (Sore A)', start: '14:30', end: '23:00', color: '#d97706', isActive: true },
    { id: 'sh-s2b', code: 'S2-B', shiftGroup: 'Shift 2', name: 'Shift 2 (Siang B)', start: '13:30', end: '22:00', color: '#ea580c', isActive: true },
    { id: 'sh-s3a', code: 'S3-A', shiftGroup: 'Shift 3', name: 'Shift 3 (Malam A)', start: '22:30', end: '07:00', color: '#7c3aed', isActive: true },
    { id: 'sh-s3b', code: 'S3-B', shiftGroup: 'Shift 3', name: 'Shift 3 (Malam B)', start: '23:00', end: '07:30', color: '#4f46e5', isActive: true },
    { id: 'sh-ns', code: 'NS', shiftGroup: 'Non-Shift', name: 'Non-Shift (Reguler)', start: '08:00', end: '17:00', color: '#059669', isActive: true },
  ];

  const skillCategories: Record<string, string[]> = {
    Mekanik: ['Ganti Bearing', 'Ganti Belt', 'Ganti Gear & Sproket', 'Alignment & Seal'],
    Elektrik: ['Programming PLC', 'Wiring Panel', 'Sensor & Servo', 'Troubleshooting Elektrik'],
    Utility: ['Steam / Boiler', 'Air PW (Pure Water)', 'AC / Chiller', 'Compressor'],
  };

  // 10 Teknisi: 3 Gedung A, 4 Gedung B, 2 Gedung C, 1 Leader Flexible (mengatur semua teknisi)
  const technicians: Technician[] = [
    // Gedung A (3 orang)
    {
      uid: 't1',
      empId: 'TEK-001',
      name: 'Budi Santoso',
      level: 'Senior',
      role: 'technician',
      isActive: true,
      homeBuilding: 'Gedung A',
      placementMode: 'regular',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Elektrik',
      skills: ['Programming PLC', 'Sensor & Servo'],
      placements: [
        { deptId: 'dept-inj', priority: 1, order: 1 },
        { deptId: 'dept-asm', priority: 2, order: 4 },
      ],
    },
    {
      uid: 't2',
      empId: 'TEK-002',
      name: 'Andi Wijaya',
      level: 'Middle',
      role: 'technician',
      isActive: true,
      homeBuilding: 'Gedung A',
      placementMode: 'regular',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Mekanik',
      skills: ['Ganti Bearing', 'Alignment & Seal'],
      placements: [
        { deptId: 'dept-asm', priority: 1, order: 1 },
        { deptId: 'dept-inj', priority: 2, order: 2 },
      ],
    },
    {
      uid: 't3',
      empId: 'TEK-003',
      name: 'Rizky Pratama',
      level: 'Junior',
      role: 'technician',
      isActive: true,
      homeBuilding: 'Gedung A',
      placementMode: 'regular',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Elektrik',
      skills: ['Wiring Panel'],
      placements: [
        { deptId: 'dept-inj', priority: 1, order: 3 },
        { deptId: 'dept-asm', priority: 2, order: 3 },
        { deptId: 'dept-fill', priority: 3, order: 5 },
      ],
    },
    // Gedung B (4 orang — Filling & Sealing adalah Prioritas Kritis)
    {
      uid: 't4',
      empId: 'TEK-004',
      name: 'Dedi Kurniawan',
      level: 'Senior',
      role: 'technician',
      isActive: true,
      homeBuilding: 'Gedung B',
      placementMode: 'regular',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Mekanik',
      skills: ['Ganti Gear & Sproket', 'Alignment & Seal'],
      placements: [
        { deptId: 'dept-fill', priority: 1, order: 1 },
        { deptId: 'dept-pkg', priority: 2, order: 3 },
      ],
    },
    {
      uid: 't5',
      empId: 'TEK-005',
      name: 'Eko Prasetyo',
      level: 'Senior',
      role: 'technician',
      isActive: true,
      homeBuilding: 'Gedung B',
      placementMode: 'regular',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Elektrik',
      skills: ['Programming PLC', 'Sensor & Servo'],
      placements: [
        { deptId: 'dept-fill', priority: 1, order: 2 },
        { deptId: 'dept-pkg', priority: 2, order: 4 },
        { deptId: 'dept-crt', priority: 3, order: 3 },
      ],
    },
    {
      uid: 't6',
      empId: 'TEK-006',
      name: 'Hendra Gunawan',
      level: 'Middle',
      role: 'technician',
      isActive: true,
      homeBuilding: 'Gedung B',
      placementMode: 'regular',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Mekanik',
      skills: ['Ganti Belt', 'Ganti Bearing'],
      placements: [
        { deptId: 'dept-pkg', priority: 1, order: 1 },
        { deptId: 'dept-fill', priority: 2, order: 3 },
        { deptId: 'dept-crt', priority: 2, order: 1 },
      ],
    },
    {
      uid: 't7',
      empId: 'TEK-007',
      name: 'Ilham Maulana',
      level: 'Middle',
      role: 'technician',
      isActive: true,
      homeBuilding: 'Gedung B',
      placementMode: 'regular',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Elektrik',
      skills: ['Wiring Panel', 'Troubleshooting Elektrik'],
      placements: [
        { deptId: 'dept-pkg', priority: 1, order: 2 },
        { deptId: 'dept-crt', priority: 2, order: 2 },
        { deptId: 'dept-fill', priority: 3, order: 4 },
      ],
    },
    // Gedung C (2 orang)
    {
      uid: 't8',
      empId: 'TEK-008',
      name: 'Joko Susilo',
      level: 'Senior',
      role: 'technician',
      isActive: true,
      homeBuilding: 'Gedung C',
      placementMode: 'regular',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Utility',
      skills: ['Steam / Boiler', 'AC / Chiller'],
      placements: [
        { deptId: 'dept-utl', priority: 1, order: 1 },
        { deptId: 'dept-blr', priority: 2, order: 2 },
      ],
    },
    {
      uid: 't9',
      empId: 'TEK-009',
      name: 'Kevin Permana',
      level: 'Middle',
      role: 'technician',
      isActive: true,
      homeBuilding: 'Gedung C',
      placementMode: 'regular',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Utility',
      skills: ['Compressor', 'AC / Chiller'],
      placements: [
        { deptId: 'dept-blr', priority: 1, order: 1 },
        { deptId: 'dept-utl', priority: 2, order: 2 },
      ],
    },
    // 1 Leader Flexible (mengatur semua teknisi lintas gedung)
    {
      uid: 't10',
      empId: 'LDR-001',
      name: 'Fajar Nugroho',
      level: 'Lead',
      role: 'leader',
      isActive: true,
      homeBuilding: 'ALL',
      placementMode: 'flexible',
      fixedDeptId: '',
      fixedShiftId: '',
      specialty: 'Elektrik',
      skills: ['Programming PLC', 'Troubleshooting Elektrik', 'Alignment & Seal', 'AC / Chiller'],
      placements: [],
    },
  ];

  const scheduleSpanConfig = {
    startDayOffset: -1,
    startShiftId: 'sh-s3a',
    startTime: '22:30',
    endDayOffset: 4,
    endShiftId: 'sh-s2a',
    endTime: '23:00',
  };

  const backupConfig = {
    enabled: true,
    intervalMinutes: 30,
    maxInternalSnapshots: 15,
    filePrefix: 'backup-jadwal-teknisi',
    overwriteSingle: false,
    autoDownloadFallback: false,
    encryptBackups: true,
    lastBackupAt: null,
    dirName: '',
  };

  const actual = getActualWeekInfo();
  const p2 = stepWeekPair(actual.week, actual.year, -2);
  const p1 = stepWeekPair(actual.week, actual.year, -1);

  const state: AppState = {
    version: 14,
    departments,
    buildingSettings,
    shifts,
    skillCategories,
    scheduleSpanConfig,
    backupConfig,
    appLock: createEmptyAppLock(),
    rotationDirection: 'forward',
    defaultOutputMode: 'matrix',
    outputStyleConfig: { ...DEFAULT_OUTPUT_STYLE_CONFIG },
    techLevels: DEFAULT_TECH_LEVELS.map((d) => ({ ...d })),
    enableLevelRiskCheck: true,
    technicians,
    deptLocks: {
      'dept-inj': true,
      'dept-asm': true,
      'dept-fill': true,
      'dept-pkg': true,
      'dept-crt': true,
      'dept-utl': true,
      'dept-blr': true,
    },
    recurringSpecials: [],
    manualRotationOverrides: {},
    history: [],
    swapLogs: [],
    specialLogs: [],
    overtimeLogs: [],
    overtimeReviewThresholdCount: 6,
    overtimeReviewThresholdHours: 36,
    activityLogs: [],
    activeScheduleId: null,
  };

  const defaultSelections: Record<string, string[]> = {
    'dept-inj': ['sh-s1a', 'sh-s2a', 'sh-s3a'],
    'dept-asm': ['sh-s1a', 'sh-s2a'],
    'dept-fill': ['sh-s1a', 'sh-s2a', 'sh-s3a'],
    'dept-pkg': ['sh-s1a', 'sh-s2a'],
    'dept-crt': ['sh-s1a'],
    'dept-utl': ['sh-s1a', 'sh-s2a'],
    'dept-blr': ['sh-s1a', 'sh-s2a'],
  };

  const sp2 = computeSpanDatesForWeek(p2.week, p2.year, scheduleSpanConfig, shifts);
  const w2 = buildScheduleRecord(state, {
    id: `sch-w${p2.week}-${p2.year}`,
    weekNumber: p2.week,
    year: p2.year,
    startDate: sp2.startDate,
    endDate: sp2.endDate,
    startTime: sp2.startTime,
    endTime: sp2.endTime,
    deptSelections: defaultSelections,
  });
  state.history.push(w2);

  const sp1 = computeSpanDatesForWeek(p1.week, p1.year, scheduleSpanConfig, shifts);
  const w1 = buildScheduleRecord(state, {
    id: `sch-w${p1.week}-${p1.year}`,
    weekNumber: p1.week,
    year: p1.year,
    startDate: sp1.startDate,
    endDate: sp1.endDate,
    startTime: sp1.startTime,
    endTime: sp1.endTime,
    deptSelections: defaultSelections,
  });
  state.history.push(w1);
  state.activeScheduleId = w1.id;

  return state;
}

function sanitizeJsonNode(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonNode(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([k, v]) => {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
      out[k] = sanitizeJsonNode(v);
    });
    return out;
  }
  return value;
}

export function normalizeStateData(raw: unknown): AppState {
  const sanitized = sanitizeJsonNode(raw);
  const p = (sanitized && typeof sanitized === 'object' ? sanitized : {}) as Record<string, unknown>;
  const def = createDefaultState();

  const buildingSettings = (p.buildingSettings && typeof p.buildingSettings === 'object'
    ? p.buildingSettings
    : {}) as AppState['buildingSettings'];

  const departments = (Array.isArray(p.departments) ? p.departments : def.departments).map((d) => {
    const rawDept = (d && typeof d === 'object' ? d : {}) as Partial<Department> & { useCustomMinMax?: boolean };
    const tier: PriorityTier =
      rawDept.priorityTier === 'critical' || rawDept.priorityTier === 'priority' || rawDept.priorityTier === 'normal'
        ? rawDept.priorityTier
        : 'normal';
    const bName = rawDept.building || 'Gedung A';
    if (!buildingSettings[bName]) {
      buildingSettings[bName] = { isActive: true, mergeSchedule: false, minTech: 1, maxTech: null, priorityTier: tier };
    }
    return {
      id: rawDept.id || `dept-${Math.random().toString(36).slice(2, 7)}`,
      building: bName,
      name: rawDept.name || 'Bagian Produksi',
      desc: rawDept.desc || '',
      order: typeof rawDept.order === 'number' ? rawDept.order : 99,
      isActive: typeof rawDept.isActive === 'boolean' ? rawDept.isActive : true,
      isFixedNoRotation: Boolean(rawDept.isFixedNoRotation),
      priorityTier: tier,
      useCustomMinMax: false,
      minTech: null,
      maxTech: null,
      isIndependentTech:
        typeof rawDept.isIndependentTech === 'boolean'
          ? rawDept.isIndependentTech
          : Boolean(rawDept.useCustomMinMax && tier === 'critical'),
    };
  });

  Object.entries(buildingSettings).forEach(([bName, bs]) => {
    if (bs.minTech === undefined) bs.minTech = 1;
    if (bs.maxTech === undefined) bs.maxTech = null;
    if (bs.priorityTier !== 'critical' && bs.priorityTier !== 'priority' && bs.priorityTier !== 'normal') {
      const bDepts = departments.filter((d) => d.building === bName);
      bs.priorityTier = bDepts.some((d) => d.priorityTier === 'critical')
        ? 'critical'
        : bDepts.some((d) => d.priorityTier === 'priority')
          ? 'priority'
          : 'normal';
    }
  });

  const shifts = (Array.isArray(p.shifts) ? p.shifts : def.shifts).map((s) => {
    const sh = s as Partial<ShiftDefinition>;
    return {
      id: sh.id || `sh-${Math.random().toString(36).slice(2, 7)}`,
      code: sh.code || 'SH',
      shiftGroup: sh.shiftGroup || 'Shift 1',
      name: sh.name || 'Shift',
      start: sh.start || '07:00',
      end: sh.end || '15:30',
      color: sh.color || '#2563eb',
      isActive: typeof sh.isActive === 'boolean' ? sh.isActive : true,
    };
  });

  const technicians = (Array.isArray(p.technicians) ? p.technicians : def.technicians).map((t) => {
    const tech = t as Partial<Technician>;
    return {
      uid: tech.uid || `t-${Math.random().toString(36).slice(2, 7)}`,
      empId: tech.empId || 'TEK-000',
      name: tech.name || 'Teknisi',
      level: tech.level || 'Middle',
      role: tech.role === 'leader' ? ('leader' as const) : ('technician' as const),
      isActive: typeof tech.isActive === 'boolean' ? tech.isActive : true,
      homeBuilding: tech.homeBuilding || 'Gedung A',
      placementMode:
        tech.placementMode === 'flexible' || tech.placementMode === 'fixed' ? tech.placementMode : ('regular' as const),
      fixedDeptId: tech.fixedDeptId || '',
      fixedShiftId: tech.fixedShiftId || '',
      specialty: tech.specialty || 'Mekanik',
      skills: Array.isArray(tech.skills) ? tech.skills : [],
      placements: Array.isArray(tech.placements) ? tech.placements : [],
    };
  });

  const history = (Array.isArray(p.history) ? p.history : []).map((h) => {
    const rec = h as Partial<ScheduleRecord>;
    const baseAssignments = Array.isArray(rec.baseAssignments)
      ? rec.baseAssignments.map((a) => ({
          ...a,
          stableKey:
            a.stableKey ||
            `${a.deptId}::${a.shiftId || a.manualShiftLabel || 'manual'}::${a.techUid}`,
        }))
      : [];
    const customShifts: ShiftDefinition[] = Array.isArray(rec.customShifts)
      ? rec.customShifts.map((cs, cIdx) => {
          const item = (cs && typeof cs === 'object' ? cs : {}) as Partial<ShiftDefinition>;
          return {
            id: item.id || `csh-${idxOrRand(cIdx)}`,
            code: item.code || 'CSH',
            shiftGroup: item.shiftGroup || 'Shift 1',
            name: item.name || 'Shift Custom',
            start: item.start || '07:00',
            end: item.end || '15:30',
            color: item.color || '#0284c7',
            isActive: item.isActive !== false,
          };
        })
      : [];
    return {
      id: rec.id || `sch-${Math.random().toString(36).slice(2, 7)}`,
      weekNumber: rec.weekNumber || getActualWeekInfo().week,
      year: rec.year || getActualWeekInfo().year,
      startDate: rec.startDate || '',
      endDate: rec.endDate || '',
      startTime: rec.startTime || '22:30',
      endTime: rec.endTime || '23:00',
      isCustomPeriod: Boolean(rec.isCustomPeriod),
      customPeriodNote: rec.customPeriodNote || '',
      deptSelections: rec.deptSelections || {},
      ...(Boolean(rec.useCustomShifts) || customShifts.length > 0
        ? { useCustomShifts: Boolean(rec.useCustomShifts), customShifts }
        : {}),
      mergedBuildings: rec.mergedBuildings || {},
      specialAssignments: Array.isArray(rec.specialAssignments)
        ? rec.specialAssignments.map((sa) => ({ ...sa, kind: sa.kind === 'leave' ? ('leave' as const) : ('special' as const) }))
        : [],
      baseAssignments,
      swaps: Array.isArray(rec.swaps) ? rec.swaps : [],
      generalNote: typeof rec.generalNote === 'string' ? rec.generalNote : '',
      ...(Array.isArray(rec.generalNoteColumns)
        ? { generalNoteColumns: rec.generalNoteColumns.map((c) => (typeof c === 'string' ? c : '')) }
        : {}),
      ...(rec.generalNotePosition === 'right' ? { generalNotePosition: 'right' as const } : {}),
      manualNotes: rec.manualNotes || {},
      ...(Array.isArray(rec.autoCustomShiftNoteKeys)
        ? { autoCustomShiftNoteKeys: rec.autoCustomShiftNoteKeys.filter((k): k is string => typeof k === 'string') }
        : {}),
      createdAt: rec.createdAt || new Date().toISOString(),
      ...(rec.updatedAt ? { updatedAt: String(rec.updatedAt) } : {}),
      ...(Array.isArray(rec.changeLog)
        ? {
            changeLog: rec.changeLog
              .filter((c) => c && typeof c === 'object')
              .map((c, cIdx) => {
                const ce = c as unknown as Record<string, unknown>;
                const validCats = [
                  'generate',
                  'edit_jadwal',
                  'quick_edit',
                  'tukar_shift',
                  'lembur',
                  'catatan',
                  'histori',
                ];
                const cat = validCats.includes(String(ce.category))
                  ? (String(ce.category) as NonNullable<ScheduleRecord['changeLog']>[number]['category'])
                  : 'edit_jadwal';
                return {
                  id: String(ce.id || `chg-${cIdx}-${Math.random().toString(36).slice(2, 6)}`),
                  timestamp: String(ce.timestamp || rec.createdAt || new Date().toISOString()),
                  category: cat,
                  action: String(ce.action || 'Perubahan Jadwal'),
                  detail: String(ce.detail || ''),
                };
              }),
          }
        : {}),
      warnings: Array.isArray(rec.warnings) ? rec.warnings : [],
      ...(rec.canonicalRotation && typeof rec.canonicalRotation === 'object'
        ? { canonicalRotation: rec.canonicalRotation }
        : {}),
      ...(Array.isArray(rec.overtimes) && rec.overtimes.length > 0
        ? {
            overtimes: rec.overtimes
              .filter((op): op is ScheduleOvertimePlan => Boolean(op && typeof op === 'object'))
              .map((op) => {
                const validDays: OvertimeDayType[] = [
                  'Senin',
                  'Selasa',
                  'Rabu',
                  'Kamis',
                  'Jumat',
                  'Sabtu',
                  'Minggu',
                ];
                const dayType: OvertimeDayType = validDays.includes(op.dayType) ? op.dayType : 'Sabtu';
                return {
                  id: String(op.id || `otp-${Math.random().toString(36).slice(2, 7)}`),
                  dayType,
                  startDate: String(op.startDate || rec.endDate || ''),
                  startTime: String(op.startTime || '07:00'),
                  endDate: String(op.endDate || op.startDate || rec.endDate || ''),
                  endTime: String(op.endTime || '17:00'),
                  reason: String(op.reason || 'Lembur Produksi'),
                  deptSelections: op.deptSelections && typeof op.deptSelections === 'object' ? op.deptSelections : {},
                  ...(op.useCustomShifts ? { useCustomShifts: true } : {}),
                  ...(Array.isArray(op.customShifts) && op.customShifts.length > 0
                    ? { customShifts: op.customShifts }
                    : {}),
                  assignments: Array.isArray(op.assignments)
                    ? op.assignments.map((oa) => ({
                        id: String(oa.id || `ota-${Math.random().toString(36).slice(2, 7)}`),
                        logId: String(oa.logId || `ot-${Math.random().toString(36).slice(2, 7)}`),
                        deptId: String(oa.deptId || ''),
                        ...(Array.isArray(oa.deptIds) ? { deptIds: oa.deptIds.map(String) } : {}),
                        deptLabel: String(oa.deptLabel || '-'),
                        buildingName: String(oa.buildingName || '-'),
                        ...(oa.isMergedBuildingSlot ? { isMergedBuildingSlot: true } : {}),
                        shiftId: String(oa.shiftId || ''),
                        shiftLabel: String(oa.shiftLabel || '-'),
                        startTime: String(oa.startTime || '07:00'),
                        endTime: String(oa.endTime || '15:30'),
                        techUid: String(oa.techUid || ''),
                        note: String(oa.note || ''),
                      }))
                    : [],
                  createdAt: String(op.createdAt || new Date().toISOString()),
                  ...(op.updatedAt ? { updatedAt: String(op.updatedAt) } : {}),
                };
              }),
          }
        : {}),
    };
  });

  // Migrate legacy v13 swapLogs (strip summaryHtml, keep safe structured steps)
  const swapLogs: SwapLogEntry[] = (Array.isArray(p.swapLogs) ? p.swapLogs : []).map((l) => {
    const entry = l as Record<string, unknown>;
    return {
      id: String(entry.id || `sw-${Math.random().toString(36).slice(2, 7)}`),
      scheduleId: String(entry.scheduleId || ''),
      weekNumber: Number(entry.weekNumber || 1),
      year: Number(entry.year || getActualWeekInfo().year),
      steps: Array.isArray(entry.steps) ? (entry.steps as SwapLogEntry['steps']) : [],
      note: String(entry.note || ''),
      status: entry.status === 'Dibatalkan' ? 'Dibatalkan' : 'Aktif',
      timestamp: String(entry.timestamp || new Date().toISOString()),
    };
  });

  const rawLock = (p.appLock && typeof p.appLock === 'object' ? p.appLock : {}) as Partial<AppLockConfig>;
  const hasModernCryptoLock = Boolean(rawLock.pinVerifier && rawLock.wrappedDekByPin);
  const appLock: AppLockConfig = hasModernCryptoLock
    ? {
        enabled: Boolean(rawLock.enabled),
        idleMinutes: typeof rawLock.idleMinutes === 'number' ? rawLock.idleMinutes : 5,
        lockOnLeave: rawLock.lockOnLeave !== false,
        recoveryQuestion: rawLock.recoveryQuestion || 'Kode pabrik atau nama supervisor?',
        pinSalt: rawLock.pinSalt || '',
        pinVerifier: rawLock.pinVerifier || '',
        wrappedDekByPin: rawLock.wrappedDekByPin || '',
        answerSalt: rawLock.answerSalt || '',
        answerVerifier: rawLock.answerVerifier || '',
        wrappedDekByAnswer: rawLock.wrappedDekByAnswer || '',
        recoverySalt: rawLock.recoverySalt || '',
        recoveryVerifier: rawLock.recoveryVerifier || '',
        wrappedDekByRecovery: rawLock.wrappedDekByRecovery || '',
      }
    : createEmptyAppLock();

  const rawBk = (p.backupConfig && typeof p.backupConfig === 'object' ? p.backupConfig : {}) as Partial<AppState['backupConfig']>;

  return {
    version: 14,
    departments,
    buildingSettings,
    shifts,
    skillCategories: (p.skillCategories && typeof p.skillCategories === 'object'
      ? p.skillCategories
      : def.skillCategories) as Record<string, string[]>,
    scheduleSpanConfig: (p.scheduleSpanConfig && typeof p.scheduleSpanConfig === 'object'
      ? p.scheduleSpanConfig
      : def.scheduleSpanConfig) as AppState['scheduleSpanConfig'],
    backupConfig: {
      enabled: rawBk.enabled !== false,
      intervalMinutes: Number(rawBk.intervalMinutes || 30),
      maxInternalSnapshots: Number(rawBk.maxInternalSnapshots || 15),
      filePrefix: rawBk.filePrefix || 'backup-jadwal-teknisi',
      overwriteSingle: Boolean(rawBk.overwriteSingle),
      autoDownloadFallback: Boolean(rawBk.autoDownloadFallback),
      encryptBackups: rawBk.encryptBackups !== false,
      lastBackupAt: rawBk.lastBackupAt || null,
      dirName: rawBk.dirName || '',
    },
    appLock,
    rotationDirection: p.rotationDirection === 'backward' ? 'backward' : 'forward',
    defaultOutputMode:
      p.defaultOutputMode === 'dept' || p.defaultOutputMode === 'shift' ? p.defaultOutputMode : 'matrix',
    outputStyleConfig: normalizeOutputStyleConfig(p.outputStyleConfig),
    techLevels: normalizeTechLevels(p.techLevels, technicians),
    enableLevelRiskCheck: typeof p.enableLevelRiskCheck === 'boolean' ? p.enableLevelRiskCheck : true,
    technicians,
    deptLocks: (p.deptLocks && typeof p.deptLocks === 'object' ? p.deptLocks : def.deptLocks) as Record<string, boolean>,
    recurringSpecials: Array.isArray(p.recurringSpecials)
      ? (p.recurringSpecials as AppState['recurringSpecials']).map((sa) => ({
          ...sa,
          kind: sa.kind === 'leave' ? ('leave' as const) : ('special' as const),
        }))
      : [],
    manualRotationOverrides:
      p.manualRotationOverrides && typeof p.manualRotationOverrides === 'object'
        ? (p.manualRotationOverrides as AppState['manualRotationOverrides'])
        : {},
    history,
    swapLogs,
    specialLogs: Array.isArray(p.specialLogs)
      ? (p.specialLogs as AppState['specialLogs'])
          .filter((sl) => sl && sl.status !== 'Dihapus')
          .map((sl) => ({
            ...sl,
            kind: sl.kind === 'leave' ? ('leave' as const) : ('special' as const),
          }))
      : [],
    overtimeLogs: Array.isArray(p.overtimeLogs)
      ? (p.overtimeLogs as Partial<OvertimeLogEntry>[]).map((ol, idx) => {
          const date = String(ol.date || getLocalDateStr());
          const info = getISOWeekInfoFromDate(date);
          const validDays: OvertimeDayType[] = [
            'Senin',
            'Selasa',
            'Rabu',
            'Kamis',
            'Jumat',
            'Sabtu',
            'Minggu',
          ];
          const dayType: OvertimeDayType =
            ol.dayType && validDays.includes(ol.dayType)
              ? ol.dayType
              : validDays.includes(info.dayName as OvertimeDayType)
                ? (info.dayName as OvertimeDayType)
                : 'Sabtu';
          const status =
            ol.status === 'Selesai' || ol.status === 'Dibatalkan' ? ol.status : ('Terjadwal' as const);
          return {
            id: String(ol.id || `ot-${idx}-${Math.random().toString(36).slice(2, 6)}`),
            techUid: String(ol.techUid || ''),
            date,
            dayType,
            weekNumber: Number(ol.weekNumber || info.week),
            year: Number(ol.year || info.year),
            deptId: String(ol.deptId || ''),
            building: String(ol.building || ''),
            startTime: String(ol.startTime || '08:00'),
            endTime: String(ol.endTime || '16:00'),
            durationHours: typeof ol.durationHours === 'number' && ol.durationHours > 0 ? ol.durationHours : 8,
            reason: String(ol.reason || ''),
            note: String(ol.note || ''),
            status,
            createdAt: String(ol.createdAt || new Date().toISOString()),
            ...(ol.updatedAt ? { updatedAt: String(ol.updatedAt) } : {}),
            ...(ol.sourceScheduleId ? { sourceScheduleId: String(ol.sourceScheduleId) } : {}),
            ...(ol.sourceOvertimePlanId ? { sourceOvertimePlanId: String(ol.sourceOvertimePlanId) } : {}),
            ...(ol.sourceOvertimeAssignmentId
              ? { sourceOvertimeAssignmentId: String(ol.sourceOvertimeAssignmentId) }
              : {}),
            ...(Array.isArray(ol.sourceOvertimeAssignmentIds) && ol.sourceOvertimeAssignmentIds.length > 0
              ? { sourceOvertimeAssignmentIds: ol.sourceOvertimeAssignmentIds.map(String) }
              : {}),
          };
        })
      : [],
    overtimeReviewThresholdCount:
      typeof p.overtimeReviewThresholdCount === 'number' && p.overtimeReviewThresholdCount >= 1
        ? p.overtimeReviewThresholdCount
        : 6,
    overtimeReviewThresholdHours:
      typeof p.overtimeReviewThresholdHours === 'number' && p.overtimeReviewThresholdHours >= 1
        ? p.overtimeReviewThresholdHours
        : 36,
    activityLogs: Array.isArray(p.activityLogs)
      ? (p.activityLogs as Partial<ActivityLogEntry>[])
          .map((al, idx) => {
            const cat = al.category;
            const validCat: ActivityLogCategory =
              cat === 'jadwal' ||
              cat === 'master' ||
              cat === 'rotasi' ||
              cat === 'tukar_shift' ||
              cat === 'lembur' ||
              cat === 'keamanan' ||
              cat === 'pengaturan' ||
              cat === 'backup' ||
              cat === 'ekspor'
                ? cat
                : 'pengaturan';
            return {
              id: String(al.id || `act-${idx}-${Math.random().toString(36).slice(2, 6)}`),
              timestamp: String(al.timestamp || new Date().toISOString()),
              category: validCat,
              action: String(al.action || 'Aktivitas Aplikasi'),
              detail: String(al.detail || '-'),
            };
          })
          .slice(0, 500)
      : [],
    activeScheduleId: typeof p.activeScheduleId === 'string' ? p.activeScheduleId : history[history.length - 1]?.id || null,
  };
}

function idxOrRand(idx: number): string {
  return `${idx}-${Math.random().toString(36).slice(2, 6)}`;
}
