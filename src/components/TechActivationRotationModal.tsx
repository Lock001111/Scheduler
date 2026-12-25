import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, RotateCw, UserPlus } from 'lucide-react';
import type {
  AppState,
  ManualRotationSlotEntry,
  ScheduleRecord,
  TechLevelDefinition,
  Technician,
} from '../types/schedule';
import { stepWeekPair } from '../utils/dates';
import {
  computeBuildingRotationCycles,
  findPreviousSchedule,
  formatLogicalSlotLabel,
  getBuildingGroups,
  getDeptTechPlacementsSorted,
  getEffectiveAssignments,
} from '../utils/scheduler';
import { Modal } from './Modal';
import {
  buildBuildingDiagrams,
  CircularBuildingSvg,
} from './RotationDiagramModal';
import { WeekNavigator } from './WeekNavigator';

export type TechRotationTriggerReason =
  | 'activate'
  | 'new_tech'
  | 'mode_to_regular'
  | 'move_building';

export interface PendingTechRotationAction {
  reason: TechRotationTriggerReason;
  tech: Technician;
  nextTechs: Technician[];
  nextTechLevels?: TechLevelDefinition[];
  targetBuilding: string;
  activityAction: string;
  activityDetail: string;
  successMessage: string;
}

type LogicalSlot = 'shift1' | 'shift2' | 'shift3' | 'nonshift';

interface SlotItem {
  logical: LogicalSlot;
  rank: number;
  total: number;
  label: string;
}

interface ExistingRingMember {
  tech: Technician;
  prevLogical?: LogicalSlot;
  prevRank?: number;
  prevTotal?: number;
  prevSlotLabel: string;
}

function ringOrderScore(logical: LogicalSlot, rank: number): number {
  const base = logical === 'shift3' ? 0 : logical === 'shift2' ? 100 : logical === 'shift1' ? 200 : 300;
  return base + rank;
}

function getReasonMeta(reason: TechRotationTriggerReason): {
  title: string;
  subtitle: string;
  confirmLabel: string;
} {
  switch (reason) {
    case 'activate':
      return {
        title: 'Konfirmasi Posisi Rotasi — Aktifkan Teknisi',
        subtitle:
          'Teknisi ini akan kembali masuk ke lingkaran rotasi reguler. Tentukan posisi urutannya agar putaran shift teknisi lain tetap rapi dan tidak loncat.',
        confirmLabel: 'Aktifkan & Terapkan Posisi',
      };
    case 'new_tech':
      return {
        title: 'Konfirmasi Posisi Rotasi — Teknisi Baru',
        subtitle:
          'Teknisi baru berstatus aktif reguler akan masuk ke gedung yang sudah memiliki rotasi berjalan. Pilih posisi penempatan awalnya di lingkaran rotasi.',
        confirmLabel: 'Simpan & Terapkan Posisi',
      };
    case 'mode_to_regular':
      return {
        title: 'Konfirmasi Posisi Rotasi — Ubah ke Mode Reguler',
        subtitle:
          'Mode penempatan teknisi berubah menjadi Reguler sehingga ikut berotasi shift. Pilih posisinya di antara teknisi aktif lain.',
        confirmLabel: 'Simpan & Terapkan Posisi',
      };
    case 'move_building':
      return {
        title: 'Konfirmasi Posisi Rotasi — Pindah Gedung',
        subtitle:
          'Teknisi reguler aktif dipindahkan ke gedung baru yang sudah memiliki rotasi. Tentukan posisinya di dalam lingkaran rotasi gedung tujuan.',
        confirmLabel: 'Pindahkan & Terapkan Posisi',
      };
  }
}

export function getCandidateBuildingsForTech(state: AppState, tech: Technician): string[] {
  const activeGroups = getBuildingGroups(state, true);
  const activeBuildingNames = activeGroups.map((bg) => bg.building);
  if (tech.homeBuilding && tech.homeBuilding !== 'ALL' && activeBuildingNames.includes(tech.homeBuilding)) {
    return [tech.homeBuilding];
  }
  const fromPlacements = [
    ...new Set(
      (tech.placements || [])
        .map((p) => state.departments.find((d) => d.id === p.deptId)?.building || '')
        .filter((b) => b && activeBuildingNames.includes(b))
    ),
  ];
  if (fromPlacements.length > 0) return fromPlacements;
  return activeBuildingNames;
}

