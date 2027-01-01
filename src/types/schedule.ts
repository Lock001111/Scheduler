export type PriorityTier = 'critical' | 'priority' | 'normal';
export type PlacementMode = 'regular' | 'flexible' | 'fixed';
export type TechRole = 'leader' | 'technician';
export type RotationDirection = 'forward' | 'backward';
export type OutputMode = 'matrix' | 'dept' | 'shift';
export type OutputTableTextSize = 'sm' | 'md' | 'lg';
export type OutputTextAlign = 'left' | 'center' | 'right';
export type OutputTextCase = 'normal' | 'capitalize' | 'uppercase';
export type OutputPeriodFontSize = 'sm' | 'md' | 'lg' | 'xl';
export type OutputPeriodPosition = 'left' | 'center' | 'right';
export type OutputPeriodWeight = 'normal' | 'semibold' | 'bold';
export type OutputTableFitMode = 'scale_to_container' | 'fit_container';
export type GeneralNotePosition = 'bottom' | 'right';
export type TechLevelCategory = 'senior' | 'middle' | 'entry' | 'neutral';

export interface TechLevelDefinition {
  id: string;
  name: string;
  order: number;
  category: TechLevelCategory;
}

export interface OutputTableColWidths {
  matrix?: Record<string, number>; // key: 'shift' | 'bldg:<name>' | 'dept:<id>'
  shiftStd?: number[];
  shiftCompact?: number[];
  deptStd?: number[];
  deptCompact?: number[];
}

export interface OutputTableStyleConfig {
  fontSize: OutputTableTextSize;
  techNameAlign: OutputTextAlign;
  textTransformCols: OutputTextCase;
  textTransformRows: OutputTextCase;
  textTransformCells: OutputTextCase;
  outputTitle: string;
  periodFontSize: OutputPeriodFontSize;
  periodPosition: OutputPeriodPosition;
  periodWeight: OutputPeriodWeight;
  periodTextCase: OutputTextCase;
  periodIncludeTime: boolean;
  periodIncludeDayName: boolean;
  periodIncludeCustomNote: boolean;
  periodShowBox: boolean;
  tableScaleWidth?: number; // 60..140 (percent)
  tableScaleHeight?: number; // 60..160 (percent)
  tableFitMode?: OutputTableFitMode; // 'scale_to_container' | 'fit_container'
  tableColWidths?: OutputTableColWidths;
}

export interface OutputDisplayOptions {
  showRangkap: boolean;
  showRotationAndMeta: boolean;
  showSwapStatus: boolean;
  showDeptPriority?: boolean;
}

export interface Department {
  id: string;
  building: string;
  name: string;
  desc: string;
  order: number;
  isActive: boolean;
  isFixedNoRotation: boolean;
  priorityTier: PriorityTier;
  useCustomMinMax?: boolean;
  minTech?: number | null;
  maxTech?: number | null;
  isIndependentTech?: boolean;
}

export interface BuildingSetting {
  isActive: boolean;
  mergeSchedule: boolean;
  minTech: number | null;
  maxTech: number | null;
  priorityTier?: PriorityTier;
}

export interface ShiftDefinition {
  id: string;
  code: string;
  shiftGroup: string;
  name: string;
  start: string;
  end: string;
  color: string;
  isActive: boolean;
}

export interface TechPlacement {
  deptId: string;
  priority: 1 | 2 | 3;
  order: number;
}

export interface Technician {
  uid: string;
  empId: string;
  name: string;
  level: string;
  role: TechRole;
  isActive: boolean;
  homeBuilding: string; // 'ALL' for cross-building/leader or building name
  placementMode: PlacementMode;
  fixedDeptId: string;
  fixedShiftId: string;
  specialty: string;
  skills: string[];
  placements: TechPlacement[];
}

export interface SpecialAssignment {
  id: string;
  slotId: string;
  kind: 'special' | 'leave';
  techUid: string;
  deptId: string;
  leaveReason?: string;
  mode: 'shift' | 'manual';
  shiftId: string;
  manualLabel?: string;
  manualStart?: string;
  manualEnd?: string;
  durationWeeks: number;
  startWeek: number;
  startYear: number;
  needReplacement: boolean;
  replacementTechUid: string; // 'auto' or techUid
  note: string;
}

