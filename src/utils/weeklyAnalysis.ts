import ExcelJS from 'exceljs';
import type {
  AppState,
  EffectiveAssignment,
  ScheduleRecord,
  TechLevelCategory,
  TechLevelDefinition,
  Technician,
} from '../types/schedule';
import { inferTechLevelCategory } from './defaults';
import { triggerBlobDownload } from './exportUtils';
import { formatSchedulePeriodText, getMatrixShiftMetas, splitShiftLabelAndTime } from './outputView';
import { sanitizeWorksheetStrings } from './richText';
import {
  findPreviousSchedule,
  findShiftForSchedule,
  getAssignmentShiftMeta,
  getBuildingGroups,
  getEffectiveAssignments,
  isNonShiftObj,
  isScheduleBuildingMerged,
  isShift1Obj,
  isShift2Obj,
  isShift3Obj,
  type ShiftMeta,
} from './scheduler';
import { buildTechTransitionLogs } from './transitions';

function getLogicalShiftCategory(
  sh?: { shiftGroup?: string; name?: string; code?: string } | null
): 'shift1' | 'shift2' | 'shift3' | 'nonshift' | null {
  if (!sh) return null;
  if (isShift3Obj(sh as Parameters<typeof isShift3Obj>[0])) return 'shift3';
  if (isShift2Obj(sh as Parameters<typeof isShift2Obj>[0])) return 'shift2';
  if (isShift1Obj(sh as Parameters<typeof isShift1Obj>[0])) return 'shift1';
  if (isNonShiftObj(sh as Parameters<typeof isNonShiftObj>[0])) return 'nonshift';
  return null;
}

function buildFoldedRowMatcher(
  m: ShiftMeta,
  allRows: ShiftMeta[],
  schedule: ScheduleRecord,
  state: AppState
) {
  const matchingShiftIds = new Set<string>();
  if (m.key.startsWith('sh:')) {
    matchingShiftIds.add(m.key.slice(3));
  }
  if (
    (schedule.useCustomShifts || (Array.isArray(schedule.customShifts) && schedule.customShifts.length > 0)) &&
    Array.isArray(schedule.customShifts) &&
    schedule.customShifts.length > 0 &&
    m.key.startsWith('sh:')
  ) {
    const rowSh = findShiftForSchedule(m.key.slice(3), schedule, state);
    const rowCat = getLogicalShiftCategory(rowSh);
    if (rowCat) {
      const firstRowKey = allRows.find((rm) => {
        if (!rm.key.startsWith('sh:')) return false;
        const sh = findShiftForSchedule(rm.key.slice(3), schedule, state);
        return getLogicalShiftCategory(sh) === rowCat;
      })?.key;
      if (firstRowKey === m.key) {
        schedule.customShifts.forEach((csh) => {
          if (csh && csh.id && getLogicalShiftCategory(csh) === rowCat) {
            matchingShiftIds.add(csh.id);
          }
        });
      }
    }
  }
  return {
    isSelectedForDept: (deptId: string): boolean => {
      const list = schedule.deptSelections?.[deptId] || [];
      if (matchingShiftIds.size > 0) return list.some((sid) => matchingShiftIds.has(sid));
      return m.key.startsWith('sh:') && list.includes(m.key.slice(3));
    },
    matchesAssignment: (a: EffectiveAssignment): boolean => {
      if (a.shiftId && matchingShiftIds.has(a.shiftId)) return true;
      return getAssignmentShiftMeta(a, state, schedule).key === m.key;
    },
  };
}

export type RiskSeverity = 'critical' | 'warning' | 'ok';

export interface AnalysisRiskItem {
  id: string;
  severity: RiskSeverity;
  category: string;
  title: string;
  detail: string;
}

export interface ShiftBuildingTechMini {
  uid: string;
  name: string;
  level: string;
  specialty: string;
  role: 'leader' | 'technician';
  slotCountInCell: number;
  isRangkapAny: boolean;
  isCrossBuilding: boolean;
  deptNames: string[];
}

export interface ShiftBuildingCellStats {
  building: string;
  uniqueTechCount: number;
  slotAssignments: number;
  activeDeptSlots: number;
  filledDeptSlots: number;
  vacantDeptSlots: number;
  criticalVacantSlots: number;
  specialtyCounts: Record<string, number>;
  levelCounts: Record<string, number>;
  techs: ShiftBuildingTechMini[];
}

export interface ShiftAnalysisRow {
  meta: ShiftMeta;
  shiftTitle: string;
  timeRange: string;
  isNonShift: boolean;
  totalUniqueTechs: number;
  totalSlotAssignments: number;
  totalActiveDeptSlots: number;
  totalVacantDeptSlots: number;
  specialtyCounts: Record<string, number>;
  levelCounts: Record<string, number>;
  skillCounts: Record<string, number>;
  skillBuildings: Record<string, string[]>;
  byBuilding: Record<string, ShiftBuildingCellStats>;
}

export interface SkillMatrixRow {
  category: string;
  skill: string;
  totalMasterTechs: number;
  activeScheduledTechs: number;
  perShiftCount: Record<string, number>;
}

export interface TechWeekWorkloadRow {
  uid: string;
  empId: string;
  name: string;
  role: 'leader' | 'technician';
  level: string;
  specialty: string;
  skills: string[];
  homeBuilding: string;
  status: 'Bertugas' | 'Cuti / Izin' | 'Stand-by / Belum Terjadwal';
  shiftsText: string;
  slotCount: number;
  buildingsCovered: string[];
  deptsCovered: string[];
  flags: string[];
  hasShortRest: boolean;
  loadScore: number;
}

