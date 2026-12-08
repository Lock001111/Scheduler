import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export const PAGE_SIZE_OPTIONS = [10, 25, 60] as const;
export type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number];

interface PaginationBarProps {
  totalItems: number;
  pageSize: PageSizeOption;
  currentPage: number;
  onPageSizeChange: (size: PageSizeOption) => void;
  onPageChange: (page: number) => void;
  itemLabel?: string;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  totalItems,
  pageSize,
  currentPage,
  onPageSizeChange,
  onPageChange,
  itemLabel = 'minggu',
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  return (
    <div className="mt-3 flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center justify-between gap-2.5 sm:gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
      <div className="font-mono-data tabular-nums">
        {totalItems === 0 ? (
          <span>0 {itemLabel}</span>
        ) : (
          <span>
            Menampilkan <strong className="text-slate-900">{startIdx}–{endIdx}</strong> dari{' '}
            <strong className="text-slate-900">{totalItems}</strong> {itemLabel}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5 sm:gap-3 w-full sm:w-auto">
        <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-[11px] font-semibold text-slate-500">Tampilkan:</span>
          <select
            value={pageSize}
            onChange={(e) => {
              const nextSize = Number(e.target.value) as PageSizeOption;
              onPageSizeChange(nextSize);
              onPageChange(1);
            }}
            className="h-7 rounded border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 font-mono-data tabular-nums"
            aria-label="Jumlah data per halaman"
          >
            {PAGE_SIZE_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-slate-500">/ hal</span>
        </label>

        <div className="inline-flex items-center gap-1 font-mono-data tabular-nums">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-default"
            title="Halaman sebelumnya"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[68px] text-center text-[11px] font-semibold text-slate-700">
            Hal {safePage}/{totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-default"
            title="Halaman berikutnya"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
