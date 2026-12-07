import type { AppState, Department, EffectiveAssignment, ScheduleRecord, ShiftDefinition } from '../types/schedule';
import { formatDateID, getDayName } from './dates';
import {
  computeSpanDatesForWeek,
} from './dates';
import {
  formatCompactShiftLabel,
  getAssignmentShiftMeta,
  getBuildingGroups,
  getEffectiveAssignments,
  getSlotNote,
  isNonShiftObj,
  isScheduleBuildingMerged,
  isShift1Obj,
  isShift2Obj,
  isShift3Obj,
  sortShiftIdsByScheduleStart,
  sortShiftMetasByScheduleStart,
  type ShiftMeta,
} from './scheduler';

export interface DeptShiftBlock {
  key: string;
  label: string;
  groupName: string;
  start: string;
  color: string;
  assigned: EffectiveAssignment[];
}

export interface DeptBlock {
  dept: Department & { isMergedPlaceholder?: boolean };
  shiftBlocks: DeptShiftBlock[];
  totalRowsInDept: number;
}

export interface BuildingOutputGroup {
  building: string;
  isMergedBuilding: boolean;
  deptBlocks: DeptBlock[];
  totalRowsInBuilding: number;
}

export function buildModeDeptStructure(schedule: ScheduleRecord, state: AppState): BuildingOutputGroup[] {
  const eff = getEffectiveAssignments(schedule);
  const bGroups = getBuildingGroups(state, false);
  const res: BuildingOutputGroup[] = [];

  bGroups.forEach((bg) => {
    if (isScheduleBuildingMerged(schedule, bg.building, state)) {
      const deptIds = new Set(bg.depts.map((d) => d.id));
      const bAsgs = eff.filter((a) => a.buildingName === bg.building || deptIds.has(a.deptId));
      const map = new Map<string, DeptShiftBlock>();
      const refD = bg.depts[0];
      if (!refD) return;
      sortShiftIdsByScheduleStart(schedule.deptSelections[refD.id] || [], schedule.startTime, state).forEach((sid) => {
        const sh = state.shifts.find((s) => s.id === sid);
        if (sh) {
          map.set('sh:' + sid, {
            key: 'sh:' + sid,
            label: formatCompactShiftLabel(sh),
            groupName: sh.shiftGroup || sh.name,
            start: sh.start,
            color: sh.color || '#2563eb',
            assigned: [],
          });
        }
      });
      bAsgs.forEach((a) => {
        const m = getAssignmentShiftMeta(a, state);
        if (!map.has(m.key)) map.set(m.key, { ...m, assigned: [] });
        map.get(m.key)!.assigned.push(a);
      });
      const sBlocks = sortShiftMetasByScheduleStart([...map.values()], schedule.startTime);
      if (sBlocks.length) {
        const rows = sBlocks.reduce((s, b) => s + Math.max(1, b.assigned.length), 0);
        res.push({
          building: bg.building,
          isMergedBuilding: true,
          deptBlocks: [
            {
              dept: { ...refD, name: bg.building, isMergedPlaceholder: true },
              shiftBlocks: sBlocks,
              totalRowsInDept: rows,
            },
          ],
          totalRowsInBuilding: rows,
        });
      }
      return;
    }

    const dBlocks: DeptBlock[] = [];
    bg.depts.forEach((d) => {
      const deptAsgs = eff.filter((a) => a.deptId === d.id);
      const map = new Map<string, DeptShiftBlock>();
      sortShiftIdsByScheduleStart(schedule.deptSelections[d.id] || [], schedule.startTime, state).forEach((sid) => {
        const sh = state.shifts.find((s) => s.id === sid);
        if (sh) {
          map.set('sh:' + sid, {
            key: 'sh:' + sid,
            label: formatCompactShiftLabel(sh),
            groupName: sh.shiftGroup || sh.name,
            start: sh.start,
            color: sh.color || '#2563eb',
            assigned: [],
          });
        }
      });
      deptAsgs.forEach((a) => {
        const m = getAssignmentShiftMeta(a, state);
        if (!map.has(m.key)) map.set(m.key, { ...m, assigned: [] });
        map.get(m.key)!.assigned.push(a);
      });
      const sBlocks = sortShiftMetasByScheduleStart([...map.values()], schedule.startTime);
      if (sBlocks.length) {
        dBlocks.push({
          dept: d,
          shiftBlocks: sBlocks,
          totalRowsInDept: sBlocks.reduce((s, b) => s + Math.max(1, b.assigned.length), 0),
        });
      }
    });
    if (dBlocks.length) {
      res.push({
        building: bg.building,
        isMergedBuilding: false,
        deptBlocks: dBlocks,
        totalRowsInBuilding: dBlocks.reduce((s, d) => s + d.totalRowsInDept, 0),
      });
    }
  });

  return res;
}

