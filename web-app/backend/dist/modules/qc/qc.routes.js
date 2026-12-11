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
const matchDiagnostics_1 = require("../lab/matchDiagnostics");
const router = (0, express_1.Router)();
const SAMPLE_NAME_REGEX = /^[A-Z0-9][A-Z0-9 ._()\-\/]{2,119}$/;
const createSampleSchema = zod_1.z.object({
    sample_name: zod_1.z.string().min(3).max(120),
    product_id: zod_1.z.string().uuid().nullable().optional(),
    product_name: zod_1.z.string().min(2).max(180),
    batch_no: zod_1.z.string().min(2).max(80),
    shift: zod_1.z.enum(['SHIFT_1', 'SHIFT_2', 'SHIFT_3']),
    volume_ml: zod_1.z.number().min(0),
    test_type: zod_1.z.enum(['RUTIN', 'STABILITAS', 'RETAIN']),
    priority: zod_1.z.enum(['NORMAL', 'URGENT']).optional().default('NORMAL'),
    notes: zod_1.z.string().max(500).nullable().optional(),
});
const reconcileSchema = zod_1.z.object({
    qc_sample_id: zod_1.z.string().uuid(),
    reconcile_reason: zod_1.z.string().min(5).max(500),
});
router.get('/samples', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('QC_ANDON', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const where = ['s.security_level <= @maxSec'];
        const params = { maxSec: req.user.security_level };
        if (req.query.status) {
            where.push('s.status = @status');
            params.status = req.query.status;
        }
        if (req.query.shift) {
            where.push('s.shift = @shift');
            params.shift = req.query.shift;
        }
        if (req.query.priority) {
            where.push('s.priority = @priority');
            params.priority = req.query.priority;
        }
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'priority', 'DESC', 50, 200);
        if (dt.search) {
            where.push(`(LOWER(s.sample_name) LIKE LOWER(@q)
            OR LOWER(s.batch_no) LIKE LOWER(@q)
            OR LOWER(s.product_name) LIKE LOWER(@q)
            OR LOWER(u.full_name) LIKE LOWER(@q)
            OR LOWER(COALESCE(u_start.full_name, '')) LIKE LOWER(@q)
            OR EXISTS (
              SELECT 1 FROM lab_results lr_q
              INNER JOIN mst_machines m_q ON m_q.mst_machines_id = lr_q.machine_id
              WHERE lr_q.qc_sample_id = s.qc_samples_id
                AND LOWER(m_q.machine_code) LIKE LOWER(@q)
            ))`);
            params.q = `%${dt.search}%`;
        }
        const qcSortMap = {
            priority: `CASE WHEN s.priority = 'URGENT' THEN 0 ELSE 1 END ASC, s.sampled_at ${dt.sortDir}, s.qc_samples_id DESC`,
            sample_name: `s.sample_name ${dt.sortDir}`,
            product_name: `s.product_name ${dt.sortDir}`,
            batch_no: `s.batch_no ${dt.sortDir}`,
            status: `s.status ${dt.sortDir}`,
            sampled_at: `s.sampled_at ${dt.sortDir}`,
            started_at: `s.started_at ${dt.sortDir}`,
            completed_at: `s.completed_at ${dt.sortDir}`,
            waiting_time_minutes: `s.waiting_time_minutes ${dt.sortDir}`,
            started_by_name: `u_start.full_name ${dt.sortDir}`,
        };
        const orderBySql = qcSortMap[dt.sortBy] || qcSortMap.priority;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `s.*, u.full_name AS sampled_by_name, u.username AS sampled_by_username,
                    u_start.full_name AS started_by_name`,
            fromWhereSql: `FROM qc_samples s
                       INNER JOIN mst_users u ON u.mst_users_id = s.sampled_by_id
                       LEFT JOIN mst_users u_start ON u_start.mst_users_id = s.started_by_id
                       WHERE ${where.join(' AND ')}`,
            orderBySql,
            params,
            page: dt.page,
            limit: dt.limit,
        });
        const sampleIds = paged.rows.map((r) => String(r.qc_samples_id)).filter(Boolean);
        const labBySample = new Map();
        if (sampleIds.length > 0) {
            const idParams = {};
            const ph = sampleIds.map((id, idx) => {
                const k = `sid_${idx}`;
                idParams[k] = id;
                return `@${k}`;
            });
            const linkedLabs = await db.query(`SELECT lr.qc_sample_id, lr.lab_results_id, lr.analyzed_at, lr.analyst_name,
                  lr.match_status, lr.release_status, lr.approval_status, lr.rejection_note,
                  lr.input_mode, lr.evidence_filename, lr.ingested_at, m.machine_code
           FROM lab_results lr
           INNER JOIN mst_machines m ON m.mst_machines_id = lr.machine_id
           WHERE lr.qc_sample_id IN (${ph.join(', ')})
           ORDER BY lr.ingested_at DESC`, idParams);
            for (const lr of linkedLabs) {
                const key = String(lr.qc_sample_id).toLowerCase();
                const list = labBySample.get(key) || [];
                list.push(lr);
                labBySample.set(key, list);
            }
        }
        const enriched = paged.rows.map((r) => {
            const linked = labBySample.get(String(r.qc_samples_id).toLowerCase()) || [];
            const latestLab = linked[0] || null;
            const machineCodes = Array.from(new Set(linked.map((x) => String(x.machine_code))));
            const endRef = r.started_at || r.completed_at || latestLab?.analyzed_at;
            const waitMin = r.waiting_time_minutes !== null && r.waiting_time_minutes !== undefined
                ? Number(r.waiting_time_minutes)
                : endRef
                    ? (0, time_1.diffMinutes)(r.sampled_at, endRef)
                    : null;
            const doneAt = r.completed_at || latestLab?.analyzed_at;
            const testDurMin = r.started_at && doneAt ? (0, time_1.diffMinutes)(r.started_at, doneAt) : null;
            return {
                ...r,
                lab_results_id: latestLab?.lab_results_id ?? null,
                analyzed_at: latestLab?.analyzed_at ?? null,
                analyst_name: latestLab?.analyst_name ?? null,
                match_status: latestLab?.match_status ?? null,
                release_status: latestLab?.release_status ?? null,
                approval_status: latestLab?.approval_status ?? null,
                rejection_note: latestLab?.rejection_note ?? null,
                input_mode: latestLab?.input_mode ?? null,
                evidence_filename: latestLab?.evidence_filename ?? null,
                machine_code: machineCodes.length > 0 ? machineCodes.join(', ') : null,
                lab_results_count: linked.length,
                waiting_time_minutes: waitMin,
                testing_duration_minutes: testDurMin,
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
router.post('/samples', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('QC_ANDON', 'create'), async (req, res) => {
    try {
        const parsed = createSampleSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Data sampling QC tidak valid', details: parsed.error.flatten() });
            return;
        }
        const d = parsed.data;
        const sampleName = d.sample_name.trim().replace(/\s+/g, ' ').toUpperCase();
        if (!SAMPLE_NAME_REGEX.test(sampleName)) {
            res.status(400).json({
                error: 'Format Sample Name tidak valid. Gunakan huruf/angka serta spasi, "-", "_", ".", "/", atau "( )" (min. 3 karakter, contoh: 0010148281 (11.06.26) atau PCT-B261201-S1).',
            });
            return;
        }
        const db = await (0, database_1.getDb)();
        const batchNo = d.batch_no.trim().toUpperCase();
        const dup = await db.queryOne(`SELECT qc_samples_id FROM qc_samples
         WHERE LOWER(sample_name) = LOWER(@sampleName)
           AND UPPER(batch_no) = UPPER(@batchNo)
           AND UPPER(test_type) = UPPER(@testType)`, { sampleName, batchNo, testType: d.test_type });
        if (dup) {
            res.status(409).json({
                error: `Duplikasi ditolak: Sample Name '${sampleName}' dengan Batch '${batchNo}' dan Jenis Uji '${d.test_type}' sudah terdaftar di sistem`,
            });
            return;
        }
        const now = (0, time_1.formatWibTimestamp)();
        const id = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('qc_samples', {
                sample_name: sampleName,
                product_id: d.product_id ?? null,
                product_name: d.product_name.trim(),
                batch_no: d.batch_no.trim().toUpperCase(),
                shift: d.shift,
                volume_ml: Number(d.volume_ml.toFixed(2)),
                test_type: d.test_type,
                sampled_by_id: req.user.mst_users_id,
                sampled_at: now,
                priority: d.priority,
                status: 'QUEUED',
                security_level: 1,
                notes: d.notes ?? null,
                created_at: now,
            });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'QC_ANDON',
                action_type: 'CREATE',
                entity_type: 'qc_samples',
                entity_id: newId,
                new_values: {
                    sample_name: sampleName,
                    product_id: d.product_id ?? null,
                    product_name: d.product_name,
                    batch_no: d.batch_no,
                    shift: d.shift,
                    volume_ml: d.volume_ml,
                    test_type: d.test_type,
                    priority: d.priority,
                    sampled_at: now,
                },
                notes: `Input sampling QC hulu (0-tier tanpa approval) untuk ${sampleName} (Batch ${d.batch_no}, Prioritas ${d.priority})`,
            }, tx);
            return newId;
        });
        res.status(201).json({
            qc_samples_id: id,
            sample_name: sampleName,
            sampled_by: req.user.full_name,
            sampled_at: now,
            priority: d.priority,
            status: 'QUEUED',
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/samples/:id/start-test', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('LAB_RESULTS', 'create'), async (req, res) => {
    try {
        const sampleId = String(req.params.id);
        const db = await (0, database_1.getDb)();
        const row = await db.queryOne(`SELECT * FROM qc_samples WHERE qc_samples_id = @id`, { id: sampleId });
        if (!row) {
            res.status(404).json({ error: 'Sampel QC tidak ditemukan' });
            return;
        }
        if (row.status !== 'QUEUED') {
            res.status(400).json({ error: `Sampel sudah berstatus ${row.status}, tidak dapat dimulai ulang` });
            return;
        }
        const now = (0, time_1.formatWibTimestamp)();
        const waitingTime = (0, time_1.diffMinutes)(row.sampled_at, now);
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE qc_samples
           SET status = 'IN_PROGRESS',
               started_at = @now,
               started_by_id = @uid,
               waiting_time_minutes = @waitMin
           WHERE qc_samples_id = @id`, { id: sampleId, now, uid: req.user.mst_users_id, waitMin: waitingTime });
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'QC_ANDON',
                action_type: 'UPDATE',
                entity_type: 'qc_samples',
                entity_id: sampleId,
                old_values: { status: row.status },
                new_values: {
                    status: 'IN_PROGRESS',
                    started_at: now,
                    started_by_id: req.user.mst_users_id,
                    waiting_time_minutes: waitingTime,
                },
                notes: `Mulai pengujian lab untuk sampel ${row.sample_name} (Buffer wait ${waitingTime} menit)`,
            }, tx);
        });
        res.json({
            ok: true,
            qc_samples_id: sampleId,
            status: 'IN_PROGRESS',
            started_at: now,
            waiting_time_minutes: waitingTime,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/unmatched', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('QC_ANDON', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'ingested_at', 'DESC', 50, 200);
        const where = [
            "lr.match_status IN ('UNMATCHED', 'UNRECOGNIZED_TEMPLATE', 'NEEDS_REVIEW')",
            'lr.security_level <= @maxSec',
        ];
        const params = { maxSec: req.user.security_level };
        if (dt.search) {
            where.push(`(LOWER(lr.sample_name) LIKE LOWER(@q)
            OR LOWER(lr.analyst_name) LIKE LOWER(@q)
            OR LOWER(m.machine_code) LIKE LOWER(@q)
            OR LOWER(COALESCE(lr.requested_sample_name, '')) LIKE LOWER(@q)
            OR LOWER(lr.pdf_original_filename) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const sortMap = {
            ingested_at: `lr.ingested_at ${dt.sortDir}`,
            analyzed_at: `lr.analyzed_at ${dt.sortDir}`,
            sample_name: `lr.sample_name ${dt.sortDir}`,
            machine_code: `m.machine_code ${dt.sortDir}`,
            analyst_name: `lr.analyst_name ${dt.sortDir}`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.ingested_at;
        const [paged, globalCount] = await Promise.all([
            (0, database_1.queryPaged)(db, {
                selectSql: `lr.lab_results_id, lr.sample_name, lr.result_id, lr.template_code, lr.instrument_serial_no,
                      lr.method_name, lr.evaluation_status, lr.analyst_name, lr.analyst_user_id, lr.analyzed_at,
                      lr.pdf_original_filename, lr.sha256_checksum, lr.match_status,
                      lr.requested_sample_name, lr.requested_qc_sample_id, lr.rematch_reason,
                      lr.rematch_requested_at, lr.rejection_note,
                      req_u.full_name AS rematch_requested_by_name,
                      ta.trx_approvals_id AS pending_rematch_approval_id,
                      m.machine_code, m.machine_name`,
                fromWhereSql: `FROM lab_results lr
                         LEFT JOIN mst_machines m ON m.mst_machines_id = lr.machine_id
                         LEFT JOIN mst_users req_u ON req_u.mst_users_id = lr.rematch_requested_by_id
                         LEFT JOIN trx_approvals ta
                           ON ta.entity_type = 'LAB_RESULT_REMATCH'
                          AND ta.entity_id = lr.lab_results_id
                          AND ta.status = 'PENDING'
                         WHERE ${where.join(' AND ')}`,
                orderBySql,
                params,
                page: dt.page,
                limit: dt.limit,
            }),
            db.queryOne(`SELECT COUNT(*) AS total FROM lab_results WHERE match_status IN ('UNMATCHED', 'UNRECOGNIZED_TEMPLATE', 'NEEDS_REVIEW') AND security_level <= @maxSec`, { maxSec: req.user.security_level }),
        ]);
        const allQcSamples = paged.rows.length > 0
            ? await db.query(`SELECT qc_samples_id, sample_name, product_name, batch_no, status FROM qc_samples ORDER BY sampled_at DESC`)
            : [];
        const enriched = paged.rows.map((u) => {
            const nearMatches = (0, matchDiagnostics_1.findNearQcSampleMatches)(allQcSamples, String(u.sample_name || ''));
            return {
                ...u,
                near_qc_candidates: nearMatches,
                mismatch_reason: (0, matchDiagnostics_1.buildUnmatchedDiagnosticMessage)({
                    parsedSampleName: String(u.sample_name || ''),
                    machineCode: String(u.machine_code || ''),
                    analystName: u.analyst_name,
                    analystUserId: u.analyst_user_id,
                    nearMatches,
                }),
            };
        });
        res.json({
            data: enriched,
            total: paged.total,
            unmatched_total: Number(globalCount?.total ?? paged.total),
            page: paged.page,
            limit: paged.limit,
            total_pages: paged.total_pages,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/reconcile/:labResultId', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('QC_ANDON_UNMATCHED', 'approve'), (0, rbac_1.requireApprovalLevel)(1), async (req, res) => {
    try {
        const labResultId = String(req.params.labResultId);
        const parsed = reconcileSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Alasan rekonsiliasi dan ID sampel QC wajib diisi' });
            return;
        }
        const db = await (0, database_1.getDb)();
        const pending = await db.queryOne(`SELECT trx_approvals_id FROM trx_approvals WHERE entity_type = 'LAB_RESULT_REMATCH' AND entity_id = @id AND status = 'PENDING'`, { id: labResultId });
        if (pending) {
            await db.execute(`UPDATE lab_results SET requested_qc_sample_id = @qcId, rematch_reason = @reason WHERE lab_results_id = @id`, { id: labResultId, qcId: parsed.data.qc_sample_id, reason: parsed.data.reconcile_reason.trim() });
            const result = await approvalService_1.ApprovalService.processDecision(pending.trx_approvals_id, 'APPROVE', parsed.data.reconcile_reason.trim(), req.user, req.clientIp || '127.0.0.1');
            res.json({ ok: true, match_status: 'RECONCILED', qc_sample_id: parsed.data.qc_sample_id, ...result });
            return;
        }
        const labRow = await db.queryOne(`SELECT * FROM lab_results WHERE lab_results_id = @id`, { id: labResultId });
        if (!labRow) {
            res.status(404).json({ error: 'Hasil uji lab tidak ditemukan' });
            return;
        }
        if (labRow.match_status !== 'UNMATCHED') {
            res.status(400).json({ error: 'Hanya hasil uji berstatus UNMATCHED yang dapat direkonsiliasi' });
            return;
        }
        const qcRow = await db.queryOne(`SELECT * FROM qc_samples WHERE qc_samples_id = @id`, { id: parsed.data.qc_sample_id });
        if (!qcRow) {
            res.status(404).json({ error: 'Sampel QC target tidak ditemukan' });
            return;
        }
        const now = (0, time_1.formatWibTimestamp)();
        await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE lab_results
           SET qc_sample_id = @qcId,
               sample_name = @qcSampleName,
               match_status = 'RECONCILED',
               release_status = 'PENDING_SPV',
               reconciled_by_id = @userId,
               reconciled_at = @now,
               reconcile_reason = @reason
           WHERE lab_results_id = @id`, {
                id: labResultId,
                qcId: qcRow.qc_samples_id,
                qcSampleName: qcRow.sample_name,
                userId: req.user.mst_users_id,
                now,
                reason: parsed.data.reconcile_reason.trim(),
            });
            const waitMin = qcRow.started_at
                ? (0, time_1.diffMinutes)(qcRow.sampled_at, qcRow.started_at)
                : (0, time_1.diffMinutes)(qcRow.sampled_at, labRow.analyzed_at);
            await tx.execute(`UPDATE qc_samples
           SET status = 'RECONCILED',
               started_at = COALESCE(started_at, @analyzedAt),
               completed_at = COALESCE(completed_at, @analyzedAt),
               waiting_time_minutes = COALESCE(waiting_time_minutes, @waitMin)
           WHERE qc_samples_id = @qcId`, { qcId: qcRow.qc_samples_id, analyzedAt: labRow.analyzed_at, waitMin });
            await tx.insert('trx_approvals', {
                entity_type: 'LAB_RESULT_REMATCH',
                entity_id: labResultId,
                step_order: 1,
                required_approval_level: 1,
                approval_level: req.user.approval_level,
                submitted_by_id: labRow.analyst_user_id ?? null,
                approver_id: req.user.mst_users_id,
                status: 'APPROVED',
                comment: `Rekonsiliasi '${labRow.sample_name}' -> QC '${qcRow.sample_name}': ${parsed.data.reconcile_reason}`,
                decision_note: parsed.data.reconcile_reason.trim(),
                decided_at: now,
                created_at: now,
            });
            await approvalService_1.ApprovalService.enqueueStep({
                entity_type: 'LAB_RESULT_RELEASE',
                entity_id: labResultId,
                submitted_by_id: labRow.analyst_user_id ?? null,
                required_approval_level: 1,
                step_order: 1,
                note: `Rilis hasil uji pasca-rekonsiliasi ${qcRow.sample_name}`,
            }, tx);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'QC_ANDON',
                action_type: 'RECONCILE',
                entity_type: 'lab_results',
                entity_id: labResultId,
                old_values: {
                    sample_name: labRow.sample_name,
                    qc_sample_id: null,
                    match_status: 'UNMATCHED',
                },
                new_values: {
                    qc_sample_id: qcRow.qc_samples_id,
                    qc_sample_name: qcRow.sample_name,
                    match_status: 'RECONCILED',
                },
                notes: parsed.data.reconcile_reason.trim(),
            }, tx);
        });
        res.json({ ok: true, match_status: 'RECONCILED', qc_sample_id: qcRow.qc_samples_id });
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
