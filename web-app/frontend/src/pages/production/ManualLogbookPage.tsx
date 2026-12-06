import React, { useEffect, useState } from 'react';
import { Tablet, Thermometer } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatDateTime } from '../../lib/datetime';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { SearchableSelect } from '../../components/SearchableSelect';
import { useAuth } from '../../context/AuthContext';

export const ManualLogbookPage: React.FC = () => {
  const { user, can } = useAuth();
  const [machines, setMachines] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [totalLogs, setTotalLogs] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('recorded_at');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [tableLoading, setTableLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [form, setForm] = useState({
    batch_no: '',
    product_id: '',
    machine_id: '',
    shift: 'SHIFT_1',
    inlet_temp_c: '',
    outlet_temp_c: '',
    rpm: '',
    spray_pressure_bar: '',
    notes: '',
  });

  const loadLogs = async (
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
      p.set('control_mode', 'MANUAL');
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
      setLogs(bRes.data);
      setTotalLogs(Number(bRes.total ?? bRes.data.length));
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
      loadLogs(1),
      apiFetch<{ data: any[] }>('/api/machines?area=PRODUKSI&control_mode=MANUAL&limit=10')
        .then((mRes) => {
          setMachines(mRes.data);
          if (!form.machine_id && mRes.data[0]) {
            setForm((prev) => ({ ...prev, machine_id: String(mRes.data[0].mst_machines_id) }));
          }
        })
        .catch(() => {}),
      apiFetch<{ data: any[] }>('/api/production/products?limit=10')
        .then((pRes) => {
          setProducts(pRes.data);
          if (!form.product_id && pRes.data[0]) {
            setForm((prev) => ({ ...prev, product_id: String(pRes.data[0].mst_products_id) }));
          }
        })
        .catch(() => {}),
    ]);
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await apiFetch('/api/production/manual-logbook', {
        method: 'POST',
        body: JSON.stringify({
          batch_no: form.batch_no,
          product_id: form.product_id,
          machine_id: form.machine_id,
          shift: form.shift,
          inlet_temp_c: form.inlet_temp_c ? Number(form.inlet_temp_c) : null,
          outlet_temp_c: form.outlet_temp_c ? Number(form.outlet_temp_c) : null,
          rpm: form.rpm ? Number(form.rpm) : null,
          manual_params_json: form.spray_pressure_bar
            ? { spray_pressure_bar: Number(form.spray_pressure_bar) }
            : null,
          investigation_notes: form.notes || null,
        }),
      });
      setMessage(`Logbook mesin manual Batch ${form.batch_no.toUpperCase()} tersimpan.`);
      setForm((prev) => ({ ...prev, batch_no: '', inlet_temp_c: '', outlet_temp_c: '', rpm: '', notes: '' }));
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
          <Tablet className="w-5 h-5 text-blue-700" />
          Digital Logbook Mesin Manual (Ramah Tablet Lantai Produksi)
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Pencatatan parameter mesin non-HMI (Coating Film kenop RPM manual, FBD, Pencampuran,
          Cetak Manual).
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {can('PROD_MANUAL_LOGBOOK', 'create') && (
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Thermometer className="w-4 h-4 text-blue-700" />
                Catat Parameter Mesin Manual
              </h2>
              <span className="text-xs text-slate-500">Op: {user?.username}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  No. Batch *
                </label>
                <input
                  required
                  value={form.batch_no}
                  onChange={(e) => setForm({ ...form, batch_no: e.target.value })}
                  placeholder="B261205"
                  className="w-full px-3.5 py-3 rounded-xl border border-slate-300 text-base uppercase"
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
                  triggerClassName="py-3 rounded-xl text-base"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mesin Manual *
              </label>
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
                    `/api/machines?area=PRODUKSI&control_mode=MANUAL&limit=10&search=${encodeURIComponent(q)}`
                  );
                  return res.data.map((m) => ({
                    value: m.mst_machines_id,
                    label: `${m.machine_code} — ${m.machine_name}`,
                    sublabel: m.brand_model,
                  }));
                }}
                onChange={(val) => setForm({ ...form, machine_id: val })}
                triggerClassName="py-3 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Produk *</label>
              <SearchableSelect
                required
                value={form.product_id}
                searchPlaceholder="Cari kode / nama produk..."
                options={products.map((p) => ({
                  value: p.mst_products_id,
                  label: `${p.product_code} — ${p.product_name}`,
                  sublabel: p.dosage_form,
                }))}
                onSearch={async (q) => {
                  const res = await apiFetch<{ data: any[] }>(
                    `/api/production/products?limit=10&search=${encodeURIComponent(q)}`
                  );
                  return res.data.map((p) => ({
                    value: p.mst_products_id,
                    label: `${p.product_code} — ${p.product_name}`,
                    sublabel: p.dosage_form,
                  }));
                }}
                onChange={(val) => setForm({ ...form, product_id: val })}
                triggerClassName="py-3 rounded-xl text-sm"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Inlet (°C)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={form.inlet_temp_c}
                  onChange={(e) => setForm({ ...form, inlet_temp_c: e.target.value })}
                  placeholder="62.5"
                  className="w-full px-3 py-3 rounded-xl border border-slate-300 text-base tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Outlet (°C)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={form.outlet_temp_c}
                  onChange={(e) => setForm({ ...form, outlet_temp_c: e.target.value })}
                  placeholder="44.0"
                  className="w-full px-3 py-3 rounded-xl border border-slate-300 text-base tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">RPM</label>
                <input
                  type="number"
                  step="0.01"
                  value={form.rpm}
                  onChange={(e) => setForm({ ...form, rpm: e.target.value })}
                  placeholder="12.0"
                  className="w-full px-3 py-3 rounded-xl border border-slate-300 text-base tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tekanan Spray / Catatan Tambahan
              </label>
              <input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="mis. Kenop RPM stabil di posisi 12, drum bersih"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>

            <button
              type="submit"
              className="w-full py-3.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-base font-bold shadow"
            >
              Simpan Logbook Digital
            </button>
          </form>
        )}

        <div
          className={`bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto ${
            can('PROD_MANUAL_LOGBOOK', 'create') ? 'lg:col-span-7' : 'lg:col-span-12'
          }`}
        >
          <div className="p-4 border-b border-slate-200 font-bold text-sm text-slate-800">
            Riwayat Logbook Mesin Manual ({totalLogs})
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
              { value: 'operator_name', label: 'Urut: Operator' },
            ]}
            sortDir={sortDir}
            onSortDirChange={setSortDir}
            onSubmit={() => loadLogs(1)}
            onReset={() => {
              setSearch('');
              setSortBy('recorded_at');
              setSortDir('DESC');
              setPage(1);
              loadLogs(1, '', 'recorded_at', 'DESC');
            }}
            loading={tableLoading}
            shownCount={logs.length}
            totalCount={totalLogs}
            page={page}
            totalPages={totalPages}
            onPageChange={(nextPage) => loadLogs(nextPage)}
            limit={50}
          />
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b text-slate-600 uppercase">
                <th className="py-2.5 px-3">Waktu (WIB)</th>
                <th className="py-2.5 px-3">Batch & Produk</th>
                <th className="py-2.5 px-3">Mesin</th>
                <th className="py-2.5 px-3">Inlet / Outlet / RPM</th>
                <th className="py-2.5 px-3">Operator</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.prod_batches_id}>
                  <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                    {formatDateTime(l.recorded_at)}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-bold">{l.batch_no}</div>
                    <div className="text-slate-500">{l.product_name}</div>
                  </td>
                  <td className="py-2.5 px-3 font-semibold">{l.machine_code}</td>
                  <td className="py-2.5 px-3 tabular-nums">
                    {l.inlet_temp_c ?? '-'}°C / {l.outlet_temp_c ?? '-'}°C / {l.rpm ?? '-'} RPM
                  </td>
                  <td className="py-2.5 px-3">{l.operator_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
