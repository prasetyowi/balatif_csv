import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch, getToken, setToken } from '../lib/api';
import {
  cacheOfflineUserSession,
  enqueuePendingSync,
  refreshOfflineProductionBundle,
  registerOfflinePinSecret,
  verifyOfflineUserLogin,
} from '../lib/offlineDb';
import { AuthUser, MenuNode, MenuPermissions } from '../types';

type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';

interface AuthContextValue {
  user: AuthUser | null;
  menus: MenuNode[];
  flatMenus: Array<Omit<MenuNode, 'children'>>;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  switchOfflineUser: (username: string, password: string, shift?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshMenus: () => Promise<void>;
  refreshSession: () => Promise<void>;
  can: (menuCode: string, action: PermissionAction) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [menus, setMenus] = useState<MenuNode[]>([]);
  const [flatMenus, setFlatMenus] = useState<Array<Omit<MenuNode, 'children'>>>([]);
  const [loading, setLoading] = useState(true);

  const loadSession = async () => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const [meRes, menuRes] = await Promise.all([
        apiFetch<{ user: AuthUser }>('/api/auth/me'),
        apiFetch<{ menus: MenuNode[]; flat_menus: Array<Omit<MenuNode, 'children'>> }>(
          '/api/auth/my-menus'
        ),
      ]);
      setUser(meRes.user);
      setMenus(menuRes.menus);
      setFlatMenus(menuRes.flat_menus);
      refreshOfflineProductionBundle().catch(() => {});
    } catch {
      if (!navigator.onLine) {
        const cachedUserRaw = localStorage.getItem('balatif_offline_active_user');
        if (cachedUserRaw) {
          try {
            const parsed = JSON.parse(cachedUserRaw);
            setUser(parsed.user);
            setMenus(parsed.menus || []);
            setFlatMenus(parsed.flat_menus || []);
            return;
          } catch {
            // fall through
          }
        }
      }
      setToken(null);
      setUser(null);
      setMenus([]);
      setFlatMenus([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSession();
  }, []);

  const login = async (username: string, password: string) => {
    try {
      const res = await apiFetch<{
        token: string;
        user: AuthUser;
        menus: MenuNode[];
        flat_menus: Array<Omit<MenuNode, 'children'>>;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setToken(res.token);
      setUser(res.user);
      setMenus(res.menus);
      setFlatMenus(res.flat_menus);
      localStorage.setItem(
        'balatif_offline_active_user',
        JSON.stringify({ user: res.user, menus: res.menus, flat_menus: res.flat_menus })
      );
      await cacheOfflineUserSession(username, password, res).catch(() => {});
      await registerOfflinePinSecret(password).catch(() => {});
      refreshOfflineProductionBundle().catch(() => {});
    } catch (err) {
      if (!navigator.onLine || (err instanceof TypeError && /fetch|network/i.test(err.message))) {
        const offlineRec = await verifyOfflineUserLogin(username, password);
        if (offlineRec && offlineRec.user) {
          const resolvedMenus = offlineRec.menus && offlineRec.menus.length > 0 ? offlineRec.menus : menus;
          const resolvedFlatMenus =
            offlineRec.flat_menus && offlineRec.flat_menus.length > 0 ? offlineRec.flat_menus : flatMenus;
          if (offlineRec.token) setToken(offlineRec.token);
          setUser(offlineRec.user);
          setMenus(resolvedMenus);
          setFlatMenus(resolvedFlatMenus);
          localStorage.setItem(
            'balatif_offline_active_user',
            JSON.stringify({
              user: offlineRec.user,
              menus: resolvedMenus,
              flat_menus: resolvedFlatMenus,
            })
          );
          await enqueuePendingSync(
            'OFFLINE_LOGIN',
            '/api/production/offline-sync/login-log',
            {
              username: offlineRec.user.username,
              actor_username: offlineRec.user.username,
              role_code: offlineRec.user.role_code,
              offline_login_at: new Date().toISOString(),
            },
            undefined,
            { actor_username: offlineRec.user.username }
          ).catch(() => {});
          return;
        }
        throw new Error(
          'Mode Offline: Kredensial belum pernah tersimpan di tablet ini atau kata sandi salah.'
        );
      }
      throw err;
    }
  };

  const switchOfflineUser = async (username: string, password: string, shift?: string) => {
    const offlineRec = await verifyOfflineUserLogin(username, password);
    if (!offlineRec || !offlineRec.user) {
      throw new Error(
        'Verifikasi Offline Gagal: Username/PIN belum tersinkron di tablet ini atau kata sandi salah.'
      );
    }
    const resolvedMenus = offlineRec.menus && offlineRec.menus.length > 0 ? offlineRec.menus : menus;
    const resolvedFlatMenus =
      offlineRec.flat_menus && offlineRec.flat_menus.length > 0 ? offlineRec.flat_menus : flatMenus;
    if (offlineRec.token) setToken(offlineRec.token);
    setUser(offlineRec.user);
    setMenus(resolvedMenus);
    setFlatMenus(resolvedFlatMenus);
    localStorage.setItem(
      'balatif_offline_active_user',
      JSON.stringify({
        user: offlineRec.user,
        menus: resolvedMenus,
        flat_menus: resolvedFlatMenus,
      })
    );
    await enqueuePendingSync(
      'OFFLINE_LOGIN',
      '/api/production/offline-sync/login-log',
      {
        username: offlineRec.user.username,
        actor_username: offlineRec.user.username,
        role_code: offlineRec.user.role_code,
        shift: shift || null,
        offline_login_at: new Date().toISOString(),
      },
      undefined,
      { actor_username: offlineRec.user.username }
    );
  };

  const logout = async () => {
    try {
      if (getToken()) {
        await apiFetch('/api/auth/logout', { method: 'POST' });
      }
    } catch {
      // ignore logout network errors
    } finally {
      setToken(null);
      setUser(null);
      setMenus([]);
      setFlatMenus([]);
    }
  };

  const refreshMenus = async () => {
    const menuRes = await apiFetch<{
      menus: MenuNode[];
      flat_menus: Array<Omit<MenuNode, 'children'>>;
    }>('/api/auth/my-menus');
    setMenus(menuRes.menus);
    setFlatMenus(menuRes.flat_menus);
  };

  const can = (menuCode: string, action: PermissionAction): boolean => {
    const node = flatMenus.find((m) => m.menu_code === menuCode);
    if (!node) return false;
    const key = `can_${action}` as keyof MenuPermissions;
    return Boolean(node.permissions[key]);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        menus,
        flatMenus,
        loading,
        login,
        switchOfflineUser,
        logout,
        refreshMenus,
        refreshSession: loadSession,
        can,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
