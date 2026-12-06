import React, { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Wrench } from 'lucide-react';
import { apiFetch } from '../../lib/api';

export const HmiCrossCheckPage: React.FC = () => {
  const [batchFilter, setBatchFilter] = useState('');
  const [logTypeFilter, setLogTypeFilter] = useState('');
  const [logs, setLogs] = useState<any[]>([]);
  const [summaries, setSummaries] = useState<any[]>([]);
  const [error, setError] = useState('');

  const loadData = async () => {
    setError('');
    try {
      const p = new URLSearchParams();
      if (batchFilter) p.set('batch_no', batchFilter);
      if (logTypeFilter) p.set('log_type', logTypeFilter);
      const res = await apiFetch<{ logs: any[]; summaries: any[] }>(
        `/api/production/hmi-crosscheck?${p.toString()}`
      );
      setLogs(res.logs);
      setSummaries(res.summaries);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    loadData();
  }, [logTypeFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Activity className="w-5 h-5 text-blue-700" />
            Cross-Check Log HMI Mesin Produksi (3 Bukti Silang)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Verifikasi silang COUNTER (HMI vs hitungan manual), ALARM_HISTORY (korelasi limbah
            reject), dan AUDIT_CONTROL (bongkar-pasang punch & die / line clearance).
          </p>
        </div>
        <div className="flex gap-2">
          <input
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            placeholder="Filter No. Batch..."
            className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
          />
          <button
            type="button"
            onClick={loadData}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold"
          >
            Terapkan
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Batch Cross-Check Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {summaries.map((s) => (
          <div key={s.batch_no} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm text-slate-900">Batch {s.batch_no}</span>
              {s.counter_delta === 0 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-3 h-3" /> Counter Klop
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-semibold">
                  <AlertTriangle className="w-3 h-3" /> Selisih {s.counter_delta ?? '-'}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1 text-slate-700">
              <div>HMI Counter Max: <strong className="tabular-nums">{s.hmi_max_counter.toLocaleString()}</strong></div>
              <div>Manual Good: <strong className="tabular-nums">{s.manual_good_tablets ?? '-'}</strong></div>
              <div>Alarm Tercatat: <strong>{s.alarm_count}</strong></div>
              <div>Audit Control (Punch): <strong>{s.audit_control_count}</strong></div>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { code: '', label: 'Semua Bukti Silang' },
          { code: 'COUNTER', label: '1. COUNTER (Tablet & Rate)' },
          { code: 'ALARM_HISTORY', label: '2. ALARM_HISTORY (Korelasi Reject)' },
          { code: 'AUDIT_CONTROL', label: '3. AUDIT_CONTROL (Punch & Die)' },
        ].map((t) => (
          <button
            key={t.code || 'ALL'}
            type="button"
            onClick={() => setLogTypeFilter(t.code)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
              logTypeFilter === t.code
                ? 'bg-blue-700 text-white border-blue-700'
                : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b text-slate-600 uppercase">
              <th className="py-2.5 px-4">Waktu Kejadian</th>
              <th className="py-2.5 px-4">Mesin & Batch</th>
              <th className="py-2.5 px-4">Jenis Bukti</th>
              <th className="py-2.5 px-4">Kode / Deskripsi</th>
              <th className="py-2.5 px-4">Counter / Rate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.map((l) => (
              <tr key={l.prod_hmi_logs_id}>
                <td className="py-2.5 px-4 tabular-nums">{l.event_time}</td>
                <td className="py-2.5 px-4">
                  <div className="font-bold">{l.machine_code}</div>
                  <div className="text-slate-500">Batch {l.batch_no}</div>
                </td>
                <td className="py-2.5 px-4">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
                      l.log_type === 'COUNTER'
                        ? 'bg-blue-50 text-blue-700'
                        : l.log_type === 'ALARM_HISTORY'
                        ? 'bg-red-50 text-red-700'
                        : 'bg-purple-50 text-purple-700'
                    }`}
                  >
                    {l.log_type === 'AUDIT_CONTROL' && <Wrench className="w-3 h-3" />}
                    {l.log_type}
                  </span>
                </td>
                <td className="py-2.5 px-4">
                  {l.event_code && <span className="font-mono font-bold mr-1.5">[{l.event_code}]</span>}
                  {l.description}
                </td>
                <td className="py-2.5 px-4 tabular-nums">
                  {l.counter_value !== null ? `${Number(l.counter_value).toLocaleString()} tab` : '-'}
                  {l.production_rate !== null ? ` (${l.production_rate}/mnt)` : ''}
                </td>
              </tr>
            ))}
            {logs.length === 0 && (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-500">
                  Belum ada log HMI yang disinkronkan. Jalankan python-agent/hmi_sync_agent.py.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
