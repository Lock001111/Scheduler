import React from 'react';
import type { ScheduleRecord } from '../types/schedule';
import { getGeneralNoteColumns } from '../utils/outputView';
import { RichText } from './RichText';

interface GeneralNoteBlockProps {
  schedule: ScheduleRecord | null | undefined;
  className?: string;
}

export const GeneralNoteBlock: React.FC<GeneralNoteBlockProps> = ({ schedule, className = '' }) => {
  const columns = getGeneralNoteColumns(schedule);
  if (columns.length === 0) return null;

  const gridClass =
    columns.length >= 3
      ? 'grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0'
      : columns.length === 2
        ? 'grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-0'
        : 'block';

  return (
    <div className={`mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-800 ${className}`}>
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
