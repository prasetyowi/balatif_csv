import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, Clock, Link2, Plus, Send } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

interface QcSampleRow {
  qc_samples_id: string;
  sample_name: string;
  product_name: string;
  batch_no: string;
  shift: 'SHIFT_1' | 'SHIFT_2' | 'SHIFT_3';
  volume_ml: number;
  test_type: 'RUTIN' | 'STABILITAS' | 'RETAIN';
  sampled_by_name: string;
  sampled_at: string;
  status: 'QUEUED' | 'ANALYZED' | 'RECONCILED';
  analyzed_at: string | null;
  machine_code: string | null;
  analyst_name: string | null;
  waiting_time_minutes: number | null;
}

interface UnmatchedLabRow {
  lab_results_id: string;
  sample_name: string;
  result_id: string | null;
  analyst_name: string;
  analyzed_at: string;
  pdf_original_filename: string;
  sha256_checksum: string;
  machine_code: string;
  machine_name: string;
  requested_sample_name: string | null;
  requested_qc_sample_id: string | null;
  rematch_reason: string | null;
  rematch_requested_by_name: string | null;
  rejection_note: string | null;
  pending_rematch_approval_id: string | null;
}

export const QcAndonPage: React.FC<{ initialTab?: 'queue' | 'unmatched' }> = ({
  initialTab = 'queue',
}) => {
  const { user, can } = useAuth();
  const [tab, setTab] = useState<'queue' | 'unmatched'>(initialTab);
  const [samples, setSamples] = useState<QcSampleRow[]>([]);
  const [unmatched, setUnmatched] = useState<UnmatchedLabRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [form, setForm] = useState({
    sample_name: '',
    product_name: 'Paracetamol 500 mg Tablet',
    batch_no: '',
    shift: 'SHIFT_1' as 'SHIFT_1' | 'SHIFT_2' | 'SHIFT_3',
    volume_ml: '25.00',
    test_type: 'RUTIN' as 'RUTIN' | 'STABILITAS' | 'RETAIN',
    notes: '',
  });

  const [reconcileTarget, setReconcileTarget] = useState<UnmatchedLabRow | null>(null);
  const [modalMode, setModalMode] = useState<'REQUEST_REMATCH' | 'SUPERVISOR_APPROVE'>('REQUEST_REMATCH');
  const [selectedQcId, setSelectedQcId] = useState<string>('');
  const [reconcileReason, setReconcileReason] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadData = async () => {
    setError('');
    try {
      const qs = statusFilter ? `?status=${statusFilter}` : '';
      const [sRes, uRes] = await Promise.all([
        apiFetch<{ data: QcSampleRow[] }>(`/api/qc/samples${qs}`),
        apiFetch<{ data: UnmatchedLabRow[] }>('/api/qc/unmatched'),
      ]);
      setSamples(sRes.data);
      setUnmatched(uRes.data);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    loadData();
  }, [statusFilter]);

  const handleSubmitSample = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<{ sample_name: string; sampled_at: string }>('/api/qc/samples', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          volume_ml: Number(form.volume_ml),
          notes: form.notes || null,
        }),
      });
      setMessage(
        `Sampel '${res.sample_name}' masuk antrean QUEUED pada ${res.sampled_at} WIB (tanpa approval).`
      );
      setForm({ ...form, sample_name: '', batch_no: '', notes: '' });
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRematchOrReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconcileTarget) return;
    setError('');
    setMessage('');
    try {
      if (modalMode === 'REQUEST_REMATCH') {
        await apiFetch(`/api/lab/results/${reconcileTarget.lab_results_id}/request-rematch`, {
          method: 'POST',
          body: JSON.stringify({
            requested_qc_sample_id: selectedQcId,
            rematch_reason: reconcileReason,
          }),
        });
        setMessage(
          `Pengajuan koreksi rematch '${reconcileTarget.sample_name}' dikirim ke Approval Inbox Supervisor.`
        );
      } else {
        await apiFetch(`/api/qc/reconcile/${reconcileTarget.lab_results_id}`, {
          method: 'POST',
          body: JSON.stringify({
            qc_sample_id: selectedQcId,
            reconcile_reason: reconcileReason,
          }),
        });
        setMessage(
          `Rekonsiliasi disetujui untuk '${reconcileTarget.sample_name}' dan diteruskan ke rilis hasil uji (PENDING_SPV).`
        );
      }
      setReconcileTarget(null);
      setSelectedQcId('');
      setReconcileReason('');
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-blue-700" />
            Andon Input Sampling QC (Hulu — Luar Lab)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Input lapangan instan (0-tingkat tanpa approval). Koreksi typo Unmatched diajukan
            Operator untuk persetujuan Supervisor.
          </p>
        </div>
        {unmatched.length > 0 && (
          <button
            type="button"
            onClick={() => setTab('unmatched')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-red-600 text-white text-xs font-bold shadow animate-pulse"
          >
            <AlertTriangle className="w-4 h-4" />
            {unmatched.length} Unmatched Alert dari Lab
          </button>
        )}
      </div>

      <div className="flex gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('queue')}
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${
            tab === 'queue'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Input & Antrean Sampel ({samples.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('unmatched')}
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
            tab === 'unmatched'
              ? 'border-red-600 text-red-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <AlertTriangle className="w-4 h-4" />
          Peringatan Unmatched ({unmatched.length})
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800">
          {message}
        </div>
      )}

      {tab === 'queue' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {can('QC_ANDON', 'create') && (
            <form
              onSubmit={handleSubmitSample}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3.5 h-fit"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-blue-700" />
                  Form Sampling QC Cepat
                </h2>
                <span className="text-[11px] text-slate-500">Petugas: {user?.username}</span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Sample Name (Kunci Relasi Unik Lab) *
                </label>
                <input
                  required
                  value={form.sample_name}
                  onChange={(e) => setForm({ ...form, sample_name: e.target.value })}
                  placeholder="mis. PCT-B261201-S1"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Produk / Obat *
                </label>
                <input
                  required
                  value={form.product_name}
                  onChange={(e) => setForm({ ...form, product_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    No. Batch *
                  </label>
                  <input
                    required
                    value={form.batch_no}
                    onChange={(e) => setForm({ ...form, batch_no: e.target.value })}
                    placeholder="B261201"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Volume (mL) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={form.volume_ml}
                    onChange={(e) => setForm({ ...form, volume_ml: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Shift</label>
                  <select
                    value={form.shift}
                    onChange={(e) => setForm({ ...form, shift: e.target.value as any })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  >
                    <option value="SHIFT_1">Shift 1</option>
                    <option value="SHIFT_2">Shift 2</option>
                    <option value="SHIFT_3">Shift 3</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Jenis Uji
                  </label>
                  <select
                    value={form.test_type}
                    onChange={(e) => setForm({ ...form, test_type: e.target.value as any })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  >
                    <option value="RUTIN">RUTIN</option>
                    <option value="STABILITAS">STABILITAS</option>
                    <option value="RETAIN">RETAIN</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Catatan (Opsional)
                </label>
                <input
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold shadow-sm"
              >
                Kirim ke Antrean QC
              </button>
            </form>
          )}

          <div
            className={`bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden ${
              can('QC_ANDON', 'create') ? 'lg:col-span-2' : 'lg:col-span-3'
            }`}
          >
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-800">Antrean Buffer Sampel QC</h2>
              <div className="flex gap-1.5">
                {['', 'QUEUED', 'ANALYZED', 'RECONCILED'].map((st) => (
                  <button
                    key={st || 'ALL'}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded text-xs font-semibold border ${
                      statusFilter === st
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {st || 'Semua'}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b text-slate-600 uppercase">
                    <th className="py-2.5 px-3">Sample Name</th>
                    <th className="py-2.5 px-3">Produk & Batch</th>
                    <th className="py-2.5 px-3">Sampling (WIB)</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Buffer Wait</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {samples.map((s) => (
                    <tr key={s.qc_samples_id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                        {s.sample_name}
                        <div className="text-[11px] font-sans font-normal text-slate-500">
                          {s.test_type} • {Number(s.volume_ml).toFixed(2)} mL
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-800">{s.product_name}</div>
                        <div className="text-slate-500">
                          Batch {s.batch_no} • {s.shift}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="tabular-nums">{s.sampled_at}</div>
                        <div className="text-slate-500">{s.sampled_by_name}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
                            s.status === 'QUEUED'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : s.status === 'ANALYZED'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {s.status === 'QUEUED' ? (
                            <Clock className="w-3 h-3" />
                          ) : (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                          {s.status}
                        </span>
                        {s.machine_code && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {s.machine_code} • {s.analyst_name}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums font-medium">
                        {s.waiting_time_minutes !== null
                          ? `${s.waiting_time_minutes} mnt`
                          : 'Menunggu Lab'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-red-200 shadow-sm overflow-x-auto">
          <div className="p-4 bg-red-50 border-b border-red-200 text-xs text-red-900">
            <strong>Peringatan Sampel Unmatched:</strong> Operator dapat mengajukan koreksi Sample
            Name (Request Rematch), yang wajib disetujui Supervisor di Approval Inbox sebelum status
            berubah menjadi RECONCILED.
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b text-slate-600 uppercase">
                <th className="py-2.5 px-4">Sample Name (PDF Lab)</th>
                <th className="py-2.5 px-4">Instrumen & Analis</th>
                <th className="py-2.5 px-4">Status Pengajuan Rematch</th>
                <th className="py-2.5 px-4">File & SHA-256</th>
                <th className="py-2.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {unmatched.map((u) => (
                <tr key={u.lab_results_id}>
                  <td className="py-3 px-4 font-mono font-bold text-red-700">{u.sample_name}</td>
                  <td className="py-3 px-4">
                    <div className="font-semibold">{u.machine_code}</div>
                    <div className="text-slate-500">
                      {u.analyst_name} • {u.analyzed_at}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    {u.pending_rematch_approval_id ? (
                      <div className="text-amber-800">
                        <span className="px-2 py-0.5 rounded bg-amber-100 font-semibold">
                          PENDING_SPV → {u.requested_sample_name}
                        </span>
                        <div className="text-[11px] mt-0.5">
                          Diajukan {u.rematch_requested_by_name}: {u.rematch_reason}
                        </div>
                      </div>
                    ) : u.rejection_note ? (
                      <div className="text-red-700 text-[11px]">
                        Ditolak: {u.rejection_note} (perlu revisi operator)
                      </div>
                    ) : (
                      <span className="text-slate-400">Belum ada pengajuan koreksi</span>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <div>{u.pdf_original_filename}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {u.sha256_checksum.slice(0, 24)}...
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                    {can('QC_ANDON_UNMATCHED', 'create') && !u.pending_rematch_approval_id && (
                      <button
                        type="button"
                        onClick={() => {
                          setModalMode('REQUEST_REMATCH');
                          setReconcileTarget(u);
                          setSelectedQcId(u.requested_qc_sample_id || '');
                          setReconcileReason('');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Ajukan Koreksi
                      </button>
                    )}
                    {can('QC_ANDON_UNMATCHED', 'approve') && (user?.approval_level ?? 0) >= 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setModalMode('SUPERVISOR_APPROVE');
                          setReconcileTarget(u);
                          setSelectedQcId(u.requested_qc_sample_id || '');
                          setReconcileReason(u.rematch_reason || '');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        Setujui Rekonsiliasi
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {unmatched.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Tidak ada hasil uji Lab berstatus UNMATCHED.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {reconcileTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRematchOrReconcile}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-slate-900">
              {modalMode === 'REQUEST_REMATCH'
                ? 'Pengajuan Koreksi UNMATCHED (Operator)'
                : 'Persetujuan Rekonsiliasi (Supervisor)'}
            </h2>
            <p className="text-xs text-slate-600">
              Hubungkan PDF lab <strong>{reconcileTarget.sample_name}</strong> ke sampel QC target:
            </p>
            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Pilih Sampel QC Target
                </label>
                <select
                  required
                  value={selectedQcId}
                  onChange={(e) => setSelectedQcId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value="">-- Pilih Sampel QC --</option>
                  {samples
                    .filter((s) => s.status === 'QUEUED')
                    .map((s) => (
                      <option key={s.qc_samples_id} value={s.qc_samples_id}>
                        {s.sample_name} (Batch {s.batch_no} — {s.product_name})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Alasan Koreksi / Rekonsiliasi (Wajib Audit Trail)
                </label>
                <textarea
                  required
                  rows={3}
                  value={reconcileReason}
                  onChange={(e) => setReconcileReason(e.target.value)}
                  placeholder="Jelaskan penyebab typo nama sampel..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReconcileTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold"
              >
                {modalMode === 'REQUEST_REMATCH' ? 'Kirim Pengajuan' : 'Setujui Rekonsiliasi'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
