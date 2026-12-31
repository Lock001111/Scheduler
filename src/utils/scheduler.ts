import type {
  AppState,
  Department,
  EffectiveAssignment,
  ManualRotationSlotEntry,
  PriorityTier,
  ScheduleAssignment,
  ScheduleRecord,
  ShiftDefinition,
  SpecialAssignment,
  Technician,
  VacantSlotInfo,
} from '../types/schedule';
import { getActualWeekInfo, getWeekDiff, parseTimeMins, stepWeekPair, uid } from './dates';

export function makeStableKey(
  deptId: string,
  shiftId: string | null | undefined,
  techUid: string,
  manualLabel?: string
): string {
  return `${deptId}::${shiftId || manualLabel || 'manual'}::${techUid}`;
}

export function getSlotNote(schedule: ScheduleRecord, asg: Pick<ScheduleAssignment, 'slotId' | 'stableKey'>): string {
  if (!schedule.manualNotes) return '';
  return schedule.manualNotes[asg.stableKey] || schedule.manualNotes[asg.slotId] || '';
}

export function formatAutoCustomShiftNote(shift: ShiftDefinition): string {
  return `[b][bg=#fecaca]${shift.start} - ${shift.end}[/bg][/b]`;
}

const AUTO_CUSTOM_NOTE_RE = /^\[b\]\[bg=#fecaca\]\d{1,2}[:.]\d{2}\s*-\s*\d{1,2}[:.]\d{2}\[\/bg\]\[\/b\]$/i;

/**
 * Automatically writes a bold #fecaca-highlighted shift time note into manualNotes
 * strictly once per stableKey for assignments placed on active weekly custom shifts.
 * If an untouched auto-generated note differs from the edited custom shift time, updates it automatically.
 * Does not affect other technicians/departments (even within the same building).
 */
export function applyAutoCustomShiftNotes(
  rec: ScheduleRecord,
  previousAutoKeys?: string[]
): { schedule: ScheduleRecord; addedCount: number } {
  const prevKeys = Array.isArray(previousAutoKeys)
    ? previousAutoKeys
    : Array.isArray(rec.autoCustomShiftNoteKeys)
      ? rec.autoCustomShiftNoteKeys
      : [];

  if (!rec.useCustomShifts || !Array.isArray(rec.customShifts) || rec.customShifts.length === 0) {
    return {
      schedule: prevKeys.length > 0 ? { ...rec, autoCustomShiftNoteKeys: prevKeys } : rec,
      addedCount: 0,
    };
  }

  const customShiftMap = new Map<string, ShiftDefinition>();
  rec.customShifts.forEach((sh) => {
    if (sh && sh.id && sh.isActive !== false && sh.start && sh.end) {
      customShiftMap.set(sh.id, sh);
    }
  });
  if (customShiftMap.size === 0) {
    return {
      schedule: prevKeys.length > 0 ? { ...rec, autoCustomShiftNoteKeys: prevKeys } : rec,
      addedCount: 0,
    };
  }

  const handledKeys = new Set<string>(prevKeys);
  const nextManualNotes: Record<string, string> = { ...(rec.manualNotes || {}) };
  let addedCount = 0;
  let updatedCount = 0;

  const eff = getEffectiveAssignments(rec);
  eff.forEach((a) => {
    if (!a.shiftId) return;
    const csh = customShiftMap.get(a.shiftId);
    if (!csh) return;
    const deptShifts = rec.deptSelections?.[a.deptId] || [];
    if (!a.isSpecial && deptShifts.length > 0 && !deptShifts.includes(a.shiftId)) return;

    const targetNote = formatAutoCustomShiftNote(csh);
    const existing = (nextManualNotes[a.stableKey] || nextManualNotes[a.slotId] || '').trim();

    if (handledKeys.has(a.stableKey)) {
      if (existing && AUTO_CUSTOM_NOTE_RE.test(existing) && existing !== targetNote) {
        nextManualNotes[a.stableKey] = targetNote;
        updatedCount += 1;
      }
      return;
    }

    handledKeys.add(a.stableKey);
    if (!existing) {
      nextManualNotes[a.stableKey] = targetNote;
      addedCount += 1;
    } else if (AUTO_CUSTOM_NOTE_RE.test(existing) && existing !== targetNote) {
      nextManualNotes[a.stableKey] = targetNote;
      updatedCount += 1;
    }
  });

  if (addedCount === 0 && updatedCount === 0 && handledKeys.size === prevKeys.length) {
    return {
      schedule: prevKeys.length > 0 ? { ...rec, autoCustomShiftNoteKeys: prevKeys } : rec,
      addedCount: 0,
    };
  }

  return {
    schedule: {
      ...rec,
      manualNotes: nextManualNotes,
      autoCustomShiftNoteKeys: [...handledKeys],
    },
    addedCount,
  };
}

export function isMainShiftGroup(lbl: string): boolean {
  return /^shift\s*\d+/i.test(String(lbl || '').trim());
}

export function isShift1Obj(sh?: ShiftDefinition | null): boolean {
  return Boolean(sh && /^(?:shift\s*1\b|s1\b)/i.test((sh.shiftGroup || sh.name || sh.code || '').trim()));
}
export function isShift2Obj(sh?: ShiftDefinition | null): boolean {
  return Boolean(sh && /^(?:shift\s*2\b|s2\b)/i.test((sh.shiftGroup || sh.name || sh.code || '').trim()));
}
export function isShift3Obj(sh?: ShiftDefinition | null): boolean {
  return Boolean(sh && /^(?:shift\s*3\b|s3\b)/i.test((sh.shiftGroup || sh.name || sh.code || '').trim()));
}
export function isNonShiftObj(sh?: ShiftDefinition | null): boolean {
  return Boolean(sh && /^(?:non[-\s]?shift\b|ns\b)/i.test((sh.shiftGroup || sh.name || sh.code || '').trim()));
}
export function isSameWorkingShift(shA?: ShiftDefinition | null, shB?: ShiftDefinition | null): boolean {
  if (!shA || !shB) return false;
  return shA.id === shB.id;
}

export function formatLogicalSlotLabel(
  logical?: 'shift1' | 'shift2' | 'shift3' | 'nonshift' | string,
  rank?: number,
  total?: number
): string {
  if (!logical) return '-';
  const base =
    logical === 'shift3'
      ? 'Shift 3'
      : logical === 'shift2'
      ? 'Shift 2'
      : logical === 'shift1'
      ? 'Shift 1'
      : logical === 'nonshift'
      ? 'Non-Shift'
      : logical;
  if (total && total > 1 && rank && rank >= 1) {
    return `${base} (${rank})`;
  }
  return base;
}

export function priorityTierWeight(tier?: PriorityTier): number {
  if (tier === 'critical') return 3;
  if (tier === 'priority') return 2;
  return 1;
}

export function getBuildingPriorityWeight(bn: string, sr: AppState): number {
  const bs = sr.buildingSettings?.[bn];
  if (bs?.priorityTier) return priorityTierWeight(bs.priorityTier);
  const depts = sr.departments.filter((d) => d.building === bn && isDeptActive(d, sr));
  if (depts.some((d) => d.priorityTier === 'critical')) return 3;
  if (depts.some((d) => d.priorityTier === 'priority')) return 2;
  return 1;
}

export function isDeptActive(d: Department | undefined, sr: AppState): boolean {
  if (!d || d.isActive === false) return false;
  const bs = sr.buildingSettings?.[d.building];
  return bs ? bs.isActive !== false : true;
}

export function isBuildingMerged(bn: string, sr: AppState): boolean {
  return Boolean(sr.buildingSettings?.[bn]?.mergeSchedule);
}

export function isScheduleBuildingMerged(sch: ScheduleRecord, bn: string, sr: AppState): boolean {
  if (sch.mergedBuildings && bn in sch.mergedBuildings) {
    return Boolean(sch.mergedBuildings[bn]);
  }
  return isBuildingMerged(bn, sr);
}

export function getDeptMinMax(dept: Department, sr: AppState): { min: number; max: number } {
  const bs = sr.buildingSettings?.[dept.building] || { minTech: 1, maxTech: null };
  return {
    min: bs.minTech === null || bs.minTech === undefined ? 1 : Math.max(0, bs.minTech),
    max: Infinity,
  };
}

export function getBuildingMinMax(bn: string, sr: AppState): { min: number; max: number } {
  const bs = sr.buildingSettings?.[bn] || { minTech: 1, maxTech: null };
  return {
    min: bs.minTech === null || bs.minTech === undefined ? 1 : Math.max(0, bs.minTech),
    max: Infinity,
  };
}

export function getShiftGroupKey(sh?: ShiftDefinition | null): string {
  if (!sh) return '';
  if (sh.shiftGroup && sh.shiftGroup.trim()) return sh.shiftGroup.trim().toLowerCase();
  const m = (sh.name || '').match(/^(shift\s*\d+|non[-\s]?shift)/i);
  return m ? m[1].toLowerCase().replace(/\s+/g, ' ') : (sh.name || '').split('(')[0].trim().toLowerCase();
}

export function formatCompactShiftLabel(sh?: ShiftDefinition | null): string {
  if (!sh) return 'Shift (-)';
  let base = sh.shiftGroup ? sh.shiftGroup.trim() : '';
  if (!base) {
    const m = (sh.name || '').match(/^(Shift\s*\d+|Non[-\s]?Shift)/i);
    base = m ? m[1] : (sh.name || '').split('(')[0].trim();
  }
  return `${base} (${sh.start} - ${sh.end})`;
}

export interface ShiftMeta {
  key: string;
  label: string;
  groupName: string;
  start: string;
  end: string;
  color: string;
}

export function getScheduleShiftPool(
  schedule: Pick<ScheduleRecord, 'useCustomShifts' | 'customShifts'> | null | undefined,
  sr: Pick<AppState, 'shifts'>
): ShiftDefinition[] {
  const base = sr.shifts || [];
  if (Array.isArray(schedule?.customShifts) && schedule.customShifts.length > 0) {
    const seen = new Set(base.map((s) => s.id));
    const extras = schedule.customShifts.filter((s) => !seen.has(s.id));
    return [...base, ...extras];
  }
  return base;
}

export function findShiftForSchedule(
  shiftId: string | null | undefined,
  schedule: Pick<ScheduleRecord, 'useCustomShifts' | 'customShifts'> | null | undefined,
  sr: Pick<AppState, 'shifts'>
): ShiftDefinition | undefined {
  if (!shiftId) return undefined;
  if (Array.isArray(schedule?.customShifts)) {
    const custom = schedule.customShifts.find((s) => s.id === shiftId);
    if (custom) return custom;
  }
  return sr.shifts.find((s) => s.id === shiftId);
}

export function getAssignmentShiftMeta(
  asg: ScheduleAssignment,
  sr: Pick<AppState, 'shifts'>,
  schedule?: Pick<ScheduleRecord, 'useCustomShifts' | 'customShifts'> | null
): ShiftMeta {
  if (asg.shiftId) {
    const sh = findShiftForSchedule(asg.shiftId, schedule, sr);
    if (sh) {
      return {
        key: 'sh:' + sh.id,
        label: formatCompactShiftLabel(sh),
        groupName: sh.shiftGroup || sh.name,
        start: sh.start,
        end: sh.end,
        color: sh.color || '#2563eb',
      };
    }
  }
  const lbl = asg.manualShiftLabel || 'Tugas Khusus';
  const st = asg.manualStart || '00:00';
  const en = asg.manualEnd || '00:00';
  return {
    key: `manual:${lbl}|${st}|${en}`,
    label: `${lbl} (${st} - ${en})`,
    groupName: lbl,
    start: st,
    end: en,
    color: '#0f766e',
  };
}

export function sortShiftMetasByScheduleStart<T extends { groupName: string; label: string; start: string }>(
  metas: T[],
  startTime: string
): T[] {
  const sm = parseTimeMins(startTime || '00:00');
  return [...metas].sort((a, b) => {
    const am = isMainShiftGroup(a.groupName || a.label) ? 0 : 1;
    const bm = isMainShiftGroup(b.groupName || b.label) ? 0 : 1;
    if (am !== bm) return am - bm;
    const ra = (parseTimeMins(a.start) - sm + 1440) % 1440;
    const rb = (parseTimeMins(b.start) - sm + 1440) % 1440;
    return ra !== rb ? ra - rb : a.start.localeCompare(b.start);
  });
}

export function sortShiftIdsByScheduleStart(
  ids: string[],
  startTime: string,
  sr: Pick<AppState, 'shifts'>,
  schedule?: Pick<ScheduleRecord, 'useCustomShifts' | 'customShifts'> | null
): string[] {
  const ms = ids
    .map((id) => {
      const s = findShiftForSchedule(id, schedule, sr);
      return s ? { id, groupName: s.shiftGroup || s.name, start: s.start, label: s.name } : null;
    })
    .filter((x): x is { id: string; groupName: string; start: string; label: string } => Boolean(x));
  return sortShiftMetasByScheduleStart(ms, startTime).map((m) => m.id);
}

export function getDepartmentsGroupedOrder(sr: AppState, activeOnly = false): Department[] {
  return [...sr.departments]
    .filter((d) => !activeOnly || isDeptActive(d, sr))
    .sort((a, b) => {
      const bA = (a.building || '').toLowerCase();
      const bB = (b.building || '').toLowerCase();
      if (bA !== bB) return bA.localeCompare(bB);
      return (a.order || 999) - (b.order || 999);
    });
}

export function getBuildingGroups(sr: AppState, activeOnly = false): { building: string; depts: Department[] }[] {
  const groups: { building: string; depts: Department[] }[] = [];
  getDepartmentsGroupedOrder(sr, activeOnly).forEach((d) => {
    const bn = d.building || 'Tanpa Gedung';
    let grp = groups.find((i) => i.building === bn);
    if (!grp) {
      grp = { building: bn, depts: [] };
      groups.push(grp);
    }
    grp.depts.push(d);
  });
  return groups;
}

export interface DeptPlacementItem {
  tech: Technician;
  placement: { deptId: string; priority: 1 | 2 | 3; order: number };
  isCrossBuilding: boolean;
  isFixed: boolean;
  effectivePriority: number;
  order: number;
}

export function getDeptTechPlacementsSorted(
  deptId: string,
  sr: AppState,
  activeOnly = false,
  excludeUids?: Set<string>
): DeptPlacementItem[] {
  const dept = sr.departments.find((d) => d.id === deptId);
  if (!dept) return [];
  const list: DeptPlacementItem[] = [];
  sr.technicians.forEach((t) => {
    if (activeOnly && t.isActive === false) return;
    if (excludeUids && excludeUids.has(t.uid)) return;
    if (t.placementMode === 'flexible') return;
    if (t.placementMode === 'fixed') {
      if (t.fixedDeptId === deptId) {
        list.push({
          tech: t,
          placement: { deptId, priority: 1, order: 0 },
          isCrossBuilding: false,
          isFixed: true,
          effectivePriority: 0,
          order: 0,
        });
      }
      return;
    }
    const p = (t.placements || []).find((pl) => pl.deptId === deptId);
    if (!p) return;
    const isCross = Boolean(t.homeBuilding && t.homeBuilding !== 'ALL' && dept.building && t.homeBuilding !== dept.building);
    const isRegularDept = dept.priorityTier !== 'critical';
    // Regular/Non-Critical depts prioritize: P1 -> P2 -> Lintas Gedung -> P3
    // Critical depts prioritize: P1 -> P2 -> P3 -> Lintas Gedung
    const effectivePriority = isRegularDept
      ? isCross
        ? 25 + (p.priority || 3)
        : (p.priority || 2) * 10
      : isCross
        ? 100 + (p.priority || 3)
        : (p.priority || 2) * 10;
    list.push({
      tech: t,
      placement: p,
      isCrossBuilding: isCross,
      isFixed: false,
      effectivePriority,
      order: p.order || 999,
    });
  });

  return list.sort((a, b) => {
    if (a.effectivePriority !== b.effectivePriority) return a.effectivePriority - b.effectivePriority;
    if (a.isCrossBuilding !== b.isCrossBuilding) return a.isCrossBuilding ? 1 : -1;
    if (a.order !== b.order) return a.order - b.order;
    return a.tech.empId.localeCompare(b.tech.empId);
  });
}

export function getEffectiveAssignments(schedule: ScheduleRecord | null | undefined): EffectiveAssignment[] {
  if (!schedule) return [];
  const list: EffectiveAssignment[] = schedule.baseAssignments.map((i) => ({
    ...i,
    swappedFromDeptId: null,
    swappedTakenFromUid: null,
    swapNote: '',
  }));

  (schedule.swaps || []).forEach((sw) => {
    const pts = Array.isArray(sw.participants) && sw.participants.length >= 2 ? sw.participants : [];
    if (pts.length < 2) return;
    const slotGroups = pts.map((u) =>
      list.reduce<number[]>((acc, item, idx) => (item.techUid === u ? [...acc, idx] : acc), [])
    );
    if (slotGroups.some((g) => g.length === 0)) return;
    const origDepts = slotGroups.map((g) => list[g[0]].deptId);
    for (let i = 0; i < pts.length; i++) {
      const ni = (i + 1) % pts.length;
      const incomingTechUid = pts[i];
      const replacedTechUid = pts[ni];
      slotGroups[ni].forEach((slotIdx) => {
        list[slotIdx].techUid = incomingTechUid;
        list[slotIdx].swappedTakenFromUid = replacedTechUid;
        list[slotIdx].swappedFromDeptId = origDepts[i];
        list[slotIdx].swapNote = sw.note || '';
      });
    }
  });
  return list;
}

export function computeRestHoursBetweenShifts(prevEnd?: string, nextStart?: string): number | null {
  if (!prevEnd || !nextStart) return null;
  const pe = parseTimeMins(prevEnd);
  const ns = parseTimeMins(nextStart);
  // Across week boundary: Shift 3 ends morning (~07:00) on end day, Shift 1 starts morning (~07:00) next cycle.
  // In a continuous weekly schedule, if prev shift was overnight (end < start, e.g. 22:30 -> 07:00) and next starts ~07:00,
  // gap on transition day is (nextStart - prevEnd) mod 1440; if negative or < 8h it flags quick turnaround.
  let diffMins = ns - pe;
  if (diffMins < 0) diffMins += 1440;
  return Math.round((diffMins / 60) * 10) / 10;
}

export function findPreviousSchedule(sr: AppState, weekNumber: number, year: number): ScheduleRecord | null {
  const prevPair = stepWeekPair(weekNumber, year, -1);
  const exact = sr.history.find((h) => h.weekNumber === prevPair.week && h.year === prevPair.year);
  if (exact) return exact;
  const older = [...sr.history]
    .filter((h) => h.year < year || (h.year === year && h.weekNumber < weekNumber))
    .sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber);
  return older[0] || null;
}

