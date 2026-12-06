import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, History, Lock, Search } from 'lucide-react';
import { apiDownload, apiFetch } from '../../lib/api';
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
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [error, setError] = useState('');

  const buildQuery = () => {
    const p = new URLSearchParams();
    if (search) p.set('search', search);
    if (moduleFilter) p.set('module_name', moduleFilter);
    if (actionFilter) p.set('action_type', actionFilter);
    if (dateFrom) p.set('date_from', dateFrom);
    if (dateTo) p.set('date_to', dateTo);
    return p.toString();
  };

  const loadTrails = async () => {
    setError('');
    try {
      const qs = buildQuery();
      const res = await apiFetch<{ data: AuditRow[] }>(`/api/trails${qs ? `?${qs}` : ''}`);
      setRows(res.data);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    loadTrails();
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

      <div className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari username, entitas, catatan..."
          className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300"
        />
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-300"
        >
          <option value="">Semua Aksi</option>
          {[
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
          ].map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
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
        <button
          type="button"
          onClick={loadTrails}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
        >
          <Search className="w-3.5 h-3.5" />
          Filter Log
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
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
                <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">{r.event_time}</td>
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