export interface ScheduleAssignment {
  slotId: string;
  stableKey: string;
  deptId: string;
  shiftId: string | null;
  manualShiftLabel?: string;
  manualStart?: string;
  manualEnd?: string;
  techUid: string;
  isFixed?: boolean;
  isSpecial?: boolean;
  specialNote?: string;
  isBackup?: boolean;
  backupMode?: 'backup' | 'move';
  isFlexible?: boolean;
  isRangkap?: boolean;
  isCrossBuilding?: boolean;
  isMergedBuildingSlot?: boolean;
  buildingName?: string;
  replacingForName?: string;
  shortRestWarning?: string;
  logicalShiftGroup?: 'shift1' | 'shift2' | 'shift3' | 'nonshift';
  logicalSlotRank?: number;
  logicalSlotTotal?: number;
}

export interface EffectiveAssignment extends ScheduleAssignment {
  swappedFromDeptId: string | null;
  swappedTakenFromUid: string | null;
  swapNote: string;
}

export interface SwapRecord {
  id: string;
  participants: string[];
  note: string;
  timestamp: string;
}

export interface SwapStepDetail {
  techUid: string;
  techName: string;
  fromLocation: string;
  fromShift: string;
  toTechUid: string;
  toTechName: string;
}

export interface SwapLogEntry {
  id: string;
  scheduleId: string;
  weekNumber: number;
  year: number;
  steps: SwapStepDetail[];
  note: string;
  status: 'Aktif' | 'Dibatalkan';
  timestamp: string;
}

export interface SpecialLogEntry {
  id: string;
  saId: string;
  kind: 'special' | 'leave';
  techUid: string;
  techName: string;
  deptName: string;
  timeInfo: string;
  durationWeeks: number;
  startWeek: number;
  startYear: number;
  replacementText: string;
  note: string;
  status: 'Aktif' | 'Selesai' | 'Dihapus';
  timestamp: string;
}

export interface ManualRotationSlotEntry {
  logicalShiftGroup: 'shift1' | 'shift2' | 'shift3' | 'nonshift';
  logicalSlotRank: number;
  logicalSlotTotal: number;
  building: string;
  scope: 'this_week' | 'future';
}

export type ScheduleChangeCategory =
  | 'generate'
  | 'edit_jadwal'
  | 'quick_edit'
  | 'tukar_shift'
  | 'lembur'
  | 'catatan'
  | 'histori';

export interface ScheduleChangeLogEntry {
  id: string;
  timestamp: string;
  category: ScheduleChangeCategory;
  action: string;
  detail: string;
}

export interface ScheduleRecord {
  id: string;
  weekNumber: number;
  year: number;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  isCustomPeriod: boolean;
  customPeriodNote: string;
  deptSelections: Record<string, string[]>;
  useCustomShifts?: boolean;
  customShifts?: ShiftDefinition[];
  mergedBuildings: Record<string, boolean>;
  specialAssignments: SpecialAssignment[];
  baseAssignments: ScheduleAssignment[];
  swaps: SwapRecord[];
  generalNote: string;
  generalNoteColumns?: string[];
  generalNotePosition?: GeneralNotePosition;
  manualNotes: Record<string, string>; // keyed by stableKey (fallback slotId)
  autoCustomShiftNoteKeys?: string[];
  createdAt: string;
  updatedAt?: string;
  changeLog?: ScheduleChangeLogEntry[];
  warnings?: string[];
  canonicalRotation?: Record<string, {
    logicalShiftGroup: 'shift1' | 'shift2' | 'shift3' | 'nonshift';
    logicalSlotRank: number;
    logicalSlotTotal: number;
  }>;
  overtimes?: ScheduleOvertimePlan[];
}

export interface ScheduleSpanConfig {
  startDayOffset: number;
  startShiftId: string;
  startTime: string;
  endDayOffset: number;
  endShiftId: string;
  endTime: string;
}

export interface BackupConfig {
  enabled: boolean;
  intervalMinutes: number;
  maxInternalSnapshots: number;
  filePrefix: string;
  overwriteSingle: boolean;
  autoDownloadFallback: boolean;
  encryptBackups: boolean;
  lastBackupAt: string | null;
  dirName: string;
}

export interface AppLockConfig {
  enabled: boolean;
  idleMinutes: number;
  lockOnLeave: boolean;
  recoveryQuestion: string;
  pinSalt: string;
  pinVerifier: string;
  wrappedDekByPin: string;
  answerSalt: string;
  answerVerifier: string;
  wrappedDekByAnswer: string;
  recoverySalt: string;
  recoveryVerifier: string;
  wrappedDekByRecovery: string;
}

