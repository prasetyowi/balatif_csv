import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth';
import { requireApprovalLevel, requireMenuPermission } from '../../middleware/rbac';
import { ApprovalError, ApprovalService } from './approvalService';

const router = Router();

const approveBodySchema = z.object({
  decision_note: z.string().max(1000).optional(),
  comment: z.string().max(1000).optional(),
});

const rejectBodySchema = z.object({
  decision_note: z.string().min(3).max(1000).optional(),
  rejection_reason: z.string().min(5).max(1000).optional(),
  reject_type: z.enum(['REJECTED', 'OOS']).optional().default('REJECTED'),
});

router.get(
  '/inbox/count',
  requireAuth,
  async (req: Request, res: Response) => {
    try {
      const pending_count = await ApprovalService.getPendingCountForUser(req.user!);
      res.json({ pending_count });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.get(
  '/inbox',
  requireAuth,
  requireMenuPermission('APPROVAL_INBOX', 'view'),
  async (req: Request, res: Response) => {
    try {
      const data = await ApprovalService.getInboxForUser(req.user!, {
        search: req.query.search ? String(req.query.search) : undefined,
        sort_by: req.query.sort_by ? String(req.query.sort_by) : undefined,
        sort_dir: req.query.sort_dir ? String(req.query.sort_dir) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 50,
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.get(
  '/history',
  requireAuth,
  requireMenuPermission('APPROVAL_INBOX', 'view'),
  async (req: Request, res: Response) => {
    try {
      const data = await ApprovalService.getHistoryPaged({
        search: req.query.search ? String(req.query.search) : undefined,
        sort_by: req.query.sort_by ? String(req.query.sort_by) : undefined,
        sort_dir: req.query.sort_dir ? String(req.query.sort_dir) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 50,
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.post(
  '/:id/approve',
  requireAuth,
  requireApprovalLevel(1),
  async (req: Request, res: Response) => {
    try {
      const parsed = approveBodySchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Payload approval tidak valid' });
        return;
      }
      const note = parsed.data.decision_note || parsed.data.comment || 'Disetujui';
      const result = await ApprovalService.processDecision(
        String(req.params.id),
        'APPROVE',
        note,
        req.user!,
        req.clientIp || '127.0.0.1'
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof ApprovalError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.post(
  '/:id/reject',
  requireAuth,
  requireApprovalLevel(1),
  async (req: Request, res: Response) => {
    try {
      const parsed = rejectBodySchema.safeParse(req.body);
      const reasonText = parsed.success
        ? (parsed.data.rejection_reason || parsed.data.decision_note || '').trim()
        : '';
      if (!parsed.success || reasonText.length < 3) {
        res.status(400).json({
          error: 'Alasan penolakan (rejection_reason / decision_note) minimal 5 karakter wajib diisi',
        });
        return;
      }
      const result = await ApprovalService.processDecision(
        String(req.params.id),
        'REJECT',
        reasonText,
        req.user!,
        req.clientIp || '127.0.0.1',
        parsed.data.reject_type
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof ApprovalError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

export default router;
