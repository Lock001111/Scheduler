import type {
  AppState,
  OvertimeDayType,
  OvertimeLogEntry,
  PriorityTier,
  ScheduleOvertimeAssignment,
  ScheduleOvertimePlan,
  ScheduleRecord,
  ShiftDefinition,
} from '../types/schedule';
import { appendScheduleChangeLog } from './activityLogger';
import {
  addDaysISO,
  computeDurationHours,
  computeSpanDurationHours,
  diffCalendarDays,
  formatDateID,
  getDateForWeekDay,
  getDayName,
  getISOWeekInfoFromDate,
  uid,
} from './dates';
import { stripRichText } from './richText';
import {
  formatCompactShiftLabel,
  getBuildingGroups,
  isBuildingMerged,
  priorityTierWeight,
  sortShiftIdsByScheduleStart,
} from './scheduler';

export const WEEK_DAY_OPTIONS: OvertimeDayType[] = [
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
  'Minggu',
];

export interface OvertimeSlotDescriptor {
  slotKey: string;
  deptId: string;
  deptIds: string[];
  deptLabel: string;
  buildingName: string;
  isMergedBuildingSlot: boolean;
  priorityTier: PriorityTier;
  shiftId: string;
  shiftLabel: string;
  startTime: string;
  endTime: string;
}

export interface TechYearlyOvertimeStat {
  count: number;
  hours: number;
  saturdayCount: number;
  sundayCount: number;
}

export function getTechYearlyOvertimeStats(
  state: AppState,
  year: number
): Record<string, TechYearlyOvertimeStat> {
  const map: Record<string, TechYearlyOvertimeStat> = {};
  (state.overtimeLogs || []).forEach((l) => {
    if (l.year !== year || l.status === 'Dibatalkan') return;
    if (!map[l.techUid]) {
      map[l.techUid] = { count: 0, hours: 0, saturdayCount: 0, sundayCount: 0 };
    }
    const cur = map[l.techUid];
    cur.count += 1;
    cur.hours = Math.round((cur.hours + (l.durationHours || 0)) * 10) / 10;
    if (l.dayType === 'Sabtu') cur.saturdayCount += 1;
    if (l.dayType === 'Minggu') cur.sundayCount += 1;
  });
  return map;
}

export function getDefaultOvertimeWindowForDay(
  weekNumber: number,
  year: number,
  dayType: OvertimeDayType = 'Sabtu'
): { startDate: string; startTime: string; endDate: string; endTime: string } {
  const dayDate = getDateForWeekDay(weekNumber, year, dayType);
  return {
    startDate: dayDate,
    startTime: '07:00',
    endDate: dayDate,
    endTime: '23:00',
  };
}

export function validateOvertimeWindow(
  startDate: string,
  startTime: string,
  endDate: string,
  endTime: string
): { ok: boolean; error?: string; durationHours: number } {
  if (!startDate || !endDate || !startTime || !endTime) {
    return {
      ok: false,
      error: 'Lengkapi tanggal dan jam mulai serta selesai lembur.',
      durationHours: 0,
    };
  }
  const dayDiff = diffCalendarDays(startDate, endDate);
  if (dayDiff < 0) {
    return {
      ok: false,
      error: 'Tanggal selesai lembur tidak boleh lebih awal dari tanggal mulai.',
      durationHours: 0,
    };
  }
  if (dayDiff > 1) {
    return {
      ok: false,
      error: 'Jadwal lembur hanya diperbolehkan maksimal 1 hari (atau lintas 1 malam, misal Jumat 22:30 – Sabtu 23:00).',
      durationHours: 0,
    };
  }
  const hours = computeSpanDurationHours(startDate, startTime, endDate, endTime);
  if (hours <= 0) {
    return {
      ok: false,
      error: 'Jam selesai lembur harus lebih besar dari jam mulai.',
      durationHours: 0,
    };
  }
  if (hours > 25) {
    return {
      ok: false,
      error: `Durasi rentang lembur (${hours} jam) melebihi batas 1 hari operasional (maksimal 25 jam, misal 22:30 s/d 23:00 esok hari).`,
      durationHours: hours,
    };
  }
  return { ok: true, durationHours: hours };
}

