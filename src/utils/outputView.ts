import type {
  AppState,
  Department,
  EffectiveAssignment,
  OutputDisplayOptions,
  OutputTextCase,
  ScheduleRecord,
  ShiftDefinition,
} from '../types/schedule';
import { computeSpanDatesForWeek, formatDateID, getDayName } from './dates';
import { normalizeOutputStyleConfig } from './defaults';
import { findShiftForSchedule } from './scheduler';

export function splitShiftLabelAndTime(
  label: string,
  start?: string,
  end?: string
): { title: string; timeRange: string } {
  const raw = String(label || '').trim();
  const m = raw.match(/^(.*?)\s*\((\d{1,2}[:.]\d{2}\s*-\s*\d{1,2}[:.]\d{2})\)\s*$/);
  if (m) {
    return {
      title: m[1].trim() || raw,
      timeRange: `(${m[2].trim()})`,
    };
  }
  if (start && end) {
    return {
      title: raw || '-',
      timeRange: `(${start} - ${end})`,
    };
  }
  return {
    title: raw || '-',
    timeRange: '',
  };
}

export function applyTextTransform(text: string, mode: OutputTextCase): string {
  if (!text) return text;
  if (mode === 'uppercase') return text.toUpperCase();
  if (mode === 'capitalize') {
    return text.replace(/(^|[\s(/·\-])([a-z\u00C0-\u024F])/g, (_, sep, ch: string) => sep + ch.toUpperCase());
  }
  return text;
}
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
  dept: Department & {
    isMergedPlaceholder?: boolean;
    isCompactCombined?: boolean;
    compactDeptIds?: string[];
  };
  shiftBlocks: DeptShiftBlock[];
  totalRowsInDept: number;
}

export interface BuildingOutputGroup {
  building: string;
  isMergedBuilding: boolean;
  deptBlocks: DeptBlock[];
  totalRowsInBuilding: number;
}

function getDeptShiftSignatures(db: DeptBlock): Map<string, { sig: string; uids: Set<string> }> {
  const map = new Map<string, { sig: string; uids: Set<string> }>();
  db.shiftBlocks.forEach((sb) => {
    if (!sb.assigned.length) return;
    const uids = new Set(sb.assigned.map((a) => a.techUid));
    const sig = 'TECHS:' + [...uids].sort().join(',');
    map.set(sb.key, { sig, uids });
  });
  return map;
}

function calcDeptPairAffinity(
  sigMapA: Map<string, { sig: string; uids: Set<string> }>,
  sigMapB: Map<string, { sig: string; uids: Set<string> }>
): number {
  let score = 0;
  sigMapA.forEach((valA, shKey) => {
    const valB = sigMapB.get(shKey);
    if (!valB) return;
    if (valA.sig === valB.sig) {
      score += 100;
    } else {
      let shared = 0;
      valA.uids.forEach((u) => {
        if (valB.uids.has(u)) shared++;
      });
      score += shared * 10;
    }
  });
  return score;
}

function orderByMaxPairScore<T>(items: T[], getScore: (a: T, b: T) => number): T[] {
  const n = items.length;
  if (n <= 2) {
    if (n === 2) return items;
    return items;
  }

  // Check if any pair has positive affinity; if none, preserve original order
  let hasAnyAffinity = false;
  for (let i = 0; i < n && !hasAnyAffinity; i++) {
    for (let j = i + 1; j < n; j++) {
      if (getScore(items[i], items[j]) > 0) {
        hasAnyAffinity = true;
        break;
      }
    }
  }
  if (!hasAnyAffinity) return items;

  const evalSeq = (seq: number[]): number => {
    let total = 0;
    for (let i = 0; i < seq.length - 1; i++) {
      total += getScore(items[seq[i]], items[seq[i + 1]]);
    }
    return total;
  };

  let bestSeq: number[] = items.map((_, i) => i);
  let bestScore = evalSeq(bestSeq);

  // Try greedy nearest-neighbor from every starting index
  for (let start = 0; start < n; start++) {
    const used = new Set<number>([start]);
    const seq = [start];
    while (seq.length < n) {
      const last = seq[seq.length - 1];
      let pick = -1;
      let pickScore = -1;
      for (let c = 0; c < n; c++) {
        if (used.has(c)) continue;
        const sc = getScore(items[last], items[c]);
        if (sc > pickScore) {
          pickScore = sc;
          pick = c;
        }
      }
      if (pick === -1) break;
      used.add(pick);
      seq.push(pick);
    }

    // 2-opt local refinement
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < n - 1; i++) {
        for (let j = i + 1; j < n; j++) {
          const cand = [
            ...seq.slice(0, i),
            ...seq.slice(i, j + 1).reverse(),
            ...seq.slice(j + 1),
          ];
          const candScore = evalSeq(cand);
          if (candScore > evalSeq(seq)) {
            seq.splice(0, n, ...cand);
            improved = true;
          }
        }
      }
    }

    const sc = evalSeq(seq);
    if (sc > bestScore) {
      bestScore = sc;
      bestSeq = seq;
    }
  }

  return bestSeq.map((i) => items[i]);
}

