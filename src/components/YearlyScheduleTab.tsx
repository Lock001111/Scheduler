import React, { useMemo, useState } from 'react';
import {
  CalendarRange,
  FileSpreadsheet,
  FileText,
  Highlighter,
  Image as ImageIcon,
  Layers,
  Search,
  Users,
  X,
} from 'lucide-react';
import type { ActivityLogCategory, AppState, ScheduleRecord, Technician } from '../types/schedule';
import { getActualWeekInfo, getISOWeeksInYear } from '../utils/dates';
import {
  YEARLY_PERIOD_OPTIONS,
  YEARLY_STATUS_META,
  buildWeekRangeForPreset,
  buildYearlyScheduleProjection,
  computeYearlyTechSummaries,
  filterTechniciansForYearly,
  type YearlyMatrixMode,
  type YearlyPeriodPreset,
  type YearlyWeekData,
} from '../utils/yearlySchedule';
import { YearlyMatrixTable } from './YearlyMatrixTable';
import {
  YearlyExportPreviewModal,
  YearlyTechDetailModal,
  YearlyWeekPreviewModal,
  type YearlyExportFormat,
} from './YearlyScheduleModals';

interface YearlyScheduleTabProps {
  state: AppState;
  dashboardYear: number;
  onOpenScheduleInTab?: (sch: ScheduleRecord) => void;
  onLogActivity?: (category: ActivityLogCategory, action: string, detail: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const YearlyScheduleTab: React.FC<YearlyScheduleTabProps> = ({
  state,
  dashboardYear,
  onOpenScheduleInTab,
  onLogActivity,
  onNotify,
}) => {
  const actual = getActualWeekInfo();
  const availableYears = useMemo(() => {
    const years = new Set<number>([
      actual.year - 1,
      actual.year,
      actual.year + 1,
      dashboardYear,
      ...state.history.map((h) => h.year),
    ]);
    return [...years].sort((a, b) => a - b);
  }, [actual.year, dashboardYear, state.history]);

  const [selectedYear, setSelectedYear] = useState<number>(actual.year || dashboardYear);
  const [periodPreset, setPeriodPreset] = useState<YearlyPeriodPreset>('next_3m');
  const [customStartWeek, setCustomStartWeek] = useState<number>(1);
  const [customEndWeek, setCustomEndWeek] = useState<number>(13);
  const [matrixMode, setMatrixMode] = useState<YearlyMatrixMode>('tech_x_week');
  const [showFixed, setShowFixed] = useState<boolean>(true);
  const [showLeaders, setShowLeaders] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [highlightedTechUids, setHighlightedTechUids] = useState<string[]>([]);
  const [highlightPickerUid, setHighlightPickerUid] = useState<string>('');

  const [previewWeek, setPreviewWeek] = useState<YearlyWeekData | null>(null);
  const [previewTech, setPreviewTech] = useState<Technician | null>(null);
  const [exportFormat, setExportFormat] = useState<YearlyExportFormat | null>(null);

  const maxWeekInYear = useMemo(() => getISOWeeksInYear(selectedYear), [selectedYear]);

  const { targetWeeks, periodLabel } = useMemo(() => {
    const res = buildWeekRangeForPreset(
      periodPreset,
      selectedYear,
      customStartWeek,
      customEndWeek
    );
    return { targetWeeks: res.weeks, periodLabel: res.label };
  }, [periodPreset, selectedYear, customStartWeek, customEndWeek]);

  const projectedWeeks = useMemo(
    () => buildYearlyScheduleProjection(state, targetWeeks),
    [state, targetWeeks]
  );

  const visibleTechnicians = useMemo(
    () => filterTechniciansForYearly(state, { showFixed, showLeaders, searchQuery }),
    [state, showFixed, showLeaders, searchQuery]
  );

  const summaries = useMemo(
    () =>
      computeYearlyTechSummaries(
        projectedWeeks,
        visibleTechnicians.map((t) => t.uid)
      ),
    [projectedWeeks, visibleTechnicians]
  );

  const stats = useMemo(() => {
    let saved = 0;
    let predicted = 0;
    let empty = 0;
    projectedWeeks.forEach((w) => {
      if (w.status === 'saved') saved += 1;
      else if (w.status === 'predicted') predicted += 1;
      else empty += 1;
    });
    return { saved, predicted, empty };
  }, [projectedWeeks]);

  const activeTechOptions = useMemo(
    () =>
      [...state.technicians]
        .filter((t) => t.isActive)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [state.technicians]
  );

  const toggleHighlightTech = (uid: string) => {
    if (!uid) return;
    setHighlightedTechUids((prev) =>
      prev.includes(uid) ? prev.filter((x) => x !== uid) : [...prev, uid]
    );
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-5 space-y-4">
        {/* Header & Export Buttons */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <CalendarRange className="h-4 w-4 text-blue-800" />
              Jadwal Tahunan Teknisi (Aktual &amp; Prediksi Rotasi)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Ringkasan prediksi shift standar (S1, S2, S3, NS) per minggu. Klik header <strong>W#</strong> untuk preview jadwal lengkap atau klik <strong>nama teknisi</strong> untuk melihat jadwal teknisi tersebut.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setExportFormat('excel')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={() => setExportFormat('png')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Export PNG
            </button>
            <button
              type="button"
              onClick={() => setExportFormat('pdf')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100"
            >
              <FileText className="h-3.5 w-3.5" />
              Export PDF
            </button>
          </div>
        </div>

        {/* Summary KPI Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
              Rentang Ditampilkan
            </div>
            <div className="mt-0.5 text-xs font-bold text-slate-900">{periodLabel}</div>
          </div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-emerald-800">
              Jadwal Tersimpan
            </div>
            <div className="mt-0.5 text-sm font-extrabold font-mono-data text-emerald-950">
              {stats.saved} minggu
            </div>
          </div>
          <div className="rounded-lg border border-slate-300 bg-slate-100/80 px-3 py-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-600">
              Prediksi Rotasi (*)
            </div>
            <div className="mt-0.5 text-sm font-extrabold font-mono-data text-slate-800">
              {stats.predicted} minggu
            </div>
          </div>
          <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2">
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-blue-800">
              Teknisi Ditampilkan
            </div>
            <div className="mt-0.5 text-sm font-extrabold font-mono-data text-blue-950">
              {visibleTechnicians.length} orang
            </div>
          </div>
        </div>

        {/* Controls Bar */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tahun</label>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-data font-semibold"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Filter Periode</label>
              <select
                value={periodPreset}
                onChange={(e) => setPeriodPreset(e.target.value as YearlyPeriodPreset)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
              >
                {YEARLY_PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {periodPreset === 'custom' ? (
              <>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Dari W#</label>
                  <input
                    type="number"
                    min={1}
                    max={maxWeekInYear}
                    value={customStartWeek}
                    onChange={(e) => setCustomStartWeek(Number(e.target.value) || 1)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-data"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Sampai W#</label>
                  <input
                    type="number"
                    min={customStartWeek}
                    max={maxWeekInYear}
                    value={customEndWeek}
                    onChange={(e) => setCustomEndWeek(Number(e.target.value) || customStartWeek)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-data"
                  />
                </div>
              </>
            ) : (
              <div className="md:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Mode Matriks</label>
                <div className="grid grid-cols-2 rounded-lg border border-slate-300 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setMatrixMode('tech_x_week')}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      matrixMode === 'tech_x_week'
                        ? 'bg-blue-800 text-white'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    Teknisi × Week
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatrixMode('shift_x_week')}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      matrixMode === 'shift_x_week'
                        ? 'bg-blue-800 text-white'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Shift × Week
                  </button>
                </div>
              </div>
            )}

            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Cari Teknisi</label>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Nama / ID / Gedung..."
                  className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Row 2: Toggles & Instant Highlight */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/80">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              {periodPreset === 'custom' && (
                <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setMatrixMode('tech_x_week')}
                    className={`px-2.5 py-1 text-[11px] font-semibold ${
                      matrixMode === 'tech_x_week' ? 'bg-blue-800 text-white' : 'text-slate-700'
                    }`}
                  >
                    Teknisi × Week
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatrixMode('shift_x_week')}
                    className={`px-2.5 py-1 text-[11px] font-semibold ${
                      matrixMode === 'shift_x_week' ? 'bg-blue-800 text-white' : 'text-slate-700'
                    }`}
                  >
                    Shift × Week
                  </button>
                </div>
              )}

              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showFixed}
                  onChange={(e) => setShowFixed(e.target.checked)}
                  className="h-3.5 w-3.5 accent-violet-700"
                />
                <span>Shift Tetap (Fixed)</span>
              </label>

              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showLeaders}
                  onChange={(e) => setShowLeaders(e.target.checked)}
                  className="h-3.5 w-3.5 accent-amber-600"
                />
                <span>Leader / Fleksibel</span>
              </label>
            </div>

            {/* Instant Technician Highlighter */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-900">
                <Highlighter className="h-3.5 w-3.5 text-blue-700" />
                <span>Highlight:</span>
              </div>
              <select
                value={highlightPickerUid}
                onChange={(e) => {
                  const uid = e.target.value;
                  if (uid) toggleHighlightTech(uid);
                  setHighlightPickerUid('');
                }}
                className="rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800"
              >
                <option value="">+ Pilih teknisi untuk disorot...</option>
                {activeTechOptions.map((t) => (
                  <option key={t.uid} value={t.uid}>
                    {t.name} ({t.empId}){highlightedTechUids.includes(t.uid) ? ' ✓' : ''}
                  </option>
                ))}
              </select>
              {highlightedTechUids.length > 0 && (
                <button
                  type="button"
                  onClick={() => setHighlightedTechUids([])}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-600 hover:bg-slate-100"
                >
                  <X className="h-3 w-3" />
                  Hapus Sorotan
                </button>
              )}
            </div>
          </div>

          {highlightedTechUids.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[10.5px] text-slate-500">Sedang disorot:</span>
              {highlightedTechUids.map((uid) => {
                const tech = state.technicians.find((t) => t.uid === uid);
                if (!tech) return null;
                return (
                  <button
                    key={uid}
                    type="button"
                    onClick={() => toggleHighlightTech(uid)}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-blue-700 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-blue-800"
                  >
                    <span>{tech.name}</span>
                    <X className="h-3 w-3" />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Color Legend */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[10.5px] text-slate-700 px-1">
          <span className="font-bold text-slate-900">Legenda:</span>
          {(
            ['normal', 'swap', 'leave', 'special', 'backup', 'manual', 'fixed'] as const
          ).map((key) => {
            const m = YEARLY_STATUS_META[key];
            return (
              <span key={key} className="inline-flex items-center gap-1">
                <span className={`inline-block h-3 w-3 rounded border ${m.badgeClass}`} />
                <span>{m.label}</span>
              </span>
            );
          })}
          <span className="text-slate-300">|</span>
          <span className="font-semibold text-slate-800">
            <code>(I)</code> = Bagian Independen
          </span>
          <span className="font-semibold text-slate-600 italic">
            <code>*</code> = Prediksi Rotasi (Header abu-abu)
          </span>
        </div>

        {/* Main Scrollable Matrix */}
        {state.history.length === 0 ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-8 text-center text-xs text-amber-900">
            Belum ada jadwal mingguan yang tersimpan. Silakan buat minimal 1 jadwal di tab <strong>Jadwal</strong> agar jadwal tahunan &amp; prediksi rotasi dapat ditampilkan.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-300 bg-slate-50 shadow-inner">
            <YearlyMatrixTable
              weeks={projectedWeeks}
              technicians={visibleTechnicians}
              matrixMode={matrixMode}
              summaries={summaries}
              highlightedTechUids={highlightedTechUids}
              onClickWeek={(w) => setPreviewWeek(w)}
              onClickTech={(t) => setPreviewTech(t)}
            />
          </div>
        )}
      </section>

      {/* Week Preview Modal */}
      <YearlyWeekPreviewModal
        open={Boolean(previewWeek)}
        onClose={() => setPreviewWeek(null)}
        weekData={previewWeek}
        state={state}
        defaultOutputMode={state.defaultOutputMode}
        onOpenScheduleInTab={onOpenScheduleInTab}
      />

      {/* Technician Schedule Detail Modal */}
      <YearlyTechDetailModal
        open={Boolean(previewTech)}
        onClose={() => setPreviewTech(null)}
        tech={previewTech}
        state={state}
        selectedYear={selectedYear}
        onOpenWeek={(w) => {
          setPreviewTech(null);
          setPreviewWeek(w);
        }}
      />

      {/* Export Preview Modal (Excel / PNG / PDF) */}
      <YearlyExportPreviewModal
        open={Boolean(exportFormat)}
        onClose={() => setExportFormat(null)}
        format={exportFormat}
        weeks={projectedWeeks}
        technicians={visibleTechnicians}
        matrixMode={matrixMode}
        periodLabel={periodLabel}
        summaries={summaries}
        highlightedTechUids={highlightedTechUids}
        onLogExport={(fmt, detail) =>
          onLogActivity?.('ekspor', `Export ${fmt.toUpperCase()} Jadwal Tahunan`, detail)
        }
        onNotify={onNotify}
      />
    </div>
  );
};