export interface WeeklyScheduleAnalysis {
  schedule: ScheduleRecord;
  prevSchedule: ScheduleRecord | null;
  periodText: string;
  buildings: string[];
  specialties: string[];
  levels: string[];
  skillCategoriesList: string[];
  kpi: {
    activeTechTotal: number;
    assignedTechCount: number;
    leaveTechCount: number;
    standbyTechCount: number;
    specialTechCount: number;
    leaderAssignedCount: number;
    leaderTotalCount: number;
    totalActiveSlots: number;
    filledSlots: number;
    vacantSlots: number;
    criticalVacantSlots: number;
    slotFillRatePct: number;
    rangkapTechCount: number;
    multi3PlusCount: number;
    crossBuildingTechCount: number;
    backupCount: number;
    swapCount: number;
    shortRestCount: number;
  };
  deltas: {
    hasPrev: boolean;
    assignedTechDelta: number;
    filledSlotsDelta: number;
    vacantSlotsDelta: number;
    rangkapDelta: number;
    leaveDelta: number;
  };
  shiftRows: ShiftAnalysisRow[];
  skillRows: SkillMatrixRow[];
  techWorkloads: TechWeekWorkloadRow[];
  risks: AnalysisRiskItem[];
  riskSummary: { critical: number; warning: number };
}

const FALLBACK_LEVEL_RANK: Record<string, number> = {
  lead: 1,
  leader: 1,
  senior: 2,
  middle: 3,
  junior: 4,
};

export function sortLevelsByMaster(levels: string[], techLevels?: TechLevelDefinition[]): string[] {
  const rankMap = new Map<string, number>();
  (techLevels || []).forEach((item, idx) => {
    const key = item.name.trim().toLowerCase();
    if (key && !rankMap.has(key)) {
      rankMap.set(key, typeof item.order === 'number' ? item.order : idx + 1);
    }
  });
  return [...levels].sort((a, b) => {
    const ka = a.trim().toLowerCase();
    const kb = b.trim().toLowerCase();
    const ra = rankMap.get(ka) ?? (FALLBACK_LEVEL_RANK[ka] !== undefined ? 1000 + FALLBACK_LEVEL_RANK[ka] : 9999);
    const rb = rankMap.get(kb) ?? (FALLBACK_LEVEL_RANK[kb] !== undefined ? 1000 + FALLBACK_LEVEL_RANK[kb] : 9999);
    return ra !== rb ? ra - rb : a.localeCompare(b, undefined, { numeric: true });
  });
}

function getAssignmentBuilding(asg: EffectiveAssignment, state: AppState): string {
  if (asg.isMergedBuildingSlot && asg.buildingName) return asg.buildingName;
  const d = state.departments.find((x) => x.id === asg.deptId);
  return d?.building || asg.buildingName || 'Tanpa Gedung';
}

function getAssignmentDeptLabel(asg: EffectiveAssignment, state: AppState): string {
  if (asg.isMergedBuildingSlot) return `${asg.buildingName || 'Gedung'} (Gabungan)`;
  return state.departments.find((x) => x.id === asg.deptId)?.name || '-';
}

function checkIsNonShiftMeta(meta: ShiftMeta, state: AppState, schedule?: ScheduleRecord | null): boolean {
  if (meta.key.startsWith('sh:')) {
    const sh = findShiftForSchedule(meta.key.slice(3), schedule, state);
    if (sh) return isNonShiftObj(sh);
  }
  return /^(?:non[-\s]?shift\b|ns\b)/i.test((meta.groupName || meta.label).trim());
}

function computeCoreCounters(schedule: ScheduleRecord, state: AppState) {
  const eff = getEffectiveAssignments(schedule);
  const bGroups = getBuildingGroups(state, false);
  const metas = getMatrixShiftMetas(schedule, state);

  let totalActiveSlots = 0;
  let filledSlots = 0;
  let vacantSlots = 0;
  let criticalVacantSlots = 0;

  metas.forEach((m) => {
    const matcher = buildFoldedRowMatcher(m, metas, schedule, state);
    bGroups.forEach((bg) => {
      if (isScheduleBuildingMerged(schedule, bg.building, state)) {
        const refD = bg.depts[0];
        if (!refD) return;
        const deptIds = new Set(bg.depts.map((d) => d.id));
        const selected = matcher.isSelectedForDept(refD.id);
        const asgs = eff.filter(
          (a) => (a.buildingName === bg.building || deptIds.has(a.deptId)) && matcher.matchesAssignment(a)
        );
        if (selected || asgs.length > 0) {
          totalActiveSlots++;
          if (asgs.length > 0) filledSlots++;
          else {
            vacantSlots++;
            if (bg.depts.some((d) => d.priorityTier === 'critical')) criticalVacantSlots++;
          }
        }
      } else {
        bg.depts.forEach((d) => {
          const selected = matcher.isSelectedForDept(d.id);
          const asgs = eff.filter((a) => a.deptId === d.id && matcher.matchesAssignment(a));
          if (selected || asgs.length > 0) {
            totalActiveSlots++;
            if (asgs.length > 0) filledSlots++;
            else {
              vacantSlots++;
              if (d.priorityTier === 'critical') criticalVacantSlots++;
            }
          }
        });
      }
    });
  });

  const activeTechs = state.technicians.filter((t) => t.isActive !== false);
  const activeUids = new Set(activeTechs.map((t) => t.uid));
  const assignedTechUids = new Set(eff.filter((a) => activeUids.has(a.techUid)).map((a) => a.techUid));
  const leaveUids = new Set(
    (schedule.specialAssignments || [])
      .filter((sa) => sa.kind === 'leave' && activeUids.has(sa.techUid) && !assignedTechUids.has(sa.techUid))
      .map((sa) => sa.techUid)
  );

  let rangkapTechCount = 0;
  assignedTechUids.forEach((uid) => {
    const asgs = eff.filter((a) => a.techUid === uid);
    const uniqDepts = new Set(asgs.map((a) => (a.isMergedBuildingSlot ? `M:${a.buildingName}` : a.deptId)));
    if (uniqDepts.size > 1 || asgs.some((a) => a.isRangkap)) rangkapTechCount++;
  });

  return {
    assignedTechCount: assignedTechUids.size,
    leaveTechCount: leaveUids.size,
    totalActiveSlots,
    filledSlots,
    vacantSlots,
    criticalVacantSlots,
    rangkapTechCount,
  };
}

