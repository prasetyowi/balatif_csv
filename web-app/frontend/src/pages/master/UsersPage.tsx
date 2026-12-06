import React, { useEffect, useState } from 'react';
import { GitMerge, Plus, Shield, UserCheck, Users } from 'lucide-react';
import { apiFetch } from '../../lib/api';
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
}

export const UsersPage: React.FC<{ initialTab?: 'list' | 'approvals' }> = ({
  initialTab = 'list',
}) => {
  const { can } = useAuth();
  const [tab, setTab] = useState<'list' | 'approvals'>(initialTab);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [approvalsData, setApprovalsData] = useState<any>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);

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
  });

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadData = async () => {
    setError('');
    try {
      const [uRes, rRes] = await Promise.all([
        apiFetch<{ data: UserRow[] }>('/api/users'),
        apiFetch<{ data: RoleRecord[] }>('/api/users/roles'),
      ]);
      setUsers(uRes.data);
      setRoles(rRes.data);
      if (can('MASTER_USERS_APPROVAL', 'view')) {
        const aRes = await apiFetch('/api/users/approvals/overview');
        setApprovalsData(aRes);
      }
    } catch (err) {
      setError((err as Error).message);
    }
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
        await apiFetch(`/api/users/${editing.mst_users_id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setMessage(`Akun personal ${editing.username} berhasil diperbarui.`);
      } else {
        payload.username = form.username;
        payload.password = form.password;
        await apiFetch('/api/users', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMessage(`Akun personal ${form.username} berhasil dibuat.`);
      }
      setShowModal(false);
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-700" />
            Master Pengguna & Tingkatan Approval
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Akun personal individu dengan kontrol Security Level (visibilitas data) & Approval Level
            berjenjang.
          </p>
        </div>
        {can('MASTER_USERS', 'create') && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Tambah Akun Personal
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
          Daftar Akun Personal ({users.length})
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
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
                <th className="py-3 px-4">Username & Nama</th>
                <th className="py-3 px-4">Departemen & Jabatan</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Security Lv</th>
                <th className="py-3 px-4">Approval Lv</th>
                <th className="py-3 px-4">Atasan Langsung</th>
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
                  <td className="py-3 px-4 text-right">
                    {can('MASTER_USERS', 'edit') && (
                      <button
                        type="button"
                        onClick={() => openEdit(u)}
                        className="px-3 py-1 rounded border border-slate-300 hover:bg-slate-100 text-xs font-medium text-slate-700"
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

          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="text-sm font-bold text-slate-800 mb-3">
              Riwayat Keputusan Approval Berjenjang
            </h3>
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
                        <td className="py-2 px-3 tabular-nums">{h.decided_at}</td>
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
              <div className="text-xs text-slate-500">Belum ada riwayat approval tercatat.</div>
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
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {editing ? 'Password Baru (opsional)' : 'Password'}
                </label>
                <input
                  type="password"
                  required={!editing}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                <select
                  value={form.role_id}
                  onChange={(e) => setForm({ ...form, role_id: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  {roles.map((r) => (
                    <option key={r.mst_roles_id} value={r.mst_roles_id}>
                      {r.role_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Departemen
                </label>
                <select
                  value={form.department}
                  onChange={(e) => setForm({ ...form, department: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value="QC">QC</option>
                  <option value="LAB">LAB</option>
                  <option value="PRODUKSI">PRODUKSI</option>
                  <option value="QA">QA</option>
                  <option value="IT">IT</option>
                </select>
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
                <select
                  value={form.security_level}
                  onChange={(e) =>
                    setForm({ ...form, security_level: Number(e.target.value) as 1 | 2 | 3 })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value={1}>Level 1 — Operator</option>
                  <option value={2}>Level 2 — Supervisor</option>
                  <option value={3}>Level 3 — Plant Manager / IT</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Approval Level
                </label>
                <select
                  value={form.approval_level}
                  onChange={(e) =>
                    setForm({ ...form, approval_level: Number(e.target.value) as 0 | 1 | 2 })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value={0}>0 — Non-Approver</option>
                  <option value={1}>1 — Reviewer / Supervisor</option>
                  <option value={2}>2 — Final Approver / Manager</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Atasan Langsung
                </label>
                <select
                  value={form.supervisor_id}
                  onChange={(e) => setForm({ ...form, supervisor_id: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                >
                  <option value="">(Tidak Ada)</option>
                  {users
                    .filter((u) => !editing || u.mst_users_id !== editing.mst_users_id)
                    .map((u) => (
                      <option key={u.mst_users_id} value={u.mst_users_id}>
                        {u.full_name} (@{u.username})
                      </option>
                    ))}
                </select>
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
    </div>
  );
};
