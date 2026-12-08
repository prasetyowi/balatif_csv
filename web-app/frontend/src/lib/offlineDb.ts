import { apiFetch } from './api';
import { AuthUser, MenuNode } from '../types';

const DB_NAME = 'BalatifOfflineDB';
const DB_VERSION = 1;

export type SyncQueueType = 'OFFLINE_LOGIN' | 'PROD_BATCH' | 'DIGITAL_LOGBOOK';
export type SyncItemStatus = 'PENDING_SYNC' | 'SYNCING' | 'SYNCED' | 'FAILED';

export interface OfflineUserRecord {
  username: string;
  full_name?: string;
  role?: string;
  role_code?: string;
  security_level?: number;
  approval_level?: number;
  pin_salt?: string | null;
  pin_hash_sha256?: string | null;
  expires_at?: string | null;
  salt?: string;
  verifier?: string;
  token?: string;
  user?: AuthUser;
  menus?: MenuNode[];
  flat_menus?: Array<Omit<MenuNode, 'children'>>;
  cached_at: string;
}

export interface SyncQueueItem {
  client_uuid: string;
  queue_type: SyncQueueType;
  /** Backwards-compatible alias for UI/tests */
  kind: 'MANUAL_LOGBOOK' | 'MASS_BALANCE' | 'OFFLINE_LOGIN';
  endpoint: string;
  actor_username: string;
  created_at_local: string;
  /** Backwards-compatible alias */
  created_at: string;
  payload_json: Record<string, unknown>;
  /** Backwards-compatible alias */
  payload: Record<string, unknown>;
  photo_blob?: Blob | null;
  photo_sha256?: string | null;
  status: SyncItemStatus;
  retry_count: number;
  synced_at_local?: string;
  last_error?: string;
}

export type PendingSyncItem = SyncQueueItem;

