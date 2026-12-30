import React from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type { AppState, OutputMode, OutputTableStyleConfig, ScheduleRecord } from '../types/schedule';
import { normalizeOutputStyleConfig } from '../utils/defaults';
import { buildModeDeptStructure } from '../utils/outputView';

interface TableSizePanelProps {
  open: boolean;
  onClose: () => void;
  schedule: ScheduleRecord | null;
  state: AppState;
  outputMode: OutputMode;
  isCompact: boolean;
  onUpdateStyle: (patch: Partial<OutputTableStyleConfig>) => void;
}

export const TableSizePanel: React.FC<TableSizePanelProps> = ({
  open,
  onClose,
  schedule,
  state,
  outputMode,
  isCompact,
  onUpdateStyle,
}) => {
  if (!open) return null;

  const cfg = normalizeOutputStyleConfig(state.outputStyleConfig);
  const widthPct = cfg.tableScaleWidth ?? 100;
  const heightPct = cfg.tableScaleHeight ?? 100;
  const colWidths = cfg.tableColWidths || {};

  const bData = schedule ? buildModeDeptStructure(schedule, state, isCompact) : [];
  const matrixCols = bData.flatMap((b) =>
    b.isMergedBuilding
      ? [{ key: `bldg:${b.building}`, label: b.building, defaultPx: 150 }]
      : b.deptBlocks.map((db) => ({
          key: `dept:${db.dept.id}`,
          label: `${b.building} · ${db.dept.name}`,
          defaultPx: 145,
        }))
  );

  const listCols =
    outputMode === 'shift'
      ? isCompact
        ? [
            { label: 'Jam Kerja Aktif', defaultPx: 200 },
            { label: 'Lokasi Gedung', defaultPx: 210 },
            { label: 'Nama Teknisi', defaultPx: 280 },
          ]
        : [
            { label: 'Jam Kerja Aktif', defaultPx: 180 },
            { label: 'Lokasi Gedung', defaultPx: 130 },
            { label: 'Bagian Produksi', defaultPx: 210 },
            { label: 'Nama Teknisi', defaultPx: 200 },
            { label: 'Keterangan', defaultPx: 260 },
          ]
      : isCompact
        ? [
            { label: 'Lokasi Gedung', defaultPx: 210 },
            { label: 'Jam Kerja Aktif', defaultPx: 200 },
            { label: 'Nama Teknisi', defaultPx: 280 },
          ]
        : [
            { label: 'Lokasi Gedung', defaultPx: 130 },
            { label: 'Bagian Produksi', defaultPx: 210 },
            { label: 'Jam Kerja Aktif', defaultPx: 180 },
            { label: 'Nama Teknisi', defaultPx: 200 },
            { label: 'Keterangan', defaultPx: 260 },
          ];

  const listKey =
    outputMode === 'shift'
      ? isCompact
        ? 'shiftCompact'
        : 'shiftStd'
      : isCompact
        ? 'deptCompact'
        : 'deptStd';

  const currentListArr = colWidths[listKey] || [];

  const updateMatrixCol = (key: string, px: number) => {
    const nextMatrix = { ...(colWidths.matrix || {}) };
    if (px <= 0) delete nextMatrix[key];
    else nextMatrix[key] = px;
    onUpdateStyle({
      tableColWidths: {
        ...colWidths,
        matrix: Object.keys(nextMatrix).length > 0 ? nextMatrix : undefined,
      },
    });
  };

  const updateListCol = (idx: number, px: number) => {
    const next = listCols.map((c, i) => currentListArr[i] || c.defaultPx);
    next[idx] = px;
    onUpdateStyle({
      tableColWidths: {
        ...colWidths,
        [listKey]: next,
      },
    });
  };

  const resetAll = () => {
    onUpdateStyle({
      tableScaleWidth: 100,
      tableScaleHeight: 100,
      tableColWidths: undefined,
    });
  };

  const resetCurrentModeCols = () => {
    if (outputMode === 'matrix') {
      const nextCw = { ...colWidths };
      delete nextCw.matrix;
      onUpdateStyle({ tableColWidths: Object.keys(nextCw).length > 0 ? nextCw : undefined });
    } else {
      const nextCw = { ...colWidths };
      delete nextCw[listKey];
      onUpdateStyle({ tableColWidths: Object.keys(nextCw).length > 0 ? nextCw : undefined });
    }
  };

  return (
    <div className="no-export mb-3.5 rounded-xl border border-blue-200 bg-blue-50/45 p-3 sm:p-4 text-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/80 pb-2">
        <div className="flex items-center gap-2 font-bold text-blue-950">
          <SlidersHorizontal className="h-4 w-4 text-blue-800" />
          <span>Pengaturan Ukuran Tabel &amp; Lebar Kolom</span>
          <span className="text-[10.5px] font-medium text-slate-600">
            (Tersimpan otomatis &amp; ikut diterapkan pada Export Excel/PNG)
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={resetAll}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            title="Kembalikan lebar, tinggi, dan semua kolom ke default"
          >
            <RotateCcw className="h-3 w-3" />
            Reset Semua
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-slate-900"
            title="Tutup panel ukuran"
            aria-label="Tutup panel ukuran"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Global Table Width & Row Height */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="font-semibold text-slate-700">Lebar Seluruh Tabel (Skala Kolom)</label>
            <span className="font-mono-data font-bold text-blue-900">{widthPct}%</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={60}
              max={140}
              step={5}
              value={widthPct}
              onChange={(e) => onUpdateStyle({ tableScaleWidth: Number(e.target.value) })}
              className="flex-1 accent-blue-700"
            />
            <input
              type="number"
              min={60}
              max={140}
              value={widthPct}
              onChange={(e) => onUpdateStyle({ tableScaleWidth: Math.min(140, Math.max(60, Number(e.target.value) || 100)) })}
              className="w-16 rounded border border-slate-300 px-2 py-1 text-right font-mono-data text-[11px]"
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="font-semibold text-slate-700">Tinggi Baris Tabel (Padding Otomatis)</label>
            <span className="font-mono-data font-bold text-blue-900">{heightPct}%</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={60}
              max={160}
              step={5}
              value={heightPct}
              onChange={(e) => onUpdateStyle({ tableScaleHeight: Number(e.target.value) })}
              className="flex-1 accent-blue-700"
            />
            <input
              type="number"
              min={60}
              max={160}
              value={heightPct}
              onChange={(e) => onUpdateStyle({ tableScaleHeight: Math.min(160, Math.max(60, Number(e.target.value) || 100)) })}
              className="w-16 rounded border border-slate-300 px-2 py-1 text-right font-mono-data text-[11px]"
            />
          </div>
        </div>
      </div>

      {/* Per-column Width Overrides */}
      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-slate-700">
            Lebar Kolom Individual — Mode{' '}
            <span className="text-blue-900">
              {outputMode === 'matrix' ? 'Matriks Shift' : outputMode === 'dept' ? 'Per Bagian' : 'Per Jam Kerja'}
              {isCompact ? ' (Compact)' : ' (Standar)'}
            </span>
          </div>
          <button
            type="button"
            onClick={resetCurrentModeCols}
            className="text-[11px] font-semibold text-blue-800 hover:underline"
          >
            Reset kolom mode ini
          </button>
        </div>

        {outputMode === 'matrix' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-48 overflow-y-auto pr-1">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-700 truncate">Jam Kerja Aktif</span>
                <span className="font-mono-data text-slate-500">
                  {colWidths.matrix?.shift ? `${colWidths.matrix.shift}px` : 'Auto'}
                </span>
              </div>
              <input
                type="range"
                min={90}
                max={320}
                step={5}
                value={colWidths.matrix?.shift || 165}
                onChange={(e) => updateMatrixCol('shift', Number(e.target.value))}
                className="w-full accent-slate-700"
              />
            </div>
            {matrixCols.map((mc) => (
              <div key={mc.key} className="space-y-1">
                <div className="flex items-center justify-between text-[11px] gap-1">
                  <span className="font-medium text-slate-700 truncate" title={mc.label}>
                    {mc.label}
                  </span>
                  <span className="font-mono-data text-slate-500 shrink-0">
                    {colWidths.matrix?.[mc.key] ? `${colWidths.matrix[mc.key]}px` : 'Auto'}
                  </span>
                </div>
                <input
                  type="range"
                  min={85}
                  max={360}
                  step={5}
                  value={colWidths.matrix?.[mc.key] || mc.defaultPx}
                  onChange={(e) => updateMatrixCol(mc.key, Number(e.target.value))}
                  className="w-full accent-blue-700"
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {listCols.map((col, idx) => (
              <div key={col.label} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-700 truncate">{col.label}</span>
                  <span className="font-mono-data text-slate-500 shrink-0">
                    {currentListArr[idx] ? `${currentListArr[idx]}px` : `Auto (~${col.defaultPx}px)`}
                  </span>
                </div>
                <input
                  type="range"
                  min={90}
                  max={480}
                  step={10}
                  value={currentListArr[idx] || col.defaultPx}
                  onChange={(e) => updateListCol(idx, Number(e.target.value))}
                  className="w-full accent-blue-700"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
