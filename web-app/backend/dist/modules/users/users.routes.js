"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.validatePasswordComplexity = validatePasswordComplexity;
const crypto_1 = __importDefault(require("crypto"));
const express_1 = require("express");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const zod_1 = require("zod");
const database_1 = require("../../config/database");
const auth_1 = require("../../middleware/auth");
const rbac_1 = require("../../middleware/rbac");
const auditService_1 = require("../trails/auditService");
const time_1 = require("../../utils/time");
const router = (0, express_1.Router)();
function requireSecurityLevel3(req, res, next) {
    if (!req.user || Number(req.user.security_level) < 3) {
        res.status(403).json({
            error: 'Akses ditolak: hanya pengguna Security Level 3 yang dapat mengelola data pengguna',
        });
        return;
    }
    next();
}
function validatePasswordComplexity(pw) {
    if (pw.length < 8)
        return 'Password minimal 8 karakter';
    if (!/[A-Z]/.test(pw))
        return 'Password wajib mengandung minimal 1 huruf besar';
    if (!/[a-z]/.test(pw))
        return 'Password wajib mengandung minimal 1 huruf kecil';
    if (!/[0-9]/.test(pw))
        return 'Password wajib mengandung minimal 1 angka';
    if (!/[^A-Za-z0-9]/.test(pw))
        return 'Password wajib mengandung minimal 1 karakter khusus';
    return null;
}
function buildOfflinePinHash(password) {
    const pin_salt = crypto_1.default.randomUUID();
    const pin_hash_sha256 = crypto_1.default
        .createHash('sha256')
        .update(`${pin_salt}:${password}`)
        .digest('hex');
    return { pin_salt, pin_hash_sha256 };
}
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
    role_id: zod_1.z.string().uuid().optional(),
    role: zod_1.z.string().min(2).max(50).optional(),
    department: zod_1.z.enum(['QC', 'LAB', 'PRODUKSI', 'QA', 'IT']).optional(),
    job_title: zod_1.z.string().min(2).max(100).optional(),
    security_level: zod_1.z.union([zod_1.z.literal(1), zod_1.z.literal(2), zod_1.z.literal(3)]).optional(),
    approval_level: zod_1.z.union([zod_1.z.literal(0), zod_1.z.literal(1), zod_1.z.literal(2)]).optional(),
    supervisor_id: zod_1.z.string().uuid().nullable().optional(),
    is_active: zod_1.z.boolean().optional(),
    reason_for_change: zod_1.z.string().min(5, 'Alasan perubahan wajib diisi minimal 5 karakter').max(500),
});
const changePasswordSchema = zod_1.z.object({
    current_password: zod_1.z.string().min(1, 'Password lama wajib diisi'),
    new_password: zod_1.z.string().min(8).max(128),
    confirm_password: zod_1.z.string().min(1),
});
const resetPasswordSchema = zod_1.z.object({
    temporary_password: zod_1.z.string().min(8).max(128),
    reason_for_change: zod_1.z.string().min(5, 'Alasan reset password wajib diisi minimal 5 karakter').max(500),
});
router.post('/change-password', auth_1.requireAuth, async (req, res) => {
    try {
        const parsed = changePasswordSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Input ganti password tidak valid', details: parsed.error.flatten() });
            return;
        }
        const { current_password, new_password, confirm_password } = parsed.data;
        if (new_password !== confirm_password) {
            res.status(400).json({ error: 'Konfirmasi password baru tidak cocok' });
            return;
        }
        if (new_password === current_password) {
            res.status(400).json({ error: 'Password baru tidak boleh sama dengan password lama' });
            return;
        }
        const complexityErr = validatePasswordComplexity(new_password);
        if (complexityErr) {
            res.status(400).json({ error: complexityErr });
            return;
        }
        const db = await (0, database_1.getDb)();
        const userRow = await db.queryOne(`SELECT mst_users_id, username, password_hash FROM mst_users WHERE mst_users_id = @id`, { id: req.user.mst_users_id });
        if (!userRow) {
            res.status(404).json({ error: 'Pengguna tidak ditemukan' });
            return;
        }
        const matched = await bcryptjs_1.default.compare(current_password, userRow.password_hash);
        if (!matched) {
            res.status(400).json({ error: 'Password lama tidak sesuai' });
            return;
        }
        const passwordHash = await bcryptjs_1.default.hash(new_password, 10);
        const { pin_salt, pin_hash_sha256 } = buildOfflinePinHash(new_password);
        const now = (0, time_1.formatWibTimestamp)();
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE mst_users
         SET password_hash = @pw,
             pin_salt = @salt,
             pin_hash_sha256 = @pinHash,
             must_change_password = 0,
             password_changed_at = @now,
             updated_at = @now,
             updated_by = @uname
         WHERE mst_users_id = @id`, {
                id: userRow.mst_users_id,
                pw: passwordHash,
                salt: pin_salt,
                pinHash: pin_hash_sha256,
                now,
                uname: userRow.username,
            });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'USER_SECURITY',
                action_type: 'USER_PASSWORD_CHANGED',
                entity_type: 'USER',
                entity_id: userRow.username,
                notes: `Pengguna ${userRow.username} mengganti password mandiri`,
            }, tx);
        });
        res.json({ ok: true, must_change_password: false, password_changed_at: now });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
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
router.get('/', auth_1.requireAuth, requireSecurityLevel3, (0, rbac_1.requireMenuPermission)('MASTER_USERS', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'created_at', 'ASC', 50, 200);
        const where = ['u.security_level <= @maxSecurityLevel'];
        const params = { maxSecurityLevel: req.user.security_level };
        if (req.query.role) {
            where.push('UPPER(r.role_code) = UPPER(@roleFilter)');
            params.roleFilter = String(req.query.role).trim();
        }
        if (req.query.is_active !== undefined && req.query.is_active !== '') {
            const activeFlag = String(req.query.is_active).toLowerCase();
            if (activeFlag === 'true' || activeFlag === '1') {
                where.push('u.is_active = 1');
            }
            else if (activeFlag === 'false' || activeFlag === '0') {
                where.push('u.is_active = 0');
            }
        }
        if (dt.search) {
            where.push(`(LOWER(u.full_name) LIKE LOWER(@q)
            OR LOWER(u.username) LIKE LOWER(@q)
            OR LOWER(u.email) LIKE LOWER(@q)
            OR LOWER(u.department) LIKE LOWER(@q)
            OR LOWER(u.job_title) LIKE LOWER(@q)
            OR LOWER(r.role_name) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const sortMap = {
            created_at: `u.created_at ${dt.sortDir}, u.username ASC`,
            username: `u.username ${dt.sortDir}`,
            full_name: `u.full_name ${dt.sortDir}`,
            department: `u.department ${dt.sortDir}, u.full_name ASC`,
            security_level: `u.security_level ${dt.sortDir}, u.full_name ASC`,
            approval_level: `u.approval_level ${dt.sortDir}, u.full_name ASC`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.created_at;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `u.mst_users_id, u.username, u.full_name, u.email, u.role_id,
                    r.role_code, r.role_name, u.department, u.job_title,
                    u.security_level, u.approval_level, u.supervisor_id,
                    sup.full_name AS supervisor_name, sup.username AS supervisor_username,
                    u.is_active, u.must_change_password, u.password_changed_at,
                    u.last_login_at, u.created_at, u.updated_at, u.updated_by`,
            fromWhereSql: `FROM mst_users u
                       INNER JOIN mst_roles r ON r.mst_roles_id = u.role_id
                       LEFT JOIN mst_users sup ON sup.mst_users_id = u.supervisor_id
                       WHERE ${where.join(' AND ')}`,
            orderBySql,
            params,
            page: dt.page,
            limit: dt.limit,
        });
        res.json({
            data: paged.rows,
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
router.put('/:id', auth_1.requireAuth, requireSecurityLevel3, (0, rbac_1.requireMenuPermission)('MASTER_USERS', 'edit'), async (req, res) => {
    try {
        const userId = String(req.params.id);
        const parsed = updateUserSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Payload update tidak valid (reason_for_change wajib min. 5 karakter)', details: parsed.error.flatten() });
            return;
        }
        const d = parsed.data;
        if (userId === req.user.mst_users_id && d.is_active === false) {
            res.status(400).json({ error: 'Admin tidak dapat menonaktifkan akunnya sendiri' });
            return;
        }
        const db = await (0, database_1.getDb)();
        const existing = await db.queryOne(`SELECT u.mst_users_id, u.username, u.full_name, u.email, u.role_id, r.role_code,
                u.department, u.job_title, u.security_level, u.approval_level, u.supervisor_id, u.is_active
         FROM mst_users u
         INNER JOIN mst_roles r ON r.mst_roles_id = u.role_id
         WHERE u.mst_users_id = @id`, { id: userId });
        if (!existing) {
            res.status(404).json({ error: 'Pengguna tidak ditemukan' });
            return;
        }
        let resolvedRoleId = d.role_id;
        if (!resolvedRoleId && d.role) {
            const roleRow = await db.queryOne(`SELECT mst_roles_id FROM mst_roles WHERE UPPER(role_code) = UPPER(@rc)`, { rc: d.role.trim() });
            if (!roleRow) {
                res.status(400).json({ error: `Role '${d.role}' tidak ditemukan` });
                return;
            }
            resolvedRoleId = roleRow.mst_roles_id;
        }
        const now = (0, time_1.formatWibTimestamp)();
        const updates = [];
        const params = {
            id: userId,
            updated_at: now,
            updated_by: req.user.username,
        };
        const assign = (col, val) => {
            if (val !== undefined) {
                updates.push(`${col} = @${col}`);
                params[col] = val;
            }
        };
        assign('full_name', d.full_name?.trim());
        assign('email', d.email?.trim());
        assign('role_id', resolvedRoleId);
        assign('department', d.department);
        assign('job_title', d.job_title?.trim());
        assign('security_level', d.security_level);
        assign('approval_level', d.approval_level);
        if (d.supervisor_id !== undefined)
            assign('supervisor_id', d.supervisor_id);
        if (d.is_active !== undefined)
            assign('is_active', d.is_active ? 1 : 0);
        if (updates.length === 0) {
            res.json({ ok: true, mst_users_id: userId });
            return;
        }
        updates.push('updated_at = @updated_at');
        updates.push('updated_by = @updated_by');
        const sanitizedAfter = {
            full_name: d.full_name?.trim() ?? existing.full_name,
            email: d.email?.trim() ?? existing.email,
            role_id: resolvedRoleId ?? existing.role_id,
            department: d.department ?? existing.department,
            job_title: d.job_title?.trim() ?? existing.job_title,
            security_level: d.security_level ?? existing.security_level,
            approval_level: d.approval_level ?? existing.approval_level,
            is_active: d.is_active !== undefined ? (d.is_active ? 1 : 0) : existing.is_active,
            reason_for_change: d.reason_for_change.trim(),
        };
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE mst_users SET ${updates.join(', ')} WHERE mst_users_id = @id`, params);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_USERS',
                action_type: 'USER_PROFILE_UPDATED',
                entity_type: 'mst_users',
                entity_id: userId,
                old_values: existing,
                new_values: sanitizedAfter,
                notes: `Update profil ${existing.username}: ${d.reason_for_change.trim()}`,
            }, tx);
        });
        res.json({ ok: true, mst_users_id: userId });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/:id/reset-password', auth_1.requireAuth, requireSecurityLevel3, (0, rbac_1.requireMenuPermission)('MASTER_USERS', 'edit'), async (req, res) => {
    try {
        const userId = String(req.params.id);
        const parsed = resetPasswordSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Password sementara dan alasan reset wajib diisi', details: parsed.error.flatten() });
            return;
        }
        const complexityErr = validatePasswordComplexity(parsed.data.temporary_password);
        if (complexityErr) {
            res.status(400).json({ error: complexityErr });
            return;
        }
        const db = await (0, database_1.getDb)();
        const target = await db.queryOne(`SELECT mst_users_id, username FROM mst_users WHERE mst_users_id = @id`, { id: userId });
        if (!target) {
            res.status(404).json({ error: 'Pengguna tidak ditemukan' });
            return;
        }
        const passwordHash = await bcryptjs_1.default.hash(parsed.data.temporary_password, 10);
        const { pin_salt, pin_hash_sha256 } = buildOfflinePinHash(parsed.data.temporary_password);
        const now = (0, time_1.formatWibTimestamp)();
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE mst_users
           SET password_hash = @pw,
               pin_salt = @salt,
               pin_hash_sha256 = @pinHash,
               must_change_password = 1,
               password_changed_at = @now,
               updated_at = @now,
               updated_by = @uname
           WHERE mst_users_id = @id`, {
                id: userId,
                pw: passwordHash,
                salt: pin_salt,
                pinHash: pin_hash_sha256,
                now,
                uname: req.user.username,
            });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_USERS',
                action_type: 'USER_PASSWORD_RESET',
                entity_type: 'USER',
                entity_id: target.username,
                new_values: {
                    must_change_password: true,
                    reason_for_change: parsed.data.reason_for_change.trim(),
                },
                notes: `Reset password ${target.username} oleh ${req.user.username}: ${parsed.data.reason_for_change.trim()}`,
            }, tx);
        });
        res.json({ ok: true, username: target.username, must_change_password: true });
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
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'decided_at', 'DESC', 50, 200);
        const histWhere = ["a.status IN ('APPROVED', 'REJECTED')"];
        const histParams = {};
        if (dt.search) {
            histWhere.push(`(LOWER(a.entity_type) LIKE LOWER(@q)
            OR LOWER(a.status) LIKE LOWER(@q)
            OR LOWER(COALESCE(u.full_name, '')) LIKE LOWER(@q)
            OR LOWER(COALESCE(a.comment, '')) LIKE LOWER(@q))`);
            histParams.q = `%${dt.search}%`;
        }
        const histSortMap = {
            decided_at: `a.decided_at ${dt.sortDir}`,
            entity_type: `a.entity_type ${dt.sortDir}, a.decided_at DESC`,
            approver_name: `u.full_name ${dt.sortDir}`,
            status: `a.status ${dt.sortDir}, a.decided_at DESC`,
        };
        const pagedHistory = await (0, database_1.queryPaged)(db, {
            selectSql: `a.trx_approvals_id, a.entity_type, a.entity_id, a.approval_level, a.status, a.comment, a.decided_at,
                    u.username AS approver_username, u.full_name AS approver_name`,
            fromWhereSql: `FROM trx_approvals a
                       INNER JOIN mst_users u ON u.mst_users_id = a.approver_id
                       WHERE ${histWhere.join(' AND ')}`,
            orderBySql: histSortMap[dt.sortBy] || histSortMap.decided_at,
            params: histParams,
            page: dt.page,
            limit: dt.limit,
        });
        res.json({
            pending: {
                calibrations: pendingCalibrations,
                mass_balance: pendingMassBalance,
                unmatched_lab: unmatchedLab,
            },
            history: pagedHistory.rows,
            history_total: pagedHistory.total,
            history_page: pagedHistory.page,
            history_limit: pagedHistory.limit,
            history_total_pages: pagedHistory.total_pages,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
exports.default = router;