export function getActiveRecurringSpecialsForWeek(sr: AppState, week: number, year: number): SpecialAssignment[] {
  const activeTechs = new Set(sr.technicians.filter((t) => t.isActive !== false).map((t) => t.uid));
  return (sr.recurringSpecials || [])
    .filter((sa) => {
      if (!activeTechs.has(sa.techUid)) return false;
      const diff = getWeekDiff(sa.startWeek, sa.startYear, week, year);
      return diff >= 0 && diff < (sa.durationWeeks || 1);
    })
    .map((sa) => ({
      ...JSON.parse(JSON.stringify(sa)),
      id: uid('sa'),
      slotId: uid('slot'),
    }));
}

interface BuildScheduleParams {
  id?: string;
  weekNumber: number;
  year: number;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  isCustomPeriod?: boolean;
  customPeriodNote?: string;
  deptSelections: Record<string, string[]>;
  useCustomShifts?: boolean;
  customShifts?: ShiftDefinition[];
  specialAssignments?: SpecialAssignment[];
  swaps?: ScheduleRecord['swaps'];
  generalNote?: string;
  generalNoteColumns?: string[];
  generalNotePosition?: 'bottom' | 'right';
  manualNotes?: Record<string, string>;
  autoCustomShiftNoteKeys?: string[];
}

/**
 * Optimal Scheduler Engine:
 * 1. Separates Leave/Cuti from Special Duty (leave techs don't appear in active working slots).
 * 2. Places Fixed techs & Fixed departments, deducting from remaining Min/Max capacity.
 * 3. Resolves Special/Leave replacements INCLUDING working "auto" replacement matched by priority, building & skill.
 * 4. Stateful Rotation Continuity: reads each technician's actual shift from W-1 (cross-year safe) and advances/reverses
 *    1 step cleanly instead of broken modulo-by-weekNumber.
 * 5. Prioritizes Critical ("Wajib Terisi Apapun Kondisinya") & Priority departments first, matches technicians by P1->P2->P3,
 *    applies targeted multi-dept coverage (rangkap) when technicians are limited, and uses cross-building fallback for unmet Min slots.
 */
