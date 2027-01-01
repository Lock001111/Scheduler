import React from 'react';
import { History } from 'lucide-react';
import type {
  AppState,
  OutputPeriodFontSize,
  OutputPeriodWeight,
  ScheduleRecord,
} from '../types/schedule';
import { normalizeOutputStyleConfig } from '../utils/defaults';
import { formatSchedulePeriodText } from '../utils/outputView';

interface OutputHeaderBannerProps {
  schedule: ScheduleRecord | null;
  state: AppState;
  fallbackWeek: number;
  fallbackYear: number;
  weekBadgeClassName?: string;
  rightControls?: React.ReactNode;
  showSavedTimestamp?: boolean;
  onClickSavedTimestamp?: () => void;
  borderClassName?: string;
  titleClassName?: string;
  scopeBadge?: string;
}

const PERIOD_FONT_CLASSES: Record<OutputPeriodFontSize, string> = {
  sm: 'text-[10.5px] sm:text-[11px]',
  md: 'text-[11px] sm:text-xs',
  lg: 'text-xs sm:text-sm',
  xl: 'text-sm sm:text-base',
};

const PERIOD_WEIGHT_CLASSES: Record<OutputPeriodWeight, string> = {
  normal: 'font-normal',
  semibold: 'font-semibold',
  bold: 'font-bold',
};

export const OutputHeaderBanner: React.FC<OutputHeaderBannerProps> = ({
  schedule,
  state,
  fallbackWeek,
  fallbackYear,
  weekBadgeClassName = 'text-xs font-bold font-mono-data text-blue-900',
  rightControls,
  showSavedTimestamp = false,
  onClickSavedTimestamp,
  borderClassName = 'border-b-2 border-slate-800 pb-3 mb-3',
  titleClassName = 'text-base sm:text-lg font-extrabold text-slate-900',
  scopeBadge,
}) => {
  const styleCfg = normalizeOutputStyleConfig(state.outputStyleConfig);
  const outW = schedule ? schedule.weekNumber : fallbackWeek;
  const outY = schedule ? schedule.year : fallbackYear;
  const periodText = schedule
    ? formatSchedulePeriodText(schedule, state)
    : `W#${fallbackWeek}/${fallbackYear} — Belum ada jadwal tersimpan`;

  const periodClass = `${PERIOD_FONT_CLASSES[styleCfg.periodFontSize]} ${PERIOD_WEIGHT_CLASSES[styleCfg.periodWeight]} ${
    styleCfg.periodShowBox
      ? 'inline-block rounded-md border border-slate-200 bg-[#eef3fa] px-2.5 sm:px-3 py-1 text-slate-800'
      : 'inline-block text-slate-700'
  }`;

  return (
    <div className={borderClassName}>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={titleClassName}>{styleCfg.outputTitle}</h3>
            {scopeBadge && (
              <span className="inline-block rounded border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wide text-amber-900">
                {scopeBadge}
              </span>
            )}
          </div>
          {styleCfg.periodPosition === 'left' && (
            <div className="mt-1">
              <div className={periodClass}>{periodText}</div>
            </div>
          )}
        </div>

        <div className="text-left sm:text-right w-full sm:w-auto shrink-0">
          {rightControls ? (
            rightControls
          ) : (
            <span className={weekBadgeClassName}>
              Week #{outW} ({outY})
            </span>
          )}
          {styleCfg.periodPosition === 'right' && (
            <div className="mt-1.5">
              <div className={periodClass}>{periodText}</div>
            </div>
          )}
          {showSavedTimestamp && (
            <div className="mt-1 text-[11px] text-slate-500">
              {schedule ? (() => {
                const displayTs = schedule.updatedAt || schedule.createdAt;
                const formatted = new Date(displayTs).toLocaleString('id-ID');
                const totalEntries = schedule.changeLog?.length || 1;
                const changeCount = Math.max(0, totalEntries - 1);
                if (onClickSavedTimestamp) {
                  return (
                    <button
                      type="button"
                      onClick={onClickSavedTimestamp}
                      title="Klik untuk melihat riwayat perubahan jadwal minggu ini"
                      className="inline-flex items-center gap-1 rounded px-1 -mr-1 text-[11px] text-slate-500 hover:bg-blue-50 hover:text-blue-900 transition-colors cursor-pointer"
                    >
                      <History className="no-export h-3 w-3 shrink-0 opacity-75" />
                      <span className="decoration-dotted hover:underline underline-offset-2">
                        Disimpan: {formatted}
                      </span>
                      {changeCount > 0 && (
                        <span className="no-export font-mono-data text-[10px] font-semibold text-blue-800">
                          ({changeCount} perubahan)
                        </span>
                      )}
                    </button>
                  );
                }
                return `Disimpan: ${formatted}`;
              })() : '-'}
            </div>
          )}
        </div>
      </div>

      {styleCfg.periodPosition === 'center' && (
        <div className="mt-2.5 text-center">
          <div className={periodClass}>{periodText}</div>
        </div>
      )}
    </div>
  );
};
