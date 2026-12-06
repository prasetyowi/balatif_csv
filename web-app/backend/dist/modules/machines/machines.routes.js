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
    control_mode: zod_1.z.enum(['PROPRIETARY_PC', 'HMI', 'MANUAL']),
    brand_model: zod_1.z.string().min(2).max(150),
    generation_tag: zod_1.z.enum(['TUA', 'MENENGAH', 'BARU']),
    pic_user_id: zod_1.z.string().uuid().nullable().optional(),
    watch_folder_path: zod_1.z.string().max(500).nullable().optional(),
    hmi_connection_config: zod_1.z.string().nullable().optional(),
    is_active: zod_1.z.boolean().optional().default(true),
});
router.get('/', auth_1.requireAuth, async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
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
        const rows = await db.query(`SELECT m.*, u.full_name AS pic_name, u.username AS pic_username
         FROM mst_machines m
         LEFT JOIN mst_users u ON u.mst_users_id = m.pic_user_id
         WHERE ${where.join(' AND ')}
         ORDER BY m.area ASC, m.machine_code ASC`, params);
        res.json({ data: rows });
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
            res.status(409).json({ error: `Kode mesin ${code} sudah terdaftar` });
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
        const updates = [];
        const params = { id, updated_at: (0, time_1.formatWibTimestamp)() };
        const setField = (k, v) => {
            if (v !== undefined) {
                updates.push(`${k} = @${k}`);
                params[k] = v;
            }
        };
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
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE mst_machines SET is_active = 0, updated_at = @now WHERE mst_machines_id = @id`, { id, now: (0, time_1.formatWibTimestamp)() });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'MASTER_MACHINES',
                action_type: 'DELETE',
                entity_type: 'mst_machines',
                entity_id: id,
                old_values: { is_active: existing.is_active },
                new_values: { is_active: 0 },
                notes: `Menonaktifkan mesin ${existing.machine_code} (soft delete CSV)`,
            }, tx);
        });
        res.json({ ok: true });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
exports.default = router;
