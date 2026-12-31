import type {
  AppState,
  ScheduleRecord,
  TechFairnessStats,
  TechTransitionRow,
  TransitionCategory,
} from '../types/schedule';
import { getWeekDiff } from './dates';
import {
  computeRestHoursBetweenShifts,
  findShiftForSchedule,
  formatLogicalSlotLabel,
  getAssignmentShiftMeta,
  getEffectiveAssignments,
  isShift1Obj,
  isShift2Obj,
  isShift3Obj,
} from './scheduler';

function getShiftOrderBucket(groupName: string): number {
  const s = groupName.toLowerCase();
  if (/shift\s*1/.test(s)) return 1;
  if (/shift\s*2/.test(s)) return 2;
  if (/shift\s*3/.test(s)) return 3;
  return 0;
}

export function buildTechTransitionLogs(state: AppState): TechTransitionRow[] {
  const sortedHistory = [...state.history].sort((a, b) => a.year - b.year || a.weekNumber - b.weekNumber);
  const rows: TechTransitionRow[] = [];

  sortedHistory.forEach((sch, idx) => {
    const prevSch: ScheduleRecord | null = idx > 0 ? sortedHistory[idx - 1] : null;
    const weekDiff = prevSch
      ? getWeekDiff(prevSch.weekNumber, prevSch.year, sch.weekNumber, sch.year)
      : 0;
    const currEff = getEffectiveAssignments(sch);
    const prevEff = prevSch ? getEffectiveAssignments(prevSch) : [];

    state.technicians.forEach((tech) => {
      const currAsgs = currEff.filter((a) => a.techUid === tech.uid);
      const currSpecial = (sch.specialAssignments || []).find((sa) => sa.techUid === tech.uid);
      // Do not list technicians who have no schedule and are not on leave in this week
      // (Keep historical records even if the technician was later deactivated)
      if (!currAsgs.length && currSpecial?.kind !== 'leave') return;

      const prevAsgs = prevEff.filter((a) => a.techUid === tech.uid);
      const prevSpecial = prevSch ? (prevSch.specialAssignments || []).find((sa) => sa.techUid === tech.uid) : undefined;

      const formatAsgList = (
        asgs: ReturnType<typeof getEffectiveAssignments>,
        targetSch: ScheduleRecord | null,
        specialEntry?: (typeof sch.specialAssignments)[number]
      ) => {
        if (specialEntry?.kind === 'leave') {
          return {
            shiftLabel: `Cuti / Izin (${specialEntry.leaveReason || 'Off'})`,
            location: '-',
            firstShiftId: null as string | null,
          };
        }
        if (!asgs.length) {
          return {
            shiftLabel: 'Tidak Terjadwal',
            location: '-',
            firstShiftId: null as string | null,
          };
        }
        const shiftLabels = [...new Set(asgs.map((a) => getAssignmentShiftMeta(a, state, targetSch).label))];
        const locs = [
          ...new Set(
            asgs.map((a) => {
              if (a.isMergedBuildingSlot) return `${a.buildingName} (Gabungan)`;
              const d = state.departments.find((x) => x.id === a.deptId);
              return d ? `${d.building} · ${d.name}` : '-';
            })
          ),
        ];
        return {
          shiftLabel: shiftLabels.join(', '),
          location: locs.join(', '),
          firstShiftId: asgs[0]?.shiftId || null,
        };
      };

      const prevInfo = prevSch
        ? formatAsgList(prevAsgs, prevSch, prevSpecial)
        : { shiftLabel: 'Belum ada histori', location: '-', firstShiftId: null };
      const currInfo = formatAsgList(currAsgs, sch, currSpecial);

      let category: TransitionCategory = 'same';
      let categoryLabel = 'Tetap';
      let shortRestHours: number | null = null;
      const noteParts: string[] = [];

      if (currSpecial?.kind === 'leave') {
        category = 'leave';
        categoryLabel = 'Cuti / Izin';
        if (currSpecial.note) noteParts.push(currSpecial.note);
      } else if (!currAsgs.length) {
        category = 'unscheduled';
        categoryLabel = 'Stand-by / Tidak Terjadwal';
      } else if (currAsgs.some((a) => a.swappedTakenFromUid)) {
        category = 'swap';
        categoryLabel = 'Tukar Shift';
        const swAsg = currAsgs.find((a) => a.swappedTakenFromUid);
        const partner = state.technicians.find((t) => t.uid === swAsg?.swappedTakenFromUid);
        if (partner) noteParts.push(`Tukar dengan ${partner.name}`);
        if (swAsg?.swapNote) noteParts.push(swAsg.swapNote);
      } else if (currAsgs.some((a) => a.isSpecial)) {
        category = 'special';
        categoryLabel = 'Tugas Khusus';
        if (currSpecial?.note) noteParts.push(currSpecial.note);
      } else if (currAsgs.some((a) => a.isBackup || a.replacingForName)) {
        category = 'backup';
        categoryLabel = currAsgs.some((a) => a.replacingForName) ? 'Pengganti' : 'Backup / Rangkap';
        const rep = currAsgs.find((a) => a.replacingForName);
        if (rep?.replacingForName) noteParts.push(`Menggantikan ${rep.replacingForName}`);
      } else if (currAsgs.some((a) => a.isFixed)) {
        category = 'fixed';
        categoryLabel = 'Fix (Non-Rotasi)';
      } else if (!prevSch || !prevAsgs.length || prevSpecial?.kind === 'leave') {
        category = 'initial';
        categoryLabel = 'Penempatan Awal';
      } else {
        const prevSh = prevInfo.firstShiftId ? findShiftForSchedule(prevInfo.firstShiftId, prevSch, state) : null;
        const currSh = currInfo.firstShiftId ? findShiftForSchedule(currInfo.firstShiftId, sch, state) : null;
        const prevLogical = prevAsgs[0]?.logicalShiftGroup;
        const currLogical = currAsgs[0]?.logicalShiftGroup;
        const bucketFromLogical = (g?: string) => (g === 'shift1' ? 1 : g === 'shift2' ? 2 : g === 'shift3' ? 3 : 0);

        if (prevSh && currSh) {
          const bPrev = bucketFromLogical(prevLogical) || getShiftOrderBucket(prevSh.shiftGroup || prevSh.name);
          const bCurr = bucketFromLogical(currLogical) || getShiftOrderBucket(currSh.shiftGroup || currSh.name);

          if (prevSh.id === currSh.id && bPrev === bCurr) {
            category = 'same';
            categoryLabel =
              prevInfo.location !== '-' && currInfo.location !== '-' && prevInfo.location !== currInfo.location
                ? 'Rotasi Bagian (Shift Tetap)'
                : 'Shift Tetap';
          } else if (bPrev > 0 && bCurr > 0 && bPrev !== bCurr) {
            const fwd = (bPrev % 3) + 1 === bCurr;
            category = fwd ? 'forward' : 'backward';
            categoryLabel = fwd ? 'Rotasi Maju' : 'Rotasi Mundur';
          } else {
            category = state.rotationDirection === 'backward' ? 'backward' : 'forward';
            categoryLabel = state.rotationDirection === 'backward' ? 'Rotasi Mundur' : 'Rotasi Maju';
          }

          if (weekDiff === 1 && isShift3Obj(prevSh) && isShift1Obj(currSh)) {
            const rest = computeRestHoursBetweenShifts(prevSh.end, currSh.start);
            if (rest !== null && rest < 8) {
              shortRestHours = rest;
              noteParts.push(`Peringatan istirahat singkat (${rest} jam)`);
            }
          }
        }
      }
      if (prevSch && weekDiff > 1) {
        noteParts.push(`Jeda ${weekDiff - 1} minggu tanpa arsip dari W#${prevSch.weekNumber}/${prevSch.year}`);
      }

      const activeLogical = currAsgs[0]?.logicalShiftGroup;
      const activeRank = currAsgs[0]?.logicalSlotRank;
      const activeTotal = currAsgs[0]?.logicalSlotTotal;
      if (activeLogical && activeLogical !== 'nonshift' && currInfo.firstShiftId) {
        const currShObj = findShiftForSchedule(currInfo.firstShiftId, sch, state);
        const physGrp = (currShObj?.shiftGroup || currShObj?.name || '').toLowerCase().replace(/\s+/g, '');
        const slotLbl = formatLogicalSlotLabel(activeLogical, activeRank, activeTotal);
        if (physGrp !== activeLogical) {
          noteParts.push(`Posisi rotasi dipertahankan sebagai ${slotLbl}`);
        } else if (activeTotal && activeTotal > 1 && activeRank) {
          noteParts.push(`Urutan rotasi: ${slotLbl}`);
        }
      }

      if (currAsgs.some((a) => a.isRangkap)) {
        noteParts.push('Rangkap multi-bagian');
      }
      if (currAsgs.some((a) => a.isCrossBuilding)) {
        noteParts.push('Bantuan lintas gedung');
      }

      rows.push({
        id: `${sch.id}::${tech.uid}`,
        weekNumber: sch.weekNumber,
        year: sch.year,
        scheduleId: sch.id,
        techUid: tech.uid,
        empId: tech.empId,
        techName: tech.name,
        role: tech.role,
        homeBuilding: tech.homeBuilding,
        prevWeekNumber: prevSch ? prevSch.weekNumber : null,
        prevYear: prevSch ? prevSch.year : null,
        prevShiftLabel: prevInfo.shiftLabel,
        prevLocation: prevInfo.location,
        currShiftLabel: currInfo.shiftLabel,
        currLocation: currInfo.location,
        category,
        categoryLabel,
        shortRestHours,
        note: noteParts.join(' · ') || '-',
      });
    });
  });

  // Return newest week first
  return rows.sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber || a.empId.localeCompare(b.empId));
}

