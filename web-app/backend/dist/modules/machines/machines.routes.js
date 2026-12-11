"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const database_1 = require("../../config/database");
const auth_1 = require("../../middleware/auth");
const rbac_1 = require("../../middleware/rbac");
const auditService_1 = require("../trails/auditService");
const time_1 = require("../../utils/time");
const router = (0, express_1.Router)();
const machineSchema = zod_1.z.object({
    machine_code: zod_1.z.string().min(2).max(50),
    machine_name: zod_1.z.string().min(2).max(150),
    area: zod_1.z.enum(['LAB', 'PRODUKSI']),
    machine_category: zod_1.z.string().min(2).max(60),
    control_mode: zod_1.z.enum(['PROPRIETARY_PC', 'HMI', 'HMI_FULL', 'HMI_BASIC', 'MANUAL']),
    brand_model: zod_1.z.string().min(2).max(150),
    generation_tag: zod_1.z.enum(['TUA', 'MENENGAH', 'BARU']),
    pic_user_id: zod_1.z.string().uuid().nullable().optional(),
    watch_folder_path: zod_1.z.string().max(500).nullable().optional(),
    hmi_connection_config: zod_1.z.string().nullable().optional(),
    serial_number: zod_1.z.string().max(80).nullable().optional(),
    pdf_template_code: zod_1.z.string().max(50).nullable().optional(),
    input_profile_code: zod_1.z.string().max(50).nullable().optional(),
    is_active: zod_1.z.boolean().optional().default(true),
});
async function getMachineUsageReferences(db, machineId) {
    const row = await db.queryOne(`SELECT
       (SELECT COUNT(*) FROM lab_results WHERE machine_id = @id) AS lab_results_cnt,
       (SELECT COUNT(*) FROM lab_calibrations WHERE machine_id = @id) AS lab_calibrations_cnt,
       (SELECT COUNT(*) FROM prod_batches WHERE machine_id = @id) AS prod_batches_cnt,
       (SELECT COUNT(*) FROM prod_hmi_logs WHERE machine_id = @id) AS prod_hmi_logs_cnt`, { id: machineId });
    const used = [];
    if (Number(row?.lab_results_cnt || 0) > 0)
        used.push('Hasil Uji Lab (lab_results)');
    if (Number(row?.lab_calibrations_cnt || 0) > 0)
        used.push('Kalibrasi Lab (lab_calibrations)');
    if (Number(row?.prod_batches_cnt || 0) > 0)
        used.push('Batch / Logbook Produksi (prod_batches)');
    if (Number(row?.prod_hmi_logs_cnt || 0) > 0)
        used.push('Log HMI Produksi (prod_hmi_logs)');
    return used;
}
router.get('/', auth_1.requireAuth, async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'area_code', 'ASC', 50, 200);
        const where = ['1=1'];
        const params = {};
        if (req.query.area) {
            where.push('m.area = @area');
            params.area = req.query.area;
        }
        if (req.query.control_mode) {
            where.push('m.control_mode = @control_mode');
            params.control_mode = req.query.control_mode;
        }
        if (req.query.active_only === 'true') {
            where.push('m.is_active = 1');
        }
        if (dt.search) {
            where.push(`(LOWER(m.machine_code) LIKE LOWER(@q)
            OR LOWER(m.machine_name) LIKE LOWER(@q)
            OR LOWER(m.brand_model) LIKE LOWER(@q)
            OR LOWER(m.machine_category) LIKE LOWER(@q)
            OR LOWER(COALESCE(u.full_name, '')) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const sortMap = {
            area_code: `m.area ${dt.sortDir}, m.machine_code ASC`,
            machine_code: `m.machine_code ${dt.sortDir}`,
            machine_name: `m.machine_name ${dt.sortDir}`,
            control_mode: `m.control_mode ${dt.sortDir}`,
            generation_tag: `m.generation_tag ${dt.sortDir}`,
            pic_name: `u.full_name ${dt.sortDir}`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.area_code;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `m.*, u.full_name AS pic_name, u.username AS pic_username,
                    CASE WHEN EXISTS (SELECT 1 FROM lab_results lr WHERE lr.machine_id = m.mst_machines_id)
                           OR EXISTS (SELECT 1 FROM lab_calibrations lc WHERE lc.machine_id = m.mst_machines_id)
                           OR EXISTS (SELECT 1 FROM prod_batches pb WHERE pb.machine_id = m.mst_machines_id)
                           OR EXISTS (SELECT 1 FROM prod_hmi_logs ph WHERE ph.machine_id = m.mst_machines_id)
                         THEN 1 ELSE 0 END AS is_used`,
            fromWhereSql: `FROM mst_machines m
                       LEFT JOIN mst_users u ON u.mst_users_id = m.pic_user_id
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
router.get('/pic-options', auth_1.requireAuth, async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const where = ['is_active = 1'];
        const params = {};
        if (req.query.search) {
            where.push('(LOWER(full_name) LIKE LOWER(@q) OR LOWER(username) LIKE LOWER(@q) OR LOWER(department) LIKE LOWER(@q))');
            params.q = `%${String(req.query.search).trim()}%`;
        }
        const { topClause, limitClause } = (0, database_1.buildLimitClauses)(req.query.limit);
        const users = await db.query(`SELECT ${topClause}mst_users_id, username, full_name, department, job_title
         FROM mst_users
         WHERE ${where.join(' AND ')}
         ORDER BY full_name ASC${limitClause}`, params);
        res.json({ data: users });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/check-code', auth_1.requireAuth, async (req, res) => {
    try {
        const code = String(req.query.code || '').trim().toUpperCase();
        const excludeId = req.query.exclude_id ? String(req.query.exclude_id).trim() : '';
        if (!code) {
            res.json({ exists: false });
            return;
        }
        const db = await (0, database_1.getDb)();
        const dup = excludeId
            ? await db.queryOne(`SELECT mst_machines_id FROM mst_machines WHERE UPPER(machine_code) = @code AND mst_machines_id <> @excludeId`, { code, excludeId })
            : await db.queryOne(`SELECT mst_machines_id FROM mst_machines WHERE UPPER(machine_code) = @code`, { code });
        res.json({ exists: Boolean(dup) });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('MASTER_MACHINES', 'create'), async (req, res) => {
    try {
        const parsed = machineSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Data mesin tidak valid', details: parsed.error.flatten() });
            return;
        }
        const d = parsed.data;
        const code = d.machine_code.trim().toUpperCase();
        const db = await (0, database_1.getDb)();
        const dup = await db.queryOne(`SELECT mst_machines_id FROM mst_machines WHERE UPPER(machine_code) = @code`, { code });
        if (dup) {
            res.status(409).json({
                error: `Peringatan: Kode mesin '${code}' sudah ada dan terdaftar di sistem.`,
            });
            return;
        }
        const now = (0, time_1.formatWibTimestamp)();
        const id = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('mst_machines', {
                machine_code: code,
                machine_name: d.machine_name.trim(),
                area: d.area,
                machine_category: d.machine_category.trim().toUpperCase(),
                control_mode: d.control_mode,
                brand_model: d.brand_model.trim(),
                generation_tag: d.generation_tag,
                pic_user_id: d.pic_user_id ?? null,
                watch_folder_path: d.watch_folder_path ?? null,
                hmi_connection_config: d.hmi_connection_config ?? null,
                serial_number: d.serial_number ? d.serial_number.trim() : null,
                pdf_template_code: d.pdf_template_code ? d.pdf_template_code.trim() : null,
                input_profile_code: d.input_profile_code ? d.input_profile_code.trim() : 'STANDARD_NOTES',
                is_active: d.is_active ? 1 : 0,
                created_at: now,
                updated_at: now,
            });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_MACHINES',
                action_type: 'CREATE',
                entity_type: 'mst_machines',
                entity_id: newId,
                new_values: { ...d, machine_code: code },
                notes: `Menambahkan mesin ${code} (${d.area})`,
            }, tx);
            return newId;
        });
        res.status(201).json({ mst_machines_id: id, machine_code: code });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.put('/:id', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('MASTER_MACHINES', 'edit'), async (req, res) => {
    try {
        const id = String(req.params.id);
        const parsed = machineSchema.partial().safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Payload mesin tidak valid', details: parsed.error.flatten() });
            return;
        }
        const db = await (0, database_1.getDb)();
        const existing = await db.queryOne(`SELECT * FROM mst_machines WHERE mst_machines_id = @id`, { id });
        if (!existing) {
            res.status(404).json({ error: 'Mesin tidak ditemukan' });
            return;
        }
        const d = parsed.data;
        const existingCode = String(existing.machine_code || '').trim().toUpperCase();
        const requestedCode = d.machine_code !== undefined ? d.machine_code.trim().toUpperCase() : existingCode;
        if (requestedCode !== existingCode) {
            const usedTables = await getMachineUsageReferences(db, id);
            if (usedTables.length > 0) {
                res.status(409).json({
                    error: `Kode mesin '${existingCode}' tidak dapat diganti karena alat sudah digunakan pada tabel: ${usedTables.join(', ')}.`,
                });
                return;
            }
            const dup = await db.queryOne(`SELECT mst_machines_id FROM mst_machines WHERE UPPER(machine_code) = @code AND mst_machines_id <> @id`, { code: requestedCode, id });
            if (dup) {
                res.status(409).json({
                    error: `Peringatan: Kode mesin '${requestedCode}' sudah ada dan digunakan oleh alat lain.`,
                });
                return;
            }
        }
        const updates = [];
        const params = { id, updated_at: (0, time_1.formatWibTimestamp)() };
        const setField = (k, v) => {
            if (v !== undefined) {
                updates.push(`${k} = @${k}`);
                params[k] = v;
            }
        };
        if (d.machine_code !== undefined)
            setField('machine_code', requestedCode);
        setField('machine_name', d.machine_name?.trim());
        setField('area', d.area);
        setField('machine_category', d.machine_category?.trim().toUpperCase());
        setField('control_mode', d.control_mode);
        setField('brand_model', d.brand_model?.trim());
        setField('generation_tag', d.generation_tag);
        if (d.pic_user_id !== undefined)
            setField('pic_user_id', d.pic_user_id);
        if (d.watch_folder_path !== undefined)
            setField('watch_folder_path', d.watch_folder_path);
        if (d.hmi_connection_config !== undefined)
            setField('hmi_connection_config', d.hmi_connection_config);
        if (d.serial_number !== undefined)
            setField('serial_number', d.serial_number ? d.serial_number.trim() : null);
        if (d.pdf_template_code !== undefined)
            setField('pdf_template_code', d.pdf_template_code ? d.pdf_template_code.trim() : null);
        if (d.input_profile_code !== undefined)
            setField('input_profile_code', d.input_profile_code ? d.input_profile_code.trim() : null);
        if (d.is_active !== undefined)
            setField('is_active', d.is_active ? 1 : 0);
        if (updates.length === 0) {
            res.json({ ok: true, mst_machines_id: id });
            return;
        }
        updates.push('updated_at = @updated_at');
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE mst_machines SET ${updates.join(', ')} WHERE mst_machines_id = @id`, params);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_MACHINES',
                action_type: 'UPDATE',
                entity_type: 'mst_machines',
                entity_id: id,
                old_values: existing,
                new_values: d,
                notes: `Update mesin ${existing.machine_code}`,
            }, tx);
        });
        res.json({ ok: true, mst_machines_id: id });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.delete('/:id', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('MASTER_MACHINES', 'delete'), async (req, res) => {
    try {
        const id = String(req.params.id);
        const db = await (0, database_1.getDb)();
        const existing = await db.queryOne(`SELECT * FROM mst_machines WHERE mst_machines_id = @id`, { id });
        if (!existing) {
            res.status(404).json({ error: 'Mesin tidak ditemukan' });
            return;
        }
        const usedTables = await getMachineUsageReferences(db, id);
        if (usedTables.length > 0) {
            res.status(409).json({
                error: `Alat '${existing.machine_code}' tidak dapat dihapus karena sudah digunakan pada tabel: ${usedTables.join(', ')}.`,
            });
            return;
        }
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`DELETE FROM mst_machines WHERE mst_machines_id = @id`, { id });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_MACHINES',
                action_type: 'DELETE',
                entity_type: 'mst_machines',
                entity_id: id,
                old_values: existing,
                notes: `Menghapus master mesin ${existing.machine_code} (${existing.machine_name})`,
            }, tx);
        });
        res.json({ ok: true });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
exports.default = router;
