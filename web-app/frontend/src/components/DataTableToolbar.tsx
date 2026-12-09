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
    <div className="p-4 border-b border-gray-200 bg-white space-y-2.5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className="flex flex-wrap items-center gap-2 text-xs"
      >
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="tremor-input pl-8 py-1.5 text-xs"
          />
        </div>
        <div className="w-48">
          <SearchableSelect
            value={sortBy}
            options={sortOptions}
            onChange={onSortByChange}
            searchPlaceholder="Pilih urutan..."
            triggerClassName="py-1.5 text-xs"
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
            triggerClassName="py-1.5 text-xs"
          />
        </div>
        {extraFilters}
        <button
          type="submit"
          disabled={loading}
          className="tremor-btn-primary py-1.5 px-3 text-xs"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ArrowUpDown className="w-3.5 h-3.5" />
          )}
          Terapkan
        </button>
        {onReset && (searchValue.trim() !== '' || page > 1 || hasActiveFilters) && (
          <button
            type="button"
            disabled={loading}
            onClick={onReset}
            className="tremor-btn-secondary py-1.5 px-3 text-xs"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        )}
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
        <span className="tabular-nums">
          Menampilkan <strong className="text-gray-900">{shownCount}</strong> dari{' '}
          <strong className="text-gray-900">{totalCount}</strong> baris (maks. {limit}/hal)
        </span>
        {onPageChange && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading || page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="tremor-btn-secondary py-1 px-2 text-xs disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Sebelumnya
            </button>
            <span className="px-2 tabular-nums font-medium text-gray-700">
              {page} / {Math.max(1, totalPages)}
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