export interface OfflineBundleCache {
  generated_at: string;
  machines: any[];
  products: any[];
  operators: any[];
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('master_machines')) {
        db.createObjectStore('master_machines', { keyPath: 'machine_code' });
      }
      if (!db.objectStoreNames.contains('master_products')) {
        db.createObjectStore('master_products', { keyPath: 'product_code' });
      }
      if (!db.objectStoreNames.contains('offline_users')) {
        db.createObjectStore('offline_users', { keyPath: 'username' });
      }
      if (!db.objectStoreNames.contains('sync_queue')) {
        const store = db.createObjectStore('sync_queue', { keyPath: 'client_uuid' });
        store.createIndex('status', 'status', { unique: false });
        store.createIndex('created_at_local', 'created_at_local', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbPutMany<T>(storeName: string, items: T[], clearFirst = false): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    if (clearFirst) {
      store.clear();
    }
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

export function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cli-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function sha256HexFromBytes(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < u8.length; i++) {
    h ^= u8[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(64, '0');
}

export async function computeBlobSha256(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  return sha256HexFromBytes(buf);
}

async function sha256Hex(text: string): Promise<string> {
  return sha256HexFromBytes(new TextEncoder().encode(text));
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore unsupported environments
  }
  return false;
}

export async function registerOfflinePinSecret(secret: string): Promise<void> {
  const pin_salt = generateClientUuid();
  const pin_hash_sha256 = await sha256Hex(`${pin_salt}:${secret}`);
  const expires_at = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  await apiFetch('/api/production/offline-register-pin', {
    method: 'POST',
    body: JSON.stringify({ pin_salt, pin_hash_sha256, expires_at }),
  });
}

export async function cacheOfflineUserSession(
  username: string,
  password: string,
  session: {
    token: string;
    user: AuthUser;
    menus: MenuNode[];
    flat_menus: Array<Omit<MenuNode, 'children'>>;
  }
): Promise<void> {
  const uname = username.trim().toLowerCase();
  const existing = await idbGet<OfflineUserRecord>('offline_users', uname);
  const salt = generateClientUuid();
  const verifier = await sha256Hex(`${salt}:${password}`);
  const expires_at = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  await idbPut<OfflineUserRecord>('offline_users', {
    ...(existing || {}),
    username: uname,
    full_name: session.user.full_name,
    role: session.user.role_code,
    role_code: session.user.role_code,
    security_level: session.user.security_level,
    approval_level: session.user.approval_level,
    pin_salt: salt,
    pin_hash_sha256: verifier,
    expires_at,
    salt,
    verifier,
    token: session.token,
    user: session.user,
    menus: session.menus,
    flat_menus: session.flat_menus,
    cached_at: new Date().toISOString(),
  });
}

export async function verifyOfflineUserLogin(
  username: string,
  password: string
): Promise<OfflineUserRecord | null> {
  const uname = username.trim().toLowerCase();
  const rec = await idbGet<OfflineUserRecord>('offline_users', uname);
  if (!rec) return null;

  let matched = false;
  if (rec.salt && rec.verifier) {
    const candidate = await sha256Hex(`${rec.salt}:${password}`);
    if (candidate === rec.verifier) matched = true;
  }
  if (!matched && rec.pin_salt && rec.pin_hash_sha256) {
    if (!rec.expires_at || Date.parse(rec.expires_at) > Date.now()) {
      const candidate = await sha256Hex(`${rec.pin_salt}:${password}`);
      if (candidate === rec.pin_hash_sha256) matched = true;
    }
  }
  if (!matched) return null;

  // Ensure user/menus exist if user came purely from offline-bundle
  if (!rec.user) {
    const roleCode = rec.role_code || rec.role || 'OPERATOR_PRODUKSI';
    rec.user = {
      mst_users_id: uname,
      username: rec.username,
      full_name: rec.full_name || rec.username,
      email: `${rec.username}@balatif.local`,
      role_id: roleCode,
      role_code: roleCode,
      role_name: roleCode,
      department: 'PRODUKSI',
      job_title: roleCode,
      supervisor_id: null,
      security_level: ((rec.security_level ?? 1) as 1 | 2 | 3),
      approval_level: ((rec.approval_level ?? 0) as 0 | 2 | 1),
      is_active: true,
      must_change_password: false,
    } as AuthUser;
  }
  return rec;
}

export async function refreshOfflineProductionBundle(): Promise<OfflineBundleCache | null> {
  await requestPersistentStorage();
  try {
    const res = await apiFetch<{
      generated_at: string;
      master_machines?: any[];
      master_products?: any[];
      offline_users?: any[];
      machines?: any[];
      products?: any[];
      operators?: any[];
    }>('/api/production/offline-bundle');

    const machines = res.master_machines || res.machines || [];
    const products = res.master_products || res.products || [];
    const remoteUsers = res.offline_users || res.operators || [];

    await idbPutMany('master_machines', machines.filter((m) => m.machine_code), true);
    await idbPutMany('master_products', products.filter((p) => p.product_code), true);

    const existingUsers = await idbGetAll<OfflineUserRecord>('offline_users');
    const existingMap = new Map(existingUsers.map((u) => [u.username, u]));

    for (const ru of remoteUsers) {
      const uname = String(ru.username || '').trim().toLowerCase();
      if (!uname) continue;
      const prev = existingMap.get(uname);
      await idbPut<OfflineUserRecord>('offline_users', {
        ...(prev || {}),
        username: uname,
        full_name: ru.full_name,
        role: ru.role || ru.role_code,
        role_code: ru.role_code || ru.role,
        security_level: ru.security_level,
        approval_level: ru.approval_level,
        pin_salt: ru.pin_salt || prev?.pin_salt || null,
        pin_hash_sha256: ru.pin_hash_sha256 || prev?.pin_hash_sha256 || null,
        expires_at: ru.expires_at || prev?.expires_at || null,
        cached_at: res.generated_at || new Date().toISOString(),
      });
    }

    localStorage.setItem('balatif_offline_bundle_at', res.generated_at || new Date().toISOString());
    await pruneOldSyncedBlobs().catch(() => {});

    return {
      generated_at: res.generated_at,
      machines,
      products,
      operators: remoteUsers,
    };
  } catch {
    return await getCachedProductionBundle();
  }
}

export async function getCachedProductionBundle(): Promise<OfflineBundleCache | null> {
  const [machines, products, operators] = await Promise.all([
    idbGetAll<any>('master_machines'),
    idbGetAll<any>('master_products'),
    idbGetAll<OfflineUserRecord>('offline_users'),
  ]);
  if (machines.length === 0 && products.length === 0 && operators.length === 0) {
    return null;
  }
  return {
    generated_at: localStorage.getItem('balatif_offline_bundle_at') || new Date().toISOString(),
    machines,
    products,
    operators,
  };
}

function mapKindToQueueType(kind: SyncQueueItem['kind']): SyncQueueType {
  if (kind === 'OFFLINE_LOGIN') return 'OFFLINE_LOGIN';
  if (kind === 'MANUAL_LOGBOOK') return 'DIGITAL_LOGBOOK';
  return 'PROD_BATCH';
}

export async function enqueuePendingSync(
  kind: SyncQueueItem['kind'],
  endpoint: string,
  payload: Record<string, unknown>,
  clientUuid?: string,
  options?: {
    actor_username?: string;
    photo_blob?: Blob | null;
    photo_sha256?: string | null;
  }
): Promise<SyncQueueItem> {
  const uuid = clientUuid || String(payload.client_uuid || generateClientUuid());
  const nowIso = new Date().toISOString();
  let actor = options?.actor_username || String(payload.actor_username || payload.username || '');
  if (!actor) {
    try {
      const raw = localStorage.getItem('balatif_offline_active_user');
      if (raw) actor = JSON.parse(raw)?.user?.username || 'operator';
    } catch {
      actor = 'operator';
    }
  }
  const fullPayload = { ...payload, client_uuid: uuid };
  const item: SyncQueueItem = {
    client_uuid: uuid,
    queue_type: mapKindToQueueType(kind),
    kind,
    endpoint,
    actor_username: actor || 'operator',
    created_at_local: nowIso,
    created_at: nowIso,
    payload_json: fullPayload,
    payload: fullPayload,
    photo_blob: options?.photo_blob ?? null,
    photo_sha256:
      options?.photo_sha256 ?? (payload.hmi_photo_sha256 ? String(payload.hmi_photo_sha256) : null),
    status: 'PENDING_SYNC',
    retry_count: 0,
  };
  await idbPut('sync_queue', item);
  window.dispatchEvent(new Event('balatif:pending-sync-changed'));
  return item;
}

export async function getSyncQueueItems(): Promise<SyncQueueItem[]> {
  const items = await idbGetAll<SyncQueueItem>('sync_queue');
  return items.sort((a, b) =>
    (a.created_at_local || a.created_at || '').localeCompare(
      b.created_at_local || b.created_at || ''
    )
  );
}

export async function getPendingSyncItems(): Promise<SyncQueueItem[]> {
  const all = await getSyncQueueItems();
  return all.filter((i) => i.status === 'PENDING_SYNC' || i.status === 'FAILED' || i.status === 'SYNCING');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function syncPendingQueue(
  batchSize = 3
): Promise<{ synced: number; failed: number; remaining: number }> {
  if (!navigator.onLine) {
    const rem = await getPendingSyncItems();
    return { synced: 0, failed: 0, remaining: rem.length };
  }

  const all = await getSyncQueueItems();
  const pending = all
    .filter((i) => i.status === 'PENDING_SYNC' || i.status === 'FAILED')
    .sort((a, b) => {
      // OFFLINE_LOGIN always synced first so audit order matches shift handoff
      if (a.queue_type === 'OFFLINE_LOGIN' && b.queue_type !== 'OFFLINE_LOGIN') return -1;
      if (a.queue_type !== 'OFFLINE_LOGIN' && b.queue_type === 'OFFLINE_LOGIN') return 1;
      return (a.created_at_local || '').localeCompare(b.created_at_local || '');
    });

  const slice = pending.slice(0, Math.min(5, Math.max(1, batchSize)));
  let synced = 0;
  let failed = 0;

  for (const item of slice) {
    item.status = 'SYNCING';
    await idbPut('sync_queue', item);
    window.dispatchEvent(new Event('balatif:pending-sync-changed'));

    try {
      const bodyPayload: Record<string, unknown> = { ...(item.payload_json || item.payload) };
      if (item.photo_blob && !bodyPayload.hmi_photo_base64) {
        bodyPayload.hmi_photo_base64 = await blobToDataUrl(item.photo_blob);
      }
      if (item.photo_sha256 && !bodyPayload.hmi_photo_sha256) {
        bodyPayload.hmi_photo_sha256 = item.photo_sha256;
      }

      await apiFetch(item.endpoint, {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      });

      item.status = 'SYNCED';
      item.synced_at_local = new Date().toISOString();
      item.last_error = undefined;
      await idbPut('sync_queue', item);
      synced += 1;
    } catch (err) {
      item.status = 'FAILED';
      item.retry_count = (item.retry_count || 0) + 1;
      item.last_error = (err as Error).message;
      await idbPut('sync_queue', item);
      failed += 1;
    }
  }

  await pruneOldSyncedBlobs().catch(() => {});
  window.dispatchEvent(new Event('balatif:pending-sync-changed'));
  const remainingList = await getPendingSyncItems();
  return { synced, failed, remaining: remainingList.length };
}

export async function retrySyncItem(clientUuid: string): Promise<void> {
  const item = await idbGet<SyncQueueItem>('sync_queue', clientUuid);
  if (!item) return;
  item.status = 'PENDING_SYNC';
  item.last_error = undefined;
  await idbPut('sync_queue', item);
  window.dispatchEvent(new Event('balatif:pending-sync-changed'));
  await syncPendingQueue(1);
}

/**
 * Hapus photo_blob dari antrean berstatus SYNCED yang sudah lebih dari 24 jam agar hemat storage tablet.
 */
export async function pruneOldSyncedBlobs(): Promise<number> {
  const all = await getSyncQueueItems();
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  let pruned = 0;
  for (const item of all) {
    if (item.status === 'SYNCED' && item.photo_blob) {
      const ts = Date.parse(item.synced_at_local || item.created_at_local || '');
      if (!Number.isNaN(ts) && ts < cutoff) {
        item.photo_blob = null;
        await idbPut('sync_queue', item);
        pruned += 1;
      }
    }
  }
  return pruned;
}

/**
 * Kompresi foto layar HMI di browser: lebar maksimal 1280px, JPEG quality 0.75 (~150-250 KB), + SHA-256.
 */
export async function compressHmiPhoto(file: File): Promise<{
  blob: Blob;
  base64: string;
  filename: string;
  sizeBytes: number;
  photoSha256: string;
}> {
  const dataUrl = await blobToDataUrl(file);

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Gagal membaca gambar foto layar HMI'));
    el.src = dataUrl;
  });

  const maxWidth = 1280;
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  if (width > maxWidth) {
    height = Math.round((height * maxWidth) / width);
    width = maxWidth;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas context tidak tersedia untuk kompresi foto');
  }
  ctx.drawImage(img, 0, 0, width, height);

  const toJpegBlob = (q: number) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Gagal mengompresi foto JPEG'))),
        'image/jpeg',
        q
      );
    });

  let blob = await toJpegBlob(0.75);
  if (blob.size > 280 * 1024) {
    blob = await toJpegBlob(0.6);
  }

  const [base64, photoSha256] = await Promise.all([
    blobToDataUrl(blob),
    computeBlobSha256(blob),
  ]);

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'hmi_photo';
  return {
    blob,
    base64,
    filename: `${baseName}.jpg`,
    sizeBytes: blob.size,
    photoSha256,
  };
}
