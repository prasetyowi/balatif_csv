import React from 'react';
import { ArrowUpDown, ChevronLeft, ChevronRight, Loader2, RotateCcw, Search } from 'lucide-react';
import { SearchableSelect, SearchableSelectOption } from './SearchableSelect';

interface DataTableToolbarProps {
  searchValue: string;
  onSearchChange: (val: string) => void;
  searchPlaceholder?: string;
  sortBy: string;
  onSortByChange: (val: string) => void;
  sortOptions: SearchableSelectOption[];
  sortDir: 'ASC' | 'DESC';
  onSortDirChange: (dir: 'ASC' | 'DESC') => void;
  onSubmit: () => void;
  onReset?: () => void;
  extraFilters?: React.ReactNode;
  hasActiveFilters?: boolean;
  loading?: boolean;
  shownCount: number;
  totalCount: number;
  page?: number;
  totalPages?: number;
  onPageChange?: (nextPage: number) => void;
  limit?: number;
}

export const DataTableToolbar: React.FC<DataTableToolbarProps> = ({
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Ketik kata kunci spesifik lalu klik Cari...',
  sortBy,
  onSortByChange,
  sortOptions,
  sortDir,
  onSortDirChange,
  onSubmit,
  onReset,
  extraFilters,
  hasActiveFilters = false,
  loading = false,
  shownCount,
  totalCount,
  page = 1,
  totalPages = 1,
  onPageChange,
  limit = 50,
}) => {
  return (
    <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 space-y-2">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className="flex flex-wrap items-center gap-2 text-xs"
      >
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
          />
        </div>
        <div className="w-48">
          <SearchableSelect
            value={sortBy}
            options={sortOptions}
            onChange={onSortByChange}
            searchPlaceholder="Pilih kolom urut..."
            triggerClassName="py-2 text-xs"
          />
        </div>
        <div className="w-36">
          <SearchableSelect
            value={sortDir}
            options={[
              { value: 'DESC', label: 'Terbaru / Z–A' },
              { value: 'ASC', label: 'Terlama / A–Z' },
            ]}
            onChange={(val) => onSortDirChange(val as 'ASC' | 'DESC')}
            triggerClassName="py-2 text-xs"
          />
        </div>
        {extraFilters}
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold shadow-sm"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ArrowUpDown className="w-3.5 h-3.5" />
          )}
          Cari & Urutkan
        </button>
        {onReset && (searchValue.trim() !== '' || page > 1 || hasActiveFilters) && (
          <button
            type="button"
            disabled={loading}
            onClick={onReset}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        )}
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>
          Menampilkan <strong className="text-slate-700">{shownCount}</strong> dari{' '}
          <strong className="text-slate-700">{totalCount}</strong> total data (TOP {limit}{' '}
          server-side • ketik kata kunci spesifik lalu klik tombol Cari & Urutkan).
        </span>
        {onPageChange && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading || page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700 font-semibold"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <span className="px-2 tabular-nums font-semibold text-slate-700">
              Hal {page} / {Math.max(1, totalPages)}
            </span>
            <button
              type="button"
              disabled={loading || page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700 font-semibold"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
