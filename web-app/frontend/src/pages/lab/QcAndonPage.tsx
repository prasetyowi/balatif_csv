import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Link2,
  Play,
  Plus,
  Send,
  Wand2,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatDateTime } from '../../lib/datetime';
import { SearchableSelect } from '../../components/SearchableSelect';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { ManualInstrumentModal } from '../../components/ManualInstrumentModal';
import { useAuth } from '../../context/AuthContext';

interface ProductOption {
  mst_products_id: string;
  product_code: string;
  product_name: string;
  dosage_form: string;
}

interface QcSampleRow {
  qc_samples_id: string;
  sample_name: string;
  product_id: string | null;
  product_name: string;
  batch_no: string;
  shift: 'SHIFT_1' | 'SHIFT_2' | 'SHIFT_3';
  volume_ml: number;
  test_type: 'RUTIN' | 'STABILITAS' | 'RETAIN';
  priority: 'NORMAL' | 'URGENT';
  sampled_by_name: string;
  sampled_at: string;
  started_at: string | null;
  started_by_name: string | null;
  completed_at: string | null;
  status: 'QUEUED' | 'IN_PROGRESS' | 'ANALYZED' | 'RECONCILED';
  analyzed_at: string | null;
  machine_code: string | null;
  analyst_name: string | null;
  waiting_time_minutes: number | null;
  testing_duration_minutes: number | null;
  lab_results_count?: number;
  approval_status?: string | null;
  rejection_note?: string | null;
}

interface UnmatchedLabRow {
  lab_results_id: string;
  sample_name: string | null;
  result_id: string | null;
  template_code?: string | null;
  instrument_serial_no?: string | null;
  match_status?: string;
  analyst_name: string | null;
  analyzed_at: string | null;
  pdf_original_filename: string;
  sha256_checksum: string;
  machine_code: string | null;
  machine_name: string | null;
  requested_sample_name: string | null;
  requested_qc_sample_id: string | null;
  rematch_reason: string | null;
  rematch_requested_by_name: string | null;
  rejection_note: string | null;
  pending_rematch_approval_id: string | null;
  mismatch_reason?: string | null;
}