export function buildWeeklyScheduleAnalysis(schedule: ScheduleRecord, state: AppState): WeeklyScheduleAnalysis {
  const eff = getEffectiveAssignments(schedule);
  const bGroups = getBuildingGroups(state, false);
  const buildings = bGroups.map((b) => b.building);
  const metas = getMatrixShiftMetas(schedule, state);
  const activeTechs = state.technicians.filter((t) => t.isActive !== false);
  const techMap = new Map<string, Technician>(state.technicians.map((t) => [t.uid, t]));

  const prevSchedule = findPreviousSchedule(state, schedule.weekNumber, schedule.year);

  const masterLevels = state.techLevels || [];
  const masterLevelMap = new Map<string, TechLevelDefinition>();
  masterLevels.forEach((lv) => {
    const k = lv.name.trim().toLowerCase();
    if (k && !masterLevelMap.has(k)) masterLevelMap.set(k, lv);
  });

  const specialtySet = new Set<string>();
  const levelSet = new Set<string>();
  const levelKeySet = new Set<string>();
  const addLevelName = (rawName: string) => {
    const trimmed = rawName.trim();
    if (!trimmed) return;
    const k = trimmed.toLowerCase();
    if (!levelKeySet.has(k)) {
      levelKeySet.add(k);
      levelSet.add(trimmed);
    }
  };
  masterLevels.forEach((lv) => addLevelName(lv.name));
  Object.keys(state.skillCategories || {}).forEach((cat) => {
    if (cat.trim()) specialtySet.add(cat.trim());
  });
  activeTechs.forEach((t) => {
    if (t.specialty) specialtySet.add(t.specialty);
    if (t.level) addLevelName(t.level);
  });
  const specialties = [...specialtySet].sort((a, b) => a.localeCompare(b));
  const levels = sortLevelsByMaster([...levelSet], masterLevels);

  const canonicalLevelName = (rawName: string): string => {
    const trimmed = rawName.trim();
    if (!trimmed) return '';
    return masterLevelMap.get(trimmed.toLowerCase())?.name || trimmed;
  };

  const getLevelCategory = (levelName: string): TechLevelCategory => {
    const k = levelName.trim().toLowerCase();
    const mapped = masterLevelMap.get(k);
    if (mapped) return mapped.category;
    return inferTechLevelCategory(levelName);
  };

  // Build master skill list preserving category grouping
  const skillMetaList: { category: string; skill: string }[] = [];
  const seenSkills = new Set<string>();
  Object.entries(state.skillCategories || {}).forEach(([cat, list]) => {
    (list || []).forEach((sk) => {
      if (sk && !seenSkills.has(sk)) {
        seenSkills.add(sk);
        skillMetaList.push({ category: cat, skill: sk });
      }
    });
  });
  activeTechs.forEach((t) => {
    (t.skills || []).forEach((sk) => {
      if (sk && !seenSkills.has(sk)) {
        seenSkills.add(sk);
        skillMetaList.push({ category: t.specialty || 'Lainnya', skill: sk });
      }
    });
  });
  const skillCategoriesList = [...new Set(skillMetaList.map((s) => s.category))];

  // Transitions for accurate short-rest data on this schedule
  const weekTransitions = buildTechTransitionLogs(state).filter((r) => r.scheduleId === schedule.id);
  const shortRestByUid = new Map<string, number>();
  weekTransitions.forEach((tr) => {
    if (tr.shortRestHours !== null) shortRestByUid.set(tr.techUid, tr.shortRestHours);
  });

  // Track vacant slots detail for risks
  const vacantSlotDetails: {
    building: string;
    deptName: string;
    shiftTitle: string;
    isCritical: boolean;
  }[] = [];

  // Build ShiftAnalysisRow for each active shift meta (custom shifts folded into their base shift row)
  const shiftRows: ShiftAnalysisRow[] = metas.map((m) => {
    const matcher = buildFoldedRowMatcher(m, metas, schedule, state);
    const shiftParts = splitShiftLabelAndTime(m.label, m.start, m.end);
    const isNonShift = checkIsNonShiftMeta(m, state, schedule);
    const shiftAsgs = eff.filter((a) => matcher.matchesAssignment(a));

    const uniqueShiftTechs = new Set<string>();
    const specialtyCounts: Record<string, number> = {};
    const levelCounts: Record<string, number> = {};
    const skillCounts: Record<string, number> = {};
    const skillBuildingsMap = new Map<string, Set<string>>();

    specialties.forEach((sp) => (specialtyCounts[sp] = 0));
    levels.forEach((lv) => (levelCounts[lv] = 0));
    skillMetaList.forEach((sm) => {
      skillCounts[sm.skill] = 0;
      skillBuildingsMap.set(sm.skill, new Set());
    });

    shiftAsgs.forEach((a) => {
      const t = techMap.get(a.techUid);
      if (!t) return;
      const bName = getAssignmentBuilding(a, state);
      (t.skills || []).forEach((sk) => {
        if (!skillBuildingsMap.has(sk)) skillBuildingsMap.set(sk, new Set());
        skillBuildingsMap.get(sk)!.add(bName);
      });
      if (!uniqueShiftTechs.has(a.techUid)) {
        uniqueShiftTechs.add(a.techUid);
        if (t.specialty) specialtyCounts[t.specialty] = (specialtyCounts[t.specialty] || 0) + 1;
        const cLv = canonicalLevelName(t.level);
        if (cLv) levelCounts[cLv] = (levelCounts[cLv] || 0) + 1;
        (t.skills || []).forEach((sk) => {
          skillCounts[sk] = (skillCounts[sk] || 0) + 1;
        });
      }
    });

    const byBuilding: Record<string, ShiftBuildingCellStats> = {};
    let totalActiveDeptSlots = 0;
    let totalVacantDeptSlots = 0;

    bGroups.forEach((bg) => {
      let activeDeptSlots = 0;
      let filledDeptSlots = 0;
      let vacantDeptSlots = 0;
      let criticalVacantSlots = 0;
      const deptIds = new Set(bg.depts.map((d) => d.id));
      const bAsgs = shiftAsgs.filter(
        (a) =>
          (a.isMergedBuildingSlot && a.buildingName === bg.building) ||
          (!a.isMergedBuildingSlot && deptIds.has(a.deptId)) ||
          (a.isMergedBuildingSlot && !a.buildingName && deptIds.has(a.deptId))
      );

      if (isScheduleBuildingMerged(schedule, bg.building, state)) {
        const refD = bg.depts[0];
        const selected = Boolean(refD && matcher.isSelectedForDept(refD.id));
        if (selected || bAsgs.length > 0) {
          activeDeptSlots = 1;
          if (bAsgs.length > 0) filledDeptSlots = 1;
          else {
            vacantDeptSlots = 1;
            const isCrit = bg.depts.some((d) => d.priorityTier === 'critical');
            if (isCrit) criticalVacantSlots = 1;
            vacantSlotDetails.push({
              building: bg.building,
              deptName: 'Semua Bagian (Gabungan)',
              shiftTitle: shiftParts.title,
              isCritical: isCrit,
            });
          }
        }
      } else {
        bg.depts.forEach((d) => {
          const selected = matcher.isSelectedForDept(d.id);
          const dAsgs = bAsgs.filter((a) => a.deptId === d.id);
          if (selected || dAsgs.length > 0) {
            activeDeptSlots++;
            if (dAsgs.length > 0) filledDeptSlots++;
            else {
              vacantDeptSlots++;
              const isCrit = d.priorityTier === 'critical';
              if (isCrit) criticalVacantSlots++;
              vacantSlotDetails.push({
                building: bg.building,
                deptName: d.name,
                shiftTitle: shiftParts.title,
                isCritical: isCrit,
              });
            }
          }
        });
      }

      totalActiveDeptSlots += activeDeptSlots;
      totalVacantDeptSlots += vacantDeptSlots;

      const cellTechMap = new Map<string, ShiftBuildingTechMini>();
      const cellSpecCounts: Record<string, number> = {};
      const cellLevelCounts: Record<string, number> = {};

      bAsgs.forEach((a) => {
        const t = techMap.get(a.techUid);
        if (!t) return;
        const dName = getAssignmentDeptLabel(a, state);
        const existing = cellTechMap.get(t.uid);
        if (!existing) {
          cellTechMap.set(t.uid, {
            uid: t.uid,
            name: t.name,
            level: t.level,
            specialty: t.specialty,
            role: t.role,
            slotCountInCell: 1,
            isRangkapAny: Boolean(a.isRangkap),
            isCrossBuilding: Boolean(a.isCrossBuilding || (t.homeBuilding !== 'ALL' && t.homeBuilding !== bg.building)),
            deptNames: [dName],
          });
          cellSpecCounts[t.specialty] = (cellSpecCounts[t.specialty] || 0) + 1;
          const cLv = canonicalLevelName(t.level);
          if (cLv) cellLevelCounts[cLv] = (cellLevelCounts[cLv] || 0) + 1;
        } else {
          existing.slotCountInCell++;
          if (a.isRangkap) existing.isRangkapAny = true;
          if (!existing.deptNames.includes(dName)) existing.deptNames.push(dName);
        }
      });

      const techs = [...cellTechMap.values()];
      byBuilding[bg.building] = {
        building: bg.building,
        uniqueTechCount: techs.length,
        slotAssignments: bAsgs.length,
        activeDeptSlots,
        filledDeptSlots,
        vacantDeptSlots,
        criticalVacantSlots,
        specialtyCounts: cellSpecCounts,
        levelCounts: cellLevelCounts,
        techs,
      };
    });

    const skillBuildings: Record<string, string[]> = {};
    skillBuildingsMap.forEach((set, sk) => {
      skillBuildings[sk] = [...set].sort();
    });

    return {
      meta: m,
      shiftTitle: shiftParts.title,
      timeRange: shiftParts.timeRange,
      isNonShift,
      totalUniqueTechs: uniqueShiftTechs.size,
      totalSlotAssignments: shiftAsgs.length,
      totalActiveDeptSlots,
      totalVacantDeptSlots,
      specialtyCounts,
      levelCounts,
      skillCounts,
      skillBuildings,
      byBuilding,
    };
  });

  // Build Skill Matrix Rows
  const skillRows: SkillMatrixRow[] = skillMetaList.map((sm) => {
    const masterTechs = activeTechs.filter((t) => (t.skills || []).includes(sm.skill));
    const scheduledTechSet = new Set(
      eff.filter((a) => (techMap.get(a.techUid)?.skills || []).includes(sm.skill)).map((a) => a.techUid)
    );
    const perShiftCount: Record<string, number> = {};
    shiftRows.forEach((sr) => {
      perShiftCount[sr.meta.key] = sr.skillCounts[sm.skill] || 0;
    });
    return {
      category: sm.category,
      skill: sm.skill,
      totalMasterTechs: masterTechs.length,
      activeScheduledTechs: scheduledTechSet.size,
      perShiftCount,
    };
  });

  // Build Individual Tech Workload Table
  const techWorkloads: TechWeekWorkloadRow[] = activeTechs.map((t) => {
    const sp = (schedule.specialAssignments || []).find((sa) => sa.techUid === t.uid);
    const asgs = eff.filter((a) => a.techUid === t.uid);
    const shortRestHrs = shortRestByUid.get(t.uid);

    if (sp?.kind === 'leave' && !asgs.length) {
      return {
        uid: t.uid,
        empId: t.empId,
        name: t.name,
        role: t.role,
        level: t.level,
        specialty: t.specialty,
        skills: t.skills || [],
        homeBuilding: t.homeBuilding,
        status: 'Cuti / Izin',
        shiftsText: sp.leaveReason || 'Cuti / Izin',
        slotCount: 0,
        buildingsCovered: [],
        deptsCovered: [],
        flags: [sp.leaveReason || 'Cuti'],
        hasShortRest: false,
        loadScore: -1,
      };
    }

    if (!asgs.length) {
      return {
        uid: t.uid,
        empId: t.empId,
        name: t.name,
        role: t.role,
        level: t.level,
        specialty: t.specialty,
        skills: t.skills || [],
        homeBuilding: t.homeBuilding,
        status: 'Stand-by / Belum Terjadwal',
        shiftsText: '-',
        slotCount: 0,
        buildingsCovered: [],
        deptsCovered: [],
        flags: ['Stand-by'],
        hasShortRest: false,
        loadScore: 0,
      };
    }

    const shiftTitles = [...new Set(asgs.map((a) => splitShiftLabelAndTime(getAssignmentShiftMeta(a, state, schedule).label).title))];
    const buildingsCovered = [...new Set(asgs.map((a) => getAssignmentBuilding(a, state)))];
    const deptsCovered = [...new Set(asgs.map((a) => getAssignmentDeptLabel(a, state)))];
    const slotCount = deptsCovered.length;

    const flags: string[] = [];
    if (slotCount > 1) flags.push(`Rangkap ${slotCount} Bagian`);
    else if (asgs.some((a) => a.isRangkap)) flags.push('Rangkap');

    if (asgs.some((a) => a.isCrossBuilding) || (t.homeBuilding !== 'ALL' && buildingsCovered.some((b) => b !== t.homeBuilding))) {
      flags.push('Lintas Gedung');
    }
    if (asgs.some((a) => a.swappedTakenFromUid)) flags.push('Tukar Shift');
    if (asgs.some((a) => a.isSpecial)) flags.push('Tugas Khusus');
    if (asgs.some((a) => a.isBackup || a.replacingForName)) flags.push('Backup');
    if (asgs.some((a) => a.isFixed)) flags.push('Fix');
    if (t.placementMode === 'flexible') flags.push('Flexible');
    if (shortRestHrs !== undefined) flags.push(`Istirahat ${shortRestHrs}j`);

    const isNight = shiftTitles.some((s) => /shift\s*3/i.test(s));
    const loadScore =
      slotCount * 10 +
      (buildingsCovered.length > 1 ? 6 : 0) +
      (isNight ? 3 : 0) +
      (shortRestHrs !== undefined ? 4 : 0);

    return {
      uid: t.uid,
      empId: t.empId,
      name: t.name,
      role: t.role,
      level: t.level,
      specialty: t.specialty,
      skills: t.skills || [],
      homeBuilding: t.homeBuilding,
      status: 'Bertugas',
      shiftsText: shiftTitles.join(', '),
      slotCount,
      buildingsCovered,
      deptsCovered,
      flags: flags.length ? flags : ['Normal'],
      hasShortRest: shortRestHrs !== undefined,
      loadScore,
    };
  });

  techWorkloads.sort((a, b) => b.loadScore - a.loadScore || a.empId.localeCompare(b.empId));

  // KPI calculations
  const currCounters = computeCoreCounters(schedule, state);
  const prevCounters = prevSchedule ? computeCoreCounters(prevSchedule, state) : null;

  const assignedTechs = techWorkloads.filter((w) => w.status === 'Bertugas');
  const kpi = {
    activeTechTotal: activeTechs.length,
    assignedTechCount: currCounters.assignedTechCount,
    leaveTechCount: currCounters.leaveTechCount,
    standbyTechCount: techWorkloads.filter((w) => w.status === 'Stand-by / Belum Terjadwal').length,
    specialTechCount: assignedTechs.filter((w) => w.flags.includes('Tugas Khusus')).length,
    leaderAssignedCount: assignedTechs.filter((w) => w.role === 'leader').length,
    leaderTotalCount: activeTechs.filter((t) => t.role === 'leader').length,
    totalActiveSlots: currCounters.totalActiveSlots,
    filledSlots: currCounters.filledSlots,
    vacantSlots: currCounters.vacantSlots,
    criticalVacantSlots: currCounters.criticalVacantSlots,
    slotFillRatePct: Math.round((currCounters.filledSlots / Math.max(1, currCounters.totalActiveSlots)) * 100),
    rangkapTechCount: currCounters.rangkapTechCount,
    multi3PlusCount: assignedTechs.filter((w) => w.slotCount >= 3).length,
    crossBuildingTechCount: assignedTechs.filter((w) => w.flags.includes('Lintas Gedung')).length,
    backupCount: assignedTechs.filter((w) => w.flags.includes('Backup')).length,
    swapCount: schedule.swaps.length,
    shortRestCount: shortRestByUid.size,
  };

  const deltas = {
    hasPrev: Boolean(prevCounters),
    assignedTechDelta: prevCounters ? currCounters.assignedTechCount - prevCounters.assignedTechCount : 0,
    filledSlotsDelta: prevCounters ? currCounters.filledSlots - prevCounters.filledSlots : 0,
    vacantSlotsDelta: prevCounters ? currCounters.vacantSlots - prevCounters.vacantSlots : 0,
    rangkapDelta: prevCounters ? currCounters.rangkapTechCount - prevCounters.rangkapTechCount : 0,
    leaveDelta: prevCounters ? currCounters.leaveTechCount - prevCounters.leaveTechCount : 0,
  };

  // Automatic Risk & Recommendation Detection
  const risks: AnalysisRiskItem[] = [];

  // 1. Critical vacant slots
  const critVacants = vacantSlotDetails.filter((v) => v.isCritical);
  if (critVacants.length > 0) {
    risks.push({
      id: 'risk-crit-vacant',
      severity: 'critical',
      category: 'Slot Kosong Kritis',
      title: `${critVacants.length} Slot Prioritas Kritis Belum Terisi`,
      detail: critVacants.map((v) => `${v.building} (${v.deptName} · ${v.shiftTitle})`).join('; '),
    });
  }

  // 2. Non-critical vacant slots
  const normVacants = vacantSlotDetails.filter((v) => !v.isCritical);
  if (normVacants.length > 0) {
    risks.push({
      id: 'risk-norm-vacant',
      severity: 'warning',
      category: 'Slot Kosong',
      title: `${normVacants.length} Slot Aktif Masih Kosong`,
      detail: normVacants.map((v) => `${v.building} (${v.deptName} · ${v.shiftTitle})`).join('; '),
    });
  }

  // 3. Plant-wide specialty gap on active main shifts (Shift 1/2/3)
  const activePlantSpecs = specialties.filter((sp) => activeTechs.some((t) => t.specialty === sp));
  shiftRows.forEach((sr) => {
    if (sr.isNonShift || sr.totalActiveDeptSlots === 0) return;

    // Specialty 0 across whole plant on this shift
    const missingSpecsPlant = activePlantSpecs.filter((sp) => (sr.specialtyCounts[sp] || 0) === 0);
    if (missingSpecsPlant.length > 0 && sr.totalUniqueTechs > 0) {
      risks.push({
        id: `risk-spec-plant-${sr.meta.key}`,
        severity: 'warning',
        category: 'Sebaran Spesialisasi',
        title: `${sr.shiftTitle}: Tidak Ada Spesialisasi ${missingSpecsPlant.join(' & ')}`,
        detail: `Pada ${sr.shiftTitle} (${sr.totalUniqueTechs} teknisi hadir), belum ada personel dengan spesialisasi utama ${missingSpecsPlant.join(', ')} di seluruh gedung.`,
      });
    }

    // Per-building missing Senior/Mentor (only Entry-level present in a building)
    if (state.enableLevelRiskCheck !== false) {
      const mentorNames = masterLevels
        .filter((lv) => lv.category === 'senior' || lv.category === 'middle')
        .map((lv) => lv.name);
      const mentorHint = mentorNames.length ? mentorNames.slice(0, 3).join('/') : 'Senior/Kepala';

      buildings.forEach((bn) => {
        const cell = sr.byBuilding[bn];
        if (!cell || cell.activeDeptSlots === 0 || cell.uniqueTechCount === 0) return;
        const onlyEntry = cell.techs.every(
          (tc) => tc.role !== 'leader' && getLevelCategory(tc.level) === 'entry'
        );
        if (onlyEntry) {
          const presentLevels = [...new Set(cell.techs.map((x) => x.level))].join(' / ');
          risks.push({
            id: `risk-entry-only-${sr.meta.key}-${bn}`,
            severity: 'warning',
            category: 'Komposisi Level',
            title: `${bn} · ${sr.shiftTitle}: Hanya Diisi Level Dasar (${presentLevels})`,
            detail: `Personel di ${bn} (${cell.techs
              .map((x) => `${x.name} [${x.level}]`)
              .join(', ')}) seluruhnya berada di kategori Level Dasar tanpa pendamping (${mentorHint}) atau Leader di lokasi tersebut.`,
          });
        }
      });
    }

    // Specific critical skill gap on active shift where plant actually has that skill
    const missingSkillsShift = skillRows
      .filter((sk) => sk.totalMasterTechs > 0 && (sk.perShiftCount[sr.meta.key] || 0) === 0)
      .map((sk) => sk.skill);
    if (missingSkillsShift.length > 0 && sr.totalUniqueTechs > 0) {
      risks.push({
        id: `risk-skill-${sr.meta.key}`,
        severity: 'warning',
        category: 'Cakupan Skill',
        title: `${sr.shiftTitle}: ${missingSkillsShift.length} Keterampilan Belum Terwakili`,
        detail: `Tidak ada teknisi pada ${sr.shiftTitle} yang tercatat memiliki skill: ${missingSkillsShift.join(', ')}.`,
      });
    }
  });

  // 4. High workload (3+ parts or multi-building rangkap)
  const heavyTechs = assignedTechs.filter((w) => w.slotCount >= 3 || w.buildingsCovered.length >= 2);
  if (heavyTechs.length > 0) {
    risks.push({
      id: 'risk-heavy-load',
      severity: 'warning',
      category: 'Beban Rangkap / Lintas Gedung',
      title: `${heavyTechs.length} Teknisi Menangani ≥ 3 Bagian atau Lintas Gedung`,
      detail: heavyTechs
        .map((w) => `${w.name} (${w.slotCount} bagian di ${w.buildingsCovered.join(' & ')} · ${w.shiftsText})`)
        .join('; '),
    });
  }

  // 5. Short rest warnings
  if (shortRestByUid.size > 0) {
    const list: string[] = [];
    shortRestByUid.forEach((hrs, uid) => {
      const t = techMap.get(uid);
      list.push(`${t?.name || uid} (${hrs} jam)`);
    });
    risks.push({
      id: 'risk-short-rest',
      severity: 'warning',
      category: 'Transisi Istirahat',
      title: `${shortRestByUid.size} Teknisi Terkena Istirahat Singkat (< 8 Jam)`,
      detail: `Perpindahan dari Shift 3 minggu sebelumnya ke Shift 1: ${list.join(', ')}.`,
    });
  }

  // Check if any scheduled/active technician has a level name not yet registered in Master Level
  const unmappedLevels = [
    ...new Set(
      activeTechs
        .map((t) => t.level.trim())
        .filter((lv) => lv && !masterLevelMap.has(lv.toLowerCase()))
    ),
  ];
  if (unmappedLevels.length > 0) {
    risks.push({
      id: 'risk-unmapped-levels',
      severity: 'warning',
      category: 'Mapping Level',
      title: `${unmappedLevels.length} Nama Level Belum Terdaftar di Master Level`,
      detail: `Level "${unmappedLevels.join(', ')}" belum dipetakan di Master Level & Keterampilan. Daftarkan dan tentukan kategori (Senior/Menengah/Dasar) agar urutan & analisa risiko akurat.`,
    });
  }

  if (risks.length === 0) {
    risks.push({
      id: 'risk-all-good',
      severity: 'ok',
      category: 'Kondisi Optimal',
      title: 'Sebaran Teknisi & Keterampilan Minggu Ini Seimbang',
      detail: 'Seluruh slot jam kerja aktif terisi, komposisi level teknisi seimbang, dan tidak ada bentrok istirahat singkat.',
    });
  }

  const riskSummary = {
    critical: risks.filter((r) => r.severity === 'critical').length,
    warning: risks.filter((r) => r.severity === 'warning').length,
  };

  return {
    schedule,
    prevSchedule,
    periodText: formatSchedulePeriodText(schedule, state),
    buildings,
    specialties,
    levels,
    skillCategoriesList,
    kpi,
    deltas,
    shiftRows,
    skillRows,
    techWorkloads,
    risks,
    riskSummary,
  };
}

