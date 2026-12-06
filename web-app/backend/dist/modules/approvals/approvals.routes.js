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
    decision_note: zod_1.z.string().min(3).max(1000),
});
router.get('/inbox', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('APPROVAL_INBOX', 'view'), async (req, res) => {
    try {
        const data = await approvalService_1.ApprovalService.getInboxForUser(req.user);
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
        if (!parsed.success) {
            res.status(400).json({
                error: 'Catatan penolakan (decision_note) minimal 3 karakter wajib diisi',
            });
            return;
        }
        const result = await approvalService_1.ApprovalService.processDecision(String(req.params.id), 'REJECT', parsed.data.decision_note, req.user, req.clientIp || '127.0.0.1');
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
