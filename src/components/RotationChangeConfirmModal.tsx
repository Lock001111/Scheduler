import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Info, RotateCw } from 'lucide-react';
import type { ActivityLogCategory, AppState } from '../types/schedule';
import { stepWeekPair } from '../utils/dates';
import { Modal } from './Modal';
import {
  buildBuildingDiagrams,
  CircularBuildingSvg,
  type BuildingDiagramData,
  type SchemaShiftViewMode,
} from './RotationDiagramModal';

export interface PendingConfirmedAction {
  title: string;
  description: string;
  confirmLabel: string;
  variant?: 'primary' | 'danger' | 'warning';
  currentState: AppState;
  proposedState: AppState;
  baseWeek: number;
  baseYear: number;
  focusBuildings?: string[];
  showRotationPreview?: boolean;
  extraSummaryLines?: string[];
  logCategory: ActivityLogCategory;
  logAction: string;
  logDetail: string;
  successMessage: string;
}

interface BuildingDiffRow {
  techUid: string;
  empId: string;
  name: string;
  beforeStep: number | null;
  afterStep: number | null;
  beforeShift: string;
  afterShift: string;
  beforeVirtual: string;
  afterVirtual: string;
  status: 'changed' | 'added' | 'removed' | 'same';
}

interface BuildingComparison {
  building: string;
  before: BuildingDiagramData | null;
  after: BuildingDiagramData | null;
  rows: BuildingDiffRow[];
  hasChange: boolean;
}

function buildEmptyDiagram(building: string): BuildingDiagramData {
  return {
    building,
    isCritical: false,
    nodes: [],
    fixedAndLeaderNotes: [],
    chainSummary: '-',
    hasOverrideOrSwap: false,
    hasCanonicalOverride: false,
    hasSwap: false,
    hasFallbackDiff: false,
  };
}

function compareDiagramsForWeek(
  beforeRes: { hasSavedSchedule: boolean; diagrams: BuildingDiagramData[] },
  afterRes: { hasSavedSchedule: boolean; diagrams: BuildingDiagramData[] },
  focusBuildings?: string[],
  directionChanged = false
): BuildingComparison[] {
  const beforeMap = new Map(beforeRes.diagrams.map((d) => [d.building, d]));
  const afterMap = new Map(afterRes.diagrams.map((d) => [d.building, d]));
  const allNames = [...new Set([...beforeMap.keys(), ...afterMap.keys()])];
  const focusSet = focusBuildings && focusBuildings.length > 0 ? new Set(focusBuildings) : null;

  const list: BuildingComparison[] = allNames.map((bn) => {
    const before = beforeMap.get(bn) || null;
    const after = afterMap.get(bn) || null;
    const bNodes = before?.nodes || [];
    const aNodes = after?.nodes || [];

    const bIdxMap = new Map(bNodes.map((n, i) => [n.tech.uid, { node: n, step: i + 1 }]));
    const aIdxMap = new Map(aNodes.map((n, i) => [n.tech.uid, { node: n, step: i + 1 }]));
    const techUids = [
      ...new Set([...aNodes.map((n) => n.tech.uid), ...bNodes.map((n) => n.tech.uid)]),
    ];

    const rows: BuildingDiffRow[] = techUids.map((uid) => {
      const b = bIdxMap.get(uid);
      const a = aIdxMap.get(uid);
      const refTech = a?.node.tech || b!.node.tech;

      let status: BuildingDiffRow['status'] = 'same';
      if (!b && a) status = 'added';
      else if (b && !a) status = 'removed';
      else if (
        b &&
        a &&
        (b.step !== a.step ||
          b.node.actualLabel !== a.node.actualLabel ||
          b.node.virtualLabel !== a.node.virtualLabel)
      ) {
        status = 'changed';
      }

      return {
        techUid: uid,
        empId: refTech.empId,
        name: refTech.name,
        beforeStep: b ? b.step : null,
        afterStep: a ? a.step : null,
        beforeShift: b ? b.node.actualLabel : '-',
        afterShift: a ? a.node.actualLabel : '-',
        beforeVirtual: b ? b.node.virtualLabel : '-',
        afterVirtual: a ? a.node.virtualLabel : '-',
        status,
      };
    });

    const hasChange =
      directionChanged ||
      !before !== !after ||
      before?.chainSummary !== after?.chainSummary ||
      before?.isCritical !== after?.isCritical ||
      rows.some((r) => r.status !== 'same');

    return { building: bn, before, after, rows, hasChange };
  });

  if (focusSet) {
    const focused = list.filter((c) => focusSet.has(c.building) || c.hasChange);
    return focused.length > 0 ? focused : list;
  }

  const changed = list.filter((c) => c.hasChange);
  return changed.length > 0 ? changed : list;
}

