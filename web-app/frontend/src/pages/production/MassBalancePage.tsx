import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Scale, XCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import {
  enqueuePendingSync,
  generateClientUuid,
  getCachedProductionBundle,
} from '../../lib/offlineDb';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { ProductionStatusBar } from '../../components/ProductionStatusBar';
import { SearchableSelect } from '../../components/SearchableSelect';
import { useAuth } from '../../context/AuthContext';

export const MassBalancePage: React.FC = () => {
  const { user, can } = useAuth();
  const [products, setProducts] = useState<any[]>([]);
  const [machines, setMachines] = useState<any[]>([]);
  const [batches, setBatches] = useState<any[]>([]);
  const [totalBatches, setTotalBatches] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('recorded_at');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [tableLoading, setTableLoading] = useState(false);
  const [hmiAlarms, setHmiAlarms] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [form, setForm] = useState({
    batch_no: '',
    product_id: '',
    machine_id: '',
    shift: 'SHIFT_1',
    raw_material_kg: '10.000',
    good_tablets: '19800',
    reject_weight_g: '100.000',
    investigation_note: '',
    linked_hmi_alarm_id: '',
  });

  const [approveModal, setApproveModal] = useState<any | null>(null);
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [comment, setComment] = useState('');

  const loadBatches = async (
    nextPage = page,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setError('');
    setTableLoading(true);
    try {
      const sTerm = overrideSearch !== undefined ? overrideSearch : search;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : sortBy;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : sortDir;
      const p = new URLSearchParams();
      p.set('has_mass_balance', 'true');
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (sTerm.trim()) p.set('search', sTerm.trim());
      const bRes = await apiFetch<{
        data: any[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/production/batches?${p.toString()}`);
      setBatches(bRes.data);
      setTotalBatches(Number(bRes.total ?? bRes.data.length));
      setPage(Number(bRes.page ?? nextPage));
      setTotalPages(Number(bRes.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTableLoading(false);
    }
  };

  const loadData = async () => {
    setError('');
    await Promise.all([
      loadBatches(1),
      apiFetch<{ data: any[] }>('/api/production/products?approved_only=true&limit=20')
        .then((pRes) => {
          setProducts(pRes.data);
          if (!form.product_id && pRes.data[0]) {
            setForm((prev) => ({ ...prev, product_id: String(pRes.data[0].mst_products_id) }));
          }
        })
        .catch(async () => {
          const cached = await getCachedProductionBundle();
          if (cached?.products?.length) {
            setProducts(cached.products);
            if (!form.product_id) {
              setForm((prev) => ({ ...prev, product_id: String(cached.products[0].mst_products_id) }));
            }
          }
        }),
      apiFetch<{ data: any[] }>('/api/machines?area=PRODUKSI&limit=20')
        .then((mRes) => {
          setMachines(mRes.data);
          if (!form.machine_id && mRes.data[0]) {
            setForm((prev) => ({ ...prev, machine_id: String(mRes.data[0].mst_machines_id) }));
          }
        })
        .catch(async () => {
          const cached = await getCachedProductionBundle();
          if (cached?.machines?.length) {
            setMachines(cached.machines);
            if (!form.machine_id) {
              setForm((prev) => ({ ...prev, machine_id: String(cached.machines[0].mst_machines_id) }));
            }
          }
        }),
      apiFetch<{ data: any[] }>('/api/production/hmi-alarms')
        .then((aRes) => setHmiAlarms(aRes.data))
        .catch(() => {}),
    ]);
  };

  useEffect(() => {
    loadData();
  }, []);

  const selectedProduct = products.find((p) => String(p.mst_products_id) === form.product_id);
  const preview = useMemo(() => {
    const stdMg = Number(selectedProduct?.std_tablet_weight_mg || 0);
    const rawKg = Number(form.raw_material_kg || 0);
    const good = Math.round(Number(form.good_tablets || 0));
    const rejG = Number(form.reject_weight_g || 0);
    if (stdMg <= 0) return { target: 0, rejectCalc: 0, variance: 0 };
    const target = Math.round((rawKg * 1_000_000) / stdMg);
    const rejectCalc = Math.round((rejG * 1_000) / stdMg);
    const variance = target - (good + rejectCalc);
    return { target, rejectCalc, variance };
  }, [selectedProduct, form.raw_material_kg, form.good_tablets, form.reject_weight_g]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const clientUuid = generateClientUuid();
    const payload = {
      client_uuid: clientUuid,
      batch_no: form.batch_no,
      product_id: form.product_id,
      machine_id: form.machine_id,
      shift: form.shift,
      raw_material_kg: Number(form.raw_material_kg),
      good_tablets: Number(form.good_tablets),
      reject_weight_g: Number(form.reject_weight_g),
      investigation_note: form.investigation_note || null,
      linked_hmi_alarm_id: form.linked_hmi_alarm_id || null,
      offline_recorded_at: !navigator.onLine ? new Date().toISOString() : null,
    };

    if (!navigator.onLine) {
      await enqueuePendingSync('MASS_BALANCE', '/api/production/mass-balance', payload, clientUuid);
      setMessage(
        `Mode Offline: Mass Balance Batch ${form.batch_no.toUpperCase()} disimpan ke IndexedDB (antrean PENDING_SYNC).`
      );
      setForm((prev) => ({ ...prev, batch_no: '', investigation_note: '', linked_hmi_alarm_id: '' }));
      return;
    }

    try {
      const res = await apiFetch<any>('/api/production/mass-balance', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMessage(
        `Batch ${res.batch_no} dicatat: Target=${res.target_tablets}, Variance=${res.variance_tablets} (${res.approval_status}).`
      );
      setForm((prev) => ({
        ...prev,
        batch_no: '',
        investigation_note: '',
        linked_hmi_alarm_id: '',
      }));
      loadData();
    } catch (err) {
      if (!navigator.onLine || (err instanceof TypeError && /fetch|network/i.test(err.message))) {
        await enqueuePendingSync(
          'MASS_BALANCE',
          '/api/production/mass-balance',
          payload,
          clientUuid,
          { actor_username: user?.username || 'operator' }
        );
        setMessage(
          `Jaringan terputus: Mass Balance Batch ${form.batch_no.toUpperCase()} diamankan ke IndexedDB (PENDING_SYNC).`
        );
        return;
      }
      setError((err as Error).message);
    }
  };

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveModal) return;
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<any>(
        `/api/production/mass-balance/${approveModal.prod_batches_id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, decision_note: comment }),
        }
      );
      setMessage(`Batch ${approveModal.batch_no} diperbarui ke status ${res.approval_status}.`);
      setApproveModal(null);
      setComment('');
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <ProductionStatusBar />
      <div>
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
          <Scale className="w-5 h-5 text-blue-700" />
          Kalkulasi & Rekonsiliasi Mass Balance (Zero Unaccounted Variance)
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Normal (Variance = 0): 1 tingkat Supervisor. Anomali (Variance != 0): wajib investigasi +
          pilihan bukti Alarm History HMI & approval 2 tingkat (Supervisor → Plant Manager).
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {can('PROD_MASS_BALANCE', 'create') && (
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3.5"
          >
            <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
              Kalkulator Mass Balance Batch
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  No. Batch *
                </label>
                <input
                  required
                  value={form.batch_no}
                  onChange={(e) => setForm({ ...form, batch_no: e.target.value })}
                  placeholder="B261205A"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Shift</label>
                <SearchableSelect
                  value={form.shift}
                  options={[
                    { value: 'SHIFT_1', label: 'Shift 1' },
                    { value: 'SHIFT_2', label: 'Shift 2' },
                    { value: 'SHIFT_3', label: 'Shift 3' },
                  ]}
                  onChange={(val) => setForm({ ...form, shift: val })}
                  triggerClassName="py-2.5 rounded-xl text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Produk SOP Ter-Approve (Bobot Standar) *
              </label>
              <SearchableSelect
                required
                value={form.product_id}
                searchPlaceholder="Cari nama / kode produk..."
                options={products.map((p) => ({
                  value: p.mst_products_id,
                  label: `${p.product_name} (${Number(p.std_tablet_weight_mg).toFixed(2)} mg)`,
                  sublabel: p.product_code,
                }))}
                onSearch={async (q) => {
                  const res = await apiFetch<{ data: any[] }>(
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
                    label: `${p.product_name} (${Number(p.std_tablet_weight_mg).toFixed(2)} mg)`,
                    sublabel: p.product_code,
                  }));
                }}
                onChange={(val) => setForm({ ...form, product_id: val })}
                triggerClassName="py-2.5 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mesin *</label>
              <SearchableSelect
                required
                value={form.machine_id}
                searchPlaceholder="Cari kode / nama mesin..."
                options={machines.map((m) => ({
                  value: m.mst_machines_id,
                  label: `${m.machine_code} — ${m.machine_name}`,
                  sublabel: m.brand_model,
                }))}
                onSearch={async (q) => {
                  const res = await apiFetch<{ data: any[] }>(
                    `/api/machines?area=PRODUKSI&limit=10&search=${encodeURIComponent(q)}`
                  );
                  return res.data.map((m) => ({
                    value: m.mst_machines_id,
                    label: `${m.machine_code} — ${m.machine_name}`,
                    sublabel: m.brand_model,
                  }));
                }}
                onChange={(val) => setForm({ ...form, machine_id: val })}
                triggerClassName="py-2.5 rounded-xl text-sm"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bahan Baku (kg)
                </label>
                <input
                  type="number"
                  step="0.001"
                  required
                  value={form.raw_material_kg}
                  onChange={(e) => setForm({ ...form, raw_material_kg: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tablet Baik
                </label>
                <input
                  type="number"
                  required
                  value={form.good_tablets}
                  onChange={(e) => setForm({ ...form, good_tablets: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Berat Reject (g)
                </label>
                <input
                  type="number"
                  step="0.001"
                  required
                  value={form.reject_weight_g}
                  onChange={(e) => setForm({ ...form, reject_weight_g: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm tabular-nums"
                />
              </div>
            </div>

            <div
              className={`p-3.5 rounded-xl border text-xs space-y-1 ${
                preview.variance === 0
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}
            >
              <div className="flex justify-between">
                <span>Target Teoritis:</span>
                <strong className="tabular-nums">{preview.target.toLocaleString()} tablet</strong>
              </div>
              <div className="flex justify-between">
                <span>Konversi Reject (timbang):</span>
                <strong className="tabular-nums">{preview.rejectCalc.toLocaleString()} tablet</strong>
              </div>
              <div className="flex justify-between pt-1 border-t border-current/15 text-sm">
                <span>Variance (Selisih):</span>
                <strong className="tabular-nums">{preview.variance.toLocaleString()} tablet</strong>
              </div>
            </div>

            {preview.variance !== 0 && (
              <div className="space-y-3 p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                <div>
                  <label className="block text-xs font-bold text-amber-900 mb-1 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    Catatan Investigasi Anomali (Wajib) *
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={form.investigation_note}
                    onChange={(e) => setForm({ ...form, investigation_note: e.target.value })}
                    placeholder="Jelaskan penyebab selisih tablet..."
                    className="w-full px-3 py-2 rounded-xl border border-amber-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-amber-900 mb-1">
                    Kaitkan Bukti Alarm History HMI (Opsional)
                  </label>
                  <SearchableSelect
                    value={form.linked_hmi_alarm_id}
                    emptyOption={{ value: '', label: '-- Tidak ada / pilih log alarm HMI --' }}
                    searchPlaceholder="Cari batch, mesin, kode alarm..."
                    options={hmiAlarms.map((a) => ({
                      value: a.prod_hmi_logs_id,
                      label: `[${a.batch_no}] ${a.machine_code} • ${a.event_code || 'ALARM'}`,
                      sublabel: a.description,
                    }))}
                    onChange={(val) => setForm({ ...form, linked_hmi_alarm_id: val })}
                    triggerClassName="border-amber-300 text-xs"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold shadow"
            >
              Simpan & Kirim Approval Mass Balance
            </button>
          </form>
        )}

        <div
          className={`bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto ${
            can('PROD_MASS_BALANCE', 'create') ? 'lg:col-span-7' : 'lg:col-span-12'
          }`}
        >
          <div className="p-4 border-b border-slate-200 font-bold text-sm text-slate-800">
            Daftar Mass Balance & Status Approval ({totalBatches})
          </div>
          <DataTableToolbar
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Ketik Batch No, Produk, Mesin, Operator lalu klik Cari..."
            sortBy={sortBy}
            onSortByChange={setSortBy}
            sortOptions={[
              { value: 'recorded_at', label: 'Urut: Waktu Catat' },
              { value: 'batch_no', label: 'Urut: Batch No' },
              { value: 'product_name', label: 'Urut: Produk' },
              { value: 'machine_code', label: 'Urut: Mesin' },
              { value: 'variance_tablets', label: 'Urut: Variance' },
              { value: 'approval_status', label: 'Urut: Status Approval' },
            ]}
            sortDir={sortDir}
            onSortDirChange={setSortDir}
            onSubmit={() => loadBatches(1)}
            onReset={() => {
              setSearch('');
              setSortBy('recorded_at');
              setSortDir('DESC');
              setPage(1);
              loadBatches(1, '', 'recorded_at', 'DESC');
            }}
            loading={tableLoading}
            shownCount={batches.length}
            totalCount={totalBatches}
            page={page}
            totalPages={totalPages}
            onPageChange={(nextPage) => loadBatches(nextPage)}
            limit={50}
          />
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b text-slate-600 uppercase">
                <th className="py-2.5 px-3">Batch & Mesin</th>
                <th className="py-2.5 px-3">Target / Baik / Reject</th>
                <th className="py-2.5 px-3">Variance</th>
                <th className="py-2.5 px-3">Status & Bukti</th>
                <th className="py-2.5 px-3 text-right">Approval</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.map((b) => {
                  const canApproveRow =
                    can('PROD_MASS_BALANCE', 'approve') &&
                    (user?.approval_level ?? 0) >= 1 &&
                    b.submitted_by_id !== user?.mst_users_id &&
                    ((['PENDING_SPV', 'ANOMALY_PENDING_APPROVAL'].includes(b.approval_status) &&
                      (user?.approval_level ?? 0) >= 1) ||
                      (['PENDING_PM', 'PENDING_FINAL_APPROVAL'].includes(b.approval_status) &&
                        (user?.approval_level ?? 0) >= 2));

                  return (
                    <tr key={b.prod_batches_id}>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900">{b.batch_no}</div>
                        <div className="text-slate-500">
                          {b.machine_code} • {b.product_name}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <div>Target: {Number(b.target_tablets).toLocaleString()}</div>
                        <div>
                          Baik: {Number(b.good_tablets).toLocaleString()} | Rej:{' '}
                          {Number(b.reject_tablets_calc).toLocaleString()}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums font-bold">
                        <span
                          className={
                            Number(b.variance_tablets) === 0 ? 'text-emerald-700' : 'text-red-700'
                          }
                        >
                          {b.variance_tablets}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full font-semibold ${
                            b.approval_status === 'BALANCED' || b.approval_status === 'APPROVED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : b.approval_status === 'REJECTED'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {b.approval_status}
                        </span>
                        {(b.investigation_note || b.investigation_notes) && (
                          <div className="text-[11px] text-slate-500 mt-0.5 max-w-xs truncate">
                            {b.investigation_note || b.investigation_notes}
                          </div>
                        )}
                        {b.linked_alarm_code && (
                          <div className="text-[11px] text-red-700">
                            Alarm: [{b.linked_alarm_code}] {b.linked_alarm_desc}
                          </div>
                        )}
                        {b.reviewed_by_name && (
                          <div className="text-[10px] text-slate-500">
                            Spv: {b.reviewed_by_name}
                          </div>
                        )}
                        {b.approved_by_name && (
                          <div className="text-[10px] text-emerald-700">
                            Final: {b.approved_by_name}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {canApproveRow && (
                          <button
                            type="button"
                            onClick={() => {
                              setApproveModal(b);
                              setDecision('APPROVE');
                              setComment('');
                            }}
                            className="px-2.5 py-1 rounded bg-blue-700 text-white font-semibold"
                          >
                            Review
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>

      {approveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleApprove}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-slate-900">
              Approval Mass Balance — {approveModal.batch_no}
            </h2>
            <div className="p-3 rounded-lg bg-amber-50 text-xs text-amber-900">
              <div>
                Variance: <strong>{approveModal.variance_tablets} tablet</strong>
              </div>
              <div className="mt-1">
                Catatan Operator:{' '}
                {approveModal.investigation_note || approveModal.investigation_notes || '-'}
              </div>
            </div>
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
                <CheckCircle2 className="w-4 h-4" /> Setujui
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
                <XCircle className="w-4 h-4" /> Tolak
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Persetujuan / Penolakan (decision_note) *
              </label>
              <textarea
                required
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApproveModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold"
              >
                Simpan Keputusan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