export interface AppState {
  version: number;
  departments: Department[];
  buildingSettings: Record<string, BuildingSetting>;
  shifts: ShiftDefinition[];
  skillCategories: Record<string, string[]>;
  scheduleSpanConfig: ScheduleSpanConfig;
  backupConfig: BackupConfig;
  appLock: AppLockConfig;
  rotationDirection: RotationDirection;
  defaultOutputMode: OutputMode;
  outputStyleConfig?: OutputTableStyleConfig;
  techLevels?: TechLevelDefinition[];
  enableLevelRiskCheck?: boolean;
  technicians: Technician[];
  deptLocks: Record<string, boolean>;
  recurringSpecials: SpecialAssignment[];
  manualRotationOverrides?: Record<string, Record<string, ManualRotationSlotEntry>>;
  history: ScheduleRecord[];
  swapLogs: SwapLogEntry[];
  specialLogs: SpecialLogEntry[];
  overtimeLogs?: OvertimeLogEntry[];
  overtimeReviewThresholdCount?: number;
  overtimeReviewThresholdHours?: number;
  activityLogs?: ActivityLogEntry[];
  activeScheduleId: string | null;
}

export type OvertimeDayType =
  | 'Senin'
  | 'Selasa'
  | 'Rabu'
  | 'Kamis'
  | 'Jumat'
  | 'Sabtu'
  | 'Minggu';
export type OvertimeStatus = 'Terjadwal' | 'Selesai' | 'Dibatalkan';

export interface ScheduleOvertimeAssignment {
  id: string;
  logId: string;
  deptId: string;
  deptIds?: string[];
  deptLabel: string;
  buildingName: string;
  isMergedBuildingSlot?: boolean;
  shiftId: string;
  shiftLabel: string;
  startTime: string;
  endTime: string;
  techUid: string;
  note: string;
}

export interface ScheduleOvertimePlan {
  id: string;
  dayType: OvertimeDayType;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  reason: string;
  deptSelections: Record<string, string[]>;
  useCustomShifts?: boolean;
  customShifts?: ShiftDefinition[];
  assignments: ScheduleOvertimeAssignment[];
  createdAt: string;
  updatedAt?: string;
}

export interface OvertimeLogEntry {
  id: string;
  techUid: string;
  date: string;
  dayType: OvertimeDayType;
  weekNumber: number;
  year: number;
  deptId: string;
  building: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  reason: string;
  note: string;
  status: OvertimeStatus;
  createdAt: string;
  updatedAt?: string;
  sourceScheduleId?: string;
  sourceOvertimePlanId?: string;
  sourceOvertimeAssignmentId?: string;
  sourceOvertimeAssignmentIds?: string[];
}

export type ActivityLogCategory =
  | 'jadwal'
  | 'master'
  | 'rotasi'
  | 'tukar_shift'
  | 'lembur'
  | 'keamanan'
  | 'pengaturan'
  | 'backup'
  | 'ekspor';

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  category: ActivityLogCategory;
  action: string;
  detail: string;
}

export interface InternalBackupSnapshot {
  id: string;
  timestamp: string;
  type: 'Manual' | 'Otomatis';
  summary: string;
  dirResult: string;
  payload: AppState;
}

export type TransitionCategory =
  | 'forward'
  | 'backward'
  | 'same'
  | 'swap'
  | 'special'
  | 'leave'
  | 'backup'
  | 'fixed'
  | 'initial'
  | 'unscheduled';

export interface TechTransitionRow {
  id: string;
  weekNumber: number;
  year: number;
  scheduleId: string;
  techUid: string;
  empId: string;
  techName: string;
  role: TechRole;
  homeBuilding: string;
  prevWeekNumber: number | null;
  prevYear: number | null;
  prevShiftLabel: string;
  prevLocation: string;
  currShiftLabel: string;
  currLocation: string;
  category: TransitionCategory;
  categoryLabel: string;
  shortRestHours: number | null;
  note: string;
}

export interface TechFairnessStats {
  techUid: string;
  empId: string;
  techName: string;
  role: TechRole;
  homeBuilding: string;
  totalWeeks: number;
  shift1Count: number;
  shift2Count: number;
  shift3Count: number;
  nonShiftCount: number;
  rangkapCount: number;
  backupCount: number;
  swapCount: number;
  leaveCount: number;
  shortRestCount: number;
}

export interface VacantSlotInfo {
  deptId: string;
  shiftId: string;
  deptName: string;
  building: string;
  priorityTier: PriorityTier;
  isMergedBuildingSlot: boolean;
  shiftLabel: string;
  requiredMin: number;
  currentCount: number;
}
