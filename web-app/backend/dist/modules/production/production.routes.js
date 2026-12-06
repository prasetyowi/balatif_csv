"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const database_1 = require("../../config/database");
const auth_1 = require("../../middleware/auth");
const rbac_1 = require("../../middleware/rbac");
const approvalService_1 = require("../approvals/approvalService");
const auditService_1 = require("../trails/auditService");
const time_1 = require("../../utils/time");
const router = (0, express_1.Router)();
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
    batch_no: zod_1.z.string().min(2).max(80),
    product_id: zod_1.z.string().uuid(),
    machine_id: zod_1.z.string().uuid(),
    shift: zod_1.z.enum(['SHIFT_1', 'SHIFT_2', 'SHIFT_3']),
    inlet_temp_c: zod_1.z.number().nullable().optional(),
    outlet_temp_c: zod_1.z.number().nullable().optional(),
    rpm: zod_1.z.number().min(0).nullable().optional(),
    manual_params_json: zod_1.z.record(zod_1.z.unknown()).nullable().optional(),
    investigation_notes: zod_1.z.string().max(1000).nullable().optional(),
});
const massBalanceSchema = zod_1.z.object({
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
    investigation_notes: zod_1.z.string().max(1000).nullable().optional(),
    investigation_note: zod_1.z.string().max(2000).nullable().optional(),
    linked_hmi_alarm_id: zod_1.z.string().uuid().nullable().optional(),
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
router.post('/manual-logbook', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('PROD_MANUAL_LOGBOOK', 'create'), async (req, res) => {
    try {
        const parsed = manualLogSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Data logbook mesin manual tidak valid', details: parsed.error.flatten() });
            return;
        }
        const d = parsed.data;
        const now = (0, time_1.formatWibTimestamp)();
        const batchNo = d.batch_no.trim().toUpperCase();
        const id = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('prod_batches', {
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
                manual_params_json: d.manual_params_json ? JSON.stringify(d.manual_params_json) : null,
                investigation_notes: d.investigation_notes ?? null,
                investigation_note: d.investigation_notes ?? null,
                approval_status: 'BALANCED',
                security_level: 1,
                recorded_at: now,
                updated_at: now,
            });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'PROD_MANUAL_LOGBOOK',
                action_type: 'CREATE',
                entity_type: 'prod_batches',
                entity_id: newId,
                new_values: { ...d, batch_no: batchNo },
                notes: `Logbook digital mesin manual (0-tier tanpa approval) untuk Batch ${batchNo}`,
            }, tx);
            return newId;
        });
        res.status(201).json({ prod_batches_id: id, batch_no: batchNo, status: 'BALANCED' });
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
        // Bagian 3B: Both Normal (1-tier SPV) and Anomaly (2-tier SPV -> PM) start at PENDING_SPV
        const approvalStatus = 'PENDING_SPV';
        const batchNo = d.batch_no.trim().toUpperCase();
        const now = (0, time_1.formatWibTimestamp)();
        const id = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('prod_batches', {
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
                investigation_notes: noteText || null,
                investigation_note: noteText || null,
                linked_hmi_alarm_id: d.linked_hmi_alarm_id ?? null,
                approval_status: approvalStatus,
                security_level: 1,
                recorded_at: now,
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
                action_type: 'CREATE',
                entity_type: 'prod_batches',
                entity_id: newId,
                new_values: {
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
                notes: `Rekonsiliasi Mass Balance Batch ${batchNo}: variance=${varianceTablets} (${approvalStatus})`,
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
