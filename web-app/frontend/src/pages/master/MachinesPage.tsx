import React, { useEffect, useState } from 'react';
import { AlertTriangle, Cpu, Microscope, Plus, Cog, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { SearchableSelect } from '../../components/SearchableSelect';
import { useAuth } from '../../context/AuthContext';

interface MachineRow {
  mst_machines_id: string;
  machine_code: string;
  machine_name: string;
  area: 'LAB' | 'PRODUKSI';
  machine_category: string;
  control_mode: 'PROPRIETARY_PC' | 'HMI' | 'HMI_FULL' | 'HMI_BASIC' | 'MANUAL';
  brand_model: string;
  generation_tag: 'TUA' | 'MENENGAH' | 'BARU';
  pic_user_id: string | null;
  pic_name: string | null;
  watch_folder_path: string | null;
  hmi_connection_config: string | null;
  is_active: boolean | number;
  is_used?: boolean | number;
}

interface PicOption {
  mst_users_id: string;
  username: string;
  full_name: string;
  department: string;
  job_title: string;
}

export const MachinesPage: React.FC<{ initialArea?: 'ALL' | 'LAB' | 'PRODUKSI' }> = ({
  initialArea = 'ALL',
}) => {
  const { can } = useAuth();
  const [areaFilter, setAreaFilter] = useState<'ALL' | 'LAB' | 'PRODUKSI'>(initialArea);
  const [machines, setMachines] = useState<MachineRow[]>([]);
  const [totalMachines, setTotalMachines] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('area_code');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [loading, setLoading] = useState(false);
  const [picOptions, setPicOptions] = useState<PicOption[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [modalError, setModalError] = useState('');
  const [codeDuplicateWarning, setCodeDuplicateWarning] = useState('');
  const [editing, setEditing] = useState<MachineRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MachineRow | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState({
    machine_code: '',
    machine_name: '',
    area: 'LAB' as 'LAB' | 'PRODUKSI',
    machine_category: 'HPLC',
    control_mode: 'PROPRIETARY_PC' as 'PROPRIETARY_PC' | 'HMI' | 'HMI_FULL' | 'HMI_BASIC' | 'MANUAL',
    brand_model: '',
    generation_tag: 'BARU' as 'TUA' | 'MENENGAH' | 'BARU',
    pic_user_id: '',
    watch_folder_path: '',
    hmi_connection_config: '',
    input_profile_code: 'STANDARD_NOTES',
    is_active: true,
  });

  useEffect(() => {
    setAreaFilter(initialArea);
  }, [initialArea]);

  const loadMachines = async (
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
      if (areaFilter !== 'ALL') p.set('area', areaFilter);
      if (sTerm.trim()) p.set('search', sTerm.trim());
      const res = await apiFetch<{
        data: MachineRow[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/machines?${p.toString()}`);
      setMachines(res.data);
      setTotalMachines(Number(res.total ?? res.data.length));
      setPage(Number(res.page ?? nextPage));
      setTotalPages(Number(res.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMachines(1);
  }, [areaFilter]);

  useEffect(() => {
    apiFetch<{ data: PicOption[] }>('/api/machines/pic-options?limit=10')
      .then((res) => setPicOptions(res.data))
      .catch(() => {});
  }, []);

  const openCreate = () => {
    setEditing(null);
    setModalError('');
    setCodeDuplicateWarning('');
    setForm({
      machine_code: '',
      machine_name: '',
      area: areaFilter === 'PRODUKSI' ? 'PRODUKSI' : 'LAB',
      machine_category: areaFilter === 'PRODUKSI' ? 'TABLET_PRESS' : 'HPLC',
      control_mode: areaFilter === 'PRODUKSI' ? 'HMI' : 'PROPRIETARY_PC',
      brand_model: '',
      generation_tag: 'BARU',
      pic_user_id: '',
      watch_folder_path: '',
      hmi_connection_config: '',
      input_profile_code: 'STANDARD_NOTES',
      is_active: true,
    });
    setShowModal(true);
  };

  const openEdit = (m: MachineRow) => {
    setEditing(m);
    setModalError('');
    setCodeDuplicateWarning('');
    setForm({
      machine_code: m.machine_code,
      machine_name: m.machine_name,
      area: m.area,
      machine_category: m.machine_category,
      control_mode: m.control_mode,
      brand_model: m.brand_model,
      generation_tag: m.generation_tag,
      pic_user_id: m.pic_user_id || '',
      watch_folder_path: m.watch_folder_path || '',
      hmi_connection_config: m.hmi_connection_config || '',
      input_profile_code: (m as any).input_profile_code || 'STANDARD_NOTES',
      is_active: Boolean(m.is_active),
    });
    setShowModal(true);
  };

  useEffect(() => {
    if (!showModal) return;
    const code = form.machine_code.trim().toUpperCase();
    if (!code || code.length < 2) {
      setCodeDuplicateWarning('');
      return;
    }
    if (editing && code === editing.machine_code.trim().toUpperCase()) {
      setCodeDuplicateWarning('');
      return;
    }
    const timer = setTimeout(() => {
      const qs = new URLSearchParams({ code });
      if (editing) qs.set('exclude_id', editing.mst_machines_id);
      apiFetch<{ exists: boolean }>(`/api/machines/check-code?${qs.toString()}`)
        .then((res) => {
          setCodeDuplicateWarning(
            res.exists
              ? `Peringatan: Kode mesin '${code}' sudah ada di Master Mesin!`
              : ''
          );
        })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [form.machine_code, showModal, editing]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setModalError('');
    setMessage('');
    const normalizedCode = form.machine_code.trim().toUpperCase();
    if (codeDuplicateWarning) {
      setModalError(codeDuplicateWarning);
      return;
    }
    try {
      const payload = {
        ...form,
        machine_code: normalizedCode,
        pic_user_id: form.pic_user_id || null,
        watch_folder_path: form.watch_folder_path || null,
        hmi_connection_config: form.hmi_connection_config || null,
        input_profile_code: form.area === 'LAB' ? form.input_profile_code || 'STANDARD_NOTES' : null,
      };
      if (editing) {
        await apiFetch(`/api/machines/${editing.mst_machines_id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setMessage(`Mesin ${normalizedCode} diperbarui.`);
      } else {
        await apiFetch('/api/machines', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMessage(`Mesin ${normalizedCode} berhasil ditambahkan.`);
      }
      setShowModal(false);
      loadMachines(page);
    } catch (err) {
      setModalError((err as Error).message);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    setError('');
    setMessage('');
    try {
      await apiFetch(`/api/machines/${deleteTarget.mst_machines_id}`, {
        method: 'DELETE',
      });
      setMessage(`Alat ${deleteTarget.machine_code} berhasil dihapus.`);
      setDeleteTarget(null);
      loadMachines(page);
    } catch (err) {
      setDeleteError((err as Error).message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="tremor-page-title">Master Mesin & Instrumen</h1>
          <p className="tremor-page-subtitle mt-0.5">
            Registrasi instrumen lab, nomor seri, template PDF, dan mesin produksi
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
        <DataTableToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Ketik Kode Mesin, Nama, Brand/Model, PIC lalu klik Cari..."
          sortBy={sortBy}
          onSortByChange={setSortBy}
          sortOptions={[
            { value: 'area_code', label: 'Urut: Area & Kode' },
            { value: 'machine_code', label: 'Urut: Kode Mesin' },
            { value: 'machine_name', label: 'Urut: Nama Mesin' },
            { value: 'control_mode', label: 'Urut: Mode Kontrol' },
            { value: 'generation_tag', label: 'Urut: Generasi' },
            { value: 'pic_name', label: 'Urut: PIC Perawatan' },
          ]}
          sortDir={sortDir}
          onSortDirChange={setSortDir}
          onSubmit={() => loadMachines(1)}
          onReset={() => {
            setSearch('');
            setSortBy('area_code');
            setSortDir('ASC');
            setPage(1);
            loadMachines(1, '', 'area_code', 'ASC');
          }}
          loading={loading}
          shownCount={machines.length}
          totalCount={totalMachines}
          page={page}
          totalPages={totalPages}
          onPageChange={(nextPage) => loadMachines(nextPage)}
          limit={50}
        />
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
              <th className="py-3 px-4">Kode & Nama Mesin</th>
              <th className="py-3 px-4">Area / Kategori</th>
              <th className="py-3 px-4">Mode Kontrol</th>
              <th className="py-3 px-4">Brand / Model</th>
              <th className="py-3 px-4">Generasi</th>
              <th className="py-3 px-4">PIC Perawatan</th>
              <th className="py-3 px-4">Watch Folder / HMI Config</th>
              <th className="py-3 px-4 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {machines.map((m) => (
              <tr key={m.mst_machines_id} className="hover:bg-slate-50/70">
                <td className="py-3 px-4">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-slate-900">{m.machine_code}</span>
                    {Boolean(m.is_used) && (
                      <span
                        title="Alat sudah digunakan di transaksi lain; kode terkunci & tidak bisa dihapus"
                        className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold"
                      >
                        Terpakai
                      </span>
                    )}
                  </div>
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
                <td className="py-3 px-4 text-xs text-slate-700">{m.pic_name || '-'}</td>
                <td className="py-3 px-4 text-xs font-mono text-slate-600 max-w-xs truncate">
                  {m.watch_folder_path || m.hmi_connection_config || '-'}
                </td>
                <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                  {can('MASTER_MACHINES', 'edit') && (
                    <button
                      type="button"
                      onClick={() => openEdit(m)}
                      className="px-3 py-1 rounded border border-slate-300 hover:bg-slate-100 text-xs font-medium"
                    >
                      Edit
                    </button>
                  )}
                  {can('MASTER_MACHINES', 'delete') && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteTarget(m);
                        setDeleteError('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium"
                    >
                      <Trash2 className="w-3 h-3" />
                      Hapus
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
            {modalError && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{modalError}</span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kode Mesin (Unik)
                </label>
                <input
                  required
                  disabled={Boolean(editing?.is_used)}
                  value={form.machine_code}
                  onChange={(e) =>
                    setForm({ ...form, machine_code: e.target.value.toUpperCase() })
                  }
                  placeholder="HPLC-06"
                  className={`w-full px-3 py-2 rounded-lg border font-mono uppercase ${
                    codeDuplicateWarning
                      ? 'border-red-400 bg-red-50/40'
                      : Boolean(editing?.is_used)
                      ? 'border-slate-200 bg-slate-100 text-slate-500 cursor-not-allowed'
                      : 'border-slate-300'
                  }`}
                />
                {Boolean(editing?.is_used) && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    Kode terkunci karena alat sudah digunakan di tabel transaksi lain.
                  </p>
                )}
                {codeDuplicateWarning && (
                  <p className="text-[11px] text-red-600 font-semibold mt-1">
                    {codeDuplicateWarning}
                  </p>
                )}
              </div>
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
                <SearchableSelect
                  value={form.area}
                  options={[
                    { value: 'LAB', label: 'LAB' },
                    { value: 'PRODUKSI', label: 'PRODUKSI' },
                  ]}
                  onChange={(val) => setForm({ ...form, area: val as any })}
                />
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
                <SearchableSelect
                  value={form.control_mode}
                  options={[
                    { value: 'PROPRIETARY_PC', label: 'PROPRIETARY_PC (Lab)' },
                    { value: 'HMI_FULL', label: 'HMI_FULL (Counter/Alarm/Audit)' },
                    { value: 'HMI_BASIC', label: 'HMI_BASIC (Inverter SET HZ / Timer)' },
                    { value: 'HMI', label: 'HMI (Legacy)' },
                    { value: 'MANUAL', label: 'MANUAL (Kenop / Non-HMI)' },
                  ]}
                  onChange={(val) => setForm({ ...form, control_mode: val as any })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Generasi Alat
                </label>
                <SearchableSelect
                  value={form.generation_tag}
                  options={[
                    { value: 'TUA', label: 'TUA' },
                    { value: 'MENENGAH', label: 'MENENGAH' },
                    { value: 'BARU', label: 'BARU' },
                  ]}
                  onChange={(val) => setForm({ ...form, generation_tag: val as any })}
                />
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
                  PIC Perawatan Alat
                </label>
                <SearchableSelect
                  value={form.pic_user_id}
                  emptyOption={{ value: '', label: '-- Belum Ditentukan --' }}
                  searchPlaceholder="Cari nama / departemen PIC..."
                  options={[
                    ...(editing?.pic_user_id &&
                    editing?.pic_name &&
                    !picOptions.some((u) => u.mst_users_id === editing.pic_user_id)
                      ? [
                          {
                            value: editing.pic_user_id,
                            label: editing.pic_name,
                          },
                        ]
                      : []),
                    ...picOptions.map((u) => ({
                      value: u.mst_users_id,
                      label: u.full_name,
                      sublabel: `${u.department} — ${u.job_title}`,
                    })),
                  ]}
                  onSearch={async (q) => {
                    const res = await apiFetch<{ data: PicOption[] }>(
                      `/api/machines/pic-options?limit=10&search=${encodeURIComponent(q)}`
                    );
                    return res.data.map((u) => ({
                      value: u.mst_users_id,
                      label: u.full_name,
                      sublabel: `${u.department} — ${u.job_title}`,
                    }));
                  }}
                  onChange={(val) => setForm({ ...form, pic_user_id: val })}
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
              {form.area === 'LAB' && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Profil Form Input QC Labs
                  </label>
                  <select
                    value={form.input_profile_code}
                    onChange={(e) => setForm({ ...form, input_profile_code: e.target.value })}
                    className="tremor-input text-xs"
                  >
                    <option value="STANDARD_NOTES">STANDARD_NOTES (Default + Keterangan Perhitungan)</option>
                    <option value="PH_SEVENCOMPACT">PH_SEVENCOMPACT (SevenCompact pH Meter)</option>
                    <option value="TOC_450">TOC_450 (450TOC Analyzer)</option>
                    <option value="OHAUS_SCALE">OHAUS_SCALE (Timbangan OHAUS)</option>
                    <option value="CONDUCTIVITY">CONDUCTIVITY (Alat Conductivity)</option>
                  </select>
                </div>
              )}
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

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-600" />
              Hapus Alat {deleteTarget.machine_code}
            </h2>
            <p className="text-xs text-slate-600">
              Apakah Anda yakin ingin menghapus master alat{' '}
              <strong>
                {deleteTarget.machine_code} — {deleteTarget.machine_name}
              </strong>
              ?
            </p>
            {Boolean(deleteTarget.is_used) && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Peringatan: Alat ini terdeteksi sudah digunakan pada tabel transaksi/kalibrasi
                lain sehingga penghapusan akan ditolak oleh sistem.
              </div>
            )}
            {deleteError && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {deleteError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {deleting ? 'Menghapus...' : 'Ya, Hapus Alat'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
