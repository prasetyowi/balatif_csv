import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileText, Inbox, ShieldAlert, X, XCircle } from 'lucide-react';
import { apiFetch, apiFetchBlobUrl } from '../../lib/api';
import { formatDateTime } from '../../lib/datetime';
import { DataTableToolbar } from '../../components/DataTableToolbar';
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
  sampled_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  waiting_time_minutes?: number | null;
  started_by_name?: string | null;
  pdf_url?: string | null;
  pdf_filename?: string | null;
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
  const [totalItems, setTotalItems] = useState(0);
  const [pageItems, setPageItems] = useState(1);
  const [totalPagesItems, setTotalPagesItems] = useState(1);
  const [history, setHistory] = useState<any[]>([]);
  const [totalHistory, setTotalHistory] = useState(0);
  const [pageHistory, setPageHistory] = useState(1);
  const [totalPagesHistory, setTotalPagesHistory] = useState(1);
  const [historySearch, setHistorySearch] = useState('');
  const [historySortBy, setHistorySortBy] = useState('decided_at');
  const [historySortDir, setHistorySortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [activeItem, setActiveItem] = useState<InboxItem | null>(null);
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [rejectType, setRejectType] = useState<'REJECTED' | 'OOS'>('REJECTED');
  const [decisionNote, setDecisionNote] = useState('');
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfTitle, setPdfTitle] = useState('');

  const loadInbox = async (
    nextPage = pageItems,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setError('');
    setLoading(true);
    try {
      const searchTerm = overrideSearch !== undefined ? overrideSearch : search;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : sortBy;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : sortDir;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (searchTerm.trim()) p.set('search', searchTerm.trim());
      const res = await apiFetch<{
        items: InboxItem[];
        history: any[];
        total_items?: number;
        total_history?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/approvals/inbox?${p.toString()}`);
      setItems(res.items);
      setTotalItems(Number(res.total_items ?? res.items.length));
      setPageItems(Number(res.page ?? nextPage));
      setTotalPagesItems(Number(res.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const loadHistory = async (
    nextPage = pageHistory,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setHistoryLoading(true);
    try {
      const searchTerm = overrideSearch !== undefined ? overrideSearch : historySearch;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : historySortBy;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : historySortDir;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (searchTerm.trim()) p.set('search', searchTerm.trim());
      const res = await apiFetch<{
        data: any[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/approvals/history?${p.toString()}`);
      setHistory(res.data);
      setTotalHistory(Number(res.total ?? res.data.length));
      setPageHistory(Number(res.page ?? nextPage));
      setTotalPagesHistory(Number(res.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    loadInbox(1);
    loadHistory(1);
  }, []);

  const openPdf = async (item: InboxItem) => {
    if (!item.pdf_url) return;
    setError('');
    try {
      const url = await apiFetchBlobUrl(item.pdf_url);
      setPdfTitle(
        `${ENTITY_LABELS[item.entity_type] || item.entity_type} — ${item.pdf_filename || 'Dokumen PDF'}`
      );
      setPdfBlobUrl(url);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const closePdf = () => {
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    setPdfBlobUrl(null);
  };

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
        body: JSON.stringify(
          decision === 'REJECT' && activeItem.entity_type === 'LAB_RESULT_RELEASE'
            ? { decision_note: decisionNote, reject_type: rejectType }
            : { decision_note: decisionNote }
        ),
      });
      setMessage(
        `${ENTITY_LABELS[activeItem.entity_type] || activeItem.entity_type} berhasil diproses (${res.entity_status}).`
      );
      setActiveItem(null);
      setDecisionNote('');
      setRejectType('REJECTED');
      window.dispatchEvent(new Event('balatif:refresh-approval-badge'));
      loadInbox(pageItems);
      loadHistory(1);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="tremor-page-title">Kotak Masuk Persetujuan</h1>
          <p className="tremor-page-subtitle mt-0.5">
            Otoritas Anda: Level <strong>{user?.approval_level ?? 0}</strong> · Pengajuan menunggu
            keputusan
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            loadInbox(1);
            loadHistory(1);
          }}
          className="tremor-btn-secondary"
        >
          Muat Ulang
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="tremor-card-padded border-l-4 !border-l-amber-500">
          <div className="tremor-kpi-label">Menunggu Keputusan</div>
          <div className="tremor-kpi-value mt-1 text-amber-700 dark:text-amber-400">
            {totalItems}
          </div>
        </div>
        <div className="tremor-card-padded border-l-4 !border-l-emerald-600">
          <div className="tremor-kpi-label">Riwayat Keputusan</div>
          <div className="tremor-kpi-value mt-1 text-emerald-700 dark:text-emerald-400">
            {totalHistory}
          </div>
        </div>
        <div className="tremor-card-padded border-l-4 !border-l-blue-600">
          <div className="tremor-kpi-label">Level Otoritas</div>
          <div className="tremor-kpi-value mt-1">Lv. {user?.approval_level ?? 0}</div>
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

      {(user?.approval_level ?? 0) === 0 ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-xs text-amber-900">
          Akun Anda memiliki Approval Level 0 (Non-Approver). Halaman ini menampilkan tugas untuk
          Supervisor (Level 1) dan Plant Manager (Level 2).
        </div>
      ) : (
        <div className="tremor-card overflow-x-auto">
          <div className="p-4 border-b border-gray-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-900">
              Antrean Persetujuan ({items.length})
            </h2>
          </div>
          <DataTableToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Ketik Sample Name, Batch, Pengaju, Jenis lalu klik Cari..."
            sortBy={sortBy}
            onSortByChange={setSortBy}
            sortOptions={[
              { value: 'created_at', label: 'Urut: Waktu Pengajuan' },
              { value: 'sampled_at', label: 'Urut: sampled_at' },
              { value: 'started_at', label: 'Urut: started_at' },
              { value: 'completed_at', label: 'Urut: completed_at' },
              { value: 'waiting_time_minutes', label: 'Urut: waiting_time_minutes' },
              { value: 'started_by_name', label: 'Urut: started_by' },
              { value: 'entity_type', label: 'Urut: Jenis Transaksi' },
            ]}
            sortDir={sortDir}
            onSortDirChange={setSortDir}
            onSubmit={() => loadInbox(1)}
            onReset={() => {
              setSearch('');
              setSortBy('created_at');
              setSortDir('DESC');
              setPageItems(1);
              loadInbox(1, '', 'created_at', 'DESC');
            }}
            loading={loading}
            shownCount={items.length}
            totalCount={totalItems}
            page={pageItems}
            totalPages={totalPagesItems}
            onPageChange={(nextPage) => loadInbox(nextPage)}
            limit={50}
          />
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b text-slate-600 uppercase">
                <th className="py-3 px-3">Jenis Transaksi & Step</th>
                <th className="py-3 px-3">Ringkasan Detail</th>
                <th className="py-3 px-3">sampled_at</th>
                <th className="py-3 px-3">started_at</th>
                <th className="py-3 px-3">completed_at</th>
                <th className="py-3 px-3">started_by</th>
                <th className="py-3 px-3">waiting_time_minutes</th>
                <th className="py-3 px-3">File PDF</th>
                <th className="py-3 px-3">Pengaju & Catatan</th>
                <th className="py-3 px-3 text-right">Keputusan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={item.trx_approvals_id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-3">
                    <div className="font-bold text-slate-900">
                      {ENTITY_LABELS[item.entity_type] || item.entity_type}
                    </div>
                    <div className="text-[11px] text-blue-700 font-semibold">
                      Step {item.step_order} • Butuh Level {item.required_approval_level}
                    </div>
                  </td>
                  <td className="py-3 px-3">
                    {item.entity_type === 'LAB_RESULT_RELEASE' && (
                      <div className="space-y-1">
                        <div className="font-mono font-bold">{item.summary.sample_name}</div>
                        <div className="text-slate-500">
                          {item.summary.machine_code} • Batch {item.summary.batch_no || '-'} •{' '}
                          {item.summary.analyst_name}
                        </div>
                        {item.summary.calculation_notes && (
                          <div className="text-[11px] bg-gray-50 border border-gray-200 rounded p-1.5 text-gray-700">
                            <strong>Keterangan:</strong> {item.summary.calculation_notes}
                          </div>
                        )}
                        {item.summary.evidence_filename && (
                          <div className="text-[11px] text-gray-500 font-mono">
                            Bukti: {item.summary.evidence_filename} (
                            {String(item.summary.evidence_sha256 || '').slice(0, 12)}...)
                          </div>
                        )}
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
                  <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                    {formatDateTime(item.sampled_at)}
                  </td>
                  <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                    {formatDateTime(item.started_at)}
                  </td>
                  <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                    {formatDateTime(item.completed_at)}
                  </td>
                  <td className="py-3 px-3">
                    {item.started_by_name || <span className="text-slate-400">-</span>}
                  </td>
                  <td className="py-3 px-3 tabular-nums whitespace-nowrap font-medium">
                    {item.waiting_time_minutes !== null && item.waiting_time_minutes !== undefined
                      ? `${item.waiting_time_minutes} mnt`
                      : '-'}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    {item.pdf_url ? (
                      <button
                        type="button"
                        onClick={() => openPdf(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold border border-blue-200"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Buka PDF
                      </button>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-medium">{item.submitted_by_name || 'Sistem / Agent'}</div>
                    {item.submitted_by_username && (
                      <div className="text-slate-500">@{item.submitted_by_username}</div>
                    )}
                    <div className="text-[11px] text-slate-600 max-w-xs mt-0.5">
                      {item.comment || '-'}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right whitespace-nowrap">
                    {!item.can_act ? (
                      <span
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 text-slate-500 font-semibold"
                        title="Anti Self-Approval: Tidak dapat menyetujui pengajuan sendiri"
                      >
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                        Pengajuan Sendiri
                      </span>
                    ) : (
                      <div className="inline-flex items-center gap-1.5">
                        {item.is_self_submitted && (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold"
                            title="Pengajuan sendiri — diizinkan khusus Level Tertinggi dan tercatat di Audit Trail"
                          >
                            Pengajuan Sendiri
                          </span>
                        )}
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
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">
                    Tidak ada antrean approval yang menunggu level Anda saat ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <div className="p-4 border-b border-slate-200">
          <h3 className="text-sm font-bold text-slate-800">
            Riwayat Keputusan Approval ({totalHistory})
          </h3>
        </div>
        <DataTableToolbar
          searchValue={historySearch}
          onSearchChange={setHistorySearch}
          searchPlaceholder="Ketik Jenis, Approver, Status, Catatan lalu klik Cari..."
          sortBy={historySortBy}
          onSortByChange={setHistorySortBy}
          sortOptions={[
            { value: 'decided_at', label: 'Urut: Waktu Keputusan' },
            { value: 'entity_type', label: 'Urut: Jenis Transaksi' },
            { value: 'approver_name', label: 'Urut: Approver' },
            { value: 'status', label: 'Urut: Status' },
          ]}
          sortDir={historySortDir}
          onSortDirChange={setHistorySortDir}
          onSubmit={() => loadHistory(1)}
          onReset={() => {
            setHistorySearch('');
            setHistorySortBy('decided_at');
            setHistorySortDir('DESC');
            setPageHistory(1);
            loadHistory(1, '', 'decided_at', 'DESC');
          }}
          loading={historyLoading}
          shownCount={history.length}
          totalCount={totalHistory}
          page={pageHistory}
          totalPages={totalPagesHistory}
          onPageChange={(nextPage) => loadHistory(nextPage)}
          limit={50}
        />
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
            {history.map((h) => (
              <tr key={h.trx_approvals_id}>
                <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                  {formatDateTime(h.decided_at)}
                </td>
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
            {history.length === 0 && (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-500">
                  Belum ada riwayat keputusan approval yang cocok.
                </td>
              </tr>
            )}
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
            {decision === 'REJECT' && activeItem.entity_type === 'LAB_RESULT_RELEASE' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kategori Penolakan *
                </label>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setRejectType('REJECTED')}
                    className={`flex-1 py-1.5 px-2 rounded-lg border font-semibold ${
                      rejectType === 'REJECTED'
                        ? 'bg-red-50 border-red-500 text-red-800'
                        : 'bg-white border-slate-300 text-slate-600'
                    }`}
                  >
                    REJECTED (Review/Admin)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRejectType('OOS')}
                    className={`flex-1 py-1.5 px-2 rounded-lg border font-semibold ${
                      rejectType === 'OOS'
                        ? 'bg-red-50 border-red-500 text-red-800'
                        : 'bg-white border-slate-300 text-slate-600'
                    }`}
                  >
                    OOS (Out of Spec → Re-test)
                  </button>
                </div>
              </div>
            )}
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

      {pdfBlobUrl && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="text-sm font-bold text-slate-900">{pdfTitle}</div>
              <button
                type="button"
                onClick={closePdf}
                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <iframe src={pdfBlobUrl} title={pdfTitle} className="flex-1 w-full border-0" />
          </div>
        </div>
      )}
    </div>
  );
};
