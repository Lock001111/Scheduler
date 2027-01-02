import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Calendar,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  NotebookPen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ActivityLogCategory,
  AppState,
  GeneralNotePosition,
  OutputDisplayOptions,
  OutputMode,
  OutputTableStyleConfig,
  OvertimeDayType,
  ScheduleOvertimeAssignment,
  ScheduleOvertimePlan,
  ScheduleRecord,
  ShiftDefinition,
  SpecialAssignment,
  SpecialLogEntry,
  SwapStepDetail,
  VacantSlotInfo,
} from '../types/schedule';
import { appendActivityLog, appendScheduleChangeLog } from '../utils/activityLogger';
import {
  computeSpanDatesForWeek,
  computeSpanDurationHours,
  formatDateID,
  getActualWeekInfo,
  getDateForWeekDay,
  getDayName,
  getWeekDiff,
  stepWeekPair,
  uid,
} from '../utils/dates';
import { normalizeOutputStyleConfig } from '../utils/defaults';
import {
  exportElementToPng,
  exportScheduleToExcel,
  exportYearlyArchiveToExcel,
  updateExistingYearlyExcelFromFile,
  updateExistingYearlyExcelViaPicker,
} from '../utils/exportUtils';
import { buildModeDeptStructure, getGeneralNoteColumns } from '../utils/outputView';
import {
  WEEK_DAY_OPTIONS,
  buildOvertimeSlotDescriptors,
  getDefaultOvertimeWindowForDay,
  syncScheduleOvertimesToLogs,
  validateOvertimeWindow,
  type OvertimeSlotDescriptor,
} from '../utils/overtimeSync';
import {
  applyAutoCustomShiftNotes,
  buildScheduleRecord,
  findVacantMinSlots,
  formatCompactShiftLabel,
  getBuildingGroups,
  getEffectiveAssignments,
  getShiftGroupKey,
  isBuildingMerged,
  makeStableKey,
  sortShiftIdsByScheduleStart,
} from '../utils/scheduler';
import { GeneralNoteBlock } from './GeneralNoteBlock';
import { Modal } from './Modal';
import { OutputHeaderBanner } from './OutputHeaderBanner';
import { OutputTable, type QuickSlotEditTarget } from './OutputTable';
import { OvertimeOutputBlock } from './OvertimeOutputBlock';
import { RotationChangeConfirmModal, type PendingConfirmedAction } from './RotationChangeConfirmModal';
import { RotationDiagramModal } from './RotationDiagramModal';
import { ScheduleChangeLogModal } from './ScheduleChangeLogModal';
import { OvertimeAssignModal, OvertimeEditModal } from './ScheduleOvertimeModals';
import { TableSizePanel } from './TableSizePanel';
import {
  ExportPreviewModal,
  ManualNotesModal,
  QuickSlotEditModal,
  SpecialAssignModal,
  SwapModal,
  VacantBackupModal,
  type ExcelExportActionConfig,
  type PngExportScope,
} from './ScheduleModals';

export interface DashboardDraft {
  isReadOnly: boolean;
  replaceScheduleId: string | null;
  weekNumber: number;
  year: number;
  isCustomPeriod: boolean;
  customStartDate: string;
  customStartTime: string;
  customEndDate: string;
  customEndTime: string;
  customPeriodNote: string;
  useCustomShifts: boolean;
  customShifts: ShiftDefinition[];
  deptSelections: Record<string, string[]>;
  specialAssignments: SpecialAssignment[];
}