export function buildScheduleRecord(rawStateRef: AppState, params: BuildScheduleParams): ScheduleRecord {
  const customShiftsClean: ShiftDefinition[] =
    params.useCustomShifts && Array.isArray(params.customShifts)
      ? (JSON.parse(JSON.stringify(params.customShifts)) as ShiftDefinition[])
      : [];
  const customShiftIdSet = new Set<string>(customShiftsClean.map((s) => s.id));
  const stateRef: AppState = customShiftsClean.length
    ? { ...rawStateRef, shifts: [...rawStateRef.shifts, ...customShiftsClean] }
    : rawStateRef;
  const wk = Math.max(1, parseInt(String(params.weekNumber), 10) || 1);
  const year = params.year || getActualWeekInfo().year;
  const rotDir = stateRef.rotationDirection || 'forward';
  const specials: SpecialAssignment[] = Array.isArray(params.specialAssignments)
    ? JSON.parse(JSON.stringify(params.specialAssignments))
    : [];
  const warnings: string[] = [];

  const deptsSorted = [...stateRef.departments]
    .filter((d) => isDeptActive(d, stateRef))
    .sort((a, b) => {
      const bA = (a.building || '').toLowerCase();
      const bB = (b.building || '').toLowerCase();
      if (bA !== bB) return bA.localeCompare(bB);
      const pw = priorityTierWeight(b.priorityTier) - priorityTierWeight(a.priorityTier);
      if (pw !== 0) return pw;
      return (a.order || 999) - (b.order || 999);
    });

  const activeDepts: Department[] = [];
  const activeShiftsMap: Record<string, string[]> = {};
  const mergedBuildingsSnapshot: Record<string, boolean> = {};

  deptsSorted.forEach((d) => {
    const sids = sortShiftIdsByScheduleStart(
      (params.deptSelections[d.id] || []).filter((sid) => stateRef.shifts.some((s) => s.id === sid)),
      params.startTime || '22:30',
      stateRef
    );
    if (sids.length > 0) {
      activeDepts.push(d);
      activeShiftsMap[d.id] = sids;
      mergedBuildingsSnapshot[d.building] = isBuildingMerged(d.building, stateRef);
    }
  });

  const baseAssignments: ScheduleAssignment[] = [];
  const usedUids = new Set<string>(specials.map((sa) => sa.techUid));

  const countInDeptShift = (dId: string, shId: string) =>
    baseAssignments.filter((a) => a.deptId === dId && a.shiftId === shId).length;

  const getRemainingMaxForDeptShift = (dept: Department, shId: string) => {
    const mm = getDeptMinMax(dept, stateRef);
    if (mm.max === Infinity) return Infinity;
    return Math.max(0, mm.max - countInDeptShift(dept.id, shId));
  };

  // Previous schedule lookup for stateful continuity & shift-transition checking
  const prevSchedule = findPreviousSchedule(stateRef, wk, year);
  const prevEff = getEffectiveAssignments(prevSchedule);
  const prevTechShiftMap = new Map<string, ShiftDefinition>();
  const prevTechLogicalMap = new Map<string, 'shift1' | 'shift2' | 'shift3' | 'nonshift'>();
  const prevTechLogicalRankMap = new Map<string, { logical: 'shift1' | 'shift2' | 'shift3' | 'nonshift'; rank: number; total: number }>();
  const prevTechDeptMap = new Map<string, string[]>();
  const scheduleCanonicalRotation: NonNullable<ScheduleRecord['canonicalRotation']> = {};

  const inferLogicalGroup = (sh?: ShiftDefinition | null): 'shift1' | 'shift2' | 'shift3' | 'nonshift' | undefined => {
    if (!sh) return undefined;
    if (isShift3Obj(sh)) return 'shift3';
    if (isShift2Obj(sh)) return 'shift2';
    if (isShift1Obj(sh)) return 'shift1';
    if (isNonShiftObj(sh)) return 'nonshift';
    return undefined;
  };

  prevEff.forEach((a) => {
    const arr = prevTechDeptMap.get(a.techUid) || [];
    if (!arr.includes(a.deptId)) arr.push(a.deptId);
    prevTechDeptMap.set(a.techUid, arr);

    const canonical = prevSchedule?.canonicalRotation?.[a.techUid];
    if (canonical && !prevTechLogicalMap.has(a.techUid)) {
      prevTechLogicalMap.set(a.techUid, canonical.logicalShiftGroup);
      prevTechLogicalRankMap.set(a.techUid, {
        logical: canonical.logicalShiftGroup,
        rank: canonical.logicalSlotRank || 1,
        total: canonical.logicalSlotTotal || 1,
      });
    } else if (a.logicalShiftGroup && !prevTechLogicalMap.has(a.techUid)) {
      prevTechLogicalMap.set(a.techUid, a.logicalShiftGroup);
      prevTechLogicalRankMap.set(a.techUid, {
        logical: a.logicalShiftGroup,
        rank: a.logicalSlotRank || 1,
        total: a.logicalSlotTotal || 1,
      });
    }

    if (!a.shiftId || prevTechShiftMap.has(a.techUid)) return;
    const sh = findShiftForSchedule(a.shiftId, prevSchedule, stateRef);
    if (sh) {
      prevTechShiftMap.set(a.techUid, sh);
      if (!prevTechLogicalMap.has(a.techUid)) {
        const inferred = inferLogicalGroup(sh);
        if (inferred) {
          prevTechLogicalMap.set(a.techUid, inferred);
          prevTechLogicalRankMap.set(a.techUid, { logical: inferred, rank: 1, total: 1 });
        }
      }
    }
  });

  const getNextShiftForTech = (techUid: string, cycleShifts: string[]): string | null => {
    const prevSh = prevTechShiftMap.get(techUid);
    if (!prevSh) return null;
    const prevIdx = cycleShifts.indexOf(prevSh.id);
    if (prevIdx !== -1) {
      return cycleShifts[(prevIdx + 1) % cycleShifts.length];
    }
    const prevGroup = getShiftGroupKey(prevSh);
    const sameGroupIdx = cycleShifts.findIndex((sid) => {
      const sh = stateRef.shifts.find((s) => s.id === sid);
      return sh && getShiftGroupKey(sh) === prevGroup;
    });
    if (sameGroupIdx !== -1) {
      return cycleShifts[(sameGroupIdx + 1) % cycleShifts.length];
    }
    return null;
  };

  const pushAssignment = (asg: Omit<ScheduleAssignment, 'slotId' | 'stableKey'> & { slotId?: string }) => {
    const stableKey = makeStableKey(asg.deptId, asg.shiftId, asg.techUid, asg.manualShiftLabel);
    const nextSh = asg.shiftId ? stateRef.shifts.find((s) => s.id === asg.shiftId) : null;
    const prevSh = prevTechShiftMap.get(asg.techUid);
    let shortRestWarning: string | undefined;
    if (prevSh && nextSh && isShift3Obj(prevSh) && isShift1Obj(nextSh)) {
      const restH = computeRestHoursBetweenShifts(prevSh.end, nextSh.start);
      if (restH !== null && restH < 8) {
        shortRestWarning = `Istirahat singkat ${restH}j (${prevSh.code} → ${nextSh.code})`;
      }
    }
    baseAssignments.push({
      ...asg,
      slotId: asg.slotId || uid('slot'),
      stableKey,
      shortRestWarning,
    });
  };

  const fixedNonIndepByBgGroup = new Map<string, number>();
  const fixedCoveredIndepDeptShifts = new Set<string>();
  const recordFixedQuota = (dept: Department | undefined, chosenShift: string) => {
    if (!dept) return;
    const shObj = stateRef.shifts.find((s) => s.id === chosenShift);
    const grp = inferLogicalGroup(shObj);
    if (!grp) return;
    if (dept.isIndependentTech) {
      fixedCoveredIndepDeptShifts.add(`${dept.id}::${grp}`);
    } else {
      const k = `${dept.building}::${grp}`;
      fixedNonIndepByBgGroup.set(k, (fixedNonIndepByBgGroup.get(k) || 0) + 1);
    }
  };

  // A. Fixed Technicians
  stateRef.technicians
    .filter((t) => t.isActive !== false && t.placementMode === 'fixed' && !usedUids.has(t.uid))
    .forEach((t) => {
      const sids = activeShiftsMap[t.fixedDeptId];
      if (!sids || !sids.length) return;
      const chosenShift = t.fixedShiftId && sids.includes(t.fixedShiftId) ? t.fixedShiftId : sids[0];
      usedUids.add(t.uid);
      const chosenShObj = stateRef.shifts.find((s) => s.id === chosenShift);
      recordFixedQuota(stateRef.departments.find((d) => d.id === t.fixedDeptId), chosenShift);
      pushAssignment({
        deptId: t.fixedDeptId,
        shiftId: chosenShift,
        techUid: t.uid,
        isFixed: true,
        isCrossBuilding: false,
        logicalShiftGroup: inferLogicalGroup(chosenShObj),
      });
    });

  // B. Fixed Departments (Non-Rotation)
  activeDepts
    .filter((d) => d.isFixedNoRotation)
    .forEach((dept) => {
      const sids = activeShiftsMap[dept.id];
      const cands = getDeptTechPlacementsSorted(dept.id, stateRef, true, usedUids).filter((c) => !c.isCrossBuilding);
      cands.forEach((item, idx) => {
        const shId = sids[idx % sids.length];
        if (getRemainingMaxForDeptShift(dept, shId) <= 0) return;
        usedUids.add(item.tech.uid);
        const shObj = stateRef.shifts.find((s) => s.id === shId);
        pushAssignment({
          deptId: dept.id,
          shiftId: shId,
          techUid: item.tech.uid,
          isFixed: true,
          isCrossBuilding: false,
          logicalShiftGroup: inferLogicalGroup(shObj),
        });
      });
    });

  // C. Special Assignments & Leave Replacements (supports Manual & Auto)
  specials.forEach((sa) => {
    if (!sa.needReplacement) return;
    const absentTech = stateRef.technicians.find((t) => t.uid === sa.techUid);
    if (!absentTech || !absentTech.placements?.length) return;

    const origPl = [...absentTech.placements]
      .filter((p) => Boolean(activeShiftsMap[p.deptId]))
      .sort((a, b) => (a.priority || 9) - (b.priority || 9))[0];
    if (!origPl) return;
    const origDept = activeDepts.find((d) => d.id === origPl.deptId);
    if (!origDept) return;

    const sids = activeShiftsMap[origDept.id];
    const predictedNext = getNextShiftForTech(absentTech.uid, sids);
    const shId = predictedNext || sids[0];
    if (getRemainingMaxForDeptShift(origDept, shId) <= 0) return;

    let replacement: Technician | undefined;
    if (sa.replacementTechUid && sa.replacementTechUid !== 'auto') {
      replacement = stateRef.technicians.find(
        (t) => t.uid === sa.replacementTechUid && t.isActive !== false && !usedUids.has(t.uid)
      );
    } else {
      const candidates = stateRef.technicians.filter((t) => t.isActive !== false && !usedUids.has(t.uid));
      candidates.sort((a, b) => {
        const score = (t: Technician) => {
          let sc = 0;
          const pl = t.placements.find((p) => p.deptId === origDept.id);
          if (pl) sc += (4 - pl.priority) * 30;
          if (t.homeBuilding === origDept.building) sc += 25;
          if (t.specialty === absentTech.specialty) sc += 20;
          if (t.placementMode === 'flexible' && t.role === 'leader') sc += 10;
          else if (t.placementMode === 'flexible') sc += 15;
          return sc;
        };
        return score(b) - score(a);
      });
      replacement = candidates[0];
    }

    if (replacement) {
      usedUids.add(replacement.uid);
      const repShObj = stateRef.shifts.find((s) => s.id === shId);
      pushAssignment({
        deptId: origDept.id,
        shiftId: shId,
        techUid: replacement.uid,
        isFlexible: replacement.placementMode === 'flexible',
        isCrossBuilding: Boolean(
          replacement.homeBuilding && replacement.homeBuilding !== 'ALL' && replacement.homeBuilding !== origDept.building
        ),
        replacingForName: absentTech.name,
        logicalShiftGroup: inferLogicalGroup(repShObj),
      });
    }
  });

  // Track buildings that contain at least one critical department
  const criticalBuildingSet = new Set<string>(
    activeDepts.filter((d) => d.priorityTier === 'critical').map((d) => d.building)
  );

  // D. Per-Building Scheduling (Rules 1-6):
  // Process critical-priority buildings FIRST so regular-only buildings can check
  // cross-building technicians already scheduled on the same active shift (Rule 5).
  const buildingList: { building: string; depts: Department[]; hasCritical: boolean }[] = [];
  activeDepts.forEach((d) => {
    if (!d.isFixedNoRotation) {
      let b = buildingList.find((x) => x.building === d.building);
      if (!b) {
        b = { building: d.building, depts: [], hasCritical: criticalBuildingSet.has(d.building) };
        buildingList.push(b);
      }
      b.depts.push(d);
    }
  });
  const hasIncomingCrossPlacement = (b: { building: string; depts: Department[] }) =>
    stateRef.technicians.some(
      (t) =>
        t.isActive !== false &&
        t.placementMode === 'regular' &&
        t.homeBuilding !== b.building &&
        b.depts.some((d) => t.placements.some((p) => p.deptId === d.id))
    );
  buildingList.sort((a, b) => {
    const pw = getBuildingPriorityWeight(b.building, stateRef) - getBuildingPriorityWeight(a.building, stateRef);
    if (pw !== 0) return pw;
    const aHasIn = hasIncomingCrossPlacement(a) ? 1 : 0;
    const bHasIn = hasIncomingCrossPlacement(b) ? 1 : 0;
    if (aHasIn !== bHasIn) return aHasIn - bHasIn;
    return a.building.localeCompare(b.building);
  });

  type LogicalSlot = 'shift1' | 'shift2' | 'shift3' | 'nonshift';
  interface HeldShiftRecord {
    building: string;
    sid: string;
    sidGrp: string;
    eligDepts: Department[];
    entries: { tech: Technician; logical: LogicalSlot; rank: number; total: number }[];
    effectiveNsSid?: string;
    allBuildingDepts: Department[];
  }
  const heldShiftRecords: HeldShiftRecord[] = [];
  const buildingLatestS1Map = new Map<string, string>();

  buildingList.forEach((bg) => {
    const isMerged = isBuildingMerged(bg.building, stateRef);
    const hasCriticalInBg = bg.hasCritical;
    const bMM = getBuildingMinMax(bg.building, stateRef);
    const minPerShiftQuota = Math.max(1, bMM.min || 1);

    const shSet = new Set<string>();
    bg.depts.forEach((d) => activeShiftsMap[d.id].forEach((sid) => shSet.add(sid)));
    const allActiveSids = [...shSet];
    if (!allActiveSids.length) return;

    const getSh = (id: string) => stateRef.shifts.find((s) => s.id === id);

    // Track latest-starting regular Shift 1 in this building (e.g. 07:00 over 06:00).
    // Never let a weekly custom Shift 1 hijack regular Shift 1 for other departments in the same building.
    const allS1InBg = allActiveSids
      .filter((id) => isShift1Obj(getSh(id)))
      .sort((a, b) => {
        const diff = parseTimeMins(getSh(b)?.start || '00:00') - parseTimeMins(getSh(a)?.start || '00:00');
        return diff !== 0 ? diff : (getSh(a)?.code || '').localeCompare(getSh(b)?.code || '');
      });
    const regularS1InBg = allS1InBg.filter((id) => !customShiftIdSet.has(id));
    const latestS1Sid = regularS1InBg[0] || allS1InBg[0];
    if (latestS1Sid) buildingLatestS1Map.set(bg.building, latestS1Sid);

    // Rule 5 Pre-Check for Regular/Non-Critical Shifts on Shift 3 & Shift 2 ONLY:
    // - Only applies on Shift 3 or Shift 2 when no critical dept operates on that shift in this building
    // - Technicians covering any critical department (or Shift 1 Independen) are prohibited from cross-building rangkap
    const crossCoveredSids = new Set<string>();
    if (!isMerged) {
      const checkOrder = [...allActiveSids].sort((a, b) => {
        const rank = (id: string) => {
          const sh = getSh(id);
          if (isShift3Obj(sh)) return 0;
          if (isShift2Obj(sh)) return 1;
          if (isShift1Obj(sh)) return 2;
          return 3;
        };
        return rank(a) - rank(b);
      });

      checkOrder.forEach((sid) => {
        const sidSh = getSh(sid);
        // Cross-building rangkap pre-check only applies on Shift 3 and Shift 2
        if (!isShift3Obj(sidSh) && !isShift2Obj(sidSh)) return;

        const deptsOnSid = bg.depts
          .filter((d) => activeShiftsMap[d.id].includes(sid))
          .sort((a, b) => priorityTierWeight(b.priorityTier) - priorityTierWeight(a.priorityTier));
        if (!deptsOnSid.length) return;
        const hasCriticalOnSid = deptsOnSid.some((d) => d.priorityTier === 'critical');
        if (hasCriticalOnSid) return;

        const sidGrp = getShiftGroupKey(sidSh);
        const crossCands = stateRef.technicians
          .filter((t) => {
            if (t.isActive === false || t.placementMode === 'flexible') return false;
            if (t.homeBuilding === bg.building) return false;
            const worksInProtectedDept = baseAssignments.some((a) => {
              if (a.techUid !== t.uid) return false;
              const dObj = activeDepts.find((x) => x.id === a.deptId);
              if (!dObj) return false;
              if (dObj.priorityTier === 'critical') return true;
              const aSh = a.shiftId ? getSh(a.shiftId) : null;
              return Boolean(dObj.isIndependentTech && isShift1Obj(aSh));
            });
            if (worksInProtectedDept) return false;

            const hasCrossPlHere = deptsOnSid.some((d) => t.placements.some((p) => p.deptId === d.id));
            if (!hasCrossPlHere) return false;
            return baseAssignments.some((a) => {
              if (a.techUid !== t.uid || !a.shiftId) return false;
              return a.shiftId === sid || getShiftGroupKey(getSh(a.shiftId)) === sidGrp;
            });
          })
          .sort((a, b) => {
            const bestPrio = (t: Technician) =>
              Math.min(...deptsOnSid.map((d) => t.placements.find((p) => p.deptId === d.id)?.priority ?? 99));
            return bestPrio(a) - bestPrio(b);
          });

        if (crossCands.length > 0) {
          const crossTech = crossCands[0];
          crossCoveredSids.add(sid);
          const crossMeta = baseAssignments.find((a) => a.techUid === crossTech.uid && a.logicalShiftGroup);
          baseAssignments.forEach((a) => {
            if (a.techUid === crossTech.uid) a.isRangkap = true;
          });
          deptsOnSid.forEach((d) => {
            if (getRemainingMaxForDeptShift(d, sid) <= 0) return;
            pushAssignment({
              deptId: d.id,
              shiftId: sid,
              techUid: crossTech.uid,
              isRangkap: true,
              isCrossBuilding: true,
              logicalShiftGroup: crossMeta?.logicalShiftGroup || inferLogicalGroup(sidSh),
              logicalSlotRank: crossMeta?.logicalSlotRank,
              logicalSlotTotal: crossMeta?.logicalSlotTotal,
            });
          });
        }
      });
    }

    // Keep non-cross-covered shifts in poolSids
    const defaultActiveNsDefPre = stateRef.shifts.find((s) => isNonShiftObj(s) && s.isActive !== false);
    let poolSids = allActiveSids.filter((sid) => !crossCoveredSids.has(sid));
    if (!poolSids.length && !defaultActiveNsDefPre) poolSids = allActiveSids;

    // Collect active regular technicians belonging to this building
    const poolMap = new Map<string, DeptPlacementItem>();
    bg.depts.forEach((d) => {
      getDeptTechPlacementsSorted(d.id, stateRef, true, usedUids).forEach((item) => {
        if (item.isCrossBuilding) return;
        const cur = poolMap.get(item.tech.uid);
        if (!cur || item.effectivePriority < cur.effectivePriority) {
          poolMap.set(item.tech.uid, item);
        }
      });
    });

    const criticalDeptIds = new Set(bg.depts.filter((d) => d.priorityTier === 'critical').map((d) => d.id));
    const hasCriticalOnS3OrS2 = bg.depts.some(
      (d) =>
        d.priorityTier === 'critical' &&
        activeShiftsMap[d.id].some((sid) => isShift3Obj(getSh(sid)) || isShift2Obj(getSh(sid)))
    );

    // Rule 2 canonical ordering for bgPool:
    // - If Shift 3/2 has a critical department: place P1 technicians of critical dept first (so they take S3/S2 slots first)
    // - If active shifts only serve regular/non-critical departments: place non-P1 technicians in S3/S2 slots first,
    //   then P1 technicians onto Shift 1 slots, then any remaining non-P1 technicians onto Non-Shift surplus slots.
    const isTechP1Critical = (t: Technician) =>
      t.placements.some((p) => criticalDeptIds.has(p.deptId) && p.priority === 1);
    const isTechP1AnyHere = (t: Technician) =>
      t.placements.some((p) => bg.depts.some((d) => d.id === p.deptId) && p.priority === 1);

    const rawPool = [...poolMap.values()];
    let bgPool: DeptPlacementItem[];
    if (hasCriticalOnS3OrS2) {
      bgPool = rawPool.sort((a, b) => {
        const ac = isTechP1Critical(a.tech) ? 0 : 1;
        const bc = isTechP1Critical(b.tech) ? 0 : 1;
        if (ac !== bc) return ac - bc;
        return a.tech.empId.localeCompare(b.tech.empId);
      });
    } else {
      const nonP1s = rawPool
        .filter((x) => !isTechP1AnyHere(x.tech))
        .sort((a, b) => a.tech.empId.localeCompare(b.tech.empId));
      const p1s = rawPool
        .filter((x) => isTechP1AnyHere(x.tech))
        .sort((a, b) => a.tech.empId.localeCompare(b.tech.empId));
      const s3SlotEst = poolSids.some((id) => isShift3Obj(getSh(id))) || prevTechLogicalMap.size > 0 ? (allActiveSids.some((id) => isShift3Obj(getSh(id))) ? minPerShiftQuota : 0) : 0;
      const s2SlotEst = allActiveSids.some((id) => isShift2Obj(getSh(id))) ? minPerShiftQuota : 0;
      const nightEvCount = Math.min(nonP1s.length, s3SlotEst + s2SlotEst);
      bgPool = [...nonP1s.slice(0, nightEvCount), ...p1s, ...nonP1s.slice(nightEvCount)];
    }

    const N = bgPool.length;
    if (!N) return;

    // Only schedule Shift 1 technicians on the latest-starting Shift 1 time in this building
    const s1List = poolSids.some((id) => isShift1Obj(getSh(id))) && latestS1Sid ? [latestS1Sid] : [];
    const s2List = poolSids
      .filter((id) => isShift2Obj(getSh(id)))
      .sort((a, b) => (getSh(a)?.start || '').localeCompare(getSh(b)?.start || ''));
    const s3List = poolSids
      .filter((id) => isShift3Obj(getSh(id)))
      .sort((a, b) => (getSh(a)?.start || '').localeCompare(getSh(b)?.start || ''));
    const nsList = allActiveSids
      .filter((id) => !isShift1Obj(getSh(id)) && !isShift2Obj(getSh(id)) && !isShift3Obj(getSh(id)))
      .sort((a, b) => (getSh(a)?.start || '').localeCompare(getSh(b)?.start || ''));
    const defaultActiveNsDef =
      stateRef.shifts.find((s) => isNonShiftObj(s) && s.isActive !== false && !customShiftIdSet.has(s.id)) ||
      stateRef.shifts.find((s) => isNonShiftObj(s) && s.isActive !== false);
    const effectiveNsSid = nsList[0] || defaultActiveNsDef?.id;

    // Check previous logical groups & whether S3/S2 was cross-covered or absent (preserve virtual rotation slot on Non-Shift)
    const prevHadS3 = bgPool.some((item) => prevTechLogicalMap.get(item.tech.uid) === 'shift3');
    const prevHadS2 = bgPool.some((item) => prevTechLogicalMap.get(item.tech.uid) === 'shift2');
    const anyPhysicalS3Here = allActiveSids.some((id) => isShift3Obj(getSh(id)));
    const anyPhysicalS2Here = allActiveSids.some((id) => isShift2Obj(getSh(id)));
    const wasCrossCoveredS3 = anyPhysicalS3Here && s3List.length === 0;
    const wasCrossCoveredS2 = anyPhysicalS2Here && s2List.length === 0;

    // Fixed tech quota deduction (deduct only when Fixed tech is NOT placed in an Independen dept)
    const s1Quota = Math.max(0, minPerShiftQuota - (fixedNonIndepByBgGroup.get(`${bg.building}::shift1`) || 0));
    const s2Quota = Math.max(0, minPerShiftQuota - (fixedNonIndepByBgGroup.get(`${bg.building}::shift2`) || 0));
    const s3Quota = Math.max(0, minPerShiftQuota - (fixedNonIndepByBgGroup.get(`${bg.building}::shift3`) || 0));

    // Count uncovered Independen Teknisi depts active on Shift 1 (Independen only applies to Shift 1)
    const deptsActiveOnS1 =
      s1List.length > 0 ? bg.depts.filter((d) => activeShiftsMap[d.id].some((sid) => isShift1Obj(getSh(sid)))) : [];
    const indepDeptsOnS1NotFixed = deptsActiveOnS1.filter(
      (d) => Boolean(d.isIndependentTech) && !fixedCoveredIndepDeptShifts.has(`${d.id}::shift1`)
    ).length;
    const nonIndepDeptsOnS1Count = deptsActiveOnS1.filter((d) => !d.isIndependentTech).length;
    const extraIndepS1Slots =
      s1List.length > 0
        ? nonIndepDeptsOnS1Count > 0 || (fixedNonIndepByBgGroup.get(`${bg.building}::shift1`) || 0) > 0
          ? indepDeptsOnS1NotFixed
          : Math.max(0, indepDeptsOnS1NotFixed - s1Quota)
        : 0;

    // Rules 1, 2, 3, 6 + Independen on S1 + Unlimited Non-Shift Overflow:
    // Never pile 2 techs onto Shift 1 for non-independent depts once base quota + independen slots are met;
    // all remaining surplus technicians go to Non-Shift (which has no Teknisi/Shift cap).
    const hasShift1 = s1List.length > 0;

    const s3LogicalSlots: LogicalSlot[] = [];
    const s2LogicalSlots: LogicalSlot[] = [];
    const s1LogicalSlots: LogicalSlot[] = [];
    const nsLogicalSlots: LogicalSlot[] = [];
    let remSlots = N;

    // 1) Guarantee up to 1 Shift 1 slot if Shift 1 quota > 0
    if (
      hasShift1 &&
      s1Quota > 0 &&
      remSlots > 0 &&
      (!hasCriticalOnS3OrS2 || N >= 2 || (s3List.length === 0 && s2List.length === 0))
    ) {
      s1LogicalSlots.push('shift1');
      remSlots--;
    }
    // 2) Allocate active physical Shift 3 slots (Shift 3 first, respecting Fixed deduction)
    if (s3List.length > 0) {
      for (let c = 0; c < s3Quota && remSlots > 0; c++) {
        s3LogicalSlots.push('shift3');
        remSlots--;
      }
    }
    // 3) Allocate active physical Shift 2 slots (Shift 2 second, respecting Fixed deduction)
    if (s2List.length > 0) {
      for (let c = 0; c < s2Quota && remSlots > 0; c++) {
        s2LogicalSlots.push('shift2');
        remSlots--;
      }
    }
    // 4) Allocate remaining base Shift 1 quota up to s1Quota
    if (hasShift1) {
      while (s1LogicalSlots.length < s1Quota && remSlots > 0) {
        s1LogicalSlots.push('shift1');
        remSlots--;
      }
    }
    // 5) Rule 6 + Cross-Covered Virtual Slots: S3/S2 absent or taken cross-building -> preserve rotation role on Non-Shift
    if ((wasCrossCoveredS3 || (!anyPhysicalS3Here && prevHadS3)) && effectiveNsSid && remSlots > 0) {
      s3LogicalSlots.push('shift3');
      remSlots--;
    }
    if ((wasCrossCoveredS2 || (!anyPhysicalS2Here && prevHadS2)) && effectiveNsSid && remSlots > 0) {
      s2LogicalSlots.push('shift2');
      remSlots--;
    }
    // 6) Dedicated Shift 1 slots ONLY for uncovered Independen Teknisi departments on Shift 1
    for (let i = 0; i < extraIndepS1Slots && remSlots > 0; i++) {
      s1LogicalSlots.push('shift1');
      remSlots--;
    }
    // 7) Remaining surplus technicians ALL go to Non-Shift (unlimited, not restricted by Teknisi/Shift)
    while (remSlots > 0) {
      if (effectiveNsSid) {
        nsLogicalSlots.push('nonshift');
      } else if (hasShift1) {
        s1LogicalSlots.push('shift1');
      } else if (s3List.length > 0) {
        s3LogicalSlots.push('shift3');
      } else {
        s2LogicalSlots.push('shift2');
      }
      remSlots--;
    }

    const logicalPattern: LogicalSlot[] = [...s3LogicalSlots, ...s2LogicalSlots, ...s1LogicalSlots, ...nsLogicalSlots];

    // Build ranked slots within each group: e.g. Shift 1 (1), Shift 1 (2), Shift 1 (3)
    const groupTotals: Record<LogicalSlot, number> = { shift3: 0, shift2: 0, shift1: 0, nonshift: 0 };
    logicalPattern.forEach((l) => {
      groupTotals[l]++;
    });
    const groupSeen: Record<LogicalSlot, number> = { shift3: 0, shift2: 0, shift1: 0, nonshift: 0 };
    const slotQueue = logicalPattern.map((logical) => {
      groupSeen[logical]++;
      return {
        logical,
        rank: groupSeen[logical],
        total: groupTotals[logical],
      };
    });

    // Deterministic monotonic circular queue rotation:
    // Order bgPool by previous ring position (Shift 3 -> Shift 2 -> Shift 1 (1..k) -> Non-Shift),
    // then advance +1 step (backward/mundur) or -1 step (forward/maju) onto slotQueue so NO two techs ever compete!
    const ringOrderScore = (logical: LogicalSlot, rank: number): number => {
      const base = logical === 'shift3' ? 0 : logical === 'shift2' ? 100 : logical === 'shift1' ? 200 : 300;
      return base + rank;
    };

    let autoOrderedTechSlots: { tech: Technician; targetLogical: LogicalSlot; rank: number; total: number }[];
    if (prevSchedule && bgPool.some((it) => prevTechLogicalRankMap.has(it.tech.uid))) {
      const ringSorted = [...bgPool].sort((a, b) => {
        const ra = prevTechLogicalRankMap.get(a.tech.uid);
        const rb = prevTechLogicalRankMap.get(b.tech.uid);
        const sa = ra ? ringOrderScore(ra.logical, ra.rank) : 900;
        const sb = rb ? ringOrderScore(rb.logical, rb.rank) : 900;
        if (sa !== sb) return sa - sb;
        return a.tech.empId.localeCompare(b.tech.empId);
      });
      autoOrderedTechSlots = ringSorted.map((item, idx) => {
        const nextIdx = rotDir === 'backward' ? (idx + 1) % N : (idx - 1 + N) % N;
        const slot = slotQueue[nextIdx] || slotQueue[0];
        return { tech: item.tech, targetLogical: slot.logical, rank: slot.rank, total: slot.total };
      });
    } else {
      autoOrderedTechSlots = bgPool.map((item, idx) => {
        const slot = slotQueue[idx % slotQueue.length];
        return { tech: item.tech, targetLogical: slot.logical, rank: slot.rank, total: slot.total };
      });
    }

    let orderedTechSlots = autoOrderedTechSlots;
    const weekOverrides = stateRef.manualRotationOverrides?.[`${year}-${wk}`];
    if (weekOverrides) {
      const relevantEntries = bgPool
        .map((it) => ({ tech: it.tech, ov: weekOverrides[it.tech.uid] }))
        .filter((x): x is { tech: Technician; ov: ManualRotationSlotEntry } => Boolean(x.ov && x.ov.building === bg.building));

      if (relevantEntries.length > 0) {
        const hasThisWeekOnly = relevantEntries.some((x) => x.ov.scope === 'this_week');
        if (hasThisWeekOnly) {
          autoOrderedTechSlots.forEach((item) => {
            scheduleCanonicalRotation[item.tech.uid] = {
              logicalShiftGroup: item.targetLogical,
              logicalSlotRank: item.rank,
              logicalSlotTotal: item.total,
            };
          });
        }

        const remainingSlotIndices = new Set(slotQueue.map((_, i) => i));
        const assignedBySlotIdx = new Map<number, Technician>();

        relevantEntries.forEach(({ tech, ov }) => {
          let matchIdx = slotQueue.findIndex(
            (s, i) => remainingSlotIndices.has(i) && s.logical === ov.logicalShiftGroup && s.rank === ov.logicalSlotRank
          );
          if (matchIdx === -1) {
            matchIdx = slotQueue.findIndex((s, i) => remainingSlotIndices.has(i) && s.logical === ov.logicalShiftGroup);
          }
          if (matchIdx !== -1) {
            remainingSlotIndices.delete(matchIdx);
            assignedBySlotIdx.set(matchIdx, tech);
          }
        });

        const assignedTechUids = new Set([...assignedBySlotIdx.values()].map((t) => t.uid));
        const leftoverTechs = autoOrderedTechSlots
          .map((x) => x.tech)
          .filter((t) => !assignedTechUids.has(t.uid));
        const leftoverSlotIndices = [...remainingSlotIndices].sort((a, b) => a - b);

        leftoverSlotIndices.forEach((sIdx, i) => {
          const t = leftoverTechs[i];
          if (t) assignedBySlotIdx.set(sIdx, t);
        });

        orderedTechSlots = slotQueue
          .map((slot, sIdx) => {
            const tech = assignedBySlotIdx.get(sIdx);
            return tech ? { tech, targetLogical: slot.logical, rank: slot.rank, total: slot.total } : null;
          })
          .filter((x): x is { tech: Technician; targetLogical: LogicalSlot; rank: number; total: number } => Boolean(x));
      }
    }

    // Assign each technician their physical active shiftId in priority order: Shift 3 -> Shift 2 -> Shift 1 -> Non-Shift
    const assignedShiftEntries: Record<
      string,
      { tech: Technician; logical: LogicalSlot; rank: number; total: number }[]
    > = {};
    allActiveSids.forEach((sid) => (assignedShiftEntries[sid] = []));

    let s1PhysicalCount = 0;
    const orderRank = (l: LogicalSlot) => (l === 'shift3' ? 0 : l === 'shift2' ? 1 : l === 'shift1' ? 2 : 3);
    [...orderedTechSlots]
      .sort((a, b) => orderRank(a.targetLogical) - orderRank(b.targetLogical) || a.rank - b.rank)
      .forEach(({ tech, targetLogical, rank, total }) => {
        let physicalSid: string | undefined;
        if (targetLogical === 'shift3') {
          physicalSid = s3List[0] || effectiveNsSid || s1List[0] || s2List[0];
        } else if (targetLogical === 'shift2') {
          physicalSid = s2List[0] || effectiveNsSid || s1List[0] || s3List[0];
        } else if (targetLogical === 'nonshift') {
          physicalSid = effectiveNsSid || s1List[0] || s2List[0] || s3List[0];
        } else {
          // targetLogical === 'shift1': always stay on physical Shift 1 when Shift 1 is active
          if (s1List.length > 0) {
            physicalSid = s1List[s1PhysicalCount % s1List.length];
            s1PhysicalCount++;
          } else {
            physicalSid = effectiveNsSid || s2List[0] || s3List[0];
          }
        }
        if (!physicalSid) return;
        if (!assignedShiftEntries[physicalSid]) assignedShiftEntries[physicalSid] = [];
        assignedShiftEntries[physicalSid].push({ tech, logical: targetLogical, rank, total });
      });

    // Assign technicians inside each physical shift to departments in this building (Rule 1 & Rule 4)
    const orderedAssignSids = [...new Set([...s3List, ...s2List, ...s1List, ...nsList, ...(effectiveNsSid ? [effectiveNsSid] : [])])];
    orderedAssignSids.forEach((sid) => {
      const entries = assignedShiftEntries[sid];
      if (!entries || !entries.length) return;
      entries.forEach((e) => usedUids.add(e.tech.uid));

      const shObj = getSh(sid);
      const isLatestS1Here = Boolean(latestS1Sid && sid === latestS1Sid);
      const resolveDeptShiftId = (d: Department, fallbackSid: string): string => {
        if (isLatestS1Here && isShift1Obj(shObj)) {
          const deptSids = activeShiftsMap[d.id] || [];
          const deptCustomS1 = deptSids.find((id) => customShiftIdSet.has(id) && isShift1Obj(getSh(id)));
          if (deptCustomS1) return deptCustomS1;
          const deptRegularS1 = deptSids.find((id) => !customShiftIdSet.has(id) && isShift1Obj(getSh(id)));
          if (deptRegularS1) return deptRegularS1;
        }
        return fallbackSid;
      };
      const explicitDeptsOnSid = isLatestS1Here
        ? bg.depts.filter((d) => activeShiftsMap[d.id].some((id) => isShift1Obj(getSh(id))))
        : bg.depts.filter((d) => activeShiftsMap[d.id].includes(sid));
      const isBuildingWideNsFallback = explicitDeptsOnSid.length === 0 && isNonShiftObj(shObj);
      let deptsIn = explicitDeptsOnSid;
      if (isBuildingWideNsFallback) {
        // Non-Shift fallback: if no dept in this building scheduled Non-Shift,
        // the technician(s) placed on Non-Shift cover ALL active departments in that building.
        const allBuildingActiveDepts = activeDepts.filter((d) => d.building === bg.building);
        deptsIn = allBuildingActiveDepts.length > 0 ? allBuildingActiveDepts : bg.depts;
      }
      if (!deptsIn.length) return;

      if (isMerged) {
        const primaryDept = deptsIn[0];
        entries.forEach(({ tech, logical, rank, total }) =>
          pushAssignment({
            deptId: primaryDept.id,
            shiftId: sid,
            techUid: tech.uid,
            isMergedBuildingSlot: true,
            buildingName: bg.building,
            logicalShiftGroup: logical,
            logicalSlotRank: rank,
            logicalSlotTotal: total,
          })
        );
        return;
      }

      const eligDepts = deptsIn
        .filter((d) => getRemainingMaxForDeptShift(d, resolveDeptShiftId(d, sid)) > 0)
        .sort((a, b) => {
          const pw = priorityTierWeight(b.priorityTier) - priorityTierWeight(a.priorityTier);
          if (pw !== 0) return pw;
          return (a.order || 999) - (b.order || 999);
        });
      if (!eligDepts.length) return;

      const logicalMetaByUid = new Map<string, { logical: LogicalSlot; rank: number; total: number }>(
        entries.map((e) => [e.tech.uid, { logical: e.logical, rank: e.rank, total: e.total }])
      );

      if (isBuildingWideNsFallback) {
        const multiRangkap = eligDepts.length > 1;
        entries.forEach(({ tech, logical, rank, total }) => {
          eligDepts.forEach((d) => {
            if (getRemainingMaxForDeptShift(d, sid) <= 0) return;
            pushAssignment({
              deptId: d.id,
              shiftId: sid,
              techUid: tech.uid,
              isRangkap: multiRangkap,
              logicalShiftGroup: logical,
              logicalSlotRank: rank,
              logicalSlotTotal: total,
            });
          });
        });
        return;
      }

      // Shift 2 & Shift 3: when Teknisi/Shift = 1 (or single tech), Independen Teknisi has no effect;
      // the sole technician covers ALL active departments on that shift cleanly.
      // Exception: if all active departments on this shift are regular AND the sole technician is P3 here
      // while another building has a potential cross-building helper, hold this shift briefly until other
      // buildings schedule their Shift 2/3 so eligible cross-building technicians take precedence.
      if (isShift2Obj(shObj) || isShift3Obj(shObj)) {
        if (entries.length === 1 || minPerShiftQuota <= 1) {
          const soleEntry = entries[0];
          const soleTech = soleEntry.tech;
          const allRegularHere = eligDepts.every((d) => d.priorityTier !== 'critical');
          const isSoleTechP3Here =
            entries.length === 1 &&
            eligDepts.every((d) => {
              const pl = soleTech.placements.find((p) => p.deptId === d.id);
              return !pl || pl.priority === 3;
            });
          const hasPotentialCrossElsewhere =
            allRegularHere &&
            isSoleTechP3Here &&
            Boolean(effectiveNsSid) &&
            stateRef.technicians.some(
              (t) =>
                t.isActive !== false &&
                t.placementMode !== 'flexible' &&
                t.homeBuilding !== bg.building &&
                eligDepts.some((d) => t.placements.some((p) => p.deptId === d.id))
            );
          if (hasPotentialCrossElsewhere) {
            heldShiftRecords.push({
              building: bg.building,
              sid,
              sidGrp: getShiftGroupKey(shObj),
              eligDepts,
              entries,
              effectiveNsSid,
              allBuildingDepts: activeDepts.filter((d) => d.building === bg.building),
            });
            return;
          }

          const soleMeta = logicalMetaByUid.get(soleTech.uid);
          const multiRangkap = eligDepts.length > 1;
          eligDepts.forEach((d) => {
            if (getRemainingMaxForDeptShift(d, sid) <= 0) return;
            pushAssignment({
              deptId: d.id,
              shiftId: sid,
              techUid: soleTech.uid,
              isRangkap: multiRangkap,
              logicalShiftGroup: soleMeta?.logical,
              logicalSlotRank: soleMeta?.rank,
              logicalSlotTotal: soleMeta?.total,
            });
          });
          return;
        }
        entries.forEach(({ tech, logical, rank, total }, eIdx) => {
          const target = eligDepts[eIdx % eligDepts.length];
          if (getRemainingMaxForDeptShift(target, sid) > 0) {
            pushAssignment({
              deptId: target.id,
              shiftId: sid,
              techUid: tech.uid,
              logicalShiftGroup: logical,
              logicalSlotRank: rank,
              logicalSlotTotal: total,
            });
          }
        });
        return;
      }

      // Single tech on Shift 1 or explicit Non-Shift:
      if (entries.length === 1) {
        const soleTech = entries[0].tech;
        const soleMeta = logicalMetaByUid.get(soleTech.uid);
        const uncoveredIndepDepts = eligDepts.filter(
          (d) => Boolean(d.isIndependentTech) && countInDeptShift(d.id, resolveDeptShiftId(d, sid)) === 0
        );
        const hasUncoveredIndepHere = isShift1Obj(shObj) && uncoveredIndepDepts.length > 0;
        const targetsForSingle = isShift1Obj(shObj)
          ? eligDepts.filter((d) => !(Boolean(d.isIndependentTech) && countInDeptShift(d.id, resolveDeptShiftId(d, sid)) > 0))
          : eligDepts;

        if (hasUncoveredIndepHere && targetsForSingle.length > 1) {
          const primaryTarget = uncoveredIndepDepts[0] || targetsForSingle[0];
          pushAssignment({
            deptId: primaryTarget.id,
            shiftId: resolveDeptShiftId(primaryTarget, sid),
            techUid: soleTech.uid,
            isRangkap: false,
            logicalShiftGroup: soleMeta?.logical,
            logicalSlotRank: soleMeta?.rank,
            logicalSlotTotal: soleMeta?.total,
          });
        } else {
          const assignedHere: Department[] = [];
          targetsForSingle.forEach((d) => {
            const effDeptSid = resolveDeptShiftId(d, sid);
            if (getRemainingMaxForDeptShift(d, effDeptSid) <= 0) return;
            assignedHere.push(d);
            pushAssignment({
              deptId: d.id,
              shiftId: effDeptSid,
              techUid: soleTech.uid,
              isRangkap: false,
              logicalShiftGroup: soleMeta?.logical,
              logicalSlotRank: soleMeta?.rank,
              logicalSlotTotal: soleMeta?.total,
            });
          });
          if (assignedHere.length > 1) {
            const grpKey = getShiftGroupKey(shObj);
            baseAssignments.forEach((a) => {
              if (a.techUid === soleTech.uid && a.shiftId && getShiftGroupKey(getSh(a.shiftId)) === grpKey) {
                a.isRangkap = true;
              }
            });
          }
        }
        return;
      }

      // Multiple technicians on Shift 1 / Non-Shift:
      // Partition uncovered Independen Teknisi depts vs shared non-independent depts
      const indepDepts = eligDepts.filter(
        (d) => Boolean(d.isIndependentTech) && countInDeptShift(d.id, resolveDeptShiftId(d, sid)) === 0
      );
      const sharedDepts = eligDepts.filter((d) => !d.isIndependentTech);
      const remTechs = entries.map((e) => e.tech);
      const indepTechUids = new Set<string>();

      const scoreTechForDept = (tech: Technician, dept: Department, strictP1Critical: boolean): number => {
        const pl = (tech.placements || []).find((p) => p.deptId === dept.id);
        const prio = pl ? pl.priority : 99;
        const prevDepts = prevTechDeptMap.get(tech.uid) || [];
        const didSameLastWeek = prevDepts.includes(dept.id);
        const meta = logicalMetaByUid.get(tech.uid);

        let score = 0;
        if (strictP1Critical && dept.priorityTier === 'critical') {
          if (prio === 1) score += 1000;
          else if (prio === 2) score += 400;
          else if (prio === 3) score += 200;
          if (!didSameLastWeek) score += 80;
        } else {
          if (!didSameLastWeek) score += 500;
          if (prio === 1) score += 60;
          else if (prio === 2) score += 40;
          else if (prio === 3) score += 20;
        }
        // Subtle deterministic tie-breaker by rotation slot rank
        if (meta) score += (10 - meta.rank) * 0.5;
        return score;
      };

      // Step 2a: Assign Independen Teknisi depts first (locked from multi-dept rangkap unless techs run out)
      indepDepts.forEach((d) => {
        if (!remTechs.length) return;
        remTechs.sort((a, b) => scoreTechForDept(b, d, true) - scoreTechForDept(a, d, true));
        const chosen = remTechs.shift()!;
        const meta = logicalMetaByUid.get(chosen.uid);
        indepTechUids.add(chosen.uid);
        pushAssignment({
          deptId: d.id,
          shiftId: resolveDeptShiftId(d, sid),
          techUid: chosen.uid,
          logicalShiftGroup: meta?.logical,
          logicalSlotRank: meta?.rank,
          logicalSlotTotal: meta?.total,
        });
      });

      // Step 2b: Assign non-independent depts (merge under 1 tech when only 1 non-independent tech left)
      if (sharedDepts.length > 0 && remTechs.length > 0) {
        if (remTechs.length === 1 || sharedDepts.length === 1) {
          const chosen = remTechs.shift()!;
          const meta = logicalMetaByUid.get(chosen.uid);
          const isRangkapGroup = sharedDepts.length > 1;
          sharedDepts.forEach((d) => {
            const effDeptSid = resolveDeptShiftId(d, sid);
            if (getRemainingMaxForDeptShift(d, effDeptSid) <= 0) return;
            pushAssignment({
              deptId: d.id,
              shiftId: effDeptSid,
              techUid: chosen.uid,
              isRangkap: isRangkapGroup,
              logicalShiftGroup: meta?.logical,
              logicalSlotRank: meta?.rank,
              logicalSlotTotal: meta?.total,
            });
          });
        } else {
          sharedDepts.forEach((d) => {
            if (!remTechs.length) return;
            remTechs.sort(
              (a, b) =>
                scoreTechForDept(b, d, d.priorityTier === 'critical') -
                scoreTechForDept(a, d, d.priorityTier === 'critical')
            );
            const chosen = remTechs.shift()!;
            const meta = logicalMetaByUid.get(chosen.uid);
            pushAssignment({
              deptId: d.id,
              shiftId: resolveDeptShiftId(d, sid),
              techUid: chosen.uid,
              logicalShiftGroup: meta?.logical,
              logicalSlotRank: meta?.rank,
              logicalSlotTotal: meta?.total,
            });
          });
        }
      }

      // Step 2c: Leftover techs reinforce critical or least-staffed open depts
      while (remTechs.length > 0) {
        const open = eligDepts
          .filter((d) => getRemainingMaxForDeptShift(d, resolveDeptShiftId(d, sid)) > 0)
          .sort((a, b) => {
            const cDiff =
              countInDeptShift(a.id, resolveDeptShiftId(a, sid)) -
              countInDeptShift(b.id, resolveDeptShiftId(b, sid));
            if (cDiff !== 0) return cDiff;
            return priorityTierWeight(b.priorityTier) - priorityTierWeight(a.priorityTier);
          });
        if (!open.length) break;
        const targetDept = open[0];
        remTechs.sort(
          (a, b) =>
            scoreTechForDept(b, targetDept, targetDept.priorityTier === 'critical') -
            scoreTechForDept(a, targetDept, targetDept.priorityTier === 'critical')
        );
        const chosen = remTechs.shift()!;
        const meta = logicalMetaByUid.get(chosen.uid);
        pushAssignment({
          deptId: targetDept.id,
          shiftId: resolveDeptShiftId(targetDept, sid),
          techUid: chosen.uid,
          logicalShiftGroup: meta?.logical,
          logicalSlotRank: meta?.rank,
          logicalSlotTotal: meta?.total,
        });
      }

      // Step 2d: Uncovered active depts on this shift -> defer regular depts to Section E so Lintas -> Lokal P3 -> P2 -> P1 applies
      const uncoveredDepts = eligDepts.filter((d) => countInDeptShift(d.id, resolveDeptShiftId(d, sid)) === 0);
      const nonIndepEntries = entries.map((e) => e.tech).filter((t) => !indepTechUids.has(t.uid));
      uncoveredDepts.forEach((uDept, idx) => {
        if (uDept.priorityTier !== 'critical') return;
        if (!nonIndepEntries.length) return;
        const coverCandidates = [...nonIndepEntries].sort((a, b) => {
          const aPrio = a.placements.find((p) => p.deptId === uDept.id)?.priority ?? 99;
          const bPrio = b.placements.find((p) => p.deptId === uDept.id)?.priority ?? 99;
          if (aPrio !== bPrio) return aPrio - bPrio;
          const aCnt = baseAssignments.filter((x) => x.techUid === a.uid).length;
          const bCnt = baseAssignments.filter((x) => x.techUid === b.uid).length;
          return aCnt - bCnt;
        });
        const coverTech = coverCandidates[idx % coverCandidates.length];
        if (coverTech) {
          const meta = logicalMetaByUid.get(coverTech.uid);
          const grpKey = getShiftGroupKey(shObj);
          baseAssignments.forEach((a) => {
            if (a.techUid === coverTech.uid && a.shiftId && getShiftGroupKey(getSh(a.shiftId)) === grpKey) {
              a.isRangkap = true;
            }
          });
          pushAssignment({
            deptId: uDept.id,
            shiftId: resolveDeptShiftId(uDept, sid),
            techUid: coverTech.uid,
            isRangkap: true,
            logicalShiftGroup: meta?.logical,
            logicalSlotRank: meta?.rank,
            logicalSlotTotal: meta?.total,
          });
        }
      });
    });
  });

  // Resolve held P3 regular Shift 2/3 slots after all buildings have scheduled their shifts:
  // 1) Prioritize eligible cross-building technicians already on that working shift OR sitting in Non-Shift
  //    in a building where that shift has no active department (especially those holding virtual S2/S3 rotation);
  // 2) Relocate Non-Shift cross-building tech onto the held Shift 2/3 (avoiding dual-shift conflict) and
  //    keep the held local P3 tech's virtual rotation slot preserved on Non-Shift;
  // 3) Otherwise release the hold and schedule the local P3 tech onto that Shift 2/3 as usual.
  heldShiftRecords
    .sort((a, b) => getBuildingPriorityWeight(b.building, stateRef) - getBuildingPriorityWeight(a.building, stateRef))
    .forEach((held) => {
      const getSh = (id: string) => stateRef.shifts.find((s) => s.id === id);
      const sidSh = getSh(held.sid);
      const heldLogical = inferLogicalGroup(sidSh);

      interface HeldCrossCandidate {
        tech: Technician;
        mode: 'sameShift' | 'nsVirtualShift' | 'nsIdleFallback';
        bestPrio: number;
        tierRank: number;
        load: number;
      }

      const crossCands: HeldCrossCandidate[] = [];
      stateRef.technicians.forEach((t) => {
        if (t.isActive === false || t.placementMode === 'flexible') return;
        if (t.homeBuilding === held.building) return;
        const worksProtected = baseAssignments.some((a) => {
          if (a.techUid !== t.uid) return false;
          const aSh = a.shiftId ? getSh(a.shiftId) : null;
          if (isNonShiftObj(aSh)) return false;
          const dObj = activeDepts.find((x) => x.id === a.deptId);
          if (!dObj) return false;
          if (dObj.priorityTier === 'critical') return true;
          return Boolean(dObj.isIndependentTech && isShift1Obj(aSh));
        });
        if (worksProtected) return;
        const hasCrossPlHere = held.eligDepts.some((d) => t.placements.some((p) => p.deptId === d.id));
        if (!hasCrossPlHere) return;

        const bestPrio = Math.min(
          ...held.eligDepts.map((d) => t.placements.find((p) => p.deptId === d.id)?.priority ?? 99)
        );
        const techAsgs = baseAssignments.filter((a) => a.techUid === t.uid);

        const isOnSameWorkingShift = techAsgs.some(
          (a) => Boolean(a.shiftId) && (a.shiftId === held.sid || getShiftGroupKey(getSh(a.shiftId!)) === held.sidGrp)
        );
        if (isOnSameWorkingShift) {
          crossCands.push({
            tech: t,
            mode: 'sameShift',
            bestPrio,
            tierRank: 0,
            load: techAsgs.length,
          });
          return;
        }

        // Check if t is in Non-Shift in a building that has NO department scheduled on held.sid / held.sidGrp
        if (t.placementMode === 'regular' && techAsgs.length > 0 && techAsgs.every((a) => a.shiftId && isNonShiftObj(getSh(a.shiftId)))) {
          const homeHasShiftHere = activeDepts.some(
            (d) =>
              d.building === t.homeBuilding &&
              (activeShiftsMap[d.id] || []).some((id) => id === held.sid || getShiftGroupKey(getSh(id)) === held.sidGrp)
          );
          if (homeHasShiftHere) return;

          const isVirtualShiftMatch = Boolean(
            heldLogical && techAsgs.some((a) => a.logicalShiftGroup === heldLogical)
          );
          const isIdleNonShift = techAsgs.some((a) => a.logicalShiftGroup === 'nonshift');
          if (isVirtualShiftMatch || isIdleNonShift) {
            crossCands.push({
              tech: t,
              mode: isVirtualShiftMatch ? 'nsVirtualShift' : 'nsIdleFallback',
              bestPrio,
              tierRank: isVirtualShiftMatch ? 0 : 1,
              load: 0,
            });
          }
        }
      });

      crossCands.sort((a, b) => {
        if (a.tierRank !== b.tierRank) return a.tierRank - b.tierRank;
        if (a.bestPrio !== b.bestPrio) return a.bestPrio - b.bestPrio;
        return a.load - b.load;
      });

      if (crossCands.length > 0 && held.effectiveNsSid) {
        const picked = crossCands[0];
        const crossTech = picked.tech;
        const crossMeta = baseAssignments.find((a) => a.techUid === crossTech.uid && a.logicalShiftGroup);

        if (picked.mode === 'sameShift') {
          baseAssignments.forEach((a) => {
            if (a.techUid === crossTech.uid) a.isRangkap = true;
          });
          held.eligDepts.forEach((d) => {
            if (getRemainingMaxForDeptShift(d, held.sid) <= 0) return;
            pushAssignment({
              deptId: d.id,
              shiftId: held.sid,
              techUid: crossTech.uid,
              isRangkap: true,
              isCrossBuilding: true,
              logicalShiftGroup: crossMeta?.logicalShiftGroup || heldLogical,
              logicalSlotRank: crossMeta?.logicalSlotRank,
              logicalSlotTotal: crossMeta?.logicalSlotTotal,
            });
          });
        } else {
          // Relocate from Non-Shift to physical Shift 2/3 in held.building (no dual-shift presence)
          for (let i = baseAssignments.length - 1; i >= 0; i--) {
            const a = baseAssignments[i];
            if (a.techUid === crossTech.uid && a.shiftId && isNonShiftObj(getSh(a.shiftId))) {
              baseAssignments.splice(i, 1);
            }
          }
          const multiCross = held.eligDepts.length > 1;
          held.eligDepts.forEach((d) => {
            if (getRemainingMaxForDeptShift(d, held.sid) <= 0) return;
            pushAssignment({
              deptId: d.id,
              shiftId: held.sid,
              techUid: crossTech.uid,
              isRangkap: multiCross,
              isCrossBuilding: true,
              logicalShiftGroup: crossMeta?.logicalShiftGroup || heldLogical,
              logicalSlotRank: crossMeta?.logicalSlotRank,
              logicalSlotTotal: crossMeta?.logicalSlotTotal,
            });
          });
        }

        const nsSid = held.effectiveNsSid;
        const explicitNsDepts = held.allBuildingDepts.filter((d) => (activeShiftsMap[d.id] || []).includes(nsSid));
        const nsDepts = (explicitNsDepts.length > 0 ? explicitNsDepts : held.allBuildingDepts).filter(
          (d) => getRemainingMaxForDeptShift(d, nsSid) > 0
        );
        const multiNs = nsDepts.length > 1;
        held.entries.forEach(({ tech, logical, rank, total }) => {
          nsDepts.forEach((d) => {
            pushAssignment({
              deptId: d.id,
              shiftId: nsSid,
              techUid: tech.uid,
              isRangkap: multiNs,
              logicalShiftGroup: logical,
              logicalSlotRank: rank,
              logicalSlotTotal: total,
            });
          });
        });
      } else {
        const soleTech = held.entries[0].tech;
        const soleMeta = held.entries[0];
        const multiRangkap = held.eligDepts.length > 1;
        held.eligDepts.forEach((d) => {
          if (getRemainingMaxForDeptShift(d, held.sid) <= 0) return;
          pushAssignment({
            deptId: d.id,
            shiftId: held.sid,
            techUid: soleTech.uid,
            isRangkap: multiRangkap,
            logicalShiftGroup: soleMeta.logical,
            logicalSlotRank: soleMeta.rank,
            logicalSlotTotal: soleMeta.total,
          });
        });
      }
    });

  // E. Cross-Building Priority & Regular Coverage / Rangkap Lintas Gedung (Building Priority -> Dept Priority)
  const deptsForCrossCheck = activeDepts
    .filter((d) => !isBuildingMerged(d.building, stateRef))
    .sort((a, b) => {
      const bw = getBuildingPriorityWeight(b.building, stateRef) - getBuildingPriorityWeight(a.building, stateRef);
      if (bw !== 0) return bw;
      const pw = priorityTierWeight(b.priorityTier) - priorityTierWeight(a.priorityTier);
      if (pw !== 0) return pw;
      return (a.order || 999) - (b.order || 999);
    });

  const getTechLogicalMeta = (techUid: string, fallbackSh?: ShiftDefinition | null) => {
    const existing = baseAssignments.find((a) => a.techUid === techUid && a.logicalShiftGroup);
    if (existing) {
      return {
        logicalShiftGroup: existing.logicalShiftGroup,
        logicalSlotRank: existing.logicalSlotRank,
        logicalSlotTotal: existing.logicalSlotTotal,
      };
    }
    return {
      logicalShiftGroup: inferLogicalGroup(fallbackSh),
    };
  };

  deptsForCrossCheck.forEach((dept) => {
    const mm = getDeptMinMax(dept, stateRef);
    const targetMin = dept.priorityTier === 'normal' ? Math.max(1, mm.min) : mm.min;
    if (targetMin <= 0) return;

    const latestS1ForBuilding = buildingLatestS1Map.get(dept.building);
    const handledEffectiveSids = new Set<string>();

    activeShiftsMap[dept.id].forEach((rawSid) => {
      const rawSh = stateRef.shifts.find((s) => s.id === rawSid);
      // Route any earlier regular Shift 1 time to latest-starting regular Shift 1 in this building;
      // keep weekly custom Shift 1 strictly on its own shiftId.
      const sid =
        isShift1Obj(rawSh) && !customShiftIdSet.has(rawSid) && latestS1ForBuilding
          ? latestS1ForBuilding
          : rawSid;
      if (handledEffectiveSids.has(sid)) return;
      handledEffectiveSids.add(sid);

      if (countInDeptShift(dept.id, sid) >= targetMin) return;
      const targetSh = stateRef.shifts.find((s) => s.id === sid);
      const isNightOrEvening = isShift3Obj(targetSh) || isShift2Obj(targetSh);
      const hasLocalTechOnSameShift = baseAssignments.some((a) => {
        if (a.deptId && activeDepts.find((x) => x.id === a.deptId)?.building !== dept.building) return false;
        const aSh = a.shiftId ? stateRef.shifts.find((s) => s.id === a.shiftId) : null;
        return isSameWorkingShift(aSh, targetSh);
      });

      const isTechProtected = (techUid: string, checkCriticalOnly = false) =>
        baseAssignments.some((a) => {
          if (a.techUid !== techUid) return false;
          const dObj = activeDepts.find((x) => x.id === a.deptId);
          if (!dObj) return false;
          if (dObj.priorityTier === 'critical') return true;
          if (checkCriticalOnly) return false;
          const aSh = a.shiftId ? stateRef.shifts.find((s) => s.id === a.shiftId) : null;
          return Boolean(dObj.isIndependentTech && isShift1Obj(aSh));
        });

      const isTechCoveringS1IndepDept = (techUid: string) =>
        Boolean(isShift1Obj(targetSh)) &&
        baseAssignments.some((a) => {
          if (a.techUid !== techUid) return false;
          const dObj = activeDepts.find((x) => x.id === a.deptId);
          return Boolean(dObj?.isIndependentTech);
        });

      const hasLocalNonIndepTechOnSameShift = baseAssignments.some((a) => {
        if (a.deptId && activeDepts.find((x) => x.id === a.deptId)?.building !== dept.building) return false;
        const aSh = a.shiftId ? stateRef.shifts.find((s) => s.id === a.shiftId) : null;
        if (!isSameWorkingShift(aSh, targetSh)) return false;
        return !isTechCoveringS1IndepDept(a.techUid);
      });

      const isAlreadyAssignedHere = (techUid: string) =>
        baseAssignments.some((a) => a.techUid === techUid && a.deptId === dept.id && a.shiftId === sid);

      const localFallbackRank = (prio?: number) => (prio === 3 ? 0 : prio === 2 ? 1 : prio === 1 ? 2 : 3);

      // 1) Try unscheduled candidate first (for regular depts: Lintas -> P3 -> P2 -> P1)
      const unscheduledCands = getDeptTechPlacementsSorted(dept.id, stateRef, true, usedUids)
        .filter((c) => {
          if (isAlreadyAssignedHere(c.tech.uid)) return false;
          if (c.isCrossBuilding && dept.priorityTier === 'critical') {
            return isNightOrEvening || (!hasLocalTechOnSameShift && (isShift1Obj(targetSh) || isNonShiftObj(targetSh)));
          }
          return true;
        })
        .sort((a, b) => {
          if (dept.priorityTier === 'critical') return a.effectivePriority - b.effectivePriority;
          if (a.isCrossBuilding !== b.isCrossBuilding) return a.isCrossBuilding ? -1 : 1;
          if (a.isCrossBuilding && b.isCrossBuilding) return a.effectivePriority - b.effectivePriority;
          return localFallbackRank(a.placement.priority) - localFallbackRank(b.placement.priority);
        });
      if (unscheduledCands.length > 0) {
        const pickItem = unscheduledCands[0];
        usedUids.add(pickItem.tech.uid);
        pushAssignment({
          deptId: dept.id,
          shiftId: sid,
          techUid: pickItem.tech.uid,
          isCrossBuilding: pickItem.isCrossBuilding,
          logicalShiftGroup: inferLogicalGroup(targetSh),
        });
        return;
      }

      // 2) Explicit Cross-Building Placement helper FIRST on S2/S3 (or when no non-independent local tech on S1/NS)
      const allowExplicitCross =
        isNightOrEvening || (!hasLocalNonIndepTechOnSameShift && (isShift1Obj(targetSh) || isNonShiftObj(targetSh)));
      if (allowExplicitCross) {
        const explicitCrossCands = stateRef.technicians
          .filter((t) => {
            if (t.isActive === false || t.placementMode === 'flexible') return false;
            if (t.homeBuilding === dept.building) return false;
            if (isAlreadyAssignedHere(t.uid)) return false;
            if (isTechProtected(t.uid, false)) return false;
            if (!t.placements.some((p) => p.deptId === dept.id)) return false;
            return baseAssignments.some((a) => {
              if (a.techUid !== t.uid || !a.shiftId) return false;
              const aSh = stateRef.shifts.find((s) => s.id === a.shiftId);
              return isSameWorkingShift(aSh, targetSh);
            });
          })
          .sort((a, b) => {
            const aPrio = a.placements.find((p) => p.deptId === dept.id)?.priority ?? 99;
            const bPrio = b.placements.find((p) => p.deptId === dept.id)?.priority ?? 99;
            if (aPrio !== bPrio) return aPrio - bPrio;
            const aLoad = baseAssignments.filter((x) => x.techUid === a.uid).length;
            const bLoad = baseAssignments.filter((x) => x.techUid === b.uid).length;
            return aLoad - bLoad;
          });

        if (explicitCrossCands.length > 0) {
          const chosenCross = explicitCrossCands[0];
          const meta = getTechLogicalMeta(chosenCross.uid, targetSh);
          baseAssignments.forEach((a) => {
            if (a.techUid === chosenCross.uid) a.isRangkap = true;
          });
          pushAssignment({
            deptId: dept.id,
            shiftId: sid,
            techUid: chosenCross.uid,
            isRangkap: true,
            isCrossBuilding: true,
            ...meta,
          });
          return;
        }
      }

      // 3) Same-Building Non-Independent helper on same shift sorted: Lokal P3 -> Lokal P2 -> Lokal P1 -> No Placement
      if (dept.priorityTier !== 'critical') {
        const sameBgNonIndep = stateRef.technicians
          .filter((t) => {
            if (t.isActive === false || t.homeBuilding !== dept.building) return false;
            if (isAlreadyAssignedHere(t.uid)) return false;
            if (isTechCoveringS1IndepDept(t.uid)) return false;
            return baseAssignments.some((a) => {
              if (a.techUid !== t.uid || !a.shiftId) return false;
              const aSh = stateRef.shifts.find((s) => s.id === a.shiftId);
              return isSameWorkingShift(aSh, targetSh);
            });
          })
          .sort((a, b) => {
            const aRank = localFallbackRank(a.placements.find((p) => p.deptId === dept.id)?.priority);
            const bRank = localFallbackRank(b.placements.find((p) => p.deptId === dept.id)?.priority);
            if (aRank !== bRank) return aRank - bRank;
            const aLoad = baseAssignments.filter((x) => x.techUid === a.uid).length;
            const bLoad = baseAssignments.filter((x) => x.techUid === b.uid).length;
            return aLoad - bLoad;
          });
        if (sameBgNonIndep.length > 0) {
          const pickLocal = sameBgNonIndep[0];
          const meta = getTechLogicalMeta(pickLocal.uid, targetSh);
          baseAssignments.forEach((a) => {
            if (a.techUid === pickLocal.uid) a.isRangkap = true;
          });
          pushAssignment({
            deptId: dept.id,
            shiftId: sid,
            techUid: pickLocal.uid,
            isRangkap: true,
            isCrossBuilding: false,
            ...meta,
          });
          return;
        }
      }

      // 4) Same-Building Emergency Fallback (when technicians truly run out on that shift, allow Independen tech to rangkap, sorted P3->P2->P1)
      if (dept.priorityTier !== 'critical') {
        const sameBgFallback = stateRef.technicians
          .filter((t) => {
            if (t.isActive === false || t.homeBuilding !== dept.building) return false;
            if (isAlreadyAssignedHere(t.uid)) return false;
            return baseAssignments.some((a) => {
              if (a.techUid !== t.uid || !a.shiftId) return false;
              const aSh = stateRef.shifts.find((s) => s.id === a.shiftId);
              return isSameWorkingShift(aSh, targetSh);
            });
          })
          .sort((a, b) => {
            const aRank = localFallbackRank(a.placements.find((p) => p.deptId === dept.id)?.priority);
            const bRank = localFallbackRank(b.placements.find((p) => p.deptId === dept.id)?.priority);
            if (aRank !== bRank) return aRank - bRank;
            const aLoad = baseAssignments.filter((x) => x.techUid === a.uid).length;
            const bLoad = baseAssignments.filter((x) => x.techUid === b.uid).length;
            return aLoad - bLoad;
          });
        if (sameBgFallback.length > 0) {
          const pickLocal = sameBgFallback[0];
          const meta = getTechLogicalMeta(pickLocal.uid, targetSh);
          baseAssignments.forEach((a) => {
            if (a.techUid === pickLocal.uid) a.isRangkap = true;
          });
          pushAssignment({
            deptId: dept.id,
            shiftId: sid,
            techUid: pickLocal.uid,
            isRangkap: true,
            isCrossBuilding: false,
            ...meta,
          });
          return;
        }
      }

      // 5) Last-Resort Cross-Building Rangkap (Non-Critical & Non-S1-Independent on S3/S2, or emergency S1)
      const allowLastResortCross =
        isNightOrEvening || (!hasLocalTechOnSameShift && isShift1Obj(targetSh));
      if (!allowLastResortCross) return;

      const crossRangkapCands = stateRef.technicians
        .filter((t) => {
          if (t.isActive === false || t.placementMode === 'flexible') return false;
          if (t.homeBuilding === dept.building) return false;
          if (isAlreadyAssignedHere(t.uid)) return false;
          if (isTechProtected(t.uid, false)) return false;

          return baseAssignments.some((a) => {
            if (a.techUid !== t.uid || !a.shiftId) return false;
            const aSh = stateRef.shifts.find((s) => s.id === a.shiftId);
            return isSameWorkingShift(aSh, targetSh);
          });
        })
        .sort((a, b) => {
          const aCrit = criticalBuildingSet.has(a.homeBuilding) ? 1 : 0;
          const bCrit = criticalBuildingSet.has(b.homeBuilding) ? 1 : 0;
          if (aCrit !== bCrit) return aCrit - bCrit;
          const aLoad = baseAssignments.filter((x) => x.techUid === a.uid).length;
          const bLoad = baseAssignments.filter((x) => x.techUid === b.uid).length;
          return aLoad - bLoad;
        });

      if (crossRangkapCands.length > 0) {
        const chosenCross = crossRangkapCands[0];
        const meta = getTechLogicalMeta(chosenCross.uid, targetSh);
        baseAssignments.forEach((a) => {
          if (a.techUid === chosenCross.uid) a.isRangkap = true;
        });
        pushAssignment({
          deptId: dept.id,
          shiftId: sid,
          techUid: chosenCross.uid,
          isRangkap: true,
          isCrossBuilding: true,
          ...meta,
        });
      }
    });
  });

  // E2. Default Non-Shift placement for unscheduled active Flexible technicians:
  // Prioritize active buildings that currently have 0 technicians on Non-Shift.
  const defaultNsDef =
    stateRef.shifts.find((s) => isNonShiftObj(s) && s.isActive !== false) ||
    stateRef.shifts.find((s) => isNonShiftObj(s));
  if (defaultNsDef && activeDepts.length > 0) {
    const flexTechs = stateRef.technicians
      .filter((t) => t.isActive !== false && t.placementMode === 'flexible' && !usedUids.has(t.uid))
      .sort((a, b) => (a.role === 'leader' ? 1 : b.role === 'leader' ? -1 : a.empId.localeCompare(b.empId)));

    const activeBldgsForNs = [...new Set(activeDepts.map((d) => d.building))].sort((a, b) => {
      const bw = getBuildingPriorityWeight(b, stateRef) - getBuildingPriorityWeight(a, stateRef);
      return bw !== 0 ? bw : a.localeCompare(b);
    });

    const getNsShiftForBuilding = (bn: string): string => {
      const bDepts = activeDepts.filter((d) => d.building === bn);
      for (const d of bDepts) {
        const found = (activeShiftsMap[d.id] || []).find((sid) => {
          const sh = stateRef.shifts.find((s) => s.id === sid);
          return isNonShiftObj(sh);
        });
        if (found) return found;
      }
      return defaultNsDef.id;
    };

    const countNsTechsInBuilding = (bn: string): number => {
      const bDeptIds = new Set(activeDepts.filter((d) => d.building === bn).map((d) => d.id));
      const techSet = new Set<string>();
      baseAssignments.forEach((a) => {
        if (!a.shiftId) return;
        const aSh = stateRef.shifts.find((s) => s.id === a.shiftId);
        if (!isNonShiftObj(aSh)) return;
        if (a.buildingName === bn || bDeptIds.has(a.deptId)) {
          techSet.add(a.techUid);
        }
      });
      return techSet.size;
    };

    flexTechs.forEach((t) => {
      if (activeBldgsForNs.length === 0) return;
      const rankedBldgs = [...activeBldgsForNs].sort((a, b) => {
        const cntA = countNsTechsInBuilding(a);
        const cntB = countNsTechsInBuilding(b);
        const emptyA = cntA === 0 ? 0 : 1;
        const emptyB = cntB === 0 ? 0 : 1;
        if (emptyA !== emptyB) return emptyA - emptyB;
        const homeA = t.homeBuilding && t.homeBuilding !== 'ALL' && a === t.homeBuilding ? 0 : 1;
        const homeB = t.homeBuilding && t.homeBuilding !== 'ALL' && b === t.homeBuilding ? 0 : 1;
        if (homeA !== homeB) return homeA - homeB;
        if (cntA !== cntB) return cntA - cntB;
        return getBuildingPriorityWeight(b, stateRef) - getBuildingPriorityWeight(a, stateRef);
      });

      const targetBn = rankedBldgs[0];
      const nsSid = getNsShiftForBuilding(targetBn);
      const bDepts = activeDepts
        .filter((d) => d.building === targetBn)
        .sort((a, b) => (a.order || 999) - (b.order || 999));
      if (!bDepts.length) return;

      usedUids.add(t.uid);
      const isCross = Boolean(t.homeBuilding && t.homeBuilding !== 'ALL' && t.homeBuilding !== targetBn);

      if (isBuildingMerged(targetBn, stateRef)) {
        pushAssignment({
          deptId: bDepts[0].id,
          shiftId: nsSid,
          techUid: t.uid,
          isFlexible: true,
          isMergedBuildingSlot: true,
          buildingName: targetBn,
          isCrossBuilding: isCross,
          logicalShiftGroup: 'nonshift',
        });
        return;
      }

      const explicitNsDepts = bDepts.filter((d) => (activeShiftsMap[d.id] || []).includes(nsSid));
      const targetDepts = (explicitNsDepts.length > 0 ? explicitNsDepts : bDepts).filter(
        (d) => getRemainingMaxForDeptShift(d, nsSid) > 0
      );
      const isMulti = targetDepts.length > 1;
      targetDepts.forEach((d) => {
        pushAssignment({
          deptId: d.id,
          shiftId: nsSid,
          techUid: t.uid,
          isFlexible: true,
          isRangkap: isMulti,
          isCrossBuilding: isCross,
          logicalShiftGroup: 'nonshift',
        });
      });
    });
  }

  // F. Place Special Assignments (duty only; leave/cuti stays off working roster)
  specials.forEach((sa) => {
    if (sa.kind === 'leave') return;
    pushAssignment({
      slotId: sa.slotId || uid('slot'),
      deptId: sa.deptId,
      shiftId: sa.mode === 'shift' ? sa.shiftId : null,
      manualShiftLabel: sa.mode === 'manual' ? sa.manualLabel || 'Tugas Khusus' : undefined,
      manualStart: sa.mode === 'manual' ? sa.manualStart : undefined,
      manualEnd: sa.mode === 'manual' ? sa.manualEnd : undefined,
      techUid: sa.techUid,
      isSpecial: true,
      specialNote: sa.note || '',
      isCrossBuilding: false,
    });
  });

  // Collect schedule-level short rest warnings
  baseAssignments.forEach((a) => {
    if (a.shortRestWarning) {
      const t = stateRef.technicians.find((x) => x.uid === a.techUid);
      warnings.push(`${t?.name || a.techUid}: ${a.shortRestWarning}`);
    }
  });

  return {
    id: params.id || uid('sch'),
    weekNumber: wk,
    year,
    startDate: params.startDate,
    endDate: params.endDate,
    startTime: params.startTime || '22:30',
    endTime: params.endTime || '23:00',
    isCustomPeriod: Boolean(params.isCustomPeriod),
    customPeriodNote: params.customPeriodNote || '',
    deptSelections: JSON.parse(JSON.stringify(params.deptSelections)),
    ...(params.useCustomShifts || customShiftsClean.length
      ? { useCustomShifts: Boolean(params.useCustomShifts), customShifts: customShiftsClean }
      : {}),
    mergedBuildings: mergedBuildingsSnapshot,
    specialAssignments: specials,
    baseAssignments,
    swaps: params.swaps ? JSON.parse(JSON.stringify(params.swaps)) : [],
    generalNote: params.generalNote || '',
    ...(Array.isArray(params.generalNoteColumns) && params.generalNoteColumns.length > 1
      ? { generalNoteColumns: [...params.generalNoteColumns] }
      : {}),
    ...(params.generalNotePosition === 'right' ? { generalNotePosition: 'right' } : {}),
    manualNotes: params.manualNotes ? JSON.parse(JSON.stringify(params.manualNotes)) : {},
    ...(Array.isArray(params.autoCustomShiftNoteKeys) && params.autoCustomShiftNoteKeys.length > 0
      ? { autoCustomShiftNoteKeys: [...params.autoCustomShiftNoteKeys] }
      : {}),
    createdAt: new Date().toISOString(),
    warnings,
    ...(Object.keys(scheduleCanonicalRotation).length > 0 ? { canonicalRotation: scheduleCanonicalRotation } : {}),
  };
}

