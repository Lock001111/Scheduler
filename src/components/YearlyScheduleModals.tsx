import React, { useMemo, useRef, useState } from 'react';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import {
  Calendar,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
} from 'lucide-react';
import type {
  AppState,
  OutputMode,
  ScheduleRecord,
  Technician,
} from '../types/schedule';
import { formatDateID, getActualWeekInfo } from '../utils/dates';
import { exportElementToPng } from '../utils/exportUtils';
import {
  YEARLY_STATUS_META,
  buildWeekRangeForPreset,
  buildYearlyScheduleProjection,
  chunkWeeksForPdf,
  computeYearlyTechSummaries,
  exportYearlyScheduleToExcel,
  type YearlyMatrixMode,
  type YearlyPdfChunkMode,
  type YearlyTechSummary,
  type YearlyWeekData,
} from '../utils/yearlySchedule';
import { GeneralNoteBlock } from './GeneralNoteBlock';
import { Modal } from './Modal';
import { OutputHeaderBanner } from './OutputHeaderBanner';
import { OutputTable } from './OutputTable';
import { OvertimeOutputBlock } from './OvertimeOutputBlock';
import { YearlyMatrixTable } from './YearlyMatrixTable';

/* -------------------------------------------------------------------------- */
/* 1. WEEK PREVIEW MODAL                                                      */
/* -------------------------------------------------------------------------- */

interface YearlyWeekPreviewModalProps {
  open: boolean;
  onClose: () => void;
  weekData: YearlyWeekData | null;
  state: AppState;
  defaultOutputMode?: OutputMode;
  onOpenScheduleInTab?: (sch: ScheduleRecord) => void;
}

