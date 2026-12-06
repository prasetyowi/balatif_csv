import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch, getToken, setToken } from '../lib/api';
import { AuthUser, MenuNode, MenuPermissions } from '../types';

type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';

interface AuthContextValue {
  user: AuthUser | null;
  menus: MenuNode[];
  flatMenus: Array<Omit<MenuNode, 'children'>>;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshMenus: () => Promise<void>;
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
    } catch {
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
      value={{ user, menus, flatMenus, loading, login, logout, refreshMenus, can }}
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