function optimizeBuildingAndDeptAdjacency(groups: BuildingOutputGroup[]): BuildingOutputGroup[] {
  if (!groups.length) return groups;

  const deptSigCache = new Map<string, Map<string, { sig: string; uids: Set<string> }>>();
  const getSig = (db: DeptBlock) => {
    let cached = deptSigCache.get(db.dept.id);
    if (!cached) {
      cached = getDeptShiftSignatures(db);
      deptSigCache.set(db.dept.id, cached);
    }
    return cached;
  };

  // 1) Order buildings so cross-building rangkap buildings sit next to each other
  const calcBuildingAffinity = (bA: BuildingOutputGroup, bB: BuildingOutputGroup): number => {
    let best = 0;
    bA.deptBlocks.forEach((dA) => {
      bB.deptBlocks.forEach((dB) => {
        best = Math.max(best, calcDeptPairAffinity(getSig(dA), getSig(dB)));
      });
    });
    return best;
  };

  const orderedBuildings = orderByMaxPairScore(groups, calcBuildingAffinity);

  // 2) Within each non-merged building, order deptBlocks so matching/rangkap depts are adjacent
  //    (and cross-building matches hug the touching left/right boundary of the neighbor building).
  return orderedBuildings.map((bg, bIdx) => {
    if (bg.isMergedBuilding || bg.deptBlocks.length <= 1) return bg;

    const leftNeighbor = bIdx > 0 ? orderedBuildings[bIdx - 1] : null;
    const rightNeighbor = bIdx < orderedBuildings.length - 1 ? orderedBuildings[bIdx + 1] : null;

    const boundaryAffinity = (db: DeptBlock, neighbor: BuildingOutputGroup | null): number => {
      if (!neighbor) return 0;
      let mx = 0;
      neighbor.deptBlocks.forEach((ndb) => {
        mx = Math.max(mx, calcDeptPairAffinity(getSig(db), getSig(ndb)));
      });
      return mx;
    };

    const n = bg.deptBlocks.length;
    const baseOrdered = orderByMaxPairScore(bg.deptBlocks, (a, b) => calcDeptPairAffinity(getSig(a), getSig(b)));

    if (!leftNeighbor && !rightNeighbor) {
      return { ...bg, deptBlocks: baseOrdered };
    }

    // Fine-tune boundary placement if small building dept count (preserve internal matches first)
    const evalWithBoundaries = (arr: DeptBlock[]): number => {
      let score = 0;
      for (let i = 0; i < arr.length - 1; i++) {
        score += calcDeptPairAffinity(getSig(arr[i]), getSig(arr[i + 1]));
      }
      score += boundaryAffinity(arr[0], leftNeighbor) * 0.85;
      score += boundaryAffinity(arr[arr.length - 1], rightNeighbor) * 0.85;
      return score;
    };

    let bestArr = baseOrdered;
    let bestVal = evalWithBoundaries(bestArr);

    // Check reversal and single swaps/rotations to align cross-building boundaries cleanly
    const reversed = [...baseOrdered].reverse();
    const revVal = evalWithBoundaries(reversed);
    if (revVal > bestVal) {
      bestArr = reversed;
      bestVal = revVal;
    }

    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < n - 1; i++) {
        for (let j = i + 1; j < n; j++) {
          const cand = [...bestArr];
          const tmp = cand[i];
          cand[i] = cand[j];
          cand[j] = tmp;
          const v = evalWithBoundaries(cand);
          if (v > bestVal) {
            bestArr = cand;
            bestVal = v;
            improved = true;
          }
        }
      }
    }

    return { ...bg, deptBlocks: bestArr };
  });
}

