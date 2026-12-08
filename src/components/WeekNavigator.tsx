import React, { useMemo } from 'react';
import { Calendar, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { getActualWeekInfo, stepWeekPair } from '../utils/dates';

interface WeekNavigatorProps {
  week: number;
  year: number;
  onChange: (next: { week: number; year: number }) => void;
  dashboardWeek: number;
  dashboardYear: number;
  availableYears?: number[];
  showAllToggle?: boolean;
  showAll?: boolean;
  onToggleShowAll?: (all: boolean) => void;
  hasSavedSchedule?: boolean;
  label?: string;
}

export const WeekNavigator: React.FC<WeekNavigatorProps> = ({
  week,
  year,
  onChange,
  dashboardWeek,
  dashboardYear,
  availableYears,
  showAllToggle = false,
  showAll = false,
  onToggleShowAll,
  hasSavedSchedule,
  label = 'Navigasi Minggu',
}) => {
  const actual = getActualWeekInfo();
  const nextActual = stepWeekPair(actual.week, actual.year, 1);
  const isCurrentWeek = !showAll && week === actual.week && year === actual.year;
  const isNextWeek = !showAll && week === nextActual.week && year === nextActual.year;
  const isDifferentFromDash = showAll || week !== dashboardWeek || year !== dashboardYear;

  const yearOptions = useMemo(() => {
    const set = new Set<number>([
      actual.year - 1,
      actual.year,
      actual.year + 1,
      actual.year + 2,
      dashboardYear,
      year,
      ...(availableYears || []),
    ]);
    return [...set].filter((y) => Number.isFinite(y) && y >= 2020 && y <= 2099).sort((a, b) => a - b);
  }, [availableYears, actual.year, dashboardYear, year]);

  const handleStep = (delta: -1 | 1) => {
    if (showAll && onToggleShowAll) onToggleShowAll(false);
    onChange(stepWeekPair(week, year, delta));
  };

  const boxTone = isCurrentWeek
    ? 'border-emerald-400 bg-emerald-50 text-emerald-950'
    : isNextWeek
      ? 'border-sky-400 bg-sky-50 text-sky-950'
      : 'border-slate-300 bg-white text-slate-900';

  return (
    <div className="w-full sm:w-auto inline-flex flex-wrap items-center gap-1.5 sm:gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 whitespace-nowrap shrink-0">
        <Calendar className="h-3.5 w-3.5 text-blue-800 shrink-0" />
        <span>{label}:</span>
      </span>

      <div className="inline-flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => handleStep(-1)}
          className="inline-flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 shrink-0"
          title="Minggu sebelumnya"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>

        <div
          className={`inline-flex h-8 sm:h-7 items-center gap-1 rounded border px-2 font-mono-data tabular-nums shrink-0 transition-colors ${boxTone}`}
          title={isCurrentWeek ? 'Minggu Ini' : isNextWeek ? 'Minggu Depan' : undefined}
        >
          <span
            className={`text-[11px] font-bold ${
              isCurrentWeek ? 'text-emerald-800' : isNextWeek ? 'text-sky-800' : 'text-blue-900'
            }`}
          >
            W#
          </span>
          <input
            type="number"
            min={1}
            max={53}
            value={week}
            disabled={showAll}
            onChange={(e) => {
              const v = Math.min(53, Math.max(1, parseInt(e.target.value, 10) || 1));
              if (showAll && onToggleShowAll) onToggleShowAll(false);
              onChange({ week: v, year });
            }}
            className={`w-10 bg-transparent text-center text-xs font-bold focus:outline-none tabular-nums ${
              showAll ? 'opacity-45 cursor-not-allowed' : ''
            }`}
            aria-label="Week Number"
          />
          <span className="text-slate-300">/</span>
          <select
            value={year}
            onChange={(e) => {
              const y = Math.min(2099, Math.max(2020, parseInt(e.target.value, 10) || year));
              onChange({ week, year: y });
            }}
            className="bg-transparent pr-0.5 text-xs font-semibold text-slate-800 focus:outline-none tabular-nums cursor-pointer"
            aria-label="Pilih Tahun"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => handleStep(1)}
          className="inline-flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 shrink-0"
          title="Minggu berikutnya"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {typeof hasSavedSchedule === 'boolean' && (
        <span
          className={`inline-block w-auto sm:w-[112px] px-1 text-center text-[11px] font-semibold whitespace-nowrap shrink-0 ${
            showAll
              ? 'text-blue-800'
              : isCurrentWeek
                ? 'text-emerald-700'
                : isNextWeek
                  ? 'text-sky-700'
                  : hasSavedSchedule
                    ? 'text-emerald-700'
                    : 'text-slate-400'
          }`}
        >
          {showAll
            ? `Semua (${year})`
            : isCurrentWeek
              ? 'Minggu Ini'
              : isNextWeek
                ? 'Minggu Depan'
                : hasSavedSchedule
                  ? 'Tersimpan'
                  : 'Blm Tersimpan'}
        </span>
      )}

      {showAllToggle && onToggleShowAll && (
        <button
          type="button"
          onClick={() => onToggleShowAll(!showAll)}
          className={`inline-flex h-8 sm:h-7 px-2.5 sm:w-[106px] items-center justify-center rounded border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
            showAll
              ? 'border-blue-800 bg-blue-800 text-white'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          Semua Minggu
        </button>
      )}

      <button
        type="button"
        disabled={!isDifferentFromDash}
        onClick={() => {
          if (showAll && onToggleShowAll) onToggleShowAll(false);
          onChange({ week: dashboardWeek, year: dashboardYear });
        }}
        className={`inline-flex h-8 sm:h-7 min-w-[68px] items-center justify-center gap-1 rounded border px-2 text-[11px] font-semibold font-mono-data tabular-nums whitespace-nowrap shrink-0 transition-colors ${
          isDifferentFromDash
            ? 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 cursor-pointer'
            : 'border-slate-200 bg-slate-100 text-slate-400 cursor-default'
        }`}
        title={`Sesuaikan ke minggu dashboard (W#${dashboardWeek}/${dashboardYear})`}
      >
        <RotateCcw className="h-3 w-3 shrink-0" />
        <span>W#{dashboardWeek}</span>
      </button>
    </div>
  );
};

