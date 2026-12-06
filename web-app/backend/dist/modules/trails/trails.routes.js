"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const auth_1 = require("../../middleware/auth");
const rbac_1 = require("../../middleware/rbac");
const auditService_1 = require("./auditService");
const router = (0, express_1.Router)();
// Strictly READ-ONLY & EXPORT ONLY (ALCOA+ Immutable Audit Trail)
// Update/Delete routes are intentionally prohibited and omitted.
router.get('/', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('SYS_AUDIT_TRAILS', 'view'), async (req, res) => {
    try {
        const paged = await (0, auditService_1.queryAuditTrailsPaged)({
            date_from: req.query.date_from,
            date_to: req.query.date_to,
            actor_username: req.query.actor_username,
            module_name: req.query.module_name,
            action_type: req.query.action_type,
            entity_type: req.query.entity_type,
            search: req.query.search,
            page: req.query.page ? Number(req.query.page) : 1,
            sort_by: req.query.sort_by,
            sort_dir: req.query.sort_dir,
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/export/excel', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('SYS_AUDIT_TRAILS', 'export'), async (req, res) => {
    try {
        const rows = await (0, auditService_1.queryAuditTrails)({
            date_from: req.query.date_from,
            date_to: req.query.date_to,
            actor_username: req.query.actor_username,
            module_name: req.query.module_name,
            action_type: req.query.action_type,
            search: req.query.search,
            limit: 2000,
        });
        const buffer = await (0, auditService_1.generateAuditExcelBuffer)(rows);
        await (0, auditService_1.recordAudit)({
            actor_user_id: req.user.mst_users_id,
            actor_username: req.user.username,
            actor_role: req.user.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'AUDIT_TRAIL',
            action_type: 'EXPORT',
            entity_type: 'sys_audit_trails',
            notes: `Ekspor Excel Audit Trail (${rows.length} baris)`,
        });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="balatif_audit_trail.xlsx"');
        res.send(buffer);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/export/pdf', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('SYS_AUDIT_TRAILS', 'export'), async (req, res) => {
    try {
        const rows = await (0, auditService_1.queryAuditTrails)({
            date_from: req.query.date_from,
            date_to: req.query.date_to,
            actor_username: req.query.actor_username,
            module_name: req.query.module_name,
            action_type: req.query.action_type,
            search: req.query.search,
            limit: 500,
        });
        const buffer = await (0, auditService_1.generateAuditPdfBuffer)(rows, `${req.user.full_name} (${req.user.username})`);
        await (0, auditService_1.recordAudit)({
            actor_user_id: req.user.mst_users_id,
            actor_username: req.user.username,
            actor_role: req.user.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'AUDIT_TRAIL',
            action_type: 'EXPORT',
            entity_type: 'sys_audit_trails',
            notes: `Ekspor PDF Audit Trail (${rows.length} baris)`,
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename="balatif_audit_trail.pdf"');
        res.send(buffer);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
exports.default = router;