interface ScheduleTabProps {
  state: AppState;
  dashboard: DashboardDraft;
  outputMode: OutputMode;
  onChangeOutputMode: (mode: OutputMode) => void;
  onUpdateDashboard: (next: DashboardDraft) => void;
  onSelectSchedule: (sch: ScheduleRecord) => void;
  onSaveState: (nextState: AppState) => void;
  onLogActivity?: (category: ActivityLogCategory, action: string, detail: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ScheduleTab: React.FC<ScheduleTabProps> = ({
  state,
  dashboard,
  outputMode,
  onChangeOutputMode,
  onUpdateDashboard,
  onSelectSchedule,
  onSaveState,
  onLogActivity,
  onNotify,
}) => {
  const exportAreaRef = useRef<HTMLDivElement>(null);
  const [techFilterUid, setTechFilterUid] = useState('');
  const [showSpecialPanel, setShowSpecialPanel] = useState(false);
  const [displayOptions, setDisplayOptions] = useState<OutputDisplayOptions>(() => {
    try {
      const raw = localStorage.getItem('shift_teknisi_output_display_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          showRangkap: parsed.showRangkap !== false,
          showRotationAndMeta: parsed.showRotationAndMeta !== false,
          showSwapStatus: parsed.showSwapStatus !== false,
          showDeptPriority: parsed.showDeptPriority !== false,
        };
      }
    } catch {
      // ignore storage errors
    }
    return { showRangkap: true, showRotationAndMeta: true, showSwapStatus: true, showDeptPriority: true };
  });
  const updateDisplayOptions = (patch: Partial<OutputDisplayOptions>) => {
    setDisplayOptions((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('shift_teknisi_output_display_v1', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const [isCompactOutput, setIsCompactOutput] = useState<boolean>(() => {
    try {
      return localStorage.getItem('shift_teknisi_output_compact_v1') === 'true';
    } catch {
      return false;
    }
  });
  const updateCompactOutput = (next: boolean) => {
    setIsCompactOutput(next);
    try {
      localStorage.setItem('shift_teknisi_output_compact_v1', String(next));
    } catch {
      // ignore storage errors
    }
  };
  const [saModalOpen, setSaModalOpen] = useState(false);
  const [editingSa, setEditingSa] = useState<SpecialAssignment | null>(null);
  const [swapModalOpen, setSwapModalOpen] = useState(false);
  const [notesModalOpen, setNotesModalOpen] = useState(false);
  const [vacantDraft, setVacantDraft] = useState<ScheduleRecord | null>(null);
  const [vacantSlots, setVacantSlots] = useState<VacantSlotInfo[]>([]);
  const [quickEditTarget, setQuickEditTarget] = useState<QuickSlotEditTarget | null>(null);
  const [exportPreviewType, setExportPreviewType] = useState<'excel' | 'image' | null>(null);
  const [pngCaptureScope, setPngCaptureScope] = useState<PngExportScope>('both');
  const [rotDiagramOpen, setRotDiagramOpen] = useState(false);
  const [changeLogModalOpen, setChangeLogModalOpen] = useState(false);
  const [showTableSizePanel, setShowTableSizePanel] = useState(false);
  const [draftTableStyle, setDraftTableStyle] = useState<OutputTableStyleConfig | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    modal: PendingConfirmedAction;
    after?: () => void;
  } | null>(null);

  // Overtime drafting & management state (separate from weekly schedule draft)
  const [overtimeDraft, setOvertimeDraft] = useState<{
    dayType: OvertimeDayType;
    startDate: string;
    startTime: string;
    endDate: string;
    endTime: string;
    useCustomShifts: boolean;
    customShifts: ShiftDefinition[];
    deptSelections: Record<string, string[]>;
  } | null>(null);
  const [overtimeAssignPayload, setOvertimeAssignPayload] = useState<{
    dayType: OvertimeDayType;
    startDate: string;
    startTime: string;
    endDate: string;
    endTime: string;
    useCustomShifts: boolean;
    customShifts: ShiftDefinition[];
    slots: OvertimeSlotDescriptor[];
  } | null>(null);
  const [editingOvertimePlan, setEditingOvertimePlan] = useState<ScheduleOvertimePlan | null>(null);
  const [confirmDeleteOvertimePlan, setConfirmDeleteOvertimePlan] = useState<ScheduleOvertimePlan | null>(null);

  const savedTableStyle = normalizeOutputStyleConfig(state.outputStyleConfig);
  const effectiveTableStyle = showTableSizePanel && draftTableStyle ? draftTableStyle : savedTableStyle;
  const hasTableStyleChanges = Boolean(
    draftTableStyle && JSON.stringify(draftTableStyle) !== JSON.stringify(savedTableStyle)
  );
  const isFitContainer = effectiveTableStyle.tableFitMode === 'fit_container';

  const handleToggleTableSizePanel = () => {
    if (showTableSizePanel) {
      setDraftTableStyle(null);
      setShowTableSizePanel(false);
    } else {
      setDraftTableStyle(savedTableStyle);
      setShowTableSizePanel(true);
    }
  };

  const handleChangeDraftTableStyle = (patch: Partial<OutputTableStyleConfig>) => {
    setDraftTableStyle((prev) => ({ ...(prev ?? savedTableStyle), ...patch }));
  };

  const handleSaveTableStyle = () => {
    if (!draftTableStyle) {
      setShowTableSizePanel(false);
      return;
    }
    const normalized = normalizeOutputStyleConfig(draftTableStyle);
    onSaveState(
      appendActivityLog(
        {
          ...state,
          outputStyleConfig: normalized,
        },
        'pengaturan',
        'Simpan Ukuran Tabel Output',
        `Menyimpan ukuran tabel (mode: ${
          normalized.tableFitMode === 'fit_container'
            ? 'Kontainer Mengikuti Tabel'
            : 'Skala ke Kontainer'
        }, lebar: ${normalized.tableScaleWidth}%, tinggi: ${normalized.tableScaleHeight}%).`
      )
    );
    setDraftTableStyle(null);
    setShowTableSizePanel(false);
    onNotify('Pengaturan ukuran tabel disimpan.', 'success');
  };

  const handleCancelTableSizePanel = () => {
    setDraftTableStyle(null);
    setShowTableSizePanel(false);
  };

  // Weekly custom shift builder form state
  const [editingCustomShiftId, setEditingCustomShiftId] = useState<string | null>(null);
  const [csGroup, setCsGroup] = useState<'Shift 1' | 'Shift 2' | 'Shift 3' | 'Non-Shift'>('Shift 1');
  const [csCode, setCsCode] = useState('C-S1');
  const [csName, setCsName] = useState('Shift 1 Custom');
  const [csStart, setCsStart] = useState('07:00');
  const [csEnd, setCsEnd] = useState('16:00');
  const [csColor, setCsColor] = useState('#1d4ed8');

  const actual = getActualWeekInfo();
  const nextActual = stepWeekPair(actual.week, actual.year, 1);

  const selectableYears = useMemo(() => {
    const yrs = new Set<number>([actual.year - 1, actual.year, actual.year + 1, actual.year + 2, dashboard.year]);
    state.history.forEach((h) => yrs.add(h.year));
    return [...yrs].sort((a, b) => a - b);
  }, [state.history, actual.year, dashboard.year]);
  const activeSchedule = state.activeScheduleId
    ? state.history.find((h) => h.id === state.activeScheduleId) || null
    : null;
  const existingForWeek = state.history.find(
    (h) => h.weekNumber === dashboard.weekNumber && h.year === dashboard.year
  );

  const ro = dashboard.isReadOnly;
  const span = computeSpanDatesForWeek(
    dashboard.weekNumber,
    dashboard.year,
    state.scheduleSpanConfig,
    state.shifts
  );

  const displayStartDate = dashboard.isCustomPeriod
    ? dashboard.customStartDate || span.startDate
    : activeSchedule?.startDate || span.startDate;
  const displayEndDate = dashboard.isCustomPeriod
    ? dashboard.customEndDate || span.endDate
    : activeSchedule?.endDate || span.endDate;
  const displayStartTime = dashboard.isCustomPeriod
    ? dashboard.customStartTime || span.startTime
    : activeSchedule?.startTime || span.startTime;
  const displayEndTime = dashboard.isCustomPeriod
    ? dashboard.customEndTime || span.endTime
    : activeSchedule?.endTime || span.endTime;

  const isCurActual = dashboard.weekNumber === actual.week && dashboard.year === actual.year;
  const isNxtActual = dashboard.weekNumber === nextActual.week && dashboard.year === nextActual.year;

  const loadWeek = (w: number, y: number) => {
    setOvertimeDraft(null);
    setOvertimeAssignPayload(null);
    const ex = state.history.find((h) => h.weekNumber === w && h.year === y);
    if (ex) {
      onSelectSchedule(ex);
      return;
    }
    const sp = computeSpanDatesForWeek(w, y, state.scheduleSpanConfig, state.shifts);
    onSaveState({ ...state, activeScheduleId: null });
    onUpdateDashboard({
      isReadOnly: false,
      replaceScheduleId: null,
      weekNumber: w,
      year: y,
      isCustomPeriod: false,
      customStartDate: sp.startDate,
      customStartTime: sp.startTime,
      customEndDate: sp.endDate,
      customEndTime: sp.endTime,
      customPeriodNote: '',
      useCustomShifts: false,
      customShifts: [],
      deptSelections: {},
      specialAssignments: [],
    });
  };

  const handlePrepareNewWeek = () => {
    setOvertimeDraft(null);
    setOvertimeAssignPayload(null);
    let target = { week: actual.week, year: actual.year };
    while (state.history.some((h) => h.weekNumber === target.week && h.year === target.year)) {
      target = stepWeekPair(target.week, target.year, 1);
    }
    loadWeek(target.week, target.year);
    onNotify(`Form minggu baru siap untuk W#${target.week}/${target.year}.`, 'success');
  };

  const handleEditCurrentWeek = () => {
    if (!existingForWeek) return;
    setOvertimeDraft(null);
    setOvertimeAssignPayload(null);
    onUpdateDashboard({
      isReadOnly: false,
      replaceScheduleId: existingForWeek.id,
      weekNumber: existingForWeek.weekNumber,
      year: existingForWeek.year,
      isCustomPeriod: Boolean(existingForWeek.isCustomPeriod),
      customStartDate: existingForWeek.startDate,
      customStartTime: existingForWeek.startTime,
      customEndDate: existingForWeek.endDate,
      customEndTime: existingForWeek.endTime,
      customPeriodNote: existingForWeek.customPeriodNote || '',
      useCustomShifts: Boolean(existingForWeek.useCustomShifts),
      customShifts: JSON.parse(JSON.stringify(existingForWeek.customShifts || [])),
      deptSelections: JSON.parse(JSON.stringify(existingForWeek.deptSelections || {})),
      specialAssignments: JSON.parse(JSON.stringify(existingForWeek.specialAssignments || [])),
    });
    onNotify(`Mode Edit W#${existingForWeek.weekNumber}/${existingForWeek.year} aktif.`, 'info');
  };

  const handleCancelEdit = () => {
    if (!existingForWeek) return;
    onSelectSchedule(existingForWeek);
    onNotify(`Mode Edit W#${existingForWeek.weekNumber}/${existingForWeek.year} dibatalkan.`, 'info');
  };

  const isOvertimeMode = Boolean(overtimeDraft && existingForWeek);

  const handleEnterOvertimeMode = () => {
    if (!existingForWeek) return;
    if (activeSchedule?.id !== existingForWeek.id) {
      onSelectSchedule(existingForWeek);
    }
    const defWin = getDefaultOvertimeWindowForDay(existingForWeek.weekNumber, existingForWeek.year, 'Sabtu');
    setOvertimeDraft({
      dayType: 'Sabtu',
      startDate: defWin.startDate,
      startTime: defWin.startTime,
      endDate: defWin.endDate,
      endTime: defWin.endTime,
      useCustomShifts: false,
      customShifts: [],
      deptSelections: {},
    });
    setOvertimeAssignPayload(null);
    onNotify(
      `Mode Input Lembur W#${existingForWeek.weekNumber}/${existingForWeek.year} aktif. Jadwal utama minggu ini tetap aman.`,
      'info'
    );
  };

  const handleCancelOvertimeMode = () => {
    setOvertimeDraft(null);
    setOvertimeAssignPayload(null);
    onNotify('Input jadwal lembur dibatalkan.', 'info');
  };

  const handleChangeOvertimeDay = (nextDay: OvertimeDayType) => {
    if (!overtimeDraft || !existingForWeek) return;
    const win = getDefaultOvertimeWindowForDay(existingForWeek.weekNumber, existingForWeek.year, nextDay);
    setOvertimeDraft({
      ...overtimeDraft,
      dayType: nextDay,
      startDate: win.startDate,
      endDate: win.endDate,
    });
  };

  const displayedSelections = isOvertimeMode && overtimeDraft ? overtimeDraft.deptSelections : dashboard.deptSelections;
  const displayedUseCustomShifts =
    isOvertimeMode && overtimeDraft ? overtimeDraft.useCustomShifts : dashboard.useCustomShifts;
  const activeCustomShifts = useMemo(
    () =>
      isOvertimeMode && overtimeDraft
        ? overtimeDraft.useCustomShifts
          ? overtimeDraft.customShifts || []
          : []
        : dashboard.useCustomShifts
          ? dashboard.customShifts || []
          : [],
    [isOvertimeMode, overtimeDraft, dashboard.useCustomShifts, dashboard.customShifts]
  );

  const shiftPool = useMemo(() => [...state.shifts, ...activeCustomShifts], [state.shifts, activeCustomShifts]);

  const toggleMatrixCell = (deptIds: string[], shiftId: string) => {
    if (ro && !isOvertimeMode) return;
    const currentSel = isOvertimeMode && overtimeDraft ? overtimeDraft.deptSelections : dashboard.deptSelections;
    const primary = deptIds[0];
    const nextSel = { ...currentSel };
    const arr = nextSel[primary] || [];
    if (arr.includes(shiftId)) {
      deptIds.forEach((id) => {
        nextSel[id] = (nextSel[id] || []).filter((x) => x !== shiftId);
      });
    } else {
      if (arr.length >= 3) {
        onNotify('Maksimal 3 jam kerja per bagian/kolom.', 'error');
        return;
      }
      const ts = shiftPool.find((s) => s.id === shiftId);
      const tg = getShiftGroupKey(ts);
      if (arr.some((id) => getShiftGroupKey(shiftPool.find((s) => s.id === id)) === tg)) {
        onNotify(`Grup shift sama (${ts?.shiftGroup || ts?.name}) sudah dipilih.`, 'error');
        return;
      }
      deptIds.forEach((id) => {
        nextSel[id] = [...(nextSel[id] || []), shiftId];
      });
    }
    if (isOvertimeMode && overtimeDraft) {
      setOvertimeDraft({ ...overtimeDraft, deptSelections: nextSel });
    } else {
      onUpdateDashboard({ ...dashboard, deptSelections: nextSel });
    }
  };

  const copyLastWeekShifts = () => {
    if (ro) return;
    const prev = stepWeekPair(dashboard.weekNumber, dashboard.year, -1);
    const ps = state.history.find((h) => h.weekNumber === prev.week && h.year === prev.year);
    if (!ps) {
      onNotify(`Belum ada jadwal tersimpan pada W#${prev.week}/${prev.year}.`, 'error');
      return;
    }
    const activeShiftIds = new Set(state.shifts.filter((s) => s.isActive !== false).map((s) => s.id));
    const copied: Record<string, string[]> = {};
    Object.entries(ps.deptSelections || {}).forEach(([dId, sArr]) => {
      copied[dId] = (sArr || []).filter((id) => activeShiftIds.has(id));
    });
    onUpdateDashboard({ ...dashboard, deptSelections: copied });
    onNotify(`Pilihan jam kerja W#${prev.week}/${prev.year} disalin.`, 'success');
  };

  const copyLastWeekSpecials = () => {
    if (ro) return;
    const prev = stepWeekPair(dashboard.weekNumber, dashboard.year, -1);
    const ps = state.history.find((h) => h.weekNumber === prev.week && h.year === prev.year);
    if (!ps?.specialAssignments?.length) {
      onNotify(`Tidak ada penugasan khusus/cuti di W#${prev.week}/${prev.year}.`, 'error');
      return;
    }
    const existingTechs = new Set(dashboard.specialAssignments.map((x) => x.techUid));
    const activeTechs = new Set(state.technicians.filter((t) => t.isActive !== false).map((t) => t.uid));
    const added: SpecialAssignment[] = [];
    ps.specialAssignments.forEach((sa) => {
      if (!activeTechs.has(sa.techUid) || existingTechs.has(sa.techUid)) return;
      added.push({
        ...JSON.parse(JSON.stringify(sa)),
        id: uid('sa'),
        slotId: uid('slot'),
        startWeek: dashboard.weekNumber,
        startYear: dashboard.year,
      });
      existingTechs.add(sa.techUid);
    });
    if (!added.length) {
      onNotify('Semua tugas khusus minggu lalu sudah terdaftar.', 'info');
      return;
    }
    onUpdateDashboard({ ...dashboard, specialAssignments: [...dashboard.specialAssignments, ...added] });
    onNotify(`${added.length} penugasan khusus/cuti disalin.`, 'success');
  };

  const applyCustomPresetGroup = (grp: 'Shift 1' | 'Shift 2' | 'Shift 3' | 'Non-Shift') => {
    setCsGroup(grp);
    const ref = state.shifts.find((s) => (s.shiftGroup || s.name) === grp && s.isActive !== false);
    if (grp === 'Shift 1') {
      setCsCode('C-S1');
      setCsName('Shift 1 Custom');
      setCsStart(ref?.start || '07:00');
      setCsEnd(ref?.end || '16:00');
      setCsColor(ref?.color || '#1d4ed8');
    } else if (grp === 'Shift 2') {
      setCsCode('C-S2');
      setCsName('Shift 2 Custom');
      setCsStart(ref?.start || '15:00');
      setCsEnd(ref?.end || '23:00');
      setCsColor(ref?.color || '#d97706');
    } else if (grp === 'Shift 3') {
      setCsCode('C-S3');
      setCsName('Shift 3 Custom');
      setCsStart(ref?.start || '23:00');
      setCsEnd(ref?.end || '07:00');
      setCsColor(ref?.color || '#6d28d9');
    } else {
      setCsCode('C-NS');
      setCsName('Non-Shift Custom');
      setCsStart(ref?.start || '08:00');
      setCsEnd(ref?.end || '17:00');
      setCsColor(ref?.color || '#059669');
    }
  };

  const resetCustomShiftForm = () => {
    setEditingCustomShiftId(null);
    applyCustomPresetGroup('Shift 1');
  };

  const handleToggleUseCustomShifts = (checked: boolean) => {
    if (ro && !isOvertimeMode) return;
    if (isOvertimeMode && overtimeDraft) {
      if (!checked) {
        const customIds = new Set((overtimeDraft.customShifts || []).map((c) => c.id));
        const cleanedSel: Record<string, string[]> = {};
        Object.entries(overtimeDraft.deptSelections || {}).forEach(([deptId, ids]) => {
          cleanedSel[deptId] = (ids || []).filter((id) => !customIds.has(id));
        });
        setOvertimeDraft({
          ...overtimeDraft,
          useCustomShifts: false,
          deptSelections: cleanedSel,
        });
        return;
      }
      setOvertimeDraft({ ...overtimeDraft, useCustomShifts: true });
      return;
    }
    if (!checked) {
      const customIds = new Set((dashboard.customShifts || []).map((c) => c.id));
      const cleanedSel: Record<string, string[]> = {};
      Object.entries(dashboard.deptSelections || {}).forEach(([deptId, ids]) => {
        cleanedSel[deptId] = (ids || []).filter((id) => !customIds.has(id));
      });
      onUpdateDashboard({
        ...dashboard,
        useCustomShifts: false,
        deptSelections: cleanedSel,
      });
      return;
    }
    onUpdateDashboard({ ...dashboard, useCustomShifts: true });
  };

  const handleSaveCustomShift = () => {
    if (ro && !isOvertimeMode) return;
    const code = csCode.trim().toUpperCase();
    const name = csName.trim();
    if (!code || !name || !csStart || !csEnd) {
      onNotify('Lengkapi kode, nama, dan jam mulai/selesai shift custom.', 'error');
      return;
    }
    if (isOvertimeMode && overtimeDraft) {
      if (editingCustomShiftId) {
        const updated = (overtimeDraft.customShifts || []).map((sh) =>
          sh.id === editingCustomShiftId
            ? { ...sh, code, name, shiftGroup: csGroup, start: csStart, end: csEnd, color: csColor }
            : sh
        );
        setOvertimeDraft({ ...overtimeDraft, useCustomShifts: true, customShifts: updated });
        resetCustomShiftForm();
        onNotify(`Jam shift custom lembur "${name}" diperbarui.`, 'success');
        return;
      }
      const newShift: ShiftDefinition = {
        id: uid('ocsh'),
        code,
        name,
        shiftGroup: csGroup,
        start: csStart,
        end: csEnd,
        color: csColor,
        isActive: true,
      };
      setOvertimeDraft({
        ...overtimeDraft,
        useCustomShifts: true,
        customShifts: [...(overtimeDraft.customShifts || []), newShift],
      });
      resetCustomShiftForm();
      onNotify(`Jam shift custom lembur "${name}" ditambahkan.`, 'success');
      return;
    }
    if (editingCustomShiftId) {
      const updated = (dashboard.customShifts || []).map((sh) =>
        sh.id === editingCustomShiftId
          ? { ...sh, code, name, shiftGroup: csGroup, start: csStart, end: csEnd, color: csColor }
          : sh
      );
      onUpdateDashboard({ ...dashboard, useCustomShifts: true, customShifts: updated });
      resetCustomShiftForm();
      onNotify(`Jam shift custom "${name}" diperbarui untuk minggu ini.`, 'success');
      return;
    }
    const newShift: ShiftDefinition = {
      id: uid('csh'),
      code,
      name,
      shiftGroup: csGroup,
      start: csStart,
      end: csEnd,
      color: csColor,
      isActive: true,
    };
    onUpdateDashboard({
      ...dashboard,
      useCustomShifts: true,
      customShifts: [...(dashboard.customShifts || []), newShift],
    });
    resetCustomShiftForm();
    onNotify(`Jam shift custom "${name}" ditambahkan ke tabel minggu ini.`, 'success');
  };

  const handleEditCustomShift = (sh: ShiftDefinition) => {
    setEditingCustomShiftId(sh.id);
    const grp = sh.shiftGroup;
    setCsGroup(grp === 'Shift 1' || grp === 'Shift 2' || grp === 'Shift 3' || grp === 'Non-Shift' ? grp : 'Shift 1');
    setCsCode(sh.code);
    setCsName(sh.name);
    setCsStart(sh.start);
    setCsEnd(sh.end);
    setCsColor(sh.color || '#1d4ed8');
  };

  const handleDeleteCustomShift = (shiftId: string) => {
    if (ro && !isOvertimeMode) return;
    if (isOvertimeMode && overtimeDraft) {
      const nextCustom = (overtimeDraft.customShifts || []).filter((s) => s.id !== shiftId);
      const cleanedSel: Record<string, string[]> = {};
      Object.entries(overtimeDraft.deptSelections || {}).forEach(([deptId, ids]) => {
        cleanedSel[deptId] = (ids || []).filter((id) => id !== shiftId);
      });
      if (editingCustomShiftId === shiftId) resetCustomShiftForm();
      setOvertimeDraft({
        ...overtimeDraft,
        customShifts: nextCustom,
        deptSelections: cleanedSel,
      });
      onNotify('Jam shift custom lembur dihapus.', 'info');
      return;
    }
    const nextCustom = (dashboard.customShifts || []).filter((s) => s.id !== shiftId);
    const cleanedSel: Record<string, string[]> = {};
    Object.entries(dashboard.deptSelections || {}).forEach(([deptId, ids]) => {
      cleanedSel[deptId] = (ids || []).filter((id) => id !== shiftId);
    });
    if (editingCustomShiftId === shiftId) resetCustomShiftForm();
    onUpdateDashboard({
      ...dashboard,
      customShifts: nextCustom,
      deptSelections: cleanedSel,
    });
    onNotify('Jam shift custom minggu ini dihapus.', 'info');
  };

  const upsertSpecialLog = (sa: SpecialAssignment, currentLogs: SpecialLogEntry[]): SpecialLogEntry[] => {
    const t = state.technicians.find((x) => x.uid === sa.techUid);
    const d = state.departments.find((x) => x.id === sa.deptId);
    const ti =
      sa.kind === 'leave'
        ? `Cuti: ${sa.leaveReason || 'Off'}`
        : sa.mode === 'shift'
        ? formatCompactShiftLabel(shiftPool.find((s) => s.id === sa.shiftId))
        : `${sa.manualLabel || 'Tugas Khusus'} (${sa.manualStart}-${sa.manualEnd})`;
    const rep = sa.needReplacement
      ? sa.replacementTechUid && sa.replacementTechUid !== 'auto'
        ? state.technicians.find((x) => x.uid === sa.replacementTechUid)?.name || '-'
        : 'Otomatis'
      : 'Tidak';
    const nextLogs = [...currentLogs];
    const exIdx = nextLogs.findIndex((l) => l.saId === sa.id);
    const entry: SpecialLogEntry = {
      id: exIdx !== -1 ? nextLogs[exIdx].id : uid('splog'),
      saId: sa.id,
      kind: sa.kind,
      techUid: sa.techUid,
      techName: t?.name || '-',
      deptName: sa.kind === 'leave' ? 'Off Kerja / Cuti' : d ? `${d.building} · ${d.name}` : '-',
      timeInfo: ti,
      durationWeeks: sa.durationWeeks || 1,
      startWeek: sa.startWeek,
      startYear: sa.startYear,
      replacementText: rep,
      note: sa.note || '-',
      status: 'Aktif',
      timestamp: exIdx !== -1 ? nextLogs[exIdx].timestamp : new Date().toISOString(),
    };
    if (exIdx !== -1) nextLogs[exIdx] = entry;
    else nextLogs.push(entry);
    return nextLogs;
  };

  const handleSaveSpecialAssignment = (item: SpecialAssignment) => {
    const idx = dashboard.specialAssignments.findIndex((x) => x.id === item.id);
    const nextSpecials =
      idx !== -1
        ? dashboard.specialAssignments.map((x, i) => (i === idx ? item : x))
        : [...dashboard.specialAssignments, item];
    onUpdateDashboard({ ...dashboard, specialAssignments: nextSpecials });

    // Keep recurring registry supporting multiple non-overlapping items per tech (by id)
    const nextRecurring = state.recurringSpecials.filter((x) => x.id !== item.id);
    if (item.durationWeeks > 1) nextRecurring.push(item);
    const nextLogs = upsertSpecialLog(item, state.specialLogs);
    const techNm = state.technicians.find((x) => x.uid === item.techUid)?.name || '-';
    const actionLabel =
      idx !== -1
        ? item.kind === 'leave'
          ? 'Edit Data Cuti/Izin'
          : 'Edit Penugasan Khusus'
        : item.kind === 'leave'
          ? 'Tambah Data Cuti/Izin'
          : 'Tambah Penugasan Khusus';
    onSaveState(
      appendActivityLog(
        { ...state, recurringSpecials: nextRecurring, specialLogs: nextLogs },
        'jadwal',
        actionLabel,
        `${techNm} · W#${dashboard.weekNumber}/${dashboard.year}`
      )
    );
    onNotify(item.kind === 'leave' ? 'Data cuti/izin ditambahkan.' : 'Penugasan khusus ditambahkan.', 'success');
  };

  const handleDeleteSpecial = (saId: string) => {
    const target = dashboard.specialAssignments.find((x) => x.id === saId);
    if (!target) return;
    const techNm = state.technicians.find((x) => x.uid === target.techUid)?.name || '-';
    const kindLabel = target.kind === 'leave' ? 'Cuti/Izin' : 'Penugasan Khusus';
    const nextSpecials = dashboard.specialAssignments.filter((x) => x.id !== saId);
    const nextRecurring = state.recurringSpecials.filter((x) => x.id !== saId);
    const nextLogs = state.specialLogs.filter((l) => l.saId !== saId);
    const proposedState: AppState = {
      ...state,
      recurringSpecials: nextRecurring,
      specialLogs: nextLogs,
    };
    const summaryLines: string[] = [
      `Jenis: ${kindLabel} · Teknisi: ${techNm} · W#${dashboard.weekNumber}/${dashboard.year}`,
    ];
    const isRecurringItem = state.recurringSpecials.some((x) => x.id === saId);
    if (isRecurringItem) {
      summaryLines.push(`Catatan: Item berulang (${target.durationWeeks} minggu) ini akan dihapus dari daftar berulang.`);
    }
    if (target.note?.trim()) {
      summaryLines.push(`Keterangan: ${target.note.trim()}`);
    }

    setPendingConfirm({
      modal: {
        title: `Hapus ${kindLabel}?`,
        description: `Data ${kindLabel.toLowerCase()} untuk ${techNm} pada W#${dashboard.weekNumber}/${dashboard.year} akan dihapus dari draft jadwal ini.`,
        confirmLabel: 'Ya, Hapus',
        variant: 'danger',
        currentState: state,
        proposedState,
        baseWeek: dashboard.weekNumber,
        baseYear: dashboard.year,
        showRotationPreview: false,
        extraSummaryLines: summaryLines,
        logCategory: 'jadwal',
        logAction: 'Hapus Penugasan Khusus/Cuti',
        logDetail: `${techNm} · W#${dashboard.weekNumber}/${dashboard.year}`,
        successMessage: `${kindLabel} untuk ${techNm} berhasil dihapus.`,
      },
      after: () => {
        onUpdateDashboard({ ...dashboard, specialAssignments: nextSpecials });
      },
    });
  };

  const finalizeScheduleSave = (rawRec: ScheduleRecord) => {
    const existsIdx = state.history.findIndex((h) => h.id === rawRec.id);
    const existingRecord = existsIdx !== -1 ? state.history[existsIdx] : undefined;
    const prevAutoKeys = existingRecord?.autoCustomShiftNoteKeys || rawRec.autoCustomShiftNoteKeys;

    let rec = existingRecord?.overtimes && !rawRec.overtimes
      ? { ...rawRec, overtimes: existingRecord.overtimes }
      : rawRec;
    if (existingRecord) {
      rec = {
        ...rec,
        createdAt: existingRecord.createdAt,
        ...(existingRecord.changeLog ? { changeLog: existingRecord.changeLog } : {}),
        ...(existingRecord.updatedAt ? { updatedAt: existingRecord.updatedAt } : {}),
      };
    }
    let autoNoteAddedCount = 0;
    if (outputMode === 'matrix') {
      const autoRes = applyAutoCustomShiftNotes(rec, prevAutoKeys);
      rec = autoRes.schedule;
      autoNoteAddedCount = autoRes.addedCount;
    } else if (prevAutoKeys?.length) {
      rec = { ...rec, autoCustomShiftNoteKeys: [...prevAutoKeys] };
    }

    const totalShiftsSelected = Object.values(rec.deptSelections || {}).reduce(
      (sum, arr) => sum + (arr ? arr.length : 0),
      0
    );
    rec = appendScheduleChangeLog(
      rec,
      existsIdx !== -1 ? 'edit_jadwal' : 'generate',
      existsIdx !== -1 ? 'Edit & Simpan Ulang Jadwal' : 'Generate & Simpan Jadwal Awal',
      `W#${rec.weekNumber}/${rec.year} (${rec.startDate} s/d ${rec.endDate}) · ${totalShiftsSelected} centang shift · ${rec.baseAssignments.length} penempatan.`
    );

    const nextHistory =
      existsIdx !== -1 ? state.history.map((h, i) => (i === existsIdx ? rec : h)) : [...state.history, rec];
    const remainingSaIds = new Set<string>();
    nextHistory.forEach((h) => (h.specialAssignments || []).forEach((sa) => remainingSaIds.add(sa.id)));
    (state.recurringSpecials || []).forEach((sa) => remainingSaIds.add(sa.id));
    let nextSpecialLogs = state.specialLogs.filter(
      (l) => l.status !== 'Dihapus' && remainingSaIds.has(l.saId)
    );
    rec.specialAssignments.forEach((sa) => {
      nextSpecialLogs = upsertSpecialLog(sa, nextSpecialLogs);
    });
    const nextOvertimeLogs = rec.overtimes?.length
      ? syncScheduleOvertimesToLogs(rec, state.overtimeLogs || [])
      : state.overtimeLogs || [];
    const nextState = appendActivityLog(
      {
        ...state,
        history: nextHistory,
        specialLogs: nextSpecialLogs,
        overtimeLogs: nextOvertimeLogs,
        activeScheduleId: rec.id,
      },
      'jadwal',
      existsIdx !== -1 ? 'Perbarui Jadwal Mingguan' : 'Simpan Jadwal Mingguan Baru',
      `Week #${rec.weekNumber}/${rec.year} (${rec.startDate} s/d ${rec.endDate}).`
    );
    onSaveState(nextState);
    onUpdateDashboard({
      ...dashboard,
      isReadOnly: true,
      replaceScheduleId: null,
    });
    const autoNoteMsg =
      autoNoteAddedCount > 0 ? ` (+${autoNoteAddedCount} catatan jam shift custom otomatis)` : '';
    onNotify(`Jadwal W#${rec.weekNumber}/${rec.year} berhasil disimpan!${autoNoteMsg}`, 'success');
  };

  const handleGenerateAndSave = () => {
    if (ro) return;
    const ex = state.history.find((h) => h.weekNumber === dashboard.weekNumber && h.year === dashboard.year);
    if (ex && dashboard.replaceScheduleId !== ex.id) {
      onNotify(`Jadwal W#${dashboard.weekNumber}/${dashboard.year} sudah ada di histori!`, 'error');
      return;
    }
    const validShiftIds = new Set(
      [...activeShifts, ...(dashboard.useCustomShifts ? dashboard.customShifts || [] : [])].map((s) => s.id)
    );
    const cleanedDeptSelections: Record<string, string[]> = {};
    Object.entries(dashboard.deptSelections || {}).forEach(([deptId, ids]) => {
      cleanedDeptSelections[deptId] = (ids || []).filter((id) => validShiftIds.has(id));
    });

    const tot = Object.values(cleanedDeptSelections).reduce((s, a) => s + (a ? a.length : 0), 0);
    if (!tot && !dashboard.specialAssignments.length) {
      onNotify('Centang minimal 1 jam kerja atau tambahkan penugasan khusus.', 'error');
      return;
    }
    if (dashboard.isCustomPeriod && (!dashboard.customStartDate || !dashboard.customEndDate)) {
      onNotify('Lengkapi tanggal Periode Khusus.', 'error');
      return;
    }

    const prevRecord = ex || null;
    const draft = buildScheduleRecord(state, {
      id: dashboard.replaceScheduleId || undefined,
      weekNumber: dashboard.weekNumber,
      year: dashboard.year,
      startDate: dashboard.isCustomPeriod ? dashboard.customStartDate : span.startDate,
      endDate: dashboard.isCustomPeriod ? dashboard.customEndDate : span.endDate,
      startTime: dashboard.isCustomPeriod ? dashboard.customStartTime || span.startTime : span.startTime,
      endTime: dashboard.isCustomPeriod ? dashboard.customEndTime || span.endTime : span.endTime,
      isCustomPeriod: dashboard.isCustomPeriod,
      customPeriodNote: dashboard.customPeriodNote,
      useCustomShifts: dashboard.useCustomShifts,
      customShifts: dashboard.useCustomShifts ? dashboard.customShifts || [] : [],
      deptSelections: cleanedDeptSelections,
      specialAssignments: dashboard.specialAssignments,
      swaps: dashboard.replaceScheduleId && prevRecord ? prevRecord.swaps : [],
      generalNote: dashboard.replaceScheduleId && prevRecord ? prevRecord.generalNote : '',
      generalNoteColumns:
        dashboard.replaceScheduleId && prevRecord ? prevRecord.generalNoteColumns : undefined,
      generalNotePosition:
        dashboard.replaceScheduleId && prevRecord ? prevRecord.generalNotePosition : undefined,
      manualNotes: dashboard.replaceScheduleId && prevRecord ? prevRecord.manualNotes : {},
      autoCustomShiftNoteKeys:
        dashboard.replaceScheduleId && prevRecord ? prevRecord.autoCustomShiftNoteKeys : undefined,
    });
    if (dashboard.replaceScheduleId && prevRecord?.overtimes) {
      draft.overtimes = prevRecord.overtimes;
    }

    const emptySlots = findVacantMinSlots(draft, state);
    if (emptySlots.length > 0) {
      setVacantDraft(draft);
      setVacantSlots(emptySlots);
      return;
    }
    finalizeScheduleSave(draft);
  };

  const handleGenerateOvertime = () => {
    if (!overtimeDraft || !existingForWeek) return;
    const winCheck = validateOvertimeWindow(
      overtimeDraft.startDate,
      overtimeDraft.startTime,
      overtimeDraft.endDate,
      overtimeDraft.endTime
    );
    if (!winCheck.ok) {
      onNotify(winCheck.error || 'Rentang waktu lembur tidak valid.', 'error');
      return;
    }

    const pool = [
      ...activeShifts,
      ...(overtimeDraft.useCustomShifts ? overtimeDraft.customShifts || [] : []),
    ];
    const validIds = new Set(pool.map((s) => s.id));
    const cleanedSel: Record<string, string[]> = {};
    Object.entries(overtimeDraft.deptSelections || {}).forEach(([deptId, ids]) => {
      cleanedSel[deptId] = (ids || []).filter((id) => validIds.has(id));
    });

    const slots = buildOvertimeSlotDescriptors(cleanedSel, pool, state);
    if (slots.length === 0) {
      onNotify('Centang minimal 1 jam kerja pada tabel untuk dijadwalkan lembur.', 'error');
      return;
    }

    setOvertimeAssignPayload({
      dayType: overtimeDraft.dayType,
      startDate: overtimeDraft.startDate,
      startTime: overtimeDraft.startTime,
      endDate: overtimeDraft.endDate,
      endTime: overtimeDraft.endTime,
      useCustomShifts: overtimeDraft.useCustomShifts,
      customShifts: overtimeDraft.useCustomShifts ? overtimeDraft.customShifts || [] : [],
      slots,
    });
  };

  const handleConfirmOvertimeAssignments = (payload: {
    reason: string;
    assignments: ScheduleOvertimeAssignment[];
  }) => {
    if (!overtimeAssignPayload || !existingForWeek) return;
    const nowIso = new Date().toISOString();

    const rebuiltSel: Record<string, string[]> = {};
    payload.assignments.forEach((a) => {
      const targetIds = a.deptIds && a.deptIds.length > 0 ? a.deptIds : a.deptId ? [a.deptId] : [];
      targetIds.forEach((did) => {
        if (!a.shiftId) return;
        const arr = rebuiltSel[did] || [];
        if (!arr.includes(a.shiftId)) arr.push(a.shiftId);
        rebuiltSel[did] = arr;
      });
    });

    const newPlan: ScheduleOvertimePlan = {
      id: uid('otplan'),
      dayType: overtimeAssignPayload.dayType,
      startDate: overtimeAssignPayload.startDate,
      startTime: overtimeAssignPayload.startTime,
      endDate: overtimeAssignPayload.endDate,
      endTime: overtimeAssignPayload.endTime,
      reason: payload.reason,
      useCustomShifts: overtimeAssignPayload.useCustomShifts,
      customShifts: overtimeAssignPayload.customShifts,
      deptSelections: rebuiltSel,
      assignments: payload.assignments,
      createdAt: nowIso,
    };

    const targetSch = state.history.find((h) => h.id === existingForWeek.id) || existingForWeek;
    const updatedSch: ScheduleRecord = appendScheduleChangeLog(
      {
        ...targetSch,
        overtimes: [...(targetSch.overtimes || []), newPlan],
      },
      'lembur',
      'Tambah Jadwal Lembur',
      `${newPlan.dayType} (${formatDateID(newPlan.startDate)}) · ${newPlan.assignments.length} penugasan${newPlan.reason ? ` — ${newPlan.reason}` : ''}.`,
      nowIso
    );

    const nextHistory = state.history.map((h) => (h.id === updatedSch.id ? updatedSch : h));
    const nextOvertimeLogs = syncScheduleOvertimesToLogs(updatedSch, state.overtimeLogs || []);

    onSaveState(
      appendActivityLog(
        {
          ...state,
          history: nextHistory,
          overtimeLogs: nextOvertimeLogs,
          activeScheduleId: updatedSch.id,
        },
        'lembur',
        'Tambah Jadwal Lembur Mingguan',
        `W#${updatedSch.weekNumber}/${updatedSch.year} · ${newPlan.dayType} (${formatDateID(newPlan.startDate)}, ${newPlan.assignments.length} penugasan teknisi)`
      )
    );

    setOvertimeAssignPayload(null);
    setOvertimeDraft(null);
    onNotify(
      `Jadwal lembur ${newPlan.dayType} (${newPlan.assignments.length} teknisi) disimpan & disinkronkan ke Log Lembur.`,
      'success'
    );
  };

  const handleSaveEditedOvertimePlan = (updatedPlan: ScheduleOvertimePlan) => {
    if (!activeSchedule) return;
    const updatedSch: ScheduleRecord = appendScheduleChangeLog(
      {
        ...activeSchedule,
        overtimes: (activeSchedule.overtimes || []).map((p) => (p.id === updatedPlan.id ? updatedPlan : p)),
      },
      'lembur',
      'Edit Jadwal Lembur',
      `${updatedPlan.dayType} (${formatDateID(updatedPlan.startDate)})${updatedPlan.reason ? ` — ${updatedPlan.reason}` : ''}.`
    );
    const nextHistory = state.history.map((h) => (h.id === updatedSch.id ? updatedSch : h));
    const nextOvertimeLogs = syncScheduleOvertimesToLogs(updatedSch, state.overtimeLogs || []);
    onSaveState(
      appendActivityLog(
        {
          ...state,
          history: nextHistory,
          overtimeLogs: nextOvertimeLogs,
        },
        'lembur',
        'Edit Jadwal Lembur Mingguan',
        `Memperbarui lembur ${updatedPlan.dayType} (${formatDateID(updatedPlan.startDate)}) pada W#${updatedSch.weekNumber}/${updatedSch.year}.`
      )
    );
    setEditingOvertimePlan(null);
    onNotify(`Jadwal lembur ${updatedPlan.dayType} diperbarui & log lembur tersinkron.`, 'success');
  };

  const handleConfirmDeleteOvertimePlan = () => {
    if (!activeSchedule || !confirmDeleteOvertimePlan) return;
    const target = confirmDeleteOvertimePlan;
    const updatedSch: ScheduleRecord = appendScheduleChangeLog(
      {
        ...activeSchedule,
        overtimes: (activeSchedule.overtimes || []).filter((p) => p.id !== target.id),
      },
      'lembur',
      'Hapus Jadwal Lembur',
      `Menghapus lembur ${target.dayType} (${formatDateID(target.startDate)}).`
    );
    const nextHistory = state.history.map((h) => (h.id === updatedSch.id ? updatedSch : h));
    const nextOvertimeLogs = syncScheduleOvertimesToLogs(updatedSch, state.overtimeLogs || []);
    onSaveState(
      appendActivityLog(
        {
          ...state,
          history: nextHistory,
          overtimeLogs: nextOvertimeLogs,
        },
        'lembur',
        'Hapus Jadwal Lembur Mingguan',
        `Menghapus lembur ${target.dayType} (${formatDateID(target.startDate)}) dari W#${updatedSch.weekNumber}/${updatedSch.year}.`
      )
    );
    setConfirmDeleteOvertimePlan(null);
    onNotify(`Jadwal lembur ${target.dayType} & log terkait dihapus.`, 'info');
  };

  const handleConfirmVacantBackups = (choices: { techUid: string; mode: 'backup' | 'move' }[]) => {
    if (!vacantDraft) return;
    let updatedAssignments = [...vacantDraft.baseAssignments];
    vacantSlots.forEach((sl, idx) => {
      const ch = choices[idx];
      if (!ch || !ch.techUid) return;
      if (ch.mode === 'move') {
        updatedAssignments = updatedAssignments.filter((a) => a.techUid !== ch.techUid);
      }
      const tObj = state.technicians.find((t) => t.uid === ch.techUid);
      updatedAssignments.push({
        slotId: uid('slot'),
        stableKey: makeStableKey(sl.deptId, sl.shiftId, ch.techUid),
        deptId: sl.deptId,
        shiftId: sl.shiftId,
        techUid: ch.techUid,
        isBackup: true,
        backupMode: ch.mode,
        isFlexible: tObj?.placementMode === 'flexible',
        isMergedBuildingSlot: sl.isMergedBuildingSlot,
        buildingName: sl.building,
        isCrossBuilding: false,
      });
    });
    const finalRec: ScheduleRecord = { ...vacantDraft, baseAssignments: updatedAssignments };
    setVacantDraft(null);
    setVacantSlots([]);
    finalizeScheduleSave(finalRec);
  };

  const handleConfirmSwap = (participants: string[], note: string, steps: SwapStepDetail[]) => {
    if (!activeSchedule) return;
    const swId = uid('sw');
    const now = new Date().toISOString();
    const participantNamesPreview = participants
      .map((id) => state.technicians.find((t) => t.uid === id)?.name || '-')
      .join(' ↔ ');
    const updatedSch: ScheduleRecord = appendScheduleChangeLog(
      {
        ...activeSchedule,
        swaps: [...activeSchedule.swaps, { id: swId, participants, note, timestamp: now }],
      },
      'tukar_shift',
      'Tukar Shift',
      `${participantNamesPreview}${note ? ` (${note})` : ''}.`,
      now
    );
    const nextHistory = state.history.map((h) => (h.id === activeSchedule.id ? updatedSch : h));
    const nextSwapLogs = [
      ...state.swapLogs,
      {
        id: swId,
        scheduleId: activeSchedule.id,
        weekNumber: activeSchedule.weekNumber,
        year: activeSchedule.year,
        steps,
        note,
        status: 'Aktif' as const,
        timestamp: now,
      },
    ];
    const participantNames = participants
      .map((id) => state.technicians.find((t) => t.uid === id)?.name || '-')
      .join(' ↔ ');
    onSaveState(
      appendActivityLog(
        { ...state, history: nextHistory, swapLogs: nextSwapLogs },
        'tukar_shift',
        'Tukar Shift Mingguan',
        `W#${activeSchedule.weekNumber}/${activeSchedule.year}: ${participantNames}${note ? ` (${note})` : ''}`
      )
    );
    onNotify('Tukar shift berhasil diterapkan.', 'success');
  };

  const handleCancelSwap = (swId: string) => {
    if (!activeSchedule) return;
    const targetSwap = activeSchedule.swaps.find((s) => s.id === swId);
    if (!targetSwap) return;
    const participantNames = targetSwap.participants
      .map((id) => state.technicians.find((t) => t.uid === id)?.name || '-')
      .join(' ↔ ');
    const participantSet = new Set(targetSwap.participants);
    const focusBuildings = [
      ...new Set([
        ...targetSwap.participants
          .map((id) => state.technicians.find((t) => t.uid === id)?.homeBuilding || '')
          .filter(Boolean),
        ...activeSchedule.baseAssignments
          .filter((a) => participantSet.has(a.techUid))
          .map((a) => a.buildingName || '')
          .filter(Boolean),
      ]),
    ];
    const updatedSch: ScheduleRecord = appendScheduleChangeLog(
      {
        ...activeSchedule,
        swaps: activeSchedule.swaps.filter((s) => s.id !== swId),
      },
      'tukar_shift',
      'Batalkan Tukar Shift',
      `Membatalkan tukar shift (${participantNames}).`
    );
    const nextHistory = state.history.map((h) => (h.id === activeSchedule.id ? updatedSch : h));
    const nextSwapLogs = state.swapLogs.map((l) => (l.id === swId ? { ...l, status: 'Dibatalkan' as const } : l));
    const proposedState: AppState = {
      ...state,
      history: nextHistory,
      swapLogs: nextSwapLogs,
    };

    setSwapModalOpen(false);
    setPendingConfirm({
      modal: {
        title: 'Batalkan Tukar Shift?',
        description: `Tukar shift (${participantNames}) pada W#${activeSchedule.weekNumber}/${activeSchedule.year} akan dibatalkan dan posisi shift dikembalikan seperti semula. Periksa perbandingan visual rotasi sebelum menerapkan.`,
        confirmLabel: 'Ya, Batalkan Tukar Shift',
        variant: 'danger',
        currentState: state,
        proposedState,
        baseWeek: activeSchedule.weekNumber,
        baseYear: activeSchedule.year,
        focusBuildings: focusBuildings.length > 0 ? focusBuildings : undefined,
        showRotationPreview: true,
        extraSummaryLines: [
          `Peserta tukar shift: ${participantNames}`,
          ...(targetSwap.note ? [`Alasan sebelumnya: ${targetSwap.note}`] : []),
        ],
        logCategory: 'tukar_shift',
        logAction: 'Batalkan Tukar Shift',
        logDetail: `Membatalkan tukar shift (${participantNames}) pada W#${activeSchedule.weekNumber}/${activeSchedule.year}.`,
        successMessage: 'Tukar shift dibatalkan.',
      },
    });
  };

  const handleSaveManualNotes = (
    generalNote: string,
    manualNotes: Record<string, string>,
    generalNoteColumns?: string[],
    generalNotePosition?: GeneralNotePosition,
    overtimeNotes?: Record<string, string>
  ) => {
    if (!activeSchedule) return;
    const {
      generalNoteColumns: _oldCols,
      generalNotePosition: _oldPos,
      ...restSch
    } = activeSchedule;
    const updatedOvertimes = overtimeNotes && activeSchedule.overtimes?.length
      ? activeSchedule.overtimes.map((plan) => ({
          ...plan,
          assignments: plan.assignments.map((asg) =>
            Object.prototype.hasOwnProperty.call(overtimeNotes, asg.id)
              ? { ...asg, note: overtimeNotes[asg.id] }
              : asg
          ),
        }))
      : activeSchedule.overtimes;
    const noteParts: string[] = [];
    if (generalNote !== (activeSchedule.generalNote || '')) noteParts.push('keterangan umum');
    if (JSON.stringify(manualNotes) !== JSON.stringify(activeSchedule.manualNotes || {})) noteParts.push('catatan jadwal');
    if (overtimeNotes && Object.keys(overtimeNotes).length > 0) noteParts.push('catatan lembur');
    const updatedSch: ScheduleRecord = appendScheduleChangeLog(
      {
        ...restSch,
        generalNote,
        manualNotes,
        ...(updatedOvertimes ? { overtimes: updatedOvertimes } : {}),
        ...(Array.isArray(generalNoteColumns) && generalNoteColumns.length > 1
          ? { generalNoteColumns }
          : {}),
        ...(generalNotePosition === 'right' ? { generalNotePosition: 'right' } : {}),
      },
      'catatan',
      'Perbarui Keterangan Manual',
      noteParts.length > 0 ? `Memperbarui ${noteParts.join(', ')}.` : 'Menyimpan ulang keterangan manual.'
    );
    const nextOvertimeLogs = updatedSch.overtimes?.length
      ? syncScheduleOvertimesToLogs(updatedSch, state.overtimeLogs || [])
      : state.overtimeLogs || [];
    onSaveState(
      appendActivityLog(
        {
          ...state,
          history: state.history.map((h) => (h.id === activeSchedule.id ? updatedSch : h)),
          overtimeLogs: nextOvertimeLogs,
        },
        'jadwal',
        'Simpan Keterangan Manual',
        `Memperbarui catatan jadwal W#${activeSchedule.weekNumber}/${activeSchedule.year}.`
      )
    );
    onNotify('Keterangan manual tersimpan.', 'success');
  };

  const handleUpdateScheduleDirect = (updated: ScheduleRecord) => {
    const logged = appendScheduleChangeLog(
      updated,
      'quick_edit',
      'Edit Cepat Sel Jadwal',
      `Mengubah penempatan teknisi langsung pada W#${updated.weekNumber}/${updated.year}.`
    );
    onSaveState(
      appendActivityLog(
        {
          ...state,
          history: state.history.map((h) => (h.id === logged.id ? logged : h)),
        },
        'jadwal',
        'Edit Cepat Sel Jadwal',
        `Mengubah penempatan teknisi pada W#${logged.weekNumber}/${logged.year}.`
      )
    );
  };

  // Matrix input helpers
  const bGroups = getBuildingGroups(state, true);
  const activeShifts = state.shifts.filter((s) => s.isActive !== false);
  const effectiveActiveShifts = displayedUseCustomShifts
    ? [
        ...activeShifts,
        ...activeCustomShifts.filter((s) => s.isActive !== false),
      ]
    : activeShifts;
  const matrixCols: { type: 'merged' | 'single'; building: string; deptIds: string[]; label: string; isCritical: boolean }[] = [];
  bGroups.forEach((g) => {
    if (isBuildingMerged(g.building, state)) {
      matrixCols.push({
        type: 'merged',
        building: g.building,
        deptIds: g.depts.map((d) => d.id),
        label: `Gabungan (${g.depts.map((d) => d.name).join(', ')})`,
        isCritical: g.depts.some((d) => d.priorityTier === 'critical'),
      });
    } else {
      g.depts.forEach((d) =>
        matrixCols.push({
          type: 'single',
          building: g.building,
          deptIds: [d.id],
          label: d.name,
          isCritical: d.priorityTier === 'critical',
        })
      );
    }
  });

  // Output navigation & stats
  const sortedHistoryAsc = [...state.history].sort((a, b) => a.year - b.year || a.weekNumber - b.weekNumber);
  const activeHistIdx = activeSchedule ? sortedHistoryAsc.findIndex((h) => h.id === activeSchedule.id) : -1;
  const effActive = activeSchedule ? getEffectiveAssignments(activeSchedule) : [];
  const bDataActive = activeSchedule ? buildModeDeptStructure(activeSchedule, state) : [];

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* 1. INPUT MINGGUAN */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3.5 mb-4">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">1. Input Jadwal Jam Kerja Bagian Produksi (Mingguan)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Bagian Prioritas Kritis selalu dijadwalkan lebih dulu sebelum bagian lainnya.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {ro && existingForWeek && !isOvertimeMode && (
              <>
                <button
                  type="button"
                  onClick={handleEditCurrentWeek}
                  className="flex-1 sm:flex-none justify-center inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 sm:px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Jadwal
                </button>
                <button
                  type="button"
                  onClick={handleEnterOvertimeMode}
                  className="flex-1 sm:flex-none justify-center inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3 sm:px-3.5 py-2 text-xs font-semibold text-violet-900 hover:bg-violet-100 whitespace-nowrap shrink-0"
                >
                  <CalendarClock className="h-3.5 w-3.5" />
                  Input Lembur
                </button>
              </>
            )}
            {isOvertimeMode && (
              <button
                type="button"
                onClick={handleCancelOvertimeMode}
                className="flex-1 sm:flex-none justify-center inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 sm:px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <X className="h-3.5 w-3.5" />
                Batal Lembur
              </button>
            )}
            {!ro && dashboard.replaceScheduleId && existingForWeek && !isOvertimeMode && (
              <button
                type="button"
                onClick={handleCancelEdit}
                className="flex-1 sm:flex-none justify-center inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 sm:px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <X className="h-3.5 w-3.5" />
                Batal Edit
              </button>
            )}
            {!isOvertimeMode && (
              <button
                type="button"
                onClick={handlePrepareNewWeek}
                className="flex-1 sm:flex-none justify-center inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3 sm:px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Siapkan Minggu Baru
              </button>
            )}
          </div>
        </div>

        {isOvertimeMode && overtimeDraft && existingForWeek ? (
          <div className="mb-4 rounded-lg border border-orange-300 bg-orange-50 px-4 py-2.5 text-xs text-orange-950">
            <strong>Mode Input Lembur Teknisi (W#{existingForWeek.weekNumber}/{existingForWeek.year}):</strong>{' '}
            Tabel jam kerja dikosongkan sementara khusus untuk memilih jadwal lembur tanpa mengubah jadwal utama mingguan. Pilih hari lembur, rentang tanggal &amp; jam (maksimal 1 hari), centang jam kerja lembur di tabel, lalu klik <strong>Generate Lembur</strong>.
          </div>
        ) : (
          ro &&
          existingForWeek && (
            <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              <strong>Mode Read-Only:</strong> Jadwal minggu ini sudah tersimpan. Klik <strong>Edit Jadwal</strong> untuk mengubah minggu ini, <strong>Input Lembur</strong> untuk menambah lembur teknisi, atau <strong>Siapkan Minggu Baru</strong> untuk menambah jadwal minggu baru.
            </div>
          )
        )}

        {!existingForWeek && !dashboard.replaceScheduleId && (
          <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-900">
            Belum ada jadwal tersimpan pada <strong>Week #{dashboard.weekNumber} ({dashboard.year})</strong>. Silakan centang jam kerja aktif dan tekan OK.
          </div>
        )}

        {/* Period Control Bar OR Overtime Day & Window Bar */}
        {isOvertimeMode && overtimeDraft && existingForWeek ? (
          <div className="mb-4 rounded-lg border border-orange-200 bg-orange-50/75 p-3.5 space-y-2.5">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-4">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Pilih Hari Lembur (W#{existingForWeek.weekNumber}/{existingForWeek.year})
                </label>
                <select
                  value={overtimeDraft.dayType}
                  onChange={(e) => handleChangeOvertimeDay(e.target.value as OvertimeDayType)}
                  className="w-full rounded-lg border border-orange-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-900"
                >
                  {WEEK_DAY_OPTIONS.map((d) => {
                    const dt = getDateForWeekDay(existingForWeek.weekNumber, existingForWeek.year, d);
                    return (
                      <option key={d} value={d}>
                        {d} — {formatDateID(dt)}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="md:col-span-4">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Tanggal &amp; Waktu Mulai Lembur
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={overtimeDraft.startDate}
                    onChange={(e) => setOvertimeDraft({ ...overtimeDraft, startDate: e.target.value })}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-data"
                  />
                  <input
                    type="time"
                    value={overtimeDraft.startTime}
                    onChange={(e) => setOvertimeDraft({ ...overtimeDraft, startTime: e.target.value })}
                    className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-data"
                  />
                </div>
              </div>
              <div className="md:col-span-4">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Tanggal &amp; Waktu Selesai Lembur
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={overtimeDraft.endDate}
                    onChange={(e) => setOvertimeDraft({ ...overtimeDraft, endDate: e.target.value })}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-data"
                  />
                  <input
                    type="time"
                    value={overtimeDraft.endTime}
                    onChange={(e) => setOvertimeDraft({ ...overtimeDraft, endTime: e.target.value })}
                    className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-data"
                  />
                </div>
              </div>
            </div>
            {(() => {
              const check = validateOvertimeWindow(
                overtimeDraft.startDate,
                overtimeDraft.startTime,
                overtimeDraft.endDate,
                overtimeDraft.endTime
              );
              const hrs = computeSpanDurationHours(
                overtimeDraft.startDate,
                overtimeDraft.startTime,
                overtimeDraft.endDate,
                overtimeDraft.endTime
              );
              return (
                <div
                  className={`text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                    check.ok ? 'text-orange-950' : 'text-red-700 font-semibold'
                  }`}
                >
                  <span>
                    {check.ok
                      ? `Periode Lembur: ${getDayName(overtimeDraft.startDate)}, ${formatDateID(overtimeDraft.startDate)} (${overtimeDraft.startTime}) s/d ${getDayName(overtimeDraft.endDate)}, ${formatDateID(overtimeDraft.endDate)} (${overtimeDraft.endTime})`
                      : check.error}
                  </span>
                  <span className="font-mono-data font-bold">Durasi Rentang: {hrs} jam (Maks 1 hari)</span>
                </div>
              );
            })()}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 mb-4">
            <div
              className={`rounded-lg border p-3.5 ${
                isCurActual
                  ? 'border-emerald-300 bg-emerald-50/75'
                  : isNxtActual
                  ? 'border-sky-300 bg-sky-50/75'
                  : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[11px] font-bold text-slate-500">Tahun &amp; Week Number</span>
                <span
                  className={`text-[11px] font-bold ${
                    isCurActual ? 'text-emerald-800' : isNxtActual ? 'text-sky-800' : 'text-blue-900'
                  }`}
                >
                  {isCurActual
                    ? `Minggu Ini (W#${actual.week})`
                    : isNxtActual
                    ? `Minggu Depan (W#${nextActual.week})`
                    : `Aktual: W#${actual.week}/${actual.year}`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={dashboard.year}
                  onChange={(e) => loadWeek(dashboard.weekNumber, parseInt(e.target.value, 10) || actual.year)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold font-mono-data tabular-nums"
                  aria-label="Pilih Tahun"
                >
                  {selectableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
                <div
                  className={`inline-flex items-center rounded-lg border p-0.5 ${
                    isCurActual
                      ? 'border-emerald-400 bg-emerald-100/80'
                      : isNxtActual
                      ? 'border-sky-400 bg-sky-100/80'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const p = stepWeekPair(dashboard.weekNumber, dashboard.year, -1);
                      loadWeek(p.week, p.year);
                    }}
                    className="rounded-md px-2.5 py-1 text-sm font-bold text-slate-700 hover:bg-white/80"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={53}
                    value={dashboard.weekNumber}
                    onChange={(e) => loadWeek(Math.min(53, Math.max(1, parseInt(e.target.value, 10) || 1)), dashboard.year)}
                    className="w-12 bg-transparent text-center text-sm font-extrabold font-mono-data tabular-nums focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const p = stepWeekPair(dashboard.weekNumber, dashboard.year, 1);
                      loadWeek(p.week, p.year);
                    }}
                    className="rounded-md px-2.5 py-1 text-sm font-bold text-slate-700 hover:bg-white/80"
                  >
                    +
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => loadWeek(actual.week, actual.year)}
                  title="Kembali ke Minggu Ini"
                  className="rounded-lg border border-slate-300 bg-white p-2 text-slate-700 hover:bg-slate-100"
                >
                  <Calendar className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                <span>Tanggal &amp; Waktu Mulai</span>
                <span className="font-mono-data text-blue-800">{displayStartTime}</span>
              </div>
              <div className="text-sm font-bold text-slate-900 mt-1">
                {getDayName(displayStartDate)}, {formatDateID(displayStartDate)}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                <span>Tanggal &amp; Waktu Selesai</span>
                <span className="font-mono-data text-amber-700">{displayEndTime}</span>
              </div>
              <div className="text-sm font-bold text-slate-900 mt-1">
                {getDayName(displayEndDate)}, {formatDateID(displayEndDate)}
              </div>
            </div>
          </div>
        )}

        {/* Custom Period Toggle (hidden during Overtime Input Mode) */}
        {!isOvertimeMode && (
          <div className="mb-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-blue-950 cursor-pointer">
              <input
                type="checkbox"
                disabled={ro}
                checked={dashboard.isCustomPeriod}
                onChange={(e) =>
                  onUpdateDashboard({
                    ...dashboard,
                    isCustomPeriod: e.target.checked,
                    customStartDate: dashboard.customStartDate || span.startDate,
                    customEndDate: dashboard.customEndDate || span.endDate,
                  })
                }
                className="h-4 w-4 accent-blue-700"
              />
              Periode Khusus (Jadwal minggu ini tidak sesuai rentang default mingguan)
            </label>
          </div>
        )}

        {!isOvertimeMode && dashboard.isCustomPeriod && (
          <div className="mb-4 grid grid-cols-1 sm:grid-cols-5 gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tgl Mulai</label>
              <input
                type="date"
                disabled={ro}
                value={dashboard.customStartDate}
                onChange={(e) => onUpdateDashboard({ ...dashboard, customStartDate: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Jam Mulai</label>
              <input
                type="time"
                disabled={ro}
                value={dashboard.customStartTime}
                onChange={(e) => onUpdateDashboard({ ...dashboard, customStartTime: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tgl Selesai</label>
              <input
                type="date"
                disabled={ro}
                value={dashboard.customEndDate}
                onChange={(e) => onUpdateDashboard({ ...dashboard, customEndDate: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Jam Selesai</label>
              <input
                type="time"
                disabled={ro}
                value={dashboard.customEndTime}
                onChange={(e) => onUpdateDashboard({ ...dashboard, customEndTime: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Keterangan</label>
              <input
                type="text"
                disabled={ro}
                value={dashboard.customPeriodNote}
                placeholder="Libur / Lembur"
                onChange={(e) => onUpdateDashboard({ ...dashboard, customPeriodNote: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
        )}

        {/* Weekly Custom Shift Checkbox & Inline Builder */}
        <div className="mb-3">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-blue-950 cursor-pointer">
            <input
              type="checkbox"
              disabled={ro && !isOvertimeMode}
              checked={displayedUseCustomShifts}
              onChange={(e) => handleToggleUseCustomShifts(e.target.checked)}
              className="h-4 w-4 accent-blue-700"
            />
            <span>
              {isOvertimeMode
                ? 'Aktifkan Jam Shift Custom Lembur (Khusus Rencana Lembur Ini)'
                : 'Aktifkan Jam Shift Custom (Khusus Minggu Ini Saja)'}
            </span>
            {displayedUseCustomShifts && activeCustomShifts.length > 0 && (
              <span className="font-mono-data text-[11px] font-bold text-amber-800">
                ({activeCustomShifts.length} shift custom)
              </span>
            )}
          </label>

          {displayedUseCustomShifts && (
            <div className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-amber-950">
                    {isOvertimeMode
                      ? `Jam Shift Custom Lembur (${overtimeDraft?.dayType || 'Sabtu'} — W#${dashboard.weekNumber}/${dashboard.year})`
                      : `Jam Shift Custom Berlaku Hanya untuk W#${dashboard.weekNumber}/${dashboard.year}`}
                  </div>
                  <div className="text-[11px] text-amber-900">
                    Tidak mengubah Master Jam Kerja. Pilih basis grup shift agar aturan rotasi &amp; anti-duplikat shift tetap sinkron.
                  </div>
                  {!isOvertimeMode && (
                    <div className="text-[11px] text-amber-900 mt-1">
                      Pada mode output <strong>Matriks Shift</strong>, teknisi di bagian yang memakai jam custom otomatis diberi catatan jam shift{' '}
                      <span className="font-bold px-1 rounded bg-[#fecaca]">
                        HH:mm - HH:mm
                      </span>{' '}
                      (1x saat klik Generate, dapat diubah manual di Keterangan per Teknisi).
                    </div>
                  )}
                </div>
              </div>

              {(!ro || isOvertimeMode) && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Basis Grup</label>
                    <select
                      value={csGroup}
                      onChange={(e) =>
                        applyCustomPresetGroup(
                          e.target.value as 'Shift 1' | 'Shift 2' | 'Shift 3' | 'Non-Shift'
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="Shift 1">Shift 1</option>
                      <option value="Shift 2">Shift 2</option>
                      <option value="Shift 3">Shift 3</option>
                      <option value="Non-Shift">Non-Shift</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Kode</label>
                    <input
                      type="text"
                      value={csCode}
                      onChange={(e) => setCsCode(e.target.value)}
                      placeholder="C-S1"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-data"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Nama Jam Kerja</label>
                    <input
                      type="text"
                      value={csName}
                      onChange={(e) => setCsName(e.target.value)}
                      placeholder="Shift 1 Custom"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-2 grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Mulai</label>
                      <input
                        type="time"
                        value={csStart}
                        onChange={(e) => setCsStart(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-1.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Selesai</label>
                      <input
                        type="time"
                        value={csEnd}
                        onChange={(e) => setCsEnd(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-1.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-3 flex items-center gap-1.5">
                    <input
                      type="color"
                      value={csColor}
                      onChange={(e) => setCsColor(e.target.value)}
                      aria-label="Warna Shift Custom"
                      className="h-8 w-9 shrink-0 rounded border border-slate-300 bg-white p-0.5 cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={handleSaveCustomShift}
                      className="flex-1 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 whitespace-nowrap"
                    >
                      {editingCustomShiftId ? 'Simpan Shift' : '+ Tambah ke Tabel'}
                    </button>
                    {editingCustomShiftId && (
                      <button
                        type="button"
                        onClick={resetCustomShiftForm}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Batal
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Shift Selection Matrix */}
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-xs bg-white">
            <thead>
              <tr>
                <th rowSpan={2} className="border border-slate-700 bg-blue-950 px-2 sm:px-3 py-2 text-left text-white min-w-[130px] sm:min-w-[180px]">
                  Jam Kerja Fix
                </th>
                <th rowSpan={2} className="border border-slate-700 bg-blue-950 px-2 sm:px-3 py-2 text-center text-white min-w-[88px] sm:min-w-[115px]">
                  Waktu
                </th>
                {bGroups.map((g) =>
                  isBuildingMerged(g.building, state) ? (
                    <th key={g.building} className="border border-slate-700 bg-slate-900 px-2 sm:px-3 py-2 text-center text-white">
                      {g.building} · Gabung
                    </th>
                  ) : (
                    <th
                      key={g.building}
                      colSpan={g.depts.length}
                      className="border border-slate-700 bg-slate-900 px-2 sm:px-3 py-2 text-center text-white"
                    >
                      {g.building}
                    </th>
                  )
                )}
              </tr>
              <tr>
                {matrixCols.map((col) => {
                  const count = (displayedSelections[col.deptIds[0]] || []).length;
                  return (
                    <th
                      key={col.deptIds.join(',')}
                      className={`border border-blue-900 px-2 sm:px-3 py-2 text-center text-white min-w-[96px] sm:min-w-[125px] ${
                        col.isCritical ? 'bg-amber-700' : 'bg-blue-900'
                      }`}
                    >
                      <div>{col.label}</div>
                      <div className="mt-0.5 text-[10px] font-mono-data opacity-90">
                        {col.isCritical ? 'Prioritas Kritis · ' : ''}
                        {count}/3 {isOvertimeMode ? 'lembur' : 'shift'}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {effectiveActiveShifts.map((sh) => {
                const grp = getShiftGroupKey(sh);
                const isWeeklyCustom = activeCustomShifts.some((c) => c.id === sh.id);
                return (
                  <tr
                    key={sh.id}
                    className={isWeeklyCustom ? 'bg-amber-50/45 hover:bg-amber-50/80' : 'hover:bg-slate-50/70'}
                  >
                    <td className="border border-slate-200 px-2 sm:px-3 py-1.5 sm:py-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                          <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: sh.color }} />
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                              <span>{sh.name}</span>
                              {isWeeklyCustom && (
                                <span className="text-[10px] font-bold text-amber-800">
                                  ({isOvertimeMode ? 'Custom Lembur' : 'Custom Minggu Ini'})
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {sh.shiftGroup} · {sh.code}
                            </div>
                          </div>
                        </div>
                        {isWeeklyCustom && (!ro || isOvertimeMode) && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleEditCustomShift(sh)}
                              className="rounded p-1 text-slate-600 hover:bg-white hover:text-blue-800"
                              title="Edit Shift Custom"
                              aria-label="Edit Shift Custom"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCustomShift(sh.id)}
                              className="rounded p-1 text-red-600 hover:bg-red-50"
                              title="Hapus Shift Custom"
                              aria-label="Hapus Shift Custom"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="border border-slate-200 px-2 sm:px-3 py-1.5 sm:py-2 text-center font-bold font-mono-data text-blue-950 whitespace-nowrap">
                      {sh.start} - {sh.end}
                    </td>
                    {matrixCols.map((col) => {
                      const arr = displayedSelections[col.deptIds[0]] || [];
                      const checked = arr.includes(sh.id);
                      const maxLock = !checked && arr.length >= 3;
                      const sameGrp =
                        !checked &&
                        arr.some((id) => getShiftGroupKey(shiftPool.find((s) => s.id === id)) === grp);
                      const matrixLocked = ro && !isOvertimeMode;
                      const disabled = matrixLocked || maxLock || sameGrp;
                      return (
                        <td
                          key={col.deptIds.join(',')}
                          onClick={() => !disabled && toggleMatrixCell(col.deptIds, sh.id)}
                          className={`border border-slate-200 text-center py-2 ${
                            checked
                              ? isOvertimeMode
                                ? 'bg-orange-100/90'
                                : 'bg-blue-100/80'
                              : disabled
                              ? 'bg-slate-100/70 opacity-50 cursor-not-allowed'
                              : isOvertimeMode
                                ? 'cursor-pointer hover:bg-orange-50'
                                : 'cursor-pointer hover:bg-blue-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={disabled}
                            onChange={() => {}}
                            className={`h-4 w-4 cursor-pointer ${isOvertimeMode ? 'accent-orange-600' : 'accent-blue-700'}`}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Special Assignments & Leave Checkbox Toggle (hidden in Overtime Mode) */}
        {!isOvertimeMode ? (
          <>
            <div className="mt-4">
              <label
                className={`inline-flex items-center gap-2 text-xs font-semibold text-teal-950 ${
                  ro ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={ro}
                  checked={showSpecialPanel}
                  onChange={(e) => {
                    if (ro) return;
                    setShowSpecialPanel(e.target.checked);
                  }}
                  className="h-4 w-4 accent-teal-700 disabled:cursor-not-allowed"
                />
                <span>Penugasan Khusus &amp; Cuti / Izin Teknisi</span>
                {dashboard.specialAssignments.length > 0 && (
                  <span className="font-mono-data text-[11px] font-bold text-teal-700">
                    ({dashboard.specialAssignments.length} aktif)
                  </span>
                )}
              </label>
            </div>

            {showSpecialPanel && (
              <div className="mt-3 rounded-lg border border-teal-200 bg-teal-50/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-teal-950">Penugasan Khusus &amp; Cuti / Izin Teknisi</h3>
                    <p className="text-[11px] text-teal-800">
                      Teknisi yang ditugaskan khusus atau cuti/izin dikeluarkan dari rotasi reguler dan bisa diisi pengganti otomatis.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={ro}
                      onClick={copyLastWeekSpecials}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Salin Tugas Minggu Lalu
                    </button>
                    <button
                      type="button"
                      disabled={ro}
                      onClick={() => {
                        setEditingSa(null);
                        setSaModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Tambah Tugas Khusus / Cuti
                    </button>
                  </div>
                </div>

                {dashboard.specialAssignments.length === 0 ? (
                  <div className="mt-2.5 text-xs italic text-slate-500">
                    Belum ada penugasan khusus atau cuti/izin pada minggu ini.
                  </div>
                ) : (
                  <div className="mt-3 space-y-2">
                    {dashboard.specialAssignments.map((sa) => {
                      const t = state.technicians.find((x) => x.uid === sa.techUid);
                      const d = state.departments.find((x) => x.id === sa.deptId);
                      const prog = sa.startWeek
                        ? Math.max(1, getWeekDiff(sa.startWeek, sa.startYear, dashboard.weekNumber, dashboard.year) + 1)
                        : 1;
                      const timeInfo =
                        sa.kind === 'leave'
                          ? sa.leaveReason || 'Cuti / Izin'
                          : sa.mode === 'shift'
                          ? formatCompactShiftLabel(shiftPool.find((s) => s.id === sa.shiftId))
                          : `${sa.manualLabel || 'Tugas Khusus'} (${sa.manualStart}-${sa.manualEnd})`;
                      const repName =
                        sa.replacementTechUid && sa.replacementTechUid !== 'auto'
                          ? state.technicians.find((x) => x.uid === sa.replacementTechUid)?.name || '-'
                          : 'Otomatis';

                      return (
                        <div
                          key={sa.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-white px-3 py-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 text-slate-700">
                            <span className="font-bold text-teal-900">
                              {sa.kind === 'leave' ? 'Cuti/Izin' : 'Tugas Khusus'}
                            </span>
                            <span>·</span>
                            <strong className="text-slate-900">{t?.name || '-'}</strong>
                            <span>→</span>
                            <span className="font-semibold text-blue-900">
                              {sa.kind === 'leave' ? 'Off Kerja' : `${d?.building || ''} · ${d?.name || '-'}`}
                            </span>
                            <span>·</span>
                            <span className="font-mono-data">{timeInfo}</span>
                            <span>·</span>
                            <span className="font-mono-data">
                              Minggu {prog}/{sa.durationWeeks}
                            </span>
                            {sa.needReplacement && (
                              <>
                                <span>·</span>
                                <span className="font-semibold text-blue-700">Pengganti: {repName}</span>
                              </>
                            )}
                            {sa.note && <span className="italic text-slate-500">({sa.note})</span>}
                          </div>
                          {!ro && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSa(sa);
                                  setSaModalOpen(true);
                                }}
                                className="rounded border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-100"
                                title="Edit"
                                aria-label="Edit"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSpecial(sa.id)}
                                className="rounded p-1.5 text-red-600 hover:bg-red-50"
                                title="Hapus"
                                aria-label="Hapus"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
            Catatan: Teknisi yang sedang Cuti/Izin atau Tugas Khusus pada minggu ini akan ditandai otomatis di pop-up pemilihan manual teknisi lembur.
          </div>
        )}

        {/* Action Footer */}
        <div className="mt-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <div className="text-xs font-semibold text-slate-600">
            {isOvertimeMode && overtimeDraft
              ? `Mode Input Lembur: ${overtimeDraft.dayType} (W#${dashboard.weekNumber}/${dashboard.year})`
              : ro && existingForWeek
              ? `Mode Read-Only (W#${dashboard.weekNumber}/${dashboard.year})`
              : dashboard.replaceScheduleId
              ? `Mode Edit W#${dashboard.weekNumber}/${dashboard.year}`
              : `Input Baru W#${dashboard.weekNumber}/${dashboard.year}`}
          </div>
          {isOvertimeMode ? (
            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleCancelOvertimeMode}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <X className="h-3.5 w-3.5" />
                Batal
              </button>
              <button
                type="button"
                onClick={handleGenerateOvertime}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-violet-700 px-5 py-2 text-xs font-bold text-white hover:bg-violet-800 text-center"
              >
                <CalendarClock className="h-3.5 w-3.5" />
                Generate Lembur
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 w-full sm:w-auto">
              <button
                type="button"
                disabled={ro}
                onClick={copyLastWeekShifts}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <Copy className="h-3.5 w-3.5" />
                Salin Pilihan Minggu Lalu
              </button>
              <button
                type="button"
                disabled={ro}
                onClick={handleGenerateAndSave}
                className="rounded-lg bg-blue-800 px-5 py-2 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-40 text-center"
              >
                OK — Generate &amp; Simpan Jadwal
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 2. OUTPUT SCHEDULE */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3.5 mb-4">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">2. Hasil Output Jadwal Shift Teknisi</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ketuk ikon pensil pada sel matriks untuk edit cepat, atau filter per teknisi untuk melihat jadwal individunya.
            </p>
          </div>
          <div className="w-full sm:w-auto">
            <select
              value={techFilterUid}
              onChange={(e) => setTechFilterUid(e.target.value)}
              className="w-full sm:w-auto max-w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="">Semua Teknisi (100%)</option>
              {state.technicians.map((t) => (
                <option key={t.uid} value={t.uid}>
                  Sorot: {t.name} ({t.role === 'leader' ? 'Leader' : t.homeBuilding})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Mode & Action Toolbar */}
        <div className="mb-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 sm:px-3.5 sm:py-2.5">
          <div className="grid grid-cols-3 sm:inline-flex rounded-lg bg-slate-200/80 p-1 w-full sm:w-auto gap-0.5">
            {(['matrix', 'dept', 'shift'] as OutputMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeOutputMode(m)}
                className={`rounded-md px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-center leading-tight transition-colors ${
                  outputMode === m ? 'bg-white text-blue-950 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m === 'matrix' ? 'Matriks Shift' : m === 'dept' ? 'Per Bagian' : 'Per Jam Kerja'}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setRotDiagramOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100 whitespace-nowrap"
              title="Lihat gambar skema perputaran teknisi searah jarum jam per gedung"
            >
              <RotateCw className="h-3.5 w-3.5 shrink-0" />
              <span>Skema Rotasi</span>
            </button>
            <button
              type="button"
              disabled={!activeSchedule}
              onClick={() => setSwapModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40 whitespace-nowrap"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
              <span>Tukar Shift</span>
            </button>
            <button
              type="button"
              onClick={handleToggleTableSizePanel}
              className={`col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                showTableSizePanel
                  ? 'border-blue-700 bg-blue-800 text-white hover:bg-blue-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
              title="Atur lebar kolom, skala lebar seluruh tabel, dan tinggi baris"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              <span>Ukuran Tabel</span>
            </button>
          </div>
        </div>

        {/* Output Display Visibility Checkboxes */}
        <div className="mb-4 flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center gap-y-2 sm:gap-x-5 rounded-lg border border-slate-200 bg-white px-3 sm:px-3.5 py-2.5 sm:py-2 text-xs">
          <span className="text-[11px] font-bold text-slate-500">Tampilan Keterangan Output:</span>
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={displayOptions.showRangkap}
              onChange={(e) => updateDisplayOptions({ showRangkap: e.target.checked })}
              className="h-3.5 w-3.5 accent-blue-700 shrink-0"
            />
            <span>Keterangan Rangkap</span>
          </label>
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={displayOptions.showRotationAndMeta}
              onChange={(e) => updateDisplayOptions({ showRotationAndMeta: e.target.checked })}
              className="h-3.5 w-3.5 accent-blue-700 shrink-0"
            />
            <span>Posisi Rotasi &amp; Atribut (Lintas / Fix / Backup)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 font-semibold text-amber-900 cursor-pointer">
            <input
              type="checkbox"
              checked={displayOptions.showSwapStatus}
              onChange={(e) => updateDisplayOptions({ showSwapStatus: e.target.checked })}
              className="h-3.5 w-3.5 accent-amber-600 shrink-0"
            />
            <span>Status Tukar Shift (⇄)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={displayOptions.showDeptPriority !== false}
              onChange={(e) => updateDisplayOptions({ showDeptPriority: e.target.checked })}
              className="h-3.5 w-3.5 accent-blue-700 shrink-0"
            />
            <span>Keterangan Prioritas Bagian</span>
          </label>
        </div>

        {/* Summary Metrics */}
        {activeSchedule && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 mb-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 sm:px-3.5 sm:py-2.5">
              <div className="text-[11px] font-semibold text-slate-500">Gedung Aktif</div>
              <div className="text-base sm:text-lg font-extrabold text-blue-950 font-mono-data">{bDataActive.length}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 sm:px-3.5 sm:py-2.5">
              <div className="text-[11px] font-semibold text-slate-500">Bagian / Unit Aktif</div>
              <div className="text-base sm:text-lg font-extrabold text-blue-950 font-mono-data">
                {bDataActive.reduce((s, b) => s + b.deptBlocks.length, 0)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 sm:px-3.5 sm:py-2.5">
              <div className="text-[11px] font-semibold text-slate-500">Teknisi Bertugas</div>
              <div className="text-base sm:text-lg font-extrabold text-blue-950 font-mono-data">
                {new Set(effActive.map((a) => a.techUid)).size} / {state.technicians.filter((t) => t.isActive !== false).length}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 sm:px-3.5 sm:py-2.5">
              <div className="text-[11px] font-semibold text-slate-500">Tugas Khusus · Tukar</div>
              <div className="text-base sm:text-lg font-extrabold text-blue-950 font-mono-data">
                {activeSchedule.specialAssignments.length} · {activeSchedule.swaps.length}
              </div>
            </div>
          </div>
        )}

        {/* Short Rest Warnings */}
        {activeSchedule?.warnings && activeSchedule.warnings.length > 0 && (
          <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 space-y-1">
            <div className="flex items-center gap-1.5 font-bold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Peringatan Transisi Jam Istirahat Singkat (&lt; 8 jam dari minggu lalu):
            </div>
            <ul className="list-disc pl-5 space-y-0.5">
              {activeSchedule.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Live Table Size & Column Width Controls (no-export) */}
        <TableSizePanel
          open={showTableSizePanel}
          draftStyle={effectiveTableStyle}
          hasChanges={hasTableStyleChanges}
          schedule={activeSchedule}
          state={state}
          outputMode={outputMode}
          isCompact={isCompactOutput}
          onChangeDraft={handleChangeDraftTableStyle}
          onSave={handleSaveTableStyle}
          onCancel={handleCancelTableSizePanel}
        />

        {/* Exportable Printable Banner + Table WITH Right-Side Icon Action Rail */}
        {(() => {
          const hasGeneralNotes = Boolean(
            activeSchedule && getGeneralNoteColumns(activeSchedule).length > 0
          );
          const isNoteRight = Boolean(
            hasGeneralNotes && activeSchedule?.generalNotePosition === 'right'
          );
          return (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-start justify-between gap-2.5 sm:gap-3">
          <div className="flex-1 min-w-0">
            <div
              ref={exportAreaRef}
              className="w-full rounded-lg border border-slate-200 bg-[#f8fafd] p-2.5 sm:p-4"
            >
              <OutputHeaderBanner
                schedule={activeSchedule}
                state={state}
                fallbackWeek={dashboard.weekNumber}
                fallbackYear={dashboard.year}
                showSavedTimestamp
                onClickSavedTimestamp={activeSchedule ? () => setChangeLogModalOpen(true) : undefined}
                scopeBadge={pngCaptureScope === 'overtime' ? 'KHUSUS JADWAL LEMBUR' : undefined}
                rightControls={
                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={activeHistIdx <= 0}
                      onClick={() => activeHistIdx > 0 && onSelectSchedule(sortedHistoryAsc[activeHistIdx - 1])}
                      className="no-export rounded-md border border-slate-300 bg-white p-1.5 sm:p-1 text-slate-800 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                      title="Jadwal Tersimpan Sebelumnya"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    {(() => {
                      const outW = activeSchedule ? activeSchedule.weekNumber : dashboard.weekNumber;
                      const outY = activeSchedule ? activeSchedule.year : dashboard.year;
                      const isOutCur = outW === actual.week && outY === actual.year;
                      const isOutNxt = outW === nextActual.week && outY === nextActual.year;
                      return (
                        <span
                          className={`rounded-md border px-2.5 sm:px-3 py-1 text-xs font-bold font-mono-data tabular-nums ${
                            isOutCur
                              ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                              : isOutNxt
                                ? 'bg-sky-100 border-sky-300 text-sky-900'
                                : 'bg-[#eef3fa] border-slate-200 text-slate-800'
                          }`}
                        >
                          Week #{outW} ({outY})
                        </span>
                      );
                    })()}
                    <button
                      type="button"
                      disabled={activeHistIdx === -1 || activeHistIdx >= sortedHistoryAsc.length - 1}
                      onClick={() =>
                        activeHistIdx !== -1 &&
                        activeHistIdx < sortedHistoryAsc.length - 1 &&
                        onSelectSchedule(sortedHistoryAsc[activeHistIdx + 1])
                      }
                      className="no-export rounded-md border border-slate-300 bg-white p-1.5 sm:p-1 text-slate-800 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                      title="Jadwal Tersimpan Berikutnya"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                }
              />

              <div className={isFitContainer && pngCaptureScope !== 'overtime' ? 'w-fit max-w-full mx-auto' : 'w-full'}>
                {pngCaptureScope !== 'overtime' && (
                  <>
                    {isNoteRight ? (
                      <div className="flex flex-col md:flex-row items-stretch justify-center gap-3">
                        <div className={isFitContainer ? 'min-w-0 max-w-full' : 'flex-1 min-w-0'}>
                          <OutputTable
                            schedule={activeSchedule}
                            state={state}
                            outputMode={outputMode}
                            isCompact={isCompactOutput}
                            techFilterUid={techFilterUid}
                            displayOptions={displayOptions}
                            styleConfigOverride={effectiveTableStyle}
                            canQuickEdit={Boolean(activeSchedule)}
                            onQuickEditSlot={(target) => setQuickEditTarget(target)}
                          />
                        </div>
                        <GeneralNoteBlock schedule={activeSchedule} position="right" />
                      </div>
                    ) : (
                      <OutputTable
                        schedule={activeSchedule}
                        state={state}
                        outputMode={outputMode}
                        isCompact={isCompactOutput}
                        techFilterUid={techFilterUid}
                        displayOptions={displayOptions}
                        styleConfigOverride={effectiveTableStyle}
                        canQuickEdit={Boolean(activeSchedule)}
                        onQuickEditSlot={(target) => setQuickEditTarget(target)}
                      />
                    )}

                    {activeSchedule && activeSchedule.swaps.length > 0 && (
                      <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                        <div className="font-bold mb-1">Keterangan Tukar Shift (⇄):</div>
                        <ul className="list-disc pl-5 space-y-0.5">
                          {activeSchedule.swaps.map((sw) => (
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

                    {!isNoteRight && <GeneralNoteBlock schedule={activeSchedule} position="bottom" />}
                  </>
                )}

                {pngCaptureScope !== 'main' && (
                  <OvertimeOutputBlock
                    schedule={activeSchedule}
                    state={state}
                    canEdit={Boolean(activeSchedule && !isOvertimeMode)}
                    techFilterUid={techFilterUid}
                    styleConfigOverride={effectiveTableStyle}
                    onEditPlan={(plan) => setEditingOvertimePlan(plan)}
                    onDeletePlan={(plan) => setConfirmDeleteOvertimePlan(plan)}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Right-Side Vertical Icon Action Rail (strictly outside exportAreaRef & marked no-export) */}
          <aside
            aria-label="Aksi cepat output jadwal"
            className="no-export shrink-0 flex flex-row sm:flex-col items-center justify-center sm:justify-start gap-2.5 sm:sticky sm:top-20 rounded-xl border border-slate-200 bg-slate-50/90 p-2 shadow-sm"
          >
            {/* 1. Keterangan Manual */}
            <div className="group relative">
              <button
                type="button"
                disabled={!activeSchedule}
                onClick={() => setNotesModalOpen(true)}
                aria-label="Keterangan Manual — Edit catatan umum & per teknisi"
                title="Keterangan Manual: Edit catatan tambahan umum dan keterangan per teknisi"
                className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 shadow-xs transition-all hover:border-blue-400 hover:bg-blue-50 hover:text-blue-900 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <NotebookPen className="h-5 w-5" />
              </button>
              <div className="pointer-events-none hidden sm:block absolute right-full top-1/2 mr-3 -translate-y-1/2 z-30 w-52 rounded-lg bg-slate-900 px-3 py-2 text-left text-white shadow-lg opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                <div className="text-[11.5px] font-bold">Keterangan Manual</div>
                <div className="text-[10.5px] text-slate-300 leading-snug mt-0.5">
                  Tambah atau format catatan umum &amp; catatan per teknisi.
                </div>
              </div>
            </div>

            {/* 2. Mode Compact / Standar */}
            <div className="group relative">
              <button
                type="button"
                onClick={() => updateCompactOutput(!isCompactOutput)}
                aria-label={isCompactOutput ? 'Mode Compact aktif — klik untuk Standar' : 'Mode Standar aktif — klik untuk Compact'}
                title={
                  isCompactOutput
                    ? 'Mode Compact aktif (ringkas: Gedung, Jam Kerja, Teknisi). Klik untuk beralih ke Standar.'
                    : 'Mode Standar aktif (lengkap). Klik untuk beralih ke Compact.'
                }
                className={`flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-xl border shadow-xs transition-all ${
                  isCompactOutput
                    ? 'border-blue-800 bg-blue-800 text-white hover:bg-blue-900'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-900'
                }`}
              >
                {isCompactOutput ? <Maximize2 className="h-5 w-5" /> : <Minimize2 className="h-5 w-5" />}
              </button>
              <div className="pointer-events-none hidden sm:block absolute right-full top-1/2 mr-3 -translate-y-1/2 z-30 w-52 rounded-lg bg-slate-900 px-3 py-2 text-left text-white shadow-lg opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                <div className="text-[11.5px] font-bold">
                  Mode: {isCompactOutput ? 'Compact' : 'Standar'}
                </div>
                <div className="text-[10.5px] text-slate-300 leading-snug mt-0.5">
                  {isCompactOutput
                    ? 'Tampilan ringkas aktif. Klik untuk beralih ke tampilan Standar lengkap.'
                    : 'Tampilan Standar lengkap aktif. Klik untuk meringkas ke mode Compact.'}
                </div>
              </div>
            </div>

            <div className="h-8 w-px sm:h-px sm:w-8 bg-slate-200" />

            {/* 3. Expor Excel (.xlsx) */}
            <div className="group relative">
              <button
                type="button"
                disabled={!activeSchedule}
                onClick={() => setExportPreviewType('excel')}
                aria-label="Expor Excel (.xlsx)"
                title="Expor Excel (.xlsx): Preview dan unduh jadwal sebagai file spreadsheet"
                className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-xl border border-emerald-700 bg-emerald-700 text-white shadow-xs transition-all hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <FileSpreadsheet className="h-5 w-5" />
              </button>
              <div className="pointer-events-none hidden sm:block absolute right-full top-1/2 mr-3 -translate-y-1/2 z-30 w-52 rounded-lg bg-slate-900 px-3 py-2 text-left text-white shadow-lg opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                <div className="text-[11.5px] font-bold">Expor Excel (.xlsx)</div>
                <div className="text-[10.5px] text-slate-300 leading-snug mt-0.5">
                  Lihat preview lalu unduh jadwal, format catatan, &amp; log ke Excel.
                </div>
              </div>
            </div>

            {/* 4. Expor PNG (.png) */}
            <div className="group relative">
              <button
                type="button"
                disabled={!activeSchedule}
                onClick={() => setExportPreviewType('image')}
                aria-label="Expor PNG (.png)"
                title="Expor PNG (.png): Preview dan simpan jadwal sebagai gambar resolusi tinggi"
                className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-xl border border-blue-800 bg-blue-800 text-white shadow-xs transition-all hover:bg-blue-900 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ImageIcon className="h-5 w-5" />
              </button>
              <div className="pointer-events-none hidden sm:block absolute right-full top-1/2 mr-3 -translate-y-1/2 z-30 w-52 rounded-lg bg-slate-900 px-3 py-2 text-left text-white shadow-lg opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                <div className="text-[11.5px] font-bold">Expor PNG (.png)</div>
                <div className="text-[10.5px] text-slate-300 leading-snug mt-0.5">
                  Lihat preview lalu simpan jadwal beserta catatan sebagai gambar PNG.
                </div>
              </div>
            </div>
          </aside>
        </div>
          );
        })()}
      </section>

      {/* MODALS */}
      <SpecialAssignModal
        open={saModalOpen}
        onClose={() => setSaModalOpen(false)}
        state={state}
        weekNumber={dashboard.weekNumber}
        year={dashboard.year}
        deptSelections={dashboard.deptSelections}
        customShifts={activeCustomShifts}
        existingList={dashboard.specialAssignments}
        editingItem={editingSa}
        onSave={handleSaveSpecialAssignment}
      />

      <VacantBackupModal
        open={Boolean(vacantDraft)}
        onClose={() => {
          setVacantDraft(null);
          setVacantSlots([]);
        }}
        draft={vacantDraft}
        emptySlots={vacantSlots}
        state={state}
        onConfirm={handleConfirmVacantBackups}
      />

      <SwapModal
        open={swapModalOpen}
        onClose={() => setSwapModalOpen(false)}
        schedule={activeSchedule}
        state={state}
        onConfirmSwap={handleConfirmSwap}
        onCancelSwap={handleCancelSwap}
      />

      <ManualNotesModal
        open={notesModalOpen}
        onClose={() => setNotesModalOpen(false)}
        schedule={activeSchedule}
        state={state}
        onSaveNotes={handleSaveManualNotes}
      />

      <QuickSlotEditModal
        open={Boolean(quickEditTarget)}
        onClose={() => setQuickEditTarget(null)}
        target={quickEditTarget}
        schedule={activeSchedule}
        state={state}
        onUpdateSchedule={handleUpdateScheduleDirect}
      />

      <ExportPreviewModal
        open={Boolean(exportPreviewType)}
        onClose={() => setExportPreviewType(null)}
        type={exportPreviewType || 'excel'}
        schedule={activeSchedule}
        state={state}
        outputMode={outputMode}
        isCompact={isCompactOutput}
        displayOptions={displayOptions}
        onChangeMode={onChangeOutputMode}
        onToggleCompact={() => updateCompactOutput(!isCompactOutput)}
        onDownload={async (excelConfig?: ExcelExportActionConfig, pngScope?: PngExportScope) => {
          if (!activeSchedule) return;
          const currentType = exportPreviewType;
          try {
            if (currentType === 'excel') {
              const model = excelConfig?.model || 'single_week';
              if (model === 'yearly_new') {
                const yr = excelConfig?.targetYear ?? activeSchedule.year;
                const res = await exportYearlyArchiveToExcel(
                  yr,
                  state,
                  outputMode,
                  displayOptions,
                  isCompactOutput,
                  excelConfig?.includeSummarySheet !== false
                );
                onLogActivity?.(
                  'ekspor',
                  'Export Arsip Tahunan (Excel)',
                  `Arsip ${res.fileName} (${res.weekCount} minggu tahun ${yr}, ${outputMode}) berhasil diunduh.`
                );
                onNotify(
                  `Arsip ${res.fileName} (${res.weekCount} sheet minggu, terbaru di depan) berhasil diunduh.`,
                  'success'
                );
                return true;
              }
              if (model === 'yearly_update') {
                const opts = {
                  syncMissingWeeksOfYear: Boolean(excelConfig?.syncMissingWeeksOfYear),
                  includeSummarySheet: excelConfig?.includeSummarySheet !== false,
                };
                const res = excelConfig?.existingFile
                  ? await updateExistingYearlyExcelFromFile(
                      excelConfig.existingFile,
                      activeSchedule,
                      state,
                      outputMode,
                      displayOptions,
                      isCompactOutput,
                      opts
                    )
                  : await updateExistingYearlyExcelViaPicker(
                      activeSchedule,
                      state,
                      outputMode,
                      displayOptions,
                      isCompactOutput,
                      opts
                    );
                if (!res) {
                  return false;
                }
                const weekTags = res.updatedWeeks.map((w) => `W${String(w).padStart(2, '0')}`).join(', ');
                onLogActivity?.(
                  'ekspor',
                  'Update File Arsip Excel',
                  `Memperbarui ${res.fileName} (${weekTags}; total ${res.totalWeekSheets} sheet minggu${
                    res.savedInPlace ? ' — simpan langsung' : ' — unduh salinan'
                  }).`
                );
                onNotify(
                  res.savedInPlace
                    ? `File "${res.fileName}" berhasil diperbarui langsung (${weekTags} di tab terdepan).`
                    : `File "${res.fileName}" diperbarui (${weekTags} di tab terdepan) dan diunduh.`,
                  'success'
                );
                return true;
              }

              await exportScheduleToExcel(activeSchedule, state, outputMode, displayOptions, isCompactOutput);
              onLogActivity?.(
                'ekspor',
                'Export Jadwal (Excel)',
                `Jadwal W#${activeSchedule.weekNumber}/${activeSchedule.year} (${outputMode}) diunduh sebagai .xlsx.`
              );
              onNotify('File Excel (.xlsx) berhasil diunduh.', 'success');
              return true;
            } else if (exportAreaRef.current) {
              const scopeToUse: PngExportScope = pngScope || 'both';
              setPngCaptureScope(scopeToUse);
              try {
                // Wait for modal close/scroll-lock release & scope render so full target section is painted cleanly
                await new Promise<void>((resolve) =>
                  requestAnimationFrame(() => requestAnimationFrame(() => window.setTimeout(resolve, 40)))
                );
                const pngFileName =
                  scopeToUse === 'overtime'
                    ? `Jadwal_Lembur_W${activeSchedule.weekNumber}_${activeSchedule.year}.png`
                    : scopeToUse === 'both' && activeSchedule.overtimes?.length
                      ? `Jadwal_Shift_Lembur_W${activeSchedule.weekNumber}_${activeSchedule.year}.png`
                      : `Jadwal_Shift_W${activeSchedule.weekNumber}_${activeSchedule.year}.png`;
                await exportElementToPng(exportAreaRef.current, pngFileName);
                const scopeLabel =
                  scopeToUse === 'overtime'
                    ? 'Jadwal Lembur Saja'
                    : scopeToUse === 'main'
                      ? 'Jadwal Utama Saja'
                      : 'Jadwal Utama & Lembur';
                onLogActivity?.(
                  'ekspor',
                  'Export Jadwal (PNG)',
                  `Jadwal W#${activeSchedule.weekNumber}/${activeSchedule.year} (${scopeLabel}, ${outputMode}) disimpan sebagai .png.`
                );
                onNotify(`Gambar PNG (${scopeLabel}) berhasil disimpan.`, 'success');
                return true;
              } finally {
                setPngCaptureScope('both');
              }
            } else {
              onNotify('Area jadwal tidak ditemukan untuk diekspor.', 'error');
              return false;
            }
          } catch (err) {
            console.error('Export gagal:', err);
            const msg = err instanceof Error ? err.message : 'Terjadi kesalahan saat membuat file.';
            onNotify(
              currentType === 'excel'
                ? `Gagal memproses Excel: ${msg}`
                : `Gagal menyimpan gambar PNG: ${msg}`,
              'error'
            );
            return false;
          }
        }}
      />

      <OvertimeAssignModal
        open={Boolean(overtimeAssignPayload)}
        onClose={() => setOvertimeAssignPayload(null)}
        weekNumber={existingForWeek?.weekNumber || dashboard.weekNumber}
        year={existingForWeek?.year || dashboard.year}
        dayType={overtimeAssignPayload?.dayType || 'Sabtu'}
        startDate={overtimeAssignPayload?.startDate || ''}
        startTime={overtimeAssignPayload?.startTime || '07:00'}
        endDate={overtimeAssignPayload?.endDate || ''}
        endTime={overtimeAssignPayload?.endTime || '23:00'}
        slots={overtimeAssignPayload?.slots || []}
        schedule={existingForWeek || activeSchedule}
        state={state}
        onConfirm={handleConfirmOvertimeAssignments}
      />

      <OvertimeEditModal
        open={Boolean(editingOvertimePlan)}
        onClose={() => setEditingOvertimePlan(null)}
        plan={editingOvertimePlan}
        schedule={activeSchedule}
        state={state}
        onSavePlan={handleSaveEditedOvertimePlan}
      />

      <Modal
        open={Boolean(confirmDeleteOvertimePlan)}
        onClose={() => setConfirmDeleteOvertimePlan(null)}
        title="Hapus Jadwal Lembur?"
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmDeleteOvertimePlan(null)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleConfirmDeleteOvertimePlan}
              className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
            >
              Ya, Hapus Lembur
            </button>
          </>
        }
      >
        <p className="text-xs text-slate-700 leading-relaxed">
          Hapus jadwal lembur <strong>{confirmDeleteOvertimePlan?.dayType}</strong> (
          <strong>{confirmDeleteOvertimePlan ? formatDateID(confirmDeleteOvertimePlan.startDate) : ''}</strong>) beserta{' '}
          <strong>{confirmDeleteOvertimePlan?.assignments.length || 0}</strong> entri terkait di Log Lembur?
        </p>
      </Modal>

      <RotationDiagramModal
        open={rotDiagramOpen}
        onClose={() => setRotDiagramOpen(false)}
        state={state}
        initialWeek={activeSchedule ? activeSchedule.weekNumber : dashboard.weekNumber}
        initialYear={activeSchedule ? activeSchedule.year : dashboard.year}
        dashboardWeek={dashboard.weekNumber}
        dashboardYear={dashboard.year}
        onExportPng={(w, y) => {
          onLogActivity?.(
            'ekspor',
            'Export Skema Rotasi (PNG)',
            `Skema putaran rotasi W#${w}/${y} disimpan sebagai gambar PNG.`
          );
          onNotify(`Skema rotasi W#${w}/${y} disimpan sebagai gambar PNG.`, 'success');
        }}
      />

      <RotationChangeConfirmModal
        open={Boolean(pendingConfirm)}
        action={pendingConfirm?.modal || null}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={(act) => {
          const afterFn = pendingConfirm?.after;
          setPendingConfirm(null);
          onSaveState(
            appendActivityLog(
              act.proposedState,
              act.logCategory,
              act.logAction,
              act.logDetail
            )
          );
          afterFn?.();
          onNotify(act.successMessage, 'info');
        }}
      />
      <ScheduleChangeLogModal
        open={changeLogModalOpen}
        onClose={() => setChangeLogModalOpen(false)}
        schedule={activeSchedule}
      />
    </div>
  );
};
