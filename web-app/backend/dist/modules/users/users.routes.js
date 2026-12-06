"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const zod_1 = require("zod");
const database_1 = require("../../config/database");
const auth_1 = require("../../middleware/auth");
const rbac_1 = require("../../middleware/rbac");
const auditService_1 = require("../trails/auditService");
const time_1 = require("../../utils/time");
const router = (0, express_1.Router)();
const createUserSchema = zod_1.z.object({
    username: zod_1.z.string().min(3).max(80),
    full_name: zod_1.z.string().min(2).max(150),
    email: zod_1.z.string().email().max(150),
    password: zod_1.z.string().min(6).max(128),
    role_id: zod_1.z.string().uuid(),
    department: zod_1.z.enum(['QC', 'LAB', 'PRODUKSI', 'QA', 'IT']),
    job_title: zod_1.z.string().min(2).max(100),
    security_level: zod_1.z.union([zod_1.z.literal(1), zod_1.z.literal(2), zod_1.z.literal(3)]),
    approval_level: zod_1.z.union([zod_1.z.literal(0), zod_1.z.literal(1), zod_1.z.literal(2)]),
    supervisor_id: zod_1.z.string().uuid().nullable().optional(),
    is_active: zod_1.z.boolean().optional().default(true),
});
const updateUserSchema = zod_1.z.object({
    full_name: zod_1.z.string().min(2).max(150).optional(),
    email: zod_1.z.string().email().max(150).optional(),
    password: zod_1.z.string().min(6).max(128).optional(),
    role_id: zod_1.z.string().uuid().optional(),
    department: zod_1.z.enum(['QC', 'LAB', 'PRODUKSI', 'QA', 'IT']).optional(),
    job_title: zod_1.z.string().min(2).max(100).optional(),
    security_level: zod_1.z.union([zod_1.z.literal(1), zod_1.z.literal(2), zod_1.z.literal(3)]).optional(),
    approval_level: zod_1.z.union([zod_1.z.literal(0), zod_1.z.literal(1), zod_1.z.literal(2)]).optional(),
    supervisor_id: zod_1.z.string().uuid().nullable().optional(),
    is_active: zod_1.z.boolean().optional(),
});
router.get('/roles', auth_1.requireAuth, async (_req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const roles = await db.query(`SELECT mst_roles_id, role_code, role_name, description, default_security_level, default_approval_level, is_active
         FROM mst_roles ORDER BY role_code ASC`);
        res.json({ data: roles });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('MASTER_USERS', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const rows = await db.query(`SELECT u.mst_users_id, u.username, u.full_name, u.email, u.role_id,
                r.role_code, r.role_name, u.department, u.job_title,
                u.security_level, u.approval_level, u.supervisor_id,
                sup.full_name AS supervisor_name, sup.username AS supervisor_username,
                u.is_active, u.last_login_at, u.created_at
         FROM mst_users u
         INNER JOIN mst_roles r ON r.mst_roles_id = u.role_id
         LEFT JOIN mst_users sup ON sup.mst_users_id = u.supervisor_id
         WHERE u.security_level <= @maxSecurityLevel
         ORDER BY u.created_at ASC, u.username ASC`, { maxSecurityLevel: req.user.security_level });
        res.json({ data: rows });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('MASTER_USERS', 'create'), async (req, res) => {
    try {
        const parsed = createUserSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Data pengguna tidak valid', details: parsed.error.flatten() });
            return;
        }
        const d = parsed.data;
        const username = d.username.trim();
        if (auth_1.FORBIDDEN_GENERIC_USERNAMES.has(username.toLowerCase())) {
            res.status(400).json({
                error: 'Username generik (admin/administrator/root/shared) dilarang sesuai standar CSV ALCOA+',
            });
            return;
        }
        const db = await (0, database_1.getDb)();
        const existing = await db.queryOne(`SELECT mst_users_id FROM mst_users WHERE LOWER(username) = LOWER(@username) OR LOWER(email) = LOWER(@email)`, { username, email: d.email.trim() });
        if (existing) {
            res.status(409).json({ error: 'Username atau email sudah terdaftar' });
            return;
        }
        const passwordHash = await bcryptjs_1.default.hash(d.password, 10);
        const now = (0, time_1.formatWibTimestamp)();
        const newId = await (0, database_1.withTransaction)(async (tx) => {
            const id = await tx.insert('mst_users', {
                username,
                full_name: d.full_name.trim(),
                email: d.email.trim(),
                password_hash: passwordHash,
                role_id: d.role_id,
                department: d.department,
                job_title: d.job_title.trim(),
                security_level: d.security_level,
                approval_level: d.approval_level,
                supervisor_id: d.supervisor_id ?? null,
                is_active: d.is_active ? 1 : 0,
                created_at: now,
                updated_at: now,
            });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_USERS',
                action_type: 'CREATE',
                entity_type: 'mst_users',
                entity_id: id,
                new_values: {
                    username,
                    full_name: d.full_name,
                    department: d.department,
                    security_level: d.security_level,
                    approval_level: d.approval_level,
                },
                notes: `Pembuatan akun personal ${username}`,
            }, tx);
            return id;
        });
        res.status(201).json({ mst_users_id: newId, username });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.put('/:id', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('MASTER_USERS', 'edit'), async (req, res) => {
    try {
        const userId = String(req.params.id);
        const parsed = updateUserSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Payload update tidak valid', details: parsed.error.flatten() });
            return;
        }
        const db = await (0, database_1.getDb)();
        const existing = await db.queryOne(`SELECT mst_users_id, username, full_name, email, role_id, department, job_title,
                security_level, approval_level, supervisor_id, is_active
         FROM mst_users WHERE mst_users_id = @id`, { id: userId });
        if (!existing) {
            res.status(404).json({ error: 'Pengguna tidak ditemukan' });
            return;
        }
        const d = parsed.data;
        const updates = [];
        const params = { id: userId, updated_at: (0, time_1.formatWibTimestamp)() };
        const assign = (col, val) => {
            if (val !== undefined) {
                updates.push(`${col} = @${col}`);
                params[col] = val;
            }
        };
        assign('full_name', d.full_name?.trim());
        assign('email', d.email?.trim());
        assign('role_id', d.role_id);
        assign('department', d.department);
        assign('job_title', d.job_title?.trim());
        assign('security_level', d.security_level);
        assign('approval_level', d.approval_level);
        if (d.supervisor_id !== undefined)
            assign('supervisor_id', d.supervisor_id);
        if (d.is_active !== undefined)
            assign('is_active', d.is_active ? 1 : 0);
        if (d.password) {
            assign('password_hash', await bcryptjs_1.default.hash(d.password, 10));
        }
        if (updates.length === 0) {
            res.json({ ok: true, mst_users_id: userId });
            return;
        }
        updates.push('updated_at = @updated_at');
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE mst_users SET ${updates.join(', ')} WHERE mst_users_id = @id`, params);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_USERS',
                action_type: 'UPDATE',
                entity_type: 'mst_users',
                entity_id: userId,
                old_values: existing,
                new_values: d,
                notes: `Update profil/otoritas akun ${existing.username}`,
            }, tx);
        });
        res.json({ ok: true, mst_users_id: userId });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/approvals/overview', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('MASTER_USERS_APPROVAL', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const maxSec = req.user.security_level;
        const pendingCalibrations = await db.query(`SELECT c.lab_calibrations_id, 'LAB_CALIBRATION' AS entity_type, m.machine_code, m.machine_name,
                c.qualification_type, c.certificate_no, c.approval_status, c.created_at,
                u.full_name AS submitted_by
         FROM lab_calibrations c
         INNER JOIN mst_machines m ON m.mst_machines_id = c.machine_id
         INNER JOIN mst_users u ON u.mst_users_id = c.submitted_by_id
         WHERE c.approval_status IN ('PENDING_REVIEW', 'PENDING_FINAL', 'PENDING_SPV', 'PENDING_PM')
           AND c.security_level <= @maxSec
         ORDER BY c.created_at DESC`, { maxSec });
        const pendingMassBalance = await db.query(`SELECT b.prod_batches_id, 'PROD_BATCH' AS entity_type, b.batch_no, p.product_name, m.machine_code,
                b.variance_tablets, b.approval_status, b.investigation_notes, b.recorded_at,
                u.full_name AS operator_name
         FROM prod_batches b
         INNER JOIN mst_products p ON p.mst_products_id = b.product_id
         INNER JOIN mst_machines m ON m.mst_machines_id = b.machine_id
         INNER JOIN mst_users u ON u.mst_users_id = b.operator_id
         WHERE b.approval_status IN ('ANOMALY_PENDING_APPROVAL', 'PENDING_FINAL_APPROVAL', 'PENDING_SPV', 'PENDING_PM')
           AND b.security_level <= @maxSec
         ORDER BY b.recorded_at DESC`, { maxSec });
        const unmatchedLab = await db.query(`SELECT lr.lab_results_id, 'LAB_RESULT_UNMATCHED' AS entity_type, lr.sample_name, lr.analyst_name,
                m.machine_code, lr.analyzed_at, lr.match_status
         FROM lab_results lr
         INNER JOIN mst_machines m ON m.mst_machines_id = lr.machine_id
         WHERE lr.match_status = 'UNMATCHED' AND lr.security_level <= @maxSec
         ORDER BY lr.analyzed_at DESC`, { maxSec });
        const history = await db.query(`SELECT a.trx_approvals_id, a.entity_type, a.entity_id, a.approval_level, a.status, a.comment, a.decided_at,
                u.username AS approver_username, u.full_name AS approver_name
         FROM trx_approvals a
         INNER JOIN mst_users u ON u.mst_users_id = a.approver_id
         ORDER BY a.decided_at DESC`);
        res.json({
            pending: {
                calibrations: pendingCalibrations,
                mass_balance: pendingMassBalance,
                unmatched_lab: unmatchedLab,
            },
            history,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
exports.default = router;