export function getAllSortedShiftMetas(schedule: ScheduleRecord, state: AppState): ShiftMeta[] {
  const eff = getEffectiveAssignments(schedule);
  const map = new Map<string, ShiftMeta>();
  Object.values(schedule.deptSelections || {}).forEach((arr) =>
    (arr || []).forEach((sid) => {
      const sh = state.shifts.find((s) => s.id === sid);
      if (sh && !map.has('sh:' + sid)) {
        map.set('sh:' + sid, {
          key: 'sh:' + sid,
          label: formatCompactShiftLabel(sh),
          groupName: sh.shiftGroup || sh.name,
          start: sh.start,
          end: sh.end,
          color: sh.color || '#2563eb',
        });
      }
    })
  );
  eff.forEach((a) => {
    const m = getAssignmentShiftMeta(a, state);
    if (!map.has(m.key)) map.set(m.key, m);
  });

  // Ensure at least 4 core shift rows (Shift 3, Shift 2, Shift 1, Non-Shift) always appear on output,
  // falling back to the default shift definition for any missing shift category.
  const ensureDefaultShiftRow = (
    shiftMatcher: (sh: ShiftDefinition) => boolean,
    metaMatcher: (m: ShiftMeta) => boolean
  ) => {
    const exists = [...map.values()].some((m) => {
      if (m.key.startsWith('sh:')) {
        const sh = state.shifts.find((s) => s.id === m.key.slice(3));
        if (sh) return shiftMatcher(sh);
      }
      return metaMatcher(m);
    });
    if (exists) return;
    const defSh =
      state.shifts.find((s) => s.isActive !== false && shiftMatcher(s)) ||
      state.shifts.find((s) => shiftMatcher(s));
    if (defSh && !map.has('sh:' + defSh.id)) {
      map.set('sh:' + defSh.id, {
        key: 'sh:' + defSh.id,
        label: formatCompactShiftLabel(defSh),
        groupName: defSh.shiftGroup || defSh.name,
        start: defSh.start,
        end: defSh.end,
        color: defSh.color || '#2563eb',
      });
    }
  };

  ensureDefaultShiftRow(isShift3Obj, (m) => /^(?:shift\s*3\b|s3\b)/i.test((m.groupName || m.label).trim()));
  ensureDefaultShiftRow(isShift2Obj, (m) => /^(?:shift\s*2\b|s2\b)/i.test((m.groupName || m.label).trim()));
  ensureDefaultShiftRow(isShift1Obj, (m) => /^(?:shift\s*1\b|s1\b)/i.test((m.groupName || m.label).trim()));
  ensureDefaultShiftRow(isNonShiftObj, (m) => /^(?:non[-\s]?shift\b|ns\b)/i.test((m.groupName || m.label).trim()));

  return sortShiftMetasByScheduleStart([...map.values()], schedule.startTime);
}

export interface ShiftOutputBuildingBlock {
  building: string;
  isMergedBuilding: boolean;
  deptBlocks: {
    dept: { id: string; name: string };
    assigned: EffectiveAssignment[];
    rowSpan: number;
  }[];
  rowSpan: number;
}

export interface ShiftOutputGroup {
  shiftMeta: ShiftMeta;
  buildingBlocks: ShiftOutputBuildingBlock[];
  rowSpan: number;
}