export function getTargetBuildingForTech(state: AppState, tech: Technician): string {
  const cands = getCandidateBuildingsForTech(state, tech);
  return cands[0] || tech.homeBuilding || '';
}

export function getOtherActiveRegularTechsInBuilding(
  stateWithNextTechs: AppState,
  building: string,
  excludeTechUid: string
): Technician[] {
  if (!building) return [];
  const bg = getBuildingGroups(stateWithNextTechs, true).find((x) => x.building === building);
  if (!bg) return [];
  const regularMap = new Map<string, Technician>();
  bg.depts.forEach((d) => {
    getDeptTechPlacementsSorted(d.id, stateWithNextTechs, true).forEach((it) => {
      if (it.isCrossBuilding) return;
      if (it.isFixed || it.tech.placementMode === 'fixed') return;
      if (it.tech.placementMode === 'regular' && it.tech.uid !== excludeTechUid) {
        regularMap.set(it.tech.uid, it.tech);
      }
    });
  });
  return [...regularMap.values()].sort((a, b) => a.empId.localeCompare(b.empId));
}

export function stripTechFromUnsavedOverrides(state: AppState, techUid: string): AppState['manualRotationOverrides'] {
  const raw = state.manualRotationOverrides;
  if (!raw) return raw;
  const savedKeys = new Set(state.history.map((h) => `${h.year}-${h.weekNumber}`));
  let changed = false;
  const next: NonNullable<AppState['manualRotationOverrides']> = {};
  Object.entries(raw).forEach(([wkKey, entries]) => {
    if (savedKeys.has(wkKey) || !entries?.[techUid]) {
      next[wkKey] = entries;
      return;
    }
    changed = true;
    const filtered = { ...entries };
    delete filtered[techUid];
    if (Object.keys(filtered).length > 0) {
      next[wkKey] = filtered;
    }
  });
  return changed ? next : raw;
}

function buildTargetSlotsForCount(
  stateWithNextTechs: AppState,
  prevSch: ScheduleRecord | null,
  building: string,
  targetCount: number
): SlotItem[] {
  const cycleInfo = computeBuildingRotationCycles(stateWithNextTechs, prevSch).buildings.find(
    (b) => b.building === building
  );
  const baseRaw: LogicalSlot[] = cycleInfo?.slots?.length
    ? cycleInfo.slots.map((s) => s.logical)
    : [];

  const adjusted: LogicalSlot[] = [...baseRaw];
  if (adjusted.length === 0) {
    // Fallback minimal ring when no cycle info is available
    for (let i = 0; i < targetCount; i++) {
      if (i === 0) adjusted.push('shift1');
      else adjusted.push('nonshift');
    }
  } else {
    while (adjusted.length < targetCount) {
      adjusted.push('nonshift');
    }
    while (adjusted.length > targetCount) {
      const lastNsIdx = adjusted.lastIndexOf('nonshift');
      if (lastNsIdx !== -1) adjusted.splice(lastNsIdx, 1);
      else adjusted.pop();
    }
  }

  // Keep canonical ring order: shift3 -> shift2 -> shift1 -> nonshift
  const orderWeight = (l: LogicalSlot) => (l === 'shift3' ? 0 : l === 'shift2' ? 1 : l === 'shift1' ? 2 : 3);
  const sorted = [...adjusted].sort((a, b) => orderWeight(a) - orderWeight(b));
  const totals: Record<LogicalSlot, number> = { shift3: 0, shift2: 0, shift1: 0, nonshift: 0 };
  sorted.forEach((l) => {
    totals[l]++;
  });
  const seen: Record<LogicalSlot, number> = { shift3: 0, shift2: 0, shift1: 0, nonshift: 0 };
  return sorted.map((logical) => {
    seen[logical]++;
    return {
      logical,
      rank: seen[logical],
      total: totals[logical],
      label: formatLogicalSlotLabel(logical, seen[logical], totals[logical]),
    };
  });
}

function getDefaultTargetWeek(
  state: AppState,
  dashboardWeek: number,
  dashboardYear: number
): { week: number; year: number } {
  if (state.history.length > 0) {
    const latest = [...state.history].sort((a, b) => b.year - a.year || b.weekNumber - a.weekNumber)[0];
    return stepWeekPair(latest.weekNumber, latest.year, 1);
  }
  return { week: dashboardWeek, year: dashboardYear };
}

