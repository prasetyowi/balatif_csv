import React, { useEffect, useState } from 'react';
import { Cpu, Microscope, Plus, Cog } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

interface MachineRow {
  mst_machines_id: string;
  machine_code: string;
  machine_name: string;
  area: 'LAB' | 'PRODUKSI';
  machine_category: string;
  control_mode: 'PROPRIETARY_PC' | 'HMI' | 'MANUAL';
  brand_model: string;
  generation_tag: 'TUA' | 'MENENGAH' | 'BARU';
  pic_user_id: string | null;
  pic_name: string | null;
  watch_folder_path: string | null;
  hmi_connection_config: string | null;
  is_active: boolean | number;
}

export const MachinesPage: React.FC<{ initialArea?: 'ALL' | 'LAB' | 'PRODUKSI' }> = ({
  initialArea = 'ALL',
}) => {
  const { can } = useAuth();
  const [areaFilter, setAreaFilter] = useState<'ALL' | 'LAB' | 'PRODUKSI'>(initialArea);
  const [machines, setMachines] = useState<MachineRow[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<MachineRow | null>(null);
  const [form, setForm] = useState({
    machine_code: '',
    machine_name: '',
    area: 'LAB' as 'LAB' | 'PRODUKSI',
    machine_category: 'HPLC',
    control_mode: 'PROPRIETARY_PC' as 'PROPRIETARY_PC' | 'HMI' | 'MANUAL',
    brand_model: '',
    generation_tag: 'BARU' as 'TUA' | 'MENENGAH' | 'BARU',
    watch_folder_path: '',
    hmi_connection_config: '',
    is_active: true,
  });

  useEffect(() => {
    setAreaFilter(initialArea);
  }, [initialArea]);

  const loadMachines = async () => {
    setError('');
    try {
      const qs = areaFilter !== 'ALL' ? `?area=${areaFilter}` : '';
      const res = await apiFetch<{ data: MachineRow[] }>(`/api/machines${qs}`);
      setMachines(res.data);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    loadMachines();
  }, [areaFilter]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      machine_code: '',
      machine_name: '',
      area: areaFilter === 'PRODUKSI' ? 'PRODUKSI' : 'LAB',
      machine_category: areaFilter === 'PRODUKSI' ? 'TABLET_PRESS' : 'HPLC',
      control_mode: areaFilter === 'PRODUKSI' ? 'HMI' : 'PROPRIETARY_PC',
      brand_model: '',
      generation_tag: 'BARU',
      watch_folder_path: '',
      hmi_connection_config: '',
      is_active: true,
    });
    setShowModal(true);
  };

  const openEdit = (m: MachineRow) => {
    setEditing(m);
    setForm({
      machine_code: m.machine_code,
      machine_name: m.machine_name,
      area: m.area,
      machine_category: m.machine_category,
      control_mode: m.control_mode,
      brand_model: m.brand_model,
      generation_tag: m.generation_tag,
      watch_folder_path: m.watch_folder_path || '',
      hmi_connection_config: m.hmi_connection_config || '',
      is_active: Boolean(m.is_active),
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
        watch_folder_path: form.watch_folder_path || null,
        hmi_connection_config: form.hmi_connection_config || null,
      };
      if (editing) {
        await apiFetch(`/api/machines/${editing.mst_machines_id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setMessage(`Mesin ${editing.machine_code} diperbarui.`);
      } else {
        await apiFetch('/api/machines', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMessage(`Mesin ${form.machine_code} berhasil ditambahkan.`);
      }
      setShowModal(false);
      loadMachines();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Cpu className="w-5 h-5 text-blue-700" />
            Master Mesin & Instrumen (Lab & Produksi)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Registrasi instrumen lab (HPLC, Polarimeter, UV-Vis, Titrasi, FTIR) beserta folder
            ekspor PDF serta mesin HMI & manual produksi.
          </p>
        </div>
        {can('MASTER_MACHINES', 'create') && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Tambah Mesin / Alat
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {(['ALL', 'LAB', 'PRODUKSI'] as const).map((area) => (
          <button
            key={area}
            type="button"
            onClick={() => setAreaFilter(area)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 ${
              areaFilter === area
                ? 'bg-blue-700 text-white border-blue-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {area === 'LAB' && <Microscope className="w-3.5 h-3.5" />}
            {area === 'PRODUKSI' && <Cog className="w-3.5 h-3.5" />}
            {area === 'ALL' ? 'Semua Area' : area === 'LAB' ? 'Instrumen Lab' : 'Mesin Produksi'}
          </button>
        ))}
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
              <th className="py-3 px-4">Kode & Nama Mesin</th>
              <th className="py-3 px-4">Area / Kategori</th>
              <th className="py-3 px-4">Mode Kontrol</th>
              <th className="py-3 px-4">Brand / Model</th>
              <th className="py-3 px-4">Generasi</th>
              <th className="py-3 px-4">Watch Folder / HMI Config</th>
              <th className="py-3 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {machines.map((m) => (
              <tr key={m.mst_machines_id} className="hover:bg-slate-50/70">
                <td className="py-3 px-4">
                  <div className="font-bold text-slate-900">{m.machine_code}</div>
                  <div className="text-xs text-slate-600">{m.machine_name}</div>
                </td>
                <td className="py-3 px-4">
                  <span
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded ${
                      m.area === 'LAB'
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'bg-teal-50 text-teal-700'
                    }`}
                  >
                    {m.area} • {m.machine_category}
                  </span>
                </td>
                <td className="py-3 px-4 text-xs font-medium text-slate-700">{m.control_mode}</td>
                <td className="py-3 px-4 text-xs text-slate-700">{m.brand_model}</td>
                <td className="py-3 px-4">
                  <span
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded-full ${
                      m.generation_tag === 'TUA'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : m.generation_tag === 'MENENGAH'
                        ? 'bg-sky-50 text-sky-700 border border-sky-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}
                  >
                    {m.generation_tag}
                  </span>
                </td>
                <td className="py-3 px-4 text-xs font-mono text-slate-600 max-w-xs truncate">
                  {m.watch_folder_path || m.hmi_connection_config || '-'}
                </td>
                <td className="py-3 px-4 text-right">
                  {can('MASTER_MACHINES', 'edit') && (
                    <button
                      type="button"
                      onClick={() => openEdit(m)}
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
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <h2 className="text-lg font-bold text-slate-900">
              {editing ? `Edit Mesin ${editing.machine_code}` : 'Tambah Mesin / Instrumen Baru'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              {!editing && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Kode Mesin (Unik)
                  </label>
                  <input
                    required
                    value={form.machine_code}
                    onChange={(e) => setForm({ ...form, machine_code: e.target.value })}
                    placeholder="HPLC-06"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Mesin
                </label>
                <input
                  required
                  value={form.machine_name}
                  onChange={(e) => setForm({ ...form, machine_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Area</label>
                <select
                  value={form.area}
                  onChange={(e) => setForm({ ...form, area: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value="LAB">LAB</option>
                  <option value="PRODUKSI">PRODUKSI</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori</label>
                <input
                  required
                  value={form.machine_category}
                  onChange={(e) => setForm({ ...form, machine_category: e.target.value })}
                  placeholder="HPLC / COATING / TABLET_PRESS"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mode Kontrol
                </label>
                <select
                  value={form.control_mode}
                  onChange={(e) => setForm({ ...form, control_mode: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value="PROPRIETARY_PC">PROPRIETARY_PC</option>
                  <option value="HMI">HMI</option>
                  <option value="MANUAL">MANUAL</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Generasi Alat
                </label>
                <select
                  value={form.generation_tag}
                  onChange={(e) => setForm({ ...form, generation_tag: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value="TUA">TUA</option>
                  <option value="MENENGAH">MENENGAH</option>
                  <option value="BARU">BARU</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Brand & Model
                </label>
                <input
                  required
                  value={form.brand_model}
                  onChange={(e) => setForm({ ...form, brand_model: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Watch Folder Path (Khusus Instrumen Lab)
                </label>
                <input
                  value={form.watch_folder_path}
                  onChange={(e) => setForm({ ...form, watch_folder_path: e.target.value })}
                  placeholder="C:\LabExports\HPLC-03\Reports"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  HMI Connection Config JSON (Khusus Mesin HMI)
                </label>
                <input
                  value={form.hmi_connection_config}
                  onChange={(e) => setForm({ ...form, hmi_connection_config: e.target.value })}
                  placeholder='{"protocol":"MODBUS_TCP","host":"192.168.20.11","port":502}'
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs"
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
                className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold"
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
