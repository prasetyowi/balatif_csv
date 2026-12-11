"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const auth_1 = require("../../middleware/auth");
const rbac_1 = require("../../middleware/rbac");
const approvalService_1 = require("./approvalService");
const router = (0, express_1.Router)();
const approveBodySchema = zod_1.z.object({
    decision_note: zod_1.z.string().max(1000).optional(),
    comment: zod_1.z.string().max(1000).optional(),
});
const rejectBodySchema = zod_1.z.object({
    decision_note: zod_1.z.string().min(3).max(1000).optional(),
    rejection_reason: zod_1.z.string().min(5).max(1000).optional(),
    reject_type: zod_1.z.enum(['REJECTED', 'OOS']).optional().default('REJECTED'),
});
router.get('/inbox/count', auth_1.requireAuth, async (req, res) => {
    try {
        const pending_count = await approvalService_1.ApprovalService.getPendingCountForUser(req.user);
        res.json({ pending_count });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/inbox', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('APPROVAL_INBOX', 'view'), async (req, res) => {
    try {
        const data = await approvalService_1.ApprovalService.getInboxForUser(req.user, {
            search: req.query.search ? String(req.query.search) : undefined,
            sort_by: req.query.sort_by ? String(req.query.sort_by) : undefined,
            sort_dir: req.query.sort_dir ? String(req.query.sort_dir) : undefined,
            page: req.query.page ? Number(req.query.page) : 1,
            limit: req.query.limit ? Number(req.query.limit) : 50,
        });
        res.json(data);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/history', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('APPROVAL_INBOX', 'view'), async (req, res) => {
    try {
        const data = await approvalService_1.ApprovalService.getHistoryPaged({
            search: req.query.search ? String(req.query.search) : undefined,
            sort_by: req.query.sort_by ? String(req.query.sort_by) : undefined,
            sort_dir: req.query.sort_dir ? String(req.query.sort_dir) : undefined,
            page: req.query.page ? Number(req.query.page) : 1,
            limit: req.query.limit ? Number(req.query.limit) : 50,
        });
        res.json(data);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/:id/approve', auth_1.requireAuth, (0, rbac_1.requireApprovalLevel)(1), async (req, res) => {
    try {
        const parsed = approveBodySchema.safeParse(req.body || {});
        if (!parsed.success) {
            res.status(400).json({ error: 'Payload approval tidak valid' });
            return;
        }
        const note = parsed.data.decision_note || parsed.data.comment || 'Disetujui';
        const result = await approvalService_1.ApprovalService.processDecision(String(req.params.id), 'APPROVE', note, req.user, req.clientIp || '127.0.0.1');
        res.json({ ok: true, ...result });
    }
    catch (err) {
        if (err instanceof approvalService_1.ApprovalError) {
            res.status(err.statusCode).json({ error: err.message });
            return;
        }
        res.status(500).json({ error: err.message });
    }
});
router.post('/:id/reject', auth_1.requireAuth, (0, rbac_1.requireApprovalLevel)(1), async (req, res) => {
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
        const result = await approvalService_1.ApprovalService.processDecision(String(req.params.id), 'REJECT', reasonText, req.user, req.clientIp || '127.0.0.1', parsed.data.reject_type);
        res.json({ ok: true, ...result });
    }
    catch (err) {
        if (err instanceof approvalService_1.ApprovalError) {
            res.status(err.statusCode).json({ error: err.message });
            return;
        }
        res.status(500).json({ error: err.message });
    }
});
exports.default = router;
