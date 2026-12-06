import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, ArrowRight, LockKeyhole, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const DashboardPage: React.FC = () => {
  const { user, flatMenus } = useAuth();
  const level2Menus = flatMenus.filter((m) => m.menu_level === 2);

  return (
    <div className="space-y-6">
      <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 rounded-2xl p-6 text-white shadow-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-500/20 border border-blue-400/30 text-xs font-medium text-blue-200 mb-2">
              <ShieldCheck className="w-3.5 h-3.5" />
              ALCOA+ • 21 CFR Part 11 / BPOM CPOB CSV Ready
            </div>
            <h1 className="text-2xl font-bold tracking-tight">
              Selamat Datang, {user?.full_name}
            </h1>
            <p className="text-sm text-slate-300 mt-1">
              {user?.job_title} • Departemen {user?.department} • Role {user?.role_name}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-xs">
              <div className="text-slate-300">Security Level</div>
              <div className="text-base font-bold">Level {user?.security_level}</div>
            </div>
            <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-xs">
              <div className="text-slate-300">Approval Authority</div>
              <div className="text-base font-bold">
                {user?.approval_level === 0
                  ? 'Non-Approver'
                  : user?.approval_level === 1
                  ? 'Level 1 (Supervisor)'
                  : 'Level 2 (Final Manager)'}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
            <CheckCircle2 className="w-4 h-4" />
            Integritas Data & PDF Read-Only
          </div>
          <p className="text-xs text-slate-600 mt-1.5">
            Output instrumen lab di-hash dengan SHA-256 dan disimpan read-only tanpa memodifikasi
            software paten instrumen.
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700">
            <LockKeyhole className="w-4 h-4" />
            RBAC 3 Tingkat Terproteksi Backend
          </div>
          <p className="text-xs text-slate-600 mt-1.5">
            Setiap menu, sub menu, dan detail aksi divalidasi di middleware API sesuai role &
            override personal Anda.
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <ShieldCheck className="w-4 h-4 text-indigo-600" />
            Immutable Audit Trail
          </div>
          <p className="text-xs text-slate-600 mt-1.5">
            Seluruh transaksi pengguna maupun agen Python tercatat permanen pada SQL Server
            (trigger anti-ubah/hapus aktif).
          </p>
        </div>
      </div>

      <div>
        <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wider mb-3">
          Modul yang Dapat Anda Akses ({level2Menus.length})
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {level2Menus.map((m) => (
            <Link
              key={m.mst_menus_id}
              to={m.route_path}
              className="group bg-white rounded-xl border border-slate-200 hover:border-blue-400 hover:shadow-md p-4 transition-all flex items-center justify-between"
            >
              <div>
                <div className="text-sm font-semibold text-slate-900 group-hover:text-blue-700">
                  {m.menu_name}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">{m.menu_code}</div>
                <div className="flex flex-wrap gap-1 mt-2">
                  {m.permissions.can_create && (
                    <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Create
                    </span>
                  )}
                  {m.permissions.can_edit && (
                    <span className="px-1.5 py-0.5 text-[10px] rounded bg-blue-50 text-blue-700 border border-blue-200">
                      Edit
                    </span>
                  )}
                  {m.permissions.can_approve && (
                    <span className="px-1.5 py-0.5 text-[10px] rounded bg-amber-50 text-amber-700 border border-amber-200">
                      Approve
                    </span>
                  )}
                  {m.permissions.can_export && (
                    <span className="px-1.5 py-0.5 text-[10px] rounded bg-purple-50 text-purple-700 border border-purple-200">
                      Export
                    </span>
                  )}
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all" />
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
};
