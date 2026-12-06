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
  decision_note: z.string().min(3).max(1000),
});

router.get(
  '/inbox',
  requireAuth,
  requireMenuPermission('APPROVAL_INBOX', 'view'),
  async (req: Request, res: Response) => {
    try {
      const data = await ApprovalService.getInboxForUser(req.user!);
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
      if (!parsed.success) {
        res.status(400).json({
          error: 'Catatan penolakan (decision_note) minimal 3 karakter wajib diisi',
        });
        return;
      }
      const result = await ApprovalService.processDecision(
        String(req.params.id),
        'REJECT',
        parsed.data.decision_note,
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

export default router;
