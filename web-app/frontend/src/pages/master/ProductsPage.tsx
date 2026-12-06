import React, { useEffect, useState } from 'react';
import { PackageCheck, Plus } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { useAuth } from '../../context/AuthContext';

interface ProductRow {
  mst_products_id: string;
  product_code: string;
  product_name: string;
  dosage_form: string;
  std_tablet_weight_mg: number;
  deviation_tolerance_pct: number;
  punch_die_spec: string | null;
  sop_reference: string | null;
  approval_status: string;
  reviewed_by_name: string | null;
  approved_by_name: string | null;
  is_active: boolean | number;
}

export const ProductsPage: React.FC = () => {
  const { can } = useAuth();
  const [rows, setRows] = useState<ProductRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('product_code');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [form, setForm] = useState({
    product_code: '',
    product_name: '',
    dosage_form: 'TABLET',
    std_tablet_weight_mg: '500.00',
    deviation_tolerance_pct: '0.10',
    punch_die_spec: '',
    sop_reference: '',
  });

  const loadProducts = async (
    nextPage = page,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setError('');
    setLoading(true);
    try {
      const sTerm = overrideSearch !== undefined ? overrideSearch : search;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : sortBy;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : sortDir;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (sTerm.trim()) p.set('search', sTerm.trim());
      const res = await apiFetch<{
        data: ProductRow[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/production/products?${p.toString()}`);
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
    loadProducts(1);
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm({
      product_code: '',
      product_name: '',
      dosage_form: 'TABLET',
      std_tablet_weight_mg: '500.00',
      deviation_tolerance_pct: '0.10',
      punch_die_spec: '',
      sop_reference: '',
    });
    setShowModal(true);
  };

  const openEdit = (p: ProductRow) => {
    setEditing(p);
    setForm({
      product_code: p.product_code,
      product_name: p.product_name,
      dosage_form: p.dosage_form,
      std_tablet_weight_mg: String(p.std_tablet_weight_mg),
      deviation_tolerance_pct: String(p.deviation_tolerance_pct),
      punch_die_spec: p.punch_die_spec || '',
      sop_reference: p.sop_reference || '',
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const payload = {
        ...form,
        std_tablet_weight_mg: Number(form.std_tablet_weight_mg),
        deviation_tolerance_pct: Number(form.deviation_tolerance_pct),
        punch_die_spec: form.punch_die_spec || null,
        sop_reference: form.sop_reference || null,
      };
      if (editing) {
        await apiFetch(`/api/production/products/${editing.mst_products_id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setMessage(`Produk ${editing.product_code} diperbarui.`);
      } else {
        await apiFetch('/api/production/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMessage(`Produk ${form.product_code} ditambahkan.`);
      }
      setShowModal(false);
      loadProducts();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <PackageCheck className="w-5 h-5 text-blue-700" />
            Master SOP & Bobot Standar Produk
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Referensi bobot tablet standar (mg), toleransi deviasi (%), dan spesifikasi Punch &
            Die untuk kalkulasi Mass Balance produksi.
          </p>
        </div>
        {can('MASTER_PRODUCTS', 'create') && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold"
          >
            <Plus className="w-4 h-4" />
            Tambah Resep SOP
          </button>
        )}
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

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <DataTableToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Ketik Kode Produk, Nama Obat, Bentuk, Ref SOP lalu klik Cari..."
          sortBy={sortBy}
          onSortByChange={setSortBy}
          sortOptions={[
            { value: 'product_code', label: 'Urut: Kode Produk' },
            { value: 'product_name', label: 'Urut: Nama Produk' },
            { value: 'dosage_form', label: 'Urut: Bentuk Sediaan' },
            { value: 'std_tablet_weight_mg', label: 'Urut: Bobot Standar' },
            { value: 'approval_status', label: 'Urut: Status Approval' },
          ]}
          sortDir={sortDir}
          onSortDirChange={setSortDir}
          onSubmit={() => loadProducts(1)}
          onReset={() => {
            setSearch('');
            setSortBy('product_code');
            setSortDir('ASC');
            setPage(1);
            loadProducts(1, '', 'product_code', 'ASC');
          }}
          loading={loading}
          shownCount={rows.length}
          totalCount={totalRows}
          page={page}
          totalPages={totalPages}
          onPageChange={(nextPage) => loadProducts(nextPage)}
          limit={50}
        />
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
              <th className="py-3 px-4">Kode & Nama Produk</th>
              <th className="py-3 px-4">Bentuk</th>
              <th className="py-3 px-4">Bobot Standar</th>
              <th className="py-3 px-4">Toleransi</th>
              <th className="py-3 px-4">Spesifikasi Punch & Die</th>
              <th className="py-3 px-4">Ref SOP</th>
              <th className="py-3 px-4">Status Approval</th>
              <th className="py-3 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((p) => (
              <tr key={p.mst_products_id} className="hover:bg-slate-50/70">
                <td className="py-3 px-4">
                  <div className="font-bold text-slate-900">{p.product_code}</div>
                  <div className="text-xs text-slate-600">{p.product_name}</div>
                </td>
                <td className="py-3 px-4 text-xs font-medium">{p.dosage_form}</td>
                <td className="py-3 px-4 tabular-nums font-semibold">
                  {Number(p.std_tablet_weight_mg).toFixed(2)} mg
                </td>
                <td className="py-3 px-4 tabular-nums text-xs">
                  ±{Number(p.deviation_tolerance_pct).toFixed(2)}%
                </td>
                <td className="py-3 px-4 text-xs text-slate-700">{p.punch_die_spec || '-'}</td>
                <td className="py-3 px-4 font-mono text-xs text-slate-600">
                  {p.sop_reference || '-'}
                </td>
                <td className="py-3 px-4 text-xs">
                  <span
                    className={`px-2 py-0.5 rounded-full font-semibold ${
                      p.approval_status === 'APPROVED'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : p.approval_status === 'REJECTED'
                        ? 'bg-red-50 text-red-700 border border-red-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {p.approval_status || 'APPROVED'}
                  </span>
                </td>
                <td className="py-3 px-4 text-right">
                  {can('MASTER_PRODUCTS', 'edit') && (
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="px-3 py-1 rounded border border-slate-300 hover:bg-slate-100 text-xs font-medium"
                    >
                      Edit
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-lg font-bold text-slate-900">
              {editing ? `Edit SOP ${editing.product_code}` : 'Tambah Master Produk SOP'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              {!editing && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kode Produk
                  </label>
                  <input
                    required
                    value={form.product_code}
                    onChange={(e) => setForm({ ...form, product_code: e.target.value })}
                    placeholder="PRD-VITC500"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Produk
                </label>
                <input
                  required
                  value={form.product_name}
                  onChange={(e) => setForm({ ...form, product_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bobot Standar (mg)
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={form.std_tablet_weight_mg}
                  onChange={(e) => setForm({ ...form, std_tablet_weight_mg: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Toleransi Deviasi (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={form.deviation_tolerance_pct}
                  onChange={(e) => setForm({ ...form, deviation_tolerance_pct: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Spesifikasi Punch & Die
                </label>
                <input
                  value={form.punch_die_spec}
                  onChange={(e) => setForm({ ...form, punch_die_spec: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Referensi SOP
                </label>
                <input
                  value={form.sop_reference}
                  onChange={(e) => setForm({ ...form, sop_reference: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
