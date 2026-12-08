"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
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
const upload = (0, multer_1.default)({ storage: multer_1.default.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
function getHmiPhotoDir() {
    return path_1.default.resolve(env_1.env.certStorageDir, '../hmi-photos');
}
function getOfflinePinsPath() {
    const dir = getHmiPhotoDir();
    fs_1.default.mkdirSync(dir, { recursive: true });
    return path_1.default.join(dir, '.offline_pins.json');
}
function loadOfflinePins() {
    try {
        const file = getOfflinePinsPath();
        if (!fs_1.default.existsSync(file))
            return {};
        return JSON.parse(fs_1.default.readFileSync(file, 'utf8'));
    }
    catch {
        return {};
    }
}
function saveOfflinePin(username, record) {
    const file = getOfflinePinsPath();
    const pins = loadOfflinePins();
    pins[username.toLowerCase()] = record;
    fs_1.default.writeFileSync(file, JSON.stringify(pins, null, 2), 'utf8');
}
function storeHmiPhotoReadOnly(buffer, originalName) {
    const sha256 = crypto_1.default.createHash('sha256').update(buffer).digest('hex');
    const monthDir = (0, time_1.formatWibDateOnly)().slice(0, 7);
    const rootDir = getHmiPhotoDir();
    const targetDir = path_1.default.join(rootDir, monthDir);
    fs_1.default.mkdirSync(targetDir, { recursive: true });
    const safeName = (originalName || 'hmi_photo.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileName = `${sha256.slice(0, 12)}_${safeName}`;
    let targetPath = path_1.default.join(targetDir, fileName);
    if (fs_1.default.existsSync(targetPath)) {
        const existingHash = crypto_1.default.createHash('sha256').update(fs_1.default.readFileSync(targetPath)).digest('hex');
        if (existingHash !== sha256) {
            targetPath = path_1.default.join(targetDir, `${Date.now()}_${fileName}`);
        }
        else {
            return {
                relPath: path_1.default.relative(rootDir, targetPath).replace(/\\/g, '/'),
                sha256,
            };
        }
    }
    fs_1.default.writeFileSync(targetPath, buffer, { flag: 'wx' });
    try {
        fs_1.default.chmodSync(targetPath, 0o444);
    }
    catch {
        // ignore on unsupported FS
    }
    return {
        relPath: path_1.default.relative(rootDir, targetPath).replace(/\\/g, '/'),
        sha256,
    };
}
function extractPhotoBuffer(req, body) {
    if (req.file && req.file.buffer && req.file.buffer.length > 0) {
        return {
            buffer: req.file.buffer,
            filename: req.file.originalname || 'hmi_photo.jpg',
        };
    }
    if (body.hmi_photo_base64 && typeof body.hmi_photo_base64 === 'string') {
        const raw = body.hmi_photo_base64.trim();
        if (!raw)
            return null;
        const stripped = raw.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
        const buf = Buffer.from(stripped, 'base64');
        if (buf.length === 0)
            return null;
        return {
            buffer: buf,
            filename: typeof body.hmi_photo_filename === 'string' && body.hmi_photo_filename.trim()
                ? body.hmi_photo_filename.trim()
                : 'hmi_photo.jpg',
        };
    }
    return null;
}
function parseDelimitedHmiLines(rawText) {
    const lines = rawText
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('#'));
    if (lines.length === 0)
        return [];
    const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
    const splitRow = (line) => {
        const out = [];
        let cur = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
                if (inQuotes && line[i + 1] === '"') {
                    cur += '"';
                    i++;
                }
                else {
                    inQuotes = !inQuotes;
                }
            }
            else if (ch === delimiter && !inQuotes) {
                out.push(cur.trim());
                cur = '';
            }
            else {
                cur += ch;
            }
        }
        out.push(cur.trim());
        return out;
    };
    const headers = splitRow(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const cols = splitRow(lines[i]);
        if (cols.length < 3)
            continue;
        const obj = {};
        headers.forEach((h, idx) => {
            obj[h] = cols[idx] ?? '';
        });
        rows.push(obj);
    }
    return rows;
}
const productSchema = zod_1.z.object({
    product_code: zod_1.z.string().min(2).max(50),
    product_name: zod_1.z.string().min(2).max(180),
    dosage_form: zod_1.z.string().min(2).max(60).default('TABLET'),
    std_tablet_weight_mg: zod_1.z.number().positive(),
    deviation_tolerance_pct: zod_1.z.number().min(0).max(100).default(0.1),
    punch_die_spec: zod_1.z.string().max(150).nullable().optional(),
    sop_reference: zod_1.z.string().max(100).nullable().optional(),
    is_active: zod_1.z.boolean().optional().default(true),
});
const manualLogSchema = zod_1.z.object({
    client_uuid: zod_1.z.string().min(8).max(64).nullable().optional(),
    batch_no: zod_1.z.string().min(2).max(80),
    product_id: zod_1.z.string().uuid(),
    machine_id: zod_1.z.string().uuid(),
    shift: zod_1.z.enum(['SHIFT_1', 'SHIFT_2', 'SHIFT_3']),
    inlet_temp_c: zod_1.z.number().nullable().optional(),
    outlet_temp_c: zod_1.z.number().nullable().optional(),
    rpm: zod_1.z.number().min(0).nullable().optional(),
    set_hz: zod_1.z.number().min(0).max(999.99).nullable().optional(),
    time_set_min: zod_1.z.number().int().min(0).nullable().optional(),
    run_time_min: zod_1.z.number().int().min(0).nullable().optional(),
    line_clearance_verified: zod_1.z.boolean().optional().default(false),
    manual_params_json: zod_1.z.record(zod_1.z.unknown()).nullable().optional(),
    investigation_notes: zod_1.z.string().max(1000).nullable().optional(),
    hmi_photo_base64: zod_1.z.string().nullable().optional(),
    hmi_photo_filename: zod_1.z.string().max(255).nullable().optional(),
    offline_recorded_at: zod_1.z.string().max(40).nullable().optional(),
});
const massBalanceSchema = zod_1.z.object({
    client_uuid: zod_1.z.string().min(8).max(64).nullable().optional(),
    batch_no: zod_1.z.string().min(2).max(80),
    product_id: zod_1.z.string().uuid(),
    machine_id: zod_1.z.string().uuid(),
    shift: zod_1.z.enum(['SHIFT_1', 'SHIFT_2', 'SHIFT_3']),
    raw_material_kg: zod_1.z.number().positive(),
    good_tablets: zod_1.z.number().min(0),
    reject_weight_g: zod_1.z.number().min(0),
    inlet_temp_c: zod_1.z.number().nullable().optional(),
    outlet_temp_c: zod_1.z.number().nullable().optional(),
    rpm: zod_1.z.number().min(0).nullable().optional(),
    set_hz: zod_1.z.number().min(0).max(999.99).nullable().optional(),
    time_set_min: zod_1.z.number().int().min(0).nullable().optional(),
    run_time_min: zod_1.z.number().int().min(0).nullable().optional(),
    line_clearance_verified: zod_1.z.boolean().optional().default(false),
    investigation_notes: zod_1.z.string().max(1000).nullable().optional(),
    investigation_note: zod_1.z.string().max(2000).nullable().optional(),
    linked_hmi_alarm_id: zod_1.z.string().uuid().nullable().optional(),
    hmi_photo_base64: zod_1.z.string().nullable().optional(),
    hmi_photo_filename: zod_1.z.string().max(255).nullable().optional(),
    offline_recorded_at: zod_1.z.string().max(40).nullable().optional(),
});
const approveMassBalanceSchema = zod_1.z.object({
    decision: zod_1.z.enum(['APPROVE', 'REJECT']),
    comment: zod_1.z.string().min(3).max(1000).optional(),
    decision_note: zod_1.z.string().min(3).max(1000).optional(),
});
const hmiLogEntrySchema = zod_1.z.object({
    machine_code: zod_1.z.string().min(2).max(50),
    batch_no: zod_1.z.string().min(2).max(80),
    log_type: zod_1.z.enum(['COUNTER', 'ALARM_HISTORY', 'AUDIT_CONTROL']),
    event_code: zod_1.z.string().max(80).nullable().optional(),
    description: zod_1.z.string().min(2).max(500),
    counter_value: zod_1.z.number().nullable().optional(),
    production_rate: zod_1.z.number().nullable().optional(),
    event_time: zod_1.z.string().min(10),
    raw_payload_json: zod_1.z.unknown().optional(),
});
const hmiSyncPayloadSchema = zod_1.z.object({
    logs: zod_1.z.array(hmiLogEntrySchema).min(1),
    source_type: zod_1.z.enum(['AGENT', 'USB_UPLOAD']).optional().default('AGENT'),
    source_file_sha256: zod_1.z.string().max(64).nullable().optional(),
});
// 8A: Master Produk & SOP Bobot Standar (2-tier approval on create/edit)
router.get('/products', auth_1.requireAuth, async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'product_code', 'ASC', 50, 200);
        const where = [];
        const params = {};
        if (req.query.approved_only === 'true') {
            where.push("p.approval_status = 'APPROVED'");
        }
        if (dt.search) {
            where.push(`(LOWER(p.product_code) LIKE LOWER(@q)
          OR LOWER(p.product_name) LIKE LOWER(@q)
          OR LOWER(p.dosage_form) LIKE LOWER(@q)
          OR LOWER(COALESCE(p.sop_reference, '')) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
        const sortMap = {
            product_code: `p.product_code ${dt.sortDir}`,
            product_name: `p.product_name ${dt.sortDir}`,
            dosage_form: `p.dosage_form ${dt.sortDir}`,
            std_tablet_weight_mg: `p.std_tablet_weight_mg ${dt.sortDir}`,
            approval_status: `p.approval_status ${dt.sortDir}`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.product_code;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `p.*,
                  sub.full_name AS submitted_by_name,
                  rev.full_name AS reviewed_by_name,
                  app.full_name AS approved_by_name,
                  ta.trx_approvals_id AS pending_approval_id,
                  ta.required_approval_level AS pending_approval_level`,
            fromWhereSql: `FROM mst_products p
                     LEFT JOIN mst_users sub ON sub.mst_users_id = p.submitted_by_id
                     LEFT JOIN mst_users rev ON rev.mst_users_id = p.reviewed_by_id
                     LEFT JOIN mst_users app ON app.mst_users_id = p.approved_by_id
                     LEFT JOIN trx_approvals ta
                       ON ta.entity_type = 'MST_PRODUCT'
                      AND ta.entity_id = p.mst_products_id
                      AND ta.status = 'PENDING'
                     ${whereSql}`,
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
router.post('/products', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('MASTER_PRODUCTS', 'create'), async (req, res) => {
    try {
        const parsed = productSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Data produk SOP tidak valid', details: parsed.error.flatten() });
            return;
        }
        const d = parsed.data;
        const code = d.product_code.trim().toUpperCase();
        const db = await (0, database_1.getDb)();
        const dup = await db.queryOne(`SELECT mst_products_id FROM mst_products WHERE UPPER(product_code) = @code`, { code });
        if (dup) {
            res.status(409).json({ error: `Kode produk ${code} sudah terdaftar` });
            return;
        }
        const now = (0, time_1.formatWibTimestamp)();
        const id = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('mst_products', {
                product_code: code,
                product_name: d.product_name.trim(),
                dosage_form: d.dosage_form.trim().toUpperCase(),
                std_tablet_weight_mg: Number(d.std_tablet_weight_mg.toFixed(2)),
                deviation_tolerance_pct: Number(d.deviation_tolerance_pct.toFixed(2)),
                punch_die_spec: d.punch_die_spec ?? null,
                sop_reference: d.sop_reference ?? null,
                approval_status: 'PENDING_SPV',
                submitted_by_id: req.user.mst_users_id,
                is_active: d.is_active ? 1 : 0,
                created_at: now,
                updated_at: now,
            });
            await approvalService_1.ApprovalService.enqueueStep({
                entity_type: 'MST_PRODUCT',
                entity_id: newId,
                submitted_by_id: req.user.mst_users_id,
                required_approval_level: 1,
                step_order: 1,
                note: `Persetujuan SOP Produk baru ${code} (${d.std_tablet_weight_mg} mg)`,
            }, tx);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_PRODUCTS',
                action_type: 'CREATE',
                entity_type: 'mst_products',
                entity_id: newId,
                new_values: { ...d, product_code: code, approval_status: 'PENDING_SPV' },
                notes: `Menambah master SOP produk ${code} (menunggu approval bertingkat)`,
            }, tx);
            return newId;
        });
        res.status(201).json({ mst_products_id: id, product_code: code, approval_status: 'PENDING_SPV' });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.put('/products/:id', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('MASTER_PRODUCTS', 'edit'), async (req, res) => {
    try {
        const id = String(req.params.id);
        const parsed = productSchema.partial().safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Payload produk tidak valid' });
            return;
        }
        const db = await (0, database_1.getDb)();
        const existing = await db.queryOne(`SELECT * FROM mst_products WHERE mst_products_id = @id`, { id });
        if (!existing) {
            res.status(404).json({ error: 'Produk tidak ditemukan' });
            return;
        }
        const d = parsed.data;
        const now = (0, time_1.formatWibTimestamp)();
        const updates = [];
        const params = {
            id,
            updated_at: now,
            submitted_by_id: req.user.mst_users_id,
        };
        const setField = (k, v) => {
            if (v !== undefined) {
                updates.push(`${k} = @${k}`);
                params[k] = v;
            }
        };
        setField('product_name', d.product_name?.trim());
        setField('dosage_form', d.dosage_form?.trim().toUpperCase());
        if (d.std_tablet_weight_mg !== undefined)
            setField('std_tablet_weight_mg', Number(d.std_tablet_weight_mg.toFixed(2)));
        if (d.deviation_tolerance_pct !== undefined)
            setField('deviation_tolerance_pct', Number(d.deviation_tolerance_pct.toFixed(2)));
        if (d.punch_die_spec !== undefined)
            setField('punch_die_spec', d.punch_die_spec);
        if (d.sop_reference !== undefined)
            setField('sop_reference', d.sop_reference);
        if (d.is_active !== undefined)
            setField('is_active', d.is_active ? 1 : 0);
        if (updates.length === 0) {
            res.json({ ok: true, mst_products_id: id });
            return;
        }
        updates.push(`approval_status = 'PENDING_SPV'`, `submitted_by_id = @submitted_by_id`, `reviewed_by_id = NULL`, `reviewed_at = NULL`, `approved_by_id = NULL`, `approved_at = NULL`, `rejection_note = NULL`, `updated_at = @updated_at`);
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE mst_products SET ${updates.join(', ')} WHERE mst_products_id = @id`, params);
            await approvalService_1.ApprovalService.enqueueStep({
                entity_type: 'MST_PRODUCT',
                entity_id: id,
                submitted_by_id: req.user.mst_users_id,
                required_approval_level: 1,
                step_order: 1,
                note: `Persetujuan perubahan SOP Produk ${existing.product_code}`,
            }, tx);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_PRODUCTS',
                action_type: 'UPDATE',
                entity_type: 'mst_products',
                entity_id: id,
                old_values: existing,
                new_values: { ...d, approval_status: 'PENDING_SPV' },
                notes: `Update SOP produk ${existing.product_code} (kembali ke PENDING_SPV)`,
            }, tx);
        });
        res.json({ ok: true, mst_products_id: id, approval_status: 'PENDING_SPV' });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// 8B & 8C: Digital Logbook Mesin Manual (0-tier) & Mass Balance Batches (1-tier Normal / 2-tier Anomaly)
