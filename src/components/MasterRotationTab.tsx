import React, { useState } from 'react';
import { ArrowDown, ArrowLeftRight, ArrowUp, ArrowUpDown, Lock, Pencil, Plus, RotateCcw, RotateCw, SlidersHorizontal, Trash2, Unlock } from 'lucide-react';
import type {
  ActivityLogCategory,
  AppState,
  Department,
  ManualRotationSlotEntry,
  PlacementMode,
  PriorityTier,
  RotationDirection,
  ShiftDefinition,
  TechLevelCategory,
  TechLevelDefinition,
  Technician,
  TechPlacement,
  TechRole,
} from '../types/schedule';
import { appendActivityLog } from '../utils/activityLogger';
import { uid } from '../utils/dates';
import { DEFAULT_TECH_LEVELS, inferTechLevelCategory } from '../utils/defaults';
import { sortLevelsByMaster } from '../utils/weeklyAnalysis';
import {
  applyManualRotationToSavedSchedule,
  computeBuildingRotationCycles,
  findPreviousSchedule,
  formatCompactShiftLabel,
  formatLogicalSlotLabel,
  getBuildingGroups,
  getBuildingMinMax,
  getDepartmentsGroupedOrder,
  getDeptTechPlacementsSorted,
  getEffectiveAssignments,
  isDeptActive,
  isNonShiftObj,
  isShift1Obj,
  isShift2Obj,
  isShift3Obj,
  priorityTierWeight,
} from '../utils/scheduler';
import { Modal } from './Modal';
import {
  RotationChangeConfirmModal,
  type PendingConfirmedAction,
} from './RotationChangeConfirmModal';
import { RotationDiagramModal } from './RotationDiagramModal';
import {
  getOtherActiveRegularTechsInBuilding,
  getTargetBuildingForTech,
  stripTechFromUnsavedOverrides,
  TechActivationRotationModal,
  type PendingTechRotationAction,
} from './TechActivationRotationModal';
import { WeekNavigator } from './WeekNavigator';

type SortDir = 'asc' | 'desc';
interface SortState<T extends string> {
  col: T | null;
  dir: SortDir;
}
function nextSort<T extends string>(cur: SortState<T>, col: T): SortState<T> {
  if (cur.col !== col) return { col, dir: 'asc' };
  if (cur.dir === 'asc') return { col, dir: 'desc' };
  return { col: null, dir: 'asc' };
}

interface SortableThProps<T extends string> {
  label: string;
  col: T;
  sort: SortState<T>;
  onSort: (col: T) => void;
  align?: 'left' | 'center' | 'right';
  className?: string;
}