export const YearlyWeekPreviewModal: React.FC<YearlyWeekPreviewModalProps> = ({
  open,
  onClose,
  weekData,
  state,
  defaultOutputMode = 'matrix',
  onOpenScheduleInTab,
}) => {
  const [previewMode, setPreviewMode] = useState<OutputMode>(defaultOutputMode);

  if (!weekData) return null;

  const sch = weekData.schedule;
  const isSaved = weekData.status === 'saved' && Boolean(sch);
  const isPredicted = weekData.status === 'predicted' && Boolean(sch);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Preview Jadwal Week #${weekData.week} (${weekData.year})`}
      size="xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="text-[11px] text-slate-600">
            {isSaved
              ? 'Jadwal resmi yang sudah tersimpan (lengkap dengan catatan & lembur).'
              : isPredicted
                ? `Prediksi rotasi otomatis dengan acuan jam shift & bagian aktif dari ${weekData.refScheduleLabel}.`
                : 'Belum ada jadwal tersimpan sebelumnya sebagai acuan minggu ini.'}
          </div>
          <div className="flex items-center gap-2">
            {isSaved && sch && onOpenScheduleInTab && (
              <button
                type="button"
                onClick={() => {
                  onOpenScheduleInTab(sch);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Buka di Tab Jadwal
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-slate-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
            >
              Tutup
            </button>
          </div>
        </div>
      }
    >
      {!sch ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-8 text-center text-xs text-slate-500">
          Belum ada data jadwal atau acuan rotasi sebelum Week #{weekData.week} ({weekData.year}).
        </div>
      ) : (
        <div className="space-y-3">
          {/* Top info & format switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`rounded border px-2 py-0.5 text-[11px] font-bold ${
                  isSaved
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : 'bg-amber-100 text-amber-900 border-amber-300'
                }`}
              >
                {isSaved ? 'JADWAL TERSIMPAN' : 'PREDIKSI ROTASI'}
              </span>
              {isPredicted && weekData.refScheduleLabel && (
                <span className="text-[11px] text-slate-600">
                  Acuan shift &amp; bagian aktif: <strong className="font-mono-data">{weekData.refScheduleLabel}</strong>
                </span>
              )}
              <span className="text-[11px] text-slate-500 font-mono-data">
                ({formatDateID(sch.startDate)} s/d {formatDateID(sch.endDate)})
              </span>
            </div>

            <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden">
              {(
                [
                  { id: 'matrix', label: 'Matriks' },
                  { id: 'dept', label: 'Per Bagian' },
                  { id: 'shift', label: 'Per Jam Kerja' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPreviewMode(m.id)}
                  className={`px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    previewMode === m.id
                      ? 'bg-blue-800 text-white'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#f8fafd] p-3 sm:p-4 overflow-x-auto">
            <OutputHeaderBanner
              schedule={sch}
              state={state}
              fallbackWeek={weekData.week}
              fallbackYear={weekData.year}
              scopeBadge={isPredicted ? 'PREDIKSI ROTASI' : undefined}
            />
            {sch.generalNotePosition === 'right' && isSaved ? (
              <div className="flex flex-col md:flex-row items-stretch gap-3">
                <div className="flex-1 min-w-0">
                  <OutputTable
                    schedule={sch}
                    state={state}
                    outputMode={previewMode}
                    isCompact={false}
                  />
                </div>
                <GeneralNoteBlock schedule={sch} position="right" />
              </div>
            ) : (
              <>
                <OutputTable
                  schedule={sch}
                  state={state}
                  outputMode={previewMode}
                  isCompact={false}
                />
                {isSaved && <GeneralNoteBlock schedule={sch} position="bottom" className="mt-3" />}
              </>
            )}
            {isSaved && <OvertimeOutputBlock schedule={sch} state={state} />}
          </div>
        </div>
      )}
    </Modal>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. TECHNICIAN SCHEDULE PREVIEW MODAL                                       */
/* -------------------------------------------------------------------------- */

type TechRangeOption = 'this_week' | 'this_month' | '3m' | '6m' | 'full_year';

interface YearlyTechDetailModalProps {
  open: boolean;
  onClose: () => void;
  tech: Technician | null;
  state: AppState;
  selectedYear: number;
  onOpenWeek?: (weekData: YearlyWeekData) => void;
}

export const YearlyTechDetailModal: React.FC<YearlyTechDetailModalProps> = ({
  open,
  onClose,
  tech,
  state,
  selectedYear,
  onOpenWeek,
}) => {
  const [rangeOpt, setRangeOpt] = useState<TechRangeOption>('3m');

  const { rangeWeeks, rangeLabel } = useMemo(() => {
    const actual = getActualWeekInfo();
    if (rangeOpt === 'this_week') {
      const target = selectedYear === actual.year ? actual : { week: 1, year: selectedYear };
      return {
        rangeWeeks: buildYearlyScheduleProjection(state, [target]),
        rangeLabel: `Minggu Ini (W#${target.week}/${target.year})`,
      };
    }
    const presetMap = {
      this_month: 'this_month' as const,
      '3m': 'next_3m' as const,
      '6m': 'next_6m' as const,
      full_year: 'full_year' as const,
    };
    const r = buildWeekRangeForPreset(presetMap[rangeOpt], selectedYear);
    return {
      rangeWeeks: buildYearlyScheduleProjection(state, r.weeks),
      rangeLabel: r.label,
    };
  }, [rangeOpt, selectedYear, state]);

  const summary = useMemo(() => {
    if (!tech) return null;
    return computeYearlyTechSummaries(rangeWeeks, [tech.uid])[tech.uid];
  }, [tech, rangeWeeks]);

  if (!tech) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Jadwal Teknisi · ${tech.name} (${tech.empId})`}
      size="xl"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg bg-slate-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
        >
          Tutup
        </button>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
          <div className="text-xs text-slate-700">
            <span className="font-bold text-slate-900">{tech.name}</span>
            <span className="mx-1.5 text-slate-300">|</span>
            <span>{tech.homeBuilding === 'ALL' ? 'Semua Gedung' : tech.homeBuilding}</span>
            <span className="mx-1.5 text-slate-300">|</span>
            <span className="capitalize">
              {tech.role === 'leader' ? 'Leader' : tech.placementMode === 'fixed' ? 'Shift Tetap' : tech.placementMode === 'flexible' ? 'Fleksibel' : 'Rotasi Reguler'}
            </span>
          </div>

          <div className="flex flex-wrap gap-1">
            {(
              [
                { id: 'this_week', label: 'Minggu Ini' },
                { id: 'this_month', label: 'Bulan Ini' },
                { id: '3m', label: '3 Bulan' },
                { id: '6m', label: '6 Bulan' },
                { id: 'full_year', label: '1 Tahun' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRangeOpt(opt.id)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  rangeOpt === opt.id
                    ? 'bg-blue-800 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {summary && (
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
            {[
              { label: 'Shift 1 (S1)', val: summary.s1, cls: 'text-blue-900 bg-blue-50/70 border-blue-200' },
              { label: 'Shift 2 (S2)', val: summary.s2, cls: 'text-amber-900 bg-amber-50/70 border-amber-200' },
              { label: 'Shift 3 (S3)', val: summary.s3, cls: 'text-violet-900 bg-violet-50/70 border-violet-200' },
              { label: 'Non-Shift (NS)', val: summary.ns, cls: 'text-teal-900 bg-teal-50/70 border-teal-200' },
              { label: 'Cuti (CT)', val: summary.ct, cls: 'text-rose-900 bg-rose-50/70 border-rose-200' },
              { label: 'Khusus (TK)', val: summary.tk, cls: 'text-teal-900 bg-teal-100/70 border-teal-300' },
            ].map((k) => (
              <div key={k.label} className={`rounded-lg border px-2 py-1.5 ${k.cls}`}>
                <div className="text-[10px] font-semibold opacity-80">{k.label}</div>
                <div className="text-sm font-extrabold font-mono-data">{k.val}</div>
              </div>
            ))}
          </div>
        )}

        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
          <Calendar className="h-3.5 w-3.5" />
          <span>Rentang ditampilkan: {rangeLabel} ({rangeWeeks.length} minggu)</span>
        </div>

        <div className="max-h-[50vh] overflow-y-auto overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[600px] border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="bg-slate-800 text-slate-50">
                <th className="border border-slate-300/50 px-2.5 py-2 text-center w-24">Minggu</th>
                <th className="border border-slate-300/50 px-2.5 py-2 text-left w-36">Periode</th>
                <th className="border border-slate-300/50 px-2.5 py-2 text-center w-24">Data</th>
                <th className="border border-slate-300/50 px-2.5 py-2 text-center w-20">Kode</th>
                <th className="border border-slate-300/50 px-2.5 py-2 text-left">Shift &amp; Jam</th>
                <th className="border border-slate-300/50 px-2.5 py-2 text-left">Gedung &amp; Bagian</th>
                <th className="border border-slate-300/50 px-2.5 py-2 text-left">Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {rangeWeeks.map((w, idx) => {
                const cell = w.techCells[tech.uid];
                const meta = YEARLY_STATUS_META[cell?.status || 'empty'];
                return (
                  <tr
                    key={w.key}
                    className={`${
                      w.isCurrentWeek
                        ? 'bg-emerald-50/70'
                        : idx % 2 === 0
                          ? 'bg-white'
                          : 'bg-slate-50/70'
                    }`}
                  >
                    <td className="border border-slate-200 px-2 py-1.5 text-center font-mono-data font-bold">
                      {onOpenWeek && w.schedule ? (
                        <button
                          type="button"
                          onClick={() => onOpenWeek(w)}
                          className="text-blue-800 hover:underline underline-offset-2 cursor-pointer"
                        >
                          W#{w.week}/{w.year}
                        </button>
                      ) : (
                        <span>
                          W#{w.week}/{w.year}
                        </span>
                      )}
                    </td>
                    <td className="border border-slate-200 px-2 py-1.5 text-[11px] font-mono-data text-slate-600">
                      {formatDateID(w.startDate)}
                    </td>
                    <td className="border border-slate-200 px-2 py-1.5 text-center text-[10.5px]">
                      {w.status === 'saved' ? (
                        <span className="font-semibold text-emerald-800">Tersimpan</span>
                      ) : w.status === 'predicted' ? (
                        <span className="italic text-slate-500">Prediksi</span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td
                      className={`border border-slate-200 px-2 py-1.5 text-center font-mono-data ${
                        cell ? (w.status === 'predicted' ? meta.predCellClass : meta.cellClass) : 'text-slate-400'
                      }`}
                    >
                      {cell?.code || '-'}
                    </td>
                    <td className="border border-slate-200 px-2 py-1.5 text-[11px] text-slate-800">
                      {cell?.shiftLabels.length ? cell.shiftLabels.join(', ') : '-'}
                    </td>
                    <td className="border border-slate-200 px-2 py-1.5 text-[11px] text-slate-700">
                      {cell?.areas.length ? cell.areas.join(', ') : '-'}
                    </td>
                    <td className="border border-slate-200 px-2 py-1.5 text-[11px] text-slate-600">
                      {cell?.note || (cell && cell.status !== 'normal' ? meta.label : '-')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. EXPORT PREVIEW MODAL (EXCEL / PNG / PDF)                                */
/* -------------------------------------------------------------------------- */

export type YearlyExportFormat = 'excel' | 'png' | 'pdf';

interface YearlyExportPreviewModalProps {
  open: boolean;
  onClose: () => void;
  format: YearlyExportFormat | null;
  weeks: YearlyWeekData[];
  technicians: Technician[];
  matrixMode: YearlyMatrixMode;
  periodLabel: string;
  summaries: Record<string, YearlyTechSummary>;
  highlightedTechUids: string[];
  onLogExport?: (format: YearlyExportFormat, detail: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const YearlyExportPreviewModal: React.FC<YearlyExportPreviewModalProps> = ({
  open,
  onClose,
  format,
  weeks,
  technicians,
  matrixMode,
  periodLabel,
  summaries,
  highlightedTechUids,
  onLogExport,
  onNotify,
}) => {
  const [pdfChunkMode, setPdfChunkMode] = useState<YearlyPdfChunkMode>('3m');
  const [isExporting, setIsExporting] = useState(false);
  const singleCaptureRef = useRef<HTMLDivElement>(null);
  const pdfPageRefs = useRef<(HTMLDivElement | null)[]>([]);

  const pdfChunks = useMemo(
    () => chunkWeeksForPdf(weeks, pdfChunkMode),
    [weeks, pdfChunkMode]
  );

  if (!format) return null;

  const titleMap: Record<YearlyExportFormat, string> = {
    excel: 'Preview & Ekspor Excel Jadwal Tahunan',
    png: 'Preview & Ekspor PNG Jadwal Tahunan',
    pdf: 'Preview & Ekspor PDF Jadwal Tahunan',
  };

  const handleConfirmExport = async () => {
    setIsExporting(true);
    try {
      const safePeriod = periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/_+/g, '_').slice(0, 48);
      const modeSlug = matrixMode === 'tech_x_week' ? 'Teknisi' : 'Shift';

      if (format === 'excel') {
        const fileName = `Jadwal_Tahunan_${modeSlug}_${safePeriod}.xlsx`;
        await exportYearlyScheduleToExcel({
          weeks,
          technicians,
          matrixMode,
          periodLabel,
          summaries,
          fileName,
        });
        onLogExport?.('excel', `Ekspor Excel jadwal tahunan (${modeSlug} · ${periodLabel}).`);
        onNotify(`File Excel "${fileName}" berhasil diunduh.`, 'success');
        onClose();
        return;
      }

      if (format === 'png') {
        if (!singleCaptureRef.current) {
          onNotify('Area preview tidak ditemukan.', 'error');
          return;
        }
        const fileName = `Jadwal_Tahunan_${modeSlug}_${safePeriod}.png`;
        await exportElementToPng(singleCaptureRef.current, fileName);
        onLogExport?.('png', `Ekspor PNG jadwal tahunan (${modeSlug} · ${periodLabel}).`);
        onNotify(`Gambar PNG "${fileName}" berhasil diunduh.`, 'success');
        onClose();
        return;
      }

      // PDF export (per 3m / 6m / full_year)
      const validNodes = pdfPageRefs.current
        .slice(0, pdfChunks.length)
        .filter((el): el is HTMLDivElement => Boolean(el));
      if (validNodes.length === 0) {
        onNotify('Halaman preview PDF tidak ditemukan.', 'error');
        return;
      }

      const useA3 = pdfChunkMode === 'full_year' && weeks.length > 26;
      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: useA3 ? 'a3' : 'a4',
      });
      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const margin = 8;

      for (let i = 0; i < validNodes.length; i++) {
        const el = validNodes[i];
        if (i > 0) doc.addPage();
        const canvas = await html2canvas(el, {
          scale: 2,
          backgroundColor: '#ffffff',
          useCORS: true,
          logging: false,
          width: el.scrollWidth,
          height: el.scrollHeight,
          windowWidth: Math.max(el.scrollWidth, 1280),
        });
        const imgData = canvas.toDataURL('image/png');
        const availW = pageW - margin * 2;
        const availH = pageH - margin * 2 - 5;
        const imgRatio = canvas.width / canvas.height;
        let renderW = availW;
        let renderH = renderW / imgRatio;
        if (renderH > availH) {
          renderH = availH;
          renderW = renderH * imgRatio;
        }
        const x = margin + (availW - renderW) / 2;
        const y = margin;
        doc.addImage(imgData, 'PNG', x, y, renderW, renderH);
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `Halaman ${i + 1} dari ${validNodes.length} · ${pdfChunks[i].title}`,
          pageW - margin,
          pageH - 3.5,
          { align: 'right' }
        );
      }

      const chunkSlug = pdfChunkMode === '3m' ? 'Per3Bulan' : pdfChunkMode === '6m' ? 'Per6Bulan' : '1Tahun';
      const fileName = `Jadwal_Tahunan_${modeSlug}_${chunkSlug}_${safePeriod}.pdf`;
      doc.save(fileName);
      onLogExport?.('pdf', `Ekspor PDF jadwal tahunan (${modeSlug} · ${chunkSlug} · ${validNodes.length} hal).`);
      onNotify(`File PDF "${fileName}" (${validNodes.length} halaman) berhasil diunduh.`, 'success');
      onClose();
    } catch (err) {
      console.error('Export tahunan gagal:', err);
      const msg = err instanceof Error ? err.message : 'Terjadi kesalahan saat ekspor.';
      onNotify(`Gagal mengekspor ${format.toUpperCase()}: ${msg}`, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={isExporting ? () => {} : onClose}
      title={titleMap[format]}
      size="xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="text-[11px] text-slate-600">
            {format === 'excel' && 'File Excel berisi 2 sheet: Matriks Jadwal Tahunan (berwarna) & Rekap + Legenda.'}
            {format === 'png' && 'Gambar PNG akan menyimpan seluruh tampilan tabel yang tampil di preview.'}
            {format === 'pdf' && `Akan menghasilkan ${pdfChunks.length} halaman PDF orientasi Landscape.`}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isExporting}
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={isExporting}
              onClick={() => void handleConfirmExport()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-60"
            >
              {isExporting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Memproses...
                </>
              ) : (
                <>
                  {format === 'excel' && <FileSpreadsheet className="h-3.5 w-3.5" />}
                  {format === 'png' && <ImageIcon className="h-3.5 w-3.5" />}
                  {format === 'pdf' && <FileText className="h-3.5 w-3.5" />}
                  Unduh {format.toUpperCase()}
                </>
              )}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {format === 'pdf' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2">
            <span className="text-xs font-semibold text-blue-950">Pembagian Halaman PDF:</span>
            <div className="inline-flex flex-wrap gap-1.5">
              {(
                [
                  { id: '3m', label: 'Per 3 Bulan (Default)' },
                  { id: '6m', label: 'Per 6 Bulan' },
                  { id: 'full_year', label: '1 Tahun Penuh (1 Hal)' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPdfChunkMode(opt.id)}
                  className={`rounded-md px-3 py-1 text-[11px] font-semibold transition-colors ${
                    pdfChunkMode === opt.id
                      ? 'bg-blue-800 text-white'
                      : 'border border-blue-300 bg-white text-blue-900 hover:bg-blue-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {format === 'pdf' ? (
          <div className="space-y-4 max-h-[64vh] overflow-y-auto pr-1">
            {pdfChunks.map((chunk, cIdx) => {
              const chunkSummaries = computeYearlyTechSummaries(
                chunk.weeks,
                technicians.map((t) => t.uid)
              );
              return (
                <div
                  key={`${chunk.title}-${cIdx}`}
                  className="rounded-lg border border-slate-300 bg-slate-100 p-2 overflow-x-auto"
                >
                  <div className="text-[10.5px] font-bold text-slate-600 mb-1.5">
                    Preview Halaman {cIdx + 1} dari {pdfChunks.length} ({chunk.title})
                  </div>
                  <div
                    ref={(el) => {
                      pdfPageRefs.current[cIdx] = el;
                    }}
                    className="bg-white p-3 rounded border border-slate-200 w-fit min-w-full"
                  >
                    <div className="flex items-start justify-between gap-4 border-b-2 border-slate-800 pb-2 mb-2.5">
                      <div>
                        <h4 className="text-sm font-extrabold text-slate-900">
                          Jadwal Tahunan Teknisi ({matrixMode === 'tech_x_week' ? 'Teknisi × Week' : 'Shift × Week'})
                        </h4>
                        <p className="text-[10.5px] text-slate-600">
                          {chunk.title} · (I) = Bagian Independen · * = Prediksi Rotasi · CT = Cuti · TK = Tugas Khusus
                        </p>
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono-data whitespace-nowrap">
                        Hal {cIdx + 1}/{pdfChunks.length}
                      </div>
                    </div>
                    <YearlyMatrixTable
                      weeks={chunk.weeks}
                      technicians={technicians}
                      matrixMode={matrixMode}
                      summaries={chunkSummaries}
                      highlightedTechUids={highlightedTechUids}
                      compact
                      interactive={false}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="max-h-[64vh] overflow-auto rounded-lg border border-slate-300 bg-slate-100 p-2">
            <div
              ref={singleCaptureRef}
              className="bg-white p-3.5 rounded border border-slate-200 w-fit min-w-full"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-slate-800 pb-2 mb-2.5">
                <div>
                  <h4 className="text-sm font-extrabold text-slate-900">
                    Jadwal Tahunan Teknisi ({matrixMode === 'tech_x_week' ? 'Teknisi × Week' : 'Shift × Week'})
                  </h4>
                  <p className="text-[11px] text-slate-600">
                    Periode: {periodLabel} · (I) = Bagian Independen · * = Prediksi Rotasi · CT = Cuti · TK = Tugas Khusus
                  </p>
                </div>
                <div className="text-[10.5px] text-slate-500 font-mono-data">
                  Dicetak: {formatDateID(new Date().toISOString().slice(0, 10))}
                </div>
              </div>
              <YearlyMatrixTable
                weeks={weeks}
                technicians={technicians}
                matrixMode={matrixMode}
                summaries={summaries}
                highlightedTechUids={highlightedTechUids}
                compact={weeks.length > 18}
                interactive={false}
              />
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
