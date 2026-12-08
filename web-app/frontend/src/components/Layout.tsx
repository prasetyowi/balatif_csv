import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Cog,
  Cpu,
  Database,
  Factory,
  FileCheck2,
  FileSpreadsheet,
  FlaskConical,
  Gauge,
  GitMerge,
  History,
  Inbox,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu as MenuIcon,
  Microscope,
  PackageCheck,
  Scale,
  SearchCheck,
  ShieldCheck,
  Tablet,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { formatNowWibDateTime } from '../lib/datetime';
import { getPendingSyncItems, syncPendingQueue } from '../lib/offlineDb';
import { MenuNode } from '../types';

const ICON_MAP: Record<string, React.FC<{ className?: string }>> = {
  Database,
  FlaskConical,
  Factory,
  ShieldCheck,
  Users,
  Cpu,
  Menu: MenuIcon,
  KeyRound,
  PackageCheck,
  ClipboardList,
  FileCheck2,
  Gauge,
  Tablet,
  Scale,
  Activity,
  SearchCheck,
  History,
  Inbox,
  UserCheck,
  GitMerge,
  Microscope,
  Cog,
  ListChecks,
  AlertTriangle,
  FileSpreadsheet,
  Archive,
};

function renderIcon(name: string | null, className = 'w-4 h-4') {
  const Comp = (name && ICON_MAP[name]) || ShieldCheck;
  return <Comp className={className} />;
}

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, menus, logout } = useAuth();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [wibTime, setWibTime] = useState('');
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncingOffline, setSyncingOffline] = useState(false);

  useEffect(() => {
    const refreshPending = () => {
      getPendingSyncItems()
        .then((items) => setPendingSyncCount(items.length))
        .catch(() => {});
    };
    const handleOnline = async () => {
      setIsOnline(true);
      setSyncingOffline(true);
      try {
        let safety = 0;
        while (safety < 20) {
          const res = await syncPendingQueue(3);
          setPendingSyncCount(res.remaining);
          if (res.synced === 0 || res.remaining === 0) break;
          safety++;
        }
      } finally {
        setSyncingOffline(false);
      }
    };
    const handleOffline = () => setIsOnline(false);

    refreshPending();
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('balatif:pending-sync-changed', refreshPending);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('balatif:pending-sync-changed', refreshPending);
    };
  }, []);

  useEffect(() => {
    if (!user || (user.approval_level ?? 0) < 1) {
      setPendingApprovalCount(0);
      return;
    }
    let cancelled = false;
    const fetchCount = () => {
      apiFetch<{ pending_count: number }>('/api/approvals/inbox/count')
        .then((res) => {
          if (!cancelled) setPendingApprovalCount(Number(res.pending_count || 0));
        })
        .catch(() => { });
    };
    fetchCount();
    const interval = setInterval(fetchCount, 30000);
    const onRefresh = () => fetchCount();
    window.addEventListener('balatif:refresh-approval-badge', onRefresh);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('balatif:refresh-approval-badge', onRefresh);
    };
  }, [user, location.pathname]);

  useEffect(() => {
    const updateClock = () => {
      setWibTime(`${formatNowWibDateTime(new Date())} WIB (+07:00)`);
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    // Auto-expand level 1 and 2 groups containing current route
    const next: Record<string, boolean> = {};
    for (const l1 of menus) {
      next[l1.menu_code] = true;
      for (const l2 of l1.children) {
        if (location.pathname.startsWith(l2.route_path)) {
          next[l2.menu_code] = true;
        }
      }
    }
    setExpanded((prev) => ({ ...next, ...prev }));
  }, [menus, location.pathname]);

  const toggleGroup = (code: string) => {
    setExpanded((prev) => ({ ...prev, [code]: !prev[code] }));
  };

  const renderLevel2 = (l2: MenuNode) => {
    const hasChildren = l2.children && l2.children.length > 0;
    const isActive =
      location.pathname === l2.route_path ||
      (hasChildren && l2.children.some((c) => location.pathname === c.route_path));
    const isOpen = expanded[l2.menu_code] ?? isActive;

    return (
      <div key={l2.mst_menus_id} className="space-y-0.5">
        <div className="flex items-center">
          <Link
            to={l2.route_path}
            onClick={() => setSidebarOpen(false)}
            className={`flex-1 flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${isActive
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
          >
            {renderIcon(l2.icon_name, 'w-4 h-4 shrink-0')}
            <span className="truncate flex-1">{l2.menu_name}</span>
            {l2.menu_code === 'APPROVAL_INBOX' && pendingApprovalCount > 0 && (
              <span
                title={`${pendingApprovalCount} approval belum diproses`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold leading-none shrink-0"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                {pendingApprovalCount}
              </span>
            )}
          </Link>
          {hasChildren && (
            <button
              type="button"
              onClick={() => toggleGroup(l2.menu_code)}
              className="p-1.5 text-slate-400 hover:text-white"
              aria-label={`Toggle ${l2.menu_name}`}
            >
              {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
        {hasChildren && isOpen && (
          <div className="ml-5 pl-2.5 border-l border-slate-700 space-y-0.5">
            {l2.children.map((l3) => {
              const l3Active = location.pathname === l3.route_path;
              return (
                <Link
                  key={l3.mst_menus_id}
                  to={l3.route_path}
                  onClick={() => setSidebarOpen(false)}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${l3Active
                    ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                    }`}
                >
                  {renderIcon(l3.icon_name, 'w-3.5 h-3.5 shrink-0')}
                  <span className="truncate">{l3.menu_name}</span>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-100">
      <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-white shadow">
            BL
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">BALATIF CSV</div>
            <div className="text-[11px] text-slate-400">Traceability & BPOM Audit</div>
          </div>
        </div>
        <button
          type="button"
          className="lg:hidden p-1.5 text-slate-400 hover:text-white"
          onClick={() => setSidebarOpen(false)}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-4">
        <Link
          to="/"
          onClick={() => setSidebarOpen(false)}
          className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${location.pathname === '/'
            ? 'bg-blue-600 text-white'
            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>Dashboard Utama</span>
        </Link>

        {menus.map((l1) => {
          const isOpen = expanded[l1.menu_code] ?? true;
          return (
            <div key={l1.mst_menus_id} className="space-y-1.5">
              <button
                type="button"
                onClick={() => toggleGroup(l1.menu_code)}
                className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-200"
              >
                <span className="flex items-center gap-1.5">
                  {renderIcon(l1.icon_name, 'w-3.5 h-3.5')}
                  {l1.menu_name}
                  {l1.menu_code === 'AUDIT_COMPLIANCE' && pendingApprovalCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-bold leading-none">
                      {pendingApprovalCount}
                    </span>
                  )}
                </span>
                {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
              {isOpen && <div className="space-y-1">{l1.children.map(renderLevel2)}</div>}
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-800 bg-slate-950/50 space-y-2.5">
        {user && (
          <div className="px-2 py-1.5 rounded-lg bg-slate-800/70">
            <div className="text-xs font-semibold text-white truncate">{user.full_name}</div>
            <div className="text-[11px] text-slate-400 truncate">
              @{user.username} • {user.department}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              <span className="px-1.5 py-0.5 text-[10px] rounded bg-blue-500/20 text-blue-300 font-medium">
                Sec Lv.{user.security_level}
              </span>
              <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-500/20 text-emerald-300 font-medium">
                Appr Lv.{user.approval_level}
              </span>
              <span className="px-1.5 py-0.5 text-[10px] rounded bg-slate-700 text-slate-300 font-medium">
                {user.role_code}
              </span>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-red-600/90 text-slate-200 hover:text-white transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>Keluar (Akhiri Sesi Personal)</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-72 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile/Tablet Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 h-full shadow-2xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/60"
            onClick={() => setSidebarOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 lg:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
              aria-label="Buka Menu"
            >
              <MenuIcon className="w-5 h-5" />
            </button>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
                PT Balatif Malang — On-Premise CSV Platform
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                isOnline
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-300'
              }`}
            >
              {isOnline ? 'Online' : 'Offline PWA'}
            </span>
            {pendingSyncCount > 0 && (
              <button
                type="button"
                disabled={!isOnline || syncingOffline}
                onClick={async () => {
                  setSyncingOffline(true);
                  try {
                    const res = await syncPendingQueue(5);
                    setPendingSyncCount(res.remaining);
                    window.dispatchEvent(new Event('balatif:offline-synced'));
                  } finally {
                    setSyncingOffline(false);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-[11px] font-semibold"
              >
                {syncingOffline ? 'Menyinkronkan...' : `Sync Antrean (${pendingSyncCount})`}
              </button>
            )}
            <div className="hidden sm:block px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 tabular-nums">
              {wibTime}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