export const QcAndonPage: React.FC<{ initialTab?: 'queue' | 'unmatched' }> = ({
  initialTab = 'queue',
}) => {
  const { user, can } = useAuth();
  const [tab, setTab] = useState<'queue' | 'unmatched'>(initialTab);
  const [samples, setSamples] = useState<QcSampleRow[]>([]);
  const [totalSamples, setTotalSamples] = useState(0);
  const [pageSamples, setPageSamples] = useState(1);
  const [totalPagesSamples, setTotalPagesSamples] = useState(1);
  const [unmatched, setUnmatched] = useState<UnmatchedLabRow[]>([]);
  const [totalUnmatched, setTotalUnmatched] = useState(0);
  const [unmatchedAlertCount, setUnmatchedAlertCount] = useState(0);
  const [pageUnmatched, setPageUnmatched] = useState(1);
  const [totalPagesUnmatched, setTotalPagesUnmatched] = useState(1);
  const [unmatchedSearch, setUnmatchedSearch] = useState('');
  const [unmatchedSortBy, setUnmatchedSortBy] = useState('ingested_at');
  const [unmatchedSortDir, setUnmatchedSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [queueStatusTab, setQueueStatusTab] = useState<
    'ALL' | 'QUEUED' | 'REVISION_REQUIRED' | 'PENDING_APPROVAL' | 'APPROVED'
  >('ALL');
  const [manualSampleTarget, setManualSampleTarget] = useState<QcSampleRow | null>(null);
  const [queueSearch, setQueueSearch] = useState('');
  const [sortBy, setSortBy] = useState('priority');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [tableLoading, setTableLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [form, setForm] = useState({
    sample_name: '',
    product_id: '',
    product_name: 'Paracetamol 500 mg Tablet',
    batch_no: '',
    shift: 'SHIFT_1' as 'SHIFT_1' | 'SHIFT_2' | 'SHIFT_3',
    volume_ml: '25.00',
    test_type: 'RUTIN' as 'RUTIN' | 'STABILITAS' | 'RETAIN',
    priority: 'NORMAL' as 'NORMAL' | 'URGENT',
    notes: '',
  });

  const [reconcileTarget, setReconcileTarget] = useState<UnmatchedLabRow | null>(null);
  const [modalMode, setModalMode] = useState<'REQUEST_REMATCH' | 'SUPERVISOR_APPROVE'>('REQUEST_REMATCH');
  const [selectedQcId, setSelectedQcId] = useState<string>('');
  const [reconcileReason, setReconcileReason] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadSamples = async (
    nextPage = pageSamples,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setError('');
    setTableLoading(true);
    try {
      const searchTerm = overrideSearch !== undefined ? overrideSearch : queueSearch;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : sortBy;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : sortDir;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (statusFilter) p.set('status', statusFilter);
      if (searchTerm.trim()) p.set('search', searchTerm.trim());
      const sRes = await apiFetch<{
        data: QcSampleRow[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/qc/samples?${p.toString()}`);
      setSamples(sRes.data);
      setTotalSamples(Number(sRes.total ?? sRes.data.length));
      setPageSamples(Number(sRes.page ?? nextPage));
      setTotalPagesSamples(Number(sRes.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTableLoading(false);
    }
  };

  const loadUnmatched = async (
    nextPage = pageUnmatched,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setError('');
    setTableLoading(true);
    try {
      const searchTerm = overrideSearch !== undefined ? overrideSearch : unmatchedSearch;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : unmatchedSortBy;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : unmatchedSortDir;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (searchTerm.trim()) p.set('search', searchTerm.trim());
      const uRes = await apiFetch<{
        data: UnmatchedLabRow[];
        total?: number;
        unmatched_total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/qc/unmatched?${p.toString()}`);
      setUnmatched(uRes.data);
      setTotalUnmatched(Number(uRes.total ?? uRes.data.length));
      setUnmatchedAlertCount(Number(uRes.unmatched_total ?? uRes.total ?? uRes.data.length));
      setPageUnmatched(Number(uRes.page ?? nextPage));
      setTotalPagesUnmatched(Number(uRes.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTableLoading(false);
    }
  };

  const loadData = async () => {
    await Promise.all([
      loadSamples(1),
      loadUnmatched(1),
      apiFetch<{ data: ProductOption[] }>('/api/production/products?approved_only=true&limit=10')
        .then((pRes) => {
          setProducts(pRes.data);
          if (pRes.data.length > 0 && !form.product_id) {
            setForm((prev) => ({
              ...prev,
              product_id: pRes.data[0].mst_products_id,
              product_name: pRes.data[0].product_name,
            }));
          }
        })
        .catch(() => {}),
    ]);
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    loadSamples(1);
  }, [statusFilter]);

  const generateStandardSampleName = () => {
    const selectedProd = products.find((p) => p.mst_products_id === form.product_id);
    const prefix = selectedProd
      ? selectedProd.product_code.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6)
      : form.product_name
          .replace(/[^A-Za-z0-9]/g, '')
          .toUpperCase()
          .slice(0, 4) || 'SMP';
    const batch = (form.batch_no || 'BATCH')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    const shiftSuffix = form.shift.replace('SHIFT_', 'S');
    const generated = `${prefix}-${batch}-${shiftSuffix}`;
    setForm((prev) => ({ ...prev, sample_name: generated }));
  };

  const handleStartTest = async (s: QcSampleRow) => {
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<{ waiting_time_minutes: number }>(
        `/api/qc/samples/${s.qc_samples_id}/start-test`,
        { method: 'POST' }
      );
      setMessage(
        `Pengujian lab untuk '${s.sample_name}' dimulai (IN_PROGRESS). Buffer wait: ${res.waiting_time_minutes} mnt.`
      );
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSubmitSample = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<{ sample_name: string; sampled_at: string; priority: string }>(
        '/api/qc/samples',
        {
          method: 'POST',
          body: JSON.stringify({
            ...form,
            sample_name: form.sample_name.trim().replace(/\s+/g, ' ').toUpperCase(),
            product_id: form.product_id || null,
            volume_ml: Number(form.volume_ml),
            notes: form.notes || null,
          }),
        }
      );
      setMessage(
        `Sampel '${res.sample_name}' (${res.priority}) masuk antrean QUEUED pada ${formatDateTime(res.sampled_at)} WIB (tanpa approval).`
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
      window.dispatchEvent(new Event('balatif:refresh-approval-badge'));
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="tremor-page-title">Antrean QC & Quarantine</h1>
          <p className="tremor-page-subtitle mt-0.5">
            Pendaftaran sampel QC dan tinjauan pengecualian hasil lab
          </p>
        </div>
        {unmatchedAlertCount > 0 && (
          <button
            type="button"
            onClick={() => setTab('unmatched')}
            className="tremor-badge tremor-badge-rose py-1.5 px-3 text-xs font-semibold cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            {unmatchedAlertCount} Perlu Tinjauan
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
          Input & Antrean Sampel ({totalSamples})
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
          Quarantine & Exception Review ({unmatchedAlertCount})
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
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Sample Name (Kunci Relasi Unik Lab) *
                  </label>
                  <button
                    type="button"
                    onClick={generateStandardSampleName}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
                  >
                    <Wand2 className="w-3 h-3" /> Generate ID Baku
                  </button>
                </div>
                <input
                  required
                  value={form.sample_name}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      sample_name: e.target.value.toUpperCase().replace(/[^A-Z0-9 ._()\-\/]/g, ''),
                    })
                  }
                  placeholder="mis. 0010148281 (11.06.26) atau PCT-B261201-S1"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono uppercase focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Mendukung huruf kapital, angka, spasi, <code>.</code>, <code>( )</code>, <code>-</code>, <code>_</code>, <code>/</code> (contoh: <code>0010148281 (11.06.26)</code>).
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Produk / Obat (Master Produk) *
                </label>
                {products.length > 0 ? (
                  <div className="space-y-1.5">
                    <SearchableSelect
                      value={form.product_id}
                      options={products.map((p) => ({
                        value: p.mst_products_id,
                        label: `[${p.product_code}] ${p.product_name}`,
                        sublabel: p.dosage_form,
                      }))}
                      emptyOption={{ value: '', label: '-- Input Manual Nama Obat Lain --' }}
                      searchPlaceholder="Cari kode / nama produk..."
                      onSearch={async (q) => {
                        const res = await apiFetch<{ data: ProductOption[] }>(
                          `/api/production/products?approved_only=true&limit=10&search=${encodeURIComponent(q)}`
                        );
                        setProducts((prev) => {
                          const merged = [...prev];
                          for (const item of res.data) {
                            if (!merged.some((x) => x.mst_products_id === item.mst_products_id)) {
                              merged.push(item);
                            }
                          }
                          return merged;
                        });
                        return res.data.map((p) => ({
                          value: p.mst_products_id,
                          label: `[${p.product_code}] ${p.product_name}`,
                          sublabel: p.dosage_form,
                        }));
                      }}
                      onChange={(pid) => {
                        const found = products.find((p) => p.mst_products_id === pid);
                        setForm({
                          ...form,
                          product_id: pid,
                          product_name: found ? found.product_name : form.product_name,
                        });
                      }}
                    />
                    {!form.product_id && (
                      <input
                        required
                        value={form.product_name}
                        onChange={(e) => setForm({ ...form, product_name: e.target.value })}
                        placeholder="Nama produk / obat..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                    )}
                  </div>
                ) : (
                  <input
                    required
                    value={form.product_name}
                    onChange={(e) => setForm({ ...form, product_name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                )}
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

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Shift</label>
                  <SearchableSelect
                    value={form.shift}
                    options={[
                      { value: 'SHIFT_1', label: 'Shift 1' },
                      { value: 'SHIFT_2', label: 'Shift 2' },
                      { value: 'SHIFT_3', label: 'Shift 3' },
                    ]}
                    onChange={(val) => setForm({ ...form, shift: val as any })}
                    triggerClassName="text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Jenis Uji
                  </label>
                  <SearchableSelect
                    value={form.test_type}
                    options={[
                      { value: 'RUTIN', label: 'RUTIN' },
                      { value: 'STABILITAS', label: 'STABILITAS' },
                      { value: 'RETAIN', label: 'RETAIN' },
                    ]}
                    onChange={(val) => setForm({ ...form, test_type: val as any })}
                    triggerClassName="text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Prioritas
                  </label>
                  <SearchableSelect
                    value={form.priority}
                    options={[
                      { value: 'NORMAL', label: 'NORMAL' },
                      { value: 'URGENT', label: 'URGENT' },
                    ]}
                    onChange={(val) => setForm({ ...form, priority: val as any })}
                    triggerClassName="text-xs font-semibold"
                  />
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
              <h2 className="text-sm font-bold text-slate-800">
                Antrean Buffer Sampel QC ({samples.length})
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'ALL', label: 'Semua' },
                  { id: 'QUEUED', label: 'Menunggu Uji' },
                  { id: 'REVISION_REQUIRED', label: 'Perlu Revisi' },
                  { id: 'PENDING_APPROVAL', label: 'Menunggu Approval' },
                  { id: 'APPROVED', label: 'Approved' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setQueueStatusTab(t.id as any)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                      queueStatusTab === t.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <DataTableToolbar
              searchValue={queueSearch}
              onSearchChange={setQueueSearch}
              searchPlaceholder="Ketik Sample Name, Batch, Obat, Petugas lalu klik Cari..."
              sortBy={sortBy}
              onSortByChange={setSortBy}
              sortOptions={[
                { value: 'priority', label: 'Urut: Prioritas & Sampling' },
                { value: 'sampled_at', label: 'Urut: sampled_at' },
                { value: 'started_at', label: 'Urut: started_at' },
                { value: 'completed_at', label: 'Urut: completed_at' },
                { value: 'waiting_time_minutes', label: 'Urut: waiting_time_minutes' },
                { value: 'started_by_name', label: 'Urut: started_by' },
                { value: 'sample_name', label: 'Urut: Sample Name' },
                { value: 'batch_no', label: 'Urut: Batch No' },
              ]}
              sortDir={sortDir}
              onSortDirChange={setSortDir}
              onSubmit={() => loadSamples(1)}
              onReset={() => {
                setQueueSearch('');
                setSortBy('priority');
                setSortDir('DESC');
                setPageSamples(1);
                loadSamples(1, '', 'priority', 'DESC');
              }}
              loading={tableLoading}
              shownCount={samples.length}
              totalCount={totalSamples}
              page={pageSamples}
              totalPages={totalPagesSamples}
              onPageChange={(nextPage) => loadSamples(nextPage)}
              limit={50}
            />
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b text-slate-600 uppercase">
                    <th className="py-2.5 px-3">Sample Name</th>
                    <th className="py-2.5 px-3">Produk & Batch</th>
                    <th className="py-2.5 px-3">sampled_at</th>
                    <th className="py-2.5 px-3">started_at</th>
                    <th className="py-2.5 px-3">completed_at</th>
                    <th className="py-2.5 px-3">started_by</th>
                    <th className="py-2.5 px-3">waiting_time_minutes</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {samples
                    .filter((s) => {
                      const ap = String(s.approval_status || '').toUpperCase();
                      if (queueStatusTab === 'QUEUED') return s.status === 'QUEUED' || s.status === 'IN_PROGRESS';
                      if (queueStatusTab === 'REVISION_REQUIRED') return ap === 'REVISION_REQUIRED';
                      if (queueStatusTab === 'PENDING_APPROVAL') {
                        return ap === 'PENDING_SUPERVISOR' || ap === 'PENDING_MANAGER';
                      }
                      if (queueStatusTab === 'APPROVED') return ap === 'APPROVED';
                      return true;
                    })
                    .sort((a, b) => {
                      const aRev = String(a.approval_status || '') === 'REVISION_REQUIRED' ? 0 : 1;
                      const bRev = String(b.approval_status || '') === 'REVISION_REQUIRED' ? 0 : 1;
                      return aRev - bRev;
                    })
                    .map((s) => (
                    <tr key={s.qc_samples_id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{s.sample_name}</span>
                          {s.priority === 'URGENT' && (
                            <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-sans font-bold">
                              URGENT
                            </span>
                          )}
                        </div>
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
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="tabular-nums">{formatDateTime(s.sampled_at)}</div>
                        <div className="text-[11px] text-slate-500">{s.sampled_by_name}</div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {s.started_at ? (
                          <span className="tabular-nums text-indigo-700 font-medium">
                            {formatDateTime(s.started_at)}
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {s.completed_at ? (
                          <span className="tabular-nums text-emerald-700 font-medium">
                            {formatDateTime(s.completed_at)}
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {s.started_by_name || <span className="text-slate-400">-</span>}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums font-medium whitespace-nowrap">
                        <div>
                          {s.waiting_time_minutes !== null
                            ? `${s.waiting_time_minutes} mnt`
                            : 'Menunggu Lab'}
                        </div>
                        {s.testing_duration_minutes !== null && (
                          <div className="text-[11px] text-slate-500">
                            Uji: {s.testing_duration_minutes} mnt
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
                              s.status === 'QUEUED'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : s.status === 'IN_PROGRESS'
                                ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                : s.status === 'ANALYZED'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-blue-50 text-blue-700 border border-blue-200'
                            }`}
                          >
                            {s.status === 'QUEUED' || s.status === 'IN_PROGRESS' ? (
                              <Clock className="w-3 h-3" />
                            ) : (
                              <CheckCircle2 className="w-3 h-3" />
                            )}
                            {s.status}
                          </span>
                          {(s.status === 'QUEUED' ||
                            s.status === 'IN_PROGRESS' ||
                            s.approval_status === 'REVISION_REQUIRED') &&
                            can('LAB_RESULTS', 'create') && (
                              <button
                                type="button"
                                onClick={() => setManualSampleTarget(s)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium"
                              >
                                + Input Hasil Alat
                              </button>
                            )}
                          {s.status === 'QUEUED' && can('LAB_RESULTS', 'create') && (
                            <button
                              type="button"
                              onClick={() => handleStartTest(s)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold"
                            >
                              <Play className="w-2.5 h-2.5" />
                              Mulai Uji
                            </button>
                          )}
                        </div>
                        {s.approval_status === 'REVISION_REQUIRED' && s.rejection_note && (
                          <div className="mt-1 p-1.5 rounded bg-rose-50 border border-rose-200 text-[11px] text-rose-700">
                            <strong>Perlu Revisi:</strong> {s.rejection_note}
                          </div>
                        )}
                        {s.machine_code && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {s.machine_code} • {s.analyst_name}
                            {(s.lab_results_count ?? 0) > 1 && (
                              <span className="ml-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-semibold">
                                {s.lab_results_count} hasil
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {samples.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        Tidak ada sampel QC yang cocok dengan pencarian Anda.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-red-200 shadow-sm overflow-x-auto">
          <div className="p-4 bg-red-50 border-b border-red-200 text-xs text-red-900">
            <strong>Quarantine & Exception Review:</strong> Menampilkan hasil PDF berstatus{' '}
            <code>UNMATCHED</code>, <code>UNRECOGNIZED_TEMPLATE</code>, maupun{' '}
            <code>NEEDS_REVIEW</code>. Operator/Supervisor dapat meninjau arsip PDF dan mengajukan
            penautan manual ke <code>sample_name</code> (wajib disetujui di Approval Inbox).
          </div>
          <DataTableToolbar
            searchValue={unmatchedSearch}
            onSearchChange={setUnmatchedSearch}
            searchPlaceholder="Ketik Sample Name, Instrumen, Analis, Nama File lalu klik Cari..."
            sortBy={unmatchedSortBy}
            onSortByChange={setUnmatchedSortBy}
            sortOptions={[
              { value: 'ingested_at', label: 'Urut: Waktu Ingest' },
              { value: 'analyzed_at', label: 'Urut: Waktu Analisis' },
              { value: 'sample_name', label: 'Urut: Sample Name' },
              { value: 'machine_code', label: 'Urut: Instrumen' },
              { value: 'analyst_name', label: 'Urut: Analis Lab' },
            ]}
            sortDir={unmatchedSortDir}
            onSortDirChange={setUnmatchedSortDir}
            onSubmit={() => loadUnmatched(1)}
            onReset={() => {
              setUnmatchedSearch('');
              setUnmatchedSortBy('ingested_at');
              setUnmatchedSortDir('DESC');
              setPageUnmatched(1);
              loadUnmatched(1, '', 'ingested_at', 'DESC');
            }}
            loading={tableLoading}
            shownCount={unmatched.length}
            totalCount={totalUnmatched}
            page={pageUnmatched}
            totalPages={totalPagesUnmatched}
            onPageChange={(nextPage) => loadUnmatched(nextPage)}
            limit={50}
          />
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
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-red-700">
                        {u.sample_name || '(Sample belum terbaca)'}
                      </span>
                      {u.match_status && (
                        <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-semibold">
                          {u.match_status}
                        </span>
                      )}
                      {u.template_code && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">
                          {u.template_code}
                        </span>
                      )}
                    </div>
                    {u.mismatch_reason && (
                      <div className="mt-1 text-[11px] text-slate-600 leading-snug max-w-sm">
                        {u.mismatch_reason}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-semibold">
                      {u.machine_code || '(Mesin belum terpetakan)'}
                      {u.instrument_serial_no ? ` · SN: ${u.instrument_serial_no}` : ''}
                    </div>
                    <div className="text-slate-500">
                      {u.analyst_name || '-'} • {u.analyzed_at ? formatDateTime(u.analyzed_at) : '-'}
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
                <SearchableSelect
                  required
                  value={selectedQcId}
                  placeholder="-- Pilih Sampel QC --"
                  searchPlaceholder="Cari Sample Name / Batch..."
                  options={samples
                    .filter((s) => s.status === 'QUEUED' || s.status === 'IN_PROGRESS')
                    .map((s) => ({
                      value: s.qc_samples_id,
                      label: s.sample_name,
                      sublabel: `Batch ${s.batch_no} — ${s.product_name}`,
                    }))}
                  onSearch={async (q) => {
                    const res = await apiFetch<{ data: QcSampleRow[] }>(
                      `/api/qc/samples?limit=10&search=${encodeURIComponent(q)}`
                    );
                    return res.data
                      .filter((s) => s.status === 'QUEUED' || s.status === 'IN_PROGRESS')
                      .map((s) => ({
                        value: s.qc_samples_id,
                        label: s.sample_name,
                        sublabel: `Batch ${s.batch_no} — ${s.product_name}`,
                      }));
                  }}
                  onChange={setSelectedQcId}
                />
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
      <ManualInstrumentModal
        sample={manualSampleTarget}
        onClose={() => setManualSampleTarget(null)}
        onSuccess={(msg) => {
          setMessage(msg);
          loadSamples(1);
          window.dispatchEvent(new Event('balatif:refresh-approval-badge'));
        }}
      />
    </div>
  );
};
