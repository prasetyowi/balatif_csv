"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.computeCalibrationStatus = computeCalibrationStatus;
exports.resolveCalibrationOnTestDate = resolveCalibrationOnTestDate;
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const zod_1 = require("zod");
const database_1 = require("../../config/database");
const env_1 = require("../../config/env");
const auth_1 = require("../../middleware/auth");
const rbac_1 = require("../../middleware/rbac");
const approvalService_1 = require("../approvals/approvalService");
const auditService_1 = require("../trails/auditService");
const time_1 = require("../../utils/time");
const router = (0, express_1.Router)();
const upload = (0, multer_1.default)({ storage: multer_1.default.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const createCalibrationSchema = zod_1.z.object({
    machine_id: zod_1.z.string().uuid(),
    qualification_type: zod_1.z.enum(['IQ', 'OQ', 'PQ', 'IQ/OQ/PQ', 'KALIBRASI_BERKALA']),
    last_qualification_date: zod_1.z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    next_qualification_date: zod_1.z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    engineer_name: zod_1.z.string().min(2).max(150),
    vendor_name: zod_1.z.string().min(2).max(150),
    certificate_no: zod_1.z.string().min(2).max(120),
    notes: zod_1.z.string().max(500).nullable().optional(),
});
const approvalDecisionSchema = zod_1.z.object({
    decision: zod_1.z.enum(['APPROVE', 'REJECT']),
    comment: zod_1.z.string().min(3).max(1000).optional(),
    decision_note: zod_1.z.string().min(3).max(1000).optional(),
});
function computeCalibrationStatus(nextDateVal, approvalStatus, refDateVal = (0, time_1.formatWibDateOnly)()) {
    const ref = new Date(`${(0, time_1.toDateOnlyStr)(refDateVal)}T00:00:00Z`).getTime();
    const next = new Date(`${(0, time_1.toDateOnlyStr)(nextDateVal)}T00:00:00Z`).getTime();
    const days = Math.ceil((next - ref) / 86400000);
    if (approvalStatus === 'REJECTED')
        return { status: 'REJECTED', days_remaining: days };
    if (approvalStatus !== 'APPROVED')
        return { status: 'PENDING_APPROVAL', days_remaining: days };
    if (days < 0)
        return { status: 'EXPIRED', days_remaining: days };
    if (days <= 30)
        return { status: 'DUE_SOON', days_remaining: days };
    return { status: 'VALID', days_remaining: days };
}
function resolveCalibrationOnTestDate(approvedCalibrations, machineId, testDateOnly) {
    // Only consider approved calibrations performed on or before the test date (no future certificate fallback)
    const matchingCal = approvedCalibrations.find((c) => c.machine_id === machineId && (0, time_1.toDateOnlyStr)(c.last_qualification_date) <= testDateOnly);
    if (!matchingCal) {
        return { status: 'NO_CALIBRATION_RECORD', certificate_no: null, valid_until: null };
    }
    const calc = computeCalibrationStatus(matchingCal.next_qualification_date, matchingCal.approval_status, testDateOnly);
    return {
        status: calc.status === 'EXPIRED' ? 'EXPIRED_ON_TEST_DATE' : 'VALID_ON_TEST_DATE',
        certificate_no: matchingCal.certificate_no || null,
        valid_until: (0, time_1.toDateOnlyStr)(matchingCal.next_qualification_date),
    };
}
router.get('/', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('LAB_CALIBRATIONS', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'next_qualification_date', 'ASC', 50, 200);
        const where = ['c.security_level <= @maxSec'];
        const params = { maxSec: req.user.security_level };
        if (dt.search) {
            where.push(`(LOWER(m.machine_code) LIKE LOWER(@q)
            OR LOWER(m.machine_name) LIKE LOWER(@q)
            OR LOWER(m.brand_model) LIKE LOWER(@q)
            OR LOWER(c.certificate_no) LIKE LOWER(@q)
            OR LOWER(c.engineer_name) LIKE LOWER(@q)
            OR LOWER(c.vendor_name) LIKE LOWER(@q)
            OR LOWER(COALESCE(pic.full_name, '')) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const sortMap = {
            next_qualification_date: `c.next_qualification_date ${dt.sortDir}, c.lab_calibrations_id DESC`,
            last_qualification_date: `c.last_qualification_date ${dt.sortDir}`,
            machine_code: `m.machine_code ${dt.sortDir}`,
            approval_status: `c.approval_status ${dt.sortDir}`,
            engineer_name: `c.engineer_name ${dt.sortDir}`,
            created_at: `c.created_at ${dt.sortDir}`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.next_qualification_date;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `c.*, m.machine_code, m.machine_name, m.brand_model, m.generation_tag,
                    m.pic_user_id, pic.full_name AS pic_name,
                    u.full_name AS submitted_by_name,
                    ta.trx_approvals_id AS pending_approval_id,
                    ta.required_approval_level AS pending_approval_level`,
            fromWhereSql: `FROM lab_calibrations c
                       INNER JOIN mst_machines m ON m.mst_machines_id = c.machine_id
                       INNER JOIN mst_users u ON u.mst_users_id = c.submitted_by_id
                       LEFT JOIN mst_users pic ON pic.mst_users_id = m.pic_user_id
                       LEFT JOIN trx_approvals ta
                         ON ta.entity_type = 'LAB_CALIBRATION'
                        AND ta.entity_id = c.lab_calibrations_id
                        AND ta.status = 'PENDING'
                       WHERE ${where.join(' AND ')}`,
            orderBySql,
            params,
            page: dt.page,
            limit: dt.limit,
        });
        const enriched = paged.rows.map((r) => {
            const calc = computeCalibrationStatus(r.next_qualification_date, r.approval_status);
            return {
                ...r,
                last_qualification_date: (0, time_1.toDateOnlyStr)(r.last_qualification_date),
                next_qualification_date: (0, time_1.toDateOnlyStr)(r.next_qualification_date),
                computed_status: calc.status,
                days_remaining: calc.days_remaining,
            };
        });
        res.json({
            data: enriched,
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
router.post('/', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('LAB_CALIBRATIONS', 'create'), upload.single('certificate'), async (req, res) => {
    try {
        const parsed = createCalibrationSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Data kalibrasi tidak valid', details: parsed.error.flatten() });
            return;
        }
        const d = parsed.data;
        const db = await (0, database_1.getDb)();
        const machine = await db.queryOne(`SELECT mst_machines_id, machine_code, area FROM mst_machines WHERE mst_machines_id = @id`, { id: d.machine_id });
        if (!machine || machine.area !== 'LAB') {
            res.status(400).json({ error: 'Mesin harus terdaftar sebagai instrumen area LAB' });
            return;
        }
        let certPath = null;
        let certSha = null;
        if (req.file && req.file.buffer.length > 0) {
            certSha = crypto_1.default.createHash('sha256').update(req.file.buffer).digest('hex');
            fs_1.default.mkdirSync(env_1.env.certStorageDir, { recursive: true });
            const safeName = `${certSha.slice(0, 12)}_${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
            const fullPath = path_1.default.join(env_1.env.certStorageDir, safeName);
            if (!fs_1.default.existsSync(fullPath)) {
                fs_1.default.writeFileSync(fullPath, req.file.buffer, { flag: 'wx' });
                try {
                    fs_1.default.chmodSync(fullPath, 0o444);
                }
                catch {
                    // ignore on unsupported FS
                }
            }
            certPath = safeName;
        }
        const now = (0, time_1.formatWibTimestamp)();
        const id = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('lab_calibrations', {
                machine_id: d.machine_id,
                qualification_type: d.qualification_type,
                last_qualification_date: d.last_qualification_date,
                next_qualification_date: d.next_qualification_date,
                engineer_name: d.engineer_name.trim(),
                vendor_name: d.vendor_name.trim(),
                certificate_no: d.certificate_no.trim(),
                certificate_file_path: certPath,
                certificate_sha256: certSha,
                approval_status: 'PENDING_SPV',
                submitted_by_id: req.user.mst_users_id,
                security_level: 1,
                notes: d.notes ?? null,
                created_at: now,
                updated_at: now,
            });
            await approvalService_1.ApprovalService.enqueueStep({
                entity_type: 'LAB_CALIBRATION',
                entity_id: newId,
                submitted_by_id: req.user.mst_users_id,
                required_approval_level: 1,
                step_order: 1,
                note: `Kalibrasi ${machine.machine_code} (${d.certificate_no})`,
            }, tx);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'LAB_CALIBRATIONS',
                action_type: 'CREATE',
                entity_type: 'lab_calibrations',
                entity_id: newId,
                new_values: { ...d, machine_code: machine.machine_code, certificate_sha256: certSha },
                notes: `Pengajuan catatan kalibrasi ${machine.machine_code} (${d.certificate_no})`,
            }, tx);
            return newId;
        });
        res.status(201).json({ lab_calibrations_id: id, approval_status: 'PENDING_SPV' });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/:id/approve', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('LAB_CALIBRATIONS', 'approve'), (0, rbac_1.requireApprovalLevel)(1), async (req, res) => {
    try {
        const id = String(req.params.id);
        const parsed = approvalDecisionSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Keputusan dan komentar approval wajib diisi' });
            return;
        }
        const db = await (0, database_1.getDb)();
        const pending = await db.queryOne(`SELECT trx_approvals_id FROM trx_approvals WHERE entity_type = 'LAB_CALIBRATION' AND entity_id = @id AND status = 'PENDING'`, { id });
        if (!pending) {
            res.status(400).json({ error: 'Tidak ada langkah approval PENDING untuk kalibrasi ini' });
            return;
        }
        const note = parsed.data.decision_note || parsed.data.comment || 'Disetujui';
        const result = await approvalService_1.ApprovalService.processDecision(pending.trx_approvals_id, parsed.data.decision, note, req.user, req.clientIp || '127.0.0.1');
        res.json({ ok: true, lab_calibrations_id: id, approval_status: result.entity_status });
    }
    catch (err) {
        if (err instanceof approvalService_1.ApprovalError) {
            res.status(err.statusCode).json({ error: err.message });
            return;
        }
        res.status(500).json({ error: err.message });
    }
});
router.get('/:id/certificate', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('LAB_CALIBRATIONS', 'view'), async (req, res) => {
    try {
        const id = String(req.params.id);
        const db = await (0, database_1.getDb)();
        const cal = await db.queryOne(`SELECT certificate_file_path FROM lab_calibrations WHERE lab_calibrations_id = @id`, { id });
        if (!cal || !cal.certificate_file_path) {
            res.status(404).json({ error: 'Sertifikat PDF belum diunggah' });
            return;
        }
        const fullPath = path_1.default.resolve(env_1.env.certStorageDir, cal.certificate_file_path);
        if (!fullPath.startsWith(env_1.env.certStorageDir) || !fs_1.default.existsSync(fullPath)) {
            res.status(404).json({ error: 'Berkas sertifikat tidak ditemukan' });
            return;
        }
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline');
        res.send(fs_1.default.readFileSync(fullPath));
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
exports.default = router;