router.get('/batches', auth_1.requireAuth, async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'recorded_at', 'DESC', 50, 200);
        const where = ['b.security_level <= @maxSec'];
        const params = { maxSec: req.user.security_level };
        if (req.query.batch_no) {
            where.push('LOWER(b.batch_no) LIKE LOWER(@batch)');
            params.batch = `%${req.query.batch_no}%`;
        }
        if (req.query.control_mode) {
            where.push('m.control_mode = @cm');
            params.cm = req.query.control_mode;
        }
        if (req.query.approval_status) {
            where.push('b.approval_status = @as');
            params.as = req.query.approval_status;
        }
        if (req.query.has_mass_balance === 'true') {
            where.push('b.raw_material_kg > 0');
        }
        if (dt.search) {
            where.push(`(LOWER(b.batch_no) LIKE LOWER(@q)
          OR LOWER(p.product_name) LIKE LOWER(@q)
          OR LOWER(p.product_code) LIKE LOWER(@q)
          OR LOWER(m.machine_code) LIKE LOWER(@q)
          OR LOWER(u.full_name) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const sortMap = {
            recorded_at: `b.recorded_at ${dt.sortDir}, b.prod_batches_id DESC`,
            batch_no: `b.batch_no ${dt.sortDir}`,
            product_name: `p.product_name ${dt.sortDir}`,
            machine_code: `m.machine_code ${dt.sortDir}`,
            operator_name: `u.full_name ${dt.sortDir}`,
            variance_tablets: `b.variance_tablets ${dt.sortDir}`,
            approval_status: `b.approval_status ${dt.sortDir}`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.recorded_at;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `b.*, p.product_code, p.product_name, p.std_tablet_weight_mg,
                  p.deviation_tolerance_pct, p.punch_die_spec,
                  m.machine_code, m.machine_name, m.control_mode, m.machine_category,
                  u.full_name AS operator_name, u.username AS operator_username,
                  rev.full_name AS reviewed_by_name,
                  app.full_name AS approved_by_name,
                  hmi.event_code AS linked_alarm_code, hmi.description AS linked_alarm_desc,
                  ta.trx_approvals_id AS pending_approval_id,
                  ta.required_approval_level AS pending_approval_level`,
            fromWhereSql: `FROM prod_batches b
                     INNER JOIN mst_products p ON p.mst_products_id = b.product_id
                     INNER JOIN mst_machines m ON m.mst_machines_id = b.machine_id
                     INNER JOIN mst_users u ON u.mst_users_id = b.operator_id
                     LEFT JOIN mst_users rev ON rev.mst_users_id = b.reviewed_by_id
                     LEFT JOIN mst_users app ON app.mst_users_id = b.approved_by_id
                     LEFT JOIN prod_hmi_logs hmi ON hmi.prod_hmi_logs_id = b.linked_hmi_alarm_id
                     LEFT JOIN trx_approvals ta
                       ON ta.entity_type = 'PROD_BATCH'
                      AND ta.entity_id = b.prod_batches_id
                      AND ta.status = 'PENDING'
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
router.post('/manual-logbook', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('PROD_MANUAL_LOGBOOK', 'create'), upload.single('photo'), async (req, res) => {
    try {
        const rawBody = { ...(req.body || {}) };
        for (const numKey of ['inlet_temp_c', 'outlet_temp_c', 'rpm', 'set_hz', 'time_set_min', 'run_time_min']) {
            if (typeof rawBody[numKey] === 'string') {
                rawBody[numKey] = rawBody[numKey] === '' ? null : Number(rawBody[numKey]);
            }
        }
        if (typeof rawBody.line_clearance_verified === 'string') {
            rawBody.line_clearance_verified = rawBody.line_clearance_verified === 'true' || rawBody.line_clearance_verified === '1';
        }
        if (typeof rawBody.manual_params_json === 'string' && rawBody.manual_params_json.trim()) {
            try {
                rawBody.manual_params_json = JSON.parse(rawBody.manual_params_json);
            }
            catch {
                rawBody.manual_params_json = null;
            }
        }
        const parsed = manualLogSchema.safeParse(rawBody);
        if (!parsed.success) {
            res.status(400).json({ error: 'Data logbook mesin manual tidak valid', details: parsed.error.flatten() });
            return;
        }
        const d = parsed.data;
        const db = await (0, database_1.getDb)();
        if (d.client_uuid) {
            const existingByUuid = await db.queryOne(`SELECT prod_batches_id, batch_no, approval_status, hmi_photo_sha256
           FROM prod_batches WHERE client_uuid = @cuuid`, { cuuid: d.client_uuid.trim() });
            if (existingByUuid) {
                res.status(200).json({
                    prod_batches_id: existingByUuid.prod_batches_id,
                    batch_no: existingByUuid.batch_no,
                    status: existingByUuid.approval_status,
                    hmi_photo_sha256: existingByUuid.hmi_photo_sha256 || null,
                    deduplicated: true,
                });
                return;
            }
        }
        const photoInput = extractPhotoBuffer(req, rawBody);
        const storedPhoto = photoInput ? storeHmiPhotoReadOnly(photoInput.buffer, photoInput.filename) : null;
        const now = (0, time_1.formatWibTimestamp)();
        const recordedAt = d.offline_recorded_at ? d.offline_recorded_at.trim() : now;
        const batchNo = d.batch_no.trim().toUpperCase();
        const id = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('prod_batches', {
                client_uuid: d.client_uuid ? d.client_uuid.trim() : null,
                batch_no: batchNo,
                product_id: d.product_id,
                machine_id: d.machine_id,
                shift: d.shift,
                operator_id: req.user.mst_users_id,
                submitted_by_id: req.user.mst_users_id,
                raw_material_kg: 0,
                target_tablets: 0,
                good_tablets: 0,
                reject_weight_g: 0,
                reject_tablets_calc: 0,
                variance_tablets: 0,
                inlet_temp_c: d.inlet_temp_c !== null && d.inlet_temp_c !== undefined ? Number(d.inlet_temp_c.toFixed(2)) : null,
                outlet_temp_c: d.outlet_temp_c !== null && d.outlet_temp_c !== undefined ? Number(d.outlet_temp_c.toFixed(2)) : null,
                rpm: d.rpm !== null && d.rpm !== undefined ? Number(d.rpm.toFixed(2)) : null,
                set_hz: d.set_hz !== null && d.set_hz !== undefined ? Number(d.set_hz.toFixed(2)) : null,
                time_set_min: d.time_set_min ?? null,
                run_time_min: d.run_time_min ?? null,
                line_clearance_verified: d.line_clearance_verified ? 1 : 0,
                hmi_photo_path: storedPhoto ? storedPhoto.relPath : null,
                hmi_photo_sha256: storedPhoto ? storedPhoto.sha256 : null,
                manual_params_json: d.manual_params_json ? JSON.stringify(d.manual_params_json) : null,
                investigation_notes: d.investigation_notes ?? null,
                investigation_note: d.investigation_notes ?? null,
                approval_status: 'BALANCED',
                security_level: 1,
                recorded_at: recordedAt,
                updated_at: now,
            });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'PROD_MANUAL_LOGBOOK',
                action_type: 'DIGITAL_LOGBOOK',
                entity_type: 'prod_batches',
                entity_id: newId,
                new_values: {
                    batch_no: batchNo,
                    client_uuid: d.client_uuid ?? null,
                    set_hz: d.set_hz ?? null,
                    time_set_min: d.time_set_min ?? null,
                    run_time_min: d.run_time_min ?? null,
                    hmi_photo_sha256: storedPhoto ? storedPhoto.sha256 : null,
                },
                notes: `Logbook digital produksi (0-tier tanpa approval) untuk Batch ${batchNo}${d.offline_recorded_at ? ' [Offline Sync]' : ''}`,
            }, tx);
            return newId;
        });
        res.status(201).json({
            prod_batches_id: id,
            batch_no: batchNo,
            status: 'BALANCED',
            hmi_photo_sha256: storedPhoto ? storedPhoto.sha256 : null,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/batches/:id/photo', auth_1.requireAuth, async (req, res) => {
    try {
        const id = String(req.params.id);
        const db = await (0, database_1.getDb)();
        const row = await db.queryOne(`SELECT hmi_photo_path, hmi_photo_sha256 FROM prod_batches WHERE prod_batches_id = @id`, { id });
        if (!row || !row.hmi_photo_path) {
            res.status(404).json({ error: 'Foto layar HMI belum tersedia' });
            return;
        }
        const rootDir = getHmiPhotoDir();
        const fullPath = path_1.default.resolve(rootDir, row.hmi_photo_path);
        if (!fullPath.startsWith(rootDir) || !fs_1.default.existsSync(fullPath)) {
            res.status(404).json({ error: 'Berkas foto HMI tidak ditemukan di penyimpanan read-only' });
            return;
        }
        const buf = fs_1.default.readFileSync(fullPath);
        const actualSha = crypto_1.default.createHash('sha256').update(buf).digest('hex');
        if (row.hmi_photo_sha256 && actualSha !== row.hmi_photo_sha256) {
            res.status(409).json({ error: 'PERINGATAN INTEGRITAS ALCOA+: Checksum SHA-256 foto HMI tidak cocok!' });
            return;
        }
        const ext = path_1.default.extname(fullPath).toLowerCase();
        res.setHeader('Content-Type', ext === '.png' ? 'image/png' : 'image/jpeg');
        res.setHeader('X-Content-SHA256', actualSha);
        res.send(buf);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/mass-balance', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('PROD_MASS_BALANCE', 'create'), async (req, res) => {
    try {
        const parsed = massBalanceSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Input Mass Balance tidak valid', details: parsed.error.flatten() });
            return;
        }
        const d = parsed.data;
        const db = await (0, database_1.getDb)();
        if (d.client_uuid) {
            const existingByUuid = await db.queryOne(`SELECT prod_batches_id, batch_no, target_tablets, reject_tablets_calc, variance_tablets, approval_status
           FROM prod_batches WHERE client_uuid = @cuuid`, { cuuid: d.client_uuid.trim() });
            if (existingByUuid) {
                res.status(200).json({
                    prod_batches_id: existingByUuid.prod_batches_id,
                    batch_no: existingByUuid.batch_no,
                    target_tablets: Number(existingByUuid.target_tablets),
                    reject_tablets_calc: Number(existingByUuid.reject_tablets_calc),
                    variance_tablets: Number(existingByUuid.variance_tablets),
                    approval_status: existingByUuid.approval_status,
                    deduplicated: true,
                });
                return;
            }
        }
        const product = await db.queryOne(`SELECT mst_products_id, product_code, std_tablet_weight_mg, approval_status
         FROM mst_products WHERE mst_products_id = @id`, { id: d.product_id });
        if (!product || product.std_tablet_weight_mg <= 0) {
            res.status(404).json({ error: 'Master Produk SOP tidak ditemukan' });
            return;
        }
        if (product.approval_status !== 'APPROVED') {
            res.status(400).json({
                error: `Master Produk SOP '${product.product_code}' belum berstatus APPROVED (status saat ini: ${product.approval_status}) sehingga belum boleh dipakai untuk kalkulasi Mass Balance`,
            });
            return;
        }
        const stdMg = Number(product.std_tablet_weight_mg);
        const rawKg = Number(d.raw_material_kg.toFixed(3));
        const rejectG = Number(d.reject_weight_g.toFixed(3));
        const goodTab = Math.round(d.good_tablets);
        const targetTablets = Math.round((rawKg * 1_000_000) / stdMg);
        const rejectTabletsCalc = Math.round((rejectG * 1_000) / stdMg);
        const varianceTablets = targetTablets - (goodTab + rejectTabletsCalc);
        const noteText = (d.investigation_note ?? d.investigation_notes ?? '').trim();
        if (varianceTablets !== 0 && noteText.length < 5) {
            res.status(400).json({
                error: `Terdeteksi selisih Mass Balance (${varianceTablets} tablet). Catatan investigasi wajib diisi minimal 5 karakter.`,
            });
            return;
        }
        if (d.linked_hmi_alarm_id) {
            const alarm = await db.queryOne(`SELECT prod_hmi_logs_id FROM prod_hmi_logs WHERE prod_hmi_logs_id = @aid`, { aid: d.linked_hmi_alarm_id });
            if (!alarm) {
                res.status(404).json({ error: 'Referensi Alarm History HMI tidak ditemukan' });
                return;
            }
        }
        const approvalStatus = 'PENDING_SPV';
        const batchNo = d.batch_no.trim().toUpperCase();
        const now = (0, time_1.formatWibTimestamp)();
        const recordedAt = d.offline_recorded_at ? d.offline_recorded_at.trim() : now;
        const photoInput = extractPhotoBuffer(req, req.body || {});
        const storedPhoto = photoInput ? storeHmiPhotoReadOnly(photoInput.buffer, photoInput.filename) : null;
        const id = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('prod_batches', {
                client_uuid: d.client_uuid ? d.client_uuid.trim() : null,
                batch_no: batchNo,
                product_id: d.product_id,
                machine_id: d.machine_id,
                shift: d.shift,
                operator_id: req.user.mst_users_id,
                submitted_by_id: req.user.mst_users_id,
                raw_material_kg: rawKg,
                target_tablets: targetTablets,
                good_tablets: goodTab,
                reject_weight_g: rejectG,
                reject_tablets_calc: rejectTabletsCalc,
                variance_tablets: varianceTablets,
                inlet_temp_c: d.inlet_temp_c ?? null,
                outlet_temp_c: d.outlet_temp_c ?? null,
                rpm: d.rpm ?? null,
                set_hz: d.set_hz !== null && d.set_hz !== undefined ? Number(d.set_hz.toFixed(2)) : null,
                time_set_min: d.time_set_min ?? null,
                run_time_min: d.run_time_min ?? null,
                line_clearance_verified: d.line_clearance_verified ? 1 : 0,
                hmi_photo_path: storedPhoto ? storedPhoto.relPath : null,
                hmi_photo_sha256: storedPhoto ? storedPhoto.sha256 : null,
                investigation_notes: noteText || null,
                investigation_note: noteText || null,
                linked_hmi_alarm_id: d.linked_hmi_alarm_id ?? null,
                approval_status: approvalStatus,
                security_level: 1,
                recorded_at: recordedAt,
                updated_at: now,
            });
            await approvalService_1.ApprovalService.enqueueStep({
                entity_type: 'PROD_BATCH',
                entity_id: newId,
                submitted_by_id: req.user.mst_users_id,
                required_approval_level: 1,
                step_order: 1,
                note: varianceTablets === 0
                    ? `Mass Balance Normal Batch ${batchNo} (Variance 0)`
                    : `Mass Balance Anomali Batch ${batchNo} (Variance ${varianceTablets} tab)`,
            }, tx);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'PROD_MASS_BALANCE',
                action_type: 'RECORD_MASS_BALANCE',
                entity_type: 'prod_batches',
                entity_id: newId,
                new_values: {
                    client_uuid: d.client_uuid ?? null,
                    batch_no: batchNo,
                    raw_material_kg: rawKg,
                    target_tablets: targetTablets,
                    good_tablets: goodTab,
                    reject_weight_g: rejectG,
                    reject_tablets_calc: rejectTabletsCalc,
                    variance_tablets: varianceTablets,
                    linked_hmi_alarm_id: d.linked_hmi_alarm_id ?? null,
                    approval_status: approvalStatus,
                },
                notes: `Rekonsiliasi Mass Balance Batch ${batchNo}: variance=${varianceTablets} (${approvalStatus})${d.offline_recorded_at ? ' [Offline Sync]' : ''}`,
            }, tx);
            return newId;
        });
        res.status(201).json({
            prod_batches_id: id,
            batch_no: batchNo,
            target_tablets: targetTablets,
            reject_tablets_calc: rejectTabletsCalc,
            variance_tablets: varianceTablets,
            approval_status: approvalStatus,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/mass-balance/:id/approve', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('PROD_MASS_BALANCE', 'approve'), (0, rbac_1.requireApprovalLevel)(1), async (req, res) => {
    try {
        const id = String(req.params.id);
        const parsed = approveMassBalanceSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Keputusan dan komentar approval wajib diisi' });
            return;
        }
        const db = await (0, database_1.getDb)();
        const pending = await db.queryOne(`SELECT trx_approvals_id FROM trx_approvals WHERE entity_type = 'PROD_BATCH' AND entity_id = @id AND status = 'PENDING'`, { id });
        if (!pending) {
            res.status(400).json({ error: 'Tidak ada langkah approval PENDING untuk batch ini' });
            return;
        }
        const note = parsed.data.decision_note || parsed.data.comment || 'Disetujui';
        const result = await approvalService_1.ApprovalService.processDecision(pending.trx_approvals_id, parsed.data.decision, note, req.user, req.clientIp || '127.0.0.1');
        res.json({ ok: true, prod_batches_id: id, approval_status: result.entity_status });
    }
    catch (err) {
        if (err instanceof approvalService_1.ApprovalError) {
            res.status(err.statusCode).json({ error: err.message });
            return;
        }
        res.status(500).json({ error: err.message });
    }
});
router.get('/hmi-alarms', auth_1.requireAuth, async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const where = [`h.log_type = 'ALARM_HISTORY'`];
        const params = {};
        if (req.query.batch_no) {
            where.push('LOWER(h.batch_no) LIKE LOWER(@b)');
            params.b = `%${String(req.query.batch_no).trim()}%`;
        }
        const rows = await db.query(`SELECT h.prod_hmi_logs_id, h.batch_no, h.event_code, h.description, h.event_time,
              m.machine_code, m.machine_name
       FROM prod_hmi_logs h
       INNER JOIN mst_machines m ON m.mst_machines_id = h.machine_id
       WHERE ${where.join(' AND ')}
       ORDER BY h.event_time DESC`, params);
        res.json({ data: rows });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// 8D: Cross-Check Log HMI (COUNTER, ALARM_HISTORY, AUDIT_CONTROL)
router.post('/hmi-sync', auth_1.requireAgentApiKey, async (req, res) => {
    try {
        const parsed = hmiSyncPayloadSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Payload HMI sync tidak valid', details: parsed.error.flatten() });
            return;
        }
        const db = await (0, database_1.getDb)();
        const machines = await db.query(`SELECT mst_machines_id, machine_code FROM mst_machines`);
        const machineMap = new Map(machines.map((m) => [m.machine_code.toUpperCase(), m.mst_machines_id]));
        const now = (0, time_1.formatWibTimestamp)();
        const insertedIds = [];
        await (0, database_1.withTransaction)(async (tx) => {
            for (const item of parsed.data.logs) {
                const code = item.machine_code.trim().toUpperCase();
                const machineId = machineMap.get(code);
                if (!machineId) {
                    throw new Error(`Mesin HMI '${code}' tidak terdaftar di Master Mesin`);
                }
                const logId = await tx.insert('prod_hmi_logs', {
                    machine_id: machineId,
                    batch_no: item.batch_no.trim().toUpperCase(),
                    log_type: item.log_type,
                    event_code: item.event_code ?? null,
                    description: item.description,
                    counter_value: item.counter_value ?? null,
                    production_rate: item.production_rate ?? null,
                    raw_payload_json: item.raw_payload_json ? JSON.stringify(item.raw_payload_json) : null,
                    source_type: parsed.data.source_type || 'AGENT',
                    source_file_sha256: parsed.data.source_file_sha256 ?? null,
                    event_time: item.event_time,
                    synced_at: now,
                });
                insertedIds.push(logId);
            }
            await (0, auditService_1.recordAudit)({
                actor_user_id: null,
                actor_username: 'python-hmi-sync-agent',
                actor_role: 'SYSTEM_AGENT',
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'PROD_HMI_CROSSCHECK',
                action_type: 'HMI_SYNC',
                entity_type: 'prod_hmi_logs',
                entity_id: insertedIds.join(','),
                new_values: { count: insertedIds.length, batch_nos: [...new Set(parsed.data.logs.map((l) => l.batch_no))] },
                notes: `Sinkronisasi ${insertedIds.length} log HMI produksi`,
            }, tx);
        });
        res.status(201).json({ ok: true, synced_count: insertedIds.length, ids: insertedIds });
    }
    catch (err) {
        res.status(400).json({ error: err.message });
    }
});
router.post('/hmi-import-usb', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('PROD_HMI_CROSSCHECK', 'view'), upload.single('file'), async (req, res) => {
    try {
        let rawText = '';
        let originalName = String(req.body?.filename || 'hmi_usb_export.csv').trim();
        let fileBuf = null;
        if (req.file && req.file.buffer && req.file.buffer.length > 0) {
            fileBuf = req.file.buffer;
            rawText = req.file.buffer.toString('utf8');
            originalName = req.file.originalname || originalName;
        }
        else if (req.body?.content_text) {
            rawText = String(req.body.content_text);
            fileBuf = Buffer.from(rawText, 'utf8');
        }
        if (!fileBuf || !rawText.trim()) {
            res.status(400).json({ error: 'File CSV/TXT ekspor USB HMI wajib disertakan' });
            return;
        }
        const fileSha256 = crypto_1.default.createHash('sha256').update(fileBuf).digest('hex');
        const parsedRows = parseDelimitedHmiLines(rawText);
        if (parsedRows.length === 0) {
            res.status(400).json({
                error: 'Tidak ada baris data valid di file CSV/TXT. Pastikan header mencakup machine_code,batch_no,log_type,description,event_time.',
            });
            return;
        }
        const db = await (0, database_1.getDb)();
        const machines = await db.query(`SELECT mst_machines_id, machine_code FROM mst_machines`);
        const machineMap = new Map(machines.map((m) => [m.machine_code.toUpperCase(), m.mst_machines_id]));
        const now = (0, time_1.formatWibTimestamp)();
        const allowedTypes = new Set(['COUNTER', 'ALARM_HISTORY', 'AUDIT_CONTROL']);
        const insertedIds = [];
        const batchSet = new Set();
        await (0, database_1.withTransaction)(async (tx) => {
            for (const r of parsedRows) {
                const mCode = (r.machine_code || String(req.body?.default_machine_code || '')).trim().toUpperCase();
                const bNo = (r.batch_no || String(req.body?.default_batch_no || '')).trim().toUpperCase();
                const lType = (r.log_type || 'COUNTER').trim().toUpperCase();
                const desc = (r.description || '').trim();
                const evTime = (r.event_time || now).trim();
                if (!mCode || !bNo || !desc || !allowedTypes.has(lType)) {
                    throw new Error(`Baris tidak valid pada file USB HMI (machine_code='${mCode}', batch_no='${bNo}', log_type='${lType}')`);
                }
                const machineId = machineMap.get(mCode);
                if (!machineId) {
                    throw new Error(`Mesin HMI '${mCode}' tidak terdaftar di Master Mesin`);
                }
                const logId = await tx.insert('prod_hmi_logs', {
                    machine_id: machineId,
                    batch_no: bNo,
                    log_type: lType,
                    event_code: r.event_code ? r.event_code.trim() : null,
                    description: desc,
                    counter_value: r.counter_value ? Number(r.counter_value) : null,
                    production_rate: r.production_rate ? Number(r.production_rate) : null,
                    raw_payload_json: JSON.stringify({ source_filename: originalName, raw_row: r }),
                    source_type: 'USB_UPLOAD',
                    source_file_sha256: fileSha256,
                    event_time: evTime,
                    synced_at: now,
                });
                insertedIds.push(logId);
                batchSet.add(bNo);
            }
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'PROD_HMI_CROSSCHECK',
                action_type: 'HMI_USB_IMPORT',
                entity_type: 'prod_hmi_logs',
                entity_id: insertedIds.join(','),
                new_values: {
                    filename: originalName,
                    source_file_sha256: fileSha256,
                    imported_count: insertedIds.length,
                    batch_nos: Array.from(batchSet),
                },
                notes: `Impor USB HMI '${originalName}' (${insertedIds.length} baris, SHA-256: ${fileSha256.slice(0, 12)}...)`,
            }, tx);
        });
        res.status(201).json({
            ok: true,
            imported_count: insertedIds.length,
            source_file_sha256: fileSha256,
            batch_nos: Array.from(batchSet),
        });
    }
    catch (err) {
        res.status(400).json({ error: err.message });
    }
});
router.post('/offline-register-pin', auth_1.requireAuth, async (req, res) => {
    try {
        const body = (req.body || {});
        const pinSalt = String(body.pin_salt || '').trim();
        const pinHash = String(body.pin_hash_sha256 || '').trim().toLowerCase();
        if (!pinSalt || !/^[a-f0-9]{64}$/.test(pinHash)) {
            res.status(400).json({ error: 'pin_salt dan pin_hash_sha256 (64 hex) wajib valid' });
            return;
        }
        const defaultExp = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
        const expiresAt = String(body.expires_at || defaultExp);
        saveOfflinePin(req.user.username, {
            pin_salt: pinSalt,
            pin_hash_sha256: pinHash,
            expires_at: expiresAt,
            updated_at: (0, time_1.formatWibTimestamp)(),
        });
        res.json({ ok: true, username: req.user.username, expires_at: expiresAt });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/offline-bundle', auth_1.requireAuth, async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const [machines, products, rawOperators] = await Promise.all([
            db.query(`SELECT mst_machines_id, machine_code, machine_name, machine_category, control_mode,
                brand_model, generation_tag, hmi_connection_config
         FROM mst_machines
         WHERE area = 'PRODUKSI' AND is_active = 1
         ORDER BY machine_code ASC`),
            db.query(`SELECT mst_products_id, product_code, product_name, dosage_form, std_tablet_weight_mg,
                deviation_tolerance_pct, punch_die_spec, sop_reference
         FROM mst_products
         WHERE approval_status = 'APPROVED' AND is_active = 1
         ORDER BY product_code ASC`),
            db.query(`SELECT u.mst_users_id, u.username, u.full_name, u.department, u.job_title,
                r.role_code, u.security_level, u.approval_level
         FROM mst_users u
         INNER JOIN mst_roles r ON r.mst_roles_id = u.role_id
         WHERE u.is_active = 1 AND r.role_code IN ('OPERATOR_PRODUKSI', 'SUPERVISOR', 'PLANT_MANAGER', 'ADMIN_IT')
         ORDER BY u.full_name ASC`),
        ]);
        const pins = loadOfflinePins();
        const offlineUsers = rawOperators.map((u) => {
            const pin = pins[String(u.username || '').toLowerCase()];
            return {
                mst_users_id: u.mst_users_id,
                username: u.username,
                full_name: u.full_name,
                department: u.department,
                job_title: u.job_title,
                role_code: u.role_code,
                role: u.role_code,
                security_level: u.security_level,
                approval_level: u.approval_level,
                pin_salt: pin?.pin_salt || null,
                pin_hash_sha256: pin?.pin_hash_sha256 || null,
                expires_at: pin?.expires_at || null,
            };
        });
        res.json({
            generated_at: (0, time_1.formatWibTimestamp)(),
            master_machines: machines,
            master_products: products,
            offline_users: offlineUsers,
            machines,
            products,
            operators: offlineUsers,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
async function handleOfflineLoginAudit(req, res) {
    try {
        const body = req.body || {};
        const db = await (0, database_1.getDb)();
        const clientUuid = body.client_uuid ? String(body.client_uuid).trim() : null;
        if (clientUuid) {
            const existing = await db.queryOne(`SELECT sys_audit_trails_id FROM sys_audit_trails
         WHERE action_type = 'OFFLINE_LOGIN' AND notes LIKE @pat`, { pat: `%${clientUuid}%` });
            if (existing) {
                res.json({ ok: true, idempotent: true, client_uuid: clientUuid });
                return;
            }
        }
        const actorUsername = String(body.actor_username || body.username || req.user.username);
        await (0, auditService_1.recordAudit)({
            actor_user_id: req.user.mst_users_id,
            actor_username: actorUsername,
            actor_role: String(body.role_code || req.user.role_code),
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'PWA_OFFLINE',
            action_type: 'OFFLINE_LOGIN',
            entity_type: 'mst_users',
            entity_id: req.user.mst_users_id,
            new_values: {
                client_uuid: clientUuid,
                offline_login_at: body.offline_login_at || body.created_at_local || (0, time_1.formatWibTimestamp)(),
                shift: body.shift || null,
            },
            notes: `Login offline ganti shift tablet produksi (${actorUsername})${clientUuid ? ` [uuid:${clientUuid}]` : ''}`,
        }, db);
        res.status(201).json({ ok: true, client_uuid: clientUuid });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
}
router.post('/offline-login-audit', auth_1.requireAuth, handleOfflineLoginAudit);
router.post('/offline-sync/login-log', auth_1.requireAuth, handleOfflineLoginAudit);
router.post('/batches', (req, res, next) => {
    const body = (req.body || {});
    const isLogbook = body.queue_type === 'DIGITAL_LOGBOOK' ||
        body.hmi_photo_base64 !== undefined ||
        body.set_hz !== undefined;
    req.url = isLogbook ? '/manual-logbook' : '/mass-balance';
    router.handle(req, res, next);
});
router.get('/hmi-crosscheck', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('PROD_HMI_CROSSCHECK', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'event_time', 'DESC', 50, 200);
        const where = ['1=1'];
        const params = {};
        if (req.query.batch_no) {
            where.push('LOWER(h.batch_no) = LOWER(@batch)');
            params.batch = String(req.query.batch_no).trim();
        }
        if (req.query.machine_id) {
            where.push('h.machine_id = @mid');
            params.mid = String(req.query.machine_id);
        }
        if (req.query.log_type) {
            where.push('h.log_type = @lt');
            params.lt = req.query.log_type;
        }
        if (dt.search) {
            where.push(`(LOWER(h.batch_no) LIKE LOWER(@q)
            OR LOWER(m.machine_code) LIKE LOWER(@q)
            OR LOWER(COALESCE(h.event_code, '')) LIKE LOWER(@q)
            OR LOWER(h.description) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const sortMap = {
            event_time: `h.event_time ${dt.sortDir}, h.prod_hmi_logs_id DESC`,
            batch_no: `h.batch_no ${dt.sortDir}, h.event_time DESC`,
            machine_code: `m.machine_code ${dt.sortDir}, h.event_time DESC`,
            log_type: `h.log_type ${dt.sortDir}, h.event_time DESC`,
            counter_value: `h.counter_value ${dt.sortDir}, h.event_time DESC`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.event_time;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `h.*, m.machine_code, m.machine_name`,
            fromWhereSql: `FROM prod_hmi_logs h
                       INNER JOIN mst_machines m ON m.mst_machines_id = h.machine_id
                       WHERE ${where.join(' AND ')}`,
            orderBySql,
            params,
            page: dt.page,
            limit: dt.limit,
        });
        const logs = paged.rows;
        const batches = await db.query(`SELECT b.batch_no, b.good_tablets, b.reject_weight_g, b.reject_tablets_calc, b.variance_tablets, b.approval_status
         FROM prod_batches b
         WHERE b.security_level <= @maxSec`, { maxSec: req.user.security_level });
        const batchSummaries = new Map();
        for (const l of logs) {
            if (!batchSummaries.has(l.batch_no)) {
                const mb = batches.find((b) => b.batch_no === l.batch_no);
                batchSummaries.set(l.batch_no, {
                    batch_no: l.batch_no,
                    hmi_max_counter: 0,
                    manual_good_tablets: mb ? Number(mb.good_tablets) : null,
                    counter_delta: null,
                    alarm_count: 0,
                    audit_control_count: 0,
                    reject_weight_g: mb ? Number(mb.reject_weight_g) : null,
                });
            }
            const sum = batchSummaries.get(l.batch_no);
            if (l.log_type === 'COUNTER' && l.counter_value !== null) {
                sum.hmi_max_counter = Math.max(sum.hmi_max_counter, Number(l.counter_value));
            }
            if (l.log_type === 'ALARM_HISTORY')
                sum.alarm_count += 1;
            if (l.log_type === 'AUDIT_CONTROL')
                sum.audit_control_count += 1;
        }
        for (const sum of batchSummaries.values()) {
            if (sum.manual_good_tablets !== null) {
                sum.counter_delta = sum.hmi_max_counter - sum.manual_good_tablets;
            }
        }
        res.json({
            logs,
            summaries: Array.from(batchSummaries.values()),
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
exports.default = router;