export function buildModeShiftStructure(schedule: ScheduleRecord, state: AppState): ShiftOutputGroup[] {
  const eff = getEffectiveAssignments(schedule);
  const metas = getAllSortedShiftMetas(schedule, state);
  const bGroups = getBuildingGroups(state, false);
  const res: ShiftOutputGroup[] = [];

  metas.forEach((m) => {
    const bBlocks: ShiftOutputBuildingBlock[] = [];
    bGroups.forEach((bg) => {
      if (isScheduleBuildingMerged(schedule, bg.building, state)) {
        const deptIds = new Set(bg.depts.map((d) => d.id));
        const refD = bg.depts[0];
        if (!refD) return;
        const chk = m.key.startsWith('sh:') && (schedule.deptSelections[refD.id] || []).includes(m.key.slice(3));
        const asg = eff.filter(
          (a) => (a.buildingName === bg.building || deptIds.has(a.deptId)) && getAssignmentShiftMeta(a, state).key === m.key
        );
        if (chk || asg.length) {
          bBlocks.push({
            building: bg.building,
            isMergedBuilding: true,
            deptBlocks: [{ dept: { id: refD.id, name: 'Semua Bagian (Gabungan)' }, assigned: asg, rowSpan: Math.max(1, asg.length) }],
            rowSpan: Math.max(1, asg.length),
          });
        }
        return;
      }
      const deptEntries: { dept: Department; assigned: EffectiveAssignment[]; sig: string }[] = [];
      bg.depts.forEach((d) => {
        const chk = m.key.startsWith('sh:') && (schedule.deptSelections[d.id] || []).includes(m.key.slice(3));
        const asg = eff.filter((a) => a.deptId === d.id && getAssignmentShiftMeta(a, state).key === m.key);
        if (!chk && !asg.length) return;
        const sig = !asg.length ? 'EMPTY' : 'TECHS:' + [...new Set(asg.map((a) => a.techUid))].sort().join(',');
        deptEntries.push({ dept: d, assigned: asg, sig });
      });
      if (!deptEntries.length) return;
      const grouped: { sig: string; dept: Department; deptNames: string[]; assigned: EffectiveAssignment[]; rowSpan: number }[] = [];
      deptEntries.forEach((ent) => {
        const found = ent.sig !== 'EMPTY' && grouped.find((g) => g.sig === ent.sig);
        if (found) found.deptNames.push(ent.dept.name);
        else {
          grouped.push({
            sig: ent.sig,
            dept: ent.dept,
            deptNames: [ent.dept.name],
            assigned: ent.assigned,
            rowSpan: Math.max(1, ent.assigned.length),
          });
        }
      });
      const dBlocks = grouped.map((g) => ({
        dept: { id: g.dept.id, name: g.deptNames.join(', ') },
        assigned: g.assigned,
        rowSpan: g.rowSpan,
      }));
      bBlocks.push({
        building: bg.building,
        isMergedBuilding: false,
        deptBlocks: dBlocks,
        rowSpan: dBlocks.reduce((s, d) => s + d.rowSpan, 0),
      });
    });
    res.push({
      shiftMeta: m,
      buildingBlocks: bBlocks,
      rowSpan: bBlocks.length ? bBlocks.reduce((s, b) => s + b.rowSpan, 0) : 1,
    });
  });

  return res;
}

export interface MatrixRun {
  span: number;
  sig: string;
  depts: (Department & { isMergedPlaceholder?: boolean })[];
  asgs: (EffectiveAssignment & { mergedDeptNames?: string[] })[];
}

export function buildMatrixRowRuns(
  schedule: ScheduleRecord,
  meta: ShiftMeta,
  buildingData: BuildingOutputGroup[],
  effective: EffectiveAssignment[],
  state: AppState
): MatrixRun[] {
  const runs: MatrixRun[] = [];
  buildingData.forEach((bg) => {
    if (bg.isMergedBuilding) {
      const refD = bg.deptBlocks[0].dept;
      const deptIds = new Set(state.departments.filter((d) => d.building === bg.building).map((d) => d.id));
      const chk = meta.key.startsWith('sh:') && (schedule.deptSelections[refD.id] || []).includes(meta.key.slice(3));
      const asgs = effective.filter(
        (a) => (a.buildingName === bg.building || deptIds.has(a.deptId)) && getAssignmentShiftMeta(a, state).key === meta.key
      );
      const sig = !chk && !asgs.length ? 'INACTIVE' : !asgs.length ? 'EMPTY' : 'TECHS:' + [...new Set(asgs.map((a) => a.techUid))].sort().join(',');
      runs.push({ span: 1, sig, depts: [refD], asgs });
      return;
    }

    const descList = bg.deptBlocks.map((db) => {
      const d = db.dept;
      const chk = meta.key.startsWith('sh:') && (schedule.deptSelections[d.id] || []).includes(meta.key.slice(3));
      const asgs = effective.filter((a) => a.deptId === d.id && getAssignmentShiftMeta(a, state).key === meta.key);
      const sig = !chk && !asgs.length ? 'INACTIVE' : !asgs.length ? 'EMPTY' : 'TECHS:' + [...new Set(asgs.map((a) => a.techUid))].sort().join(',');
      return { dept: d, chk, asgs, sig };
    });

    let i = 0;
    while (i < descList.length) {
      let j = i + 1;
      while (j < descList.length && descList[j].sig === descList[i].sig) j++;
      const mm = new Map<string, EffectiveAssignment & { mergedDeptNames?: string[] }>();
      descList.slice(i, j).forEach((x) =>
        x.asgs.forEach((a) => {
          if (!mm.has(a.techUid)) {
            mm.set(a.techUid, { ...a, mergedDeptNames: [x.dept.name] });
          } else {
            const c = mm.get(a.techUid)!;
            if (c.mergedDeptNames && !c.mergedDeptNames.includes(x.dept.name)) c.mergedDeptNames.push(x.dept.name);
            if (a.isSpecial) c.isSpecial = true;
            if (a.isBackup) c.isBackup = true;
            if (a.isFixed) c.isFixed = true;
            if (a.isFlexible) c.isFlexible = true;
            if (a.swappedTakenFromUid) {
              c.swappedTakenFromUid = a.swappedTakenFromUid;
              c.swappedFromDeptId = a.swappedFromDeptId;
              c.swapNote = a.swapNote;
            }
          }
        })
      );
      runs.push({
        span: j - i,
        sig: descList[i].sig,
        depts: descList.slice(i, j).map((x) => x.dept),
        asgs: [...mm.values()],
      });
      i = j;
    }
  });
  return runs;
}