function SortableTh<T extends string>({
  label,
  col,
  sort,
  onSort,
  align = 'left',
  className = '',
}: SortableThProps<T>) {
  const active = sort.col === col;
  return (
    <th className={`border border-slate-700 px-3 py-2 ${align === 'center' ? 'text-center' : 'text-left'} ${className}`}>
      <button
        type="button"
        onClick={() => onSort(col)}
        className={`group inline-flex w-full items-center gap-1 font-bold hover:text-blue-200 cursor-pointer select-none whitespace-nowrap ${
          align === 'center' ? 'justify-center' : 'justify-start'
        }`}
        title={`Urutkan berdasarkan ${label}`}
      >
        <span>{label}</span>
        {active ? (
          sort.dir === 'asc' ? (
            <ArrowUp className="h-3 w-3 text-blue-300 shrink-0" />
          ) : (
            <ArrowDown className="h-3 w-3 text-blue-300 shrink-0" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-45 group-hover:opacity-90 shrink-0" />
        )}
      </button>
    </th>
  );
}

interface ManualRotRow {
  slotKey: string;
  logicalShiftGroup: 'shift1' | 'shift2' | 'shift3' | 'nonshift';
  logicalSlotRank: number;
  logicalSlotTotal: number;
  slotLabel: string;
  physicalInfo: string;
  origTechUid: string;
  selectedTechUid: string;
}

export type MasterSubTab = 'rotation' | 'tech' | 'dept' | 'shift' | 'skills';

interface MasterRotationTabProps {
  state: AppState;
  dashboardWeek: number;
  dashboardYear: number;
  activeSubTab?: MasterSubTab;
  onChangeSubTab?: (next: MasterSubTab) => void;
  onSaveState: (next: AppState) => void;
  onLogActivity?: (category: ActivityLogCategory, action: string, detail: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const MasterRotationTab: React.FC<MasterRotationTabProps> = ({
  state,
  dashboardWeek,
  dashboardYear,
  activeSubTab,
  onChangeSubTab,
  onSaveState,
  onLogActivity,
  onNotify,
}) => {
  const [localSubTab, setLocalSubTab] = useState<MasterSubTab>('rotation');
  const subTab = activeSubTab ?? localSubTab;
  const setSubTab = (next: MasterSubTab) => {
    if (onChangeSubTab) onChangeSubTab(next);
    else setLocalSubTab(next);
  };

  // Independent week navigators per table, initialized to Dashboard week upon menu entry
  const [rotNav, setRotNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [techNav, setTechNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [bldgNav, setBldgNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [deptNav, setDeptNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [shiftNav, setShiftNav] = useState({ week: dashboardWeek, year: dashboardYear });

  // Tech filters & modal
  const [techSearch, setTechSearch] = useState('');
  const [techFilterBldg, setTechFilterBldg] = useState('');
  const [techModalOpen, setTechModalOpen] = useState(false);
  const [editTech, setEditTech] = useState<Technician | null>(null);
  const [tEmpId, setTEmpId] = useState('');
  const [tName, setTName] = useState('');
  const [tLevel, setTLevel] = useState('Middle');
  const [tRole, setTRole] = useState<TechRole>('technician');
  const [tHomeBldg, setTHomeBldg] = useState('Gedung A');
  const [tMode, setTMode] = useState<PlacementMode>('regular');
  const [tFixedDept, setTFixedDept] = useState('');
  const [tFixedShift, setTFixedShift] = useState('');
  const [tSpec, setTSpec] = useState('Mekanik');
  const [tSkills, setTSkills] = useState<string[]>([]);
  const [tPlacements, setTPlacements] = useState<TechPlacement[]>([]);
  const [tActive, setTActive] = useState(true);
  const [customSkillInput, setCustomSkillInput] = useState('');

  // Dept modal
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editDept, setEditDept] = useState<Department | null>(null);
  const [dBldg, setDBldg] = useState('Gedung A');
  const [dName, setDName] = useState('');
  const [dDesc, setDDesc] = useState('');
  const [dActive, setDActive] = useState(true);
  const [dFixed, setDFixed] = useState(false);
  const [dTier, setDTier] = useState<PriorityTier>('normal');
  const [dIndependent, setDIndependent] = useState(false);

  // Shift modal
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [editShift, setEditShift] = useState<ShiftDefinition | null>(null);
  const [sCode, setSCode] = useState('');
  const [sGroup, setSGroup] = useState('Shift 1');
  const [sName, setSName] = useState('');
  const [sStart, setSStart] = useState('07:00');
  const [sEnd, setSEnd] = useState('15:30');
  const [sColor, setSColor] = useState('#2563eb');

  // Skill Category & Level Master
  const [newSkillCat, setNewSkillCat] = useState('');
  const [newLevelName, setNewLevelName] = useState('');
  const [newLevelCat, setNewLevelCat] = useState<TechLevelCategory>('middle');
  const [tLevelCustomMode, setTLevelCustomMode] = useState(false);

  // Table Sorting States
  const [rotSort, setRotSort] = useState<SortState<'building' | 'tech' | 'depts' | 'actual' | 'virtual' | 'next'>>({
    col: null,
    dir: 'asc',
  });
  const [techSort, setTechSort] = useState<
    SortState<'active' | 'empId' | 'name' | 'level' | 'specialty' | 'building' | 'mode' | 'status'>
  >({ col: null, dir: 'asc' });
  const [bldgSort, setBldgSort] = useState<
    SortState<'building' | 'priority' | 'active' | 'merge' | 'minTech' | 'depts' | 'status'>
  >({ col: null, dir: 'asc' });
  const [deptSort, setDeptSort] = useState<
    SortState<'active' | 'building' | 'name' | 'priority' | 'fixed' | 'indep' | 'status'>
  >({ col: null, dir: 'asc' });

  // Manual Rotation Editor Modal State
  const [rotModalOpen, setRotModalOpen] = useState(false);
  const [rotEditBuilding, setRotEditBuilding] = useState('');
  const [rotEditScope, setRotEditScope] = useState<'this_week' | 'future'>('this_week');
  const [rotEditRows, setRotEditRows] = useState<ManualRotRow[]>([]);

  // Swap Mode & Placement between two technicians
  const [swapTechModalOpen, setSwapTechModalOpen] = useState(false);
  const [swapTechAUid, setSwapTechAUid] = useState('');
  const [swapTechBUid, setSwapTechBUid] = useState('');
  const [swapIncludeHomeBuilding, setSwapIncludeHomeBuilding] = useState(true);
  const [rotDiagramOpen, setRotDiagramOpen] = useState(false);
  const [pendingRotAction, setPendingRotAction] = useState<PendingTechRotationAction | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmedAction | null>(null);

  const saveWithLog = (
    nextState: AppState,
    category: ActivityLogCategory,
    action: string,
    detail: string
  ) => {
    onSaveState(appendActivityLog(nextState, category, action, detail));
  };

  const buildings = [...new Set(state.departments.map((d) => d.building).filter(Boolean))];
  const skillCategories = Object.keys(state.skillCategories || {});
  const availableYears = [...new Set([...state.history.map((h) => h.year), dashboardYear])].sort((a, b) => a - b);

  /* --- ROTATION ACTIONS --- */
  const toggleDeptLock = (deptId: string) => {
    const cur = state.deptLocks[deptId] !== false;
    const deptNm = state.departments.find((d) => d.id === deptId)?.name || deptId;
    saveWithLog(
      { ...state, deptLocks: { ...state.deptLocks, [deptId]: !cur } },
      'rotasi',
      !cur ? 'Kunci Urutan Bagian' : 'Buka Kunci Urutan Bagian',
      deptNm
    );
  };

  const setAllLocks = (locked: boolean) => {
    const next = { ...state.deptLocks };
    state.departments.forEach((d) => {
      next[d.id] = locked;
    });
    saveWithLog(
      { ...state, deptLocks: next },
      'rotasi',
      locked ? 'Kunci Semua Bagian' : 'Buka Kunci Semua Bagian',
      'Semua bagian produksi'
    );
  };

  const changeTechDeptPriority = (deptId: string, techUid: string, priority: 1 | 2 | 3) => {
    if (state.deptLocks[deptId] !== false) return;
    const nextTechs = state.technicians.map((t) => {
      if (t.uid !== techUid) return t;
      return {
        ...t,
        placements: t.placements.map((p) => (p.deptId === deptId ? { ...p, priority } : p)),
      };
    });
    const techNm = state.technicians.find((t) => t.uid === techUid)?.name || '-';
    const deptNm = state.departments.find((d) => d.id === deptId)?.name || '-';
    saveWithLog(
      { ...state, technicians: nextTechs },
      'rotasi',
      'Ubah Prioritas Penempatan',
      `${techNm} di ${deptNm} → P${priority}`
    );
  };

  const moveTechOrder = (deptId: string, techUid: string, delta: -1 | 1) => {
    if (state.deptLocks[deptId] !== false) return;
    const items = getDeptTechPlacementsSorted(deptId, state, true);
    const i = items.findIndex((x) => x.tech.uid === techUid);
    const ti = i + delta;
    if (i === -1 || ti < 0 || ti >= items.length) return;
    if (
      items[i].isCrossBuilding !== items[ti].isCrossBuilding ||
      items[i].effectivePriority !== items[ti].effectivePriority ||
      items[i].isFixed
    ) {
      return;
    }
    const reordered = [...items];
    const tmp = reordered[i];
    reordered[i] = reordered[ti];
    reordered[ti] = tmp;

    const orderMap = new Map<string, number>();
    reordered.forEach((it, idx) => {
      if (!it.isFixed) orderMap.set(it.tech.uid, idx + 1);
    });

    const nextTechs = state.technicians.map((t) => {
      const newOrd = orderMap.get(t.uid);
      if (newOrd === undefined) return t;
      return {
        ...t,
        placements: t.placements.map((p) => (p.deptId === deptId ? { ...p, order: newOrd } : p)),
      };
    });
    const techNm = state.technicians.find((t) => t.uid === techUid)?.name || '-';
    const deptNm = state.departments.find((d) => d.id === deptId)?.name || '-';
    saveWithLog(
      { ...state, technicians: nextTechs },
      'rotasi',
      'Ubah Urutan Antrean Bagian',
      `${techNm} digeser ${delta < 0 ? 'naik' : 'turun'} di ${deptNm}`
    );
  };

  /* --- MANUAL ROTATION OVERRIDE MODAL HANDLERS --- */
  const buildManualRowsForBuilding = (bn: string): { rows: ManualRotRow[]; initialScope: 'this_week' | 'future' } => {
    const refSch = state.history.find((h) => h.weekNumber === rotNav.week && h.year === rotNav.year) || null;
    const bDepts = state.departments.filter((d) => d.building === bn && isDeptActive(d, state));
    const bDeptIds = new Set(bDepts.map((d) => d.id));
    const regularMap = new Map<string, Technician>();
    bDepts.forEach((d) => {
      getDeptTechPlacementsSorted(d.id, state, true).forEach((it) => {
        if (!it.isCrossBuilding && !it.isFixed && it.tech.placementMode === 'regular') {
          regularMap.set(it.tech.uid, it.tech);
        }
      });
    });

    const ringScore = (l: string, r: number) =>
      (l === 'shift3' ? 0 : l === 'shift2' ? 100 : l === 'shift1' ? 200 : 300) + r;

    if (refSch) {
      const slotByTech = new Map<
        string,
        {
          logical: 'shift1' | 'shift2' | 'shift3' | 'nonshift';
          rank: number;
          total: number;
          shLabels: Set<string>;
          deptNames: Set<string>;
        }
      >();
      getEffectiveAssignments(refSch).forEach((a) => {
        if (a.isSpecial || a.isFixed || a.isFlexible) return;
        if (!regularMap.has(a.techUid)) return;
        if (!(a.buildingName === bn || bDeptIds.has(a.deptId))) return;
        if (!a.logicalShiftGroup) return;
        const sh = a.shiftId ? state.shifts.find((s) => s.id === a.shiftId) : null;
        const shTxt = sh ? formatCompactShiftLabel(sh) : a.manualShiftLabel || '-';
        const dTxt = a.isMergedBuildingSlot
          ? `${a.buildingName} (Gabung)`
          : state.departments.find((d) => d.id === a.deptId)?.name || '-';
        const cur = slotByTech.get(a.techUid);
        if (!cur) {
          slotByTech.set(a.techUid, {
            logical: a.logicalShiftGroup,
            rank: a.logicalSlotRank || 1,
            total: a.logicalSlotTotal || 1,
            shLabels: new Set([shTxt]),
            deptNames: new Set([dTxt]),
          });
        } else {
          cur.shLabels.add(shTxt);
          cur.deptNames.add(dTxt);
        }
      });

      const entries = [...slotByTech.entries()].sort(
        (a, b) => ringScore(a[1].logical, a[1].rank) - ringScore(b[1].logical, b[1].rank)
      );
      const hasCanon = [...regularMap.keys()].some((u) => Boolean(refSch.canonicalRotation?.[u]));
      return {
        initialScope: hasCanon ? 'this_week' : 'future',
        rows: entries.map(([tUid, info], idx) => ({
          slotKey: `${info.logical}-${info.rank}-${idx}`,
          logicalShiftGroup: info.logical,
          logicalSlotRank: info.rank,
          logicalSlotTotal: info.total,
          slotLabel: formatLogicalSlotLabel(info.logical, info.rank, info.total),
          physicalInfo: `${[...info.shLabels].join(', ')} · ${[...info.deptNames].join(', ')}`,
          origTechUid: tUid,
          selectedTechUid: tUid,
        })),
      };
    }

    // Upcoming/Unsaved week: predict slots and read any pending manualRotationOverrides
    const prevSch = findPreviousSchedule(state, rotNav.week, rotNav.year);
    const { buildings: bCycles } = computeBuildingRotationCycles(state, prevSch);
    const cycleInfo = bCycles.find((b) => b.building === bn);
    const slots = cycleInfo?.slots || [];
    const poolTechs = [...regularMap.values()];

    const prevMap = new Map<string, { logical: string; rank: number }>();
    if (prevSch) {
      getEffectiveAssignments(prevSch).forEach((a) => {
        if (!regularMap.has(a.techUid) || prevMap.has(a.techUid)) return;
        const canon = prevSch.canonicalRotation?.[a.techUid];
        if (canon) prevMap.set(a.techUid, { logical: canon.logicalShiftGroup, rank: canon.logicalSlotRank });
        else if (a.logicalShiftGroup) prevMap.set(a.techUid, { logical: a.logicalShiftGroup, rank: a.logicalSlotRank || 1 });
      });
    }

    let autoTechs = [...poolTechs].sort((a, b) => a.empId.localeCompare(b.empId));
    if (prevSch && poolTechs.some((t) => prevMap.has(t.uid))) {
      const ringSorted = [...poolTechs].sort((a, b) => {
        const ra = prevMap.get(a.uid);
        const rb = prevMap.get(b.uid);
        const sa = ra ? ringScore(ra.logical, ra.rank) : 900;
        const sb = rb ? ringScore(rb.logical, rb.rank) : 900;
        return sa !== sb ? sa - sb : a.empId.localeCompare(b.empId);
      });
      const n = ringSorted.length;
      const mapped: Technician[] = new Array(n);
      ringSorted.forEach((t, idx) => {
        const nextIdx = state.rotationDirection === 'backward' ? (idx + 1) % n : (idx - 1 + n) % n;
        mapped[nextIdx] = t;
      });
      autoTechs = mapped.filter(Boolean);
    }

    const weekKey = `${rotNav.year}-${rotNav.week}`;
    const pendingOv = state.manualRotationOverrides?.[weekKey];
    let detectedScope: 'this_week' | 'future' = 'future';
    const slotSelectedUids: string[] = slots.map((_, idx) => autoTechs[idx]?.uid || '');

    if (pendingOv) {
      const assigned = new Set<string>();
      const usedSlots = new Set<number>();
      Object.entries(pendingOv).forEach(([tUid, ov]) => {
        if (ov.building !== bn || !regularMap.has(tUid)) return;
        detectedScope = ov.scope;
        let idx = slots.findIndex(
          (s, i) => !usedSlots.has(i) && s.logical === ov.logicalShiftGroup && s.rank === ov.logicalSlotRank
        );
        if (idx === -1) idx = slots.findIndex((s, i) => !usedSlots.has(i) && s.logical === ov.logicalShiftGroup);
        if (idx !== -1) {
          usedSlots.add(idx);
          slotSelectedUids[idx] = tUid;
          assigned.add(tUid);
        }
      });
      const leftovers = autoTechs.map((t) => t.uid).filter((u) => !assigned.has(u));
      let li = 0;
      slots.forEach((_, i) => {
        if (!usedSlots.has(i) && leftovers[li]) {
          slotSelectedUids[i] = leftovers[li++];
        }
      });
    }

    return {
      initialScope: detectedScope,
      rows: slots.map((s, idx) => ({
        slotKey: `${s.logical}-${s.rank}-${idx}`,
        logicalShiftGroup: s.logical,
        logicalSlotRank: s.rank,
        logicalSlotTotal: s.total,
        slotLabel: s.label,
        physicalInfo: 'Prediksi slot minggu belum tersimpan',
        origTechUid: autoTechs[idx]?.uid || slotSelectedUids[idx] || '',
        selectedTechUid: slotSelectedUids[idx] || autoTechs[idx]?.uid || '',
      })),
    };
  };

  const openManualRotModal = (targetBn?: string) => {
    const fallbackBn = targetBn || buildings[0] || 'Gedung A';
    const { rows, initialScope } = buildManualRowsForBuilding(fallbackBn);
    setRotEditBuilding(fallbackBn);
    setRotEditScope(initialScope);
    setRotEditRows(rows);
    setRotModalOpen(true);
  };

  const handleSelectTechInRotRow = (rowIdx: number, nextTechUid: string) => {
    setRotEditRows((prev) => {
      const next = prev.map((r) => ({ ...r }));
      const curUid = next[rowIdx]?.selectedTechUid;
      if (!curUid || curUid === nextTechUid) return prev;
      const otherIdx = next.findIndex((r, i) => i !== rowIdx && r.selectedTechUid === nextTechUid);
      next[rowIdx].selectedTechUid = nextTechUid;
      if (otherIdx !== -1) {
        next[otherIdx].selectedTechUid = curUid;
      }
      return next;
    });
  };

  const handleMoveTechInRotRows = (rowIdx: number, delta: -1 | 1) => {
    const targetIdx = rowIdx + delta;
    setRotEditRows((prev) => {
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = prev.map((r) => ({ ...r }));
      const tmp = next[rowIdx].selectedTechUid;
      next[rowIdx].selectedTechUid = next[targetIdx].selectedTechUid;
      next[targetIdx].selectedTechUid = tmp;
      return next;
    });
  };

  const handleSaveManualRotation = () => {
    if (!rotEditBuilding || !rotEditRows.length) return;
    const weekKey = `${rotNav.year}-${rotNav.week}`;
    const refSch = state.history.find((h) => h.weekNumber === rotNav.week && h.year === rotNav.year) || null;

    if (refSch) {
      const updatedSch = applyManualRotationToSavedSchedule(
        state,
        refSch,
        rotEditBuilding,
        rotEditRows.map((r) => ({
          oldTechUid: r.origTechUid,
          newTechUid: r.selectedTechUid,
          logicalShiftGroup: r.logicalShiftGroup,
          logicalSlotRank: r.logicalSlotRank,
          logicalSlotTotal: r.logicalSlotTotal,
        })),
        rotEditScope
      );
      const nextHistory = state.history.map((h) => (h.id === refSch.id ? updatedSch : h));
      const nextOverrides = { ...(state.manualRotationOverrides || {}) };
      if (nextOverrides[weekKey]) {
        const filtered = Object.fromEntries(
          Object.entries(nextOverrides[weekKey]).filter(([, v]) => v.building !== rotEditBuilding)
        );
        if (Object.keys(filtered).length > 0) nextOverrides[weekKey] = filtered;
        else delete nextOverrides[weekKey];
      }
      const proposedState: AppState = {
        ...state,
        history: nextHistory,
        manualRotationOverrides: nextOverrides,
      };
      setRotModalOpen(false);
      setPendingConfirm({
        title: 'Konfirmasi Perubahan Urutan Rotasi Manual',
        description: `Terapkan urutan rotasi manual ${rotEditBuilding} untuk W#${rotNav.week}/${rotNav.year} (${
          rotEditScope === 'this_week' ? 'Khusus Minggu Ini' : 'Terapkan untuk Kedepannya'
        })?`,
        confirmLabel: 'Ya, Terapkan Perubahan',
        variant: 'primary',
        currentState: state,
        proposedState,
        baseWeek: rotNav.week,
        baseYear: rotNav.year,
        focusBuildings: [rotEditBuilding],
        showRotationPreview: true,
        extraSummaryLines: [
          rotEditScope === 'this_week'
            ? 'Hanya mengubah minggu ini — minggu berikutnya otomatis melanjutkan urutan lama sebelum perubahan.'
            : 'Menjadi acuan resmi sehingga minggu berikutnya berputar langsung dari urutan baru ini.',
        ],
        logCategory: 'rotasi',
        logAction: 'Edit Urutan Rotasi Manual',
        logDetail: `${rotEditBuilding} W#${rotNav.week}/${rotNav.year} (${rotEditScope === 'this_week' ? 'Khusus minggu ini' : 'Dasar minggu berikutnya'})`,
        successMessage:
          rotEditScope === 'this_week'
            ? `Urutan rotasi ${rotEditBuilding} W#${rotNav.week}/${rotNav.year} diperbarui (khusus minggu ini).`
            : `Urutan rotasi ${rotEditBuilding} W#${rotNav.week}/${rotNav.year} diperbarui dan menjadi dasar minggu berikutnya.`,
      });
    } else {
      const nextOverrides = { ...(state.manualRotationOverrides || {}) };
      const existingWeek = { ...(nextOverrides[weekKey] || {}) };
      Object.keys(existingWeek).forEach((u) => {
        if (existingWeek[u]?.building === rotEditBuilding) delete existingWeek[u];
      });
      rotEditRows.forEach((r) => {
        if (!r.selectedTechUid) return;
        const entry: ManualRotationSlotEntry = {
          logicalShiftGroup: r.logicalShiftGroup,
          logicalSlotRank: r.logicalSlotRank,
          logicalSlotTotal: r.logicalSlotTotal,
          building: rotEditBuilding,
          scope: rotEditScope,
        };
        existingWeek[r.selectedTechUid] = entry;
      });
      nextOverrides[weekKey] = existingWeek;
      const proposedState: AppState = {
        ...state,
        manualRotationOverrides: nextOverrides,
      };
      setRotModalOpen(false);
      setPendingConfirm({
        title: 'Konfirmasi Override Rotasi Manual',
        description: `Simpan urutan rotasi manual ${rotEditBuilding} untuk W#${rotNav.week}/${rotNav.year} (${
          rotEditScope === 'this_week' ? 'Khusus Minggu Ini' : 'Terapkan untuk Kedepannya'
        })?`,
        confirmLabel: 'Ya, Simpan Override',
        variant: 'primary',
        currentState: state,
        proposedState,
        baseWeek: rotNav.week,
        baseYear: rotNav.year,
        focusBuildings: [rotEditBuilding],
        showRotationPreview: true,
        extraSummaryLines: [
          rotEditScope === 'this_week'
            ? 'Catatan: Opsi Khusus Minggu Ini hanya berlaku sementara untuk minggu ini dan minggu berikutnya kembali ke urutan lama.'
            : 'Urutan baru akan dijadikan acuan resmi untuk W#' + rotNav.week + '/' + rotNav.year + ' dan minggu seterusnya.',
        ],
        logCategory: 'rotasi',
        logAction: 'Simpan Override Rotasi Manual',
        logDetail: `${rotEditBuilding} W#${rotNav.week}/${rotNav.year} (${rotEditScope === 'this_week' ? 'Minggu ini' : 'Berlanjut'})`,
        successMessage:
          rotEditScope === 'this_week'
            ? `Override rotasi ${rotEditBuilding} untuk W#${rotNav.week}/${rotNav.year} disimpan (khusus minggu ini saat jadwal dibuat).`
            : `Override rotasi ${rotEditBuilding} untuk W#${rotNav.week}/${rotNav.year} disimpan & diterapkan untuk minggu berikutnya.`,
      });
    }
  };

  const handleResetManualRotation = () => {
    const weekKey = `${rotNav.year}-${rotNav.week}`;
    const refSch = state.history.find((h) => h.weekNumber === rotNav.week && h.year === rotNav.year) || null;
    let nextHistory = state.history;
    const nextOverrides = { ...(state.manualRotationOverrides || {}) };

    if (nextOverrides[weekKey]) {
      const filtered = Object.fromEntries(
        Object.entries(nextOverrides[weekKey]).filter(([, v]) => v.building !== rotEditBuilding)
      );
      if (Object.keys(filtered).length > 0) nextOverrides[weekKey] = filtered;
      else delete nextOverrides[weekKey];
    }

    if (refSch && refSch.canonicalRotation) {
      const bDeptIds = new Set(state.departments.filter((d) => d.building === rotEditBuilding).map((d) => d.id));
      const canonEntries = Object.entries(refSch.canonicalRotation).filter(([u]) =>
        refSch.baseAssignments.some(
          (a) => a.techUid === u && (a.buildingName === rotEditBuilding || bDeptIds.has(a.deptId))
        )
      );
      if (canonEntries.length > 0) {
        const restoreMapping = rotEditRows
          .map((r) => {
            const matchCanon = canonEntries.find(
              ([, c]) =>
                c.logicalShiftGroup === r.logicalShiftGroup && (c.logicalSlotRank || 1) === (r.logicalSlotRank || 1)
            );
            if (!matchCanon) return null;
            return {
              oldTechUid: r.origTechUid,
              newTechUid: matchCanon[0],
              logicalShiftGroup: r.logicalShiftGroup,
              logicalSlotRank: r.logicalSlotRank,
              logicalSlotTotal: r.logicalSlotTotal,
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

        if (restoreMapping.length > 0) {
          const restored = applyManualRotationToSavedSchedule(state, refSch, rotEditBuilding, restoreMapping, 'future');
          nextHistory = state.history.map((h) => (h.id === refSch.id ? restored : h));
        }
      }
    }

    const proposedState: AppState = {
      ...state,
      history: nextHistory,
      manualRotationOverrides: nextOverrides,
    };
    setRotModalOpen(false);
    setPendingConfirm({
      title: 'Konfirmasi Reset Override Rotasi',
      description: `Reset override rotasi manual ${rotEditBuilding} pada W#${rotNav.week}/${rotNav.year} kembali ke urutan otomatis?`,
      confirmLabel: 'Ya, Reset ke Otomatis',
      variant: 'warning',
      currentState: state,
      proposedState,
      baseWeek: rotNav.week,
      baseYear: rotNav.year,
      focusBuildings: [rotEditBuilding],
      showRotationPreview: true,
      logCategory: 'rotasi',
      logAction: 'Reset Urutan Rotasi Manual',
      logDetail: `${rotEditBuilding} W#${rotNav.week}/${rotNav.year}`,
      successMessage: `Override rotasi manual ${rotEditBuilding} W#${rotNav.week}/${rotNav.year} direset ke otomatis.`,
    });
  };

  /* --- TECH MODAL HANDLERS --- */
  const masterLevelsSorted = [...(state.techLevels || [])].sort(
    (a, b) => a.order - b.order || a.name.localeCompare(b.name, undefined, { numeric: true })
  );

  const openTechModal = (tech: Technician | null) => {
    setEditTech(tech);
    if (tech) {
      setTEmpId(tech.empId);
      setTName(tech.name);
      const inMaster = masterLevelsSorted.some(
        (lv) => lv.name.trim().toLowerCase() === (tech.level || '').trim().toLowerCase()
      );
      setTLevel(tech.level);
      setTLevelCustomMode(!inMaster && Boolean(tech.level));
      setTRole(tech.role || 'technician');
      setTHomeBldg(tech.homeBuilding || buildings[0] || 'ALL');
      setTMode(tech.placementMode);
      setTFixedDept(tech.fixedDeptId || state.departments[0]?.id || '');
      setTFixedShift(tech.fixedShiftId || '');
      setTSpec(tech.specialty || skillCategories[0] || 'Mekanik');
      setTSkills([...(tech.skills || [])]);
      setTPlacements(JSON.parse(JSON.stringify(tech.placements || [])));
      setTActive(tech.isActive !== false);
    } else {
      const defLvl =
        masterLevelsSorted.find((lv) => lv.category === 'middle')?.name ||
        masterLevelsSorted[0]?.name ||
        'Middle';
      setTEmpId(`TEK-${String(state.technicians.length + 1).padStart(3, '0')}`);
      setTName('');
      setTLevel(defLvl);
      setTLevelCustomMode(false);
      setTRole('technician');
      setTHomeBldg(buildings[0] || 'ALL');
      setTMode('regular');
      setTFixedDept(state.departments[0]?.id || '');
      setTFixedShift('');
      setTSpec(skillCategories[0] || 'Mekanik');
      setTSkills([]);
      setTPlacements([]);
      setTActive(true);
    }
    setCustomSkillInput('');
    setTechModalOpen(true);
  };

  const handleSaveTech = () => {
    if (!tEmpId.trim() || !tName.trim()) {
      onNotify('ID dan Nama teknisi wajib diisi.', 'error');
      return;
    }
    if (tMode === 'regular' && tPlacements.length === 0) {
      onNotify('Pilih minimal 1 bagian produksi atau ubah mode ke Flexible.', 'error');
      return;
    }
    const cleanPlacements: TechPlacement[] =
      tMode === 'regular'
        ? tPlacements.map((p) => {
            const d = state.departments.find((x) => x.id === p.deptId);
            const isCross = d && tHomeBldg && tHomeBldg !== 'ALL' && d.building !== tHomeBldg;
            return {
              deptId: p.deptId,
              priority: isCross ? 3 : p.priority || 1,
              order: p.order || 99,
            };
          })
        : tMode === 'fixed'
        ? [{ deptId: tFixedDept, priority: 1, order: 0 }]
        : [];

    const finalLevelName =
      tLevel.trim() ||
      masterLevelsSorted.find((lv) => lv.category === 'middle')?.name ||
      masterLevelsSorted[0]?.name ||
      'Middle';

    const matchedMaster = masterLevelsSorted.find(
      (lv) => lv.name.trim().toLowerCase() === finalLevelName.toLowerCase()
    );
    const nextTechLevels: TechLevelDefinition[] = matchedMaster
      ? masterLevelsSorted
      : [
          ...masterLevelsSorted,
          {
            id: uid('lvl'),
            name: finalLevelName,
            order: masterLevelsSorted.length + 1,
            category: inferTechLevelCategory(finalLevelName),
          },
        ];

    const payload: Technician = {
      uid: editTech?.uid || uid('t'),
      empId: tEmpId.trim(),
      name: tName.trim(),
      level: matchedMaster ? matchedMaster.name : finalLevelName,
      role: tRole,
      isActive: tActive,
      homeBuilding: tHomeBldg,
      placementMode: tMode,
      fixedDeptId: tMode === 'fixed' ? tFixedDept : '',
      fixedShiftId: tMode === 'fixed' ? tFixedShift : '',
      specialty: tSpec,
      skills: tSkills,
      placements: cleanPlacements,
    };

    const nextTechs = editTech
      ? state.technicians.map((t) => (t.uid === editTech.uid ? payload : t))
      : [...state.technicians, payload];

    const previewNextState: AppState = {
      ...state,
      technicians: nextTechs,
      techLevels: nextTechLevels,
    };
    const logAction = editTech ? 'Edit Data Teknisi' : 'Tambah Teknisi Baru';
    const logDetail = `${payload.empId} · ${payload.name} (${payload.level}, mode ${payload.placementMode})`;

    const wasActive = editTech ? editTech.isActive !== false : false;
    const nowActive = payload.isActive !== false;
    const wasRegular = editTech ? editTech.placementMode === 'regular' : false;
    const nowRegular = payload.placementMode === 'regular';
    const changedBuilding = editTech ? editTech.homeBuilding !== payload.homeBuilding : false;

    let triggerReason: PendingTechRotationAction['reason'] | null = null;
    if (!editTech && nowActive && nowRegular) {
      triggerReason = 'new_tech';
    } else if (editTech && !wasActive && nowActive && nowRegular) {
      triggerReason = 'activate';
    } else if (editTech && wasActive && nowActive && !wasRegular && nowRegular) {
      triggerReason = 'mode_to_regular';
    } else if (editTech && wasActive && nowActive && wasRegular && nowRegular && changedBuilding) {
      triggerReason = 'move_building';
    }

    if (triggerReason) {
      const targetBuilding = getTargetBuildingForTech(previewNextState, payload);
      const otherRegulars = getOtherActiveRegularTechsInBuilding(
        previewNextState,
        targetBuilding,
        payload.uid
      );
      if (targetBuilding && otherRegulars.length > 0) {
        setTechModalOpen(false);
        setPendingRotAction({
          reason: triggerReason,
          tech: payload,
          nextTechs,
          nextTechLevels,
          targetBuilding,
          activityAction: logAction,
          activityDetail: logDetail,
          successMessage: 'Data teknisi disimpan.',
        });
        return;
      }
    }

    const leavingRegular =
      editTech &&
      ((wasActive && !nowActive && wasRegular) || (wasActive && nowActive && wasRegular && !nowRegular));
    const nextOverrides = leavingRegular
      ? stripTechFromUnsavedOverrides(state, payload.uid)
      : state.manualRotationOverrides;

    const proposedState: AppState = {
      ...state,
      technicians: nextTechs,
      techLevels: nextTechLevels,
      manualRotationOverrides: nextOverrides,
    };

    if (leavingRegular && editTech) {
      const oldBuilding = getTargetBuildingForTech(state, editTech);
      setTechModalOpen(false);
      setPendingConfirm({
        title: !nowActive
          ? 'Konfirmasi Nonaktifkan Teknisi'
          : 'Konfirmasi Keluar dari Rotasi Reguler',
        description: !nowActive
          ? `Nonaktifkan teknisi ${payload.name} (${payload.empId})? Jumlah teknisi rotasi di ${oldBuilding || 'gedung'} akan berkurang dan susunan shift berikutnya ikut bergeser.`
          : `Ubah mode ${payload.name} dari Reguler ke ${payload.placementMode}? Teknisi ini akan keluar dari lingkaran rotasi ${oldBuilding || 'gedung'}.`,
        confirmLabel: !nowActive ? 'Ya, Nonaktifkan' : 'Ya, Simpan Perubahan',
        variant: 'warning',
        currentState: state,
        proposedState,
        baseWeek: techNav.week,
        baseYear: techNav.year,
        focusBuildings: oldBuilding ? [oldBuilding] : undefined,
        showRotationPreview: true,
        extraSummaryLines: [
          'Sisa override rotasi manual untuk teknisi ini pada minggu yang belum tersimpan akan dibersihkan otomatis.',
        ],
        logCategory: 'master',
        logAction,
        logDetail,
        successMessage: 'Data teknisi disimpan.',
      });
      return;
    }

    saveWithLog(proposedState, 'master', logAction, logDetail);
    setTechModalOpen(false);
    onNotify('Data teknisi disimpan.', 'success');
  };

  const openSwapTechModal = (preselectUid?: string) => {
    if (state.technicians.length < 2) {
      onNotify('Minimal perlu 2 teknisi untuk menukar mode dan penempatan.', 'error');
      return;
    }
    const first = preselectUid && state.technicians.some((t) => t.uid === preselectUid)
      ? preselectUid
      : state.technicians[0].uid;
    const second = state.technicians.find((t) => t.uid !== first)?.uid || '';
    setSwapTechAUid(first);
    setSwapTechBUid(second);
    setSwapIncludeHomeBuilding(true);
    setSwapTechModalOpen(true);
  };

  const describeTechPlacementLines = (t: Technician) => {
    const homeLabel = t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding;
    if (t.placementMode === 'flexible') {
      return {
        modeLabel: 'Flexible (Standby / Leader / Konfirmasi)',
        homeLabel,
        details: ['Tidak terikat rotasi bagian tetap (prioritas non-shift / backup)'],
      };
    }
    if (t.placementMode === 'fixed') {
      const fd = state.departments.find((d) => d.id === t.fixedDeptId);
      const fs = state.shifts.find((s) => s.id === t.fixedShiftId);
      return {
        modeLabel: 'Fix (Tetap Non-Rotasi)',
        homeLabel,
        details: [
          `Bagian: ${fd ? `${fd.building} — ${fd.name}` : '-'}`,
          `Shift: ${fs ? formatCompactShiftLabel(fs) : 'Ikuti Jam Kerja Bagian (Otomatis)'}`,
        ],
      };
    }
    const lines = t.placements.map((p) => {
      const d = state.departments.find((x) => x.id === p.deptId);
      if (!d) return `-`;
      const isCross = t.homeBuilding !== 'ALL' && d.building !== t.homeBuilding;
      return `${d.building} — ${d.name} (${isCross ? 'Lintas Gedung' : `P${p.priority}`})`;
    });
    return {
      modeLabel: 'Reguler (Rotasi per Bagian)',
      homeLabel,
      details: lines.length ? lines : ['Belum ada bagian penempatan'],
    };
  };

  const handleConfirmSwapTechPlacement = () => {
    const tA = state.technicians.find((t) => t.uid === swapTechAUid);
    const tB = state.technicians.find((t) => t.uid === swapTechBUid);
    if (!tA || !tB || tA.uid === tB.uid) {
      onNotify('Pilih dua teknisi yang berbeda untuk ditukar.', 'error');
      return;
    }

    const clonePlacements = (list: TechPlacement[]) =>
      list.map((p) => ({ deptId: p.deptId, priority: p.priority, order: p.order }));

    const nextTechs = state.technicians.map((t) => {
      if (t.uid === tA.uid) {
        return {
          ...t,
          homeBuilding: swapIncludeHomeBuilding ? tB.homeBuilding : t.homeBuilding,
          placementMode: tB.placementMode,
          fixedDeptId: tB.fixedDeptId,
          fixedShiftId: tB.fixedShiftId,
          placements: clonePlacements(tB.placements),
        };
      }
      if (t.uid === tB.uid) {
        return {
          ...t,
          homeBuilding: swapIncludeHomeBuilding ? tA.homeBuilding : t.homeBuilding,
          placementMode: tA.placementMode,
          fixedDeptId: tA.fixedDeptId,
          fixedShiftId: tA.fixedShiftId,
          placements: clonePlacements(tA.placements),
        };
      }
      return t;
    });

    const cleanedA = stripTechFromUnsavedOverrides(state, tA.uid);
    const cleanedAB = stripTechFromUnsavedOverrides(
      { ...state, manualRotationOverrides: cleanedA },
      tB.uid
    );
    const affectedBuildings = [
      ...new Set(
        [tA.homeBuilding, tB.homeBuilding].filter((b) => b && b !== 'ALL')
      ),
    ];
    const proposedState: AppState = {
      ...state,
      technicians: nextTechs,
      manualRotationOverrides: cleanedAB,
    };

    setSwapTechModalOpen(false);
    setPendingConfirm({
      title: 'Konfirmasi Tukar Mode & Penempatan',
      description: `Tukar mode & penempatan antara ${tA.name} ↔ ${tB.name}${
        swapIncludeHomeBuilding ? ' (termasuk Gedung Utama)' : ''
      }?`,
      confirmLabel: 'Ya, Tukar Sekarang',
      variant: 'warning',
      currentState: state,
      proposedState,
      baseWeek: techNav.week,
      baseYear: techNav.year,
      focusBuildings: affectedBuildings.length > 0 ? affectedBuildings : undefined,
      showRotationPreview: true,
      extraSummaryLines: [
        'Sisa override rotasi manual kedua teknisi pada minggu yang belum tersimpan akan dibersihkan otomatis agar tidak bentrok dengan penempatan baru.',
      ],
      logCategory: 'master',
      logAction: 'Tukar Mode & Penempatan Teknisi',
      logDetail: `${tA.name} ↔ ${tB.name}${swapIncludeHomeBuilding ? ' (termasuk Gedung Utama)' : ''}`,
      successMessage: `Mode & penempatan ${tA.name} ↔ ${tB.name} berhasil ditukar.`,
    });
  };

  /* --- DEPT HANDLERS --- */
  const openDeptModal = (dept: Department | null) => {
    setEditDept(dept);
    if (dept) {
      setDBldg(dept.building);
      setDName(dept.name);
      setDDesc(dept.desc || '');
      setDActive(dept.isActive !== false);
      setDFixed(Boolean(dept.isFixedNoRotation));
      setDTier(dept.priorityTier || 'normal');
      setDIndependent(Boolean(dept.isIndependentTech));
    } else {
      setDBldg(buildings[0] || 'Gedung A');
      setDName('');
      setDDesc('');
      setDActive(true);
      setDFixed(false);
      setDTier('normal');
      setDIndependent(false);
    }
    setDeptModalOpen(true);
  };

  const handleSaveDept = () => {
    if (!dName.trim()) {
      onNotify('Nama bagian produksi wajib diisi.', 'error');
      return;
    }
    const bName = dBldg.trim() || 'Gedung A';
    const nextBs = { ...state.buildingSettings };
    if (!nextBs[bName]) {
      nextBs[bName] = { isActive: true, mergeSchedule: false, minTech: 1, maxTech: null, priorityTier: dTier };
    }

    if (editDept) {
      const nextDepts = state.departments.map((d) =>
        d.id === editDept.id
          ? {
              ...d,
              building: bName,
              name: dName.trim(),
              desc: dDesc.trim(),
              isActive: dActive,
              isFixedNoRotation: dFixed,
              priorityTier: dTier,
              isIndependentTech: dIndependent,
            }
          : d
      );
      const proposedState: AppState = {
        ...state,
        departments: nextDepts,
        buildingSettings: nextBs,
      };
      const rotationFieldChanged =
        editDept.building !== bName ||
        (editDept.isActive !== false) !== dActive ||
        Boolean(editDept.isFixedNoRotation) !== dFixed ||
        editDept.priorityTier !== dTier ||
        Boolean(editDept.isIndependentTech) !== dIndependent;
      if (rotationFieldChanged) {
        const focusBuildings = [...new Set([editDept.building, bName].filter(Boolean))];
        setDeptModalOpen(false);
        setPendingConfirm({
          title: 'Konfirmasi Perubahan Bagian Produksi',
          description: `Simpan perubahan aturan bagian ${dName.trim()} (${bName})? Perubahan ini dapat memengaruhi pembagian shift dan susunan rotasi.`,
          confirmLabel: 'Ya, Simpan Perubahan',
          variant: 'warning',
          currentState: state,
          proposedState,
          baseWeek: deptNav.week,
          baseYear: deptNav.year,
          focusBuildings,
          showRotationPreview: true,
          logCategory: 'master',
          logAction: 'Edit Bagian Produksi',
          logDetail: `${bName} · ${dName.trim()}`,
          successMessage: 'Data bagian disimpan.',
        });
        return;
      }
      saveWithLog(proposedState, 'master', 'Edit Bagian Produksi', `${bName} · ${dName.trim()}`);
    } else {
      const nid = uid('dept');
      const nextDepts: Department[] = [
        ...state.departments,
        {
          id: nid,
          building: bName,
          name: dName.trim(),
          desc: dDesc.trim(),
          order: state.departments.length + 1,
          isActive: dActive,
          isFixedNoRotation: dFixed,
          priorityTier: dTier,
          isIndependentTech: dIndependent,
        },
      ];
      saveWithLog(
        {
          ...state,
          departments: nextDepts,
          buildingSettings: nextBs,
          deptLocks: { ...state.deptLocks, [nid]: true },
        },
        'master',
        'Tambah Bagian Produksi',
        `${bName} · ${dName.trim()}`
      );
    }
    setDeptModalOpen(false);
    onNotify('Data bagian disimpan.', 'success');
  };

  /* --- SHIFT HANDLERS --- */
  const openShiftModal = (sh: ShiftDefinition | null) => {
    setEditShift(sh);
    if (sh) {
      setSCode(sh.code);
      setSGroup(sh.shiftGroup);
      setSName(sh.name);
      setSStart(sh.start);
      setSEnd(sh.end);
      setSColor(sh.color || '#2563eb');
    } else {
      setSCode('');
      setSGroup('Shift 1');
      setSName('');
      setSStart('07:00');
      setSEnd('15:30');
      setSColor('#2563eb');
    }
    setShiftModalOpen(true);
  };

  const handleSaveShift = () => {
    if (!sCode.trim() || !sName.trim()) {
      onNotify('Kode dan Nama Jam Kerja wajib diisi.', 'error');
      return;
    }
    if (editShift) {
      const nextShifts = state.shifts.map((s) =>
        s.id === editShift.id
          ? { ...s, code: sCode.trim(), shiftGroup: sGroup.trim() || sName.trim(), name: sName.trim(), start: sStart, end: sEnd, color: sColor }
          : s
      );
      saveWithLog(
        { ...state, shifts: nextShifts },
        'master',
        'Edit Jam Kerja',
        `${sCode.trim()} · ${sName.trim()} (${sStart}-${sEnd})`
      );
    } else {
      saveWithLog(
        {
          ...state,
          shifts: [
            ...state.shifts,
            { id: uid('sh'), code: sCode.trim(), shiftGroup: sGroup.trim() || sName.trim(), name: sName.trim(), start: sStart, end: sEnd, color: sColor, isActive: true },
          ],
        },
        'master',
        'Tambah Jam Kerja',
        `${sCode.trim()} · ${sName.trim()} (${sStart}-${sEnd})`
      );
    }
    setShiftModalOpen(false);
    onNotify('Jam kerja disimpan.', 'success');
  };

  const filteredTechs = state.technicians
    .filter((t) => {
      if (techSearch.trim()) {
        const q = techSearch.toLowerCase();
        if (!t.name.toLowerCase().includes(q) && !t.empId.toLowerCase().includes(q)) return false;
      }
      if (techFilterBldg && t.homeBuilding !== techFilterBldg) return false;
      return true;
    })
    .sort((a, b) => (a.role === 'leader' ? -1 : b.role === 'leader' ? 1 : a.empId.localeCompare(b.empId)));

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5">
      {/* Sub-navigation */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5 sm:gap-2 border-b border-slate-200 pb-3.5 mb-4 sm:mb-5">
        {(
          [
            ['rotation', 'Urutan Rotasi'],
            ['tech', `Master Teknisi (${state.technicians.length})`],
            ['dept', 'Gedung & Bagian Prioritas'],
            ['shift', 'Jam Kerja & Rentang Mingguan'],
            ['skills', 'Level & Keterampilan'],
          ] as [MasterSubTab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`rounded-lg px-2.5 sm:px-3.5 py-2 text-[11px] sm:text-xs font-semibold transition-colors text-center truncate ${
              subTab === key
                ? 'bg-blue-800 text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. ROTATION TAB */}
      {subTab === 'rotation' && (() => {
        const refSchedule =
          state.history.find((h) => h.weekNumber === rotNav.week && h.year === rotNav.year) || null;
        const latestHistory =
          state.history.length > 0
            ? [...state.history].sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber)[0]
            : null;
        const refEff = refSchedule ? getEffectiveAssignments(refSchedule) : [];
        const weekOverrideMap = state.manualRotationOverrides?.[`${rotNav.year}-${rotNav.week}`] || {};
        const cycleSummary = computeBuildingRotationCycles(state, refSchedule || latestHistory);
        const cycleByBuilding = new Map(cycleSummary.buildings.map((b) => [b.building, b]));
        const domCycle = cycleSummary.dominant;

        const predictNextVirtual = (
          building: string,
          v?: string,
          rank?: number,
          total?: number
        ) => {
          if (!v || v === '-') return '-';
          const bCycle = cycleByBuilding.get(building) || domCycle;
          if (bCycle && bCycle.slots.length > 1) {
            const idx = bCycle.slots.findIndex(
              (s) => s.logical === v && (s.rank === (rank || 1) || (s.total === 1 && (!rank || rank === 1)))
            );
            if (idx !== -1) {
              const n = bCycle.slots.length;
              const nextIdx = state.rotationDirection === 'backward' ? (idx + 1) % n : (idx - 1 + n) % n;
              return bCycle.slots[nextIdx].label;
            }
          }
          if (state.rotationDirection === 'backward') {
            if (v === 'shift3') return 'Shift 2';
            if (v === 'shift2') return domCycle && domCycle.shift1Count > 1 ? 'Shift 1 (1)' : 'Shift 1';
            if (v === 'shift1') {
              if (total && total > 1 && rank && rank < total) {
                return `Shift 1 (${rank + 1})`;
              }
              return domCycle?.hasNonShift ? 'Non-Shift' : 'Shift 3';
            }
            if (v === 'nonshift') return 'Shift 3';
          } else {
            if (v === 'shift1') {
              if (total && total > 1 && rank && rank > 1) {
                return `Shift 1 (${rank - 1})`;
              }
              return 'Shift 2';
            }
            if (v === 'shift2') return 'Shift 3';
            if (v === 'shift3') {
              if (domCycle?.hasNonShift) return 'Non-Shift';
              return domCycle && domCycle.shift1Count > 1 ? `Shift 1 (${domCycle.shift1Count})` : 'Shift 1';
            }
            if (v === 'nonshift') {
              return domCycle && domCycle.shift1Count > 1 ? `Shift 1 (${domCycle.shift1Count})` : 'Shift 1';
            }
          }
          return '-';
        };

        const getTechWeekStatus = (tech: Technician) => {
          const techUid = tech.uid;
          const pendingOv = !refSchedule ? weekOverrideMap[techUid] : undefined;
          if (!refSchedule) {
            if (pendingOv) {
              const virt = formatLogicalSlotLabel(
                pendingOv.logicalShiftGroup,
                pendingOv.logicalSlotRank,
                pendingOv.logicalSlotTotal
              );
              return {
                actual: 'Belum tersimpan',
                virtual: virt,
                virtualRankWeight:
                  (pendingOv.logicalShiftGroup === 'shift3'
                    ? 0
                    : pendingOv.logicalShiftGroup === 'shift2'
                      ? 100
                      : pendingOv.logicalShiftGroup === 'shift1'
                        ? 200
                        : 300) + (pendingOv.logicalSlotRank || 1),
                nextVirtual:
                  pendingOv.scope === 'this_week'
                    ? 'Rotasi normal (Override W ini saja)'
                    : predictNextVirtual(
                        tech.homeBuilding,
                        pendingOv.logicalShiftGroup,
                        pendingOv.logicalSlotRank,
                        pendingOv.logicalSlotTotal
                      ),
                deptsText: '-',
                diverged: true,
                overrideNote:
                  pendingOv.scope === 'this_week' ? 'Manual (Minggu Ini)' : 'Manual (Kedepannya)',
              };
            }
            return {
              actual: 'Belum tersimpan',
              virtual: '-',
              virtualRankWeight: 999,
              nextVirtual: '-',
              deptsText: '-',
              diverged: false,
              overrideNote: '',
            };
          }
          const sp = (refSchedule.specialAssignments || []).find((sa) => sa.techUid === techUid);
          if (sp?.kind === 'leave') {
            return {
              actual: `Cuti / Izin (${sp.leaveReason || 'Off'})`,
              virtual: '-',
              virtualRankWeight: 998,
              nextVirtual: '-',
              deptsText: '-',
              diverged: false,
              overrideNote: '',
            };
          }
          const asgs = refEff.filter((a) => a.techUid === techUid);
          if (!asgs.length) {
            return {
              actual: 'Stand-by / Kosong',
              virtual: '-',
              virtualRankWeight: 999,
              nextVirtual: '-',
              deptsText: '-',
              diverged: false,
              overrideNote: '',
            };
          }
          const shLabels = [
            ...new Set(
              asgs.map((a) => {
                if (!a.shiftId) return a.manualShiftLabel || 'Khusus';
                const sh = state.shifts.find((s) => s.id === a.shiftId);
                return sh?.shiftGroup || sh?.name || '-';
              })
            ),
          ];
          const primaryAsg = asgs[0];
          const primarySh = primaryAsg.shiftId ? state.shifts.find((s) => s.id === primaryAsg.shiftId) : null;
          const inferredLogical =
            primaryAsg.logicalShiftGroup ||
            (isShift3Obj(primarySh)
              ? 'shift3'
              : isShift2Obj(primarySh)
              ? 'shift2'
              : isShift1Obj(primarySh)
              ? 'shift1'
              : isNonShiftObj(primarySh)
              ? 'nonshift'
              : undefined);
          const slotRank = primaryAsg.logicalSlotRank;
          const slotTotal = primaryAsg.logicalSlotTotal;
          const actualGrpNorm = (primarySh?.shiftGroup || primarySh?.name || '').toLowerCase().replace(/\s+/g, '');
          const diverged = Boolean(inferredLogical && actualGrpNorm && inferredLogical !== actualGrpNorm);
          const deptNames = [
            ...new Set(
              asgs.map((a) => {
                if (a.isMergedBuildingSlot) return `${a.buildingName} (Gabungan)`;
                return state.departments.find((d) => d.id === a.deptId)?.name || '-';
              })
            ),
          ];
          const virtualLabel = inferredLogical
            ? formatLogicalSlotLabel(inferredLogical, slotRank, slotTotal)
            : '-';
          const canon = refSchedule.canonicalRotation?.[techUid];
          const nextVirtual = canon
            ? `${predictNextVirtual(tech.homeBuilding, canon.logicalShiftGroup, canon.logicalSlotRank, canon.logicalSlotTotal)} (rotasi normal)`
            : predictNextVirtual(tech.homeBuilding, inferredLogical, slotRank, slotTotal);
          const virtualRankWeight = inferredLogical
            ? (inferredLogical === 'shift3'
                ? 0
                : inferredLogical === 'shift2'
                  ? 100
                  : inferredLogical === 'shift1'
                    ? 200
                    : 300) + (slotRank || 1)
            : 999;

          return {
            actual: shLabels.join(', '),
            virtual: virtualLabel,
            virtualRankWeight,
            nextVirtual,
            deptsText: deptNames.join(', '),
            diverged,
            overrideNote: canon ? 'Manual (Minggu Ini)' : '',
          };
        };

        const rotRows = state.technicians
          .filter((t) => t.isActive !== false)
          .map((t) => ({ tech: t, status: getTechWeekStatus(t) }))
          .sort((a, b) => {
            if (!rotSort.col) {
              const bCmp = a.tech.homeBuilding.localeCompare(b.tech.homeBuilding);
              return bCmp !== 0 ? bCmp : a.tech.empId.localeCompare(b.tech.empId);
            }
            const mul = rotSort.dir === 'asc' ? 1 : -1;
            switch (rotSort.col) {
              case 'building':
                return mul * a.tech.homeBuilding.localeCompare(b.tech.homeBuilding);
              case 'tech':
                return mul * a.tech.name.localeCompare(b.tech.name);
              case 'depts':
                return mul * a.status.deptsText.localeCompare(b.status.deptsText);
              case 'actual':
                return mul * a.status.actual.localeCompare(b.status.actual);
              case 'virtual':
                return mul * (a.status.virtualRankWeight - b.status.virtualRankWeight);
              case 'next':
                return mul * a.status.nextVirtual.localeCompare(b.status.nextVirtual);
              default:
                return 0;
            }
          });

        const forwardSelectLabel = domCycle
          ? `Arah Rotasi: Maju (${domCycle.forwardChain})`
          : 'Arah Rotasi: Maju (Shift 1 → Shift 2 → Shift 3)';
        const backwardSelectLabel = domCycle
          ? `Arah Rotasi: Mundur (${domCycle.backwardChain})`
          : 'Arah Rotasi: Mundur (Shift 3 → Shift 2 → Shift 1)';
        const activeModeChain = domCycle
          ? state.rotationDirection === 'backward'
            ? domCycle.backwardChain
            : domCycle.forwardChain
          : state.rotationDirection === 'backward'
            ? 'Shift 3 → Shift 2 → Shift 1'
            : 'Shift 1 → Shift 2 → Shift 3';

        return (
          <div className="space-y-5">
            <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">Skala Prioritas, Arah &amp; Urutan Rotasi Teknisi</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Rotasi mengikuti urutan virtual minggu sebelumnya termasuk antrean Shift 1 dalam tanda kurung (Shift 1 (1), Shift 1 (2), dst.) sesuai jumlah teknisi terbanyak pada gedung. Teknisi/Leader Flexible hanya mengisi kekosongan atau Non-Shift.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                <select
                  value={state.rotationDirection}
                  onChange={(e) => {
                    const dir = e.target.value as RotationDirection;
                    if (dir === state.rotationDirection) return;
                    const label = dir === 'forward' ? 'Maju' : 'Mundur';
                    setPendingConfirm({
                      title: 'Konfirmasi Ubah Arah Rotasi',
                      description: `Ubah arah rotasi seluruh gedung menjadi Mode ${label}? Urutan perputaran shift semua teknisi akan dibalik.`,
                      confirmLabel: `Ya, Ubah ke Mode ${label}`,
                      variant: 'warning',
                      currentState: state,
                      proposedState: { ...state, rotationDirection: dir },
                      baseWeek: rotNav.week,
                      baseYear: rotNav.year,
                      showRotationPreview: true,
                      extraSummaryLines: [
                        'Perubahan arah berlaku untuk seluruh gedung aktif pada jadwal yang belum tersimpan.',
                      ],
                      logCategory: 'rotasi',
                      logAction: 'Ubah Arah Rotasi',
                      logDetail: `Arah rotasi diubah ke ${label}.`,
                      successMessage: `Arah rotasi diubah ke ${label}.`,
                    });
                  }}
                  className="w-full sm:w-auto max-w-full sm:max-w-md rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="forward">{forwardSelectLabel}</option>
                  <option value="backward">{backwardSelectLabel}</option>
                </select>
                <button
                  type="button"
                  onClick={() => setRotDiagramOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-50 whitespace-nowrap"
                  title="Lihat gambar skema perputaran teknisi searah jarum jam per gedung"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Skema Rotasi
                </button>
                <button
                  type="button"
                  onClick={() => openManualRotModal()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100 whitespace-nowrap"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Edit Urutan Rotasi Manual
                </button>
              </div>
            </div>

            {/* Dynamic Shift 1 Bracketed Rotation Cycle Info Box */}
            {cycleSummary.buildings.length > 0 && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-blue-950">
                    Keterangan Putaran Rotasi &amp; Posisi Shift 1 ( )
                  </div>
                  <div className="text-[11px] font-semibold text-blue-900">
                    Mode Aktif: {state.rotationDirection === 'backward' ? 'Mundur' : 'Maju'} · Putaran Terpanjang ({domCycle?.building}):{' '}
                    <span className="font-mono-data">{activeModeChain}</span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Angka dalam tanda kurung seperti <strong>Shift 1 (1)</strong>, <strong>Shift 1 (2)</strong>, <strong>Shift 1 (3)</strong> menunjukkan urutan antrean giliran pada Shift 1 ketika dalam satu gedung tersedia lebih banyak teknisi daripada kuota 1 slot Shift 1. Putaran tidak hanya berhenti di 3 → 2 → 1, melainkan menelusuri semua slot Shift 1 (1..n) dan Non-Shift (jika ada) sesuai jumlah teknisi di gedung tersebut sebelum berputar kembali.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {cycleSummary.buildings.map((bc) => {
                    const isDom = domCycle?.building === bc.building;
                    const chain = state.rotationDirection === 'backward' ? bc.backwardChain : bc.forwardChain;
                    return (
                      <div
                        key={bc.building}
                        className={`rounded-lg border px-3 py-2 bg-white ${
                          isDom ? 'border-blue-300' : 'border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span className="font-bold text-slate-900">{bc.building}</span>
                          <span className="text-[11px] font-mono-data text-slate-500">
                            {bc.techCount} teknisi{isDom ? ' · Terbanyak' : ''}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono-data font-semibold text-blue-900 leading-snug">
                          {chain}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Virtual Rotation Monitor Table */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
              <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-bold text-blue-950">
                    Posisi Rotasi Virtual Teknisi — W#{rotNav.week}/{rotNav.year}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Menampilkan shift aktual di lapangan, urutan rotasi virtual pada shift yang sama (Shift 1 (1), Shift 1 (2), dst.), dan arah pergeseran minggu berikutnya. Klik judul kolom untuk mengurutkan.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                  <WeekNavigator
                    week={rotNav.week}
                    year={rotNav.year}
                    onChange={setRotNav}
                    dashboardWeek={dashboardWeek}
                    dashboardYear={dashboardYear}
                    availableYears={availableYears}
                    hasSavedSchedule={Boolean(refSchedule)}
                  />
                  <span className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 break-words">
                    Mode: {state.rotationDirection === 'backward' ? 'Mundur' : 'Maju'} ({activeModeChain})
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full min-w-[680px] lg:min-w-0 border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-white">
                      <SortableTh label="Gedung" col="building" sort={rotSort} onSort={(c) => setRotSort((s) => nextSort(s, c))} />
                      <SortableTh label="Teknisi" col="tech" sort={rotSort} onSort={(c) => setRotSort((s) => nextSort(s, c))} />
                      <SortableTh label="Bagian Ditangani" col="depts" sort={rotSort} onSort={(c) => setRotSort((s) => nextSort(s, c))} />
                      <SortableTh label="Shift Aktual" col="actual" sort={rotSort} onSort={(c) => setRotSort((s) => nextSort(s, c))} />
                      <SortableTh label="Posisi Rotasi Virtual" col="virtual" sort={rotSort} onSort={(c) => setRotSort((s) => nextSort(s, c))} />
                      <SortableTh label="Arah Minggu Depan" col="next" sort={rotSort} onSort={(c) => setRotSort((s) => nextSort(s, c))} />
                    </tr>
                  </thead>
                  <tbody>
                    {rotRows.map(({ tech: t, status: st }) => (
                      <tr key={t.uid} className="hover:bg-slate-50">
                        <td className="border border-slate-200 px-3 py-1.5 font-semibold text-slate-700">
                          {t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding}
                        </td>
                        <td className="border border-slate-200 px-3 py-1.5">
                          <span className="font-bold text-slate-900">{t.name}</span>{' '}
                          <span className="font-mono-data text-[10px] text-slate-400">({t.empId})</span>
                        </td>
                        <td className="border border-slate-200 px-3 py-1.5 text-slate-700">{st.deptsText}</td>
                        <td className="border border-slate-200 px-3 py-1.5 font-semibold text-blue-950">{st.actual}</td>
                        <td className="border border-slate-200 px-3 py-1.5">
                          {st.virtual === '-' ? (
                            <span className="text-slate-400">-</span>
                          ) : (
                            <span
                              className={`inline-block rounded px-2 py-0.5 text-[11px] font-bold ${
                                st.diverged
                                  ? 'border border-amber-300 bg-amber-50 text-amber-900'
                                  : 'border border-slate-200 bg-slate-100 text-slate-800'
                              }`}
                            >
                              {st.virtual}
                              {st.diverged && !st.overrideNote ? ' (Virtual)' : ''}
                              {st.overrideNote ? ` · ${st.overrideNote}` : ''}
                            </span>
                          )}
                        </td>
                        <td className="border border-slate-200 px-3 py-1.5 text-slate-600 font-medium">
                          {st.nextVirtual}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Urutan Prioritas &amp; Kunci per Bagian Produksi</h3>
                  <p className="text-[11px] text-slate-500">
                    Buka ikon gembok pada bagian tertentu untuk mengubah urutan prioritas teknisi (▲/▼ atau P1/P2/P3).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setAllLocks(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Kunci Semua
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllLocks(false)}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    Buka Semua
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {getDepartmentsGroupedOrder(state, false).map((dept) => {
                const items = getDeptTechPlacementsSorted(dept.id, state, true);
                const locked = state.deptLocks[dept.id] !== false;
                const inactive = !isDeptActive(dept, state);

                return (
                  <div
                    key={dept.id}
                    className={`rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col gap-3 ${
                      inactive ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 border-b border-dashed border-slate-300 pb-2.5">
                      <div>
                        <div className="text-[11px] font-bold text-slate-500">
                          {dept.building}
                          {dept.priorityTier === 'critical' && (
                            <span className="ml-1.5 text-amber-700">· Prioritas Kritis</span>
                          )}
                          {dept.isIndependentTech && (
                            <span className="ml-1.5 text-blue-700">· Independen</span>
                          )}
                          {dept.isFixedNoRotation && <span className="ml-1.5 text-violet-700">· Fix Non-Rotasi</span>}
                        </div>
                        <h3 className="text-sm font-bold text-blue-950">{dept.name}</h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleDeptLock(dept.id)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                          locked
                            ? 'border-slate-300 bg-white text-slate-700'
                            : 'border-amber-300 bg-amber-100 text-amber-900'
                        }`}
                        title={locked ? 'Buka kunci urutan' : 'Kunci urutan'}
                      >
                        {locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {items.length === 0 ? (
                        <p className="text-xs text-slate-500 italic">
                          Belum ada teknisi reguler/fix terdaftar pada bagian ini.
                        </p>
                      ) : (
                        items.map((it, idx) => {
                          const prev = idx > 0 ? items[idx - 1] : null;
                          const next = idx < items.length - 1 ? items[idx + 1] : null;
                          const canUp =
                            !locked &&
                            !it.isFixed &&
                            Boolean(prev) &&
                            prev!.isCrossBuilding === it.isCrossBuilding &&
                            prev!.effectivePriority === it.effectivePriority &&
                            !prev!.isFixed;
                          const canDn =
                            !locked &&
                            !it.isFixed &&
                            Boolean(next) &&
                            next!.isCrossBuilding === it.isCrossBuilding &&
                            next!.effectivePriority === it.effectivePriority &&
                            !next!.isFixed;
                          const st = getTechWeekStatus(it.tech);

                          return (
                            <div
                              key={it.tech.uid}
                              className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                                it.isCrossBuilding ? 'border-dashed border-slate-300 bg-slate-50' : 'border-slate-200 bg-white'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-[11px] font-bold text-white font-mono-data ${
                                    it.isCrossBuilding ? 'bg-slate-500' : 'bg-blue-950'
                                  }`}
                                >
                                  {idx + 1}
                                </span>
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 truncate">{it.tech.name}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {it.tech.specialty} · {it.tech.level}
                                    {it.isCrossBuilding ? ` · Lintas (${it.tech.homeBuilding})` : ''}
                                  </div>
                                  {refSchedule && (
                                    <div className="text-[10px] font-semibold text-blue-800 mt-0.5">
                                      W#{refSchedule.weekNumber}: {st.actual}
                                      {st.virtual !== '-' ? ` · Rotasi Virtual: ${st.virtual}` : ''}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {it.isFixed ? (
                                  <span className="text-[11px] font-semibold text-violet-700 px-1.5">Fix</span>
                                ) : it.isCrossBuilding ? (
                                  <span className="text-[11px] font-semibold text-slate-500 px-1.5">Lintas</span>
                                ) : (
                                  <select
                                    disabled={locked}
                                    value={it.placement.priority}
                                    onChange={(e) =>
                                      changeTechDeptPriority(
                                        dept.id,
                                        it.tech.uid,
                                        parseInt(e.target.value, 10) as 1 | 2 | 3
                                      )
                                    }
                                    className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] font-semibold"
                                  >
                                    <option value={1}>P1</option>
                                    <option value={2}>P2</option>
                                    <option value={3}>P3</option>
                                  </select>
                                )}
                                <button
                                  type="button"
                                  disabled={!canUp}
                                  onClick={() => moveTechOrder(dept.id, it.tech.uid, -1)}
                                  className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-bold disabled:opacity-30"
                                >
                                  ▲
                                </button>
                                <button
                                  type="button"
                                  disabled={!canDn}
                                  onClick={() => moveTechOrder(dept.id, it.tech.uid, 1)}
                                  className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-bold disabled:opacity-30"
                                >
                                  ▼
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 2. TECHNICIANS TAB */}
      {subTab === 'tech' && (() => {
        const techWeekSch =
          state.history.find((h) => h.weekNumber === techNav.week && h.year === techNav.year) || null;
        const techWeekEff = techWeekSch ? getEffectiveAssignments(techWeekSch) : [];

        const getTechNavStatus = (techUid: string) => {
          if (!techWeekSch) return 'Belum tersimpan';
          const sp = (techWeekSch.specialAssignments || []).find((sa) => sa.techUid === techUid);
          if (sp?.kind === 'leave') return `Cuti (${sp.leaveReason || 'Off'})`;
          const asgs = techWeekEff.filter((a) => a.techUid === techUid);
          if (!asgs.length) return 'Stand-by / Kosong';
          const shNames = [
            ...new Set(
              asgs.map((a) => {
                if (!a.shiftId) return a.manualShiftLabel || 'Khusus';
                const sh = state.shifts.find((s) => s.id === a.shiftId);
                return sh?.shiftGroup || sh?.name || '-';
              })
            ),
          ];
          const rankSuffix =
            asgs[0].logicalShiftGroup && asgs[0].logicalSlotTotal && asgs[0].logicalSlotTotal > 1
              ? ` (${formatLogicalSlotLabel(asgs[0].logicalShiftGroup, asgs[0].logicalSlotRank, asgs[0].logicalSlotTotal)})`
              : '';
          const locNames = [
            ...new Set(
              asgs.map((a) =>
                a.isMergedBuildingSlot
                  ? `${a.buildingName} (Gabung)`
                  : state.departments.find((d) => d.id === a.deptId)?.name || '-'
              )
            ),
          ];
          return `${shNames.join(', ')}${rankSuffix} · ${locNames.join(', ')}`;
        };

        return (
          <div className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">Daftar Teknisi &amp; Leader</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Mendukung peran Teknisi maupun Leader Flexible lintas seluruh gedung.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
                <WeekNavigator
                  week={techNav.week}
                  year={techNav.year}
                  onChange={setTechNav}
                  dashboardWeek={dashboardWeek}
                  dashboardYear={dashboardYear}
                  availableYears={availableYears}
                  hasSavedSchedule={Boolean(techWeekSch)}
                />
                <button
                  type="button"
                  onClick={() => openSwapTechModal()}
                  disabled={state.technicians.length < 2}
                  className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-40 whitespace-nowrap"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  Tukar Mode &amp; Penempatan
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('skills')}
                  className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Atur Master Level
                </button>
                <button
                  type="button"
                  onClick={() => openTechModal(null)}
                  className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tambah Teknisi
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <input
                type="text"
                value={techSearch}
                onChange={(e) => setTechSearch(e.target.value)}
                placeholder="Cari nama atau ID..."
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <select
                value={techFilterBldg}
                onChange={(e) => setTechFilterBldg(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="">Semua Gedung</option>
                <option value="ALL">Semua Gedung (Leader / Netral)</option>
                {buildings.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setTechSearch('');
                  setTechFilterBldg('');
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Reset Filter
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[760px] lg:min-w-0 border-collapse text-xs bg-white">
                <thead>
                  <tr className="bg-blue-950 text-white">
                    <SortableTh label="Aktif" col="active" sort={techSort} onSort={(c) => setTechSort((s) => nextSort(s, c))} align="center" className="w-14" />
                    <SortableTh label="ID" col="empId" sort={techSort} onSort={(c) => setTechSort((s) => nextSort(s, c))} />
                    <SortableTh label="Nama & Peran" col="name" sort={techSort} onSort={(c) => setTechSort((s) => nextSort(s, c))} />
                    <SortableTh label="Level" col="level" sort={techSort} onSort={(c) => setTechSort((s) => nextSort(s, c))} />
                    <SortableTh label="Spesialisasi & Skill" col="specialty" sort={techSort} onSort={(c) => setTechSort((s) => nextSort(s, c))} />
                    <SortableTh label="Gedung Utama" col="building" sort={techSort} onSort={(c) => setTechSort((s) => nextSort(s, c))} />
                    <SortableTh label="Mode & Penempatan" col="mode" sort={techSort} onSort={(c) => setTechSort((s) => nextSort(s, c))} />
                    <SortableTh label={`Status W#${techNav.week}/${techNav.year}`} col="status" sort={techSort} onSort={(c) => setTechSort((s) => nextSort(s, c))} />
                    <th className="border border-slate-700 px-3 py-2 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {[...filteredTechs]
                    .sort((a, b) => {
                      if (!techSort.col) return 0;
                      const mul = techSort.dir === 'asc' ? 1 : -1;
                      switch (techSort.col) {
                        case 'active':
                          return mul * (Number(a.isActive !== false) - Number(b.isActive !== false));
                        case 'empId':
                          return mul * a.empId.localeCompare(b.empId);
                        case 'name':
                          return mul * a.name.localeCompare(b.name);
                        case 'level': {
                          const ordered = sortLevelsByMaster([a.level, b.level], state.techLevels);
                          const cmp =
                            ordered[0] === ordered[1]
                              ? 0
                              : ordered[0] === a.level
                                ? -1
                                : 1;
                          return mul * cmp;
                        }
                        case 'specialty':
                          return mul * a.specialty.localeCompare(b.specialty);
                        case 'building':
                          return mul * a.homeBuilding.localeCompare(b.homeBuilding);
                        case 'mode': {
                          const modeStr = (t: Technician) =>
                            t.placementMode === 'flexible'
                              ? 'Flexible'
                              : t.placementMode === 'fixed'
                                ? `Fix ${state.departments.find((d) => d.id === t.fixedDeptId)?.name || ''}`
                                : `Reguler ${t.placements.map((p) => state.departments.find((d) => d.id === p.deptId)?.name || '').join(' ')}`;
                          return mul * modeStr(a).localeCompare(modeStr(b));
                        }
                        case 'status': {
                          const sA = a.isActive !== false ? getTechNavStatus(a.uid) : 'Nonaktif';
                          const sB = b.isActive !== false ? getTechNavStatus(b.uid) : 'Nonaktif';
                          return mul * sA.localeCompare(sB);
                        }
                        default:
                          return 0;
                      }
                    })
                    .map((t) => {
                    const act = t.isActive !== false;
                    return (
                      <tr key={t.uid} className={act ? 'hover:bg-slate-50' : 'bg-slate-50 opacity-60'}>
                        <td className="border border-slate-200 px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={act}
                            onChange={(e) => {
                              const nextActive = e.target.checked;
                              const updatedTech = { ...t, isActive: nextActive };
                              const nextTechs = state.technicians.map((x) =>
                                x.uid === t.uid ? updatedTech : x
                              );
                              if (!act && nextActive && t.placementMode === 'regular') {
                                const previewNextState: AppState = { ...state, technicians: nextTechs };
                                const targetBuilding = getTargetBuildingForTech(previewNextState, updatedTech);
                                const otherRegulars = getOtherActiveRegularTechsInBuilding(
                                  previewNextState,
                                  targetBuilding,
                                  t.uid
                                );
                                if (targetBuilding && otherRegulars.length > 0) {
                                  setPendingRotAction({
                                    reason: 'activate',
                                    tech: updatedTech,
                                    nextTechs,
                                    targetBuilding,
                                    activityAction: 'Aktifkan Teknisi',
                                    activityDetail: `${t.empId} · ${t.name}`,
                                    successMessage: `Teknisi ${t.name} diaktifkan.`,
                                  });
                                  return;
                                }
                              }
                              const nextOverrides = !nextActive
                                ? stripTechFromUnsavedOverrides(state, t.uid)
                                : state.manualRotationOverrides;
                              const proposedState: AppState = {
                                ...state,
                                technicians: nextTechs,
                                manualRotationOverrides: nextOverrides,
                              };
                              if (!nextActive) {
                                const oldBuilding = getTargetBuildingForTech(state, t);
                                setPendingConfirm({
                                  title: 'Konfirmasi Nonaktifkan Teknisi',
                                  description: `Nonaktifkan teknisi ${t.name} (${t.empId})?${
                                    t.placementMode === 'regular'
                                      ? ` Teknisi ini akan keluar dari rotasi ${oldBuilding || 'gedung'} sehingga posisi shift teknisi lain ikut bergeser.`
                                      : ''
                                  }`,
                                  confirmLabel: 'Ya, Nonaktifkan',
                                  variant: 'warning',
                                  currentState: state,
                                  proposedState,
                                  baseWeek: techNav.week,
                                  baseYear: techNav.year,
                                  focusBuildings: oldBuilding ? [oldBuilding] : undefined,
                                  showRotationPreview: t.placementMode === 'regular',
                                  extraSummaryLines: [
                                    'Sisa override rotasi manual teknisi ini pada minggu yang belum tersimpan akan dibersihkan otomatis.',
                                  ],
                                  logCategory: 'master',
                                  logAction: 'Nonaktifkan Teknisi',
                                  logDetail: `${t.empId} · ${t.name}`,
                                  successMessage: `Teknisi ${t.name} dinonaktifkan.`,
                                });
                                return;
                              }
                              saveWithLog(
                                proposedState,
                                'master',
                                'Aktifkan Teknisi',
                                `${t.empId} · ${t.name}`
                              );
                            }}
                            className="h-4 w-4 accent-emerald-600 cursor-pointer"
                          />
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-mono-data font-bold">{t.empId}</td>
                        <td className="border border-slate-200 px-3 py-2">
                          <div className="font-bold text-slate-900">{t.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {t.role === 'leader' ? 'Leader (Atur Semua Teknisi)' : 'Teknisi'}
                          </div>
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-semibold text-slate-700 whitespace-nowrap">
                          {t.level}
                        </td>
                        <td className="border border-slate-200 px-3 py-2">
                          <div className="font-semibold text-slate-800">{t.specialty}</div>
                          <div className="text-[11px] text-slate-500">{t.skills.join(', ') || '-'}</div>
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-semibold">
                          {t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding}
                        </td>
                        <td className="border border-slate-200 px-3 py-2">
                          {t.placementMode === 'flexible' ? (
                            <span className="font-semibold text-blue-800">Flexible (Konfirmasi / Leader)</span>
                          ) : t.placementMode === 'fixed' ? (
                            <span className="font-semibold text-violet-800">
                              Fix: {state.departments.find((d) => d.id === t.fixedDeptId)?.name || '-'}
                            </span>
                          ) : (
                            <div className="space-y-0.5">
                              {t.placements.map((p) => {
                                const d = state.departments.find((x) => x.id === p.deptId);
                                if (!d) return null;
                                const isCross = t.homeBuilding !== 'ALL' && d.building !== t.homeBuilding;
                                return (
                                  <div key={p.deptId} className="text-[11px]">
                                    <span className="font-semibold">{d.name}</span>{' '}
                                    <span className="text-slate-500">
                                      ({isCross ? `Lintas ${d.building}` : `P${p.priority}`})
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 text-[11px] font-medium text-blue-950">
                          {act ? getTechNavStatus(t.uid) : <span className="text-slate-400">Nonaktif</span>}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openSwapTechModal(t.uid)}
                            disabled={state.technicians.length < 2}
                            className="rounded border border-blue-200 bg-blue-50/70 p-1.5 text-blue-800 hover:bg-blue-100 mr-1 disabled:opacity-40"
                            title="Tukar Mode & Penempatan dengan teknisi lain"
                            aria-label="Tukar Mode dan Penempatan"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5 inline" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openTechModal(t)}
                            className="rounded border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-100 mr-1"
                            title="Edit"
                            aria-label="Edit"
                          >
                            <Pencil className="h-3.5 w-3.5 inline" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const proposedState: AppState = {
                                ...state,
                                technicians: state.technicians.filter((x) => x.uid !== t.uid),
                                recurringSpecials: state.recurringSpecials.filter((sa) => sa.techUid !== t.uid),
                                manualRotationOverrides: stripTechFromUnsavedOverrides(state, t.uid),
                              };
                              const oldBuilding = getTargetBuildingForTech(state, t);
                              setPendingConfirm({
                                title: 'Konfirmasi Hapus Teknisi',
                                description: `Hapus permanen data teknisi ${t.name} (${t.empId}) dari Master Teknisi?`,
                                confirmLabel: 'Ya, Hapus Teknisi',
                                variant: 'danger',
                                currentState: state,
                                proposedState,
                                baseWeek: techNav.week,
                                baseYear: techNav.year,
                                focusBuildings: oldBuilding ? [oldBuilding] : undefined,
                                showRotationPreview: t.isActive !== false && t.placementMode === 'regular',
                                extraSummaryLines: [
                                  'Histori jadwal lama tetap tersimpan, namun teknisi tidak akan ikut jadwal berikutnya.',
                                  'Override rotasi manual dan penugasan khusus berulang teknisi ini akan ikut dibersihkan.',
                                ],
                                logCategory: 'master',
                                logAction: 'Hapus Teknisi',
                                logDetail: `${t.empId} · ${t.name}`,
                                successMessage: `Teknisi ${t.name} dihapus.`,
                              });
                            }}
                            className="rounded p-1.5 text-red-600 hover:bg-red-50"
                            title="Hapus"
                            aria-label="Hapus"
                          >
                            <Trash2 className="h-3.5 w-3.5 inline" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* 3. BUILDINGS & DEPARTMENTS TAB */}
      {subTab === 'dept' && (() => {
        const bldgWeekSch =
          state.history.find((h) => h.weekNumber === bldgNav.week && h.year === bldgNav.year) || null;
        const bldgWeekEff = bldgWeekSch ? getEffectiveAssignments(bldgWeekSch) : [];

        const deptWeekSch =
          state.history.find((h) => h.weekNumber === deptNav.week && h.year === deptNav.year) || null;
        const deptWeekEff = deptWeekSch ? getEffectiveAssignments(deptWeekSch) : [];

        return (
          <div className="space-y-6">
            <div>
              <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 mb-2">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">Pengaturan per Lokasi Gedung</h2>
                <WeekNavigator
                  week={bldgNav.week}
                  year={bldgNav.year}
                  onChange={setBldgNav}
                  dashboardWeek={dashboardWeek}
                  dashboardYear={dashboardYear}
                  availableYears={availableYears}
                  hasSavedSchedule={Boolean(bldgWeekSch)}
                />
              </div>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[680px] lg:min-w-0 border-collapse text-xs bg-white">
                  <thead>
                    <tr className="bg-slate-900 text-white">
                      <SortableTh label="Lokasi Gedung" col="building" sort={bldgSort} onSort={(c) => setBldgSort((s) => nextSort(s, c))} />
                      <SortableTh label="Prioritas Gedung" col="priority" sort={bldgSort} onSort={(c) => setBldgSort((s) => nextSort(s, c))} align="center" />
                      <SortableTh label="Aktif" col="active" sort={bldgSort} onSort={(c) => setBldgSort((s) => nextSort(s, c))} align="center" />
                      <SortableTh label="Gabung 1 Kolom" col="merge" sort={bldgSort} onSort={(c) => setBldgSort((s) => nextSort(s, c))} align="center" />
                      <SortableTh label="Teknisi/Shift" col="minTech" sort={bldgSort} onSort={(c) => setBldgSort((s) => nextSort(s, c))} align="center" />
                      <SortableTh label="Bagian Aktif" col="depts" sort={bldgSort} onSort={(c) => setBldgSort((s) => nextSort(s, c))} />
                      <SortableTh label={`Status W#${bldgNav.week}/${bldgNav.year}`} col="status" sort={bldgSort} onSort={(c) => setBldgSort((s) => nextSort(s, c))} />
                    </tr>
                  </thead>
                  <tbody>
                    {getBuildingGroups(state, false)
                      .map(({ building, depts }) => {
                        const fallbackTier: PriorityTier = depts.some((d) => d.priorityTier === 'critical')
                          ? 'critical'
                          : depts.some((d) => d.priorityTier === 'priority')
                            ? 'priority'
                            : 'normal';
                        const bs = state.buildingSettings[building] || {
                          isActive: true,
                          mergeSchedule: false,
                          minTech: 1,
                          maxTech: null,
                          priorityTier: fallbackTier,
                        };
                        const bPriority: PriorityTier =
                          bs.priorityTier === 'critical' || bs.priorityTier === 'priority' || bs.priorityTier === 'normal'
                            ? bs.priorityTier
                            : fallbackTier;
                        const deptIds = new Set(depts.map((d) => d.id));
                        const assignedTechs = bldgWeekSch
                          ? new Set(bldgWeekEff.filter((a) => a.buildingName === building || deptIds.has(a.deptId)).map((a) => a.techUid)).size
                          : 0;
                        const activeShiftsCount = bldgWeekSch
                          ? new Set(depts.flatMap((d) => bldgWeekSch.deptSelections[d.id] || [])).size
                          : 0;
                        const activeDeptText = depts.filter((d) => d.isActive !== false).map((d) => d.name).join(' · ') || '-';
                        return { building, depts, bs, bPriority, assignedTechs, activeShiftsCount, activeDeptText };
                      })
                      .sort((a, b) => {
                        if (!bldgSort.col) return 0;
                        const mul = bldgSort.dir === 'asc' ? 1 : -1;
                        switch (bldgSort.col) {
                          case 'building':
                            return mul * a.building.localeCompare(b.building);
                          case 'priority':
                            return mul * (priorityTierWeight(a.bPriority) - priorityTierWeight(b.bPriority));
                          case 'active':
                            return mul * (Number(a.bs.isActive !== false) - Number(b.bs.isActive !== false));
                          case 'merge':
                            return mul * (Number(a.bs.mergeSchedule) - Number(b.bs.mergeSchedule));
                          case 'minTech':
                            return mul * ((a.bs.minTech ?? 1) - (b.bs.minTech ?? 1));
                          case 'depts':
                            return mul * a.activeDeptText.localeCompare(b.activeDeptText);
                          case 'status':
                            return mul * (a.assignedTechs - b.assignedTechs || a.activeShiftsCount - b.activeShiftsCount);
                          default:
                            return 0;
                        }
                      })
                      .map(({ building, bs, bPriority, assignedTechs, activeShiftsCount, activeDeptText }) => {
                        return (
                          <tr key={building}>
                            <td className="border border-slate-200 px-3 py-2 font-bold text-blue-950">{building}</td>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <select
                                value={bPriority}
                                onChange={(e) => {
                                  const nextTier = e.target.value as PriorityTier;
                                  setPendingConfirm({
                                    title: 'Konfirmasi Ubah Prioritas Gedung',
                                    description: `Ubah prioritas gedung ${building} menjadi "${nextTier}"?`,
                                    confirmLabel: 'Ya, Ubah Prioritas',
                                    variant: 'warning',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      buildingSettings: {
                                        ...state.buildingSettings,
                                        [building]: { ...bs, priorityTier: nextTier },
                                      },
                                    },
                                    baseWeek: bldgNav.week,
                                    baseYear: bldgNav.year,
                                    focusBuildings: [building],
                                    showRotationPreview: true,
                                    logCategory: 'master',
                                    logAction: 'Ubah Prioritas Gedung',
                                    logDetail: `${building} → ${nextTier}`,
                                    successMessage: `Prioritas ${building} diperbarui.`,
                                  });
                                }}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800"
                              >
                                <option value="critical">Kritis</option>
                                <option value="priority">Prioritas</option>
                                <option value="normal">Reguler</option>
                              </select>
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={bs.isActive !== false}
                                onChange={(e) => {
                                  const nextAct = e.target.checked;
                                  setPendingConfirm({
                                    title: nextAct ? 'Konfirmasi Aktifkan Gedung' : 'Konfirmasi Nonaktifkan Gedung',
                                    description: `${nextAct ? 'Aktifkan' : 'Nonaktifkan'} gedung ${building}? Status aktif memengaruhi keikutsertaan gedung dalam rotasi dan penyusunan jadwal.`,
                                    confirmLabel: nextAct ? 'Ya, Aktifkan Gedung' : 'Ya, Nonaktifkan Gedung',
                                    variant: 'warning',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      buildingSettings: {
                                        ...state.buildingSettings,
                                        [building]: { ...bs, isActive: nextAct },
                                      },
                                    },
                                    baseWeek: bldgNav.week,
                                    baseYear: bldgNav.year,
                                    focusBuildings: [building],
                                    showRotationPreview: true,
                                    logCategory: 'master',
                                    logAction: nextAct ? 'Aktifkan Gedung' : 'Nonaktifkan Gedung',
                                    logDetail: building,
                                    successMessage: `Gedung ${building} ${nextAct ? 'diaktifkan' : 'dinonaktifkan'}.`,
                                  });
                                }}
                                className="h-4 w-4 accent-emerald-600"
                              />
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={bs.mergeSchedule}
                                onChange={(e) => {
                                  const nextMerge = e.target.checked;
                                  setPendingConfirm({
                                    title: 'Konfirmasi Ubah Gabung Jadwal Gedung',
                                    description: `Ubah mode tampilan gedung ${building} menjadi "${nextMerge ? 'Gabung 1 Kolom' : 'Pisah Per Bagian'}"?`,
                                    confirmLabel: 'Ya, Terapkan',
                                    variant: 'warning',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      buildingSettings: {
                                        ...state.buildingSettings,
                                        [building]: { ...bs, mergeSchedule: nextMerge },
                                      },
                                    },
                                    baseWeek: bldgNav.week,
                                    baseYear: bldgNav.year,
                                    focusBuildings: [building],
                                    showRotationPreview: true,
                                    logCategory: 'master',
                                    logAction: 'Ubah Gabung Jadwal Gedung',
                                    logDetail: `${building} (${nextMerge ? 'Gabung 1 Kolom' : 'Pisah Per Bagian'})`,
                                    successMessage: `Mode gabung jadwal ${building} diperbarui.`,
                                  });
                                }}
                                className="h-4 w-4 accent-blue-700"
                              />
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <input
                                type="number"
                                min={1}
                                placeholder="1"
                                value={bs.minTech === null ? '' : bs.minTech}
                                onChange={(e) => {
                                  const v = e.target.value === '' ? null : Math.max(1, parseInt(e.target.value, 10) || 1);
                                  setPendingConfirm({
                                    title: 'Konfirmasi Ubah Minimal Teknisi/Shift',
                                    description: `Ubah kuota minimal teknisi per shift di ${building} menjadi ${v ?? 'Default (1)'}? Perubahan ini dapat menambah atau mengurangi slot Shift 1/2/3 dalam lingkaran rotasi.`,
                                    confirmLabel: 'Ya, Ubah Kuota',
                                    variant: 'warning',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      buildingSettings: {
                                        ...state.buildingSettings,
                                        [building]: { ...bs, minTech: v, maxTech: null },
                                      },
                                    },
                                    baseWeek: bldgNav.week,
                                    baseYear: bldgNav.year,
                                    focusBuildings: [building],
                                    showRotationPreview: true,
                                    logCategory: 'master',
                                    logAction: 'Ubah Minimal Teknisi Gedung',
                                    logDetail: `${building} → ${v ?? 'Default'}`,
                                    successMessage: `Minimal teknisi/shift ${building} diperbarui.`,
                                  });
                                }}
                                className="w-16 rounded border border-slate-300 px-2 py-1 text-center font-mono-data"
                              />
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-slate-700">
                              {activeDeptText}
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-[11px] font-medium text-blue-950">
                              {!bldgWeekSch
                                ? 'Belum tersimpan'
                                : `${activeShiftsCount} shift aktif · ${assignedTechs} teknisi`}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3 mb-2">
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">Daftar Bagian Produksi &amp; Tingkat Prioritas</h2>
                  <p className="text-xs text-slate-500">
                    Tandai <strong>Independen Teknisi</strong> agar teknisi bagian tsb tidak merangkap ke bagian lain pada shift sama maupun lintas gedung (kecuali teknisi kurang).
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
                  <WeekNavigator
                    week={deptNav.week}
                    year={deptNav.year}
                    onChange={setDeptNav}
                    dashboardWeek={dashboardWeek}
                    dashboardYear={dashboardYear}
                    availableYears={availableYears}
                    hasSavedSchedule={Boolean(deptWeekSch)}
                  />
                  <button
                    type="button"
                    onClick={() => openDeptModal(null)}
                    className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Bagian
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[740px] lg:min-w-0 border-collapse text-xs bg-white">
                  <thead>
                    <tr className="bg-blue-950 text-white">
                      <SortableTh label="Aktif" col="active" sort={deptSort} onSort={(c) => setDeptSort((s) => nextSort(s, c))} align="center" className="w-14" />
                      <SortableTh label="Gedung" col="building" sort={deptSort} onSort={(c) => setDeptSort((s) => nextSort(s, c))} />
                      <SortableTh label="Bagian Produksi" col="name" sort={deptSort} onSort={(c) => setDeptSort((s) => nextSort(s, c))} />
                      <SortableTh label="Tingkat Prioritas" col="priority" sort={deptSort} onSort={(c) => setDeptSort((s) => nextSort(s, c))} />
                      <SortableTh label="Fix Non-Rotasi" col="fixed" sort={deptSort} onSort={(c) => setDeptSort((s) => nextSort(s, c))} align="center" />
                      <SortableTh label="Independen Teknisi" col="indep" sort={deptSort} onSort={(c) => setDeptSort((s) => nextSort(s, c))} align="center" />
                      <SortableTh label={`Status W#${deptNav.week}/${deptNav.year}`} col="status" sort={deptSort} onSort={(c) => setDeptSort((s) => nextSort(s, c))} />
                      <th className="border border-slate-700 px-3 py-2 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {getDepartmentsGroupedOrder(state, false)
                      .map((d) => {
                        const selShifts = deptWeekSch ? deptWeekSch.deptSelections[d.id] || [] : [];
                        const asgCount = deptWeekSch
                          ? new Set(deptWeekEff.filter((a) => a.deptId === d.id).map((a) => a.techUid)).size
                          : 0;
                        const shiftCodes = selShifts
                          .map((sid) => state.shifts.find((s) => s.id === sid)?.code || '?')
                          .join(', ');
                        const statusText = !deptWeekSch
                          ? 'Belum tersimpan'
                          : selShifts.length === 0 && asgCount === 0
                            ? 'Off / Kosong'
                            : `${shiftCodes || '-'} · ${asgCount} teknisi`;
                        return { d, asgCount, statusText };
                      })
                      .sort((a, b) => {
                        if (!deptSort.col) return 0;
                        const mul = deptSort.dir === 'asc' ? 1 : -1;
                        switch (deptSort.col) {
                          case 'active':
                            return mul * (Number(a.d.isActive !== false) - Number(b.d.isActive !== false));
                          case 'building':
                            return mul * a.d.building.localeCompare(b.d.building);
                          case 'name':
                            return mul * a.d.name.localeCompare(b.d.name);
                          case 'priority':
                            return mul * (priorityTierWeight(a.d.priorityTier) - priorityTierWeight(b.d.priorityTier));
                          case 'fixed':
                            return mul * (Number(Boolean(a.d.isFixedNoRotation)) - Number(Boolean(b.d.isFixedNoRotation)));
                          case 'indep':
                            return mul * (Number(Boolean(a.d.isIndependentTech)) - Number(Boolean(b.d.isIndependentTech)));
                          case 'status':
                            return mul * a.statusText.localeCompare(b.statusText);
                          default:
                            return 0;
                        }
                      })
                      .map(({ d, statusText }) => {
                        return (
                          <tr key={d.id} className={d.isActive ? '' : 'opacity-60 bg-slate-50'}>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={d.isActive !== false}
                                onChange={(e) => {
                                  const nextAct = e.target.checked;
                                  setPendingConfirm({
                                    title: nextAct ? 'Konfirmasi Aktifkan Bagian' : 'Konfirmasi Nonaktifkan Bagian',
                                    description: `${nextAct ? 'Aktifkan' : 'Nonaktifkan'} bagian produksi ${d.name} (${d.building})?`,
                                    confirmLabel: nextAct ? 'Ya, Aktifkan' : 'Ya, Nonaktifkan',
                                    variant: 'warning',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      departments: state.departments.map((x) =>
                                        x.id === d.id ? { ...x, isActive: nextAct } : x
                                      ),
                                    },
                                    baseWeek: deptNav.week,
                                    baseYear: deptNav.year,
                                    focusBuildings: [d.building],
                                    showRotationPreview: true,
                                    logCategory: 'master',
                                    logAction: nextAct ? 'Aktifkan Bagian' : 'Nonaktifkan Bagian',
                                    logDetail: `${d.building} · ${d.name}`,
                                    successMessage: `Bagian ${d.name} ${nextAct ? 'diaktifkan' : 'dinonaktifkan'}.`,
                                  });
                                }}
                                className="h-4 w-4 accent-emerald-600"
                              />
                            </td>
                            <td className="border border-slate-200 px-3 py-2 font-semibold">{d.building}</td>
                            <td className="border border-slate-200 px-3 py-2 font-bold text-blue-950">{d.name}</td>
                            <td className="border border-slate-200 px-3 py-2">
                              <select
                                value={d.priorityTier}
                                onChange={(e) => {
                                  const nextTier = e.target.value as PriorityTier;
                                  setPendingConfirm({
                                    title: 'Konfirmasi Ubah Prioritas Bagian',
                                    description: `Ubah prioritas bagian ${d.name} (${d.building}) menjadi "${nextTier}"?`,
                                    confirmLabel: 'Ya, Ubah Prioritas',
                                    variant: 'warning',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      departments: state.departments.map((x) =>
                                        x.id === d.id ? { ...x, priorityTier: nextTier } : x
                                      ),
                                    },
                                    baseWeek: deptNav.week,
                                    baseYear: deptNav.year,
                                    focusBuildings: [d.building],
                                    showRotationPreview: true,
                                    logCategory: 'master',
                                    logAction: 'Ubah Prioritas Bagian',
                                    logDetail: `${d.building} · ${d.name} → ${nextTier}`,
                                    successMessage: `Prioritas bagian ${d.name} diperbarui.`,
                                  });
                                }}
                                className={`rounded border px-2 py-1 text-xs font-semibold ${
                                  d.priorityTier === 'critical'
                                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                                    : d.priorityTier === 'priority'
                                    ? 'border-blue-300 bg-blue-50 text-blue-900'
                                    : 'border-slate-300 bg-white text-slate-700'
                                }`}
                              >
                                <option value="critical">Prioritas Kritis (Wajib Terisi)</option>
                                <option value="priority">Prioritas Tinggi</option>
                                <option value="normal">Reguler</option>
                              </select>
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={d.isFixedNoRotation}
                                onChange={(e) => {
                                  const nextFixed = e.target.checked;
                                  setPendingConfirm({
                                    title: 'Konfirmasi Ubah Fix Non-Rotasi',
                                    description: `Ubah status "Fix Non-Rotasi" pada bagian ${d.name} (${d.building}) menjadi ${nextFixed ? 'Ya' : 'Tidak'}?`,
                                    confirmLabel: 'Ya, Terapkan',
                                    variant: 'warning',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      departments: state.departments.map((x) =>
                                        x.id === d.id ? { ...x, isFixedNoRotation: nextFixed } : x
                                      ),
                                    },
                                    baseWeek: deptNav.week,
                                    baseYear: deptNav.year,
                                    focusBuildings: [d.building],
                                    showRotationPreview: true,
                                    logCategory: 'master',
                                    logAction: 'Ubah Fix Non-Rotasi Bagian',
                                    logDetail: `${d.building} · ${d.name} (${nextFixed ? 'Ya' : 'Tidak'})`,
                                    successMessage: `Status Fix Non-Rotasi ${d.name} diperbarui.`,
                                  });
                                }}
                                className="h-4 w-4 accent-violet-700"
                              />
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(d.isIndependentTech)}
                                  onChange={(e) => {
                                    const nextIndep = e.target.checked;
                                    setPendingConfirm({
                                      title: 'Konfirmasi Ubah Status Independen',
                                      description: `Ubah bagian ${d.name} (${d.building}) menjadi "${nextIndep ? 'Khusus (Non-Rangkap)' : 'Bisa Rangkap'}"? Ini memengaruhi jumlah slot Shift 1 di ${d.building}.`,
                                      confirmLabel: 'Ya, Terapkan',
                                      variant: 'warning',
                                      currentState: state,
                                      proposedState: {
                                        ...state,
                                        departments: state.departments.map((x) =>
                                          x.id === d.id ? { ...x, isIndependentTech: nextIndep } : x
                                        ),
                                      },
                                      baseWeek: deptNav.week,
                                      baseYear: deptNav.year,
                                      focusBuildings: [d.building],
                                      showRotationPreview: true,
                                      logCategory: 'master',
                                      logAction: 'Ubah Status Independen Bagian',
                                      logDetail: `${d.building} · ${d.name} (${nextIndep ? 'Khusus' : 'Bisa Rangkap'})`,
                                      successMessage: `Status independen bagian ${d.name} diperbarui.`,
                                    });
                                  }}
                                  className="h-4 w-4 accent-blue-700"
                                />
                                <span className="text-[11px] font-semibold text-slate-600">
                                  {d.isIndependentTech ? 'Khusus (Non-Rangkap)' : 'Bisa Rangkap'}
                                </span>
                              </label>
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-[11px] font-medium text-blue-950">
                              {statusText}
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openDeptModal(d)}
                                className="rounded border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-100 mr-1"
                                title="Edit"
                                aria-label="Edit"
                              >
                                <Pencil className="h-3.5 w-3.5 inline" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (getDeptTechPlacementsSorted(d.id, state).length > 0) {
                                    onNotify('Kosongkan dulu penempatan teknisi di bagian ini.', 'error');
                                    return;
                                  }
                                  setPendingConfirm({
                                    title: 'Konfirmasi Hapus Bagian Produksi',
                                    description: `Hapus permanen bagian produksi ${d.name} (${d.building})?`,
                                    confirmLabel: 'Ya, Hapus Bagian',
                                    variant: 'danger',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      departments: state.departments.filter((x) => x.id !== d.id),
                                    },
                                    baseWeek: deptNav.week,
                                    baseYear: deptNav.year,
                                    focusBuildings: [d.building],
                                    showRotationPreview: d.isActive !== false,
                                    logCategory: 'master',
                                    logAction: 'Hapus Bagian Produksi',
                                    logDetail: `${d.building} · ${d.name}`,
                                    successMessage: `Bagian ${d.name} dihapus.`,
                                  });
                                }}
                                className="rounded p-1.5 text-red-600 hover:bg-red-50"
                                title="Hapus"
                                aria-label="Hapus"
                              >
                                <Trash2 className="h-3.5 w-3.5 inline" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 4. SHIFTS & SPAN CONFIG */}
      {subTab === 'shift' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <h2 className="text-sm font-bold text-slate-900 mb-3">
              Rentang Hari &amp; Waktu Mulai/Selesai Mingguan (Default)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                <div className="font-bold text-blue-950">Batas Mulai Minggu</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={state.scheduleSpanConfig.startDayOffset}
                    onChange={(e) =>
                      saveWithLog(
                        {
                          ...state,
                          scheduleSpanConfig: {
                            ...state.scheduleSpanConfig,
                            startDayOffset: parseInt(e.target.value, 10),
                          },
                        },
                        'master',
                        'Ubah Hari Mulai Mingguan',
                        `Offset hari mulai → ${e.target.value}`
                      )
                    }
                    className="rounded border border-slate-300 px-2 py-1.5"
                  >
                    <option value={-1}>Minggu (H-1)</option>
                    <option value={0}>Senin</option>
                    <option value={1}>Selasa</option>
                    <option value={2}>Rabu</option>
                    <option value={3}>Kamis</option>
                    <option value={4}>Jumat</option>
                    <option value={5}>Sabtu</option>
                  </select>
                  <select
                    value={state.scheduleSpanConfig.startShiftId}
                    onChange={(e) => {
                      const sh = state.shifts.find((s) => s.id === e.target.value);
                      saveWithLog(
                        {
                          ...state,
                          scheduleSpanConfig: {
                            ...state.scheduleSpanConfig,
                            startShiftId: e.target.value,
                            startTime: sh ? sh.start : state.scheduleSpanConfig.startTime,
                          },
                        },
                        'master',
                        'Ubah Shift Mulai Mingguan',
                        sh ? sh.name : e.target.value
                      );
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5"
                  >
                    {state.shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={state.scheduleSpanConfig.startTime}
                    onChange={(e) =>
                      saveWithLog(
                        {
                          ...state,
                          scheduleSpanConfig: { ...state.scheduleSpanConfig, startTime: e.target.value },
                        },
                        'master',
                        'Ubah Jam Mulai Mingguan',
                        e.target.value
                      )
                    }
                    className="rounded border border-slate-300 px-2 py-1.5 font-mono-data"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                <div className="font-bold text-blue-950">Batas Selesai Minggu</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={state.scheduleSpanConfig.endDayOffset}
                    onChange={(e) =>
                      saveWithLog(
                        {
                          ...state,
                          scheduleSpanConfig: {
                            ...state.scheduleSpanConfig,
                            endDayOffset: parseInt(e.target.value, 10),
                          },
                        },
                        'master',
                        'Ubah Hari Selesai Mingguan',
                        `Offset hari selesai → ${e.target.value}`
                      )
                    }
                    className="rounded border border-slate-300 px-2 py-1.5"
                  >
                    <option value={0}>Senin</option>
                    <option value={1}>Selasa</option>
                    <option value={2}>Rabu</option>
                    <option value={3}>Kamis</option>
                    <option value={4}>Jumat</option>
                    <option value={5}>Sabtu</option>
                    <option value={6}>Minggu (H+6)</option>
                  </select>
                  <select
                    value={state.scheduleSpanConfig.endShiftId}
                    onChange={(e) => {
                      const sh = state.shifts.find((s) => s.id === e.target.value);
                      saveWithLog(
                        {
                          ...state,
                          scheduleSpanConfig: {
                            ...state.scheduleSpanConfig,
                            endShiftId: e.target.value,
                            endTime: sh ? sh.end : state.scheduleSpanConfig.endTime,
                          },
                        },
                        'master',
                        'Ubah Shift Selesai Mingguan',
                        sh ? sh.name : e.target.value
                      );
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5"
                  >
                    {state.shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={state.scheduleSpanConfig.endTime}
                    onChange={(e) =>
                      saveWithLog(
                        {
                          ...state,
                          scheduleSpanConfig: { ...state.scheduleSpanConfig, endTime: e.target.value },
                        },
                        'master',
                        'Ubah Jam Selesai Mingguan',
                        e.target.value
                      )
                    }
                    className="rounded border border-slate-300 px-2 py-1.5 font-mono-data"
                  />
                </div>
              </div>
            </div>
          </div>

          {(() => {
            const shiftWeekSch =
              state.history.find((h) => h.weekNumber === shiftNav.week && h.year === shiftNav.year) || null;
            const shiftWeekEff = shiftWeekSch ? getEffectiveAssignments(shiftWeekSch) : [];

            return (
              <div>
                <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-2 mb-2">
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">Daftar Jam Kerja Fix</h2>
                  <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
                    <WeekNavigator
                      week={shiftNav.week}
                      year={shiftNav.year}
                      onChange={setShiftNav}
                      dashboardWeek={dashboardWeek}
                      dashboardYear={dashboardYear}
                      availableYears={availableYears}
                      hasSavedSchedule={Boolean(shiftWeekSch)}
                    />
                    <button
                      type="button"
                      onClick={() => openShiftModal(null)}
                      className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Tambah Jam Kerja
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full min-w-[680px] lg:min-w-0 border-collapse text-xs bg-white">
                    <thead>
                      <tr className="bg-blue-950 text-white">
                        <th className="border border-slate-700 px-3 py-2 text-center w-14">Aktif</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Kode</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Grup</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Nama Jam Kerja</th>
                        <th className="border border-slate-700 px-3 py-2 text-center">Mulai</th>
                        <th className="border border-slate-700 px-3 py-2 text-center">Selesai</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Pemakaian W#{shiftNav.week}/{shiftNav.year}</th>
                        <th className="border border-slate-700 px-3 py-2 text-center">Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.shifts.map((s) => {
                        const deptCount = shiftWeekSch
                          ? Object.values(shiftWeekSch.deptSelections || {}).filter((arr) => (arr || []).includes(s.id)).length
                          : 0;
                        const techCount = shiftWeekSch
                          ? new Set(shiftWeekEff.filter((a) => a.shiftId === s.id).map((a) => a.techUid)).size
                          : 0;
                        return (
                          <tr key={s.id} className={s.isActive !== false ? '' : 'opacity-50'}>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={s.isActive !== false}
                                onChange={(e) => {
                                  const nextAct = e.target.checked;
                                  setPendingConfirm({
                                    title: nextAct ? 'Konfirmasi Aktifkan Jam Kerja' : 'Konfirmasi Nonaktifkan Jam Kerja',
                                    description: `${nextAct ? 'Aktifkan' : 'Nonaktifkan'} jam kerja ${s.code} · ${s.name} (${s.start}–${s.end})?`,
                                    confirmLabel: nextAct ? 'Ya, Aktifkan' : 'Ya, Nonaktifkan',
                                    variant: 'warning',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      shifts: state.shifts.map((x) => (x.id === s.id ? { ...x, isActive: nextAct } : x)),
                                    },
                                    baseWeek: shiftNav.week,
                                    baseYear: shiftNav.year,
                                    showRotationPreview: true,
                                    logCategory: 'master',
                                    logAction: nextAct ? 'Aktifkan Jam Kerja' : 'Nonaktifkan Jam Kerja',
                                    logDetail: `${s.code} · ${s.name}`,
                                    successMessage: `Jam kerja ${s.code} ${nextAct ? 'diaktifkan' : 'dinonaktifkan'}.`,
                                  });
                                }}
                                className="h-4 w-4 accent-emerald-600"
                              />
                            </td>
                            <td className="border border-slate-200 px-3 py-2 font-mono-data font-bold">{s.code}</td>
                            <td className="border border-slate-200 px-3 py-2">{s.shiftGroup}</td>
                            <td className="border border-slate-200 px-3 py-2 font-semibold">{s.name}</td>
                            <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-bold">{s.start}</td>
                            <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-bold">{s.end}</td>
                            <td className="border border-slate-200 px-3 py-2 text-[11px] font-medium text-blue-950">
                              {!shiftWeekSch
                                ? 'Belum tersimpan'
                                : deptCount === 0 && techCount === 0
                                ? 'Tidak dipakai'
                                : `${deptCount} bagian · ${techCount} teknisi`}
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openShiftModal(s)}
                                className="rounded border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-100 mr-1"
                                title="Edit"
                                aria-label="Edit"
                              >
                                <Pencil className="h-3.5 w-3.5 inline" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const remainingShifts = state.shifts.filter((x) => x.id !== s.id);
                                  const fallbackShift =
                                    remainingShifts.find((x) => x.isActive !== false) || remainingShifts[0];
                                  const nextSpanCfg = {
                                    ...state.scheduleSpanConfig,
                                    startShiftId:
                                      state.scheduleSpanConfig.startShiftId === s.id
                                        ? fallbackShift?.id || ''
                                        : state.scheduleSpanConfig.startShiftId,
                                    endShiftId:
                                      state.scheduleSpanConfig.endShiftId === s.id
                                        ? fallbackShift?.id || ''
                                        : state.scheduleSpanConfig.endShiftId,
                                  };
                                  const affectedFixed = state.technicians.filter((t) => t.fixedShiftId === s.id).length;
                                  const nextTechs = state.technicians.map((t) =>
                                    t.fixedShiftId === s.id ? { ...t, fixedShiftId: '' } : t
                                  );
                                  setPendingConfirm({
                                    title: 'Konfirmasi Hapus Jam Kerja',
                                    description: `Hapus permanen jam kerja ${s.code} · ${s.name} (${s.start}–${s.end})?`,
                                    confirmLabel: 'Ya, Hapus Jam Kerja',
                                    variant: 'danger',
                                    currentState: state,
                                    proposedState: {
                                      ...state,
                                      shifts: remainingShifts,
                                      technicians: nextTechs,
                                      scheduleSpanConfig: nextSpanCfg,
                                    },
                                    baseWeek: shiftNav.week,
                                    baseYear: shiftNav.year,
                                    showRotationPreview: deptCount > 0 || techCount > 0,
                                    extraSummaryLines: [
                                      'Histori jadwal yang menyimpan salinan jam khusus tetap aman, namun shift ini tidak tersedia lagi untuk jadwal baru.',
                                      ...(affectedFixed > 0
                                        ? [`${affectedFixed} teknisi Fix dengan shift ini akan dikosongkan pilihan shift tetapnya.`]
                                        : []),
                                    ],
                                    logCategory: 'master',
                                    logAction: 'Hapus Jam Kerja',
                                    logDetail: `${s.code} · ${s.name}`,
                                    successMessage: `Jam kerja ${s.code} dihapus.`,
                                  });
                                }}
                                className="rounded p-1.5 text-red-600 hover:bg-red-50"
                                title="Hapus"
                                aria-label="Hapus"
                              >
                                <Trash2 className="h-3.5 w-3.5 inline" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* 5. MASTER LEVEL & SKILLS TAB */}
      {subTab === 'skills' && (() => {
        const currentLevels = [...(state.techLevels || [])].sort(
          (a, b) => a.order - b.order || a.name.localeCompare(b.name, undefined, { numeric: true })
        );
        const mappedLower = new Set(currentLevels.map((l) => l.name.trim().toLowerCase()));
        const unmappedTechLevels = [
          ...new Set(
            state.technicians
              .map((t) => t.level.trim())
              .filter((lv) => lv && !mappedLower.has(lv.toLowerCase()))
          ),
        ];

        const saveReindexedLevels = (list: TechLevelDefinition[], nextTechs?: Technician[]) => {
          const normalized = list.map((item, idx) => ({ ...item, order: idx + 1 }));
          saveWithLog(
            {
              ...state,
              techLevels: normalized,
              ...(nextTechs ? { technicians: nextTechs } : {}),
            },
            'master',
            'Perbarui Master Level Teknisi',
            `${normalized.length} level terdaftar`
          );
        };

        const handleAddLevel = () => {
          const clean = newLevelName.trim();
          if (!clean) return;
          if (currentLevels.some((l) => l.name.trim().toLowerCase() === clean.toLowerCase())) {
            onNotify(`Level "${clean}" sudah ada di daftar.`, 'info');
            return;
          }
          saveReindexedLevels([
            ...currentLevels,
            {
              id: uid('lvl'),
              name: clean,
              order: currentLevels.length + 1,
              category: newLevelCat,
            },
          ]);
          setNewLevelName('');
          onNotify(`Level "${clean}" ditambahkan ke Master Level.`, 'success');
        };

        const handleMoveLevel = (idx: number, delta: -1 | 1) => {
          const targetIdx = idx + delta;
          if (targetIdx < 0 || targetIdx >= currentLevels.length) return;
          const copy = [...currentLevels];
          const [moved] = copy.splice(idx, 1);
          copy.splice(targetIdx, 0, moved);
          saveReindexedLevels(copy);
        };

        const handleRenameLevel = (item: TechLevelDefinition, rawNewName: string) => {
          const nextName = rawNewName.trim();
          if (!nextName || nextName === item.name) return;
          if (
            currentLevels.some(
              (l) => l.id !== item.id && l.name.trim().toLowerCase() === nextName.toLowerCase()
            )
          ) {
            onNotify(`Nama level "${nextName}" sudah dipakai baris lain.`, 'error');
            return;
          }
          const oldLower = item.name.trim().toLowerCase();
          const updatedTechs = state.technicians.map((t) =>
            t.level.trim().toLowerCase() === oldLower ? { ...t, level: nextName } : t
          );
          const updatedLevels = currentLevels.map((l) =>
            l.id === item.id ? { ...l, name: nextName } : l
          );
          saveReindexedLevels(updatedLevels, updatedTechs);
          onNotify(`Level "${item.name}" diubah menjadi "${nextName}" & disinkronkan ke data teknisi.`, 'success');
        };

        return (
          <div className="space-y-8">
            {/* Section A: Master Level Teknisi & Mapping Analisa */}
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">
                    Master Level Teknisi &amp; Mapping Analisa
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Sesuaikan daftar level (misal Level 1/2/3, Kepala, Petugas), urutan tingkatannya pada tabel analisa, dan perannya dalam deteksi risiko komposisi tim.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    saveReindexedLevels(DEFAULT_TECH_LEVELS.map((d) => ({ ...d })));
                    onNotify('Daftar Master Level dikembalikan ke bawaan (Lead, Senior, Middle, Junior).', 'info');
                  }}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Level Bawaan
                </button>
              </div>

              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={state.enableLevelRiskCheck !== false}
                  onChange={(e) =>
                    saveWithLog(
                      { ...state, enableLevelRiskCheck: e.target.checked },
                      'master',
                      'Ubah Peringatan Risiko Level',
                      e.target.checked ? 'Diaktifkan' : 'Dinonaktifkan'
                    )
                  }
                  className="mt-0.5 h-4 w-4 accent-blue-700 shrink-0"
                />
                <span>
                  <strong className="text-slate-900">
                    Aktifkan peringatan risiko komposisi level pada Analisa Jadwal
                  </strong>{' '}
                  — memberi tanda perhatian apabila suatu gedung di shift utama hanya diisi oleh kategori{' '}
                  <strong>Dasar / Pemula</strong> tanpa pendamping (<strong>Senior / Menengah</strong> atau{' '}
                  <strong>Leader</strong>).
                </span>
              </label>

              {unmappedTechLevels.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                  <div>
                    <strong>Level belum terdaftar ({unmappedTechLevels.length}):</strong>{' '}
                    <span className="font-mono-data">{unmappedTechLevels.join(', ')}</span> — dipakai di data teknisi namun belum dipetakan di sini.
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const extras: TechLevelDefinition[] = unmappedTechLevels.map((nm, i) => ({
                        id: uid('lvl'),
                        name: nm,
                        order: currentLevels.length + i + 1,
                        category: inferTechLevelCategory(nm),
                      }));
                      saveReindexedLevels([...currentLevels, ...extras]);
                      onNotify('Semua level teknisi berhasil didaftarkan ke Master Level.', 'success');
                    }}
                    className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 whitespace-nowrap shrink-0"
                  >
                    Daftarkan Otomatis
                  </button>
                </div>
              )}

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[660px] lg:min-w-0 border-collapse text-xs bg-white">
                  <thead>
                    <tr className="bg-blue-950 text-white">
                      <th className="border border-slate-700 px-3 py-2 text-center w-24">Urutan</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Nama Level (Tampil di Form &amp; Analisa)</th>
                      <th className="border border-slate-700 px-3 py-2 text-left w-72">Kategori Mapping Analisa</th>
                      <th className="border border-slate-700 px-3 py-2 text-center w-28">Teknisi</th>
                      <th className="border border-slate-700 px-3 py-2 text-center w-20">Hapus</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentLevels.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                          Belum ada level terdaftar. Tambahkan level pada formulir di bawah ini.
                        </td>
                      </tr>
                    ) : (
                      currentLevels.map((lv, idx) => {
                        const usedCount = state.technicians.filter(
                          (t) => t.level.trim().toLowerCase() === lv.name.trim().toLowerCase()
                        ).length;
                        return (
                          <tr key={lv.id} className="hover:bg-slate-50">
                            <td className="border border-slate-200 px-2.5 py-2 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <span className="font-mono-data tabular-nums font-bold text-slate-500 w-5 text-right">
                                  {idx + 1}.
                                </span>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => handleMoveLevel(idx, -1)}
                                  className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                                  title="Naikkan urutan"
                                  aria-label="Naikkan urutan"
                                >
                                  <ArrowUp className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === currentLevels.length - 1}
                                  onClick={() => handleMoveLevel(idx, 1)}
                                  className="rounded border border-slate-300 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                                  title="Turunkan urutan"
                                  aria-label="Turunkan urutan"
                                >
                                  <ArrowDown className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                            <td className="border border-slate-200 px-3 py-2">
                              <input
                                type="text"
                                key={`${lv.id}-${lv.name}`}
                                defaultValue={lv.name}
                                onBlur={(e) => handleRenameLevel(lv, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    (e.target as HTMLInputElement).blur();
                                  }
                                }}
                                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                                title="Ubah nama lalu Enter/klik luar untuk menyimpan dan menyinkronkan teknisi"
                              />
                            </td>
                            <td className="border border-slate-200 px-3 py-2">
                              <select
                                value={lv.category}
                                onChange={(e) => {
                                  const cat = e.target.value as TechLevelCategory;
                                  saveReindexedLevels(
                                    currentLevels.map((x) => (x.id === lv.id ? { ...x, category: cat } : x))
                                  );
                                }}
                                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                              >
                                <option value="senior">Senior / Kepala (Bisa Mendampingi)</option>
                                <option value="middle">Menengah / Mandiri (Cukup Mandiri)</option>
                                <option value="entry">Dasar / Pemula (Butuh Pendamping)</option>
                                <option value="neutral">Netral (Abaikan dari Cek Risiko Level)</option>
                              </select>
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center font-mono-data tabular-nums font-bold text-slate-700">
                              {usedCount} org
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  const nextLevels = currentLevels
                                    .filter((x) => x.id !== lv.id)
                                    .map((x, idx) => ({ ...x, order: idx + 1 }));
                                  setPendingConfirm({
                                    title: 'Konfirmasi Hapus Level Teknisi',
                                    description: `Hapus level "${lv.name}" dari Master Level?`,
                                    confirmLabel: 'Ya, Hapus Level',
                                    variant: 'danger',
                                    currentState: state,
                                    proposedState: { ...state, techLevels: nextLevels },
                                    baseWeek: techNav.week,
                                    baseYear: techNav.year,
                                    showRotationPreview: false,
                                    extraSummaryLines:
                                      usedCount > 0
                                        ? [`Saat ini masih dipakai oleh ${usedCount} teknisi (label level pada profil mereka tidak akan terhapus).`]
                                        : undefined,
                                    logCategory: 'master',
                                    logAction: 'Hapus Level Teknisi',
                                    logDetail: lv.name,
                                    successMessage: `Level "${lv.name}" dihapus dari daftar Master Level.`,
                                  });
                                }}
                                className="rounded p-1.5 text-red-600 hover:bg-red-50"
                                title="Hapus"
                                aria-label="Hapus"
                              >
                                <Trash2 className="h-3.5 w-3.5 inline" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Add new level row */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <input
                  type="text"
                  value={newLevelName}
                  onChange={(e) => setNewLevelName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddLevel();
                    }
                  }}
                  placeholder="Tambah level baru (misal: Kepala, Level 3, Petugas)..."
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <select
                  value={newLevelCat}
                  onChange={(e) => setNewLevelCat(e.target.value as TechLevelCategory)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium"
                >
                  <option value="senior">Senior / Kepala (Pendamping)</option>
                  <option value="middle">Menengah / Mandiri</option>
                  <option value="entry">Dasar / Pemula (Butuh Pendamping)</option>
                  <option value="neutral">Netral (Abaikan Cek Risiko)</option>
                </select>
                <button
                  type="button"
                  onClick={handleAddLevel}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tambah Level
                </button>
              </div>
            </div>

            {/* Section B: Master Kategori & Keterampilan */}
            <div className="space-y-4 border-t border-slate-200 pt-6">
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">Master Kategori &amp; Keterampilan Teknisi</h2>
                <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                  <input
                    type="text"
                    value={newSkillCat}
                    onChange={(e) => setNewSkillCat(e.target.value)}
                    placeholder="Nama kategori baru..."
                    className="w-full sm:w-auto rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cl = newSkillCat.trim();
                      if (!cl || state.skillCategories[cl]) return;
                      saveWithLog(
                        { ...state, skillCategories: { ...state.skillCategories, [cl]: [] } },
                        'master',
                        'Tambah Kategori Skill',
                        cl
                      );
                      setNewSkillCat('');
                    }}
                    className="w-full sm:w-auto rounded-lg bg-blue-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap"
                  >
                    + Tambah Kategori
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {skillCategories.map((cat) => (
                  <div key={cat} className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <span className="font-bold text-sm text-blue-950">{cat}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const removedSkills = new Set(state.skillCategories[cat] || []);
                          const next = { ...state.skillCategories };
                          delete next[cat];
                          const fallbackSpec = Object.keys(next)[0] || '';
                          const nextTechs = state.technicians.map((t) => ({
                            ...t,
                            specialty: t.specialty === cat ? fallbackSpec : t.specialty,
                            skills: (t.skills || []).filter((item) => !removedSkills.has(item)),
                          }));
                          setPendingConfirm({
                            title: 'Konfirmasi Hapus Kategori Skill',
                            description: `Hapus kategori skill "${cat}" beserta seluruh item keterampilan di dalamnya?`,
                            confirmLabel: 'Ya, Hapus Kategori',
                            variant: 'danger',
                            currentState: state,
                            proposedState: { ...state, skillCategories: next, technicians: nextTechs },
                            baseWeek: techNav.week,
                            baseYear: techNav.year,
                            showRotationPreview: false,
                            extraSummaryLines: [
                              'Skill terkait pada profil teknisi ikut dibersihkan agar tidak menyisakan referensi usang.',
                            ],
                            logCategory: 'master',
                            logAction: 'Hapus Kategori Skill',
                            logDetail: cat,
                            successMessage: `Kategori skill "${cat}" dihapus.`,
                          });
                        }}
                        className="rounded p-1 text-red-600 hover:bg-red-50"
                        title="Hapus"
                        aria-label="Hapus"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(state.skillCategories[cat] || []).map((sk) => (
                        <span
                          key={sk}
                          className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                        >
                          {sk}
                          <button
                            type="button"
                            onClick={() =>
                              setPendingConfirm({
                                title: 'Konfirmasi Hapus Item Keterampilan',
                                description: `Hapus item keterampilan "${sk}" dari kategori "${cat}"?`,
                                confirmLabel: 'Ya, Hapus',
                                variant: 'danger',
                                currentState: state,
                                proposedState: {
                                  ...state,
                                  skillCategories: {
                                    ...state.skillCategories,
                                    [cat]: state.skillCategories[cat].filter((x) => x !== sk),
                                  },
                                  technicians: state.technicians.map((t) => ({
                                    ...t,
                                    skills: (t.skills || []).filter((item) => item !== sk),
                                  })),
                                },
                                baseWeek: techNav.week,
                                baseYear: techNav.year,
                                showRotationPreview: false,
                                logCategory: 'master',
                                logAction: 'Hapus Item Keterampilan',
                                logDetail: `${cat}: ${sk}`,
                                successMessage: `Item keterampilan "${sk}" dihapus.`,
                              })
                            }
                            className="text-red-600 font-bold ml-1"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                    <input
                      type="text"
                      placeholder="Tambah skill lalu Enter..."
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const v = (e.target as HTMLInputElement).value.trim();
                          if (!v) return;
                          if (!state.skillCategories[cat].includes(v)) {
                            saveWithLog(
                              {
                                ...state,
                                skillCategories: {
                                  ...state.skillCategories,
                                  [cat]: [...state.skillCategories[cat], v],
                                },
                              },
                              'master',
                              'Tambah Item Keterampilan',
                              `${cat}: ${v}`
                            );
                          }
                          (e.target as HTMLInputElement).value = '';
                        }
                      }}
                      className="mt-auto rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: TECH */}
      <Modal
        open={techModalOpen}
        onClose={() => setTechModalOpen(false)}
        title={editTech ? 'Edit Teknisi' : 'Tambah Teknisi'}
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setTechModalOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold">
              Batal
            </button>
            <button type="button" onClick={handleSaveTech} className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white">
              Simpan
            </button>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">ID</label>
              <input type="text" value={tEmpId} onChange={(e) => setTEmpId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-data" />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-600 mb-1">Nama</label>
              <input type="text" value={tName} onChange={(e) => setTName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Peran</label>
              <select value={tRole} onChange={(e) => setTRole(e.target.value as TechRole)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5">
                <option value="technician">Teknisi</option>
                <option value="leader">Leader (Atur Tim)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Level</label>
              <select
                value={
                  tLevelCustomMode
                    ? '__custom__'
                    : masterLevelsSorted.find(
                        (lv) => lv.name.trim().toLowerCase() === tLevel.trim().toLowerCase()
                      )?.name || '__custom__'
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__custom__') {
                    setTLevelCustomMode(true);
                    setTLevel('');
                  } else {
                    setTLevelCustomMode(false);
                    setTLevel(val);
                  }
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
              >
                {masterLevelsSorted.map((lv) => (
                  <option key={lv.id} value={lv.name}>
                    {lv.name}
                  </option>
                ))}
                <option value="__custom__">+ Tulis Level Baru...</option>
              </select>
              {(tLevelCustomMode ||
                !masterLevelsSorted.some(
                  (lv) => lv.name.trim().toLowerCase() === tLevel.trim().toLowerCase()
                )) && (
                <input
                  type="text"
                  value={tLevel}
                  onChange={(e) => setTLevel(e.target.value)}
                  placeholder="Nama level baru..."
                  className="mt-1.5 w-full rounded-lg border border-blue-300 bg-blue-50/40 px-2.5 py-1.5 text-xs"
                />
              )}
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Gedung Utama</label>
              <select value={tHomeBldg} onChange={(e) => setTHomeBldg(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5">
                <option value="ALL">Semua Gedung</option>
                {buildings.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Mode Penempatan</label>
              <select value={tMode} onChange={(e) => setTMode(e.target.value as PlacementMode)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5">
                <option value="regular">Reguler (Rotasi per Bagian)</option>
                <option value="flexible">Flexible (Standby / Leader / Konfirmasi)</option>
                <option value="fixed">Fix (Tetap Non-Rotasi)</option>
              </select>
            </div>
            <div className="flex items-end">
              <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-1.5 cursor-pointer">
                <input type="checkbox" checked={tActive} onChange={(e) => setTActive(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
                <span className="font-semibold">Status Aktif Dijadwalkan</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              {tMode === 'regular' && (
                <div>
                  <label className="block font-semibold text-slate-600 mb-1.5">Penempatan Bagian &amp; Prioritas</label>
                  <div className="grid grid-cols-1 gap-2 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3">
                    {getBuildingGroups(state, false).map((g) => {
                      const isHome = tHomeBldg === 'ALL' || g.building === tHomeBldg;
                      return (
                        <div key={g.building} className="rounded border border-slate-200 bg-white p-2.5">
                          <div className="font-bold text-blue-950 mb-1.5">
                            {g.building} ({isHome ? 'Utama' : 'Lintas Gedung'})
                          </div>
                          {g.depts.map((d) => {
                            const found = tPlacements.find((p) => p.deptId === d.id);
                            return (
                              <div key={d.id} className="flex items-center justify-between py-1">
                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(found)}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setTPlacements([
                                          ...tPlacements,
                                          { deptId: d.id, priority: isHome ? 1 : 3, order: tPlacements.length + 1 },
                                        ]);
                                      } else {
                                        setTPlacements(tPlacements.filter((x) => x.deptId !== d.id));
                                      }
                                    }}
                                  />
                                  <span>{d.name}</span>
                                </label>
                                {found && isHome && (
                                  <select
                                    value={found.priority}
                                    onChange={(e) =>
                                      setTPlacements(
                                        tPlacements.map((x) =>
                                          x.deptId === d.id
                                            ? { ...x, priority: parseInt(e.target.value, 10) as 1 | 2 | 3 }
                                            : x
                                        )
                                      )
                                    }
                                    className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px]"
                                  >
                                    <option value={1}>P1</option>
                                    <option value={2}>P2</option>
                                    <option value={3}>P3</option>
                                  </select>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {tMode === 'flexible' && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-blue-950">
                  <strong>Mode Flexible / Leader:</strong> Tidak dikunci pada rotasi satu gedung saja. Direkomendasikan otomatis saat terjadi kekosongan atau kebutuhan pengganti lintas gedung.
                </div>
              )}

              {tMode === 'fixed' && (
                <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 space-y-2">
                  <div>
                    <label className="block font-semibold mb-1">Bagian Fix</label>
                    <select value={tFixedDept} onChange={(e) => setTFixedDept(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5">
                      {getDepartmentsGroupedOrder(state, false).map((d) => (
                        <option key={d.id} value={d.id}>{d.building} — {d.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Shift Fix</label>
                    <select value={tFixedShift} onChange={(e) => setTFixedShift(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5">
                      <option value="">Ikuti Jam Kerja Bagian (Otomatis)</option>
                      {state.shifts.map((s) => (
                        <option key={s.id} value={s.id}>{formatCompactShiftLabel(s)}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-600 mb-1">Spesialisasi &amp; Keterampilan</label>
              <select value={tSpec} onChange={(e) => setTSpec(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 mb-2">
                {skillCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 mb-2">
                {[...new Set([...(state.skillCategories[tSpec] || []), ...tSkills])].map((sk) => {
                  const sel = tSkills.includes(sk);
                  return (
                    <button
                      key={sk}
                      type="button"
                      onClick={() =>
                        setTSkills(sel ? tSkills.filter((x) => x !== sk) : [...tSkills, sk])
                      }
                      className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                        sel ? 'border-blue-700 bg-blue-800 text-white' : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      {sel ? '✓ ' : '+ '}
                      {sk}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customSkillInput}
                  onChange={(e) => setCustomSkillInput(e.target.value)}
                  placeholder="Tambah skill baru..."
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <button
                  type="button"
                  onClick={() => {
                    const v = customSkillInput.trim();
                    if (!v) return;
                    if (!tSkills.includes(v)) setTSkills([...tSkills, v]);
                    setCustomSkillInput('');
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold"
                >
                  +
                </button>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {/* MODAL: DEPT */}
      <Modal
        open={deptModalOpen}
        onClose={() => setDeptModalOpen(false)}
        title={editDept ? 'Edit Bagian Produksi' : 'Tambah Bagian Produksi'}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setDeptModalOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold">Batal</button>
            <button type="button" onClick={handleSaveDept} className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white">Simpan</button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Lokasi Gedung</label>
            <input type="text" value={dBldg} onChange={(e) => setDBldg(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Nama Bagian</label>
            <input type="text" value={dName} onChange={(e) => setDName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Keterangan</label>
            <input type="text" value={dDesc} onChange={(e) => setDDesc(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Tingkat Prioritas</label>
            <select value={dTier} onChange={(e) => setDTier(e.target.value as PriorityTier)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5">
              <option value="critical">Prioritas Kritis (Wajib Selalu Terisi)</option>
              <option value="priority">Prioritas Tinggi</option>
              <option value="normal">Reguler</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={dActive} onChange={(e) => setDActive(e.target.checked)} />
              <span>Aktif</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={dFixed} onChange={(e) => setDFixed(e.target.checked)} />
              <span>Fix Non-Rotasi</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={dIndependent} onChange={(e) => setDIndependent(e.target.checked)} />
              <span>Independen Teknisi (Tidak Merangkap)</span>
            </label>
          </div>
          {dIndependent && (
            <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-900">
              Teknisi yang bertugas di bagian ini difokuskan hanya pada bagian ini (tidak boleh merangkap bagian lain pada shift yang sama maupun lintas gedung, kecuali kondisi darurat kekurangan teknisi).
            </p>
          )}
        </div>
      </Modal>

      {/* MODAL: SHIFT */}
      <Modal
        open={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
        title={editShift ? 'Edit Jam Kerja' : 'Tambah Jam Kerja'}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setShiftModalOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold">Batal</button>
            <button type="button" onClick={handleSaveShift} className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white">Simpan</button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Kode</label>
            <input type="text" value={sCode} onChange={(e) => setSCode(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-data" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Grup Shift</label>
            <input type="text" value={sGroup} onChange={(e) => setSGroup(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div className="col-span-2">
            <label className="block font-semibold text-slate-600 mb-1">Nama Jam Kerja</label>
            <input type="text" value={sName} onChange={(e) => setSName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Mulai</label>
            <input type="time" value={sStart} onChange={(e) => setSStart(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Selesai</label>
            <input type="time" value={sEnd} onChange={(e) => setSEnd(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div className="col-span-2">
            <label className="block font-semibold text-slate-600 mb-1">Warna Label</label>
            <input type="color" value={sColor} onChange={(e) => setSColor(e.target.value)} className="h-9 w-full rounded-lg border border-slate-300 p-1" />
          </div>
        </div>
      </Modal>

      {/* MODAL: MANUAL ROTATION EDITOR */}
      <Modal
        open={rotModalOpen}
        onClose={() => setRotModalOpen(false)}
        title={`Edit Urutan Rotasi Manual — W#${rotNav.week}/${rotNav.year}`}
        size="lg"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleResetManualRotation}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset ke Urutan Otomatis
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setRotModalOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!rotEditRows.length}
                onClick={handleSaveManualRotation}
                className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-40"
              >
                Simpan Perubahan Rotasi
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-2">
              <label className="font-semibold text-slate-600">Pilih Gedung:</label>
              <select
                value={rotEditBuilding}
                onChange={(e) => {
                  const bn = e.target.value;
                  const { rows, initialScope } = buildManualRowsForBuilding(bn);
                  setRotEditBuilding(bn);
                  setRotEditScope(initialScope);
                  setRotEditRows(rows);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-900"
              >
                {buildings.map((bn) => (
                  <option key={bn} value={bn}>
                    {bn}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-[11px] font-medium text-slate-600">
              {state.history.some((h) => h.weekNumber === rotNav.week && h.year === rotNav.year)
                ? `Mengedit jadwal tersimpan W#${rotNav.week}/${rotNav.year}`
                : `Menyiapkan urutan awal sebelum jadwal W#${rotNav.week}/${rotNav.year} dibuat di Dashboard`}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition-colors ${
                rotEditScope === 'this_week'
                  ? 'border-blue-500 bg-blue-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="rotScope"
                checked={rotEditScope === 'this_week'}
                onChange={() => setRotEditScope('this_week')}
                className="mt-0.5 accent-blue-800"
              />
              <div>
                <div className="font-bold text-slate-900">Khusus Minggu Ini (W#{rotNav.week}/{rotNav.year})</div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Hanya mengubah penempatan pada minggu ini. Minggu berikutnya otomatis melanjutkan rotasi normal sebelum perubahan.
                </div>
              </div>
            </label>

            <label
              className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition-colors ${
                rotEditScope === 'future'
                  ? 'border-emerald-600 bg-emerald-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="rotScope"
                checked={rotEditScope === 'future'}
                onChange={() => setRotEditScope('future')}
                className="mt-0.5 accent-emerald-700"
              />
              <div>
                <div className="font-bold text-slate-900">Terapkan untuk Kedepannya</div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Urutan baru ini dijadikan acuan resmi sehingga penyusunan jadwal otomatis minggu-minggu berikutnya langsung berputar dari urutan ini.
                </div>
              </div>
            </label>
          </div>

          {rotEditRows.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-slate-500">
              Tidak ada teknisi reguler aktif yang berotasi pada {rotEditBuilding} untuk minggu ini.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-xs bg-white">
                <thead>
                  <tr className="bg-slate-900 text-white">
                    <th className="border border-slate-700 px-3 py-2 text-center w-12">No</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Posisi Rotasi</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Slot Lapangan</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Teknisi Bertugas</th>
                    <th className="border border-slate-700 px-3 py-2 text-center w-24">Geser</th>
                  </tr>
                </thead>
                <tbody>
                  {rotEditRows.map((row, idx) => {
                    const techOptions = rotEditRows
                      .map((r) => state.technicians.find((t) => t.uid === r.origTechUid))
                      .filter((t): t is Technician => Boolean(t));

                    return (
                      <tr key={row.slotKey} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}>
                        <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-bold text-slate-600">
                          {idx + 1}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-bold text-blue-950 whitespace-nowrap">
                          {row.slotLabel}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 text-[11px] text-slate-600">
                          {row.physicalInfo}
                        </td>
                        <td className="border border-slate-200 px-3 py-2">
                          <select
                            value={row.selectedTechUid}
                            onChange={(e) => handleSelectTechInRotRow(idx, e.target.value)}
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-900"
                          >
                            {techOptions.map((t) => (
                              <option key={t.uid} value={t.uid}>
                                {t.empId} — {t.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveTechInRotRows(idx, -1)}
                            className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-bold mr-1 hover:bg-slate-100 disabled:opacity-30"
                            title="Naikkan ke slot di atas"
                          >
                            ▲
                          </button>
                          <button
                            type="button"
                            disabled={idx === rotEditRows.length - 1}
                            onClick={() => handleMoveTechInRotRows(idx, 1)}
                            className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-bold hover:bg-slate-100 disabled:opacity-30"
                            title="Turunkan ke slot di bawah"
                          >
                            ▼
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>

      {/* MODAL: SWAP TECH MODE & PLACEMENT */}
      <Modal
        open={swapTechModalOpen}
        onClose={() => setSwapTechModalOpen(false)}
        title="Tukar Mode & Penempatan Antar Teknisi"
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setSwapTechModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={!swapTechAUid || !swapTechBUid || swapTechAUid === swapTechBUid}
              onClick={handleConfirmSwapTechPlacement}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-40"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Tukar Mode &amp; Penempatan
            </button>
          </>
        }
      >
        {(() => {
          const tA = state.technicians.find((t) => t.uid === swapTechAUid) || null;
          const tB = state.technicians.find((t) => t.uid === swapTechBUid) || null;
          const infoA = tA ? describeTechPlacementLines(tA) : null;
          const infoB = tB ? describeTechPlacementLines(tB) : null;

          return (
            <div className="space-y-4 text-xs">
              <p className="text-slate-600">
                Menukar konfigurasi <strong>Mode Penempatan</strong> (Reguler / Flexible / Fix),{' '}
                <strong>Bagian Produksi &amp; Prioritas</strong>, serta <strong>Gedung Utama</strong> antara dua teknisi tanpa mengubah ID, nama, level, maupun skill masing-masing.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Teknisi Pertama</label>
                  <select
                    value={swapTechAUid}
                    onChange={(e) => {
                      const nextA = e.target.value;
                      setSwapTechAUid(nextA);
                      if (nextA === swapTechBUid) {
                        const alt = state.technicians.find((t) => t.uid !== nextA)?.uid || '';
                        setSwapTechBUid(alt);
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900"
                  >
                    {state.technicians.map((t) => (
                      <option key={t.uid} value={t.uid}>
                        {t.empId} — {t.name} ({t.placementMode === 'flexible' ? 'Flexible' : t.placementMode === 'fixed' ? 'Fix' : 'Reguler'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Teknisi Kedua (Pasangan Tukar)</label>
                  <select
                    value={swapTechBUid}
                    onChange={(e) => setSwapTechBUid(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-900"
                  >
                    {state.technicians
                      .filter((t) => t.uid !== swapTechAUid)
                      .map((t) => (
                        <option key={t.uid} value={t.uid}>
                          {t.empId} — {t.name} ({t.placementMode === 'flexible' ? 'Flexible' : t.placementMode === 'fixed' ? 'Fix' : 'Reguler'})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={swapIncludeHomeBuilding}
                  onChange={(e) => setSwapIncludeHomeBuilding(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-blue-700 shrink-0"
                />
                <span className="text-slate-700">
                  <strong className="text-slate-900">Ikut tukar Gedung Utama</strong> — disarankan aktif agar status bagian utama (P1–P3) dan status Lintas Gedung tetap sesuai dengan penempatan barunya.
                </span>
              </label>

              {tA && tB && infoA && infoB && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="border-b border-slate-100 pb-2">
                      <div className="font-bold text-slate-900 text-sm">{tA.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono-data">
                        {tA.empId} · {tA.level} · {tA.specialty}
                      </div>
                    </div>
                    <div className="space-y-1 text-[11px]">
                      <div className="font-semibold text-slate-500">Saat Ini:</div>
                      <div className="text-slate-700">
                        {infoA.modeLabel} · {infoA.homeLabel}
                      </div>
                      <div className="text-slate-500">{infoA.details.join('; ')}</div>
                    </div>
                    <div className="rounded-md border border-blue-200 bg-blue-50/70 p-2.5 space-y-1 text-[11px]">
                      <div className="font-bold text-blue-900">Menjadi Setelah Ditukar:</div>
                      <div className="font-semibold text-slate-900">
                        {infoB.modeLabel} · {swapIncludeHomeBuilding ? infoB.homeLabel : infoA.homeLabel}
                      </div>
                      <ul className="list-disc pl-4 text-slate-700 space-y-0.5">
                        {infoB.details.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="border-b border-slate-100 pb-2">
                      <div className="font-bold text-slate-900 text-sm">{tB.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono-data">
                        {tB.empId} · {tB.level} · {tB.specialty}
                      </div>
                    </div>
                    <div className="space-y-1 text-[11px]">
                      <div className="font-semibold text-slate-500">Saat Ini:</div>
                      <div className="text-slate-700">
                        {infoB.modeLabel} · {infoB.homeLabel}
                      </div>
                      <div className="text-slate-500">{infoB.details.join('; ')}</div>
                    </div>
                    <div className="rounded-md border border-blue-200 bg-blue-50/70 p-2.5 space-y-1 text-[11px]">
                      <div className="font-bold text-blue-900">Menjadi Setelah Ditukar:</div>
                      <div className="font-semibold text-slate-900">
                        {infoA.modeLabel} · {swapIncludeHomeBuilding ? infoA.homeLabel : infoB.homeLabel}
                      </div>
                      <ul className="list-disc pl-4 text-slate-700 space-y-0.5">
                        {infoA.details.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </Modal>

      <RotationDiagramModal
        open={rotDiagramOpen}
        onClose={() => setRotDiagramOpen(false)}
        state={state}
        initialWeek={rotNav.week}
        initialYear={rotNav.year}
        dashboardWeek={dashboardWeek}
        dashboardYear={dashboardYear}
        onExportPng={(w, y) => {
          onLogActivity?.(
            'ekspor',
            'Export Skema Rotasi (PNG)',
            `Skema putaran rotasi W#${w}/${y} disimpan sebagai gambar PNG.`
          );
          onNotify(`Skema rotasi W#${w}/${y} disimpan sebagai gambar PNG.`, 'success');
        }}
      />

      <TechActivationRotationModal
        open={Boolean(pendingRotAction)}
        action={pendingRotAction}
        state={state}
        dashboardWeek={dashboardWeek}
        dashboardYear={dashboardYear}
        onCancel={() => setPendingRotAction(null)}
        onConfirm={(nextState, logAction, logDetail, notifyMsg) => {
          saveWithLog(nextState, 'master', logAction, logDetail);
          setPendingRotAction(null);
          onNotify(notifyMsg, 'success');
        }}
      />

      <RotationChangeConfirmModal
        open={Boolean(pendingConfirm)}
        action={pendingConfirm}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={(act) => {
          saveWithLog(act.proposedState, act.logCategory, act.logAction, act.logDetail);
          setPendingConfirm(null);
          onNotify(act.successMessage, 'success');
        }}
      />
    </div>
  );
};
