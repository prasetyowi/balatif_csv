import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  UserCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getSyncQueueItems,
  refreshOfflineProductionBundle,
  retrySyncItem,
  syncPendingQueue,
  SyncQueueItem,
} from '../lib/offlineDb';

export const ProductionStatusBar: React.FC = () => {
  const { user, switchOfflineUser } = useAuth();
  const [online, setOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queue, setQueue] = useState<SyncQueueItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);
  const [syncNotice, setSyncNotice] = useState('');
  const [queueOpen, setQueueOpen] = useState(false);

  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [shiftUsername, setShiftUsername] = useState('');
  const [shiftPassword, setShiftPassword] = useState('');
  const [shiftCode, setShiftCode] = useState('SHIFT_2');
  const [shiftError, setShiftError] = useState('');
  const [shiftBusy, setShiftBusy] = useState(false);

  const loadQueue = async () => {
    try {
      const items = await getSyncQueueItems();
      setQueue(items);
    } catch {
      // ignore idb errors in unsupported contexts
    }
  };

  const runSyncAll = async () => {
    if (!navigator.onLine || syncing) return;
    const initialPending = queue.filter(
      (i) => i.status === 'PENDING_SYNC' || i.status === 'FAILED'
    ).length;
    if (initialPending === 0) return;

    setSyncing(true);
    setSyncNotice('');
    setSyncProgress(10);
    let totalSynced = 0;
    try {
      let remaining = initialPending;
      let guard = 0;
      while (remaining > 0 && navigator.onLine && guard < 20) {
        guard += 1;
        const res = await syncPendingQueue(3);
        totalSynced += res.synced;
        remaining = res.remaining;
        const pct = Math.min(100, Math.round(((initialPending - remaining) / initialPending) * 100));
        setSyncProgress(Math.max(15, pct));
        if (res.synced === 0) break;
      }
      await refreshOfflineProductionBundle().catch(() => {});
      await loadQueue();
      if (totalSynced > 0) {
        setSyncNotice(`${totalSynced} data berhasil disinkronkan ke server.`);
        window.dispatchEvent(new Event('balatif:offline-synced'));
      }
    } finally {
      setSyncProgress(100);
      setTimeout(() => {
        setSyncing(false);
        setSyncProgress(0);
      }, 400);
    }
  };

  useEffect(() => {
    loadQueue();
    const onOnline = () => {
      setOnline(true);
      loadQueue().then(() => runSyncAll());
    };
    const onOffline = () => setOnline(false);
    const onQueueChanged = () => loadQueue();

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('balatif:pending-sync-changed', onQueueChanged);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('balatif:pending-sync-changed', onQueueChanged);
    };
  }, []);

  const pendingItems = queue.filter(
    (i) => i.status === 'PENDING_SYNC' || i.status === 'FAILED' || i.status === 'SYNCING'
  );
  const pendingCount = pendingItems.length;

  const handleSwitchShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setShiftError('');
    setShiftBusy(true);
    try {
      await switchOfflineUser(shiftUsername.trim(), shiftPassword, shiftCode);
      setShiftModalOpen(false);
      setShiftUsername('');
      setShiftPassword('');
      setSyncNotice(`Shift aktif dialihkan ke ${shiftUsername.trim()} (${shiftCode}).`);
      await loadQueue();
    } catch (err) {
      setShiftError((err as Error).message);
    } finally {
      setShiftBusy(false);
    }
  };

  const handleRetry = async (uuid: string) => {
    await retrySyncItem(uuid);
    await loadQueue();
    window.dispatchEvent(new Event('balatif:offline-synced'));
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          {online ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Wifi className="w-3.5 h-3.5" />
              Siap Offline · Online
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-300">
              <WifiOff className="w-3.5 h-3.5" />
              Mode Offline · Data Disimpan di Tablet
            </span>
          )}

          <button
            type="button"
            onClick={() => setQueueOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
              pendingCount > 0
                ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <span>{pendingCount} Menunggu Sync</span>
            {queueOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {user && (
            <span className="text-xs text-slate-600">
              Operator: <strong className="text-slate-900">{user.full_name}</strong> ({user.username})
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!online || syncing || pendingCount === 0}
            onClick={runSyncAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}
          </button>

          <button
            type="button"
            onClick={() => {
              setShiftError('');
              setShiftModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-white hover:bg-slate-900"
          >
            <UserCheck className="w-3.5 h-3.5" />
            Ganti User / Shift
          </button>
        </div>
      </div>

      {syncing && (
        <div className="w-full h-1.5 bg-slate-100">
          <div
            className="h-1.5 bg-blue-600 transition-all duration-300"
            style={{ width: `${syncProgress}%` }}
          />
        </div>
      )}

      {syncNotice && (
        <div className="px-4 py-1.5 bg-emerald-50 border-t border-emerald-100 text-xs text-emerald-800 flex items-center justify-between">
          <span>{syncNotice}</span>
          <button
            type="button"
            onClick={() => setSyncNotice('')}
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {queueOpen && (
        <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 space-y-2 max-h-60 overflow-y-auto">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
            <span>Antrean Lokal Tablet ({queue.length} total item di BalatifOfflineDB)</span>
            <button
              type="button"
              onClick={loadQueue}
              className="text-blue-600 hover:underline font-medium"
            >
              Muat Ulang
            </button>
          </div>
          {queue.length === 0 ? (
            <p className="text-xs text-slate-500">Belum ada antrean offline di tablet ini.</p>
          ) : (
            <div className="space-y-1.5">
              {queue.map((item) => (
                <div
                  key={item.client_uuid}
                  className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-800">{item.queue_type}</span>
                      <span className="text-slate-500">oleh {item.actor_username}</span>
                      <span className="text-slate-400">
                        {new Date(item.created_at_local || item.created_at).toLocaleString('id-ID')}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      UUID: {item.client_uuid.slice(0, 12)}...
                      {item.photo_sha256 ? ` · SHA-256 Foto: ${item.photo_sha256.slice(0, 12)}...` : ''}
                    </div>
                    {item.last_error && (
                      <div className="text-[11px] text-red-600">{item.last_error}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {item.status === 'SYNCED' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
                        <CheckCircle2 className="w-3 h-3" /> SYNCED
                      </span>
                    )}
                    {item.status === 'PENDING_SYNC' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold">
                        PENDING_SYNC
                      </span>
                    )}
                    {item.status === 'SYNCING' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">
                        SYNCING
                      </span>
                    )}
                    {item.status === 'FAILED' && (
                      <>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 text-red-700 font-semibold">
                          <AlertCircle className="w-3 h-3" /> FAILED ({item.retry_count}x)
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRetry(item.client_uuid)}
                          className="px-2 py-0.5 rounded bg-red-600 text-white hover:bg-red-700 font-semibold"
                        >
                          Coba Lagi
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {shiftModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Ganti User / Shift (Offline-Ready)</h3>
              <button
                type="button"
                onClick={() => setShiftModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Verifikasi lokal menggunakan SHA-256 tersimpan di tablet. Pergantian shift tetap tercatat
              ke antrean audit <code>OFFLINE_LOGIN</code>.
            </p>
            {shiftError && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {shiftError}
              </div>
            )}
            <form onSubmit={handleSwitchShift} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
                <input
                  type="text"
                  required
                  value={shiftUsername}
                  onChange={(e) => setShiftUsername(e.target.value)}
                  placeholder="operator_prod2"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password / PIN Produksi
                </label>
                <input
                  type="password"
                  required
                  value={shiftPassword}
                  onChange={(e) => setShiftPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Shift Kerja</label>
                <select
                  value={shiftCode}
                  onChange={(e) => setShiftCode(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                >
                  <option value="SHIFT_1">SHIFT 1 (Pagi)</option>
                  <option value="SHIFT_2">SHIFT 2 (Siang/Sore)</option>
                  <option value="SHIFT_3">SHIFT 3 (Malam)</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShiftModalOpen(false)}
                  className="px-3 py-2 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={shiftBusy}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {shiftBusy ? 'Memverifikasi...' : 'Aktifkan Shift'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
