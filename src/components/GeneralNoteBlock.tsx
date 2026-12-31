import React from 'react';
import type { GeneralNotePosition, ScheduleRecord } from '../types/schedule';
import { getGeneralNoteColumns } from '../utils/outputView';
import { RichText } from './RichText';

interface GeneralNoteBlockProps {
  schedule: ScheduleRecord | null | undefined;
  position?: GeneralNotePosition;
  className?: string;
}

export const GeneralNoteBlock: React.FC<GeneralNoteBlockProps> = ({
  schedule,
  position,
  className = '',
}) => {
  const columns = getGeneralNoteColumns(schedule);
  if (columns.length === 0) return null;

  const effPosition: GeneralNotePosition =
    position || (schedule?.generalNotePosition === 'right' ? 'right' : 'bottom');

  if (effPosition === 'right') {
    return (
      <div
        className={`flex flex-col rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-800 self-stretch w-full md:w-[235px] lg:w-[260px] shrink-0 ${className}`}
      >
        <div className="font-bold text-blue-950 pb-1.5 mb-2 border-b border-slate-200/90">
          Catatan Tambahan:
        </div>
        <div className="flex flex-col gap-2.5 flex-1">
          {columns.map((col, idx) => (
            <div
              key={idx}
              className={`whitespace-pre-wrap break-words font-mono-data text-[11px] leading-relaxed text-slate-800 ${
                idx > 0 ? 'border-t border-slate-200 pt-2.5' : ''
              }`}
            >
              <RichText text={col} tabSize={4} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const gridClass =
    columns.length >= 3
      ? 'grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0'
      : columns.length === 2
        ? 'grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-0'
        : 'block';

  return (
    <div
      className={`mt-3 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-800 ${className}`}
    >
      <div className="font-bold text-blue-950 mb-1.5">Catatan Tambahan:</div>
      <div className={gridClass}>
        {columns.map((col, idx) => {
          const dividerClass =
            columns.length > 1
              ? `${idx > 0 ? 'sm:border-l sm:border-slate-200 sm:pl-4 pt-2 sm:pt-0 border-t border-slate-200 sm:border-t-0' : ''} ${
                  idx < columns.length - 1 ? 'sm:pr-4' : ''
                }`
              : '';
          return (
            <div
              key={idx}
              className={`whitespace-pre-wrap break-words font-mono-data text-[11.5px] leading-relaxed text-slate-800 ${dividerClass}`}
            >
              <RichText text={col} tabSize={4} />
            </div>
          );
        })}
      </div>
    </div>
  );
};