interface TechActivationRotationModalProps {
  open: boolean;
  action: PendingTechRotationAction | null;
  state: AppState;
  dashboardWeek: number;
  dashboardYear: number;
  onCancel: () => void;
  onConfirm: (nextState: AppState, logAction: string, logDetail: string, notifyMsg: string) => void;
}

export const TechActivationRotationModal: React.FC<TechActivationRotationModalProps> = ({
  open,
  action,
  state,
  dashboardWeek,
  dashboardYear,
  onCancel,
  onConfirm,
}) => {
  const [nav, setNav] = useState<{ week: number; year: number }>({
    week: dashboardWeek,
    year: dashboardYear,
  });
  const [selectedBuilding, setSelectedBuilding] = useState('');
  const [applyMode, setApplyMode] = useState<'insert' | 'auto'>('insert');
  const [insertAfterUid, setInsertAfterUid] = useState('');

  const availableYears = useMemo(
    () =>
      [...new Set([...state.history.map((h) => h.year), dashboardYear, dashboardYear + 1, nav.year])].sort(
        (a, b) => a - b
      ),
    [state.history, dashboardYear, nav.year]
  );

  const previewState = useMemo<AppState>(() => {
    if (!action) return state;
    return {
      ...state,
      technicians: action.nextTechs,
      ...(action.nextTechLevels ? { techLevels: action.nextTechLevels } : {}),
    };
  }, [state, action]);

  const candidateBuildings = useMemo(() => {
    if (!action) return [];
    return getCandidateBuildingsForTech(previewState, action.tech);
  }, [previewState, action]);

  useEffect(() => {
    if (!open || !action) return;
    setNav(getDefaultTargetWeek(state, dashboardWeek, dashboardYear));
    setSelectedBuilding(action.targetBuilding || getTargetBuildingForTech(previewState, action.tech));
    setApplyMode('insert');
    setInsertAfterUid('');
  }, [open, action, state, previewState, dashboardWeek, dashboardYear]);

  const weekKey = `${nav.year}-${nav.week}`;
  const isTargetWeekSaved = useMemo(
    () => state.history.some((h) => h.weekNumber === nav.week && h.year === nav.year),
    [state.history, nav.week, nav.year]
  );

  const prevSch = useMemo(
    () => findPreviousSchedule(state, nav.week, nav.year),
    [state, nav.week, nav.year]
  );

  const rotationDirection = state.rotationDirection;
  const directionLabel = rotationDirection === 'backward' ? 'Mundur' : 'Maju';

  // Build existing ring (excluding the incoming/reactivated tech)
  const ringData = useMemo(() => {
    if (!action || !selectedBuilding) {
      return {
        existingFlow: [] as ExistingRingMember[],
        baseExistingTechs: [] as Technician[],
        hasExistingPendingOverride: false,
      };
    }

    const otherTechs = getOtherActiveRegularTechsInBuilding(previewState, selectedBuilding, action.tech.uid);
    const M = otherTechs.length;
    if (M === 0) {
      return {
        existingFlow: [] as ExistingRingMember[],
        baseExistingTechs: [] as Technician[],
        hasExistingPendingOverride: false,
      };
    }

    const otherSet = new Set(otherTechs.map((t) => t.uid));
    const pendingForWeek = !isTargetWeekSaved ? state.manualRotationOverrides?.[weekKey] : undefined;
    const pendingEntriesForBuilding = pendingForWeek
      ? Object.entries(pendingForWeek).filter(
          ([uid, ov]) => ov.building === selectedBuilding && otherSet.has(uid)
        )
      : [];
    const hasExistingPendingOverride = pendingEntriesForBuilding.length > 0;

    // Map each existing tech to their logical slot (prefer pending target-week override to avoid double rotation!)
    const slotMap = new Map<string, { logical: LogicalSlot; rank: number; total: number }>();
    if (hasExistingPendingOverride) {
      pendingEntriesForBuilding.forEach(([uid, ov]) => {
        slotMap.set(uid, {
          logical: ov.logicalShiftGroup,
          rank: ov.logicalSlotRank || 1,
          total: ov.logicalSlotTotal || 1,
        });
      });
    }
    if (prevSch) {
      getEffectiveAssignments(prevSch).forEach((a) => {
        if (!otherSet.has(a.techUid) || slotMap.has(a.techUid)) return;
        const canon = prevSch.canonicalRotation?.[a.techUid];
        if (canon) {
          slotMap.set(a.techUid, {
            logical: canon.logicalShiftGroup,
            rank: canon.logicalSlotRank || 1,
            total: canon.logicalSlotTotal || 1,
          });
        } else if (a.logicalShiftGroup) {
          slotMap.set(a.techUid, {
            logical: a.logicalShiftGroup,
            rank: a.logicalSlotRank || 1,
            total: a.logicalSlotTotal || 1,
          });
        }
      });
    }

    const sortedByPrev = [...otherTechs].sort((a, b) => {
      const sa = slotMap.get(a.uid);
      const sb = slotMap.get(b.uid);
      const scoreA = sa ? ringOrderScore(sa.logical, sa.rank) : 900;
      const scoreB = sb ? ringOrderScore(sb.logical, sb.rank) : 900;
      if (scoreA !== scoreB) return scoreA - scoreB;
      return a.empId.localeCompare(b.empId);
    });

    // Advance 1 step into the target week ONLY if there is a previous saved schedule AND no pending override yet
    let baseExistingTechs: Technician[] = sortedByPrev;
    if (prevSch && !hasExistingPendingOverride && otherTechs.some((t) => slotMap.has(t.uid))) {
      if (rotationDirection === 'backward') {
        baseExistingTechs = [sortedByPrev[M - 1], ...sortedByPrev.slice(0, M - 1)];
      } else {
        baseExistingTechs = [...sortedByPrev.slice(1), sortedByPrev[0]];
      }
    }

    // Build clockwise movement flow of existing techs for display & gap selection
    const flowRaw = rotationDirection === 'backward' ? baseExistingTechs : [...baseExistingTechs].reverse();
    const members: ExistingRingMember[] = flowRaw.map((t) => {
      const info = slotMap.get(t.uid);
      return {
        tech: t,
        prevLogical: info?.logical,
        prevRank: info?.rank,
        prevTotal: info?.total,
        prevSlotLabel: info ? formatLogicalSlotLabel(info.logical, info.rank, info.total) : 'Belum ada jadwal',
      };
    });

    // Rotate display start so Shift 1 sits cleanly first when present
    const firstS1Idx = members.findIndex((m) => m.prevLogical === 'shift1');
    const existingFlow =
      firstS1Idx > 0 ? [...members.slice(firstS1Idx), ...members.slice(0, firstS1Idx)] : members;

    return { existingFlow, baseExistingTechs, hasExistingPendingOverride };
  }, [action, selectedBuilding, previewState, state.manualRotationOverrides, isTargetWeekSaved, weekKey, prevSch, rotationDirection]);

  // Default insertion gap: place incoming tech right before the ring wrap (into Non-Shift overflow slot!)
  const defaultAfterUid = useMemo(() => {
    const { baseExistingTechs } = ringData;
    if (baseExistingTechs.length === 0) return '';
    // In backward, end of baseExistingTechs puts incoming tech into the last slot (Non-Shift).
    // In forward, end of reverse(baseExistingTechs) (= baseExistingTechs[0]) puts incoming tech into Non-Shift.
    return rotationDirection === 'backward'
      ? baseExistingTechs[baseExistingTechs.length - 1].uid
      : baseExistingTechs[0].uid;
  }, [ringData, rotationDirection]);

  useEffect(() => {
    if (!open || !action) return;
    if (
      !insertAfterUid ||
      !ringData.existingFlow.some((m) => m.tech.uid === insertAfterUid)
    ) {
      setInsertAfterUid(defaultAfterUid);
    }
  }, [open, action, ringData.existingFlow, insertAfterUid, defaultAfterUid]);

  // Compute the exact target slot plan for all N = M + 1 technicians
  const plan = useMemo(() => {
    if (!action || !selectedBuilding || ringData.existingFlow.length === 0) return null;
    const { baseExistingTechs, existingFlow } = ringData;
    const newTech = action.tech;
    const targetCount = baseExistingTechs.length + 1;
    const targetSlots = buildTargetSlotsForCount(previewState, prevSch, selectedBuilding, targetCount);

    const chosenAfterUid =
      insertAfterUid && baseExistingTechs.some((t) => t.uid === insertAfterUid)
        ? insertAfterUid
        : defaultAfterUid;

    let finalBase: Technician[];
    if (rotationDirection === 'backward') {
      const idx = baseExistingTechs.findIndex((t) => t.uid === chosenAfterUid);
      const insertIdx = idx === -1 ? baseExistingTechs.length : idx + 1;
      finalBase = [
        ...baseExistingTechs.slice(0, insertIdx),
        newTech,
        ...baseExistingTechs.slice(insertIdx),
      ];
    } else {
      const flowExisting = [...baseExistingTechs].reverse();
      const idx = flowExisting.findIndex((t) => t.uid === chosenAfterUid);
      let finalFlow: Technician[];
      if (idx === -1 || idx === flowExisting.length - 1) {
        // Put incoming tech at index 0 of finalFlow -> maps to the last base slot (Non-Shift overflow)!
        finalFlow = [newTech, ...flowExisting];
      } else {
        finalFlow = [
          ...flowExisting.slice(0, idx + 1),
          newTech,
          ...flowExisting.slice(idx + 1),
        ];
      }
      finalBase = [...finalFlow].reverse();
    }

    const slotRows = targetSlots.map((slot, i) => ({
      slot,
      tech: finalBase[i],
      isIncoming: finalBase[i]?.uid === newTech.uid,
    }));

    const oldFlowNames = existingFlow.map((m) => m.tech.name);
    const oldChain =
      oldFlowNames.length > 0 ? `${oldFlowNames.join(' → ')} → ${oldFlowNames[0]}` : '-';

    const newFlowOrdered = rotationDirection === 'backward' ? finalBase : [...finalBase].reverse();
    const firstS1 = slotRows.find((r) => r.slot.logical === 'shift1')?.tech.uid;
    const startIdx = firstS1 ? newFlowOrdered.findIndex((t) => t.uid === firstS1) : 0;
    const rotatedNewFlow =
      startIdx > 0 ? [...newFlowOrdered.slice(startIdx), ...newFlowOrdered.slice(0, startIdx)] : newFlowOrdered;

    const afterTech = existingFlow.find((m) => m.tech.uid === chosenAfterUid)?.tech || null;
    const afterIdxInFlow = existingFlow.findIndex((m) => m.tech.uid === chosenAfterUid);
    const beforeTech =
      afterIdxInFlow !== -1
        ? existingFlow[(afterIdxInFlow + 1) % existingFlow.length]?.tech || null
        : null;

    return {
      targetSlots,
      slotRows,
      oldChain,
      rotatedNewFlow,
      afterTech,
      beforeTech,
    };
  }, [action, selectedBuilding, ringData, previewState, prevSch, insertAfterUid, defaultAfterUid, rotationDirection]);

  const visualDiagrams = useMemo(() => {
    if (!action || !selectedBuilding || isTargetWeekSaved || !plan) return null;
    const beforeDiag =
      buildBuildingDiagrams(state, nav.week, nav.year, 'virtual').diagrams.find(
        (d) => d.building === selectedBuilding
      ) || null;

    const tempOverrides = { ...(state.manualRotationOverrides || {}) };
    const wkMap = { ...(tempOverrides[weekKey] || {}) };
    Object.keys(wkMap).forEach((u) => {
      if (wkMap[u]?.building === selectedBuilding) delete wkMap[u];
    });
    plan.slotRows.forEach(({ slot, tech }) => {
      if (!tech) return;
      wkMap[tech.uid] = {
        logicalShiftGroup: slot.logical,
        logicalSlotRank: slot.rank,
        logicalSlotTotal: slot.total,
        building: selectedBuilding,
        scope: 'future',
      };
    });
    tempOverrides[weekKey] = wkMap;
    const afterState: AppState = {
      ...previewState,
      manualRotationOverrides: tempOverrides,
    };
    const afterDiag =
      buildBuildingDiagrams(afterState, nav.week, nav.year, 'virtual').diagrams.find(
        (d) => d.building === selectedBuilding
      ) || null;

    const nextPair = stepWeekPair(nav.week, nav.year, 1);
    const nextAfterDiag =
      buildBuildingDiagrams(afterState, nextPair.week, nextPair.year, 'virtual').diagrams.find(
        (d) => d.building === selectedBuilding
      ) || null;

    return { beforeDiag, afterDiag, nextAfterDiag, nextPair };
  }, [action, selectedBuilding, isTargetWeekSaved, plan, state, previewState, nav.week, nav.year, weekKey]);

  if (!action) return null;

  const meta = getReasonMeta(action.reason);
  const canApplyInsert = !isTargetWeekSaved && applyMode === 'insert' && Boolean(plan);

  const handleConfirm = () => {
    const cleanedBase = stripTechFromUnsavedOverrides(state, action.tech.uid) || {};
    const nextOverrides = { ...cleanedBase };
    let extraDetail = '';

    if (canApplyInsert && plan) {
      const existingWeek = { ...(nextOverrides[weekKey] || {}) };
      Object.keys(existingWeek).forEach((u) => {
        if (existingWeek[u]?.building === selectedBuilding) delete existingWeek[u];
      });
      plan.slotRows.forEach(({ slot, tech }) => {
        if (!tech) return;
        const entry: ManualRotationSlotEntry = {
          logicalShiftGroup: slot.logical,
          logicalSlotRank: slot.rank,
          logicalSlotTotal: slot.total,
          building: selectedBuilding,
          scope: 'future',
        };
        existingWeek[tech.uid] = entry;
      });
      nextOverrides[weekKey] = existingWeek;
      const gapText =
        plan.afterTech && plan.beforeTech
          ? `setelah ${plan.afterTech.name} & sebelum ${plan.beforeTech.name}`
          : 'posisi baru';
      extraDetail = ` · Posisi rotasi ${selectedBuilding} W#${nav.week}/${nav.year}: ${gapText}`;
    }

    const nextState: AppState = {
      ...state,
      technicians: action.nextTechs,
      ...(action.nextTechLevels ? { techLevels: action.nextTechLevels } : {}),
      manualRotationOverrides: nextOverrides,
    };

    const notifyMsg = canApplyInsert && plan
      ? `${action.successMessage} Posisi rotasi ${action.tech.name} di ${selectedBuilding} (mulai W#${nav.week}/${nav.year}) ditetapkan ${
          plan.afterTech && plan.beforeTech
            ? `setelah ${plan.afterTech.name} dan sebelum ${plan.beforeTech.name}`
            : 'sesuai pilihan'
        }.`
      : action.successMessage;

    onConfirm(nextState, action.activityAction, `${action.activityDetail}${extraDetail}`, notifyMsg);
  };

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={meta.title}
      size="xl"
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {applyMode === 'insert' && !isTargetWeekSaved ? meta.confirmLabel : 'Simpan Tanpa Atur Posisi'}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {/* Header Summary */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-700 text-white">
              <UserPlus className="h-4 w-4" />
            </div>
            <div>
              <div className="font-bold text-slate-900">
                {action.tech.name}{' '}
                <span className="font-mono-data font-semibold text-slate-600">({action.tech.empId})</span>
                <span className="ml-2 text-emerald-800">→ {selectedBuilding}</span>
              </div>
              <p className="text-[11px] text-slate-700 mt-0.5 leading-relaxed">{meta.subtitle}</p>
            </div>
          </div>
          <div className="text-[11px] font-semibold text-blue-950 whitespace-nowrap">
            Mode Rotasi: {directionLabel}
          </div>
        </div>

        {/* Target Building (if ALL) & Target Week */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-700">Mulai Berlaku pada Minggu:</div>
            <WeekNavigator
              week={nav.week}
              year={nav.year}
              onChange={setNav}
              dashboardWeek={dashboardWeek}
              dashboardYear={dashboardYear}
              availableYears={availableYears}
              hasSavedSchedule={isTargetWeekSaved}
            />
          </div>
          {candidateBuildings.length > 1 && (
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-bold text-slate-700">Gedung Rotasi:</label>
              <select
                value={selectedBuilding}
                onChange={(e) => setSelectedBuilding(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-900"
              >
                {candidateBuildings.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {isTargetWeekSaved && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">
            Jadwal <strong>W#{nav.week}/{nav.year}</strong> sudah tersimpan. Geser navigator ke minggu berikutnya yang belum dibuat agar posisi rotasi baru dapat diterapkan tanpa mengubah riwayat jadwal lama.
          </div>
        )}

        {/* Mode Selection */}
        {!isTargetWeekSaved && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label
              className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition-colors ${
                applyMode === 'insert'
                  ? 'border-emerald-600 bg-emerald-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="techInsertMode"
                checked={applyMode === 'insert'}
                onChange={() => setApplyMode('insert')}
                className="mt-0.5 accent-emerald-700"
              />
              <div>
                <div className="font-bold text-slate-900">Pilih Posisi di Lingkaran Rotasi</div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Sisipkan teknisi di antara dua teknisi aktif. Diterapkan resmi untuk W#{nav.week}/{nav.year} dan seterusnya.
                </div>
              </div>
            </label>

            <label
              className={`flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer transition-colors ${
                applyMode === 'auto'
                  ? 'border-slate-600 bg-slate-100'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <input
                type="radio"
                name="techInsertMode"
                checked={applyMode === 'auto'}
                onChange={() => setApplyMode('auto')}
                className="mt-0.5 accent-slate-700"
              />
              <div>
                <div className="font-bold text-slate-900">Biarkan Otomatis (Akhir Antrian)</div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Tanpa pengaturan posisi manual. Sistem otomatis menempatkan di akhir urutan saat jadwal dibuat.
                </div>
              </div>
            </label>
          </div>
        )}

        {/* Gap Picker + Before/After Preview */}
        {!isTargetWeekSaved && applyMode === 'insert' && plan && (
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="font-bold text-slate-900">
                  Pilih Posisi Sisipan (Arah Searah Jarum Jam / Mode {directionLabel}):
                </label>
                {ringData.hasExistingPendingOverride && (
                  <span className="text-[10.5px] font-semibold text-blue-800">
                    Melanjutkan urutan override W#{nav.week}/{nav.year}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ringData.existingFlow.map((member, idx) => {
                  const nextMember = ringData.existingFlow[(idx + 1) % ringData.existingFlow.length];
                  const selected = insertAfterUid === member.tech.uid;
                  const isDefault = member.tech.uid === defaultAfterUid;
                  return (
                    <label
                      key={member.tech.uid}
                      className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 cursor-pointer transition-colors ${
                        selected
                          ? 'border-blue-600 bg-blue-50/80 ring-1 ring-blue-600/20'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="rotationGap"
                        checked={selected}
                        onChange={() => setInsertAfterUid(member.tech.uid)}
                        className="mt-1 accent-blue-800"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1">
                          <span>Setelah {member.tech.name}</span>
                          <ArrowRight className="h-3 w-3 text-slate-400 shrink-0" />
                          <span>sebelum {nextMember.tech.name}</span>
                          {isDefault && (
                            <span className="ml-auto text-[10px] font-semibold text-emerald-700">
                              (Paling halus)
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-slate-500 mt-0.5">
                          {member.prevSlotLabel} → {nextMember.prevSlotLabel}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Visual Side-by-Side Diagrams */}
            {visualDiagrams && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                <div className="rounded-lg border border-slate-200 bg-white p-2.5 flex flex-col gap-1">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                    <span className="text-[10.5px] font-bold text-slate-600 uppercase">
                      Sebelum (W#{nav.week})
                    </span>
                    <span className="text-[10px] font-mono-data text-slate-500">
                      {visualDiagrams.beforeDiag?.nodes.length || 0} org
                    </span>
                  </div>
                  {visualDiagrams.beforeDiag && visualDiagrams.beforeDiag.nodes.length > 0 ? (
                    <CircularBuildingSvg
                      diagram={visualDiagrams.beforeDiag}
                      showShift
                      shiftViewMode="virtual"
                      directionLabel={directionLabel}
                      idPrefix="act-bef"
                      maxHeightClass="max-h-[220px]"
                    />
                  ) : (
                    <div className="flex h-[180px] items-center justify-center text-xs italic text-slate-400">
                      Kosong
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-emerald-400 bg-white p-2.5 flex flex-col gap-1 ring-1 ring-emerald-400/20">
                  <div className="flex items-center justify-between border-b border-emerald-100 pb-1">
                    <span className="text-[10.5px] font-bold text-emerald-800 uppercase">
                      Sesudah (W#{nav.week})
                    </span>
                    <span className="text-[10px] font-mono-data text-emerald-700">
                      {visualDiagrams.afterDiag?.nodes.length || 0} org
                    </span>
                  </div>
                  {visualDiagrams.afterDiag && visualDiagrams.afterDiag.nodes.length > 0 ? (
                    <CircularBuildingSvg
                      diagram={visualDiagrams.afterDiag}
                      showShift
                      shiftViewMode="virtual"
                      directionLabel={directionLabel}
                      idPrefix="act-aft"
                      maxHeightClass="max-h-[220px]"
                    />
                  ) : (
                    <div className="flex h-[180px] items-center justify-center text-xs italic text-slate-400">
                      Kosong
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-blue-300 bg-white p-2.5 flex flex-col gap-1">
                  <div className="flex items-center justify-between border-b border-blue-100 pb-1">
                    <span className="text-[10.5px] font-bold text-blue-900 uppercase">
                      Minggu Depan (W#{visualDiagrams.nextPair.week})
                    </span>
                    <span className="text-[10px] font-mono-data text-blue-700">
                      {visualDiagrams.nextAfterDiag?.nodes.length || 0} org
                    </span>
                  </div>
                  {visualDiagrams.nextAfterDiag && visualDiagrams.nextAfterDiag.nodes.length > 0 ? (
                    <CircularBuildingSvg
                      diagram={visualDiagrams.nextAfterDiag}
                      showShift
                      shiftViewMode="virtual"
                      directionLabel={directionLabel}
                      idPrefix="act-nxt"
                      maxHeightClass="max-h-[220px]"
                    />
                  ) : (
                    <div className="flex h-[180px] items-center justify-center text-xs italic text-slate-400">
                      Kosong
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Before vs After Ring Sequence */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="flex items-center gap-1.5 font-bold text-slate-900">
                <RotateCw className="h-3.5 w-3.5 text-blue-800" />
                <span>Perbandingan Urutan Putaran ({selectedBuilding})</span>
              </div>
              <div className="text-[11px] text-slate-600">
                <span className="font-semibold text-slate-700">Sebelumnya:</span> {plan.oldChain}
              </div>
              <div className="text-[11px] text-slate-800 leading-relaxed flex flex-wrap items-center gap-1">
                <span className="font-semibold text-emerald-800 mr-1">Sesudah:</span>
                {plan.rotatedNewFlow.map((t, i) => {
                  const isIncoming = t.uid === action.tech.uid;
                  return (
                    <React.Fragment key={t.uid}>
                      <span
                        className={
                          isIncoming
                            ? 'rounded bg-emerald-700 px-1.5 py-0.5 font-bold text-white'
                            : 'font-semibold text-slate-900'
                        }
                      >
                        {t.name}
                      </span>
                      <ArrowRight className="h-3 w-3 text-slate-400 shrink-0" />
                      {i === plan.rotatedNewFlow.length - 1 && (
                        <span className="font-semibold text-slate-600">{plan.rotatedNewFlow[0].name}</span>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Exact Target Week Slot Preview Table */}
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-xs bg-white">
                <thead>
                  <tr className="bg-slate-900 text-white">
                    <th className="border border-slate-700 px-3 py-2 text-center w-10">No</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Pratinjau Slot W#{nav.week}/{nav.year}</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Teknisi</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.slotRows.map(({ slot, tech, isIncoming }, idx) => {
                    const prevMember = ringData.existingFlow.find((m) => m.tech.uid === tech?.uid);
                    return (
                      <tr
                        key={`${slot.logical}-${slot.rank}`}
                        className={isIncoming ? 'bg-emerald-50/80' : idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}
                      >
                        <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-bold text-slate-600">
                          {idx + 1}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-bold text-blue-950 whitespace-nowrap">
                          {slot.label}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-bold text-slate-900">
                          {tech?.name || '-'}{' '}
                          <span className="font-mono-data text-[10.5px] font-medium text-slate-500">
                            ({tech?.empId || '-'})
                          </span>
                        </td>
                        <td className="border border-slate-200 px-3 py-2 text-[11px]">
                          {isIncoming ? (
                            <span className="font-bold text-emerald-800">
                              Masuk baru ke rotasi
                            </span>
                          ) : (
                            <span className="text-slate-600">
                              {prevSch && !ringData.hasExistingPendingOverride
                                ? `Dari ${prevMember?.prevSlotLabel || '-'}`
                                : 'Tetap di urutan'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
