import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDb, parseDataTableQuery, queryPaged, withTransaction } from '../../config/database';
import { requireAuth } from '../../middleware/auth';
import { requireMenuPermission } from '../../middleware/rbac';
import { recordAudit } from '../trails/auditService';
import { formatWibTimestamp } from '../../utils/time';

const router = Router();

const rolePermItemSchema = z.object({
  menu_id: z.string().uuid(),
  can_view: z.boolean(),
  can_create: z.boolean(),
  can_edit: z.boolean(),
  can_delete: z.boolean(),
  can_approve: z.boolean(),
  can_export: z.boolean(),
});

const bulkRolePermSchema = z.object({
  items: z.array(rolePermItemSchema).min(1),
});

const userOverrideItemSchema = z.object({
  menu_id: z.string().uuid(),
  can_view: z.boolean().nullable(),
  can_create: z.boolean().nullable(),
  can_edit: z.boolean().nullable(),
  can_delete: z.boolean().nullable(),
  can_approve: z.boolean().nullable(),
  can_export: z.boolean().nullable(),
});

const bulkUserOverrideSchema = z.object({
  items: z.array(userOverrideItemSchema),
});

router.get(
  '/role/:roleId',
  requireAuth,
  requireMenuPermission('MASTER_PERMISSIONS', 'view'),
  async (req: Request, res: Response) => {
    try {
      const roleId = String(req.params.roleId);
      const db = await getDb();
      const role = await db.queryOne(`SELECT * FROM mst_roles WHERE mst_roles_id = @roleId`, { roleId });
      if (!role) {
        res.status(404).json({ error: 'Role tidak ditemukan' });
        return;
      }

      const dt = parseDataTableQuery(req.query, 'hierarchy', 'ASC', 50, 200);
      const where: string[] = ['m.is_active = 1'];
      const params: Record<string, unknown> = { roleId };
      if (dt.search) {
        where.push(
          `(LOWER(m.menu_code) LIKE LOWER(@q)
            OR LOWER(m.menu_name) LIKE LOWER(@q)
            OR LOWER(m.route_path) LIKE LOWER(@q))`
        );
        params.q = `%${dt.search}%`;
      }
      const sortMap: Record<string, string> = {
        hierarchy: `m.menu_level ${dt.sortDir}, m.sort_order ASC, m.mst_menus_id ASC`,
        menu_name: `m.menu_name ${dt.sortDir}`,
        menu_code: `m.menu_code ${dt.sortDir}`,
      };
      const orderBySql = sortMap[dt.sortBy] || sortMap.hierarchy;

      const paged = await queryPaged<{
        menu_id: string;
        parent_id: string | null;
        menu_level: number;
        menu_code: string;
        menu_name: string;
        route_path: string;
        sort_order: number;
        can_view: number | boolean | null;
        can_create: number | boolean | null;
        can_edit: number | boolean | null;
        can_delete: number | boolean | null;
        can_approve: number | boolean | null;
        can_export: number | boolean | null;
      }>(db, {
        selectSql: `m.mst_menus_id AS menu_id, m.parent_id, m.menu_level, m.menu_code, m.menu_name,
                    m.route_path, m.sort_order,
                    COALESCE(p.can_view, 0) AS can_view,
                    COALESCE(p.can_create, 0) AS can_create,
                    COALESCE(p.can_edit, 0) AS can_edit,
                    COALESCE(p.can_delete, 0) AS can_delete,
                    COALESCE(p.can_approve, 0) AS can_approve,
                    COALESCE(p.can_export, 0) AS can_export`,
        fromWhereSql: `FROM mst_menus m
                       LEFT JOIN mst_role_menu_permissions p
                         ON p.menu_id = m.mst_menus_id AND p.role_id = @roleId
                       WHERE ${where.join(' AND ')}`,
        orderBySql,
        params,
        page: dt.page,
        limit: dt.limit,
      });

      const normalized = paged.rows.map((r) => ({
        ...r,
        can_view: Boolean(r.can_view),
        can_create: Boolean(r.can_create),
        can_edit: Boolean(r.can_edit),
        can_delete: Boolean(r.can_delete),
        can_approve: Boolean(r.can_approve),
        can_export: Boolean(r.can_export),
      }));

      res.json({
        role,
        matrix: normalized,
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

router.put(
  '/role/:roleId',
  requireAuth,
  requireMenuPermission('MASTER_PERMISSIONS', 'edit'),
  async (req: Request, res: Response) => {
    try {
      const roleId = String(req.params.roleId);
      const parsed = bulkRolePermSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Matriks izin tidak valid', details: parsed.error.flatten() });
        return;
      }

      const db = await getDb();
      const role = await db.queryOne<{ mst_roles_id: string; role_code: string }>(
        `SELECT mst_roles_id, role_code FROM mst_roles WHERE mst_roles_id = @roleId`,
        { roleId }
      );
      if (!role) {
        res.status(404).json({ error: 'Role tidak ditemukan' });
        return;
      }

      const previous = await db.query(
        `SELECT menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export
         FROM mst_role_menu_permissions WHERE role_id = @roleId`,
        { roleId }
      );

      const now = formatWibTimestamp();
      await withTransaction(async (tx) => {
        for (const item of parsed.data.items) {
          const exists = await tx.queryOne<{ mst_role_menu_permissions_id: string }>(
            `SELECT mst_role_menu_permissions_id FROM mst_role_menu_permissions WHERE role_id = @roleId AND menu_id = @menuId`,
            { roleId, menuId: item.menu_id }
          );
          if (exists) {
            await tx.execute(
              `UPDATE mst_role_menu_permissions
               SET can_view = @can_view, can_create = @can_create, can_edit = @can_edit,
                   can_delete = @can_delete, can_approve = @can_approve, can_export = @can_export,
                   updated_at = @now
               WHERE mst_role_menu_permissions_id = @id`,
              {
                id: exists.mst_role_menu_permissions_id,
                can_view: item.can_view ? 1 : 0,
                can_create: item.can_create ? 1 : 0,
                can_edit: item.can_edit ? 1 : 0,
                can_delete: item.can_delete ? 1 : 0,
                can_approve: item.can_approve ? 1 : 0,
                can_export: item.can_export ? 1 : 0,
                now,
              }
            );
          } else {
            await tx.insert('mst_role_menu_permissions', {
              role_id: roleId,
              menu_id: item.menu_id,
              can_view: item.can_view ? 1 : 0,
              can_create: item.can_create ? 1 : 0,
              can_edit: item.can_edit ? 1 : 0,
              can_delete: item.can_delete ? 1 : 0,
              can_approve: item.can_approve ? 1 : 0,
              can_export: item.can_export ? 1 : 0,
              updated_at: now,
            });
          }
        }

        await recordAudit(
          {
            actor_user_id: req.user!.mst_users_id,
            actor_username: req.user!.username,
            actor_role: req.user!.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'MASTER_PERMISSIONS',
            action_type: 'UPDATE',
            entity_type: 'mst_role_menu_permissions',
            entity_id: roleId,
            old_values: previous,
            new_values: parsed.data.items,
            notes: `Update matriks hak akses untuk role ${role.role_code} (${parsed.data.items.length} menu)`,
          },
          tx
        );
      });

      res.json({ ok: true, role_id: roleId, updated_count: parsed.data.items.length });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.get(
  '/user/:userId',
  requireAuth,
  requireMenuPermission('MASTER_PERMISSIONS', 'view'),
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.params.userId);
      const db = await getDb();
      const rows = await db.query(
        `SELECT menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export
         FROM mst_user_menu_overrides WHERE user_id = @userId`,
        { userId }
      );
      res.json({ data: rows });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.put(
  '/user/:userId',
  requireAuth,
  requireMenuPermission('MASTER_PERMISSIONS', 'edit'),
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.params.userId);
      const parsed = bulkUserOverrideSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Payload override tidak valid' });
        return;
      }

      const now = formatWibTimestamp();
      await withTransaction(async (tx) => {
        await tx.execute(`DELETE FROM mst_user_menu_overrides WHERE user_id = @userId`, { userId });
        for (const item of parsed.data.items) {
          const hasAnyOverride =
            item.can_view !== null ||
            item.can_create !== null ||
            item.can_edit !== null ||
            item.can_delete !== null ||
            item.can_approve !== null ||
            item.can_export !== null;
          if (!hasAnyOverride) continue;
          await tx.insert('mst_user_menu_overrides', {
            user_id: userId,
            menu_id: item.menu_id,
            can_view: item.can_view === null ? null : item.can_view ? 1 : 0,
            can_create: item.can_create === null ? null : item.can_create ? 1 : 0,
            can_edit: item.can_edit === null ? null : item.can_edit ? 1 : 0,
            can_delete: item.can_delete === null ? null : item.can_delete ? 1 : 0,
            can_approve: item.can_approve === null ? null : item.can_approve ? 1 : 0,
            can_export: item.can_export === null ? null : item.can_export ? 1 : 0,
            updated_at: now,
          });
        }

        await recordAudit(
          {
            actor_user_id: req.user!.mst_users_id,
            actor_username: req.user!.username,
            actor_role: req.user!.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'MASTER_PERMISSIONS',
            action_type: 'UPDATE',
            entity_type: 'mst_user_menu_overrides',
            entity_id: userId,
            new_values: parsed.data.items,
            notes: `Update override hak akses personal user #${userId}`,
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
