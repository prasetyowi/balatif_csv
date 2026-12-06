import React, { useEffect, useState } from 'react';
import { CheckSquare, KeyRound, Save } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { DataTableToolbar } from '../../components/DataTableToolbar';
import { SearchableSelect } from '../../components/SearchableSelect';
import { useAuth } from '../../context/AuthContext';
import { RoleRecord } from '../../types';

interface MatrixRow {
  menu_id: string;
  parent_id: string | null;
  menu_level: 1 | 2 | 3;
  menu_code: string;
  menu_name: string;
  route_path: string;
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
  can_export: boolean;
}

const ACTIONS = [
  { key: 'can_view', label: 'View' },
  { key: 'can_create', label: 'Create' },
  { key: 'can_edit', label: 'Edit' },
  { key: 'can_delete', label: 'Delete' },
  { key: 'can_approve', label: 'Approve' },
  { key: 'can_export', label: 'Export' },
] as const;

export const PermissionsPage: React.FC = () => {
  const { can, refreshMenus } = useAuth();
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [matrix, setMatrix] = useState<MatrixRow[]>([]);
  const [totalMatrix, setTotalMatrix] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('hierarchy');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadMatrix = async (
    roleId = selectedRoleId,
    nextPage = page,
    overrideSearch?: string,
    overrideSortBy?: string,
    overrideSortDir?: 'ASC' | 'DESC'
  ) => {
    if (!roleId) return;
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
      const res = await apiFetch<{
        matrix: MatrixRow[];
        total?: number;
        page?: number;
        total_pages?: number;
      }>(`/api/permissions/role/${roleId}?${p.toString()}`);
      setMatrix(res.matrix);
      setTotalMatrix(Number(res.total ?? res.matrix.length));
      setPage(Number(res.page ?? nextPage));
      setTotalPages(Number(res.total_pages ?? 1));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    apiFetch<{ data: RoleRecord[] }>('/api/users/roles')
      .then((res) => {
        setRoles(res.data);
        if (res.data.length > 0) setSelectedRoleId(res.data[0].mst_roles_id);
      })
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!selectedRoleId) return;
    setMessage('');
    loadMatrix(selectedRoleId, 1);
  }, [selectedRoleId]);

  const toggleCell = (menuId: string, key: (typeof ACTIONS)[number]['key']) => {
    setMatrix((prev) =>
      prev.map((row) =>
        row.menu_id === menuId ? { ...row, [key]: !row[key] } : row
      )
    );
  };

  /** Collects a parent menu and all its Level 2 / Level 3 descendants for bulk toggle. */
  const collectSubtreeIds = (rootId: string): Set<string> => {
    const ids = new Set<string>([rootId]);
    let added = true;
    while (added) {
      added = false;
      for (const row of matrix) {
        if (row.parent_id && ids.has(row.parent_id) && !ids.has(row.menu_id)) {
          ids.add(row.menu_id);
          added = true;
        }
      }
    }
    return ids;
  };

  const bulkToggleBranch = (rootRow: MatrixRow) => {
    const ids = collectSubtreeIds(rootRow.menu_id);
    const branchRows = matrix.filter((r) => ids.has(r.menu_id));
    const allChecked = branchRows.every((r) => r.can_view && r.can_create && r.can_edit);
    const nextVal = !allChecked;

    setMatrix((prev) =>
      prev.map((row) =>
        ids.has(row.menu_id)
          ? {
              ...row,
              can_view: nextVal,
              can_create: nextVal,
              can_edit: nextVal,
              can_delete: nextVal,
              can_approve: nextVal,
              can_export: nextVal,
            }
          : row
      )
    );
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await apiFetch(`/api/permissions/role/${selectedRoleId}`, {
        method: 'PUT',
        body: JSON.stringify({
          items: matrix.map((m) => ({
            menu_id: m.menu_id,
            can_view: m.can_view,
            can_create: m.can_create,
            can_edit: m.can_edit,
            can_delete: m.can_delete,
            can_approve: m.can_approve,
            can_export: m.can_export,
          })),
        }),
      });
      setMessage('Matriks hak akses berhasil disimpan dan dicatat ke Audit Trail.');
      await refreshMenus();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-blue-700" />
            Matriks Hak Akses (Role & Granular Menu 3 Tingkat)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Konfigurasi izin View, Create, Edit, Delete, Approve, Export per Menu, Sub Menu, dan
            Detail Sub Menu. Divalidasi langsung oleh middleware backend.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-64">
            <SearchableSelect
              value={selectedRoleId}
              options={roles.map((r) => ({
                value: r.mst_roles_id,
                label: `${r.role_name} (${r.role_code})`,
              }))}
              onChange={setSelectedRoleId}
              triggerClassName="text-sm font-semibold"
            />
          </div>
          {can('MASTER_PERMISSIONS', 'edit') && (
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-semibold shadow-sm"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Menyimpan...' : 'Simpan Matriks'}
            </button>
          )}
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

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <DataTableToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Ketik Nama Menu, Kode Menu, Route Path lalu klik Cari..."
          sortBy={sortBy}
          onSortByChange={setSortBy}
          sortOptions={[
            { value: 'hierarchy', label: 'Urut: Hierarki & Urutan' },
            { value: 'menu_name', label: 'Urut: Nama Menu' },
            { value: 'menu_code', label: 'Urut: Kode Menu' },
          ]}
          sortDir={sortDir}
          onSortDirChange={setSortDir}
          onSubmit={() => loadMatrix(selectedRoleId, 1)}
          onReset={() => {
            setSearch('');
            setSortBy('hierarchy');
            setSortDir('ASC');
            setPage(1);
            loadMatrix(selectedRoleId, 1, '', 'hierarchy', 'ASC');
          }}
          loading={loading}
          shownCount={matrix.length}
          totalCount={totalMatrix}
          page={page}
          totalPages={totalPages}
          onPageChange={(nextPage) => loadMatrix(selectedRoleId, nextPage)}
          limit={50}
        />
        <table className="w-full text-left border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
              <th className="py-3 px-4">Struktur Menu (3 Level)</th>
              <th className="py-3 px-3 text-center">Bulk Toggle</th>
              {ACTIONS.map((a) => (
                <th key={a.key} className="py-3 px-3 text-center">
                  {a.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {matrix.map((row) => (
              <tr
                key={row.menu_id}
                className={
                  row.menu_level === 1
                    ? 'bg-slate-100/80 font-semibold'
                    : row.menu_level === 2
                    ? 'bg-white'
                    : 'bg-slate-50/40'
                }
              >
                <td className="py-2.5 px-4">
                  <div
                    className="flex items-center gap-2"
                    style={{ paddingLeft: `${(row.menu_level - 1) * 20}px` }}
                  >
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-bold rounded ${
                        row.menu_level === 1
                          ? 'bg-slate-800 text-white'
                          : row.menu_level === 2
                          ? 'bg-blue-100 text-blue-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      L{row.menu_level}
                    </span>
                    <span className="text-slate-900">{row.menu_name}</span>
                    <span className="text-[11px] font-mono text-slate-400">({row.menu_code})</span>
                  </div>
                </td>
                <td className="py-2.5 px-3 text-center">
                  {row.menu_level < 3 && can('MASTER_PERMISSIONS', 'edit') && (
                    <button
                      type="button"
                      onClick={() => bulkToggleBranch(row)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold"
                      title="Toggle seluruh child menu di bawah induk ini"
                    >
                      <CheckSquare className="w-3 h-3" />
                      Toggle Cabang
                    </button>
                  )}
                </td>
                {ACTIONS.map((a) => (
                  <td key={a.key} className="py-2.5 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={row[a.key]}
                      disabled={!can('MASTER_PERMISSIONS', 'edit')}
                      onChange={() => toggleCell(row.menu_id, a.key)}
                      className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