function dedupeAssignmentsByTech(
  items: { deptName: string; asgs: EffectiveAssignment[] }[]
): (EffectiveAssignment & { mergedDeptNames?: string[] })[] {
  const mm = new Map<string, EffectiveAssignment & { mergedDeptNames?: string[] }>();
  items.forEach((x) =>
    x.asgs.forEach((a) => {
      if (!mm.has(a.techUid)) {
        mm.set(a.techUid, { ...a, mergedDeptNames: x.deptName ? [x.deptName] : [] });
      } else {
        const c = mm.get(a.techUid)!;
        if (x.deptName && c.mergedDeptNames && !c.mergedDeptNames.includes(x.deptName)) {
          c.mergedDeptNames.push(x.deptName);
        }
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
  return [...mm.values()];
}

export function buildModeDeptStructure(
  schedule: ScheduleRecord,
  state: AppState,
  compact = false
): BuildingOutputGroup[] {
  const eff = getEffectiveAssignments(schedule);
  const bGroups = getBuildingGroups(state, false);
  const res: BuildingOutputGroup[] = [];

  const buildShiftBlocksForDepts = (depts: Department[]): DeptShiftBlock[] => {
    const deptIds = new Set(depts.map((d) => d.id));
    const map = new Map<string, { meta: Omit<DeptShiftBlock, 'assigned'>; byDept: Map<string, EffectiveAssignment[]> }>();

    depts.forEach((d) => {
      sortShiftIdsByScheduleStart(schedule.deptSelections[d.id] || [], schedule.startTime, state, schedule).forEach((sid) => {
        const sh = findShiftForSchedule(sid, schedule, state);
        if (sh && !map.has('sh:' + sid)) {
          map.set('sh:' + sid, {
            meta: {
              key: 'sh:' + sid,
              label: formatCompactShiftLabel(sh),
              groupName: sh.shiftGroup || sh.name,
              start: sh.start,
              color: sh.color || '#2563eb',
            },
            byDept: new Map(),
          });
        }
      });
    });

    eff
      .filter((a) => deptIds.has(a.deptId))
      .forEach((a) => {
        const m = getAssignmentShiftMeta(a, state, schedule);
        if (!map.has(m.key)) {
          map.set(m.key, {
            meta: { key: m.key, label: m.label, groupName: m.groupName, start: m.start, color: m.color },
            byDept: new Map(),
          });
        }
        const entry = map.get(m.key)!;
        const dName = state.departments.find((x) => x.id === a.deptId)?.name || '';
        const list = entry.byDept.get(dName);
        if (list) list.push(a);
        else entry.byDept.set(dName, [a]);
      });

    const blocks: DeptShiftBlock[] = [...map.values()].map((val) => ({
      ...val.meta,
      assigned: dedupeAssignmentsByTech(
        [...val.byDept.entries()].map(([deptName, asgs]) => ({ deptName, asgs }))
      ),
    }));

    return sortShiftMetasByScheduleStart(blocks, schedule.startTime);
  };

  bGroups.forEach((bg) => {
    if (isScheduleBuildingMerged(schedule, bg.building, state)) {
      const deptIds = new Set(bg.depts.map((d) => d.id));
      const bAsgs = eff.filter((a) => a.buildingName === bg.building || deptIds.has(a.deptId));
      const map = new Map<string, DeptShiftBlock>();
      const refD = bg.depts[0];
      if (!refD) return;
      sortShiftIdsByScheduleStart(schedule.deptSelections[refD.id] || [], schedule.startTime, state, schedule).forEach((sid) => {
        const sh = findShiftForSchedule(sid, schedule, state);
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
        const m = getAssignmentShiftMeta(a, state, schedule);
        if (!map.has(m.key)) map.set(m.key, { ...m, assigned: [] });
        map.get(m.key)!.assigned.push(a);
      });
      const sBlocksRaw = sortShiftMetasByScheduleStart([...map.values()], schedule.startTime);
      const sBlocks = compact
        ? sBlocksRaw.map((sb) => ({
            ...sb,
            assigned: dedupeAssignmentsByTech([{ deptName: bg.building, asgs: sb.assigned }]),
          }))
        : sBlocksRaw;
      if (sBlocks.length) {
        const rows = sBlocks.reduce((s, b) => s + Math.max(1, b.assigned.length), 0);
        res.push({
          building: bg.building,
          isMergedBuilding: true,
          deptBlocks: [
            {
              dept: {
                ...refD,
                name: bg.building,
                isMergedPlaceholder: true,
                isCompactCombined: compact,
                compactDeptIds: bg.depts.map((d) => d.id),
              },
              shiftBlocks: sBlocks,
              totalRowsInDept: rows,
            },
          ],
          totalRowsInBuilding: rows,
        });
      }
      return;
    }

    if (compact) {
      const nonIndepDepts = bg.depts.filter((d) => !d.isIndependentTech);
      const indepDepts = bg.depts.filter((d) => Boolean(d.isIndependentTech));

      const indepBlocks: DeptBlock[] = [];
      indepDepts.forEach((d) => {
        const sBlocks = buildShiftBlocksForDepts([d]);
        if (sBlocks.length) {
          indepBlocks.push({
            dept: d,
            shiftBlocks: sBlocks,
            totalRowsInDept: sBlocks.reduce((s, b) => s + Math.max(1, b.assigned.length), 0),
          });
        }
      });

      const nonIndepShifts = nonIndepDepts.length ? buildShiftBlocksForDepts(nonIndepDepts) : [];
      if (nonIndepShifts.length && indepBlocks.length === 0) {
        const refD = nonIndepDepts[0];
        const rows = nonIndepShifts.reduce((s, b) => s + Math.max(1, b.assigned.length), 0);
        res.push({
          building: bg.building,
          isMergedBuilding: true,
          deptBlocks: [
            {
              dept: {
                ...refD,
                id: `${refD.id}__compact`,
                name: bg.building,
                priorityTier: nonIndepDepts.some((d) => d.priorityTier === 'critical') ? 'critical' : refD.priorityTier,
                isFixedNoRotation: nonIndepDepts.every((d) => d.isFixedNoRotation),
                isMergedPlaceholder: true,
                isCompactCombined: true,
                compactDeptIds: nonIndepDepts.map((d) => d.id),
              },
              shiftBlocks: nonIndepShifts,
              totalRowsInDept: rows,
            },
          ],
          totalRowsInBuilding: rows,
        });
        return;
      }

      const dBlocks: DeptBlock[] = [];
      if (nonIndepShifts.length) {
        const refD = nonIndepDepts[0];
        dBlocks.push({
          dept: {
            ...refD,
            id: `${refD.id}__compact`,
            name: 'Umum / Reguler',
            priorityTier: nonIndepDepts.some((d) => d.priorityTier === 'critical') ? 'critical' : refD.priorityTier,
            isFixedNoRotation: nonIndepDepts.every((d) => d.isFixedNoRotation),
            isCompactCombined: true,
            compactDeptIds: nonIndepDepts.map((d) => d.id),
          },
          shiftBlocks: nonIndepShifts,
          totalRowsInDept: nonIndepShifts.reduce((s, b) => s + Math.max(1, b.assigned.length), 0),
        });
      }
      dBlocks.push(...indepBlocks);

      if (dBlocks.length) {
        res.push({
          building: bg.building,
          isMergedBuilding: false,
          deptBlocks: dBlocks,
          totalRowsInBuilding: dBlocks.reduce((s, d) => s + d.totalRowsInDept, 0),
        });
      }
      return;
    }

    const dBlocks: DeptBlock[] = [];
    bg.depts.forEach((d) => {
      const deptAsgs = eff.filter((a) => a.deptId === d.id);
      const map = new Map<string, DeptShiftBlock>();
      sortShiftIdsByScheduleStart(schedule.deptSelections[d.id] || [], schedule.startTime, state, schedule).forEach((sid) => {
        const sh = findShiftForSchedule(sid, schedule, state);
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
        const m = getAssignmentShiftMeta(a, state, schedule);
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

  return optimizeBuildingAndDeptAdjacency(res);
}

function getCustomShiftIdSet(schedule: ScheduleRecord): Set<string> {
  if (!schedule.useCustomShifts && !(Array.isArray(schedule.customShifts) && schedule.customShifts.length > 0)) {
    return new Set();
  }
  return new Set((schedule.customShifts || []).map((s) => s.id).filter(Boolean));
}

function getShiftLogicalCategory(
  sh?: ShiftDefinition | null
): 'shift3' | 'shift2' | 'shift1' | 'nonshift' | null {
  if (!sh) return null;
  if (isShift3Obj(sh)) return 'shift3';
  if (isShift2Obj(sh)) return 'shift2';
  if (isShift1Obj(sh)) return 'shift1';
  if (isNonShiftObj(sh)) return 'nonshift';
  return null;
}

export function getAllSortedShiftMetas(
  schedule: ScheduleRecord,
  state: AppState,
  options?: { hideCustomShifts?: boolean }
): ShiftMeta[] {
  const hideCustom = Boolean(options?.hideCustomShifts);
  const customIds = hideCustom ? getCustomShiftIdSet(schedule) : new Set<string>();
  const eff = getEffectiveAssignments(schedule);
  const map = new Map<string, ShiftMeta>();
  Object.values(schedule.deptSelections || {}).forEach((arr) =>
    (arr || []).forEach((sid) => {
      if (hideCustom && customIds.has(sid)) return;
      const sh = findShiftForSchedule(sid, schedule, state);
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
    if (hideCustom && a.shiftId && customIds.has(a.shiftId)) return;
    const m = getAssignmentShiftMeta(a, state, schedule);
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
        const sh = findShiftForSchedule(m.key.slice(3), schedule, state);
        if (sh) return shiftMatcher(sh);
      }
      return metaMatcher(m);
    });
    if (exists) return;
    const defSh =
      state.shifts.find((s) => s.isActive !== false && !customIds.has(s.id) && shiftMatcher(s)) ||
      state.shifts.find((s) => !customIds.has(s.id) && shiftMatcher(s));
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

/**
 * Returns shift rows for Matriks Shift output only, hiding weekly custom shift rows
 * from the "Jam Kerja Aktif" column (their assignments fold into their base shift group row).
 */
export function getMatrixShiftMetas(schedule: ScheduleRecord, state: AppState): ShiftMeta[] {
  return getAllSortedShiftMetas(schedule, state, { hideCustomShifts: true });
}

export interface ShiftOutputBuildingBlock {
  building: string;
  isMergedBuilding: boolean;
  deptBlocks: {
    dept: { id: string; name: string; isIndependentTech?: boolean; isCompactCombined?: boolean };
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

export function buildModeShiftStructure(
  schedule: ScheduleRecord,
  state: AppState,
  compact = false
): ShiftOutputGroup[] {
  const eff = getEffectiveAssignments(schedule);
  const metas = getAllSortedShiftMetas(schedule, state);
  const deptOrdered = buildModeDeptStructure(schedule, state, compact);
  const buildingOrderIdx = new Map(deptOrdered.map((b, i) => [b.building, i]));
  const bGroups = [...getBuildingGroups(state, false)].sort(
    (a, b) => (buildingOrderIdx.get(a.building) ?? 999) - (buildingOrderIdx.get(b.building) ?? 999)
  );
  const res: ShiftOutputGroup[] = [];

  metas.forEach((m) => {
    const bBlocks: ShiftOutputBuildingBlock[] = [];
    bGroups.forEach((bg) => {
      if (isScheduleBuildingMerged(schedule, bg.building, state)) {
        const deptIds = new Set(bg.depts.map((d) => d.id));
        const refD = bg.depts[0];
        if (!refD) return;
        const chk = m.key.startsWith('sh:') && (schedule.deptSelections[refD.id] || []).includes(m.key.slice(3));
        const rawAsg = eff.filter(
          (a) => (a.buildingName === bg.building || deptIds.has(a.deptId)) && getAssignmentShiftMeta(a, state, schedule).key === m.key
        );
        const asg = compact ? dedupeAssignmentsByTech([{ deptName: bg.building, asgs: rawAsg }]) : rawAsg;
        if (chk || asg.length) {
          bBlocks.push({
            building: bg.building,
            isMergedBuilding: true,
            deptBlocks: [
              {
                dept: {
                  id: refD.id,
                  name: compact ? '' : 'Semua Bagian (Gabungan)',
                  isCompactCombined: compact,
                },
                assigned: asg,
                rowSpan: Math.max(1, asg.length),
              },
            ],
            rowSpan: Math.max(1, asg.length),
          });
        }
        return;
      }

      if (compact) {
        const nonIndepDepts = bg.depts.filter((d) => !d.isIndependentTech);
        const indepDepts = bg.depts.filter((d) => Boolean(d.isIndependentTech));

        const compactDeptBlocks: ShiftOutputBuildingBlock['deptBlocks'] = [];

        if (nonIndepDepts.length) {
          const nonIndepIds = new Set(nonIndepDepts.map((d) => d.id));
          const chkNonIndep =
            m.key.startsWith('sh:') &&
            nonIndepDepts.some((d) => (schedule.deptSelections[d.id] || []).includes(m.key.slice(3)));
          const byDeptItems = nonIndepDepts
            .map((d) => ({
              deptName: d.name,
              asgs: eff.filter((a) => a.deptId === d.id && getAssignmentShiftMeta(a, state, schedule).key === m.key),
            }))
            .filter((x) => x.asgs.length > 0);
          const rawAny = eff.filter((a) => nonIndepIds.has(a.deptId) && getAssignmentShiftMeta(a, state, schedule).key === m.key);
          const deduped = dedupeAssignmentsByTech(
            byDeptItems.length ? byDeptItems : [{ deptName: bg.building, asgs: rawAny }]
          );
          if (chkNonIndep || deduped.length) {
            compactDeptBlocks.push({
              dept: {
                id: `${nonIndepDepts[0].id}__compact`,
                name: '',
                isCompactCombined: true,
              },
              assigned: deduped,
              rowSpan: Math.max(1, deduped.length),
            });
          }
        }

        indepDepts.forEach((d) => {
          const chk = m.key.startsWith('sh:') && (schedule.deptSelections[d.id] || []).includes(m.key.slice(3));
          const asg = eff.filter((a) => a.deptId === d.id && getAssignmentShiftMeta(a, state, schedule).key === m.key);
          if (!chk && !asg.length) return;
          const deduped = dedupeAssignmentsByTech([{ deptName: d.name, asgs: asg }]);
          compactDeptBlocks.push({
            dept: { id: d.id, name: d.name, isIndependentTech: true },
            assigned: deduped,
            rowSpan: Math.max(1, deduped.length),
          });
        });

        if (compactDeptBlocks.length) {
          bBlocks.push({
            building: bg.building,
            isMergedBuilding: false,
            deptBlocks: compactDeptBlocks,
            rowSpan: compactDeptBlocks.reduce((s, d) => s + d.rowSpan, 0),
          });
        }
        return;
      }

      const deptEntries: { dept: Department; assigned: EffectiveAssignment[]; sig: string }[] = [];
      bg.depts.forEach((d) => {
        const chk = m.key.startsWith('sh:') && (schedule.deptSelections[d.id] || []).includes(m.key.slice(3));
        const asg = eff.filter((a) => a.deptId === d.id && getAssignmentShiftMeta(a, state, schedule).key === m.key);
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
  depts: (Department & {
    isMergedPlaceholder?: boolean;
    isCompactCombined?: boolean;
    compactDeptIds?: string[];
  })[];
  asgs: (EffectiveAssignment & { mergedDeptNames?: string[] })[];
}

function mergeRunAssignments(
  items: { deptName: string; asgs: EffectiveAssignment[] }[]
): (EffectiveAssignment & { mergedDeptNames?: string[] })[] {
  return dedupeAssignmentsByTech(items);
}

export function buildMatrixRowRuns(
  schedule: ScheduleRecord,
  meta: ShiftMeta,
  buildingData: BuildingOutputGroup[],
  effective: EffectiveAssignment[],
  state: AppState,
  options?: { foldCustomShifts?: boolean; rowShiftMetas?: ShiftMeta[] }
): MatrixRun[] {
  const customIds = getCustomShiftIdSet(schedule);
  const matchingShiftIds = new Set<string>();
  if (meta.key.startsWith('sh:')) {
    matchingShiftIds.add(meta.key.slice(3));
  }
  if (options?.foldCustomShifts && customIds.size > 0 && meta.key.startsWith('sh:')) {
    const allRows = options.rowShiftMetas || getMatrixShiftMetas(schedule, state);
    const rowSh = findShiftForSchedule(meta.key.slice(3), schedule, state);
    const rowCat = getShiftLogicalCategory(rowSh);
    if (rowCat) {
      const firstRowKeyForCat = allRows.find((rm) => {
        if (!rm.key.startsWith('sh:')) return false;
        const sh = findShiftForSchedule(rm.key.slice(3), schedule, state);
        return getShiftLogicalCategory(sh) === rowCat;
      })?.key;
      if (firstRowKeyForCat === meta.key) {
        (schedule.customShifts || []).forEach((csh) => {
          if (csh && csh.id && getShiftLogicalCategory(csh) === rowCat) {
            matchingShiftIds.add(csh.id);
          }
        });
      }
    }
  }

  const matchesRow = (a: EffectiveAssignment): boolean => {
    if (a.shiftId && matchingShiftIds.has(a.shiftId)) return true;
    return getAssignmentShiftMeta(a, state, schedule).key === meta.key;
  };

  const deptHasRowShift = (did: string): boolean => {
    const list = schedule.deptSelections[did] || [];
    if (matchingShiftIds.size > 0) {
      return list.some((sid) => matchingShiftIds.has(sid));
    }
    return meta.key.startsWith('sh:') && list.includes(meta.key.slice(3));
  };

  const makeSig = (chk: boolean, asgs: EffectiveAssignment[]): string => {
    if (!chk && !asgs.length) return 'INACTIVE';
    if (!asgs.length) return 'EMPTY';
    const customTag = asgs.some((a) => a.shiftId && customIds.has(a.shiftId))
      ? '|CS:' +
        [...new Set(asgs.filter((a) => a.shiftId && customIds.has(a.shiftId)).map((a) => a.shiftId))]
          .sort()
          .join(',')
      : '';
    return 'TECHS:' + [...new Set(asgs.map((a) => a.techUid))].sort().join(',') + customTag;
  };

  const runs: MatrixRun[] = [];
  buildingData.forEach((bg) => {
    if (bg.isMergedBuilding) {
      const refD = bg.deptBlocks[0].dept;
      const deptIds = new Set(
        refD.compactDeptIds && refD.compactDeptIds.length
          ? refD.compactDeptIds
          : state.departments.filter((d) => d.building === bg.building).map((d) => d.id)
      );
      const chk =
        refD.compactDeptIds && refD.compactDeptIds.length
          ? refD.compactDeptIds.some((did) => deptHasRowShift(did))
          : deptHasRowShift(refD.id);
      const rawAsgs = effective.filter(
        (a) => (a.buildingName === bg.building || deptIds.has(a.deptId)) && matchesRow(a)
      );
      const asgs = refD.isCompactCombined ? mergeRunAssignments([{ deptName: refD.name, asgs: rawAsgs }]) : rawAsgs;
      const sig = makeSig(chk, asgs);
      runs.push({ span: 1, sig, depts: [refD], asgs: mergeRunAssignments([{ deptName: refD.name, asgs }]) });
      return;
    }

    const descList = bg.deptBlocks.map((db) => {
      const d = db.dept;
      const targetIds = d.compactDeptIds && d.compactDeptIds.length ? d.compactDeptIds : [d.id];
      const targetSet = new Set(targetIds);
      const chk = targetIds.some((did) => deptHasRowShift(did));
      const asgs = effective.filter((a) => targetSet.has(a.deptId) && matchesRow(a));
      const sig = makeSig(chk, asgs);
      return { dept: d, chk, asgs, sig };
    });

    let i = 0;
    while (i < descList.length) {
      let j = i + 1;
      while (j < descList.length && descList[j].sig === descList[i].sig) j++;
      runs.push({
        span: j - i,
        sig: descList[i].sig,
        depts: descList.slice(i, j).map((x) => x.dept),
        asgs: mergeRunAssignments(descList.slice(i, j).map((x) => ({ deptName: x.dept.name, asgs: x.asgs }))),
      });
      i = j;
    }
  });

  // Also merge consecutive cross-building runs when they carry the exact same TECHS signature
  const mergedRuns: MatrixRun[] = [];
  runs.forEach((r) => {
    const prev = mergedRuns[mergedRuns.length - 1];
    if (prev && prev.sig.startsWith('TECHS:') && prev.sig === r.sig) {
      prev.span += r.span;
      prev.depts = [...prev.depts, ...r.depts];
      prev.asgs = mergeRunAssignments([
        { deptName: prev.depts[0]?.name || '', asgs: prev.asgs },
        { deptName: r.depts[0]?.name || '', asgs: r.asgs },
      ]);
    } else {
      mergedRuns.push(r);
    }
  });

  return mergedRuns;
}

export function formatSchedulePeriodText(sch: ScheduleRecord | null, state: AppState): string {
  if (!sch) return 'Periode: -';
  const styleCfg = normalizeOutputStyleConfig(state.outputStyleConfig);
  const span = computeSpanDatesForWeek(sch.weekNumber, sch.year, state.scheduleSpanConfig, state.shifts);
  const sD = sch.isCustomPeriod ? getDayName(sch.startDate) : span.startDayName;
  const eD = sch.isCustomPeriod ? getDayName(sch.endDate) : span.endDayName;
  const startDatePart = styleCfg.periodIncludeDayName
    ? `${sD}, ${formatDateID(sch.startDate)}`
    : formatDateID(sch.startDate);
  const endDatePart = styleCfg.periodIncludeDayName
    ? `${eD}, ${formatDateID(sch.endDate)}`
    : formatDateID(sch.endDate);
  const startTimePart = styleCfg.periodIncludeTime ? ` (${sch.startTime || '-'})` : '';
  const endTimePart = styleCfg.periodIncludeTime ? ` (${sch.endTime || '-'})` : '';
  const customPart =
    styleCfg.periodIncludeCustomNote && sch.isCustomPeriod
      ? ` · Periode Khusus${sch.customPeriodNote ? ` (${sch.customPeriodNote})` : ''}`
      : '';
  const raw = `${startDatePart}${startTimePart} s/d ${endDatePart}${endTimePart}${customPart}`;
  return applyTextTransform(raw, styleCfg.periodTextCase);
}

export function formatAssignmentTags(
  asg: EffectiveAssignment,
  curDeptId: string,
  schedule: ScheduleRecord,
  state: AppState,
  spanCount = 1,
  displayOptions?: OutputDisplayOptions
): { prefix: string; techName: string; tags: string[]; manualNote: string; isSwapped: boolean } {
  const showRangkap = displayOptions?.showRangkap !== false;
  const showMeta = displayOptions?.showRotationAndMeta !== false;
  const showSwap = displayOptions?.showSwapStatus !== false;

  const tech = state.technicians.find((t) => t.uid === asg.techUid);
  const isSwapped = Boolean(asg.swappedTakenFromUid);
  const mn = getSlotNote(schedule, asg);
  const tags: string[] = [];

  if (showMeta && tech?.role === 'leader') tags.push('Leader');
  if (showRangkap) {
    if (spanCount > 1) tags.push(`Rangkap ${spanCount} bagian`);
    else if (asg.isRangkap && !asg.isSpecial) tags.push('Rangkap');
  }
  if (showMeta) {
    if (asg.isSpecial) tags.push(`Khusus${asg.specialNote ? ': ' + asg.specialNote : ''}`);
    if (asg.isFixed && !asg.isSpecial) tags.push('Fix');
    if (asg.isFlexible && !asg.isSpecial) tags.push('Flexible');
    if (asg.replacingForName) tags.push(`Pengganti ${asg.replacingForName}`);
    if (asg.isBackup && spanCount === 1) tags.push(asg.backupMode === 'move' ? 'Alih Tugas' : 'Backup');
    if (asg.isCrossBuilding && !isSwapped && !asg.isSpecial) tags.push(`Lintas (${tech?.homeBuilding || '-'})`);
    if (asg.logicalShiftGroup && asg.logicalShiftGroup !== 'nonshift') {
      const shObj = asg.shiftId ? findShiftForSchedule(asg.shiftId, schedule, state) : null;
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
  }

  if (showSwap && isSwapped) {
    const partner = state.technicians.find((t) => t.uid === asg.swappedTakenFromUid);
    const fd = state.departments.find((d) => d.id === asg.swappedFromDeptId);
    tags.push(
      `Tukar (${partner?.name || '?'}${fd && asg.swappedFromDeptId !== curDeptId ? ' - ' + fd.name : ''})${
        asg.swapNote ? ': ' + asg.swapNote : ''
      }`
    );
  }
  const prefix =
    isSwapped && showSwap
      ? '⇄ '
      : showMeta
        ? asg.isSpecial
          ? '★ '
          : asg.isFixed
            ? '📌 '
            : asg.isBackup
              ? '🛡 '
              : ''
        : '';
  return { prefix, techName: tech?.name || '-', tags, manualNote: mn || '', isSwapped };
}

/**
 * Expands literal tab characters (\t) to aligned space runs per line using fixed tab stops.
 * Ensures consistent visual tab alignment in HTML displays, html2canvas PNG exports, and ExcelJS cells.
 */
export function expandTabs(text: string, tabSize = 4): string {
  if (!text || !text.includes('\t')) return text || '';
  return text
    .split('\n')
    .map((line) => {
      let out = '';
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '\t') {
          const spaces = tabSize - (out.length % tabSize);
          out += ' '.repeat(spaces);
        } else {
          out += ch;
        }
      }
      return out;
    })
    .join('\n');
}

/**
 * Returns non-empty general note column blocks for display and export.
 * Supports both multi-column generalNoteColumns and legacy single generalNote.
 */
export function getGeneralNoteColumns(schedule: ScheduleRecord | null | undefined): string[] {
  if (!schedule) return [];
  if (Array.isArray(schedule.generalNoteColumns) && schedule.generalNoteColumns.length > 1) {
    const cleaned = schedule.generalNoteColumns.map((c) => (typeof c === 'string' ? c.replace(/\s+$/, '') : ''));
    const nonEmpty = cleaned.filter((c) => c.trim().length > 0);
    if (nonEmpty.length > 0) return nonEmpty;
  }
  if (schedule.generalNote && schedule.generalNote.trim().length > 0) {
    return [schedule.generalNote.replace(/\s+$/, '')];
  }
  return [];
}
