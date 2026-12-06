import type {
  AppState,
  Department,
  EffectiveAssignment,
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

export function isMainShiftGroup(lbl: string): boolean {
  return /^shift\s*\d+/i.test(String(lbl || '').trim());
}

export function isShift1Obj(sh?: ShiftDefinition | null): boolean {
  return Boolean(sh && /^shift\s*1\b/i.test((sh.shiftGroup || sh.name || '').trim()));
}
export function isShift2Obj(sh?: ShiftDefinition | null): boolean {
  return Boolean(sh && /^shift\s*2\b/i.test((sh.shiftGroup || sh.name || '').trim()));
}
export function isShift3Obj(sh?: ShiftDefinition | null): boolean {
  return Boolean(sh && /^shift\s*3\b/i.test((sh.shiftGroup || sh.name || '').trim()));
}

export function priorityTierWeight(tier?: PriorityTier): number {
  if (tier === 'critical') return 3;
  if (tier === 'priority') return 2;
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
  if (dept.useCustomMinMax) {
    return {
      min: dept.minTech === null || dept.minTech === undefined ? 0 : dept.minTech,
      max: dept.maxTech === null || dept.maxTech === undefined ? Infinity : dept.maxTech,
    };
  }
  return {
    min: bs.minTech === null || bs.minTech === undefined ? 0 : bs.minTech,
    max: bs.maxTech === null || bs.maxTech === undefined ? Infinity : bs.maxTech,
  };
}

export function getBuildingMinMax(bn: string, sr: AppState): { min: number; max: number } {
  const bs = sr.buildingSettings?.[bn] || { minTech: 1, maxTech: null };
  return {
    min: bs.minTech === null || bs.minTech === undefined ? 0 : bs.minTech,
    max: bs.maxTech === null || bs.maxTech === undefined ? Infinity : bs.maxTech,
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

export function getAssignmentShiftMeta(asg: ScheduleAssignment, sr: AppState): ShiftMeta {
  if (asg.shiftId) {
    const sh = sr.shifts.find((s) => s.id === asg.shiftId);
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

export function sortShiftIdsByScheduleStart(ids: string[], startTime: string, sr: AppState): string[] {
  const ms = ids
    .map((id) => {
      const s = sr.shifts.find((x) => x.id === id);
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
    list.push({
      tech: t,
      placement: p,
      isCrossBuilding: isCross,
      isFixed: false,
      effectivePriority: isCross ? 100 + (p.priority || 3) : p.priority || 2,
      order: p.order || 999,
    });
  });

  return list.sort((a, b) => {
    if (a.isCrossBuilding !== b.isCrossBuilding) return a.isCrossBuilding ? 1 : -1;
    if (a.effectivePriority !== b.effectivePriority) return a.effectivePriority - b.effectivePriority;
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
  specialAssignments?: SpecialAssignment[];
  swaps?: ScheduleRecord['swaps'];
  generalNote?: string;
  manualNotes?: Record<string, string>;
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
export function buildScheduleRecord(stateRef: AppState, params: BuildScheduleParams): ScheduleRecord {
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
  prevEff.forEach((a) => {
    if (!a.shiftId || prevTechShiftMap.has(a.techUid)) return;
    const sh = stateRef.shifts.find((s) => s.id === a.shiftId);
    if (sh) prevTechShiftMap.set(a.techUid, sh);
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

  // A. Fixed Technicians
  stateRef.technicians
    .filter((t) => t.isActive !== false && t.placementMode === 'fixed' && !usedUids.has(t.uid))
    .forEach((t) => {
      const sids = activeShiftsMap[t.fixedDeptId];
      if (!sids || !sids.length) return;
      const chosenShift = t.fixedShiftId && sids.includes(t.fixedShiftId) ? t.fixedShiftId : sids[0];
      usedUids.add(t.uid);
      pushAssignment({
        deptId: t.fixedDeptId,
        shiftId: chosenShift,
        techUid: t.uid,
        isFixed: true,
        isCrossBuilding: false,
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
        pushAssignment({
          deptId: dept.id,
          shiftId: shId,
          techUid: item.tech.uid,
          isFixed: true,
          isCrossBuilding: false,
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
      // Auto-select best replacement:
      // 1) Same building/dept P2/P3 matching specialty -> 2) Cross-building matching dept/specialty -> 3) Leader/Flexible
      const candidates = stateRef.technicians.filter((t) => t.isActive !== false && !usedUids.has(t.uid));
      candidates.sort((a, b) => {
        const score = (t: Technician) => {
          let sc = 0;
          const pl = t.placements.find((p) => p.deptId === origDept.id);
          if (pl) sc += (4 - pl.priority) * 30;
          if (t.homeBuilding === origDept.building) sc += 25;
          if (t.specialty === absentTech.specialty) sc += 20;
          if (t.placementMode === 'flexible' && t.role === 'leader') sc += 10; // leader available if no regular backup
          else if (t.placementMode === 'flexible') sc += 15;
          return sc;
        };
        return score(b) - score(a);
      });
      replacement = candidates[0];
    }

    if (replacement) {
      usedUids.add(replacement.uid);
      pushAssignment({
        deptId: origDept.id,
        shiftId: shId,
        techUid: replacement.uid,
        isFlexible: replacement.placementMode === 'flexible',
        isCrossBuilding:
          Boolean(replacement.homeBuilding && replacement.homeBuilding !== 'ALL' && replacement.homeBuilding !== origDept.building),
        replacingForName: absentTech.name,
      });
    }
  });

  // D. Per-Building Stateful Rotation with Priority Coverage & Multi-Dept Rangkap
  const buildingList: { building: string; depts: Department[] }[] = [];
  activeDepts.forEach((d) => {
    if (!d.isFixedNoRotation) {
      let b = buildingList.find((x) => x.building === d.building);
      if (!b) {
        b = { building: d.building, depts: [] };
        buildingList.push(b);
      }
      b.depts.push(d);
    }
  });

  buildingList.forEach((bg) => {
    const isMerged = isBuildingMerged(bg.building, stateRef);
    const bMM = getBuildingMinMax(bg.building, stateRef);
    const shSet = new Set<string>();
    bg.depts.forEach((d) => activeShiftsMap[d.id].forEach((sid) => shSet.add(sid)));
    const activeSids = [...shSet];
    if (!activeSids.length) return;

    // Collect regular technicians belonging to this building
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

    const bgPool = [...poolMap.values()].sort((a, b) => {
      if (a.effectivePriority !== b.effectivePriority) return a.effectivePriority - b.effectivePriority;
      if (a.order !== b.order) return a.order - b.order;
      return a.tech.empId.localeCompare(b.tech.empId);
    });
    if (!bgPool.length) return;

    const getSh = (id: string) => stateRef.shifts.find((s) => s.id === id);
    const s1List = activeSids.filter((id) => isShift1Obj(getSh(id))).sort((a, b) => (getSh(a)?.start || '').localeCompare(getSh(b)?.start || ''));
    const s2List = activeSids.filter((id) => isShift2Obj(getSh(id))).sort((a, b) => (getSh(a)?.start || '').localeCompare(getSh(b)?.start || ''));
    const s3List = activeSids.filter((id) => isShift3Obj(getSh(id))).sort((a, b) => (getSh(a)?.start || '').localeCompare(getSh(b)?.start || ''));
    const otherList = activeSids
      .filter((id) => !s1List.includes(id) && !s2List.includes(id) && !s3List.includes(id))
      .sort((a, b) => (getSh(a)?.start || '').localeCompare(getSh(b)?.start || ''));

    const cycleShifts =
      rotDir === 'backward'
        ? [...s1List, ...s3List, ...s2List, ...otherList]
        : [...s1List, ...s2List, ...s3List, ...otherList];

    // Calculate REMAINING unmet min and REMAINING max capacity per shift in this building
    const getUnmetMinForShift = (sid: string): number => {
      if (isMerged) {
        const cur = baseAssignments.filter(
          (a) => (a.buildingName === bg.building || bg.depts.some((d) => d.id === a.deptId)) && a.shiftId === sid
        ).length;
        return Math.max(0, bMM.min - cur);
      }
      const deptsIn = bg.depts.filter((d) => activeShiftsMap[d.id].includes(sid));
      return deptsIn.reduce((sum, d) => {
        const mm = getDeptMinMax(d, stateRef);
        return sum + Math.max(0, mm.min - countInDeptShift(d.id, sid));
      }, 0);
    };

    const getHighestUnmetTierForShift = (sid: string): number => {
      const deptsIn = bg.depts.filter((d) => activeShiftsMap[d.id].includes(sid));
      let best = 0;
      deptsIn.forEach((d) => {
        const mm = getDeptMinMax(d, stateRef);
        if (countInDeptShift(d.id, sid) < mm.min) {
          best = Math.max(best, priorityTierWeight(d.priorityTier));
        }
      });
      return best;
    };

    const getRemainingMaxForShiftInBg = (sid: string): number => {
      if (isMerged) {
        if (bMM.max === Infinity) return Infinity;
        const cur = baseAssignments.filter(
          (a) => (a.buildingName === bg.building || bg.depts.some((d) => d.id === a.deptId)) && a.shiftId === sid
        ).length;
        return Math.max(0, bMM.max - cur);
      }
      return bg.depts
        .filter((d) => activeShiftsMap[d.id].includes(sid))
        .reduce((sum, d) => {
          const rem = getRemainingMaxForDeptShift(d, sid);
          return sum + (rem === Infinity ? 99 : rem);
        }, 0);
    };

    // Determine desired shift for each tech using Stateful Continuity first
    const assignmentsByShift: Record<string, Technician[]> = {};
    cycleShifts.forEach((sid) => (assignmentsByShift[sid] = []));

    const unplacedFromPrev: Technician[] = [];
    bgPool.forEach((item) => {
      const nextSid = getNextShiftForTech(item.tech.uid, cycleShifts);
      if (nextSid && assignmentsByShift[nextSid].length < getRemainingMaxForShiftInBg(nextSid)) {
        assignmentsByShift[nextSid].push(item.tech);
      } else {
        unplacedFromPrev.push(item.tech);
      }
    });

    // Place any new / previously non-rotating / displaced technicians into shifts needing coverage first
    unplacedFromPrev.forEach((tech) => {
      const candidates = [...cycleShifts].filter(
        (sid) => assignmentsByShift[sid].length < getRemainingMaxForShiftInBg(sid)
      );
      if (!candidates.length) return;
      candidates.sort((a, b) => {
        // 1. Shifts with critical/priority unmet min (where 1 tech isn't yet placed)
        const aNeed = getUnmetMinForShift(a) > 0 && assignmentsByShift[a].length === 0 ? 1 : 0;
        const bNeed = getUnmetMinForShift(b) > 0 && assignmentsByShift[b].length === 0 ? 1 : 0;
        if (aNeed !== bNeed) return bNeed - aNeed;
        const aTier = assignmentsByShift[a].length === 0 ? getHighestUnmetTierForShift(a) : 0;
        const bTier = assignmentsByShift[b].length === 0 ? getHighestUnmetTierForShift(b) : 0;
        if (aTier !== bTier) return bTier - aTier;
        // 2. Balance fewest techs assigned so far
        return assignmentsByShift[a].length - assignmentsByShift[b].length;
      });
      assignmentsByShift[candidates[0]].push(tech);
    });

    // Rebalance if an unmet critical/required shift still has 0 techs while another shift has >1 tech
    // and moving one doesn't break that donor shift's minimum coverage.
    const needyShifts = cycleShifts
      .filter((sid) => getUnmetMinForShift(sid) > 0 && assignmentsByShift[sid].length === 0)
      .sort((a, b) => getHighestUnmetTierForShift(b) - getHighestUnmetTierForShift(a));

    needyShifts.forEach((targetSid) => {
      const donors = cycleShifts
        .filter((sid) => sid !== targetSid && assignmentsByShift[sid].length > 1)
        .sort((a, b) => assignmentsByShift[b].length - assignmentsByShift[a].length);
      if (donors.length && assignmentsByShift[targetSid].length < getRemainingMaxForShiftInBg(targetSid)) {
        const donorSid = donors[0];
        const moved = assignmentsByShift[donorSid].pop();
        if (moved) {
          assignmentsByShift[targetSid].push(moved);
        }
      }
    });

    // Assign technicians on each shift to departments (matching Critical + P1->P2->P3 + smart rangkap)
    cycleShifts.forEach((sid) => {
      const entries = assignmentsByShift[sid];
      if (!entries.length) return;
      entries.forEach((t) => usedUids.add(t.uid));

      const deptsIn = bg.depts.filter((d) => activeShiftsMap[d.id].includes(sid));

      if (isMerged) {
        const primaryDept = deptsIn[0];
        entries.forEach((t) =>
          pushAssignment({
            deptId: primaryDept.id,
            shiftId: sid,
            techUid: t.uid,
            isMergedBuildingSlot: true,
            buildingName: bg.building,
          })
        );
        return;
      }

      const eligDepts = deptsIn
        .filter((d) => getRemainingMaxForDeptShift(d, sid) > 0)
        .sort((a, b) => {
          const pw = priorityTierWeight(b.priorityTier) - priorityTierWeight(a.priorityTier);
          if (pw !== 0) return pw;
          const aMin = getDeptMinMax(a, stateRef).min;
          const bMin = getDeptMinMax(b, stateRef).min;
          const aUnmet = aMin > countInDeptShift(a.id, sid) ? 1 : 0;
          const bUnmet = bMin > countInDeptShift(b.id, sid) ? 1 : 0;
          if (aUnmet !== bUnmet) return bUnmet - aUnmet;
          if (aMin !== bMin) return bMin - aMin;
          return (a.order || 999) - (b.order || 999);
        });

      if (!eligDepts.length) return;

      const pickBestTechForDept = (pool: Technician[], deptId: string): Technician => {
        let bestIdx = 0;
        let bestPrio = 999;
        pool.forEach((t, idx) => {
          const pl = (t.placements || []).find((p) => p.deptId === deptId);
          const pr = pl ? pl.priority : 50;
          if (pr < bestPrio) {
            bestPrio = pr;
            bestIdx = idx;
          }
        });
        return pool.splice(bestIdx, 1)[0];
      };

      const remTechs = [...entries];

      // Step 1: Guarantee 1 technician for each unmet dept (critical first), preferring P1 tech for that dept
      const assignedPrimaryMap = new Map<string, Technician[]>();
      eligDepts.forEach((d) => {
        if (!remTechs.length) return;
        const mm = getDeptMinMax(d, stateRef);
        if (countInDeptShift(d.id, sid) < mm.min || eligDepts.every((x) => countInDeptShift(x.id, sid) >= getDeptMinMax(x, stateRef).min)) {
          const chosen = pickBestTechForDept(remTechs, d.id);
          assignedPrimaryMap.set(d.id, [chosen]);
          pushAssignment({
            deptId: d.id,
            shiftId: sid,
            techUid: chosen.uid,
          });
        }
      });

      // Step 2: Extra technicians go to remaining open capacity (critical/priority first, then least-staffed)
      while (remTechs.length > 0) {
        const open = eligDepts
          .filter((d) => getRemainingMaxForDeptShift(d, sid) > 0)
          .sort((a, b) => {
            const cDiff = countInDeptShift(a.id, sid) - countInDeptShift(b.id, sid);
            if (cDiff !== 0) return cDiff;
            return priorityTierWeight(b.priorityTier) - priorityTierWeight(a.priorityTier);
          });
        if (!open.length) break;
        const targetDept = open[0];
        const chosen = pickBestTechForDept(remTechs, targetDept.id);
        pushAssignment({
          deptId: targetDept.id,
          shiftId: sid,
          techUid: chosen.uid,
        });
      }

      // Step 3: Targeted Multi-Dept Coverage (Rangkap) when fewer technicians than depts requiring min >= 1
      const stillUnmetDepts = eligDepts.filter((d) => {
        const mm = getDeptMinMax(d, stateRef);
        return mm.min > 0 && countInDeptShift(d.id, sid) < mm.min;
      });
      if (stillUnmetDepts.length > 0) {
        stillUnmetDepts.forEach((uDept, idx) => {
          // Pick technician already on this shift (preferring one who has placement for uDept or fewest assignments)
          const candidatesOnShift = [...entries].sort((a, b) => {
            const aHas = a.placements.some((p) => p.deptId === uDept.id) ? 0 : 1;
            const bHas = b.placements.some((p) => p.deptId === uDept.id) ? 0 : 1;
            if (aHas !== bHas) return aHas - bHas;
            const aCnt = baseAssignments.filter((x) => x.techUid === a.uid).length;
            const bCnt = baseAssignments.filter((x) => x.techUid === b.uid).length;
            return aCnt - bCnt;
          });
          const coverTech = candidatesOnShift[idx % candidatesOnShift.length];
          if (coverTech) {
            // Mark existing assignment of coverTech on this shift as isRangkap too
            baseAssignments.forEach((a) => {
              if (a.techUid === coverTech.uid && a.shiftId === sid) a.isRangkap = true;
            });
            pushAssignment({
              deptId: uDept.id,
              shiftId: sid,
              techUid: coverTech.uid,
              isRangkap: true,
            });
          }
        });
      }
    });
  });

  // E. Cross-Building Automatic Fallback for Remaining Unmet Critical / Priority Min Slots
  const unmetCriticalOrMinDepts = activeDepts
    .filter((d) => !isBuildingMerged(d.building, stateRef))
    .sort((a, b) => priorityTierWeight(b.priorityTier) - priorityTierWeight(a.priorityTier));

  unmetCriticalOrMinDepts.forEach((dept) => {
    const mm = getDeptMinMax(dept, stateRef);
    if (mm.min <= 0) return;
    activeShiftsMap[dept.id].forEach((sid) => {
      if (countInDeptShift(dept.id, sid) >= mm.min) return;
      // Find any active regular tech not yet scheduled this week who has cross-building placement for this dept
      const crossCands = getDeptTechPlacementsSorted(dept.id, stateRef, true, usedUids).filter((c) => c.isCrossBuilding);
      if (crossCands.length > 0) {
        const pick = crossCands[0].tech;
        usedUids.add(pick.uid);
        pushAssignment({
          deptId: dept.id,
          shiftId: sid,
          techUid: pick.uid,
          isCrossBuilding: true,
        });
      }
    });
  });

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
    mergedBuildings: mergedBuildingsSnapshot,
    specialAssignments: specials,
    baseAssignments,
    swaps: params.swaps ? JSON.parse(JSON.stringify(params.swaps)) : [],
    generalNote: params.generalNote || '',
    manualNotes: params.manualNotes ? JSON.parse(JSON.stringify(params.manualNotes)) : {},
    createdAt: new Date().toISOString(),
    warnings,
  };
}

export function findVacantMinSlots(draft: ScheduleRecord, sr: AppState): VacantSlotInfo[] {
  const emptySlots: VacantSlotInfo[] = [];
  getBuildingGroups(sr, true).forEach((bg) => {
    const merged = isBuildingMerged(bg.building, sr);
    const bMM = getBuildingMinMax(bg.building, sr);
    if (merged) {
      const refD = bg.depts[0];
      sortShiftIdsByScheduleStart(draft.deptSelections[refD.id] || [], draft.startTime, sr).forEach((shId) => {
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
        sortShiftIdsByScheduleStart(draft.deptSelections[d.id] || [], draft.startTime, sr).forEach((shId) => {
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
