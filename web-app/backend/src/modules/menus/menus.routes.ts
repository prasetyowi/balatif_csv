import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDb, parseDataTableQuery, queryPaged, withTransaction } from '../../config/database';
import { requireAuth } from '../../middleware/auth';
import { requireMenuPermission } from '../../middleware/rbac';
import { recordAudit } from '../trails/auditService';
import { formatWibTimestamp } from '../../utils/time';

const router = Router();

const menuSchema = z.object({
  parent_id: z.string().uuid().nullable().optional(),
  menu_level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  menu_code: z.string().min(2).max(80),
  menu_name: z.string().min(2).max(120),
  route_path: z.string().min(1).max(200),
  icon_name: z.string().max(60).nullable().optional(),
  sort_order: z.number().int().default(0),
  is_active: z.boolean().optional().default(true),
});

function buildTree<T extends { mst_menus_id: string; parent_id: string | null; children?: T[] }>(
  rows: T[]
): T[] {
  const map = new Map<string, T>();
  const roots: T[] = [];
  for (const r of rows) {
    map.set(r.mst_menus_id, { ...r, children: [] });
  }
  for (const node of map.values()) {
    if (node.parent_id && map.has(node.parent_id)) {
      map.get(node.parent_id)!.children!.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

router.get(
  '/',
  requireAuth,
  requireMenuPermission('MASTER_MENUS', 'view'),
  async (req: Request, res: Response) => {
    try {
      const db = await getDb();
      const dt = parseDataTableQuery(req.query, 'hierarchy', 'ASC', 50, 200);
      const where: string[] = ['1=1'];
      const params: Record<string, unknown> = {};
      if (dt.search) {
        where.push(
          `(LOWER(menu_code) LIKE LOWER(@q)
            OR LOWER(menu_name) LIKE LOWER(@q)
            OR LOWER(route_path) LIKE LOWER(@q))`
        );
        params.q = `%${dt.search}%`;
      }
      const sortMap: Record<string, string> = {
        hierarchy: `menu_level ${dt.sortDir}, sort_order ASC, mst_menus_id ASC`,
        menu_code: `menu_code ${dt.sortDir}`,
        menu_name: `menu_name ${dt.sortDir}`,
        sort_order: `sort_order ${dt.sortDir}, menu_level ASC`,
      };
      const orderBySql = sortMap[dt.sortBy] || sortMap.hierarchy;

      const paged = await queryPaged<{
        mst_menus_id: string;
        parent_id: string | null;
        menu_level: number;
        menu_code: string;
        menu_name: string;
        route_path: string;
        icon_name: string | null;
        sort_order: number;
        is_active: number | boolean;
      }>(db, {
        selectSql: `mst_menus_id, parent_id, menu_level, menu_code, menu_name, route_path, icon_name, sort_order, is_active`,
        fromWhereSql: `FROM mst_menus WHERE ${where.join(' AND ')}`,
        orderBySql,
        params,
        page: dt.page,
        limit: dt.limit,
      });
      const normalized = paged.rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) }));
      res.json({
        flat: normalized,
        tree: buildTree(normalized),
        total: paged.total,
        page: paged.page,
        limit: paged.limit,
        total_pages: paged.total_pages,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.post(
  '/',
  requireAuth,
  requireMenuPermission('MASTER_MENUS', 'create'),
  async (req: Request, res: Response) => {
    try {
      const parsed = menuSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data menu tidak valid', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const code = d.menu_code.trim().toUpperCase();

      const db = await getDb();
      if (d.menu_level === 1 && d.parent_id) {
        res.status(400).json({ error: 'Menu Level 1 tidak boleh memiliki parent_id' });
        return;
      }
      if (d.menu_level > 1) {
        if (!d.parent_id) {
          res.status(400).json({ error: `Menu Level ${d.menu_level} wajib memiliki parent_id` });
          return;
        }
        const parent = await db.queryOne<{ mst_menus_id: string; menu_level: number }>(
          `SELECT mst_menus_id, menu_level FROM mst_menus WHERE mst_menus_id = @pid`,
          { pid: d.parent_id }
        );
        if (!parent || parent.menu_level !== d.menu_level - 1) {
          res.status(400).json({
            error: `Parent untuk Menu Level ${d.menu_level} harus berada pada Level ${d.menu_level - 1}`,
          });
          return;
        }
      }

      const dup = await db.queryOne(
        `SELECT mst_menus_id FROM mst_menus WHERE UPPER(menu_code) = @code`,
        { code }
      );
      if (dup) {
        res.status(409).json({ error: `Kode menu ${code} sudah ada` });
        return;
      }

      const now = formatWibTimestamp();
      const id = await withTransaction(async (tx) => {
        const newId = await tx.insert('mst_menus', {
          parent_id: d.parent_id ?? null,
          menu_level: d.menu_level,
          menu_code: code,
          menu_name: d.menu_name.trim(),
          route_path: d.route_path.trim(),
          icon_name: d.icon_name ?? null,
          sort_order: d.sort_order,
          is_active: d.is_active ? 1 : 0,
          created_at: now,
          updated_at: now,
        });

        await recordAudit(
          {
            actor_user_id: req.user!.mst_users_id,
            actor_username: req.user!.username,
            actor_role: req.user!.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'MASTER_MENUS',
            action_type: 'CREATE',
            entity_type: 'mst_menus',
            entity_id: newId,
            new_values: { ...d, menu_code: code },
            notes: `Menambah node menu Level ${d.menu_level}: ${code}`,
          },
          tx
        );
        return newId;
      });

      res.status(201).json({ mst_menus_id: id, menu_code: code });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.put(
  '/:id',
  requireAuth,
  requireMenuPermission('MASTER_MENUS', 'edit'),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const parsed = menuSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Payload menu tidak valid', details: parsed.error.flatten() });
        return;
      }
      const db = await getDb();
      const existing = await db.queryOne<Record<string, unknown>>(
        `SELECT * FROM mst_menus WHERE mst_menus_id = @id`,
        { id }
      );
      if (!existing) {
        res.status(404).json({ error: 'Menu tidak ditemukan' });
        return;
      }

      const d = parsed.data;
      const updates: string[] = [];
      const params: Record<string, unknown> = { id, updated_at: formatWibTimestamp() };
      const setField = (k: string, v: unknown) => {
        if (v !== undefined) {
          updates.push(`${k} = @${k}`);
          params[k] = v;
        }
      };

      setField('menu_name', d.menu_name?.trim());
      setField('route_path', d.route_path?.trim());
      if (d.icon_name !== undefined) setField('icon_name', d.icon_name);
      setField('sort_order', d.sort_order);
      if (d.is_active !== undefined) setField('is_active', d.is_active ? 1 : 0);

      if (updates.length === 0) {
        res.json({ ok: true, mst_menus_id: id });
        return;
      }
      updates.push('updated_at = @updated_at');

      await withTransaction(async (tx) => {
        await tx.execute(`UPDATE mst_menus SET ${updates.join(', ')} WHERE mst_menus_id = @id`, params);
        await recordAudit(
          {
            actor_user_id: req.user!.mst_users_id,
            actor_username: req.user!.username,
            actor_role: req.user!.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'MASTER_MENUS',
            action_type: 'UPDATE',
            entity_type: 'mst_menus',
            entity_id: id,
            old_values: existing,
            new_values: d,
            notes: `Update menu ${existing.menu_code}`,
          },
          tx
        );
      });

      res.json({ ok: true, mst_menus_id: id });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.delete(
  '/:id',
  requireAuth,
  requireMenuPermission('MASTER_MENUS', 'delete'),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const db = await getDb();
      const existing = await db.queryOne<Record<string, unknown>>(
        `SELECT * FROM mst_menus WHERE mst_menus_id = @id`,
        { id }
      );
      if (!existing) {
        res.status(404).json({ error: 'Menu tidak ditemukan' });
        return;
      }

      await withTransaction(async (tx) => {
        await tx.execute(
          `UPDATE mst_menus SET is_active = 0, updated_at = @now WHERE mst_menus_id = @id`,
          { id, now: formatWibTimestamp() }
        );
        await recordAudit(
          {
            actor_user_id: req.user!.mst_users_id,
            actor_username: req.user!.username,
            actor_role: req.user!.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'MASTER_MENUS',
            action_type: 'DELETE',
            entity_type: 'mst_menus',
            entity_id: id,
            old_values: { is_active: existing.is_active },
            new_values: { is_active: 0 },
            notes: `Menonaktifkan menu ${existing.menu_code}`,
          },
          tx
        );
      });

      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

export default router;