export interface RotationSlotDescriptor {
  logical: 'shift1' | 'shift2' | 'shift3' | 'nonshift';
  rank: number;
  total: number;
  label: string;
}

export interface BuildingRotationCycleInfo {
  building: string;
  techCount: number;
  shift1Count: number;
  hasNonShift: boolean;
  slots: RotationSlotDescriptor[];
  backwardChain: string;
  forwardChain: string;
}

export function computeBuildingRotationCycles(
  sr: AppState,
  refSchedule?: ScheduleRecord | null
): {
  buildings: BuildingRotationCycleInfo[];
  dominant: BuildingRotationCycleInfo | null;
} {
  const bGroups = getBuildingGroups(sr, true);
  const infos: BuildingRotationCycleInfo[] = [];

  bGroups.forEach(({ building, depts }) => {
    const activeTechs = new Set<string>();
    depts.forEach((d) => {
      getDeptTechPlacementsSorted(d.id, sr, true).forEach((it) => {
        if (!it.isCrossBuilding && !it.isFixed && it.tech.placementMode === 'regular') {
          activeTechs.add(it.tech.uid);
        }
      });
    });
    const N = activeTechs.size;
    if (N === 0) return;

    const deptIds = new Set(depts.map((d) => d.id));
    let slots: RotationSlotDescriptor[] = [];

    if (refSchedule) {
      const seenTechSlot = new Map<string, { logical: 'shift1' | 'shift2' | 'shift3' | 'nonshift'; rank: number; total: number }>();
      getEffectiveAssignments(refSchedule).forEach((a) => {
        if (a.isSpecial || a.isFixed || a.isFlexible) return;
        if (!(a.buildingName === building || deptIds.has(a.deptId))) return;
        if (!activeTechs.has(a.techUid) || !a.logicalShiftGroup) return;
        if (!seenTechSlot.has(a.techUid)) {
          seenTechSlot.set(a.techUid, {
            logical: a.logicalShiftGroup,
            rank: a.logicalSlotRank || 1,
            total: a.logicalSlotTotal || 1,
          });
        }
      });
      if (seenTechSlot.size === N) {
        const ringRank = (l: string, r: number) =>
          (l === 'shift3' ? 0 : l === 'shift2' ? 100 : l === 'shift1' ? 200 : 300) + r;
        const rawSlots = [...seenTechSlot.values()].sort(
          (a, b) => ringRank(a.logical, a.rank) - ringRank(b.logical, b.rank)
        );
        const s1Total = rawSlots.filter((x) => x.logical === 'shift1').length;
        const counts: Record<string, number> = { shift3: 0, shift2: 0, shift1: 0, nonshift: 0 };
        const totals: Record<string, number> = { shift3: 0, shift2: 0, shift1: 0, nonshift: 0 };
        rawSlots.forEach((x) => {
          totals[x.logical] = (totals[x.logical] || 0) + 1;
        });
        slots = rawSlots.map((x) => {
          counts[x.logical] = (counts[x.logical] || 0) + 1;
          const total = x.logical === 'shift1' ? s1Total : totals[x.logical];
          const rank = counts[x.logical];
          return {
            logical: x.logical,
            rank,
            total,
            label: formatLogicalSlotLabel(x.logical, rank, total),
          };
        });
      }
    }

    if (slots.length === 0) {
      const bMM = getBuildingMinMax(building, sr);
      const quota = Math.max(1, bMM.min || 1);
      const fixedCountInBg = (grpMatch: (sh: ShiftDefinition) => boolean) =>
        sr.technicians.filter((t) => {
          if (t.isActive === false || t.placementMode !== 'fixed') return false;
          const fd = depts.find((d) => d.id === t.fixedDeptId);
          if (!fd || fd.isIndependentTech) return false;
          const sh = sr.shifts.find((s) => s.id === t.fixedShiftId);
          return sh ? grpMatch(sh) : false;
        }).length;

      const s1Quota = Math.max(0, quota - fixedCountInBg(isShift1Obj));
      const s2Quota = Math.max(0, quota - fixedCountInBg(isShift2Obj));
      const s3Quota = Math.max(0, quota - fixedCountInBg(isShift3Obj));
      const indepCount = depts.filter((d) => Boolean(d.isIndependentTech)).length;
      const nonIndepCount = depts.filter((d) => !d.isIndependentTech).length;
      const extraIndep = nonIndepCount > 0 || fixedCountInBg(isShift1Obj) > 0 ? indepCount : Math.max(0, indepCount - s1Quota);

      const s3List: 'shift3'[] = [];
      const s2List: 'shift2'[] = [];
      const s1List: 'shift1'[] = [];
      const nsList: 'nonshift'[] = [];
      let rem = N;

      if (s1Quota > 0 && rem > 0) {
        s1List.push('shift1');
        rem--;
      }
      for (let i = 0; i < s3Quota && rem > 0; i++) {
        s3List.push('shift3');
        rem--;
      }
      for (let i = 0; i < s2Quota && rem > 0; i++) {
        s2List.push('shift2');
        rem--;
      }
      while (s1List.length < s1Quota && rem > 0) {
        s1List.push('shift1');
        rem--;
      }
      for (let i = 0; i < extraIndep && rem > 0; i++) {
        s1List.push('shift1');
        rem--;
      }
      while (rem > 0) {
        nsList.push('nonshift');
        rem--;
      }

      const raw = [...s3List, ...s2List, ...s1List, ...nsList];
      const totals: Record<string, number> = { shift3: s3List.length, shift2: s2List.length, shift1: s1List.length, nonshift: nsList.length };
      const seen: Record<string, number> = { shift3: 0, shift2: 0, shift1: 0, nonshift: 0 };
      slots = raw.map((logical) => {
        seen[logical]++;
        return {
          logical,
          rank: seen[logical],
          total: totals[logical],
          label: formatLogicalSlotLabel(logical, seen[logical], totals[logical]),
        };
      });
    }

    const labels = slots.map((s) => s.label);
    const revLabels = [...labels].reverse();
    const backwardChain = labels.length > 1 ? `${labels.join(' → ')} → ${labels[0]}` : labels[0] || '-';
    const forwardChain =
      revLabels.length > 1 ? `${revLabels.join(' → ')} → ${revLabels[0]}` : revLabels[0] || '-';

    infos.push({
      building,
      techCount: N,
      shift1Count: slots.filter((s) => s.logical === 'shift1').length,
      hasNonShift: slots.some((s) => s.logical === 'nonshift'),
      slots,
      backwardChain,
      forwardChain,
    });
  });

  const dominant =
    infos.length > 0
      ? [...infos].sort((a, b) => b.techCount - a.techCount || b.shift1Count - a.shift1Count)[0]
      : null;

  return { buildings: infos, dominant };
}

