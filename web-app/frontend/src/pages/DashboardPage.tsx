import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const DashboardPage: React.FC = () => {
  const { user, flatMenus } = useAuth();
  const level2Menus = flatMenus.filter((m) => m.menu_level === 2);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="tremor-page-title">{user?.full_name || 'Ringkasan Operasional'}</h1>
          <p className="tremor-page-subtitle mt-0.5">
            {user?.job_title} · {user?.department} · {user?.role_name}
          </p>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="tremor-card-padded border-l-4 !border-l-blue-600">
          <div className="tremor-kpi-label">Akses Modul</div>
          <div className="tremor-kpi-value mt-1">{level2Menus.length}</div>
          <div className="text-xs text-gray-500 mt-1">Menu aktif sesuai hak akses</div>
        </div>
        <div className="tremor-card-padded border-l-4 !border-l-indigo-600">
          <div className="tremor-kpi-label">Security Level</div>
          <div className="tremor-kpi-value mt-1">Lv. {user?.security_level ?? 1}</div>
          <div className="text-xs text-gray-500 mt-1">Batas klasifikasi dokumen</div>
        </div>
        <div className="tremor-card-padded border-l-4 !border-l-emerald-600">
          <div className="tremor-kpi-label">Otoritas Persetujuan</div>
          <div className="tremor-kpi-value mt-1">
            {user?.approval_level === 0
              ? 'Non-Approver'
              : user?.approval_level === 1
                ? 'Lv. 1 (Supervisor)'
                : 'Lv. 2 (Final)'}
          </div>
          <div className="text-xs text-gray-500 mt-1">Tingkat validasi persetujuan</div>
        </div>
      </div>

      {/* Daftar Modul */}
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-900 tracking-tight">
          Daftar Modul ({level2Menus.length})
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {level2Menus.map((m) => (
            <Link
              key={m.mst_menus_id}
              to={m.route_path}
              className="group tremor-card p-5 hover:border-blue-600 transition-colors flex items-center justify-between"
            >
              <div className="min-w-0">
                <div className="text-sm font-semibold text-gray-900 group-hover:text-blue-600 truncate">
                  {m.menu_name}
                </div>
                <div className="text-xs text-gray-500 mt-0.5 font-mono truncate">{m.menu_code}</div>
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {m.permissions.can_create && (
                    <span className="tremor-badge tremor-badge-emerald">Create</span>
                  )}
                  {m.permissions.can_edit && (
                    <span className="tremor-badge tremor-badge-blue">Edit</span>
                  )}
                  {m.permissions.can_approve && (
                    <span className="tremor-badge tremor-badge-amber">Approve</span>
                  )}
                  {m.permissions.can_export && (
                    <span className="tremor-badge tremor-badge-neutral">Export</span>
                  )}
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-blue-600 shrink-0 ml-3 transition-colors" />
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
};