export async function exportWeeklyAnalysisToExcel(analysis: WeeklyScheduleAnalysis): Promise<void> {
  const { schedule } = analysis;
  const wb = new ExcelJS.Workbook();
  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };

  // Sheet 1: Ringkasan & Risiko
  const ws1 = wb.addWorksheet('Ringkasan & Risiko');
  ws1.mergeCells('A1:D1');
  const titleCell = ws1.getCell('A1');
  titleCell.value = `ANALISA JADWAL TEKNISI — WEEK #${schedule.weekNumber} (${schedule.year})`;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws1.getRow(1).height = 28;

  ws1.mergeCells('A2:D2');
  const subCell = ws1.getCell('A2');
  subCell.value = analysis.periodText;
  subCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF1E293B' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
  ws1.getRow(2).height = 22;

  ws1.addRow([]);
  const kpiHeader = ws1.addRow(['Metrik Utama', 'Nilai', 'Keterangan / Delta Minggu Lalu', '']);
  kpiHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  kpiHeader.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    c.border = thinBorder;
  });

  const kpiRows: [string, string | number, string][] = [
    ['Total Teknisi Aktif', analysis.kpi.activeTechTotal, `Leader: ${analysis.kpi.leaderAssignedCount}/${analysis.kpi.leaderTotalCount} bertugas`],
    ['Teknisi Bertugas', analysis.kpi.assignedTechCount, analysis.deltas.hasPrev ? `Delta vs minggu lalu: ${analysis.deltas.assignedTechDelta >= 0 ? '+' : ''}${analysis.deltas.assignedTechDelta}` : 'Minggu awal'],
    ['Cuti / Izin', analysis.kpi.leaveTechCount, analysis.deltas.hasPrev ? `Delta: ${analysis.deltas.leaveDelta >= 0 ? '+' : ''}${analysis.deltas.leaveDelta}` : '-'],
    ['Stand-by / Belum Terjadwal', analysis.kpi.standbyTechCount, '-'],
    ['Okupansi Slot Aktif', `${analysis.kpi.filledSlots} / ${analysis.kpi.totalActiveSlots} (${analysis.kpi.slotFillRatePct}%)`, `Kosong: ${analysis.kpi.vacantSlots} (Kritis: ${analysis.kpi.criticalVacantSlots})`],
    ['Teknisi Rangkap', analysis.kpi.rangkapTechCount, `Rangkap ≥3 bagian: ${analysis.kpi.multi3PlusCount} orang`],
    ['Lintas Gedung / Backup / Tukar', `${analysis.kpi.crossBuildingTechCount} lintas · ${analysis.kpi.backupCount} backup · ${analysis.kpi.swapCount} tukar`, `Istirahat <8j: ${analysis.kpi.shortRestCount} orang`],
  ];
  kpiRows.forEach(([m, v, note]) => {
    const r = ws1.addRow([m, v, note, '']);
    r.eachCell((c) => (c.border = thinBorder));
  });

  ws1.addRow([]);
  const rHdr = ws1.addRow(['Level Risiko', 'Kategori', 'Temuan', 'Detail & Rekomendasi']);
  rHdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  rHdr.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB45309' } };
    c.border = thinBorder;
  });
  analysis.risks.forEach((rk) => {
    const r = ws1.addRow([
      rk.severity === 'critical' ? 'KRITIS' : rk.severity === 'warning' ? 'PERHATIAN' : 'AMAN',
      rk.category,
      rk.title,
      rk.detail,
    ]);
    r.eachCell((c) => {
      c.border = thinBorder;
      c.alignment = { wrapText: true, vertical: 'top' };
    });
  });
  ws1.columns = [{ width: 28 }, { width: 24 }, { width: 38 }, { width: 64 }];

  // Sheet 2: Jumlah Teknisi Shift x Gedung
  const ws2 = wb.addWorksheet('Jumlah Shift x Gedung');
  ws2.addRow([
    'Jam Kerja / Shift',
    'Waktu',
    ...analysis.buildings,
    'Total Unik Pabrik',
    'Slot Terisi / Aktif',
  ]);
  ws2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws2.getRow(1).eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    c.border = thinBorder;
  });
  analysis.shiftRows.forEach((sr) => {
    const bVals = analysis.buildings.map((bn) => {
      const cell = sr.byBuilding[bn];
      if (!cell || (cell.activeDeptSlots === 0 && cell.uniqueTechCount === 0)) return '—';
      const names = cell.techs.map((t) => `${t.name} (${t.specialty}/${t.level})`).join(', ');
      return `${cell.uniqueTechCount} org (${cell.filledDeptSlots}/${cell.activeDeptSlots} slot)\n${names || 'Kosong'}`;
    });
    const r = ws2.addRow([
      sr.shiftTitle,
      sr.timeRange || '-',
      ...bVals,
      sr.totalUniqueTechs,
      `${sr.totalActiveDeptSlots - sr.totalVacantDeptSlots} / ${sr.totalActiveDeptSlots}`,
    ]);
    r.eachCell((c) => {
      c.border = thinBorder;
      c.alignment = { wrapText: true, vertical: 'top' };
    });
  });
  ws2.columns = [
    { width: 18 },
    { width: 16 },
    ...analysis.buildings.map(() => ({ width: 32 })),
    { width: 18 },
    { width: 18 },
  ];

  // Sheet 3: Persebaran Spesialisasi, Level & Skill
  const ws3 = wb.addWorksheet('Spesialisasi Level & Skill');
  ws3.addRow([
    'Shift',
    'Total Unik',
    ...analysis.specialties.map((s) => `Spesialisasi: ${s}`),
    ...analysis.levels.map((l) => `Level: ${l}`),
  ]);
  ws3.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws3.getRow(1).eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    c.border = thinBorder;
  });
  analysis.shiftRows.forEach((sr) => {
    const r = ws3.addRow([
      sr.shiftTitle,
      sr.totalUniqueTechs,
      ...analysis.specialties.map((s) => sr.specialtyCounts[s] || 0),
      ...analysis.levels.map((l) => sr.levelCounts[l] || 0),
    ]);
    r.eachCell((c) => (c.border = thinBorder));
  });

  ws3.addRow([]);
  const skHdr = ws3.addRow([
    'Kategori',
    'Keterampilan (Skill)',
    'Total Master Aktif',
    'Terjadwal Minggu Ini',
    ...analysis.shiftRows.map((sr) => sr.shiftTitle),
  ]);
  skHdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  skHdr.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    c.border = thinBorder;
  });
  analysis.skillRows.forEach((sk) => {
    const r = ws3.addRow([
      sk.category,
      sk.skill,
      sk.totalMasterTechs,
      sk.activeScheduledTechs,
      ...analysis.shiftRows.map((sr) => sk.perShiftCount[sr.meta.key] || 0),
    ]);
    r.eachCell((c) => (c.border = thinBorder));
  });
  ws3.columns = Array.from({ length: Math.max(6, 4 + analysis.shiftRows.length, 2 + analysis.specialties.length + analysis.levels.length) }, () => ({ width: 20 }));

  // Sheet 4: Beban Individu Teknisi
  const ws4 = wb.addWorksheet('Beban Teknisi');
  ws4.addRow(['ID', 'Nama', 'Peran', 'Level', 'Spesialisasi', 'Skills', 'Status', 'Shift', 'Gedung', 'Jml Bagian', 'Bagian Ditangani', 'Atribut / Catatan']);
  ws4.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws4.getRow(1).eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    c.border = thinBorder;
  });
  analysis.techWorkloads.forEach((w) => {
    const r = ws4.addRow([
      w.empId,
      w.name,
      w.role === 'leader' ? 'Leader' : 'Teknisi',
      w.level,
      w.specialty,
      w.skills.join(', ') || '-',
      w.status,
      w.shiftsText,
      w.buildingsCovered.join(', ') || '-',
      w.slotCount,
      w.deptsCovered.join(', ') || '-',
      w.flags.join(' · '),
    ]);
    r.eachCell((c) => (c.border = thinBorder));
  });
  ws4.columns = [
    { width: 11 },
    { width: 22 },
    { width: 11 },
    { width: 11 },
    { width: 14 },
    { width: 32 },
    { width: 18 },
    { width: 16 },
    { width: 20 },
    { width: 12 },
    { width: 30 },
    { width: 28 },
  ];

  sanitizeWorksheetStrings(ws1);
  sanitizeWorksheetStrings(ws2);
  sanitizeWorksheetStrings(ws3);
  sanitizeWorksheetStrings(ws4);

  const buf = await wb.xlsx.writeBuffer();
  const bl = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  triggerBlobDownload(bl, `Analisa_Jadwal_W${schedule.weekNumber}_${schedule.year}.xlsx`);
}
