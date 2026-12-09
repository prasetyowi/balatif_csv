import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileText, Gauge, Plus, XCircle } from 'lucide-react';
import { apiFetch, apiFetchBlobUrl } from '../../lib/api';
import { formatDate } from '../../lib/datetime';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { SearchableSelect } from '../../components/SearchableSelect';
import { useAuth } from '../../context/AuthContext';

interface CalibrationRow {
  lab_calibrations_id: string;
  machine_id: string;
  machine_code: string;
  machine_name: string;
  brand_model?: string;
  pic_name?: string | null;
  qualification_type: string;
  last_qualification_date: string;
  next_qualification_date: string;
  engineer_name: string;
  vendor_name: string;
  certificate_no: string;
  certificate_file_path: string | null;
  approval_status: string;
  computed_status: 'VALID' | 'DUE_SOON' | 'EXPIRED' | 'PENDING_APPROVAL' | 'REJECTED';
  days_remaining: number;
  submitted_by_id: string;
  submitted_by_name: string;
}

interface MachineOption {
  mst_machines_id: string;
  machine_code: string;
  machine_name: string;
}

export const CalibrationsPage: React.FC = () => {
  const { user, can } = useAuth();
  const [rows, setRows] = useState<CalibrationRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('next_qualification_date');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [loading, setLoading] = useState(false);
  const [machines, setMachines] = useState<MachineOption[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [certFile, setCertFile] = useState<File | null>(null);
  const [form, setForm] = useState({
    machine_id: '',
    qualification_type: 'IQ/OQ/PQ',
    last_qualification_date: '',
    next_qualification_date: '',
    engineer_name: '',
    vendor_name: '',
    certificate_no: '',
    notes: '',
  });

  const [approveModal, setApproveModal] = useState<CalibrationRow | null>(null);
  const [decision, setDecision] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [comment, setComment] = useState('');

  const loadData = async (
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
      const [calRes, machRes] = await Promise.all([
        apiFetch<{ data: CalibrationRow[]; total?: number; page?: number; total_pages?: number }>(
          `/api/calibrations?${p.toString()}`
        ),
        apiFetch<{ data: MachineOption[] }>('/api/machines?area=LAB&limit=10'),
      ]);
      setRows(calRes.data);
      setTotalRows(Number(calRes.total ?? calRes.data.length));
      setPage(Number(calRes.page ?? nextPage));
      setTotalPages(Number(calRes.total_pages ?? 1));
      setMachines(machRes.data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(1);
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => {
        if (v) fd.append(k, v);
      });
      if (certFile) fd.append('certificate', certFile);
      await apiFetch('/api/calibrations', { method: 'POST', body: fd });
      setMessage('Catatan kalibrasi diajukan dan menunggu review Supervisor.');
      setShowCreate(false);
      setCertFile(null);
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveModal) return;
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<{ approval_status: string }>(
        `/api/calibrations/${approveModal.lab_calibrations_id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, comment }),
        }
      );
      setMessage(`Status kalibrasi diperbarui menjadi ${res.approval_status}.`);
      setApproveModal(null);
      setComment('');
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const viewCertificate = async (id: string) => {
    try {
      const url = await apiFetchBlobUrl(`/api/calibrations/${id}/certificate`);
      window.open(url, '_blank');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const validCount = rows.filter((r) => r.computed_status === 'VALID').length;
  const dueSoonCount = rows.filter((r) => r.computed_status === 'DUE_SOON').length;
  const expiredCount = rows.filter((r) => r.computed_status === 'EXPIRED').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="tremor-page-title">Kalibrasi & Kualifikasi</h1>
          <p className="tremor-page-subtitle mt-0.5">
            Jadwal kualifikasi instrumen lab (IQ/OQ/PQ) dan sertifikat berlaku
          </p>
        </div>
        {can('LAB_CALIBRATIONS', 'create') && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="tremor-btn-primary"
          >
            <Plus className="w-4 h-4" />
            Tambah Kalibrasi
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="tremor-card-padded border-l-4 !border-l-blue-600">
          <div className="tremor-kpi-label">Total Kalibrasi</div>
          <div className="tremor-kpi-value mt-1">{totalRows}</div>
        </div>
        <div className="tremor-card-padded border-l-4 !border-l-emerald-600">
          <div className="tremor-kpi-label">Valid</div>
          <div className="tremor-kpi-value mt-1 text-emerald-700 dark:text-emerald-400">
            {validCount}
          </div>
        </div>
        <div className="tremor-card-padded border-l-4 !border-l-amber-500">
          <div className="tremor-kpi-label">Jatuh Tempo (H-30)</div>
          <div className="tremor-kpi-value mt-1 text-amber-700 dark:text-amber-400">
            {dueSoonCount}
          </div>
        </div>
        <div className="tremor-card-padded border-l-4 !border-l-rose-600">
          <div className="tremor-kpi-label">Kedaluwarsa</div>
          <div className="tremor-kpi-value mt-1 text-rose-700 dark:text-rose-400">
            {expiredCount}
          </div>
        </div>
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

      <div className="tremor-card overflow-x-auto">
        <DataTableToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Ketik Kode Alat, Sertifikat, Engineer, Vendor, PIC lalu klik Cari..."
          sortBy={sortBy}
          onSortByChange={setSortBy}
          sortOptions={[
            { value: 'next_qualification_date', label: 'Urut: Jatuh Tempo Kalibrasi' },
            { value: 'last_qualification_date', label: 'Urut: Tgl Kalibrasi Terakhir' },
            { value: 'machine_code', label: 'Urut: Kode Instrumen' },
            { value: 'approval_status', label: 'Urut: Status Approval' },
            { value: 'engineer_name', label: 'Urut: Engineer' },
          ]}
          sortDir={sortDir}
          onSortDirChange={setSortDir}
          onSubmit={() => loadData(1)}
          onReset={() => {
            setSearch('');
            setSortBy('next_qualification_date');
            setSortDir('ASC');
            setPage(1);
            loadData(1, '', 'next_qualification_date', 'ASC');
          }}
          loading={loading}
          shownCount={rows.length}
          totalCount={totalRows}
          page={page}
          totalPages={totalPages}
          onPageChange={(nextPage) => loadData(nextPage)}
          limit={50}
        />
        <table className="tremor-table">
          <thead>
            <tr>
              <th>Instrumen</th>
              <th>Sertifikat</th>
              <th>Jadwal</th>
              <th>Teknisi / Vendor</th>
              <th>Validitas</th>
              <th>Persetujuan</th>
              <th className="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.lab_calibrations_id} className="hover:bg-slate-50/70">
                <td className="py-3 px-4">
                  <div className="font-bold text-slate-900">{r.machine_code}</div>
                  <div className="text-slate-600">{r.machine_name}</div>
                  {r.brand_model && (
                    <div className="text-[11px] text-slate-500">{r.brand_model}</div>
                  )}
                  <div className="text-[11px] text-blue-700 mt-0.5">
                    PIC: {r.pic_name || '-'}
                  </div>
                </td>
                <td className="py-3 px-4">
                  <div className="font-semibold">{r.qualification_type}</div>
                  <div className="font-mono text-slate-600">{r.certificate_no}</div>
                </td>
                <td className="py-3 px-4 tabular-nums">
                  <div>Terakhir: {formatDate(r.last_qualification_date)}</div>
                  <div className="font-semibold">Berikutnya: {formatDate(r.next_qualification_date)}</div>
                </td>
                <td className="py-3 px-4">
                  <div>{r.engineer_name}</div>
                  <div className="text-slate-500">{r.vendor_name}</div>
                </td>
                <td className="py-3 px-4">
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold ${
                      r.computed_status === 'VALID'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : r.computed_status === 'DUE_SOON'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : r.computed_status === 'EXPIRED'
                        ? 'bg-red-50 text-red-700 border border-red-200'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {r.computed_status} ({r.days_remaining} hari)
                  </span>
                </td>
                <td className="py-3 px-4 font-semibold text-slate-700">{r.approval_status}</td>
                <td className="py-3 px-4 text-right space-x-1.5">
                  {r.certificate_file_path && (
                    <button
                      type="button"
                      onClick={() => viewCertificate(r.lab_calibrations_id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100"
                    >
                      <FileText className="w-3.5 h-3.5" /> Sertifikat
                    </button>
                  )}
                  {can('LAB_CALIBRATIONS', 'approve') &&
                    (user?.approval_level ?? 0) >= 1 &&
                    (r.submitted_by_id !== user?.mst_users_id || (user?.approval_level ?? 0) >= 2) &&
                    (['PENDING_REVIEW', 'PENDING_SPV'].includes(r.approval_status) ||
                      (['PENDING_FINAL', 'PENDING_PM'].includes(r.approval_status) &&
                        (user?.approval_level ?? 0) >= 2)) && (
                      <button
                        type="button"
                        onClick={() => {
                          setApproveModal(r);
                          setDecision('APPROVE');
                          setComment('');
                        }}
                        className="px-2.5 py-1 rounded bg-blue-700 text-white font-semibold"
                      >
                        Review / Approve
                      </button>
                    )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreate}
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-3.5 shadow-2xl"
          >
            <h2 className="text-lg font-bold text-slate-900">Input Kalibrasi Instrumen Lab</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Instrumen Lab
                </label>
                <SearchableSelect
                  required
                  value={form.machine_id}
                  placeholder="-- Pilih Instrumen --"
                  searchPlaceholder="Cari kode / nama instrumen..."
                  options={machines.map((m) => ({
                    value: m.mst_machines_id,
                    label: `${m.machine_code} — ${m.machine_name}`,
                  }))}
                  onSearch={async (q) => {
                    const res = await apiFetch<{ data: MachineOption[] }>(
                      `/api/machines?area=LAB&limit=10&search=${encodeURIComponent(q)}`
                    );
                    return res.data.map((m) => ({
                      value: m.mst_machines_id,
                      label: `${m.machine_code} — ${m.machine_name}`,
                    }));
                  }}
                  onChange={(val) => setForm({ ...form, machine_id: val })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Jenis Kualifikasi
                </label>
                <SearchableSelect
                  value={form.qualification_type}
                  options={[
                    { value: 'IQ/OQ/PQ', label: 'IQ/OQ/PQ' },
                    { value: 'KALIBRASI_BERKALA', label: 'Kalibrasi Berkala' },
                    { value: 'IQ', label: 'IQ' },
                    { value: 'OQ', label: 'OQ' },
                    { value: 'PQ', label: 'PQ' },
                  ]}
                  onChange={(val) => setForm({ ...form, qualification_type: val })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tanggal Kalibrasi
                </label>
                <input
                  type="date"
                  required
                  value={form.last_qualification_date}
                  onChange={(e) =>
                    setForm({ ...form, last_qualification_date: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Berlaku Hingga
                </label>
                <input
                  type="date"
                  required
                  value={form.next_qualification_date}
                  onChange={(e) =>
                    setForm({ ...form, next_qualification_date: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Engineer
                </label>
                <input
                  required
                  value={form.engineer_name}
                  onChange={(e) => setForm({ ...form, engineer_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vendor Kalibrasi
                </label>
                <input
                  required
                  value={form.vendor_name}
                  onChange={(e) => setForm({ ...form, vendor_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  No. Sertifikat
                </label>
                <input
                  required
                  value={form.certificate_no}
                  onChange={(e) => setForm({ ...form, certificate_no: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Upload PDF Sertifikat
                </label>
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={(e) => setCertFile(e.target.files?.[0] || null)}
                  className="w-full text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold"
              >
                Simpan & Ajukan Approval
              </button>
            </div>
          </form>
        </div>
      )}

      {approveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleApprove}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h2 className="text-base font-bold text-slate-900">
              Approval Kalibrasi {approveModal.machine_code}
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
                Catatan Approval / Penolakan *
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
                Konfirmasi Keputusan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