export function formatOvertimePlanPeriod(plan: ScheduleOvertimePlan): string {
  const sDay = getDayName(plan.startDate);
  const eDay = getDayName(plan.endDate);
  if (plan.startDate === plan.endDate) {
    return `${sDay || plan.dayType}, ${formatDateID(plan.startDate)} (${plan.startTime} – ${plan.endTime})`;
  }
  return `${sDay}, ${formatDateID(plan.startDate)} (${plan.startTime}) s/d ${eDay}, ${formatDateID(plan.endDate)} (${plan.endTime})`;
}

export function getDistinctShiftKeysFromPlan(plan: ScheduleOvertimePlan): string[] {
  const keys = new Set<string>();
  plan.assignments.forEach((a) => {
    keys.add(a.shiftId || `${a.shiftLabel}::${a.startTime}-${a.endTime}`);
  });
  return [...keys];
}

function joinListWithAmpersand(items: string[]): string {
  if (items.length <= 1) return items[0] || '';
  if (items.length === 2) return `${items[0]} & ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} & ${items[items.length - 1]}`;
}

export interface GroupedOvertimeBuildingArea {
  buildingName: string;
  deptLabels: string[];
  hasMergedSlot: boolean;
  lineText: string;
}

export interface GroupedOvertimeAssignment {
  key: string;
  shiftKey: string;
  shiftId: string;
  shiftLabel: string;
  startTime: string;
  endTime: string;
  techUid: string;
  assignmentIds: string[];
  logIds: string[];
  buildingAreas: GroupedOvertimeBuildingArea[];
  isMultiBuilding: boolean;
  isRangkap: boolean;
  inlineAreaText: string;
  tableAreaLines: string[];
  singleDeptId: string;
  logBuilding: string;
  note: string;
  assignments: ScheduleOvertimeAssignment[];
}

