import React, { useEffect, useState } from 'react';
import { GitMerge, Plus, Shield, UserCheck, Users } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatDateTime } from '../../lib/datetime';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { PasswordInput } from '../../components/PasswordInput';
import { SearchableSelect } from '../../components/SearchableSelect';
import { useAuth } from '../../context/AuthContext';
import { RoleRecord } from '../../types';

interface UserRow {
  mst_users_id: string;
  username: string;
  full_name: string;
  email: string;
  role_id: string;
  role_code: string;
  role_name: string;
  department: 'QC' | 'LAB' | 'PRODUKSI' | 'QA' | 'IT';
  job_title: string;
  security_level: 1 | 2 | 3;
  approval_level: 0 | 1 | 2;
  supervisor_id: string | null;
  supervisor_name: string | null;
  is_active: boolean | number;
  must_change_password?: boolean | number;
  password_changed_at?: string | null;
}

export const UsersPage: React.FC<{ initialTab?: 'list' | 'approvals' }> = ({
  initialTab = 'list',
}) => {
  const { can } = useAuth();
  const [tab, setTab] = useState<'list' | 'approvals'>(initialTab);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [totalUsers, setTotalUsers] = useState(0);
  const [pageUsers, setPageUsers] = useState(1);
  const [totalPagesUsers, setTotalPagesUsers] = useState(1);
  const [searchUsers, setSearchUsers] = useState('');
  const [sortByUsers, setSortByUsers] = useState('created_at');
  const [sortDirUsers, setSortDirUsers] = useState<'ASC' | 'DESC'>('ASC');
  const [loadingUsers, setLoadingUsers] = useState(false);

  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [approvalsData, setApprovalsData] = useState<any>(null);
  const [pageHistory, setPageHistory] = useState(1);
  const [searchHistory, setSearchHistory] = useState('');
  const [sortByHistory, setSortByHistory] = useState('decided_at');
  const [sortDirHistory, setSortDirHistory] = useState<'ASC' | 'DESC'>('DESC');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetReason, setResetReason] = useState('');

  const [form, setForm] = useState({
    username: '',
    full_name: '',
    email: '',
    password: '',
    role_id: '',
    department: 'QC' as 'QC' | 'LAB' | 'PRODUKSI' | 'QA' | 'IT',
    job_title: '',
    security_level: 1 as 1 | 2 | 3,
    approval_level: 0 as 0 | 1 | 2,
    supervisor_id: '',
    is_active: true,
    reason_for_change: '',
  });

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadUsers = async (
    nextPage = pageUsers,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    setError('');
    setLoadingUsers(true);
    try {
      const sTerm = overrideSearch !== undefined ? overrideSearch : searchUsers;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : sortByUsers;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : sortDirUsers;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (sTerm.trim()) p.set('search', sTerm.trim());
      const uRes = await apiFetch<{
        data: UserRow[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/users?${p.toString()}`);
      setUsers(uRes.data);
      setTotalUsers(Number(uRes.total ?? uRes.data.length));
      setPageUsers(Number(uRes.page ?? nextPage));
      setTotalPagesUsers(Number(uRes.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingUsers(false);
    }
  };

  const loadApprovalsOverview = async (
    nextPage = pageHistory,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    if (!can('MASTER_USERS_APPROVAL', 'view')) return;
    setLoadingHistory(true);
    try {
      const sTerm = overrideSearch !== undefined ? overrideSearch : searchHistory;
      const sBy = overrideSortBy !== undefined ? overrideSortBy : sortByHistory;
      const sDir = overrideSortDir !== undefined ? overrideSortDir : sortDirHistory;
      const p = new URLSearchParams();
      p.set('limit', '50');
      p.set('page', String(nextPage));
      p.set('sort_by', sBy);
      p.set('sort_dir', sDir);
      if (sTerm.trim()) p.set('search', sTerm.trim());
      const aRes = await apiFetch<any>(`/api/users/approvals/overview?${p.toString()}`);
      setApprovalsData(aRes);
      setPageHistory(Number(aRes.history_page ?? nextPage));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingHistory(false);
    }
  };

  const loadData = async () => {
    setError('');
    await Promise.all([
      loadUsers(1),
      apiFetch<{ data: RoleRecord[] }>('/api/users/roles')
        .then((rRes) => setRoles(rRes.data))
        .catch((err) => setError((err as Error).message)),
      loadApprovalsOverview(1),
    ]);
  };

  useEffect(() => {
    loadData();
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm({
      username: '',
      full_name: '',
      email: '',
      password: '',
      role_id: roles[0]?.mst_roles_id || '',
      department: 'QC',
      job_title: '',
      security_level: 1,
      approval_level: 0,
      supervisor_id: '',
      is_active: true,
      reason_for_change: '',
    });
    setShowModal(true);
  };

  const openEdit = (u: UserRow) => {
    setEditing(u);
    setForm({
      username: u.username,
      full_name: u.full_name,
      email: u.email,
      password: '',
      role_id: u.role_id,
      department: u.department,
      job_title: u.job_title,
      security_level: u.security_level,
      approval_level: u.approval_level,
      supervisor_id: u.supervisor_id ?? '',
      is_active: Boolean(u.is_active),
      reason_for_change: '',
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const payload: any = {
        full_name: form.full_name,
        email: form.email,
        role_id: form.role_id,
        department: form.department,
        job_title: form.job_title,
        security_level: Number(form.security_level),
        approval_level: Number(form.approval_level),
        supervisor_id: form.supervisor_id ? form.supervisor_id : null,
        is_active: form.is_active,
      };
      if (form.password) payload.password = form.password;

      if (editing) {
        payload.reason_for_change = form.reason_for_change;
        await apiFetch(`/api/users/${editing.mst_users_id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setMessage(`Akun personal ${editing.username} diperbarui.`);
      } else {
        payload.username = form.username;
        payload.password = form.password;
        await apiFetch('/api/users', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMessage(`Akun personal ${form.username} dibuat.`);
      }
      setShowModal(false);
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setError('');
    setMessage('');
    try {
      await apiFetch(`/api/users/${resetTarget.mst_users_id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({
          temporary_password: resetPassword,
          reason_for_change: resetReason,
        }),
      });
      setMessage(
        `Password ${resetTarget.username} direset. Pengguna wajib mengganti password saat login berikutnya.`
      );
      setResetTarget(null);
      setResetPassword('');
      setResetReason('');
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="tremor-page-title">Master Pengguna</h1>
          <p className="tremor-page-subtitle mt-0.5">
            Akun personal, Security Level, dan tingkatan otoritas persetujuan
          </p>
        </div>
        {can('MASTER_USERS', 'create') && (
          <button type="button" onClick={openCreate} className="tremor-btn-primary">
            <Plus className="w-4 h-4" />
            Tambah Pengguna
          </button>
        )}
      </div>

      <div className="flex gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('list')}
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
            tab === 'list'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          Daftar Akun Personal ({totalUsers})
        </button>
        <button
          type="button"
          onClick={() => setTab('approvals')}
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors flex items-center gap-1.5 ${
            tab === 'approvals'
              ? 'border-blue-700 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <GitMerge className="w-4 h-4" />
          Tingkatan Approval & Antrean
        </button>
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

      {tab === 'list' ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <DataTableToolbar
            searchValue={searchUsers}
            onSearchChange={setSearchUsers}
            searchPlaceholder="Ketik Username, Nama, Email, Departemen, Jabatan lalu klik Cari..."
            sortBy={sortByUsers}
            onSortByChange={setSortByUsers}
            sortOptions={[
              { value: 'created_at', label: 'Urut: Tanggal Dibuat' },
              { value: 'username', label: 'Urut: Username' },
              { value: 'full_name', label: 'Urut: Nama Lengkap' },
              { value: 'department', label: 'Urut: Departemen' },
              { value: 'security_level', label: 'Urut: Security Level' },
              { value: 'approval_level', label: 'Urut: Approval Level' },
            ]}
            sortDir={sortDirUsers}
            onSortDirChange={setSortDirUsers}
            onSubmit={() => loadUsers(1)}
            onReset={() => {
              setSearchUsers('');
              setSortByUsers('created_at');
              setSortDirUsers('ASC');
              setPageUsers(1);
              loadUsers(1, '', 'created_at', 'ASC');
            }}
            loading={loadingUsers}
            shownCount={users.length}
            totalCount={totalUsers}
            page={pageUsers}
            totalPages={totalPagesUsers}
            onPageChange={(nextPage) => loadUsers(nextPage)}
            limit={50}
          />
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                <th className="py-3 px-4">Username & Nama</th>
                <th className="py-3 px-4">Departemen & Jabatan</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Security Lv</th>
                <th className="py-3 px-4">Approval Lv</th>
                <th className="py-3 px-4">Atasan Langsung</th>
                <th className="py-3 px-4">Terakhir Ubah Password</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.mst_users_id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{u.full_name}</div>
                    <div className="text-xs text-slate-500">
                      @{u.username} • {u.email}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-slate-100 text-slate-700">
                      {u.department}
                    </span>
                    <div className="text-xs text-slate-600 mt-0.5">{u.job_title}</div>
                  </td>
                  <td className="py-3 px-4 text-xs font-medium text-slate-700">{u.role_name}</td>
                  <td className="py-3 px-4">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                      <Shield className="w-3 h-3" /> Lv.{u.security_level}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                        u.approval_level === 2
                          ? 'bg-purple-50 text-purple-700 border border-purple-200'
                          : u.approval_level === 1
                          ? 'bg-amber-50 text-amber-700 border border-amber-200'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {u.approval_level === 0
                        ? '0 • Non-Approver'
                        : u.approval_level === 1
                        ? '1 • Reviewer/Spv'
                        : '2 • Final Manager'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    {u.supervisor_name || '-'}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                    {u.password_changed_at ? formatDateTime(u.password_changed_at) : '-'}
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        u.is_active
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-red-50 text-red-700 border border-red-200'
                      }`}
                    >
                      {u.is_active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                    {can('MASTER_USERS', 'edit') && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="tremor-btn-secondary py-1 px-2 text-xs"
                        >
                          Ubah Data
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(u);
                            setResetPassword('');
                            setResetReason('');
                          }}
                          className="tremor-btn-secondary py-1 px-2 text-xs text-amber-700 dark:text-amber-400"
                        >
                          Reset Password
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs font-semibold text-slate-500">Kalibrasi Menunggu Approval</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">
                {approvalsData?.pending?.calibrations?.length ?? 0}
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs font-semibold text-slate-500">Anomali Mass Balance</div>
              <div className="text-2xl font-bold text-amber-600 mt-1">
                {approvalsData?.pending?.mass_balance?.length ?? 0}
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <div className="text-xs font-semibold text-slate-500">PDF Unmatched Lab</div>
              <div className="text-2xl font-bold text-red-600 mt-1">
                {approvalsData?.pending?.unmatched_lab?.length ?? 0}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-800">
                Riwayat Keputusan Approval Berjenjang
              </h3>
            </div>
            <DataTableToolbar
              searchValue={searchHistory}
              onSearchChange={setSearchHistory}
              searchPlaceholder="Ketik Entitas, Approver, Status, Catatan lalu klik Cari..."
              sortBy={sortByHistory}
              onSortByChange={setSortByHistory}
              sortOptions={[
                { value: 'decided_at', label: 'Urut: Waktu Keputusan' },
                { value: 'entity_type', label: 'Urut: Entitas' },
                { value: 'approver_name', label: 'Urut: Approver' },
                { value: 'status', label: 'Urut: Keputusan' },
              ]}
              sortDir={sortDirHistory}
              onSortDirChange={setSortDirHistory}
              onSubmit={() => loadApprovalsOverview(1)}
              onReset={() => {
                setSearchHistory('');
                setSortByHistory('decided_at');
                setSortDirHistory('DESC');
                setPageHistory(1);
                loadApprovalsOverview(1, '', 'decided_at', 'DESC');
              }}
              loading={loadingHistory}
              shownCount={approvalsData?.history?.length ?? 0}
              totalCount={Number(
                approvalsData?.history_total ?? approvalsData?.history?.length ?? 0
              )}
              page={pageHistory}
              totalPages={Number(approvalsData?.history_total_pages ?? 1)}
              onPageChange={(nextPage) => loadApprovalsOverview(nextPage)}
              limit={50}
            />
            {approvalsData?.history?.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="bg-slate-50 border-b text-slate-600 uppercase">
                      <th className="py-2 px-3">Waktu</th>
                      <th className="py-2 px-3">Entitas</th>
                      <th className="py-2 px-3">Level</th>
                      <th className="py-2 px-3">Approver</th>
                      <th className="py-2 px-3">Keputusan</th>
                      <th className="py-2 px-3">Catatan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {approvalsData.history.map((h: any) => (
                      <tr key={h.trx_approvals_id}>
                        <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                          {formatDateTime(h.decided_at)}
                        </td>
                        <td className="py-2 px-3 font-medium">
                          {h.entity_type} #{h.entity_id}
                        </td>
                        <td className="py-2 px-3">Level {h.approval_level}</td>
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
                        <td className="py-2 px-3 text-slate-600">{h.comment}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-6 text-center text-xs text-slate-500">
                Belum ada riwayat approval yang cocok.
              </div>
            )}
          </div>
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <h2 className="text-lg font-bold text-slate-900">
              {editing ? `Edit Pengguna @${editing.username}` : 'Tambah Akun Personal Baru'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              {!editing && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Username Personal
                  </label>
                  <input
                    required
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    placeholder="nama.departemen"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Lengkap
                </label>
                <input
                  required
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              {!editing && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password
                  </label>
                  <PasswordInput
                    required
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                <SearchableSelect
                  value={form.role_id}
                  options={roles.map((r) => ({
                    value: r.mst_roles_id,
                    label: r.role_name,
                    sublabel: r.role_code,
                  }))}
                  onChange={(val) => setForm({ ...form, role_id: val })}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Departemen
                </label>
                <SearchableSelect
                  value={form.department}
                  options={[
                    { value: 'QC', label: 'QC' },
                    { value: 'LAB', label: 'LAB' },
                    { value: 'PRODUKSI', label: 'PRODUKSI' },
                    { value: 'QA', label: 'QA' },
                    { value: 'IT', label: 'IT' },
                  ]}
                  onChange={(val) => setForm({ ...form, department: val as any })}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Jabatan</label>
                <input
                  required
                  value={form.job_title}
                  onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Security Level
                </label>
                <SearchableSelect
                  value={String(form.security_level)}
                  options={[
                    { value: '1', label: 'Level 1 — Operator' },
                    { value: '2', label: 'Level 2 — Supervisor' },
                    { value: '3', label: 'Level 3 — Plant Manager / IT' },
                  ]}
                  onChange={(val) =>
                    setForm({ ...form, security_level: Number(val) as 1 | 2 | 3 })
                  }
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Approval Level
                </label>
                <SearchableSelect
                  value={String(form.approval_level)}
                  options={[
                    { value: '0', label: '0 — Non-Approver' },
                    { value: '1', label: '1 — Reviewer / Supervisor' },
                    { value: '2', label: '2 — Final Approver / Manager' },
                  ]}
                  onChange={(val) =>
                    setForm({ ...form, approval_level: Number(val) as 0 | 1 | 2 })
                  }
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Atasan Langsung
                </label>
                <SearchableSelect
                  value={form.supervisor_id}
                  emptyOption={{ value: '', label: '(Tidak Ada)' }}
                  searchPlaceholder="Cari nama / username atasan..."
                  options={users
                    .filter((u) => !editing || u.mst_users_id !== editing.mst_users_id)
                    .map((u) => ({
                      value: u.mst_users_id,
                      label: `${u.full_name} (@${u.username})`,
                      sublabel: `${u.department} — ${u.job_title}`,
                    }))}
                  onSearch={async (q) => {
                    const res = await apiFetch<{ data: UserRow[] }>(
                      `/api/users?limit=10&search=${encodeURIComponent(q)}`
                    );
                    return res.data
                      .filter((u) => !editing || u.mst_users_id !== editing.mst_users_id)
                      .map((u) => ({
                        value: u.mst_users_id,
                        label: `${u.full_name} (@${u.username})`,
                        sublabel: `${u.department} — ${u.job_title}`,
                      }));
                  }}
                  onChange={(val) => setForm({ ...form, supervisor_id: val })}
                />
              </div>
              <div className="flex items-center gap-2 pt-5">
                <input
                  id="user_active"
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                />
                <label htmlFor="user_active" className="text-xs font-semibold text-slate-700">
                  Akun Aktif
                </label>
              </div>
              {editing && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Alasan Perubahan (Reason for Change) *
                  </label>
                  <input
                    required
                    minLength={5}
                    value={form.reason_for_change}
                    onChange={(e) => setForm({ ...form, reason_for_change: e.target.value })}
                    placeholder="Contoh: Mutasi jabatan ke Supervisor QC"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-medium"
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

      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleResetPassword}
            className="tremor-card max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-base font-semibold text-gray-900 dark:text-slate-50">
              Reset Password: {resetTarget.username}
            </h2>
            <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-lg p-3">
              Pengguna akan diminta mengganti password sementara ini saat login berikutnya.
            </p>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-slate-300 mb-1">
                Password Sementara *
              </label>
              <PasswordInput
                required
                minLength={8}
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                placeholder="Min. 8 karakter (huruf besar/kecil, angka, simbol)"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-slate-300 mb-1">
                Alasan Reset Password *
              </label>
              <input
                required
                minLength={5}
                value={resetReason}
                onChange={(e) => setResetReason(e.target.value)}
                placeholder="Contoh: Pengguna lupa password"
                className="tremor-input"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="tremor-btn-secondary"
              >
                Batal
              </button>
              <button type="submit" className="tremor-btn-primary">
                Reset Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
