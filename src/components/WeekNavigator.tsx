import React from 'react';
import { Calendar, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { stepWeekPair } from '../utils/dates';

interface WeekNavigatorProps {
  week: number;
  year: number;
  onChange: (next: { week: number; year: number }) => void;
  dashboardWeek: number;
  dashboardYear: number;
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
  showAllToggle = false,
  showAll = false,
  onToggleShowAll,
  hasSavedSchedule,
  label = 'Navigasi Minggu',
}) => {
  const isDifferentFromDash = showAll || week !== dashboardWeek || year !== dashboardYear;

  const handleStep = (delta: -1 | 1) => {
    if (showAll && onToggleShowAll) onToggleShowAll(false);
    onChange(stepWeekPair(week, year, delta));
  };

  return (
    <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 whitespace-nowrap shrink-0">
        <Calendar className="h-3.5 w-3.5 text-blue-800 shrink-0" />
        <span>{label}:</span>
      </span>

      <div className="inline-flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => handleStep(-1)}
          className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 shrink-0"
          title="Minggu sebelumnya"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>

        <div className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 font-mono-data tabular-nums shrink-0">
          <span className="text-[11px] font-bold text-blue-900">W#</span>
          <input
            type="number"
            min={1}
            max={53}
            value={week}
            onChange={(e) => {
              const v = Math.min(53, Math.max(1, parseInt(e.target.value, 10) || 1));
              if (showAll && onToggleShowAll) onToggleShowAll(false);
              onChange({ week: v, year });
            }}
            className="w-10 text-center text-xs font-bold text-slate-900 focus:outline-none tabular-nums"
            aria-label="Week Number"
          />
          <span className="text-slate-300">/</span>
          <input
            type="number"
            min={2020}
            max={2099}
            value={year}
            onChange={(e) => {
              const y = Math.min(2099, Math.max(2020, parseInt(e.target.value, 10) || year));
              if (showAll && onToggleShowAll) onToggleShowAll(false);
              onChange({ week, year: y });
            }}
            className="w-12 text-center text-xs font-semibold text-slate-700 focus:outline-none tabular-nums"
            aria-label="Tahun"
          />
        </div>

        <button
          type="button"
          onClick={() => handleStep(1)}
          className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 shrink-0"
          title="Minggu berikutnya"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {typeof hasSavedSchedule === 'boolean' && (
        <span
          className={`inline-block w-[104px] text-center text-[11px] font-semibold whitespace-nowrap shrink-0 ${
            showAll
              ? 'text-blue-800'
              : hasSavedSchedule
                ? 'text-emerald-700'
                : 'text-slate-400'
          }`}
        >
          {showAll ? 'Semua Minggu' : hasSavedSchedule ? 'Tersimpan' : 'Blm Tersimpan'}
        </span>
      )}

      {showAllToggle && onToggleShowAll && (
        <button
          type="button"
          onClick={() => onToggleShowAll(!showAll)}
          className={`inline-flex h-7 w-[106px] items-center justify-center rounded border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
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
        className={`inline-flex h-7 min-w-[68px] items-center justify-center gap-1 rounded border px-2 text-[11px] font-semibold font-mono-data tabular-nums whitespace-nowrap shrink-0 transition-colors ${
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