export function groupOvertimeAssignmentsForDisplay(
  plan: ScheduleOvertimePlan
): GroupedOvertimeAssignment[] {
  const groups = new Map<string, ScheduleOvertimeAssignment[]>();
  const order: string[] = [];

  (plan.assignments || []).forEach((asg) => {
    const shiftKey = asg.shiftId || `${asg.shiftLabel}::${asg.startTime}-${asg.endTime}`;
    const techKey = asg.techUid || `__empty__:${asg.id}`;
    const key = `${shiftKey}::${techKey}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)!.push(asg);
  });

  return order.map((key) => {
    const list = groups.get(key)!;
    const first = list[0];
    const shiftKey = first.shiftId || `${first.shiftLabel}::${first.startTime}-${first.endTime}`;

    // Group by building preserving first-seen order
    const bldgMap = new Map<string, { deptLabels: string[]; hasMergedSlot: boolean }>();
    const bldgOrder: string[] = [];
    list.forEach((asg) => {
      const bName = (asg.buildingName || '-').trim() || '-';
      if (!bldgMap.has(bName)) {
        bldgMap.set(bName, { deptLabels: [], hasMergedSlot: false });
        bldgOrder.push(bName);
      }
      const bucket = bldgMap.get(bName)!;
      if (asg.isMergedBuildingSlot) {
        bucket.hasMergedSlot = true;
        if (!bucket.deptLabels.includes('Gabungan')) {
          bucket.deptLabels.push('Gabungan');
        }
      } else {
        const dLabel = (asg.deptLabel || '-').trim() || '-';
        if (!bucket.deptLabels.includes(dLabel)) {
          bucket.deptLabels.push(dLabel);
        }
      }
    });

    const buildingAreas: GroupedOvertimeBuildingArea[] = bldgOrder.map((bName) => {
      const bucket = bldgMap.get(bName)!;
      const onlyMerged = bucket.hasMergedSlot && bucket.deptLabels.length === 1 && bucket.deptLabels[0] === 'Gabungan';
      const lineText = onlyMerged
        ? `${bName} (Gabungan)`
        : `${bName} - ${joinListWithAmpersand(bucket.deptLabels)}`;
      return {
        buildingName: bName,
        deptLabels: bucket.deptLabels,
        hasMergedSlot: bucket.hasMergedSlot,
        lineText,
      };
    });

    const isMultiBuilding = buildingAreas.length > 1;
    const totalDepts = buildingAreas.reduce((sum, ba) => sum + ba.deptLabels.length, 0);
    const isRangkap = list.length > 1 || totalDepts > 1;

    // Single-line text (for non-table mode): join buildings with ' & '
    const inlineAreaText = isMultiBuilding
      ? buildingAreas
          .map((ba) => {
            const onlyMerged =
              ba.hasMergedSlot && ba.deptLabels.length === 1 && ba.deptLabels[0] === 'Gabungan';
            return onlyMerged
              ? `${ba.buildingName} (Gabungan)`
              : `${ba.buildingName} (${joinListWithAmpersand(ba.deptLabels)})`;
          })
          .join(' & ')
      : buildingAreas[0]?.lineText || '-';

    // Multi-line text (for table mode cell): one line per building
    const tableAreaLines = buildingAreas.map((ba) => ba.lineText);

    // Deduplicate notes preserving rich text if single unique note
    const seenPlain = new Set<string>();
    const uniqueNotes: string[] = [];
    list.forEach((asg) => {
      const raw = asg.note?.trim() || '';
      if (!raw) return;
      const plain = stripRichText(raw).trim();
      if (!plain || seenPlain.has(plain)) return;
      seenPlain.add(plain);
      uniqueNotes.push(raw);
    });
    const note = uniqueNotes.length <= 1 ? uniqueNotes[0] || '' : uniqueNotes.join('\n');

    const singleAsg = list.length === 1 ? list[0] : null;
    const singleDeptId = singleAsg && !singleAsg.isMergedBuildingSlot ? singleAsg.deptId : '';
    const logBuilding = isMultiBuilding
      ? buildingAreas.map((ba) => ba.buildingName).join(' & ')
      : buildingAreas[0]?.buildingName || '-';

    return {
      key,
      shiftKey,
      shiftId: first.shiftId,
      shiftLabel: first.shiftLabel,
      startTime: first.startTime,
      endTime: first.endTime,
      techUid: first.techUid,
      assignmentIds: list.map((a) => a.id),
      logIds: list.map((a) => a.logId).filter(Boolean),
      buildingAreas,
      isMultiBuilding,
      isRangkap,
      inlineAreaText,
      tableAreaLines,
      singleDeptId,
      logBuilding,
      note,
      assignments: list,
    };
  });
}

export function buildOvertimeSlotDescriptors(
  deptSelections: Record<string, string[]>,
  shiftPool: ShiftDefinition[],
  state: AppState
): OvertimeSlotDescriptor[] {
  const bGroups = getBuildingGroups(state, true);
  const shiftMap = new Map(shiftPool.map((s) => [s.id, s]));
  const rawSlots: Array<{ prio: number; bldgOrder: number; deptOrder: number; slot: OvertimeSlotDescriptor }> = [];

  bGroups.forEach((bg, bIdx) => {
    if (isBuildingMerged(bg.building, state)) {
      const refDept = bg.depts[0];
      if (!refDept) return;
      const allSelectedIds = new Set<string>();
      bg.depts.forEach((d) => (deptSelections[d.id] || []).forEach((sid) => allSelectedIds.add(sid)));
      const sortedShiftIds = sortShiftIdsByScheduleStart([...allSelectedIds], '22:30', state);
      const maxPrio = Math.max(...bg.depts.map((d) => priorityTierWeight(d.priorityTier)));
      const tier: PriorityTier =
        bg.depts.some((d) => d.priorityTier === 'critical')
          ? 'critical'
          : bg.depts.some((d) => d.priorityTier === 'priority')
            ? 'priority'
            : 'normal';

      sortedShiftIds.forEach((sid) => {
        const sh = shiftMap.get(sid);
        if (!sh) return;
        rawSlots.push({
          prio: maxPrio,
          bldgOrder: bIdx,
          deptOrder: 0,
          slot: {
            slotKey: `${bg.building}::__MERGED__::${sid}`,
            deptId: refDept.id,
            deptIds: bg.depts.map((d) => d.id),
            deptLabel: `${bg.building} (Gabungan: ${bg.depts.map((d) => d.name).join(', ')})`,
            buildingName: bg.building,
            isMergedBuildingSlot: true,
            priorityTier: tier,
            shiftId: sid,
            shiftLabel: formatCompactShiftLabel(sh),
            startTime: sh.start,
            endTime: sh.end,
          },
        });
      });
      return;
    }

    bg.depts.forEach((d, dIdx) => {
      const selected = deptSelections[d.id] || [];
      if (!selected.length) return;
      const sortedShiftIds = sortShiftIdsByScheduleStart(selected, '22:30', state);
      sortedShiftIds.forEach((sid) => {
        const sh = shiftMap.get(sid);
        if (!sh) return;
        rawSlots.push({
          prio: priorityTierWeight(d.priorityTier),
          bldgOrder: bIdx,
          deptOrder: dIdx,
          slot: {
            slotKey: `${d.id}::${sid}`,
            deptId: d.id,
            deptIds: [d.id],
            deptLabel: d.name,
            buildingName: d.building,
            isMergedBuildingSlot: false,
            priorityTier: d.priorityTier,
            shiftId: sid,
            shiftLabel: formatCompactShiftLabel(sh),
            startTime: sh.start,
            endTime: sh.end,
          },
        });
      });
    });
  });

  rawSlots.sort((a, b) => a.bldgOrder - b.bldgOrder || b.prio - a.prio || a.deptOrder - b.deptOrder);
  return rawSlots.map((x) => x.slot);
}

/**
 * Replaces all OvertimeLogEntry records linked to `schedule.id` from `schedule.overtimes`,
 * preserving standalone logs and logs from other schedules intact.
 */
export function syncScheduleOvertimesToLogs(
  schedule: ScheduleRecord,
  currentLogs: OvertimeLogEntry[] = []
): OvertimeLogEntry[] {
  const existingById = new Map(currentLogs.map((l) => [l.id, l]));
  const existingByAsgId = new Map<string, OvertimeLogEntry>();
  currentLogs.forEach((l) => {
    if (l.sourceScheduleId !== schedule.id) return;
    if (l.sourceOvertimeAssignmentId) {
      existingByAsgId.set(l.sourceOvertimeAssignmentId, l);
    }
    if (Array.isArray(l.sourceOvertimeAssignmentIds)) {
      l.sourceOvertimeAssignmentIds.forEach((aid) => existingByAsgId.set(aid, l));
    }
  });

  const nonScheduleLogs = currentLogs.filter((l) => l.sourceScheduleId !== schedule.id);
  const generatedLogs: OvertimeLogEntry[] = [];
  const nowIso = new Date().toISOString();

  (schedule.overtimes || []).forEach((plan) => {
    // Anchor log date to plan.startDate so date matches plan.dayType (even for cross-midnight spans)
    const targetDate = plan.startDate || plan.endDate;
    const grouped = groupOvertimeAssignmentsForDisplay(plan);

    grouped.forEach((grp) => {
      if (!grp.techUid) return;
      const firstAsg = grp.assignments[0];
      const prev =
        grp.logIds.map((lid) => existingById.get(lid)).find(Boolean) ||
        grp.assignmentIds.map((aid) => existingByAsgId.get(aid)).find(Boolean);
      const logId = prev?.id || grp.logIds[0] || firstAsg?.logId || uid('ot');
      const startTime = grp.startTime || plan.startTime || '07:00';
      const endTime = grp.endTime || plan.endTime || '15:30';
      const durationHours = computeDurationHours(startTime, endTime);
      const plainNote = stripRichText(grp.note || '').trim();

      generatedLogs.push({
        id: logId,
        techUid: grp.techUid,
        date: targetDate,
        dayType: plan.dayType,
        weekNumber: schedule.weekNumber,
        year: schedule.year,
        deptId: grp.singleDeptId,
        building: grp.logBuilding,
        startTime,
        endTime,
        durationHours,
        reason: plan.reason?.trim() || `Lembur ${plan.dayType} (${grp.shiftLabel})`,
        note: plainNote,
        status: prev?.status || 'Terjadwal',
        createdAt: prev?.createdAt || plan.createdAt || nowIso,
        updatedAt: prev ? nowIso : undefined,
        sourceScheduleId: schedule.id,
        sourceOvertimePlanId: plan.id,
        sourceOvertimeAssignmentId: grp.assignmentIds[0],
        ...(grp.assignmentIds.length > 1 ? { sourceOvertimeAssignmentIds: grp.assignmentIds } : {}),
      });
    });
  });

  return [...generatedLogs, ...nonScheduleLogs];
}

export function removeLinkedOvertimeLogsForSchedule(
  scheduleId: string,
  currentLogs: OvertimeLogEntry[] = []
): OvertimeLogEntry[] {
  return currentLogs.filter((l) => l.sourceScheduleId !== scheduleId);
}

function resolveUpdatedShiftInfo(
  origShiftId: string,
  origShiftLabel: string,
  origStart: string,
  origEnd: string,
  nextStart: string,
  nextEnd: string,
  shiftPool: ShiftDefinition[]
): { shiftId: string; shiftLabel: string } {
  if (origStart === nextStart && origEnd === nextEnd) {
    return { shiftId: origShiftId, shiftLabel: origShiftLabel };
  }
  const exactOrig = origShiftId ? shiftPool.find((s) => s.id === origShiftId) : undefined;
  if (exactOrig && exactOrig.start === nextStart && exactOrig.end === nextEnd) {
    return { shiftId: exactOrig.id, shiftLabel: formatCompactShiftLabel(exactOrig) };
  }
  const matchingShift = shiftPool.find(
    (s) => s.isActive !== false && s.start === nextStart && s.end === nextEnd
  );
  if (matchingShift) {
    return { shiftId: matchingShift.id, shiftLabel: formatCompactShiftLabel(matchingShift) };
  }
  const basePrefix =
    (origShiftLabel || '')
      .replace(/\(\s*\d{1,2}[:.]\d{2}\s*[-–]\s*\d{1,2}[:.]\d{2}\s*\)/g, '')
      .trim() || 'Lembur';
  return {
    shiftId: `ot-custom-${nextStart.replace(':', '')}-${nextEnd.replace(':', '')}`,
    shiftLabel: `${basePrefix} (${nextStart} - ${nextEnd})`,
  };
}

export function syncLogEntryUpdateToSchedule(
  entry: OvertimeLogEntry,
  state: AppState
): { nextHistory: ScheduleRecord[]; nextOvertimeLogs: OvertimeLogEntry[] } {
  const currentLogs = state.overtimeLogs || [];
  const deptObj = entry.deptId ? state.departments.find((d) => d.id === entry.deptId) : undefined;
  const normalizedEntry: OvertimeLogEntry = {
    ...entry,
    building:
      entry.building && entry.building !== '-'
        ? entry.building
        : deptObj?.building || entry.building || '-',
  };

  if (!normalizedEntry.sourceScheduleId) {
    return {
      nextHistory: state.history,
      nextOvertimeLogs: currentLogs.map((l) => (l.id === normalizedEntry.id ? normalizedEntry : l)),
    };
  }

  let updatedPlanMeta: {
    scheduleId: string;
    planId: string;
    dayType: OvertimeDayType;
    reason: string;
    startDate: string;
    weekNumber: number;
    year: number;
  } | null = null;
  const nowIso = new Date().toISOString();

  const matchedAsgIds = new Set<string>(
    [
      normalizedEntry.sourceOvertimeAssignmentId,
      ...(Array.isArray(normalizedEntry.sourceOvertimeAssignmentIds)
        ? normalizedEntry.sourceOvertimeAssignmentIds
        : []),
    ].filter((x): x is string => Boolean(x))
  );
  const isGroupedUpdate = matchedAsgIds.size > 1;
  const techName = state.technicians.find((t) => t.uid === normalizedEntry.techUid)?.name || '-';

  const nextHistory = state.history.map((sch) => {
    if (sch.id !== normalizedEntry.sourceScheduleId || !Array.isArray(sch.overtimes)) return sch;
    let changed = false;
    const nextPlans = sch.overtimes.map((plan) => {
      if (normalizedEntry.sourceOvertimePlanId && plan.id !== normalizedEntry.sourceOvertimePlanId) {
        return plan;
      }
      const shiftPool: ShiftDefinition[] = [
        ...state.shifts,
        ...(sch.customShifts || []),
        ...(plan.customShifts || []),
      ];
      let planChanged = false;
      const nextAsgs = plan.assignments.map((asg) => {
        if (matchedAsgIds.has(asg.id) || asg.logId === normalizedEntry.id) {
          planChanged = true;
          changed = true;

          const shiftInfo = resolveUpdatedShiftInfo(
            asg.shiftId,
            asg.shiftLabel,
            asg.startTime,
            asg.endTime,
            normalizedEntry.startTime,
            normalizedEntry.endTime,
            shiftPool
          );

          const existingPlainNote = stripRichText(asg.note || '').trim();
          const nextRichOrPlainNote =
            existingPlainNote === (normalizedEntry.note || '').trim() && asg.note
              ? asg.note
              : normalizedEntry.note;

          // For grouped rangkap entries, preserve each assignment's own department/building
          if (isGroupedUpdate) {
            return {
              ...asg,
              techUid: normalizedEntry.techUid,
              shiftId: shiftInfo.shiftId,
              shiftLabel: shiftInfo.shiftLabel,
              startTime: normalizedEntry.startTime,
              endTime: normalizedEntry.endTime,
              note: nextRichOrPlainNote,
            };
          }

          const keepMergedSlot =
            Boolean(asg.isMergedBuildingSlot) &&
            !normalizedEntry.deptId &&
            (normalizedEntry.building === '-' || normalizedEntry.building === asg.buildingName);

          const nextDeptId = deptObj
            ? deptObj.id
            : keepMergedSlot
              ? asg.deptId
              : '';
          const nextDeptLabel = deptObj
            ? deptObj.name
            : keepMergedSlot
              ? asg.deptLabel
              : 'Umum / Lintas Bagian';
          const nextBuildingName = deptObj
            ? normalizedEntry.building && normalizedEntry.building !== '-'
              ? normalizedEntry.building
              : deptObj.building
            : keepMergedSlot
              ? asg.buildingName
              : normalizedEntry.building || '-';

          return {
            ...asg,
            techUid: normalizedEntry.techUid,
            deptId: nextDeptId,
            deptIds: deptObj ? [deptObj.id] : keepMergedSlot ? asg.deptIds : undefined,
            deptLabel: nextDeptLabel,
            buildingName: nextBuildingName,
            isMergedBuildingSlot: keepMergedSlot,
            shiftId: shiftInfo.shiftId,
            shiftLabel: shiftInfo.shiftLabel,
            startTime: normalizedEntry.startTime,
            endTime: normalizedEntry.endTime,
            note: nextRichOrPlainNote,
          };
        }
        return asg;
      });
      if (!planChanged) return plan;

      const origSpanDays = Math.max(0, Math.min(1, diffCalendarDays(plan.startDate, plan.endDate)));
      const nextStartDate = normalizedEntry.date || plan.startDate;
      const nextEndDate = origSpanDays > 0 ? addDaysISO(nextStartDate, origSpanDays) : nextStartDate;
      const nextReason = normalizedEntry.reason?.trim() || plan.reason;

      const weekInfo = getISOWeekInfoFromDate(nextStartDate);
      updatedPlanMeta = {
        scheduleId: sch.id,
        planId: plan.id,
        dayType: normalizedEntry.dayType,
        reason: nextReason,
        startDate: nextStartDate,
        weekNumber: weekInfo.week,
        year: weekInfo.year,
      };

      return {
        ...plan,
        dayType: normalizedEntry.dayType,
        startDate: nextStartDate,
        endDate: nextEndDate,
        reason: nextReason,
        assignments: nextAsgs,
        updatedAt: nowIso,
      };
    });
    if (!changed) return sch;
    return appendScheduleChangeLog(
      { ...sch, overtimes: nextPlans },
      'lembur',
      'Edit Lembur dari Log Lembur',
      `${techName} · ${normalizedEntry.dayType} (${normalizedEntry.startTime}–${normalizedEntry.endTime}).`,
      nowIso
    );
  });

  const nextLogs = currentLogs.map((l) => {
    if (l.id === normalizedEntry.id) return normalizedEntry;
    if (
      updatedPlanMeta &&
      l.sourceScheduleId === updatedPlanMeta.scheduleId &&
      l.sourceOvertimePlanId === updatedPlanMeta.planId
    ) {
      return {
        ...l,
        dayType: updatedPlanMeta.dayType,
        reason: updatedPlanMeta.reason,
        date: updatedPlanMeta.startDate,
        weekNumber:
          l.date !== updatedPlanMeta.startDate ? updatedPlanMeta.weekNumber : l.weekNumber,
        year: l.date !== updatedPlanMeta.startDate ? updatedPlanMeta.year : l.year,
        updatedAt: nowIso,
      };
    }
    return l;
  });

  return { nextHistory, nextOvertimeLogs: nextLogs };
}

export function syncLogEntryDeleteToSchedule(
  entry: OvertimeLogEntry,
  state: AppState
): { nextHistory: ScheduleRecord[]; nextOvertimeLogs: OvertimeLogEntry[] } {
  const nextLogs = (state.overtimeLogs || []).filter((l) => l.id !== entry.id);
  if (!entry.sourceScheduleId) {
    return { nextHistory: state.history, nextOvertimeLogs: nextLogs };
  }

  const matchedAsgIds = new Set<string>(
    [
      entry.sourceOvertimeAssignmentId,
      ...(Array.isArray(entry.sourceOvertimeAssignmentIds) ? entry.sourceOvertimeAssignmentIds : []),
    ].filter((x): x is string => Boolean(x))
  );
  const techName = state.technicians.find((t) => t.uid === entry.techUid)?.name || '-';
  const nowIso = new Date().toISOString();

  const nextHistory = state.history.map((sch) => {
    if (sch.id !== entry.sourceScheduleId || !Array.isArray(sch.overtimes)) return sch;
    let changed = false;
    const nextPlans = sch.overtimes
      .map((plan) => {
        if (entry.sourceOvertimePlanId && plan.id !== entry.sourceOvertimePlanId) return plan;
        const filteredAsgs = plan.assignments.filter(
          (asg) => !matchedAsgIds.has(asg.id) && asg.logId !== entry.id
        );
        if (filteredAsgs.length === plan.assignments.length) return plan;
        changed = true;
        return { ...plan, assignments: filteredAsgs, updatedAt: nowIso };
      })
      .filter((plan) => plan.assignments.length > 0);

    if (!changed) return sch;
    return appendScheduleChangeLog(
      { ...sch, overtimes: nextPlans },
      'lembur',
      'Hapus Lembur dari Log Lembur',
      `${techName} · ${entry.dayType} (${formatDateID(entry.date)}).`,
      nowIso
    );
  });

  return { nextHistory, nextOvertimeLogs: nextLogs };
}
