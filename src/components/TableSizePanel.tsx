import React from 'react';
import { Check, Maximize2, Minimize2, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type {
  AppState,
  OutputMode,
  OutputTableFitMode,
  OutputTableStyleConfig,
  ScheduleRecord,
} from '../types/schedule';
import { normalizeOutputStyleConfig } from '../utils/defaults';
import { buildModeDeptStructure } from '../utils/outputView';

interface TableSizePanelProps {
  open: boolean;
  schedule: ScheduleRecord | null;
  state: AppState;
  outputMode: OutputMode;
  isCompact: boolean;
  draftStyle: OutputTableStyleConfig;
  hasChanges: boolean;
  onChangeDraft: (patch: Partial<OutputTableStyleConfig>) => void;
  onSave: () => void;
  onCancel: () => void;
}

export const TableSizePanel: React.FC<TableSizePanelProps> = ({
  open,
  schedule,
  state,
  outputMode,
  isCompact,
  draftStyle,
  hasChanges,
  onChangeDraft,
  onSave,
  onCancel,
}) => {
  if (!open) return null;

  const cfg = normalizeOutputStyleConfig(draftStyle);
  const widthPct = cfg.tableScaleWidth ?? 100;
  const heightPct = cfg.tableScaleHeight ?? 100;
  const fitMode: OutputTableFitMode = cfg.tableFitMode === 'fit_container' ? 'fit_container' : 'scale_to_container';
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
    onChangeDraft({
      tableColWidths: {
        ...colWidths,
        matrix: Object.keys(nextMatrix).length > 0 ? nextMatrix : undefined,
      },
    });
  };

  const updateListCol = (idx: number, px: number) => {
    const next = listCols.map((c, i) => currentListArr[i] || c.defaultPx);
    next[idx] = px;
    onChangeDraft({
      tableColWidths: {
        ...colWidths,
        [listKey]: next,
      },
    });
  };

  const resetAll = () => {
    onChangeDraft({
      tableScaleWidth: 100,
      tableScaleHeight: 100,
      tableFitMode: 'scale_to_container',
      tableColWidths: undefined,
    });
  };

  const resetCurrentModeCols = () => {
    if (outputMode === 'matrix') {
      const nextCw = { ...colWidths };
      delete nextCw.matrix;
      onChangeDraft({ tableColWidths: Object.keys(nextCw).length > 0 ? nextCw : undefined });
    } else {
      const nextCw = { ...colWidths };
      delete nextCw[listKey];
      onChangeDraft({ tableColWidths: Object.keys(nextCw).length > 0 ? nextCw : undefined });
    }
  };

  return (
    <div className="no-export mb-3.5 rounded-xl border border-blue-200 bg-blue-50/45 p-3 sm:p-4 text-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/80 pb-2">
        <div className="flex flex-wrap items-center gap-2 font-bold text-blue-950">
          <SlidersHorizontal className="h-4 w-4 text-blue-800 shrink-0" />
          <span>Pengaturan Ukuran Tabel &amp; Lebar Kolom</span>
          {hasChanges ? (
            <span className="text-[10.5px] font-semibold text-amber-800">
              • Preview aktif (belum disimpan)
            </span>
          ) : (
            <span className="text-[10.5px] font-medium text-slate-600">
              (Klik Simpan untuk menerapkan ke tampilan &amp; Export Excel/PNG)
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={resetAll}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            title="Kembalikan draf lebar, tinggi, mode skala, dan semua kolom ke default"
          >
            <RotateCcw className="h-3 w-3" />
            Reset Default
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-slate-900"
            title="Batal & tutup panel ukuran"
            aria-label="Batal & tutup panel ukuran"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Container Fit / Proportional Scaling Mode */}
      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-slate-700">Penyesuaian Ukuran Tabel &amp; Kontainer</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => onChangeDraft({ tableFitMode: 'scale_to_container' })}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                fitMode === 'scale_to_container'
                  ? 'border-blue-700 bg-blue-800 text-white'
                  : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Maximize2 className="h-3.5 w-3.5 shrink-0" />
              <span>Skala Tabel ke Kontainer</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeDraft({ tableFitMode: 'fit_container' })}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                fitMode === 'fit_container'
                  ? 'border-blue-700 bg-blue-800 text-white'
                  : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Minimize2 className="h-3.5 w-3.5 shrink-0" />
              <span>Kontainer Mengikuti Tabel</span>
            </button>
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          {fitMode === 'scale_to_container'
            ? 'Lebar kolom, tinggi baris, dan ukuran font diskalakan proporsional dengan rasio yang sama agar memenuhi kontainer tanpa ruang kosong.'
            : 'Ukuran kontainer (dan PNG) menyesuaikan ukuran asli tabel secara rapat tanpa ruang kosong berlebih.'}
        </p>
      </div>

      {/* Global Table Width & Row Height */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="font-semibold text-slate-700">Rasio Lebar Seluruh Tabel</label>
            <span className="font-mono-data font-bold text-blue-900">{widthPct}%</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={60}
              max={140}
              step={5}
              value={widthPct}
              onChange={(e) => onChangeDraft({ tableScaleWidth: Number(e.target.value) })}
              className="flex-1 accent-blue-700"
            />
            <input
              type="number"
              min={60}
              max={140}
              value={widthPct}
              onChange={(e) =>
                onChangeDraft({ tableScaleWidth: Math.min(140, Math.max(60, Number(e.target.value) || 100)) })
              }
              className="w-16 rounded border border-slate-300 px-2 py-1 text-right font-mono-data text-[11px]"
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="font-semibold text-slate-700">Rasio Tinggi Baris Tabel</label>
            <span className="font-mono-data font-bold text-blue-900">{heightPct}%</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={60}
              max={160}
              step={5}
              value={heightPct}
              onChange={(e) => onChangeDraft({ tableScaleHeight: Number(e.target.value) })}
              className="flex-1 accent-blue-700"
            />
            <input
              type="number"
              min={60}
              max={160}
              value={heightPct}
              onChange={(e) =>
                onChangeDraft({ tableScaleHeight: Math.min(160, Math.max(60, Number(e.target.value) || 100)) })
              }
              className="w-16 rounded border border-slate-300 px-2 py-1 text-right font-mono-data text-[11px]"
            />
          </div>
        </div>
      </div>

      {/* Per-column Width Overrides */}
      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-slate-700">
            Rasio Lebar Kolom Individual — Mode{' '}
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

      {/* Explicit Save / Cancel Bar */}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-blue-200/80 pt-2.5">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          Batal
        </button>
        <button
          type="button"
          onClick={onSave}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-900 shadow-xs"
        >
          <Check className="h-3.5 w-3.5" />
          Simpan Pengaturan
        </button>
      </div>
    </div>
  );
};
