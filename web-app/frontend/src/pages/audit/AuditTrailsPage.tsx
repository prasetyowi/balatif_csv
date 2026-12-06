import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, History, Lock } from 'lucide-react';
import { apiDownload, apiFetch } from '../../lib/api';
import { formatDateTime } from '../../lib/datetime';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { SearchableSelect } from '../../components/SearchableSelect';
import { useAuth } from '../../context/AuthContext';

interface AuditRow {
  sys_audit_trails_id: string;
  event_time: string;
  actor_username: string;
  actor_role: string;
  ip_address: string;
  module_name: string;
  action_type: string;
  entity_type: string;
  entity_id: string | null;
  old_values_json: string | null;
  new_values_json: string | null;
  notes: string | null;
}

export const AuditTrailsPage: React.FC = () => {
  const { can } = useAuth();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('event_time');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [loading, setLoading] = useState(false);
  const [moduleFilter, setModuleFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [error, setError] = useState('');

  const buildQuery = (
    nextPage = page,
    overrideSearch?: string,
    overrideAction?: string,
    overrideFrom?: string,
    overrideTo?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    const sTerm = overrideSearch !== undefined ? overrideSearch : search;
    const act = overrideAction !== undefined ? overrideAction : actionFilter;
    const dFrom = overrideFrom !== undefined ? overrideFrom : dateFrom;
    const dTo = overrideTo !== undefined ? overrideTo : dateTo;
    const sBy = overrideSortBy !== undefined ? overrideSortBy : sortBy;
    const sDir = overrideSortDir !== undefined ? overrideSortDir : sortDir;
    const p = new URLSearchParams();
    p.set('limit', '50');
    p.set('page', String(nextPage));
    p.set('sort_by', sBy);
    p.set('sort_dir', sDir);
    if (sTerm.trim()) p.set('search', sTerm.trim());
    if (moduleFilter) p.set('module_name', moduleFilter);
    if (act) p.set('action_type', act);
    if (dFrom) p.set('date_from', dFrom);
    if (dTo) p.set('date_to', dTo);
    return p.toString();
  };

  const loadTrails = async (
    nextPage = page,
    overrideSearch?: string,
    overrideAction?: string,
    overrideFrom?: string,
    overrideTo?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setError('');
    setLoading(true);
    try {
      const qs = buildQuery(
        nextPage,
        overrideSearch,
        overrideAction,
        overrideFrom,
        overrideTo,
        overrideSortBy,
        overrideSortDir
      );
      const res = await apiFetch<{
        data: AuditRow[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/trails?${qs}`);
      setRows(res.data);
      setTotalRows(Number(res.total ?? res.data.length));
      setPage(Number(res.page ?? nextPage));
      setTotalPages(Number(res.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTrails(1);
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <History className="w-5 h-5 text-blue-700" />
            Immutable Audit Trail (CSV ALCOA+)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-emerald-600" />
            Hanya mendukung INSERT & SELECT — fitur ubah/hapus diblokir permanen di API dan
            trigger SQL Server.
          </p>
        </div>

        {can('SYS_AUDIT_TRAILS', 'export') && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() =>
                apiDownload(`/api/trails/export/excel?${buildQuery()}`, 'balatif_audit_trail.xlsx')
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Ekspor Excel
            </button>
            <button
              type="button"
              onClick={() =>
                apiDownload(`/api/trails/export/pdf?${buildQuery()}`, 'balatif_audit_trail.pdf')
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              Ekspor PDF BPOM
            </button>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <SearchableSelect
          value={actionFilter}
          emptyOption={{ value: '', label: 'Semua Aksi' }}
          options={[
            'LOGIN',
            'LOGOUT',
            'LOGIN_FAILED',
            'CREATE',
            'UPDATE',
            'DELETE',
            'APPROVE',
            'REJECT',
            'INGEST_PDF',
            'RECONCILE',
            'REQUEST_REMATCH',
            'RELEASE_BATCH',
            'HMI_SYNC',
            'EXPORT',
          ].map((a) => ({ value: a, label: a }))}
          onChange={setActionFilter}
        />
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-300"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-300"
        />
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <DataTableToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Ketik username, modul, aksi, entitas, catatan lalu klik Cari..."
          sortBy={sortBy}
          onSortByChange={setSortBy}
          sortOptions={[
            { value: 'event_time', label: 'Urut: Waktu (event_time)' },
            { value: 'actor_username', label: 'Urut: Username' },
            { value: 'module_name', label: 'Urut: Modul' },
            { value: 'action_type', label: 'Urut: Aksi' },
            { value: 'entity_type', label: 'Urut: Entitas' },
          ]}
          sortDir={sortDir}
          onSortDirChange={setSortDir}
          onSubmit={() => loadTrails(1)}
          onReset={() => {
            setSearch('');
            setActionFilter('');
            setDateFrom('');
            setDateTo('');
            setSortBy('event_time');
            setSortDir('DESC');
            setPage(1);
            loadTrails(1, '', '', '', '', 'event_time', 'DESC');
          }}
          loading={loading}
          shownCount={rows.length}
          totalCount={totalRows}
          page={page}
          totalPages={totalPages}
          onPageChange={(nextPage) => loadTrails(nextPage)}
          limit={50}
        />
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-600">
              <th className="py-2.5 px-3">ID</th>
              <th className="py-2.5 px-3">Waktu (WIB)</th>
              <th className="py-2.5 px-3">Aktor & IP</th>
              <th className="py-2.5 px-3">Modul & Aksi</th>
              <th className="py-2.5 px-3">Entitas</th>
              <th className="py-2.5 px-3">Catatan & Diff JSON</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.sys_audit_trails_id} className="hover:bg-slate-50/70 align-top">
                <td className="py-2.5 px-3 font-mono text-slate-500">{r.sys_audit_trails_id.slice(0, 8)}</td>
                <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                  {formatDateTime(r.event_time)}
                </td>
                <td className="py-2.5 px-3">
                  <div className="font-semibold text-slate-900">{r.actor_username}</div>
                  <div className="text-[11px] text-slate-500">
                    {r.actor_role} • {r.ip_address}
                  </div>
                </td>
                <td className="py-2.5 px-3">
                  <div className="font-semibold text-slate-800">{r.module_name}</div>
                  <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold">
                    {r.action_type}
                  </span>
                </td>
                <td className="py-2.5 px-3 font-mono">
                  {r.entity_type}
                  {r.entity_id ? `:${r.entity_id}` : ''}
                </td>
                <td className="py-2.5 px-3 max-w-md">
                  <div className="text-slate-800">{r.notes || '-'}</div>
                  {(r.old_values_json || r.new_values_json) && (
                    <details className="mt-1 text-[11px] text-slate-500">
                      <summary className="cursor-pointer text-blue-700 hover:underline">
                        Lihat JSON Diff
                      </summary>
                      {r.old_values_json && (
                        <pre className="mt-1 p-1.5 bg-red-50 rounded overflow-x-auto">
                          OLD: {r.old_values_json}
                        </pre>
                      )}
                      {r.new_values_json && (
                        <pre className="mt-1 p-1.5 bg-emerald-50 rounded overflow-x-auto">
                          NEW: {r.new_values_json}
                        </pre>
                      )}
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
