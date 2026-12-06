import React, { useEffect, useState } from 'react';
import { CheckCircle2, Inbox, ShieldAlert, XCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

interface InboxItem {
  trx_approvals_id: string;
  entity_type: string;
  entity_id: string;
  step_order: number;
  required_approval_level: number;
  submitted_by_id: string | null;
  submitted_by_name: string | null;
  submitted_by_username: string | null;
  comment: string | null;
  created_at: string;
  is_self_submitted: boolean;
  can_act: boolean;
  summary: Record<string, any>;
}

const ENTITY_LABELS: Record<string, string> = {
  LAB_RESULT_RELEASE: 'Rilis Hasil Uji Lab',
  LAB_RESULT_REMATCH: 'Koreksi UNMATCHED Sample',
  PROD_BATCH: 'Mass Balance Produksi',
  LAB_CALIBRATION: 'Kalibrasi Instrumen Lab',
  MST_PRODUCT: 'Master SOP Produk',
};

export const ApprovalInboxPage: React.FC = () => {
  const { user } = useAuth();
  const [items, setItems] = useState<InboxItem[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [activeItem, setActiveItem] = useState<InboxItem | null>(null);
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [decisionNote, setDecisionNote] = useState('');

  const loadInbox = async () => {
    setError('');
    try {
      const res = await apiFetch<{ items: InboxItem[]; history: any[] }>('/api/approvals/inbox');
      setItems(res.items);
      setHistory(res.history);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    loadInbox();
  }, []);

  const handleSubmitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeItem) return;
    setError('');
    setMessage('');
    try {
      const endpoint =
        decision === 'APPROVE'
          ? `/api/approvals/${activeItem.trx_approvals_id}/approve`
          : `/api/approvals/${activeItem.trx_approvals_id}/reject`;
      const res = await apiFetch<any>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ decision_note: decisionNote }),
      });
      setMessage(
        `${ENTITY_LABELS[activeItem.entity_type] || activeItem.entity_type} berhasil diproses (${res.entity_status}).`
      );
      setActiveItem(null);
      setDecisionNote('');
      loadInbox();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Inbox className="w-5 h-5 text-blue-700" />
            Kotak Masuk Approval Bertingkat (Approval Inbox)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Menampilkan antrean persetujuan sesuai otoritas Anda (Approval Level{' '}
            <strong>{user?.approval_level ?? 0}</strong>). Aturan ALCOA+ anti self-approval aktif.
          </p>
        </div>
        <button
          type="button"
          onClick={loadInbox}
          className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold"
        >
          Muat Ulang Antrean
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
          {message}
        </div>
      )}

      {(user?.approval_level ?? 0) === 0 ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-xs text-amber-900">
          Akun Anda memiliki Approval Level 0 (Non-Approver). Halaman ini menampilkan tugas untuk
          Supervisor (Level 1) dan Plant Manager (Level 2).
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">
              Antrean Menunggu Keputusan Anda ({items.length})
            </h2>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b text-slate-600 uppercase">
                <th className="py-3 px-4">Jenis Transaksi & Step</th>
                <th className="py-3 px-4">Ringkasan Detail</th>
                <th className="py-3 px-4">Pengaju</th>
                <th className="py-3 px-4">Catatan Pengajuan</th>
                <th className="py-3 px-4 text-right">Keputusan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.trx_approvals_id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="font-bold text-slate-900">
                      {ENTITY_LABELS[item.entity_type] || item.entity_type}
                    </div>
                    <div className="text-[11px] text-blue-700 font-semibold">
                      Step {item.step_order} • Butuh Level {item.required_approval_level}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    {item.entity_type === 'LAB_RESULT_RELEASE' && (
                      <div>
                        <div className="font-mono font-bold">{item.summary.sample_name}</div>
                        <div className="text-slate-500">
                          {item.summary.machine_code} • Batch {item.summary.batch_no || '-'} •{' '}
                          {item.summary.analyst_name}
                        </div>
                      </div>
                    )}
                    {item.entity_type === 'LAB_RESULT_REMATCH' && (
                      <div>
                        <div className="font-mono font-bold text-amber-800">
                          {item.summary.sample_name} → {item.summary.requested_sample_name}
                        </div>
                        <div className="text-slate-600">{item.summary.rematch_reason}</div>
                      </div>
                    )}
                    {item.entity_type === 'PROD_BATCH' && (
                      <div>
                        <div className="font-bold">
                          Batch {item.summary.batch_no} ({item.summary.machine_code})
                        </div>
                        <div className="text-slate-600">
                          {item.summary.product_name} • Variance:{' '}
                          <strong>{item.summary.variance_tablets} tablet</strong>
                        </div>
                        {item.summary.investigation_note && (
                          <div className="text-[11px] text-amber-800">
                            Investigasi: {item.summary.investigation_note}
                          </div>
                        )}
                        {item.summary.linked_alarm_code && (
                          <div className="text-[11px] text-red-700">
                            Bukti Alarm HMI: [{item.summary.linked_alarm_code}]{' '}
                            {item.summary.linked_alarm_desc}
                          </div>
                        )}
                      </div>
                    )}
                    {item.entity_type === 'LAB_CALIBRATION' && (
                      <div>
                        <div className="font-bold">
                          {item.summary.machine_code} — {item.summary.qualification_type}
                        </div>
                        <div className="text-slate-500">
                          Sertifikat {item.summary.certificate_no} ({item.summary.vendor_name})
                        </div>
                      </div>
                    )}
                    {item.entity_type === 'MST_PRODUCT' && (
                      <div>
                        <div className="font-bold">
                          {item.summary.product_code} — {item.summary.product_name}
                        </div>
                        <div className="text-slate-500">
                          Bobot Standar: {item.summary.std_tablet_weight_mg} mg • Deviasi ±
                          {item.summary.deviation_tolerance_pct}%
                        </div>
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <div>{item.submitted_by_name || 'Sistem / Agent'}</div>
                    {item.submitted_by_username && (
                      <div className="text-slate-500">@{item.submitted_by_username}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-slate-600 max-w-xs">{item.comment || '-'}</td>
                  <td className="py-3 px-4 text-right">
                    {item.is_self_submitted ? (
                      <span
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 text-slate-500 font-semibold"
                        title="Anti Self-Approval: Tidak dapat menyetujui pengajuan sendiri"
                      >
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                        Pengajuan Sendiri
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveItem(item);
                          setDecision('APPROVE');
                          setDecisionNote('');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold"
                      >
                        Proses Approval
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Tidak ada antrean approval yang menunggu level Anda saat ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm overflow-x-auto">
        <h3 className="text-sm font-bold text-slate-800 mb-3">
          Riwayat Keputusan Approval ({history.length})
        </h3>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b text-slate-600 uppercase">
              <th className="py-2 px-3">Waktu (WIB)</th>
              <th className="py-2 px-3">Jenis & Step</th>
              <th className="py-2 px-3">Approver</th>
              <th className="py-2 px-3">Status</th>
              <th className="py-2 px-3">Catatan Keputusan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {history.slice(0, 50).map((h) => (
              <tr key={h.trx_approvals_id}>
                <td className="py-2 px-3 tabular-nums">{h.decided_at}</td>
                <td className="py-2 px-3 font-medium">
                  {ENTITY_LABELS[h.entity_type] || h.entity_type} (Step {h.step_order})
                </td>
                <td className="py-2 px-3">
                  {h.approver_name} (@{h.approver_username})
                </td>
                <td className="py-2 px-3">
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      h.status === 'APPROVED'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {h.status}
                  </span>
                </td>
                <td className="py-2 px-3 text-slate-600">{h.decision_note || h.comment}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {activeItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitDecision}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-slate-900">
              {ENTITY_LABELS[activeItem.entity_type] || activeItem.entity_type} (Step{' '}
              {activeItem.step_order})
            </h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDecision('APPROVE')}
                className={`flex-1 py-2 rounded-lg text-xs font-bold border flex items-center justify-center gap-1 ${
                  decision === 'APPROVE'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" /> Setujui / Release
              </button>
              <button
                type="button"
                onClick={() => setDecision('REJECT')}
                className={`flex-1 py-2 rounded-lg text-xs font-bold border flex items-center justify-center gap-1 ${
                  decision === 'REJECT'
                    ? 'bg-red-600 text-white border-red-600'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                <XCircle className="w-4 h-4" /> Tolak (Reject)
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Keputusan (decision_note){' '}
                {decision === 'REJECT' ? '* Wajib diisi untuk penolakan' : '(Opsional)'}
              </label>
              <textarea
                required={decision === 'REJECT'}
                rows={3}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder={
                  decision === 'REJECT'
                    ? 'Jelaskan alasan penolakan atau revisi yang diminta...'
                    : 'Catatan review / persetujuan...'
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveItem(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold"
              >
                Konfirmasi Keputusan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