export function applyManualRotationToSavedSchedule(
  sr: AppState,
  schedule: ScheduleRecord,
  building: string,
  slotMapping: {
    oldTechUid: string;
    newTechUid: string;
    logicalShiftGroup: 'shift1' | 'shift2' | 'shift3' | 'nonshift';
    logicalSlotRank: number;
    logicalSlotTotal: number;
  }[],
  scope: 'this_week' | 'future'
): ScheduleRecord {
  const deptIds = new Set(sr.departments.filter((d) => d.building === building).map((d) => d.id));
  const techRemap = new Map<string, string>();
  const newLogicalByTech = new Map<
    string,
    { logical: 'shift1' | 'shift2' | 'shift3' | 'nonshift'; rank: number; total: number }
  >();
  slotMapping.forEach((m) => {
    techRemap.set(m.oldTechUid, m.newTechUid);
    newLogicalByTech.set(m.newTechUid, {
      logical: m.logicalShiftGroup,
      rank: m.logicalSlotRank,
      total: m.logicalSlotTotal,
    });
  });

  const nextCanonical: NonNullable<ScheduleRecord['canonicalRotation']> = {
    ...(schedule.canonicalRotation || {}),
  };

  if (scope === 'this_week') {
    slotMapping.forEach((m) => {
      if (!nextCanonical[m.oldTechUid]) {
        const origAsg = schedule.baseAssignments.find(
          (a) =>
            a.techUid === m.oldTechUid &&
            !a.isSpecial &&
            !a.isFixed &&
            (a.buildingName === building || deptIds.has(a.deptId))
        );
        if (origAsg?.logicalShiftGroup) {
          nextCanonical[m.oldTechUid] = {
            logicalShiftGroup: origAsg.logicalShiftGroup,
            logicalSlotRank: origAsg.logicalSlotRank || 1,
            logicalSlotTotal: origAsg.logicalSlotTotal || 1,
          };
        }
      }
    });
  } else {
    slotMapping.forEach((m) => {
      delete nextCanonical[m.oldTechUid];
      delete nextCanonical[m.newTechUid];
    });
  }

  const nextManualNotes = { ...(schedule.manualNotes || {}) };
  const nextBaseAssignments = schedule.baseAssignments.map((a) => {
    if (a.isSpecial || a.isFixed) return a;
    if (!(a.buildingName === building || deptIds.has(a.deptId))) return a;
    const targetUid = techRemap.get(a.techUid);
    if (!targetUid) return a;
    const newTech = sr.technicians.find((t) => t.uid === targetUid);
    const deptObj = sr.departments.find((d) => d.id === a.deptId);
    const newStableKey = makeStableKey(a.deptId, a.shiftId, targetUid, a.manualShiftLabel);
    if (a.stableKey && a.stableKey !== newStableKey && nextManualNotes[a.stableKey]) {
      nextManualNotes[newStableKey] = nextManualNotes[a.stableKey];
      delete nextManualNotes[a.stableKey];
    }
    const newMeta = newLogicalByTech.get(targetUid);
    return {
      ...a,
      techUid: targetUid,
      stableKey: newStableKey,
      isCrossBuilding: Boolean(
        newTech?.homeBuilding &&
          newTech.homeBuilding !== 'ALL' &&
          deptObj?.building &&
          newTech.homeBuilding !== deptObj.building
      ),
      logicalShiftGroup: newMeta?.logical || a.logicalShiftGroup,
      logicalSlotRank: newMeta?.rank || a.logicalSlotRank,
      logicalSlotTotal: newMeta?.total || a.logicalSlotTotal,
    };
  });

  const updated: ScheduleRecord = {
    ...schedule,
    baseAssignments: nextBaseAssignments,
    manualNotes: nextManualNotes,
  };
  if (Object.keys(nextCanonical).length > 0) {
    updated.canonicalRotation = nextCanonical;
  } else {
    delete updated.canonicalRotation;
  }
  return updated;
}

