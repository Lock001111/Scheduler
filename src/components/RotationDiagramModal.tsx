import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, RotateCw } from 'lucide-react';
import type { AppState, ScheduleRecord, Technician } from '../types/schedule';
import { exportElementToPng } from '../utils/exportUtils';
import {
  computeBuildingRotationCycles,
  findPreviousSchedule,
  findShiftForSchedule,
  formatCompactShiftLabel,
  formatLogicalSlotLabel,
  getBuildingGroups,
  getDeptTechPlacementsSorted,
  getEffectiveAssignments,
  isNonShiftObj,
  isShift1Obj,
  isShift2Obj,
  isShift3Obj,
} from '../utils/scheduler';
import { Modal } from './Modal';
import { WeekNavigator } from './WeekNavigator';

export type SchemaShiftViewMode = 'actual' | 'virtual' | 'both';

interface RotationDiagramModalProps {
  open: boolean;
  onClose: () => void;
  state: AppState;
  initialWeek: number;
  initialYear: number;
  dashboardWeek: number;
  dashboardYear: number;
  onExportPng?: (week: number, year: number) => void;
}

export interface DiagramNode {
  tech: Technician;
  actualLabel: string;
  virtualLabel: string;
  logical: 'shift1' | 'shift2' | 'shift3' | 'nonshift' | 'leave' | 'other';
  actualLogical: 'shift1' | 'shift2' | 'shift3' | 'nonshift' | 'leave' | 'other';
  virtualLogical: 'shift1' | 'shift2' | 'shift3' | 'nonshift' | 'leave' | 'other';
  hasOverrideDiff: boolean;
  diffReason: 'override' | 'swap' | 'fallback' | null;
  deptsSummary: string;
}

export interface BuildingDiagramData {
  building: string;
  isCritical: boolean;
  nodes: DiagramNode[];
  fixedAndLeaderNotes: string[];
  chainSummary: string;
  hasOverrideOrSwap: boolean;
  hasCanonicalOverride: boolean;
  hasSwap: boolean;
  hasFallbackDiff: boolean;
}

function getLogicalAccent(logical: DiagramNode['logical']): {
  stroke: string;
  fill: string;
  badgeBg: string;
  badgeText: string;
} {
  switch (logical) {
    case 'shift1':
      return { stroke: '#1d4ed8', fill: '#eff6ff', badgeBg: '#dbeafe', badgeText: '#1e3a8a' };
    case 'shift2':
      return { stroke: '#d97706', fill: '#fffbeb', badgeBg: '#fef3c7', badgeText: '#92400e' };
    case 'shift3':
      return { stroke: '#6d28d9', fill: '#f5f3ff', badgeBg: '#ede9fe', badgeText: '#4c1d95' };
    case 'nonshift':
      return { stroke: '#059669', fill: '#ecfdf5', badgeBg: '#d1fae5', badgeText: '#065f46' };
    case 'leave':
      return { stroke: '#dc2626', fill: '#fef2f2', badgeBg: '#fee2e2', badgeText: '#991b1b' };
    default:
      return { stroke: '#475569', fill: '#f8fafc', badgeBg: '#e2e8f0', badgeText: '#334155' };
  }
}

