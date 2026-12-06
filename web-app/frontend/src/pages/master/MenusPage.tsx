import React, { useEffect, useState } from 'react';
import { Menu as MenuIcon, Plus } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

interface MenuFlatRow {
  mst_menus_id: string;
  parent_id: string | null;
  menu_level: 1 | 2 | 3;
  menu_code: string;
  menu_name: string;
  route_path: string;
  icon_name: string | null;
  sort_order: number;
  is_active: boolean;
}

export const MenusPage: React.FC = () => {
  const { can, refreshMenus } = useAuth();
  const [flat, setFlat] = useState<MenuFlatRow[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({
    parent_id: '',
    menu_level: 2 as 1 | 2 | 3,
    menu_code: '',
    menu_name: '',
    route_path: '',
    icon_name: 'ShieldCheck',
    sort_order: 50,
  });

  const loadMenus = async () => {
    setError('');
    try {
      const res = await apiFetch<{ flat: MenuFlatRow[] }>('/api/menus');
      setFlat(res.flat);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    loadMenus();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await apiFetch('/api/menus', {
        method: 'POST',
        body: JSON.stringify({
          parent_id: form.menu_level === 1 ? null : form.parent_id,
          menu_level: form.menu_level,
          menu_code: form.menu_code,
          menu_name: form.menu_name,
          route_path: form.route_path,
          icon_name: form.icon_name || null,
          sort_order: Number(form.sort_order),
        }),
      });
      setMessage(`Menu ${form.menu_code} berhasil ditambahkan.`);
      setShowModal(false);
      await loadMenus();
      await refreshMenus();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const toggleActive = async (m: MenuFlatRow) => {
    try {
      await apiFetch(`/api/menus/${m.mst_menus_id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !m.is_active }),
      });
      await loadMenus();
      await refreshMenus();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const parentCandidates = flat.filter((m) => m.menu_level === form.menu_level - 1);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <MenuIcon className="w-5 h-5 text-blue-700" />
            Master Menu Web (Hierarki 3 Tingkat)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Struktur dinamis Menu (Level 1) → Sub Menu (Level 2) → Detail Sub Menu (Level 3) yang
            mengatur navigasi sidebar & proteksi API.
          </p>
        </div>
        {can('MASTER_MENUS', 'create') && (
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold"
          >
            <Plus className="w-4 h-4" />
            Tambah Node Menu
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
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
              <th className="py-3 px-4">Level</th>
              <th className="py-3 px-4">Kode & Nama Menu</th>
              <th className="py-3 px-4">Route Path</th>
              <th className="py-3 px-4">Urutan</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {flat.map((m) => (
              <tr key={m.mst_menus_id} className="hover:bg-slate-50/70">
                <td className="py-2.5 px-4">
                  <span
                    className={`px-2 py-0.5 text-[11px] font-bold rounded ${
                      m.menu_level === 1
                        ? 'bg-slate-900 text-white'
                        : m.menu_level === 2
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    Lv.{m.menu_level}
                  </span>
                </td>
                <td className="py-2.5 px-4">
                  <div
                    className="font-semibold text-slate-900"
                    style={{ paddingLeft: `${(m.menu_level - 1) * 20}px` }}
                  >
                    {m.menu_level > 1 && <span className="text-slate-400 mr-1.5">└─</span>}
                    {m.menu_name}
                  </div>
                  <div
                    className="text-[11px] font-mono text-slate-500"
                    style={{ paddingLeft: `${(m.menu_level - 1) * 20}px` }}
                  >
                    {m.menu_code}
                  </div>
                </td>
                <td className="py-2.5 px-4 font-mono text-xs text-slate-600">{m.route_path}</td>
                <td className="py-2.5 px-4 tabular-nums text-xs">{m.sort_order}</td>
                <td className="py-2.5 px-4">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      m.is_active
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {m.is_active ? 'Aktif' : 'Nonaktif'}
                  </span>
                </td>
                <td className="py-2.5 px-4 text-right">
                  {can('MASTER_MENUS', 'edit') && (
                    <button
                      type="button"
                      onClick={() => toggleActive(m)}
                      className="px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100 text-xs font-medium"
                    >
                      {m.is_active ? 'Nonaktifkan' : 'Aktifkan'}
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
            onSubmit={handleCreate}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-lg font-bold text-slate-900">Tambah Node Menu Web</h2>
            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tingkat Hierarki
                </label>
                <select
                  value={form.menu_level}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      menu_level: Number(e.target.value) as 1 | 2 | 3,
                      parent_id: '',
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value={1}>Level 1 — Menu Utama</option>
                  <option value={2}>Level 2 — Sub Menu</option>
                  <option value={3}>Level 3 — Detail Sub Menu</option>
                </select>
              </div>
              {form.menu_level > 1 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Induk Menu (Level {form.menu_level - 1})
                  </label>
                  <select
                    required
                    value={form.parent_id}
                    onChange={(e) => setForm({ ...form, parent_id: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  >
                    <option value="">-- Pilih Induk --</option>
                    {parentCandidates.map((p) => (
                      <option key={p.mst_menus_id} value={p.mst_menus_id}>
                        {p.menu_name} ({p.menu_code})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kode Menu (Unik)
                </label>
                <input
                  required
                  value={form.menu_code}
                  onChange={(e) => setForm({ ...form, menu_code: e.target.value })}
                  placeholder="CONTOH_SUB_MENU"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Menu
                </label>
                <input
                  required
                  value={form.menu_name}
                  onChange={(e) => setForm({ ...form, menu_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Route Path
                </label>
                <input
                  required
                  value={form.route_path}
                  onChange={(e) => setForm({ ...form, route_path: e.target.value })}
                  placeholder="/master/example"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Urutan Sort
                </label>
                <input
                  type="number"
                  value={form.sort_order}
                  onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })}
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