interface RotationChangeConfirmModalProps {
  open: boolean;
  action: PendingConfirmedAction | null;
  onCancel: () => void;
  onConfirm: (action: PendingConfirmedAction) => void;
}

export const RotationChangeConfirmModal: React.FC<RotationChangeConfirmModalProps> = ({
  open,
  action,
  onCancel,
  onConfirm,
}) => {
  const [weekTab, setWeekTab] = useState<'both' | 'current' | 'next'>('both');
  const [selectedBuilding, setSelectedBuilding] = useState<string>('ALL');
  const [showShift, setShowShift] = useState(true);
  const [shiftViewMode, setShiftViewMode] = useState<SchemaShiftViewMode>('virtual');

  useEffect(() => {
    if (!open || !action) return;
    setWeekTab('both');
    setSelectedBuilding('ALL');
    setShowShift(true);
    const hasCurrentSaved = action.currentState.history.some(
      (h) => h.weekNumber === action.baseWeek && h.year === action.baseYear
    );
    setShiftViewMode(hasCurrentSaved ? 'actual' : 'virtual');
  }, [open, action]);

  const previewData = useMemo(() => {
    if (!action || action.showRotationPreview === false) return null;
    const effectiveMode: SchemaShiftViewMode = showShift ? shiftViewMode : 'virtual';
    const nextPair = stepWeekPair(action.baseWeek, action.baseYear, 1);
    const directionChanged =
      action.currentState.rotationDirection !== action.proposedState.rotationDirection;

    const curBefore = buildBuildingDiagrams(
      action.currentState,
      action.baseWeek,
      action.baseYear,
      effectiveMode
    );
    const curAfter = buildBuildingDiagrams(
      action.proposedState,
      action.baseWeek,
      action.baseYear,
      effectiveMode
    );
    const curComparisons = compareDiagramsForWeek(
      curBefore,
      curAfter,
      action.focusBuildings,
      directionChanged
    );

    const nextBefore = buildBuildingDiagrams(
      action.currentState,
      nextPair.week,
      nextPair.year,
      effectiveMode
    );
    const nextAfter = buildBuildingDiagrams(
      action.proposedState,
      nextPair.week,
      nextPair.year,
      effectiveMode
    );
    const nextComparisons = compareDiagramsForWeek(
      nextBefore,
      nextAfter,
      action.focusBuildings,
      directionChanged
    );

    const allBuildings = [
      ...new Set([
        ...curComparisons.map((c) => c.building),
        ...nextComparisons.map((c) => c.building),
      ]),
    ];

    const curChangedCount = curComparisons.filter((c) => c.hasChange).length;
    const nextChangedCount = nextComparisons.filter((c) => c.hasChange).length;

    return {
      nextPair,
      curHasSaved: curBefore.hasSavedSchedule,
      nextHasSaved: nextBefore.hasSavedSchedule,
      curComparisons,
      nextComparisons,
      allBuildings,
      curChangedCount,
      nextChangedCount,
      directionBefore: action.currentState.rotationDirection === 'backward' ? 'Mundur' : 'Maju',
      directionAfter: action.proposedState.rotationDirection === 'backward' ? 'Mundur' : 'Maju',
    };
  }, [action, showShift, shiftViewMode]);

  if (!action) return null;

  const variant = action.variant || 'warning';
  const showPreview = action.showRotationPreview !== false && Boolean(previewData);

  const confirmBtnCls =
    variant === 'danger'
      ? 'bg-red-600 hover:bg-red-700 text-white'
      : variant === 'primary'
        ? 'bg-blue-800 hover:bg-blue-900 text-white'
        : 'bg-amber-600 hover:bg-amber-700 text-white';

  const bannerCls =
    variant === 'danger'
      ? 'border-red-200 bg-red-50/80 text-red-950'
      : variant === 'primary'
        ? 'border-blue-200 bg-blue-50/80 text-blue-950'
        : 'border-amber-200 bg-amber-50/80 text-amber-950';

  const renderWeekSection = (
    label: string,
    week: number,
    year: number,
    hasSaved: boolean,
    comparisons: BuildingComparison[],
    idPrefix: string
  ) => {
    const filtered =
      selectedBuilding === 'ALL'
        ? comparisons
        : comparisons.filter((c) => c.building === selectedBuilding);

    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-800 pb-2">
          <div className="flex items-center gap-2">
            <RotateCw className="h-4 w-4 text-blue-800 shrink-0" />
            <h4 className="text-xs sm:text-sm font-extrabold text-slate-900">
              {label} · Week #{week} ({year})
            </h4>
          </div>
          <span className="text-[11px] font-semibold text-slate-600">
            {hasSaved ? 'Jadwal Tersimpan' : 'Prediksi / Belum Tersimpan'}
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
            Tidak ada data rotasi gedung untuk filter yang dipilih.
          </div>
        ) : (
          <div className="space-y-4">
            {filtered.map((comp) => (
              <div
                key={`${idPrefix}-${comp.building}`}
                className={`rounded-xl border p-3.5 space-y-3 ${
                  comp.hasChange
                    ? 'border-blue-300 bg-blue-50/30'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                  <div className="font-bold text-slate-900 text-xs sm:text-sm">
                    {comp.building}
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap ${
                      comp.hasChange
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : 'bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {comp.hasChange ? 'Ada Perubahan Rotasi' : 'Tidak Berubah'}
                  </span>
                </div>

                {/* Side-by-side Visual Diagrams */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {/* Before */}
                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                      <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">
                        Sebelum
                      </span>
                      <span className="text-[10.5px] font-mono-data text-slate-500">
                        {comp.before?.nodes.length || 0} teknisi · Mode {previewData?.directionBefore}
                      </span>
                    </div>
                    {!comp.before || comp.before.nodes.length === 0 ? (
                      <div className="flex h-[180px] items-center justify-center text-xs italic text-slate-400">
                        Tidak ada teknisi rotasi reguler
                      </div>
                    ) : (
                      <CircularBuildingSvg
                        diagram={comp.before || buildEmptyDiagram(comp.building)}
                        showShift={showShift}
                        shiftViewMode={shiftViewMode}
                        directionLabel={previewData?.directionBefore || 'Mundur'}
                        idPrefix={`${idPrefix}-bef`}
                        maxHeightClass="max-h-[260px]"
                      />
                    )}
                    <div className="text-[10.5px] text-slate-600 leading-snug">
                      <span className="font-semibold text-slate-800">Urutan:</span>{' '}
                      {comp.before?.chainSummary || '-'}
                    </div>
                  </div>

                  {/* After */}
                  <div
                    className={`rounded-lg border bg-white p-2.5 flex flex-col gap-1.5 ${
                      comp.hasChange ? 'border-emerald-400 ring-1 ring-emerald-400/20' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                      <span
                        className={`text-[11px] font-bold uppercase tracking-wide ${
                          comp.hasChange ? 'text-emerald-800' : 'text-slate-600'
                        }`}
                      >
                        Sesudah Perubahan
                      </span>
                      <span className="text-[10.5px] font-mono-data text-slate-500">
                        {comp.after?.nodes.length || 0} teknisi · Mode {previewData?.directionAfter}
                      </span>
                    </div>
                    {!comp.after || comp.after.nodes.length === 0 ? (
                      <div className="flex h-[180px] items-center justify-center text-xs italic text-slate-400">
                        Tidak ada teknisi rotasi reguler
                      </div>
                    ) : (
                      <CircularBuildingSvg
                        diagram={comp.after || buildEmptyDiagram(comp.building)}
                        showShift={showShift}
                        shiftViewMode={shiftViewMode}
                        directionLabel={previewData?.directionAfter || 'Mundur'}
                        idPrefix={`${idPrefix}-aft`}
                        maxHeightClass="max-h-[260px]"
                      />
                    )}
                    <div className="text-[10.5px] text-slate-700 leading-snug">
                      <span className="font-semibold text-emerald-800">Urutan:</span>{' '}
                      {comp.after?.chainSummary || '-'}
                    </div>
                  </div>
                </div>

                {/* Data Diff Table */}
                {comp.rows.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                    <table className="w-full border-collapse text-[11px]">
                      <thead>
                        <tr className="bg-slate-900 text-white">
                          <th className="border border-slate-700 px-2.5 py-1.5 text-left">Teknisi</th>
                          <th className="border border-slate-700 px-2.5 py-1.5 text-left">Sebelum (Urutan / Shift)</th>
                          <th className="border border-slate-700 px-2 py-1.5 text-center w-6"></th>
                          <th className="border border-slate-700 px-2.5 py-1.5 text-left">Sesudah (Urutan / Shift)</th>
                          <th className="border border-slate-700 px-2.5 py-1.5 text-center whitespace-nowrap w-24">
                            Status
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {comp.rows.map((r, idx) => {
                          const rowBg =
                            r.status === 'added'
                              ? 'bg-emerald-50/70'
                              : r.status === 'removed'
                                ? 'bg-red-50/70'
                                : r.status === 'changed'
                                  ? 'bg-amber-50/60'
                                  : idx % 2 === 0
                                    ? 'bg-white'
                                    : 'bg-slate-50/50';
                          const statusLabel =
                            r.status === 'added'
                              ? 'Masuk'
                              : r.status === 'removed'
                                ? 'Keluar'
                                : r.status === 'changed'
                                  ? 'Berubah'
                                  : 'Tetap';
                          const statusCls =
                            r.status === 'added'
                              ? 'bg-emerald-100 text-emerald-900'
                              : r.status === 'removed'
                                ? 'bg-red-100 text-red-900'
                                : r.status === 'changed'
                                  ? 'bg-amber-100 text-amber-900'
                                  : 'bg-slate-100 text-slate-600';

                          const befText =
                            r.beforeStep === null
                              ? '-'
                              : `#${r.beforeStep} · ${
                                  shiftViewMode === 'actual' ? r.beforeShift : r.beforeVirtual
                                }${
                                  shiftViewMode === 'both' ? ` (Akt: ${r.beforeShift})` : ''
                                }`;
                          const aftText =
                            r.afterStep === null
                              ? '-'
                              : `#${r.afterStep} · ${
                                  shiftViewMode === 'actual' ? r.afterShift : r.afterVirtual
                                }${
                                  shiftViewMode === 'both' ? ` (Akt: ${r.afterShift})` : ''
                                }`;

                          return (
                            <tr key={r.techUid} className={rowBg}>
                              <td className="border border-slate-200 px-2.5 py-1.5 font-bold text-slate-900 whitespace-nowrap">
                                {r.name}{' '}
                                <span className="font-mono-data font-normal text-slate-500">
                                  ({r.empId})
                                </span>
                              </td>
                              <td className="border border-slate-200 px-2.5 py-1.5 text-slate-700">
                                {befText}
                              </td>
                              <td className="border border-slate-200 px-2 py-1.5 text-center text-slate-400">
                                <ArrowRight className="h-3 w-3 inline" />
                              </td>
                              <td className="border border-slate-200 px-2.5 py-1.5 font-semibold text-slate-900">
                                {aftText}
                              </td>
                              <td className="border border-slate-200 px-2.5 py-1.5 text-center">
                                <span
                                  className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap ${statusCls}`}
                                >
                                  {statusLabel}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={action.title}
      size={showPreview ? 'xl' : 'sm'}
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
            onClick={() => onConfirm(action)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold ${confirmBtnCls}`}
          >
            {variant === 'danger' ? (
              <AlertTriangle className="h-3.5 w-3.5" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            {action.confirmLabel}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {/* Impact Summary Banner */}
        <div className={`rounded-lg border p-3 flex items-start gap-2.5 ${bannerCls}`}>
          {variant === 'primary' ? (
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-blue-700" />
          ) : (
            <AlertTriangle
              className={`h-4 w-4 shrink-0 mt-0.5 ${
                variant === 'danger' ? 'text-red-600' : 'text-amber-600'
              }`}
            />
          )}
          <div className="space-y-1 leading-relaxed">
            <p className="font-semibold">{action.description}</p>
            {action.extraSummaryLines && action.extraSummaryLines.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] opacity-90">
                {action.extraSummaryLines.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Visual & Data Rotation Preview */}
        {showPreview && previewData && (
          <div className="space-y-4">
            {/* Controls Bar */}
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    [
                      'both',
                      `Kedua Minggu`,
                    ],
                    [
                      'current',
                      `Minggu Ini (W#${action.baseWeek})${
                        previewData.curChangedCount > 0 ? ` · ${previewData.curChangedCount} berubah` : ''
                      }`,
                    ],
                    [
                      'next',
                      `Minggu Depan (W#${previewData.nextPair.week})${
                        previewData.nextChangedCount > 0 ? ` · ${previewData.nextChangedCount} berubah` : ''
                      }`,
                    ],
                  ] as const
                ).map(([key, lbl]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setWeekTab(key)}
                    className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      weekTab === key
                        ? 'bg-blue-800 text-white'
                        : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {previewData.allBuildings.length > 1 && (
                  <select
                    value={selectedBuilding}
                    onChange={(e) => setSelectedBuilding(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800"
                  >
                    <option value="ALL">Semua Gedung ({previewData.allBuildings.length})</option>
                    {previewData.allBuildings.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                )}

                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={showShift}
                    onChange={(e) => setShowShift(e.target.checked)}
                    className="h-3.5 w-3.5 accent-blue-700"
                  />
                  <span>Label Shift</span>
                </label>

                {showShift && (
                  <div className="inline-flex rounded-md bg-slate-200/80 p-0.5">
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
                        className={`rounded px-2 py-0.5 text-[10.5px] font-semibold transition-colors whitespace-nowrap ${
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

            {previewData.curHasSaved && (
              <div className="rounded-md border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-[11px] text-blue-900">
                Catatan: Jadwal <strong>W#{action.baseWeek}/{action.baseYear}</strong> sudah tersimpan — perubahan aturan Master umumnya terlihat penuh pada prediksi <strong>W#{previewData.nextPair.week}/{previewData.nextPair.year}</strong> (atau jika jadwal dibuat ulang).
              </div>
            )}

            {/* Week Previews */}
            {(weekTab === 'both' || weekTab === 'current') &&
              renderWeekSection(
                'Minggu Ini / Terjadwal',
                action.baseWeek,
                action.baseYear,
                previewData.curHasSaved,
                previewData.curComparisons,
                'cur'
              )}

            {(weekTab === 'both' || weekTab === 'next') &&
              renderWeekSection(
                'Minggu Depannya',
                previewData.nextPair.week,
                previewData.nextPair.year,
                previewData.nextHasSaved,
                previewData.nextComparisons,
                'nxt'
              )}
          </div>
        )}
      </div>
    </Modal>
  );
};