export function buildTechFairnessStats(
  state: AppState,
  targetPeriod?: { week?: number; year: number } | null
): TechFairnessStats[] {
  const transitions = buildTechTransitionLogs(state);
  const matchesTargetPeriod = (weekNum: number, yr: number) => {
    if (!targetPeriod) return true;
    if (yr !== targetPeriod.year) return false;
    return targetPeriod.week === undefined ? true : weekNum === targetPeriod.week;
  };
  const schedules = targetPeriod
    ? state.history.filter((sch) => matchesTargetPeriod(sch.weekNumber, sch.year))
    : state.history;
  return state.technicians
    .filter((t) => t.isActive !== false)
    .map((tech) => {
      let shift1Count = 0;
      let shift2Count = 0;
      let shift3Count = 0;
      let nonShiftCount = 0;
      let rangkapCount = 0;
      let backupCount = 0;
      let swapCount = 0;
      let leaveCount = 0;
      let totalWeeks = 0;

      schedules.forEach((sch) => {
        const sp = (sch.specialAssignments || []).find((sa) => sa.techUid === tech.uid);
        if (sp?.kind === 'leave') {
          leaveCount++;
          return;
        }
      const eff = getEffectiveAssignments(sch).filter((a) => a.techUid === tech.uid);
      if (!eff.length) return;
      totalWeeks++;
      const primarySh = eff[0].shiftId ? findShiftForSchedule(eff[0].shiftId, sch, state) : null;
      if (isShift1Obj(primarySh)) shift1Count++;
      else if (isShift2Obj(primarySh)) shift2Count++;
      else if (isShift3Obj(primarySh)) shift3Count++;
      else nonShiftCount++;

      if (eff.some((a) => a.isRangkap)) rangkapCount++;
      if (eff.some((a) => a.isBackup || a.replacingForName)) backupCount++;
      if (eff.some((a) => a.swappedTakenFromUid)) swapCount++;
    });

    const shortRestCount = transitions.filter(
      (r) =>
        r.techUid === tech.uid &&
        r.shortRestHours !== null &&
        matchesTargetPeriod(r.weekNumber, r.year)
    ).length;

    return {
      techUid: tech.uid,
      empId: tech.empId,
      techName: tech.name,
      role: tech.role,
      homeBuilding: tech.homeBuilding,
      totalWeeks,
      shift1Count,
      shift2Count,
      shift3Count,
      nonShiftCount,
      rangkapCount,
      backupCount,
      swapCount,
      leaveCount,
      shortRestCount,
    };
  });
}