export function findVacantMinSlots(draft: ScheduleRecord, rawSr: AppState): VacantSlotInfo[] {
  const sr: AppState =
    draft.useCustomShifts && draft.customShifts?.length
      ? { ...rawSr, shifts: getScheduleShiftPool(draft, rawSr) }
      : rawSr;
  const customShiftIdSet = new Set<string>(
    draft.useCustomShifts && Array.isArray(draft.customShifts)
      ? draft.customShifts.map((s) => s.id).filter(Boolean)
      : []
  );
  const emptySlots: VacantSlotInfo[] = [];
  getBuildingGroups(sr, true).forEach((bg) => {
    const merged = isBuildingMerged(bg.building, sr);
    const bMM = getBuildingMinMax(bg.building, sr);
    const allBuildingS1 = bg.depts
      .flatMap((d) => draft.deptSelections[d.id] || [])
      .filter((sid) => isShift1Obj(sr.shifts.find((s) => s.id === sid)))
      .sort((a, b) => {
        const sa = sr.shifts.find((s) => s.id === a);
        const sb = sr.shifts.find((s) => s.id === b);
        const diff = parseTimeMins(sb?.start || '00:00') - parseTimeMins(sa?.start || '00:00');
        return diff !== 0 ? diff : (sa?.code || '').localeCompare(sb?.code || '');
      });
    const regularBuildingS1 = allBuildingS1.filter((sid) => !customShiftIdSet.has(sid));
    const latestS1Sid = regularBuildingS1[0] || allBuildingS1[0];

    if (merged) {
      const refD = bg.depts[0];
      const seenMergedSids = new Set<string>();
      sortShiftIdsByScheduleStart(draft.deptSelections[refD.id] || [], draft.startTime, sr).forEach((rawShId) => {
        const rawSh = sr.shifts.find((s) => s.id === rawShId);
        if (isNonShiftObj(rawSh)) return;
        const shId =
          isShift1Obj(rawSh) && !customShiftIdSet.has(rawShId) && latestS1Sid ? latestS1Sid : rawShId;
        if (seenMergedSids.has(shId)) return;
        seenMergedSids.add(shId);
        const cnt = draft.baseAssignments.filter(
          (a) => (a.buildingName === bg.building || bg.depts.some((d) => d.id === a.deptId)) && a.shiftId === shId
        ).length;
        if (bMM.min > 0 && cnt < bMM.min) {
          const sh = sr.shifts.find((s) => s.id === shId);
          emptySlots.push({
            deptId: refD.id,
            shiftId: shId,
            deptName: `${bg.building} (Gabungan)`,
            building: bg.building,
            priorityTier: bg.depts.some((d) => d.priorityTier === 'critical') ? 'critical' : 'priority',
            isMergedBuildingSlot: true,
            shiftLabel: formatCompactShiftLabel(sh),
            requiredMin: bMM.min,
            currentCount: cnt,
          });
        }
      });
    } else {
      bg.depts.forEach((d) => {
        const mm = getDeptMinMax(d, sr);
        if (mm.min <= 0) return;
        const seenDeptSids = new Set<string>();
        sortShiftIdsByScheduleStart(draft.deptSelections[d.id] || [], draft.startTime, sr).forEach((rawShId) => {
          const rawSh = sr.shifts.find((s) => s.id === rawShId);
          if (isNonShiftObj(rawSh)) return;
          const shId =
            isShift1Obj(rawSh) && !customShiftIdSet.has(rawShId) && latestS1Sid ? latestS1Sid : rawShId;
          if (seenDeptSids.has(shId)) return;
          seenDeptSids.add(shId);
          const cnt = draft.baseAssignments.filter((a) => a.deptId === d.id && a.shiftId === shId).length;
          if (cnt < mm.min) {
            const sh = sr.shifts.find((s) => s.id === shId);
            emptySlots.push({
              deptId: d.id,
              shiftId: shId,
              deptName: d.name,
              building: d.building,
              priorityTier: d.priorityTier,
              isMergedBuildingSlot: false,
              shiftLabel: formatCompactShiftLabel(sh),
              requiredMin: mm.min,
              currentCount: cnt,
            });
          }
        });
      });
    }
  });
  return emptySlots.sort((a, b) => priorityTierWeight(b.priorityTier) - priorityTierWeight(a.priorityTier));
}
