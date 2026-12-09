import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, Search, X } from 'lucide-react';
import { useDebouncedValue } from '../lib/useDebouncedValue';

export interface SearchableSelectOption {
  value: string;
  label: string;
  sublabel?: string;
}

interface SearchableSelectProps {
  options: SearchableSelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyOption?: { value: string; label: string };
  required?: boolean;
  disabled?: boolean;
  maxVisible?: number;
  debounceMs?: number;
  onSearch?: (query: string) => Promise<SearchableSelectOption[]>;
  className?: string;
  triggerClassName?: string;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  options,
  value,
  onChange,
  placeholder = '-- Pilih --',
  searchPlaceholder = 'Ketik untuk mencari...',
  emptyOption,
  required = false,
  disabled = false,
  maxVisible = 10,
  debounceMs = 350,
  onSearch,
  className = '',
  triggerClassName = '',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(maxVisible);
  const [asyncOptions, setAsyncOptions] = useState<SearchableSelectOption[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [selectedCache, setSelectedCache] = useState<SearchableSelectOption | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqSeqRef = useRef(0);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  const debouncedQuery = useDebouncedValue(query, debounceMs);

  // Close on click outside
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Reset pagination & focus search box on open
  useEffect(() => {
    if (open) {
      setVisibleCount(maxVisible);
      setHighlightIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    } else {
      setQuery('');
    }
  }, [open, maxVisible]);

  // Reset visible slice when debounced search changes
  useEffect(() => {
    setVisibleCount(maxVisible);
    setHighlightIdx(0);
  }, [debouncedQuery, maxVisible]);

  // Async server-side search after typing pause when `onSearch` is supplied
  useEffect(() => {
    const searchFn = onSearchRef.current;
    if (!open || !searchFn) return;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    searchFn(debouncedQuery.trim())
      .then((res) => {
        if (reqSeqRef.current === seq) {
          setAsyncOptions(res);
        }
      })
      .catch(() => {
        if (reqSeqRef.current === seq) {
          setAsyncOptions([]);
        }
      })
      .finally(() => {
        if (reqSeqRef.current === seq) {
          setLoading(false);
        }
      });
  }, [open, debouncedQuery]);

  const activeSource = onSearch && asyncOptions !== null ? asyncOptions : options;

  const selectedOption = useMemo(() => {
    if (emptyOption && value === emptyOption.value) {
      return { value: emptyOption.value, label: emptyOption.label };
    }
    return (
      options.find((o) => o.value === value) ||
      asyncOptions?.find((o) => o.value === value) ||
      (selectedCache && selectedCache.value === value ? selectedCache : null)
    );
  }, [value, emptyOption, options, asyncOptions, selectedCache]);

  const filteredLocal = useMemo(() => {
    if (onSearch && asyncOptions !== null) {
      return asyncOptions;
    }
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel ? o.sublabel.toLowerCase().includes(q) : false)
    );
  }, [onSearch, asyncOptions, options, debouncedQuery]);

  const visibleItems = useMemo(() => {
    const base: SearchableSelectOption[] = [];
    if (emptyOption && !debouncedQuery.trim()) {
      base.push({ value: emptyOption.value, label: emptyOption.label });
    }
    const remainingSlots = Math.max(1, visibleCount - base.length);
    return [...base, ...filteredLocal.slice(0, remainingSlots)];
  }, [emptyOption, debouncedQuery, filteredLocal, visibleCount]);

  const hasMore = filteredLocal.length > Math.max(1, visibleCount - (emptyOption && !debouncedQuery.trim() ? 1 : 0));

  const choose = (opt: SearchableSelectOption) => {
    setSelectedCache(opt);
    onChange(opt.value);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(i + 1, Math.max(0, visibleItems.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && open && visibleItems[highlightIdx]) {
      e.preventDefault();
      choose(visibleItems[highlightIdx]);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {required && (
        <input
          type="text"
          required
          value={value}
          onChange={() => {}}
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />
      )}

      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((o) => !o)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-300 bg-white text-left transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-400 ${triggerClassName}`}
      >
        <span className={`truncate ${selectedOption ? 'text-slate-900' : 'text-slate-400'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <span className="flex items-center gap-1 shrink-0 text-slate-400">
          {emptyOption && value !== emptyOption.value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onChange(emptyOption.value);
              }}
              className="p-0.5 rounded hover:bg-slate-100 hover:text-slate-700"
              title="Hapus pilihan"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open && (
        <div
          onKeyDown={handleKeyDown}
          className="absolute z-50 mt-1 w-full min-w-[220px] bg-white dark:bg-slate-900 rounded-lg border border-gray-200 dark:border-slate-800 shadow-sm overflow-hidden"
        >
          <div className="p-2 border-b border-slate-100 bg-slate-50 flex items-center gap-2">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
            />
            {loading && <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />}
            {!loading && query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-50">
            {visibleItems.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-400">
                {loading ? 'Mencari data...' : 'Tidak ada data yang cocok.'}
              </div>
            ) : (
              visibleItems.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightIdx;
                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    type="button"
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => choose(opt)}
                    className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-blue-50 text-blue-800 font-semibold'
                        : isHighlighted
                        ? 'bg-slate-100 text-slate-900'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate">{opt.label}</div>
                      {opt.sublabel && (
                        <div className="text-[10px] text-slate-500 truncate">{opt.sublabel}</div>
                      )}
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 text-blue-700 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>

          <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
            <span>
              {onSearch
                ? `Menampilkan maks. ${maxVisible} hasil (ketik untuk filter server)`
                : hasMore
                ? `Menampilkan ${Math.min(visibleCount, activeSource.length)} dari ${filteredLocal.length} data`
                : `${filteredLocal.length} data tersedia`}
            </span>
            {!onSearch && hasMore && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setVisibleCount((c) => c + maxVisible);
                }}
                className="text-blue-700 font-semibold hover:underline"
              >
                +10 lagi
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
