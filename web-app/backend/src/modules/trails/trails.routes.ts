import { Router, Request, Response } from 'express';
import { requireAuth } from '../../middleware/auth';
import { requireMenuPermission } from '../../middleware/rbac';
import {
  generateAuditExcelBuffer,
  generateAuditPdfBuffer,
  queryAuditTrails,
  queryAuditTrailsPaged,
  recordAudit,
} from './auditService';

const router = Router();

// Strictly READ-ONLY & EXPORT ONLY (ALCOA+ Immutable Audit Trail)
// Update/Delete routes are intentionally prohibited and omitted.

router.get(
  '/',
  requireAuth,
  requireMenuPermission('SYS_AUDIT_TRAILS', 'view'),
  async (req: Request, res: Response) => {
    try {
      const paged = await queryAuditTrailsPaged({
        date_from: req.query.date_from as string | undefined,
        date_to: req.query.date_to as string | undefined,
        actor_username: req.query.actor_username as string | undefined,
        module_name: req.query.module_name as string | undefined,
        action_type: req.query.action_type as string | undefined,
        entity_type: req.query.entity_type as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        sort_by: req.query.sort_by as string | undefined,
        sort_dir: req.query.sort_dir as string | undefined,
        limit: req.query.limit ? Number(req.query.limit) : 50,
      });
      res.json({
        data: paged.rows,
        count: paged.rows.length,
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

router.get(
  '/export/excel',
  requireAuth,
  requireMenuPermission('SYS_AUDIT_TRAILS', 'export'),
  async (req: Request, res: Response) => {
    try {
      const rows = await queryAuditTrails({
        date_from: req.query.date_from as string | undefined,
        date_to: req.query.date_to as string | undefined,
        actor_username: req.query.actor_username as string | undefined,
        module_name: req.query.module_name as string | undefined,
        action_type: req.query.action_type as string | undefined,
        search: req.query.search as string | undefined,
        limit: 2000,
      });
      const buffer = await generateAuditExcelBuffer(rows);

      await recordAudit({
        actor_user_id: req.user!.mst_users_id,
        actor_username: req.user!.username,
        actor_role: req.user!.role_code,
        ip_address: req.clientIp || '127.0.0.1',
        module_name: 'AUDIT_TRAIL',
        action_type: 'EXPORT',
        entity_type: 'sys_audit_trails',
        notes: `Ekspor Excel Audit Trail (${rows.length} baris)`,
      });

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="balatif_audit_trail.xlsx"'
      );
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.get(
  '/export/pdf',
  requireAuth,
  requireMenuPermission('SYS_AUDIT_TRAILS', 'export'),
  async (req: Request, res: Response) => {
    try {
      const rows = await queryAuditTrails({
        date_from: req.query.date_from as string | undefined,
        date_to: req.query.date_to as string | undefined,
        actor_username: req.query.actor_username as string | undefined,
        module_name: req.query.module_name as string | undefined,
        action_type: req.query.action_type as string | undefined,
        search: req.query.search as string | undefined,
        limit: 500,
      });
      const buffer = await generateAuditPdfBuffer(
        rows,
        `${req.user!.full_name} (${req.user!.username})`
      );

      await recordAudit({
        actor_user_id: req.user!.mst_users_id,
        actor_username: req.user!.username,
        actor_role: req.user!.role_code,
        ip_address: req.clientIp || '127.0.0.1',
        module_name: 'AUDIT_TRAIL',
        action_type: 'EXPORT',
        entity_type: 'sys_audit_trails',
        notes: `Ekspor PDF Audit Trail (${rows.length} baris)`,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="balatif_audit_trail.pdf"'
      );
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

export default router;