export function formatSchedulePeriodText(sch: ScheduleRecord | null, state: AppState): string {
  if (!sch) return 'Periode: -';
  const span = computeSpanDatesForWeek(sch.weekNumber, sch.year, state.scheduleSpanConfig, state.shifts);
  const sD = sch.isCustomPeriod ? getDayName(sch.startDate) : span.startDayName;
  const eD = sch.isCustomPeriod ? getDayName(sch.endDate) : span.endDayName;
  return `${sD}, ${formatDateID(sch.startDate)} (${sch.startTime || '-'}) s/d ${eD}, ${formatDateID(sch.endDate)} (${sch.endTime || '-'})${
    sch.isCustomPeriod ? ' · Periode Khusus' + (sch.customPeriodNote ? ` (${sch.customPeriodNote})` : '') : ''
  }`;
}

export function formatAssignmentTags(
  asg: EffectiveAssignment,
  curDeptId: string,
  schedule: ScheduleRecord,
  state: AppState,
  spanCount = 1
): { prefix: string; techName: string; tags: string[]; isSwapped: boolean } {
  const tech = state.technicians.find((t) => t.uid === asg.techUid);
  const isSwapped = Boolean(asg.swappedTakenFromUid);
  const mn = getSlotNote(schedule, asg);
  const tags: string[] = [];

  if (tech?.role === 'leader') tags.push('Leader');
  if (spanCount > 1) tags.push(`Rangkap ${spanCount} bagian`);
  else if (asg.isRangkap && !asg.isSpecial) tags.push('Rangkap');
  if (asg.isSpecial) tags.push(`Khusus${asg.specialNote ? ': ' + asg.specialNote : ''}`);
  if (asg.isFixed && !asg.isSpecial) tags.push('Fix');
  if (asg.isFlexible && !asg.isSpecial) tags.push('Flexible');
  if (asg.replacingForName) tags.push(`Pengganti ${asg.replacingForName}`);
  if (asg.isBackup && spanCount === 1) tags.push(asg.backupMode === 'move' ? 'Alih Tugas' : 'Backup');
  if (asg.isCrossBuilding && !isSwapped && !asg.isSpecial) tags.push(`Lintas (${tech?.homeBuilding || '-'})`);
  if (asg.logicalShiftGroup && asg.logicalShiftGroup !== 'nonshift') {
    const shObj = asg.shiftId ? state.shifts.find((s) => s.id === asg.shiftId) : null;
    const actualGrp = (shObj?.shiftGroup || shObj?.name || '').toLowerCase().replace(/\s+/g, '');
    const labelNum = asg.logicalShiftGroup.replace('shift', 'Shift ');
    if (actualGrp !== asg.logicalShiftGroup) {
      const rankSuffix =
        asg.logicalSlotTotal && asg.logicalSlotTotal > 1 && asg.logicalSlotRank
          ? ` (${asg.logicalSlotRank})`
          : '';
      tags.push(`Posisi Rotasi: ${labelNum}${rankSuffix}`);
    } else if (asg.logicalSlotTotal && asg.logicalSlotTotal > 1 && asg.logicalSlotRank) {
      tags.push(`Rotasi ${labelNum} (${asg.logicalSlotRank})`);
    }
  }
  if (asg.shortRestWarning) tags.push(asg.shortRestWarning);
  if (isSwapped) {
    const partner = state.technicians.find((t) => t.uid === asg.swappedTakenFromUid);
    const fd = state.departments.find((d) => d.id === asg.swappedFromDeptId);
    tags.push(
      `Tukar (${partner?.name || '?'}${fd && asg.swappedFromDeptId !== curDeptId ? ' - ' + fd.name : ''})${
        asg.swapNote ? ': ' + asg.swapNote : ''
      }`
    );
  }
  if (mn) tags.push(`Catatan: ${mn}`);

  const prefix = isSwapped ? '⇄ ' : asg.isSpecial ? '★ ' : asg.isFixed ? '📌 ' : asg.isBackup ? '🛡 ' : '';
  return { prefix, techName: tech?.name || '-', tags, isSwapped };
}