function truncateSvgText(text: string, maxLen: number): string {
  const clean = String(text || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(3, maxLen - 1))}…`;
}

function ringOrderScore(logical: string, rank: number): number {
  const base = logical === 'shift3' ? 0 : logical === 'shift2' ? 100 : logical === 'shift1' ? 200 : 300;
  return base + rank;
}

function compactSvgShiftTime(label: string): string {
  return String(label || '').replace(/\s*-\s*/g, '-').trim();
}

function inferLogicalFromShiftObj(
  sh: ReturnType<typeof findShiftForSchedule>,
  fallback: DiagramNode['logical'] = 'other'
): DiagramNode['logical'] {
  if (isShift3Obj(sh)) return 'shift3';
  if (isShift2Obj(sh)) return 'shift2';
  if (isShift1Obj(sh)) return 'shift1';
  if (isNonShiftObj(sh)) return 'nonshift';
  return fallback;
}

export function buildBuildingDiagrams(
  state: AppState,
  week: number,
  year: number,
  shiftViewMode: SchemaShiftViewMode
): { hasSavedSchedule: boolean; diagrams: BuildingDiagramData[] } {
  const refSch: ScheduleRecord | null =
    state.history.find((h) => h.weekNumber === week && h.year === year) || null;
  const refEff = refSch ? getEffectiveAssignments(refSch) : [];
  const prevSch = !refSch ? findPreviousSchedule(state, week, year) : null;
  const cycleSummary = computeBuildingRotationCycles(state, refSch || prevSch);
  const bGroups = getBuildingGroups(state, true);
  const weekKey = `${year}-${week}`;
  const pendingOverrides = !refSch ? state.manualRotationOverrides?.[weekKey] : undefined;

  const diagrams: BuildingDiagramData[] = bGroups.map((bg) => {
    const bDepts = bg.depts;
    const bDeptIds = new Set(bDepts.map((d) => d.id));
    const isCritical = bDepts.some((d) => d.priorityTier === 'critical');

    const regularMap = new Map<string, Technician>();
    const fixedMap = new Map<string, { tech: Technician; label: string }>();

    bDepts.forEach((d) => {
      getDeptTechPlacementsSorted(d.id, state, true).forEach((it) => {
        if (it.isCrossBuilding) return;
        if (it.isFixed || it.tech.placementMode === 'fixed') {
          if (!fixedMap.has(it.tech.uid)) {
            const sh = state.shifts.find((s) => s.id === it.tech.fixedShiftId);
            fixedMap.set(it.tech.uid, {
              tech: it.tech,
              label: `${it.tech.name} (Fix: ${sh ? sh.shiftGroup || sh.code : d.name})`,
            });
          }
          return;
        }
        if (it.tech.placementMode === 'regular') {
          regularMap.set(it.tech.uid, it.tech);
        }
      });
    });

    const poolTechs = [...regularMap.values()].sort((a, b) => a.empId.localeCompare(b.empId));
    const N = poolTechs.length;

    const fixedAndLeaderNotes: string[] = [...fixedMap.values()].map((x) => x.label);
    if (refSch) {
      const leadersSeen = new Set<string>();
      refEff.forEach((a) => {
        if (!(a.buildingName === bg.building || bDeptIds.has(a.deptId))) return;
        const t = state.technicians.find((x) => x.uid === a.techUid);
        if (t && (t.role === 'leader' || t.placementMode === 'flexible') && !leadersSeen.has(t.uid)) {
          leadersSeen.add(t.uid);
          const sh = findShiftForSchedule(a.shiftId, refSch, state);
          fixedAndLeaderNotes.push(`${t.name} (${t.role === 'leader' ? 'Leader' : 'Flexible'}: ${sh ? sh.shiftGroup || sh.code : 'Khusus'})`);
        }
      });
    }

    if (N === 0) {
      return {
        building: bg.building,
        isCritical,
        nodes: [],
        fixedAndLeaderNotes,
        chainSummary: '-',
        hasOverrideOrSwap: false,
        hasCanonicalOverride: false,
        hasSwap: false,
        hasFallbackDiff: false,
      };
    }

    interface PositionedTech {
      tech: Technician;
      score: number;
      actualLabel: string;
      virtualLabel: string;
      logical: DiagramNode['logical'];
      actualLogical: DiagramNode['logical'];
      virtualLogical: DiagramNode['logical'];
      hasOverrideDiff: boolean;
      diffReason: 'override' | 'swap' | 'fallback' | null;
      deptsSummary: string;
    }

    const useActualVisual = shiftViewMode === 'actual';
    const positioned: PositionedTech[] = [];

    if (refSch) {
      poolTechs.forEach((t, fallbackIdx) => {
        const sp = (refSch.specialAssignments || []).find((sa) => sa.techUid === t.uid);
        const canon = refSch.canonicalRotation?.[t.uid];
        if (sp?.kind === 'leave') {
          const virtLg = canon?.logicalShiftGroup || 'leave';
          const virtRank = canon?.logicalSlotRank || 1;
          const virtScore = canon ? ringOrderScore(virtLg, virtRank) : 950 + fallbackIdx;
          const actScore = 950 + fallbackIdx;
          positioned.push({
            tech: t,
            score: useActualVisual ? actScore : virtScore,
            actualLabel: `Cuti (${sp.leaveReason || 'Off'})`,
            virtualLabel: canon ? formatLogicalSlotLabel(virtLg, virtRank, canon.logicalSlotTotal) : 'Cuti / Off',
            logical: useActualVisual ? 'leave' : virtLg,
            actualLogical: 'leave',
            virtualLogical: virtLg,
            hasOverrideDiff: Boolean(canon),
            diffReason: canon ? 'override' : null,
            deptsSummary: 'Off Kerja',
          });
          return;
        }

        const allTechAsgs = refEff.filter((a) => a.techUid === t.uid);
        const localTechAsgs = allTechAsgs.filter((a) => a.buildingName === bg.building || bDeptIds.has(a.deptId));
        const asgs = localTechAsgs.length > 0 ? localTechAsgs : allTechAsgs;
        if (!asgs.length) {
          const virtLg = canon?.logicalShiftGroup || 'other';
          const virtRank = canon?.logicalSlotRank || 1;
          const virtScore = canon ? ringOrderScore(virtLg, virtRank) : 960 + fallbackIdx;
          positioned.push({
            tech: t,
            score: useActualVisual ? 960 + fallbackIdx : virtScore,
            actualLabel: 'Stand-by / Kosong',
            virtualLabel: canon ? formatLogicalSlotLabel(virtLg, virtRank, canon.logicalSlotTotal) : '-',
            logical: useActualVisual ? 'other' : virtLg,
            actualLogical: 'other',
            virtualLogical: virtLg,
            hasOverrideDiff: Boolean(canon),
            diffReason: canon ? 'override' : null,
            deptsSummary: '-',
          });
          return;
        }

        const primaryAsg = asgs[0];
        const primarySh = findShiftForSchedule(primaryAsg.shiftId, refSch, state);
        const shLabels = [
          ...new Set(
            asgs.map((a) => {
              if (!a.shiftId) return a.manualShiftLabel || 'Khusus';
              const sh = findShiftForSchedule(a.shiftId, refSch, state);
              return sh ? compactSvgShiftTime(formatCompactShiftLabel(sh)) : '-';
            })
          ),
        ];
        const deptNames = [
          ...new Set(
            asgs.map((a) =>
              a.isMergedBuildingSlot
                ? `${a.buildingName} (Gabung)`
                : state.departments.find((d) => d.id === a.deptId)?.name || '-'
            )
          ),
        ];

        const actualLogical: DiagramNode['logical'] = inferLogicalFromShiftObj(
          primarySh,
          primaryAsg.logicalShiftGroup || 'other'
        );
        const hasMatchingActualRank =
          primaryAsg.logicalShiftGroup === actualLogical && primaryAsg.logicalSlotRank != null;
        const actualRank = hasMatchingActualRank ? primaryAsg.logicalSlotRank! : 1;

        const isSwapped = asgs.some((a) => Boolean(a.swappedTakenFromUid));
        const basePreSwap =
          !canon && isSwapped
            ? refSch.baseAssignments.find(
                (b) => b.techUid === t.uid && (b.buildingName === bg.building || bDeptIds.has(b.deptId))
              ) || refSch.baseAssignments.find((b) => b.techUid === t.uid)
            : undefined;
        const basePreSwapSh = basePreSwap
          ? findShiftForSchedule(basePreSwap.shiftId, refSch, state)
          : undefined;

        const virtualLogical: DiagramNode['logical'] =
          canon?.logicalShiftGroup ||
          (basePreSwap
            ? basePreSwap.logicalShiftGroup || inferLogicalFromShiftObj(basePreSwapSh, actualLogical)
            : primaryAsg.logicalShiftGroup || actualLogical);
        const virtualRank =
          canon?.logicalSlotRank ??
          (basePreSwap ? basePreSwap.logicalSlotRank ?? 1 : primaryAsg.logicalSlotRank ?? 1);
        const virtualTotal =
          canon?.logicalSlotTotal ??
          (basePreSwap ? basePreSwap.logicalSlotTotal ?? 1 : primaryAsg.logicalSlotTotal ?? 1);

        const isCanonDiff = Boolean(
          canon &&
            (canon.logicalShiftGroup !== actualLogical ||
              (hasMatchingActualRank && (canon.logicalSlotRank || 1) !== actualRank))
        );
        const isFallbackDiff =
          !isSwapped &&
          !isCanonDiff &&
          virtualLogical !== actualLogical &&
          virtualLogical !== 'other' &&
          actualLogical !== 'other';
        const diffReason: DiagramNode['diffReason'] = isSwapped
          ? 'swap'
          : isCanonDiff
            ? 'override'
            : isFallbackDiff
              ? 'fallback'
              : null;
        const hasOverrideDiff = diffReason !== null;

        const actualScore =
          actualLogical !== 'other' ? ringOrderScore(actualLogical, actualRank) : 900 + fallbackIdx;
        const virtualScore =
          virtualLogical !== 'other' ? ringOrderScore(virtualLogical, virtualRank) : 900 + fallbackIdx;

        positioned.push({
          tech: t,
          score: useActualVisual ? actualScore : virtualScore,
          actualLabel: shLabels.join(', '),
          virtualLabel:
            virtualLogical !== 'other'
              ? formatLogicalSlotLabel(virtualLogical, virtualRank, virtualTotal)
              : shLabels[0] || '-',
          logical: useActualVisual ? actualLogical : virtualLogical,
          actualLogical,
          virtualLogical,
          hasOverrideDiff,
          diffReason,
          deptsSummary: deptNames.join(', '),
        });
      });
    } else {
      // Predict upcoming/unsaved week based on cycleInfo + prevSch + manual overrides
      const cycleInfo = cycleSummary.buildings.find((b) => b.building === bg.building);
      const slots = cycleInfo?.slots || [];

      const prevMap = new Map<string, { logical: string; rank: number }>();
      if (prevSch) {
        getEffectiveAssignments(prevSch).forEach((a) => {
          if (!regularMap.has(a.techUid) || prevMap.has(a.techUid)) return;
          const canon = prevSch.canonicalRotation?.[a.techUid];
          if (canon) prevMap.set(a.techUid, { logical: canon.logicalShiftGroup, rank: canon.logicalSlotRank || 1 });
          else if (a.logicalShiftGroup) prevMap.set(a.techUid, { logical: a.logicalShiftGroup, rank: a.logicalSlotRank || 1 });
        });
      }

      let autoTechs = [...poolTechs];
      if (prevSch && poolTechs.some((t) => prevMap.has(t.uid))) {
        const ringSorted = [...poolTechs].sort((a, b) => {
          const ra = prevMap.get(a.uid);
          const rb = prevMap.get(b.uid);
          const sa = ra ? ringOrderScore(ra.logical, ra.rank) : 900;
          const sb = rb ? ringOrderScore(rb.logical, rb.rank) : 900;
          return sa !== sb ? sa - sb : a.empId.localeCompare(b.empId);
        });
        const mapped: Technician[] = new Array(N);
        ringSorted.forEach((t, idx) => {
          const nextIdx = state.rotationDirection === 'backward' ? (idx + 1) % N : (idx - 1 + N) % N;
          mapped[nextIdx] = t;
        });
        autoTechs = mapped.filter(Boolean);
      }

      const slotAssignedTechs: (Technician | undefined)[] = slots.map((_, idx) => autoTechs[idx]);
      if (pendingOverrides) {
        const assigned = new Set<string>();
        const usedSlots = new Set<number>();
        Object.entries(pendingOverrides).forEach(([tUid, ov]) => {
          if (ov.building !== bg.building || !regularMap.has(tUid)) return;
          let idx = slots.findIndex(
            (s, i) => !usedSlots.has(i) && s.logical === ov.logicalShiftGroup && s.rank === ov.logicalSlotRank
          );
          if (idx === -1) idx = slots.findIndex((s, i) => !usedSlots.has(i) && s.logical === ov.logicalShiftGroup);
          const techObj = regularMap.get(tUid);
          if (idx !== -1 && techObj) {
            usedSlots.add(idx);
            slotAssignedTechs[idx] = techObj;
            assigned.add(tUid);
          }
        });
        const leftovers = autoTechs.filter((t) => !assigned.has(t.uid));
        let li = 0;
        slots.forEach((_, i) => {
          if (!usedSlots.has(i) && leftovers[li]) {
            slotAssignedTechs[i] = leftovers[li++];
          }
        });
      }

      slots.forEach((sl, idx) => {
        const t = slotAssignedTechs[idx] || poolTechs[idx];
        if (!t) return;
        const matchedShift = state.shifts.find((s) => {
          if (s.isActive === false) return false;
          if (sl.logical === 'shift1') return isShift1Obj(s);
          if (sl.logical === 'shift2') return isShift2Obj(s);
          if (sl.logical === 'shift3') return isShift3Obj(s);
          if (sl.logical === 'nonshift') return isNonShiftObj(s);
          return false;
        });
        positioned.push({
          tech: t,
          score: ringOrderScore(sl.logical, sl.rank),
          actualLabel: matchedShift ? `Est. ${matchedShift.shiftGroup || matchedShift.code}` : 'Belum tersimpan',
          virtualLabel: sl.label,
          logical: sl.logical,
          actualLogical: sl.logical,
          virtualLogical: sl.logical,
          hasOverrideDiff: false,
          diffReason: null,
          deptsSummary: 'Prediksi Minggu Berikutnya',
        });
      });
    }

    // Sort by ring score `[shift3, shift2, shift1(1..k), nonshift]`
    const baseSorted = [...positioned].sort((a, b) => a.score - b.score || a.tech.empId.localeCompare(b.tech.empId));
    // In forward rotation (`nextIdx = idx - 1`), weekly movement order is reversed baseSorted;
    // In backward rotation (`nextIdx = idx + 1`), weekly movement order is baseSorted.
    const flowOrdered = state.rotationDirection === 'backward' ? baseSorted : [...baseSorted].reverse();

    // Rotate starting position so Shift 1 sits cleanly at 12 o'clock when present
    const firstS1Idx = flowOrdered.findIndex((x) => x.logical === 'shift1');
    const rotated =
      firstS1Idx > 0 ? [...flowOrdered.slice(firstS1Idx), ...flowOrdered.slice(0, firstS1Idx)] : flowOrdered;

    const nodes: DiagramNode[] = rotated.map((x) => ({
      tech: x.tech,
      actualLabel: x.actualLabel,
      virtualLabel: x.virtualLabel,
      logical: x.logical,
      actualLogical: x.actualLogical,
      virtualLogical: x.virtualLogical,
      hasOverrideDiff: x.hasOverrideDiff,
      diffReason: x.diffReason,
      deptsSummary: x.deptsSummary,
    }));

    const hasOverrideOrSwap = rotated.some((x) => x.hasOverrideDiff);
    const hasCanonicalOverride = rotated.some((x) => x.diffReason === 'override');
    const hasSwap = rotated.some((x) => x.diffReason === 'swap');
    const hasFallbackDiff = rotated.some((x) => x.diffReason === 'fallback');

    const chainSummary =
      nodes.length > 1
        ? `${nodes.map((n) => n.tech.name).join(' → ')} → ${nodes[0].tech.name}`
        : nodes[0]
          ? `${nodes[0].tech.name} (Tetap)`
          : '-';

    return {
      building: bg.building,
      isCritical,
      nodes,
      fixedAndLeaderNotes,
      chainSummary,
      hasOverrideOrSwap,
      hasCanonicalOverride,
      hasSwap,
      hasFallbackDiff,
    };
  });

  return { hasSavedSchedule: Boolean(refSch), diagrams };
}

export interface CircularBuildingSvgProps {
  diagram: BuildingDiagramData;
  showShift: boolean;
  shiftViewMode: SchemaShiftViewMode;
  directionLabel: string;
  idPrefix?: string;
  maxHeightClass?: string;
}

export const CircularBuildingSvg: React.FC<CircularBuildingSvgProps> = ({
  diagram,
  showShift,
  shiftViewMode,
  directionLabel,
  idPrefix = '',
  maxHeightClass = 'max-h-[360px]',
}) => {
  const { nodes, building } = diagram;
  const N = nodes.length;
  const W_BOX = 500;
  const H_BOX = 430;
  const cx = W_BOX / 2;
  const cy = H_BOX / 2;

  const nodeW = N <= 4 ? 156 : N <= 5 ? 140 : 128;
  const nodeH = !showShift ? 40 : shiftViewMode === 'both' ? 68 : 54;
  const radius = N === 1 ? 0 : N === 2 ? 108 : N <= 4 ? 136 : N <= 6 ? 146 : 154;

  const coords = nodes.map((_, i) => {
    if (N === 1) return { x: cx, y: cy + 28, theta: -Math.PI / 2 };
    const theta = -Math.PI / 2 + (i * 2 * Math.PI) / N;
    return {
      x: cx + radius * Math.cos(theta),
      y: cy + radius * Math.sin(theta),
      theta,
    };
  });

  const intersectRect = (
    boxCenter: { x: number; y: number },
    toward: { x: number; y: number },
    pad = 4
  ): { x: number; y: number } => {
    const dx = toward.x - boxCenter.x;
    const dy = toward.y - boxCenter.y;
    const hw = nodeW / 2 + pad;
    const hh = nodeH / 2 + pad;
    if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return boxCenter;
    const t = Math.min(
      Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : 1e9,
      Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : 1e9
    );
    return { x: boxCenter.x + dx * t, y: boxCenter.y + dy * t };
  };

  const markerId = `arrow-${idPrefix ? `${idPrefix}-` : ''}${building.replace(/[^a-zA-Z0-9]/g, '_')}`;

  return (
    <svg
      viewBox={`0 0 ${W_BOX} ${H_BOX}`}
      className={`w-full h-auto ${maxHeightClass} select-none`}
      role="img"
      aria-label={`Skema perputaran teknisi ${building}`}
    >
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#1e40af" />
        </marker>
      </defs>

      {/* Subtle circular guide ring */}
      {N >= 2 && (
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke="#cbd5e1"
          strokeWidth="1.5"
          strokeDasharray="5 5"
        />
      )}

      {/* Center Hub */}
      {N >= 2 && (
        <g>
          <circle cx={cx} cy={cy} r={45} fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.5" />
          <text
            x={cx}
            y={cy - 10}
            textAnchor="middle"
            fontSize="11"
            fontWeight="700"
            fill="#0f172a"
          >
            {truncateSvgText(building, 14)}
          </text>
          <text
            x={cx}
            y={cy + 6}
            textAnchor="middle"
            fontSize="9.5"
            fontWeight="600"
            fill="#1e40af"
          >
            ↻ Clockwise
          </text>
          <text
            x={cx}
            y={cy + 20}
            textAnchor="middle"
            fontSize="9"
            fontWeight="500"
            fill="#64748b"
          >
            Mode {directionLabel}
          </text>
        </g>
      )}

      {/* Single technician self-loop */}
      {N === 1 && (
        <path
          d={`M ${cx - 32} ${cy - 6} C ${cx - 55} ${cy - 78}, ${cx + 55} ${cy - 78}, ${cx + 32} ${cy - 6}`}
          fill="none"
          stroke="#1e40af"
          strokeWidth="2.5"
          markerEnd={`url(#${markerId})`}
        />
      )}

      {/* Clockwise Curved Arrows between consecutive nodes */}
      {N >= 2 &&
        coords.map((p1, i) => {
          const nextIdx = (i + 1) % N;
          const p2 = coords[nextIdx];
          let dTheta = p2.theta - p1.theta;
          if (dTheta <= 0) dTheta += Math.PI * 2;
          const midTheta = p1.theta + dTheta / 2;
          const ctrlR = N === 2 ? radius + 82 : radius + 44;
          const ctrl = {
            x: cx + ctrlR * Math.cos(midTheta),
            y: cy + ctrlR * Math.sin(midTheta),
          };
          const startPt = intersectRect(p1, ctrl, 3);
          const endPt = intersectRect(p2, ctrl, 5);
          return (
            <path
              key={`edge-${i}`}
              d={`M ${startPt.x.toFixed(1)} ${startPt.y.toFixed(1)} Q ${ctrl.x.toFixed(1)} ${ctrl.y.toFixed(1)} ${endPt.x.toFixed(1)} ${endPt.y.toFixed(1)}`}
              fill="none"
              stroke="#1e40af"
              strokeWidth="2.4"
              strokeLinecap="round"
              markerEnd={`url(#${markerId})`}
            />
          );
        })}

      {/* Technician Nodes */}
      {nodes.map((node, i) => {
        const pos = coords[i];
        const x0 = pos.x - nodeW / 2;
        const y0 = pos.y - nodeH / 2;
        const accent = getLogicalAccent(node.logical);

        return (
          <g key={node.tech.uid}>
            {/* Card Body */}
            <rect
              x={x0}
              y={y0}
              width={nodeW}
              height={nodeH}
              rx={10}
              ry={10}
              fill="#ffffff"
              stroke={accent.stroke}
              strokeWidth="2"
            />
            {/* Top subtle band */}
            <rect
              x={x0 + 1}
              y={y0 + 1}
              width={nodeW - 2}
              height={18}
              rx={8}
              ry={8}
              fill={accent.fill}
            />
            {/* Step Number + Emp ID */}
            <text
              x={x0 + 10}
              y={y0 + 13}
              fontSize="9.5"
              fontWeight="700"
              fill={accent.badgeText}
            >
              #{i + 1} · {truncateSvgText(node.tech.empId, 10)}
            </text>
            {node.diffReason && showShift && (
              <text
                x={x0 + nodeW - 8}
                y={y0 + 13}
                textAnchor="end"
                fontSize="8"
                fontWeight="700"
                fill="#b45309"
              >
                {node.diffReason === 'swap'
                  ? '⇄ Tukar'
                  : node.diffReason === 'override'
                    ? '* Override'
                    : '* Beda'}
              </text>
            )}
            {/* Technician Name */}
            <text
              x={pos.x}
              y={y0 + (showShift ? 33 : 31)}
              textAnchor="middle"
              fontSize="11.5"
              fontWeight="700"
              fill="#0f172a"
            >
              {truncateSvgText(node.tech.name, N <= 4 ? 20 : 16)}
            </text>

            {/* Optional Shift Display (Aktual / Virtual / Both) */}
            {showShift && shiftViewMode === 'actual' && (
              <text
                x={pos.x}
                y={y0 + 47}
                textAnchor="middle"
                fontSize="9.2"
                fontWeight="600"
                fill={accent.badgeText}
              >
                {truncateSvgText(node.actualLabel, 26)}
              </text>
            )}
            {showShift && shiftViewMode === 'virtual' && (
              <text
                x={pos.x}
                y={y0 + 47}
                textAnchor="middle"
                fontSize="9.2"
                fontWeight="700"
                fill={accent.badgeText}
              >
                {truncateSvgText(`Virtual: ${node.virtualLabel}`, 26)}
              </text>
            )}
            {showShift && shiftViewMode === 'both' && (
              <>
                <text
                  x={pos.x}
                  y={y0 + 47}
                  textAnchor="middle"
                  fontSize="8.6"
                  fontWeight="600"
                  fill={node.hasOverrideDiff ? '#b45309' : '#334155'}
                >
                  {truncateSvgText(`Akt: ${node.actualLabel}`, 28)}
                </text>
                <text
                  x={pos.x}
                  y={y0 + 60}
                  textAnchor="middle"
                  fontSize="8.6"
                  fontWeight="700"
                  fill={accent.badgeText}
                >
                  {truncateSvgText(`Vir: ${node.virtualLabel}`, 28)}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
};

export const RotationDiagramModal: React.FC<RotationDiagramModalProps> = ({
  open,
  onClose,
  state,
  initialWeek,
  initialYear,
  dashboardWeek,
  dashboardYear,
  onExportPng,
}) => {
  const diagramAreaRef = useRef<HTMLDivElement>(null);
  const [nav, setNav] = useState({ week: initialWeek, year: initialYear });
  const [showShift, setShowShift] = useState(true);
  const [shiftViewMode, setShiftViewMode] = useState<SchemaShiftViewMode>('actual');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (open) {
      setNav({ week: initialWeek, year: initialYear });
    }
  }, [open, initialWeek, initialYear]);

  const availableYears = useMemo(
    () =>
      [...new Set([...state.history.map((h) => h.year), dashboardYear, initialYear])].sort((a, b) => a - b),
    [state.history, dashboardYear, initialYear]
  );

  const effectiveViewMode: SchemaShiftViewMode = showShift ? shiftViewMode : 'virtual';

  const { hasSavedSchedule, diagrams } = useMemo(
    () => buildBuildingDiagrams(state, nav.week, nav.year, effectiveViewMode),
    [state, nav.week, nav.year, effectiveViewMode]
  );

  const directionLabel = state.rotationDirection === 'backward' ? 'Mundur' : 'Maju';

  const handleExport = async () => {
    if (!diagramAreaRef.current) return;
    setExporting(true);
    try {
      await exportElementToPng(
        diagramAreaRef.current,
        `Skema_Rotasi_Teknisi_W${nav.week}_${nav.year}.png`
      );
      onExportPng?.(nav.week, nav.year);
    } finally {
      setExporting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Skema Perputaran Teknisi per Gedung (Clockwise)"
      size="xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Tutup
          </button>
          <button
            type="button"
            disabled={exporting || diagrams.length === 0}
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-40"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            {exporting ? 'Menyimpan...' : 'Unduh Gambar Skema (.png)'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Controls Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <WeekNavigator
            week={nav.week}
            year={nav.year}
            onChange={setNav}
            dashboardWeek={dashboardWeek}
            dashboardYear={dashboardYear}
            availableYears={availableYears}
            hasSavedSchedule={hasSavedSchedule}
          />

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={showShift}
                onChange={(e) => setShowShift(e.target.checked)}
                className="h-4 w-4 accent-blue-700"
              />
              <span>Tampilkan Shift Saat Ini</span>
            </label>

            {showShift && (
              <div className="inline-flex rounded-lg bg-slate-200/80 p-1">
                {(
                  [
                    ['actual', 'Aktual'],
                    ['virtual', 'Virtual'],
                    ['both', 'Keduanya'],
                  ] as const
                ).map(([mode, lbl]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setShiftViewMode(mode)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                      shiftViewMode === mode
                        ? 'bg-white text-blue-950 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Exportable Schema Canvas */}
        <div ref={diagramAreaRef} className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b-2 border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-800">
                <RotateCw className="h-4 w-4" />
              </div>
              <div>
                <h4 className="text-sm sm:text-base font-extrabold text-slate-900">
                  SKEMA PERPUTARAN ROTASI TEKNISI PER GEDUNG
                </h4>
                <p className="text-xs text-slate-600">
                  Arah panah searah jarum jam (clockwise) menunjukkan perpindahan posisi rotasi minggu berikutnya · Mode{' '}
                  <strong className="text-blue-900">{directionLabel}</strong>
                </p>
              </div>
            </div>
            <div className="text-left sm:text-right text-xs font-mono-data font-bold text-blue-950">
              <div>
                Week #{nav.week} ({nav.year})
              </div>
              <div className="text-[11px] font-sans font-semibold text-slate-500">
                {hasSavedSchedule ? 'Berdasarkan Jadwal Tersimpan' : 'Prediksi / Simulasi Rotasi'}
                {showShift
                  ? ` · Shift ${shiftViewMode === 'actual' ? 'Aktual' : shiftViewMode === 'virtual' ? 'Virtual' : 'Aktual & Virtual'}`
                  : ' · Tanpa Label Shift'}
              </div>
            </div>
          </div>

          {diagrams.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
              Belum ada gedung aktif untuk ditampilkan dalam skema perputaran.
            </div>
          ) : (
            <div
              className={`grid grid-cols-1 gap-4 ${
                diagrams.length === 1
                  ? 'max-w-xl mx-auto'
                  : diagrams.length === 2
                    ? 'md:grid-cols-2'
                    : 'md:grid-cols-2 xl:grid-cols-3'
              }`}
            >
              {diagrams.map((dg) => (
                <div
                  key={dg.building}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
                    <div>
                      <h5 className="text-sm font-bold text-slate-900">{dg.building}</h5>
                      {dg.isCritical && (
                        <div className="text-[10.5px] font-semibold text-amber-800">
                          Memiliki Bagian Prioritas Kritis
                        </div>
                      )}
                    </div>
                    <span className="text-xs font-mono-data font-semibold text-slate-600">
                      {dg.nodes.length} teknisi rotasi
                    </span>
                  </div>

                  {dg.nodes.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center py-12 text-center text-xs italic text-slate-500">
                      Belum ada teknisi rotasi reguler di {dg.building}.
                    </div>
                  ) : (
                    <div className="rounded-lg border border-slate-200 bg-white p-1.5">
                      <CircularBuildingSvg
                        diagram={dg}
                        showShift={showShift}
                        shiftViewMode={shiftViewMode}
                        directionLabel={directionLabel}
                      />
                    </div>
                  )}

                  <div className="space-y-1 text-[11px] text-slate-700 leading-relaxed">
                    <div>
                      <span className="font-bold text-slate-900">Urutan Putaran:</span>{' '}
                      <span className="font-medium">{dg.chainSummary}</span>
                    </div>
                    {dg.hasOverrideOrSwap && (() => {
                      const reasons: string[] = [];
                      if (dg.hasCanonicalOverride) reasons.push('override rotasi manual (Khusus Minggu Ini)');
                      if (dg.hasSwap) reasons.push('Tukar Shift');
                      if (dg.hasFallbackDiff) reasons.push('penyesuaian shift otomatis/fallback');
                      const reasonText = reasons.join(' dan ');
                      return (
                        <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10.5px] font-medium text-amber-900">
                          * Minggu ini memiliki {reasonText} sehingga posisi/shift Aktual berbeda dari basis rotasi Virtual yang dilanjutkan ke minggu berikutnya.
                        </div>
                      );
                    })()}
                    {dg.fixedAndLeaderNotes.length > 0 && (
                      <div className="text-slate-500">
                        <span className="font-semibold text-slate-700">Non-Rotasi / Leader:</span>{' '}
                        {dg.fixedAndLeaderNotes.join(' · ')}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
