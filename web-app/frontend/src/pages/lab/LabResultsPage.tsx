import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileCheck2, FileText, Lock, Search, X, XCircle } from 'lucide-react';
import { apiFetch, apiFetchBlobUrl } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

interface LabResultRow {
  lab_results_id: string;
  sample_name: string;
  result_id: string | null;
  machine_code: string;
  machine_name: string;
  generation_tag: string;
  analyst_name: string;
  analyzed_at: string;
  vial_no: string | null;
  injection_no: string | null;
  injection_volume: number | null;
  run_time_min: number | null;
  pdf_original_filename: string;
  sha256_checksum: string;
  match_status: string;
  release_status: 'PENDING_SPV' | 'PENDING_PM' | 'RELEASED' | 'REJECTED';
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  released_by_name: string | null;
  released_at: string | null;
  rejection_note: string | null;
  pending_approval_id: string | null;
  pending_approval_level: number | null;
  pending_submitted_by_id: string | null;
  format_version: string;
  batch_no: string | null;
  product_name: string | null;
}

export const LabResultsPage: React.FC = () => {
  const { user, can } = useAuth();
  const [rows, setRows] = useState<LabResultRow[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState('');

  const [reviewTarget, setReviewTarget] = useState<LabResultRow | null>(null);
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [decisionNote, setDecisionNote] = useState('');

  const loadResults = async () => {
    setError('');
    try {
      const qs = search ? `?search=${encodeURIComponent(search)}` : '';
      const res = await apiFetch<{ data: LabResultRow[] }>(`/api/lab/results${qs}`);
      setRows(res.data);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    loadResults();
  }, []);

  const openPdf = async (r: LabResultRow) => {
    setError('');
    try {
      const url = await apiFetchBlobUrl(`/api/lab/results/${r.lab_results_id}/pdf`);
      setActiveTitle(`${r.sample_name} — ${r.pdf_original_filename} (SHA-256 Verified)`);
      setPdfBlobUrl(url);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const closePdf = () => {
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    setPdfBlobUrl(null);
  };

  const handleReleaseDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget?.pending_approval_id) return;
    setError('');
    setMessage('');
    try {
      const endpoint =
        decision === 'APPROVE'
          ? `/api/approvals/${reviewTarget.pending_approval_id}/approve`
          : `/api/approvals/${reviewTarget.pending_approval_id}/reject`;
      const res = await apiFetch<any>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ decision_note: decisionNote }),
      });
      setMessage(
        `Status rilis hasil uji '${reviewTarget.sample_name}' diperbarui menjadi ${res.entity_status}.`
      );
      setReviewTarget(null);
      setDecisionNote('');
      loadResults();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-blue-700" />
            Hasil Uji Laboratorium & Rilis Approval Bertingkat
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-emerald-600" />
            PDF read-only dengan SHA-256 & alur rilis: PENDING_SPV (Supervisor) → PENDING_PM (Plant
            Manager) → RELEASED.
          </p>
        </div>
        <div className="flex gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari sample, analis, mesin..."
            className="px-3 py-2 rounded-lg border border-slate-300 text-xs w-56"
          />
          <button
            type="button"
            onClick={loadResults}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold"
          >
            <Search className="w-3.5 h-3.5" /> Cari
          </button>
        </div>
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

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 uppercase text-slate-600">
              <th className="py-3 px-4">Sample Name & Batch</th>
              <th className="py-3 px-4">Instrumen & Analis</th>
              <th className="py-3 px-4">Status Match</th>
              <th className="py-3 px-4">Status Rilis & Sign-Off</th>
              <th className="py-3 px-4">SHA-256 Checksum</th>
              <th className="py-3 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const canProcessRelease =
                Boolean(r.pending_approval_id) &&
                can('LAB_RESULTS', 'approve') &&
                (user?.approval_level ?? 0) >= (r.pending_approval_level ?? 99) &&
                r.pending_submitted_by_id !== user?.mst_users_id;

              return (
                <tr key={r.lab_results_id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="font-mono font-bold text-slate-900">{r.sample_name}</div>
                    <div className="text-slate-500">
                      {r.product_name || '-'} {r.batch_no ? `• Batch ${r.batch_no}` : ''}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-semibold">
                      {r.machine_code} ({r.generation_tag})
                    </div>
                    <div className="text-slate-700">{r.analyst_name}</div>
                    <div className="tabular-nums text-[11px] text-slate-500">{r.analyzed_at}</div>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold ${
                        r.match_status === 'MATCHED'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : r.match_status === 'RECONCILED'
                          ? 'bg-blue-50 text-blue-700 border border-blue-200'
                          : 'bg-red-50 text-red-700 border border-red-200'
                      }`}
                    >
                      {r.match_status}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold ${
                        r.release_status === 'RELEASED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : r.release_status === 'REJECTED'
                          ? 'bg-red-100 text-red-800'
                          : r.release_status === 'PENDING_PM'
                          ? 'bg-purple-50 text-purple-800 border border-purple-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {r.release_status}
                    </span>
                    {r.reviewed_by_name && (
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Diperiksa: {r.reviewed_by_name}
                      </div>
                    )}
                    {r.released_by_name && (
                      <div className="text-[11px] text-emerald-700">
                        Dirilis: {r.released_by_name}
                      </div>
                    )}
                    {r.rejection_note && (
                      <div className="text-[11px] text-red-600">Ditolak: {r.rejection_note}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono text-[10px] text-slate-500">
                    {r.sha256_checksum.slice(0, 18)}...
                  </td>
                  <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                    {canProcessRelease && (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewTarget(r);
                          setDecision('APPROVE');
                          setDecisionNote('');
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
                      >
                        {r.release_status === 'PENDING_PM' ? 'Final Release' : 'Review Spv'}
                      </button>
                    )}
                    {r.format_version === 'FORMAT_BARU' ? (
                      <button
                        type="button"
                        onClick={() => openPdf(r)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold border border-blue-200"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Buka PDF
                      </button>
                    ) : (
                      <span className="text-slate-400">Arsip Lama</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleReleaseDecision}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-slate-900">
              {reviewTarget.release_status === 'PENDING_PM'
                ? 'Final Release Hasil Uji (Plant Manager)'
                : 'Review Hasil Uji (Supervisor)'}{' '}
              — {reviewTarget.sample_name}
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
                Catatan Keputusan (decision_note) {decision === 'REJECT' ? '*' : '(Opsional)'}
              </label>
              <textarea
                required={decision === 'REJECT'}
                rows={3}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold"
              >
                Konfirmasi
              </button>
            </div>
          </form>
        </div>
      )}

      {pdfBlobUrl && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="text-sm font-bold text-slate-900">{activeTitle}</div>
              <button
                type="button"
                onClick={closePdf}
                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <iframe src={pdfBlobUrl} title={activeTitle} className="flex-1 w-full border-0" />
          </div>
        </div>
      )}
    </div>
  );
};
