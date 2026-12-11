"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseMultiStatusParam = parseMultiStatusParam;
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
const calibrations_routes_1 = require("../calibrations/calibrations.routes");
const auditService_1 = require("../trails/auditService");
const time_1 = require("../../utils/time");
const matchDiagnostics_1 = require("./matchDiagnostics");
const VALID_MATCH_STATUSES = new Set([
    'MATCHED',
    'UNMATCHED',
    'RECONCILED',
    'UNRECOGNIZED_TEMPLATE',
    'NEEDS_REVIEW',
]);
const VALID_RELEASE_STATUSES = new Set([
    'PENDING_SPV',
    'PENDING_PM',
    'RELEASED',
    'REJECTED',
    'OOS',
    'SUPERSEDED',
]);
async function recordIngestError(db, entry) {
    try {
        return await db.insert('ingest_error_logs', {
            occurred_at: (0, time_1.formatWibTimestamp)(),
            source_agent: entry.source_agent || 'python-watcher-agent',
            machine_code: entry.machine_code ?? null,
            instrument_type: entry.instrument_type ?? null,
            pdf_original_filename: entry.pdf_original_filename || 'unknown.pdf',
            sha256_checksum: entry.sha256_checksum ?? null,
            error_stage: entry.error_stage,
            http_status: entry.http_status ?? null,
            error_message: entry.error_message.slice(0, 1500),
            failed_file_path: entry.failed_file_path ?? null,
            raw_context_json: entry.raw_context_json ?? null,
        });
    }
    catch {
        return null;
    }
}
function parseMultiStatusParam(raw, allowed) {
    const parts = Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? [raw] : [];
    const cleaned = parts
        .flatMap((p) => p.split(','))
        .map((v) => v.trim().toUpperCase())
        .filter((v) => v && allowed.has(v));
    return Array.from(new Set(cleaned));
}
function normalizePersonName(name) {
    return name
        .replace(/\([^)]*\)/g, ' ')
        .split(',')[0]
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}
async function resolveAnalystUserId(db, analystName) {
    const raw = analystName.trim();
    if (!raw || raw.toLowerCase() === 'unknown analyst')
        return null;
    const exact = await db.queryOne(`SELECT mst_users_id FROM mst_users
     WHERE is_active = 1 AND (LOWER(full_name) = LOWER(@name) OR LOWER(username) = LOWER(@name))`, { name: raw });
    if (exact)
        return exact.mst_users_id;
    const normInput = normalizePersonName(raw);
    if (!normInput || normInput.length < 3)
        return null;
    const users = await db.query(`SELECT mst_users_id, username, full_name FROM mst_users WHERE is_active = 1`);
    const candidates = users.filter((u) => {
        const normFull = normalizePersonName(u.full_name);
        const normUser = u.username.toLowerCase();
        return normFull === normInput || normUser === normInput;
    });
    return candidates.length === 1 ? candidates[0].mst_users_id : null;
}
const router = (0, express_1.Router)();
const upload = (0, multer_1.default)({ storage: multer_1.default.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 } });
const requestRematchSchema = zod_1.z.object({
    requested_sample_name: zod_1.z.string().min(2).max(120).optional(),
    requested_qc_sample_id: zod_1.z.string().uuid().optional(),
    rematch_reason: zod_1.z.string().min(5).max(500),
});
function sanitizeFilename(name) {
    return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}
function storePdfReadOnly(buffer, originalName, sha256) {
    const monthDir = (0, time_1.formatWibDateOnly)().slice(0, 7);
    const targetDir = path_1.default.join(env_1.env.pdfStorageDir, monthDir);
    fs_1.default.mkdirSync(targetDir, { recursive: true });
    const baseName = `${sha256.slice(0, 12)}_${sanitizeFilename(originalName)}`;
    let targetPath = path_1.default.join(targetDir, baseName);
    if (fs_1.default.existsSync(targetPath)) {
        const existingHash = crypto_1.default.createHash('sha256').update(fs_1.default.readFileSync(targetPath)).digest('hex');
        if (existingHash !== sha256) {
            targetPath = path_1.default.join(targetDir, `${Date.now()}_${baseName}`);
        }
        else {
            return path_1.default.relative(env_1.env.pdfStorageDir, targetPath).replace(/\\/g, '/');
        }
    }
    fs_1.default.writeFileSync(targetPath, buffer, { flag: 'wx' });
    try {
        fs_1.default.chmodSync(targetPath, 0o444);
    }
    catch {
        // Windows chmod sets read-only bit cleanly
    }
    return path_1.default.relative(env_1.env.pdfStorageDir, targetPath).replace(/\\/g, '/');
}
router.post('/ingest', auth_1.requireAgentApiKey, upload.single('file'), async (req, res) => {
    try {
        const body = req.body || {};
        let pdfBuffer = null;
        let originalFilename = body.pdf_original_filename || 'lab_report.pdf';
        if (req.file) {
            pdfBuffer = req.file.buffer;
            originalFilename = req.file.originalname || originalFilename;
        }
        else if (body.pdf_base64) {
            pdfBuffer = Buffer.from(String(body.pdf_base64), 'base64');
        }
        const db = await (0, database_1.getDb)();
        if (!pdfBuffer || pdfBuffer.length === 0) {
            const msg = 'File PDF wajib disertakan (multipart file atau pdf_base64)';
            await recordIngestError(db, {
                machine_code: body.machine_code ? String(body.machine_code).trim().toUpperCase() : null,
                instrument_type: body.instrument_type ? String(body.instrument_type).trim().toUpperCase() : null,
                pdf_original_filename: originalFilename,
                error_stage: 'VALIDATION_ERROR',
                http_status: 400,
                error_message: msg,
            });
            res.status(400).json({ error: msg });
            return;
        }
        const computedSha256 = crypto_1.default.createHash('sha256').update(pdfBuffer).digest('hex');
        if (body.sha256_checksum && String(body.sha256_checksum).toLowerCase() !== computedSha256) {
            const msg = 'Integritas PDF gagal: SHA-256 checksum tidak cocok dengan biner PDF yang diterima';
            await recordIngestError(db, {
                machine_code: body.machine_code ? String(body.machine_code).trim().toUpperCase() : null,
                instrument_type: body.instrument_type ? String(body.instrument_type).trim().toUpperCase() : null,
                pdf_original_filename: originalFilename,
                sha256_checksum: computedSha256,
                error_stage: 'VALIDATION_ERROR',
                http_status: 400,
                error_message: msg,
            });
            res.status(400).json({ error: msg });
            return;
        }
        const existingBySha = await db.queryOne(`SELECT lab_results_id, sample_name, pdf_original_filename, match_status, release_status, ingested_at
         FROM lab_results WHERE sha256_checksum = @sha`, { sha: computedSha256 });
        if (existingBySha) {
            const dupMsg = `Duplikasi PDF ditolak (ALCOA+ Anti-Duplikasi): file '${originalFilename}' dengan SHA-256 '${computedSha256}' sudah tersimpan pada hasil uji '${existingBySha.sample_name}' (file: '${existingBySha.pdf_original_filename}', status: ${existingBySha.match_status}/${existingBySha.release_status}).`;
            await recordIngestError(db, {
                machine_code: body.machine_code ? String(body.machine_code).trim().toUpperCase() : null,
                instrument_type: body.instrument_type ? String(body.instrument_type).trim().toUpperCase() : null,
                pdf_original_filename: originalFilename,
                sha256_checksum: computedSha256,
                error_stage: 'DUPLICATE_SHA256',
                http_status: 409,
                error_message: dupMsg,
                raw_context_json: JSON.stringify({ existing_lab_result: existingBySha }),
            });
            res.status(409).json({
                error: dupMsg,
                code: 'DUPLICATE_SHA256',
                existing_lab_result: existingBySha,
            });
            return;
        }
        const templateCode = String(body.template_code || 'waters_empower').trim() || 'waters_empower';
        const isUnrecognizedTemplate = templateCode.toUpperCase() === 'UNKNOWN';
        const sampleName = String(body.sample_name || '').trim();
        if (!sampleName && !isUnrecognizedTemplate) {
            const msg = 'sample_name hasil parsing PDF wajib diisi';
            await recordIngestError(db, {
                machine_code: body.machine_code ? String(body.machine_code).trim().toUpperCase() : null,
                instrument_type: body.instrument_type ? String(body.instrument_type).trim().toUpperCase() : null,
                pdf_original_filename: originalFilename,
                sha256_checksum: computedSha256,
                error_stage: 'VALIDATION_ERROR',
                http_status: 400,
                error_message: msg,
            });
            res.status(400).json({ error: msg });
            return;
        }
        const serialNo = body.instrument_serial_no ? String(body.instrument_serial_no).trim() : '';
        const machineCode = String(body.machine_code || '').trim().toUpperCase();
        let machine = null;
        if (serialNo) {
            machine = await db.queryOne(`SELECT mst_machines_id, machine_code FROM mst_machines WHERE LOWER(serial_number) = LOWER(@sn)`, { sn: serialNo });
        }
        if (!machine && machineCode) {
            machine = await db.queryOne(`SELECT mst_machines_id, machine_code FROM mst_machines WHERE UPPER(machine_code) = @code`, { code: machineCode });
        }
        if (!machine && !isUnrecognizedTemplate && machineCode) {
            const msg = `Mesin/Instrumen tidak cocok: kode '${machineCode}' (serial='${serialNo || '-'}', file='${originalFilename}') tidak ditemukan di Master Mesin (mst_machines).`;
            await recordIngestError(db, {
                machine_code: machineCode || null,
                instrument_type: body.instrument_type ? String(body.instrument_type).trim().toUpperCase() : null,
                pdf_original_filename: originalFilename,
                sha256_checksum: computedSha256,
                error_stage: 'HTTP_4XX',
                http_status: 404,
                error_message: msg,
            });
            res.status(404).json({ error: msg });
            return;
        }
        const analystName = body.analyst_name ? String(body.analyst_name).trim() || null : null;
        const analystUserId = analystName ? await resolveAnalystUserId(db, analystName) : null;
        const requestedBatchNo = body.batch_no ? String(body.batch_no).trim() : '';
        const qcCandidates = sampleName
            ? await db.query(`SELECT qc_samples_id, sample_name, batch_no, test_type, status, sampled_at, started_at
             FROM qc_samples
             WHERE LOWER(sample_name) = LOWER(@sampleName)
             ORDER BY CASE WHEN status IN ('QUEUED', 'IN_PROGRESS') THEN 0 ELSE 1 END ASC, sampled_at DESC`, { sampleName })
            : [];
        const qcSample = requestedBatchNo
            ? qcCandidates.find((c) => c.batch_no.toUpperCase() === requestedBatchNo.toUpperCase()) ?? null
            : qcCandidates.length > 0
                ? qcCandidates[0]
                : null;
        const matchStatus = isUnrecognizedTemplate
            ? 'UNRECOGNIZED_TEMPLATE'
            : !machine || !sampleName
                ? 'NEEDS_REVIEW'
                : qcSample
                    ? 'MATCHED'
                    : 'UNMATCHED';
        let nearMatches = [];
        let matchDetail;
        if (matchStatus === 'UNRECOGNIZED_TEMPLATE') {
            matchDetail = `Template PDF '${originalFilename}' belum dikenali (UNKNOWN). Masuk antrean Quarantine & Exception Review.`;
        }
        else if (matchStatus === 'NEEDS_REVIEW') {
            matchDetail = `Data instrumen parsial (mesin/sampel belum lengkap) untuk '${originalFilename}'. Perlu review manual.`;
        }
        else if (qcSample && machine) {
            matchDetail = `Sample Name '${sampleName}' cocok dengan qc_samples (id: ${qcSample.qc_samples_id}); Mesin '${machine.machine_code}' cocok di Master Mesin.`;
        }
        else {
            const allQcSamples = await db.query(`SELECT qc_samples_id, sample_name, product_name, batch_no, status FROM qc_samples ORDER BY sampled_at DESC`);
            nearMatches = (0, matchDiagnostics_1.findNearQcSampleMatches)(allQcSamples, sampleName);
            matchDetail = (0, matchDiagnostics_1.buildUnmatchedDiagnosticMessage)({
                parsedSampleName: sampleName,
                machineCode: machine?.machine_code || machineCode,
                analystName,
                analystUserId,
                nearMatches,
            });
        }
        const relStoragePath = storePdfReadOnly(pdfBuffer, originalFilename, computedSha256);
        const now = (0, time_1.formatWibTimestamp)();
        const analyzedAt = body.analyzed_at
            ? String(body.analyzed_at)
            : isUnrecognizedTemplate
                ? null
                : now;
        const detectedInstrumentCode = body.detected_instrument_code
            ? String(body.detected_instrument_code).trim().toUpperCase()
            : null;
        const methodName = body.method_name ? String(body.method_name).trim() : null;
        const evalRaw = String(body.evaluation_status || 'INFO').trim().toUpperCase();
        const evaluationStatus = evalRaw === 'PASS' ? 'PASS' : evalRaw === 'FAIL' ? 'FAIL' : 'INFO';
        let parsedParams = [];
        if (body.parameters) {
            try {
                const rawP = typeof body.parameters === 'string' ? JSON.parse(body.parameters) : body.parameters;
                if (Array.isArray(rawP))
                    parsedParams = rawP;
            }
            catch {
                parsedParams = [];
            }
        }
        let rawExtractedJsonStr = null;
        if (body.raw_extracted_json) {
            rawExtractedJsonStr =
                typeof body.raw_extracted_json === 'string'
                    ? body.raw_extracted_json
                    : JSON.stringify(body.raw_extracted_json);
        }
        const priorSameMachine = qcSample && machine
            ? await db.query(`SELECT lab_results_id, release_status, test_attempt_no
               FROM lab_results
               WHERE qc_sample_id = @qcId AND machine_id = @machineId
               ORDER BY ingested_at DESC`, { qcId: qcSample.qc_samples_id, machineId: machine.mst_machines_id })
            : [];
        const latestPrior = priorSameMachine[0] ?? null;
        const retestOfId = latestPrior && (latestPrior.release_status === 'REJECTED' || latestPrior.release_status === 'OOS')
            ? latestPrior.lab_results_id
            : null;
        const nextAttemptNo = priorSameMachine.reduce((mx, row) => Math.max(mx, Number(row.test_attempt_no || 1)), 0) + 1;
        const labResultId = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('lab_results', {
                qc_sample_id: qcSample ? qcSample.qc_samples_id : null,
                sample_name: sampleName || null,
                result_id: body.result_id ? String(body.result_id) : null,
                template_code: isUnrecognizedTemplate ? 'UNKNOWN' : templateCode,
                instrument_serial_no: serialNo || null,
                method_name: methodName,
                evaluation_status: evaluationStatus,
                detected_instrument_code: detectedInstrumentCode,
                machine_id: machine ? machine.mst_machines_id : null,
                analyst_user_id: analystUserId,
                analyst_name: analystName,
                analyzed_at: analyzedAt,
                vial_no: body.vial_no ? String(body.vial_no) : null,
                injection_no: body.injection_no ? String(body.injection_no) : null,
                injection_volume: body.injection_volume ? Number(Number(body.injection_volume).toFixed(3)) : null,
                run_time_min: body.run_time_min ? Number(Number(body.run_time_min).toFixed(2)) : null,
                pdf_original_filename: originalFilename,
                pdf_storage_path: relStoragePath,
                pdf_size_bytes: pdfBuffer.length,
                sha256_checksum: computedSha256,
                match_status: matchStatus,
                release_status: 'PENDING_SPV',
                retest_of_lab_result_id: retestOfId,
                superseded_by_id: null,
                test_attempt_no: nextAttemptNo,
                format_version: body.format_version === 'ARSIP_LAMA' ? 'ARSIP_LAMA' : 'FORMAT_BARU',
                raw_metadata_json: body.raw_metadata_json
                    ? typeof body.raw_metadata_json === 'string'
                        ? body.raw_metadata_json
                        : JSON.stringify(body.raw_metadata_json)
                    : null,
                raw_extracted_json: rawExtractedJsonStr,
                security_level: 1,
                ingested_at: now,
            });
            for (const p of parsedParams) {
                if (!p || !p.param_name)
                    continue;
                await tx.insert('lab_result_parameters', {
                    lab_result_id: newId,
                    param_name: String(p.param_name).slice(0, 100),
                    param_value_num: p.value_num !== undefined && p.value_num !== null ? Number(p.value_num) : null,
                    param_value_text: String(p.value_text ?? p.value_num ?? '').slice(0, 255),
                    unit: p.unit ? String(p.unit).slice(0, 30) : null,
                    is_primary: p.is_primary ? 1 : 0,
                });
            }
            if (retestOfId) {
                await tx.execute(`UPDATE lab_results SET superseded_by_id = @newId WHERE lab_results_id = @prevId`, { newId, prevId: retestOfId });
            }
            if (qcSample && analyzedAt) {
                const waitMin = qcSample.started_at
                    ? (0, time_1.diffMinutes)(qcSample.sampled_at, qcSample.started_at)
                    : (0, time_1.diffMinutes)(qcSample.sampled_at, analyzedAt);
                await tx.execute(`UPDATE qc_samples
             SET status = 'ANALYZED',
                 started_at = COALESCE(started_at, @analyzedAt),
                 completed_at = @analyzedAt,
                 waiting_time_minutes = COALESCE(waiting_time_minutes, @waitMin)
             WHERE qc_samples_id = @id AND status IN ('QUEUED', 'IN_PROGRESS')`, { id: qcSample.qc_samples_id, analyzedAt, waitMin });
                // Start 2-tier Release workflow: PENDING_SPV -> PENDING_PM -> RELEASED
                await approvalService_1.ApprovalService.enqueueStep({
                    entity_type: 'LAB_RESULT_RELEASE',
                    entity_id: newId,
                    submitted_by_id: analystUserId,
                    required_approval_level: 1,
                    step_order: 1,
                    note: `Rilis hasil uji ${sampleName} (${machine?.machine_code || '-'})`,
                }, tx);
            }
            await (0, auditService_1.recordAudit)({
                actor_user_id: null,
                actor_username: 'python-watcher-agent',
                actor_role: 'SYSTEM_AGENT',
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'LAB_INGEST',
                action_type: 'INGEST_PDF',
                entity_type: 'lab_results',
                entity_id: newId,
                new_values: {
                    template_code: isUnrecognizedTemplate ? 'UNKNOWN' : templateCode,
                    sample_name: sampleName || null,
                    machine_code: machine?.machine_code || null,
                    instrument_serial_no: serialNo || null,
                    sha256_checksum: computedSha256,
                    match_status: matchStatus,
                    release_status: 'PENDING_SPV',
                    pdf_storage_path: relStoragePath,
                },
                notes: matchStatus !== 'MATCHED'
                    ? `Ingest PDF ${originalFilename} (${matchStatus}): ${matchDetail}`
                    : `Ingest otomatis PDF ${originalFilename} dari ${machine?.machine_code} (${matchStatus})`,
            }, tx);
            return newId;
        });
        res.status(201).json({
            lab_results_id: labResultId,
            template_code: isUnrecognizedTemplate ? 'UNKNOWN' : templateCode,
            sample_name: sampleName || null,
            machine_code: machine?.machine_code ?? null,
            instrument_serial_no: serialNo || null,
            analyst_name: analystName,
            analyst_matched: Boolean(analystUserId),
            qc_sample_id: qcSample?.qc_samples_id ?? null,
            match_status: matchStatus,
            match_detail: matchDetail,
            near_qc_candidates: nearMatches,
            release_status: 'PENDING_SPV',
            test_attempt_no: nextAttemptNo,
            retest_of_lab_result_id: retestOfId,
            sha256_checksum: computedSha256,
            pdf_storage_path: relStoragePath,
            parameters_count: parsedParams.length,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/results/:id/request-rematch', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('QC_ANDON_UNMATCHED', 'create'), async (req, res) => {
    try {
        const labResultId = String(req.params.id);
        const parsed = requestRematchSchema.safeParse(req.body);
        if (!parsed.success || (!parsed.data.requested_sample_name && !parsed.data.requested_qc_sample_id)) {
            res.status(400).json({
                error: 'Target sampel QC (requested_sample_name atau requested_qc_sample_id) dan alasan koreksi wajib diisi',
            });
            return;
        }
        const db = await (0, database_1.getDb)();
        const lr = await db.queryOne(`SELECT * FROM lab_results WHERE lab_results_id = @id`, { id: labResultId });
        if (!lr) {
            res.status(404).json({ error: 'Hasil uji lab tidak ditemukan' });
            return;
        }
        if (lr.match_status !== 'UNMATCHED' &&
            lr.match_status !== 'UNRECOGNIZED_TEMPLATE' &&
            lr.match_status !== 'NEEDS_REVIEW') {
            res.status(400).json({
                error: 'Hanya hasil uji berstatus UNMATCHED / UNRECOGNIZED_TEMPLATE / NEEDS_REVIEW yang dapat diajukan koreksi',
            });
            return;
        }
        let targetQc = null;
        if (parsed.data.requested_qc_sample_id) {
            targetQc = await db.queryOne(`SELECT * FROM qc_samples WHERE qc_samples_id = @id`, { id: parsed.data.requested_qc_sample_id });
        }
        else if (parsed.data.requested_sample_name) {
            targetQc = await db.queryOne(`SELECT * FROM qc_samples WHERE LOWER(sample_name) = LOWER(@sn)`, { sn: parsed.data.requested_sample_name.trim() });
        }
        if (!targetQc) {
            res.status(404).json({ error: 'Sampel QC target tidak ditemukan di antrean QC' });
            return;
        }
        const now = (0, time_1.formatWibTimestamp)();
        const approvalId = await (0, database_1.withTransaction)(async (tx) => {
            await tx.execute(`UPDATE lab_results
           SET requested_sample_name = @reqName,
               requested_qc_sample_id = @reqQcId,
               rematch_reason = @reason,
               rematch_requested_by_id = @uid,
               rematch_requested_at = @now,
               rejection_note = NULL
           WHERE lab_results_id = @id`, {
                id: labResultId,
                reqName: targetQc.sample_name,
                reqQcId: targetQc.qc_samples_id,
                reason: parsed.data.rematch_reason.trim(),
                uid: req.user.mst_users_id,
                now,
            });
            const appId = await approvalService_1.ApprovalService.enqueueStep({
                entity_type: 'LAB_RESULT_REMATCH',
                entity_id: labResultId,
                submitted_by_id: req.user.mst_users_id,
                required_approval_level: 1,
                step_order: 1,
                note: `Pengajuan koreksi typo '${lr.sample_name}' -> '${targetQc.sample_name}': ${parsed.data.rematch_reason.trim()}`,
            }, tx);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'QC_ANDON',
                action_type: 'REQUEST_REMATCH',
                entity_type: 'lab_results',
                entity_id: labResultId,
                old_values: { sample_name: lr.sample_name, match_status: lr.match_status },
                new_values: {
                    requested_sample_name: targetQc.sample_name,
                    requested_qc_sample_id: targetQc.qc_samples_id,
                    rematch_reason: parsed.data.rematch_reason.trim(),
                },
                notes: `Pengajuan rematch oleh operator ${req.user.username}`,
            }, tx);
            return appId;
        });
        res.status(201).json({
            ok: true,
            trx_approvals_id: approvalId,
            requested_sample_name: targetQc.sample_name,
            status: 'PENDING_SPV',
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/results', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('LAB_RESULTS', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const where = ['lr.security_level <= @maxSec'];
        const params = { maxSec: req.user.security_level };
        const matchStatuses = parseMultiStatusParam(req.query.match_status, VALID_MATCH_STATUSES);
        if (matchStatuses.length > 0) {
            const ph = matchStatuses.map((st, idx) => {
                const k = `matchStatus_${idx}`;
                params[k] = st;
                return `@${k}`;
            });
            where.push(`lr.match_status IN (${ph.join(', ')})`);
        }
        const releaseStatuses = parseMultiStatusParam(req.query.release_status, VALID_RELEASE_STATUSES);
        if (releaseStatuses.length > 0) {
            const ph = releaseStatuses.map((st, idx) => {
                const k = `releaseStatus_${idx}`;
                params[k] = st;
                return `@${k}`;
            });
            where.push(`lr.release_status IN (${ph.join(', ')})`);
        }
        if (req.query.format_version) {
            where.push('lr.format_version = @fmt');
            params.fmt = req.query.format_version;
        }
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'analyzed_at', 'DESC', 50, 200);
        if (dt.search) {
            where.push(`(LOWER(lr.sample_name) LIKE LOWER(@q)
            OR LOWER(lr.analyst_name) LIKE LOWER(@q)
            OR LOWER(m.machine_code) LIKE LOWER(@q)
            OR LOWER(COALESCE(lr.result_id, '')) LIKE LOWER(@q)
            OR LOWER(COALESCE(qc.batch_no, '')) LIKE LOWER(@q)
            OR LOWER(COALESCE(qc.product_name, '')) LIKE LOWER(@q)
            OR LOWER(COALESCE(u_start.full_name, '')) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const labSortMap = {
            analyzed_at: `lr.analyzed_at ${dt.sortDir}, lr.lab_results_id DESC`,
            sample_name: `lr.sample_name ${dt.sortDir}`,
            machine_code: `m.machine_code ${dt.sortDir}`,
            analyst_name: `lr.analyst_name ${dt.sortDir}`,
            match_status: `lr.match_status ${dt.sortDir}`,
            release_status: `lr.release_status ${dt.sortDir}`,
            sampled_at: `qc.sampled_at ${dt.sortDir}`,
            started_at: `qc.started_at ${dt.sortDir}`,
            completed_at: `qc.completed_at ${dt.sortDir}`,
            waiting_time_minutes: `qc.waiting_time_minutes ${dt.sortDir}`,
            started_by_name: `u_start.full_name ${dt.sortDir}`,
        };
        const orderBySql = labSortMap[dt.sortBy] || labSortMap.analyzed_at;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `lr.*, m.machine_code, m.machine_name, m.brand_model, m.generation_tag,
                    qc.batch_no, qc.product_name, qc.shift, qc.sampled_at,
                    qc.started_at, qc.completed_at, qc.waiting_time_minutes AS qc_waiting_time_minutes,
                    u_start.full_name AS started_by_name,
                    rev.full_name AS reviewed_by_name,
                    rel.full_name AS released_by_name,
                    ta.trx_approvals_id AS pending_approval_id,
                    ta.required_approval_level AS pending_approval_level,
                    ta.submitted_by_id AS pending_submitted_by_id`,
            fromWhereSql: `FROM lab_results lr
                       LEFT JOIN mst_machines m ON m.mst_machines_id = lr.machine_id
                       LEFT JOIN qc_samples qc ON qc.qc_samples_id = lr.qc_sample_id
                       LEFT JOIN mst_users u_start ON u_start.mst_users_id = qc.started_by_id
                       LEFT JOIN mst_users rev ON rev.mst_users_id = lr.reviewed_by_id
                       LEFT JOIN mst_users rel ON rel.mst_users_id = lr.released_by_id
                       LEFT JOIN trx_approvals ta
                         ON ta.entity_type = 'LAB_RESULT_RELEASE'
                        AND ta.entity_id = lr.lab_results_id
                        AND ta.status = 'PENDING'
                       WHERE ${where.join(' AND ')}`,
            orderBySql,
            params,
            page: dt.page,
            limit: dt.limit,
        });
        const hasUnmatched = paged.rows.some((r) => r.match_status === 'UNMATCHED');
        const [allCalibrations, rejectedRows, allQcSamples, allParams] = await Promise.all([
            db.query(`SELECT * FROM lab_calibrations WHERE approval_status = 'APPROVED' ORDER BY last_qualification_date DESC`),
            db.query(`SELECT ta.entity_id, ta.step_order, ta.decided_at,
                  u.full_name AS rejected_by_name, u.username AS rejected_by_username,
                  rol.role_name AS rejected_by_role
           FROM trx_approvals ta
           LEFT JOIN mst_users u ON u.mst_users_id = ta.approver_id
           LEFT JOIN mst_roles rol ON rol.mst_roles_id = u.role_id
           WHERE ta.entity_type = 'LAB_RESULT_RELEASE' AND ta.status = 'REJECTED'
           ORDER BY ta.decided_at DESC`),
            hasUnmatched
                ? db.query(`SELECT qc_samples_id, sample_name, product_name, batch_no, status FROM qc_samples ORDER BY sampled_at DESC`)
                : Promise.resolve([]),
            paged.rows.length > 0
                ? db.query(`SELECT * FROM lab_result_parameters ORDER BY is_primary DESC, param_name ASC`)
                : Promise.resolve([]),
        ]);
        const paramsMap = new Map();
        for (const pr of allParams) {
            const key = String(pr.lab_result_id).toLowerCase();
            const arr = paramsMap.get(key) || [];
            arr.push(pr);
            paramsMap.set(key, arr);
        }
        const rejectedMap = new Map();
        for (const rr of rejectedRows) {
            const key = String(rr.entity_id).toLowerCase();
            if (!rejectedMap.has(key)) {
                rejectedMap.set(key, rr);
            }
        }
        const enriched = paged.rows.map((r) => {
            const cal = (0, calibrations_routes_1.resolveCalibrationOnTestDate)(allCalibrations, r.machine_id, (0, time_1.toDateOnlyStr)(r.analyzed_at));
            const rej = rejectedMap.get(String(r.lab_results_id).toLowerCase());
            const waitMin = r.qc_waiting_time_minutes !== null && r.qc_waiting_time_minutes !== undefined
                ? Number(r.qc_waiting_time_minutes)
                : r.sampled_at
                    ? (0, time_1.diffMinutes)(r.sampled_at, r.started_at || r.analyzed_at)
                    : null;
            const nearMatches = r.match_status === 'UNMATCHED'
                ? (0, matchDiagnostics_1.findNearQcSampleMatches)(allQcSamples, String(r.sample_name || ''))
                : [];
            const mismatchReason = r.match_status === 'UNMATCHED'
                ? (0, matchDiagnostics_1.buildUnmatchedDiagnosticMessage)({
                    parsedSampleName: String(r.sample_name || ''),
                    machineCode: String(r.machine_code || ''),
                    analystName: r.analyst_name,
                    analystUserId: r.analyst_user_id,
                    nearMatches,
                })
                : null;
            return {
                ...r,
                sampled_at: r.sampled_at || null,
                started_at: r.started_at || null,
                completed_at: r.completed_at || null,
                started_by_name: r.started_by_name || null,
                waiting_time_minutes: waitMin,
                rejected_by_name: rej?.rejected_by_name || null,
                rejected_by_username: rej?.rejected_by_username || null,
                rejected_by_role: rej?.rejected_by_role || null,
                rejected_at: rej?.decided_at || null,
                mismatch_reason: mismatchReason,
                calibration_status_on_test_date: cal.status,
                calibration_certificate_no: cal.certificate_no,
                calibration_valid_until: cal.valid_until,
                parameters: paramsMap.get(String(r.lab_results_id).toLowerCase()) || [],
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
router.get('/results/:id/pdf', auth_1.requireAuth, async (req, res) => {
    try {
        const id = String(req.params.id);
        const db = await (0, database_1.getDb)();
        const row = await db.queryOne(`SELECT lab_results_id, pdf_storage_path, pdf_original_filename, sha256_checksum, security_level
         FROM lab_results WHERE lab_results_id = @id`, { id });
        if (!row) {
            res.status(404).json({ error: 'Dokumen hasil uji tidak ditemukan' });
            return;
        }
        if (row.security_level > req.user.security_level) {
            res.status(403).json({ error: 'Security level akun tidak mencukupi untuk melihat PDF ini' });
            return;
        }
        const fullPath = path_1.default.resolve(env_1.env.pdfStorageDir, row.pdf_storage_path);
        if (!fullPath.startsWith(env_1.env.pdfStorageDir) || !fs_1.default.existsSync(fullPath)) {
            res.status(404).json({ error: 'Berkas PDF fisik tidak ditemukan di penyimpanan read-only' });
            return;
        }
        const buf = fs_1.default.readFileSync(fullPath);
        const actualHash = crypto_1.default.createHash('sha256').update(buf).digest('hex');
        if (actualHash !== row.sha256_checksum) {
            res.status(409).json({
                error: 'PERINGATAN INTEGRITAS ALCOA+: Checksum SHA-256 berkas PDF tidak cocok dengan database!',
            });
            return;
        }
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${sanitizeFilename(row.pdf_original_filename)}"`);
        res.setHeader('X-Content-SHA256', actualHash);
        res.send(buf);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
function getEvidenceMimeType(filename) {
    const ext = path_1.default.extname(filename).toLowerCase();
    if (ext === '.pdf')
        return 'application/pdf';
    if (ext === '.png')
        return 'image/png';
    if (ext === '.jpg' || ext === '.jpeg')
        return 'image/jpeg';
    if (ext === '.csv')
        return 'text/csv; charset=utf-8';
    if (ext === '.txt')
        return 'text/plain; charset=utf-8';
    return 'application/octet-stream';
}
router.get('/results/:id/evidence', auth_1.requireAuth, async (req, res) => {
    try {
        const id = String(req.params.id);
        const db = await (0, database_1.getDb)();
        const row = await db.queryOne(`SELECT lab_results_id, pdf_storage_path, pdf_original_filename, evidence_filename, sha256_checksum, security_level
         FROM lab_results WHERE lab_results_id = @id`, { id });
        if (!row) {
            res.status(404).json({ error: 'Berkas bukti tidak ditemukan' });
            return;
        }
        if (row.security_level > req.user.security_level) {
            res.status(403).json({ error: 'Security level akun tidak mencukupi' });
            return;
        }
        const fullPath = path_1.default.resolve(env_1.env.pdfStorageDir, row.pdf_storage_path);
        if (!fullPath.startsWith(env_1.env.pdfStorageDir) || !fs_1.default.existsSync(fullPath)) {
            res.status(404).json({ error: 'Berkas bukti fisik tidak ditemukan' });
            return;
        }
        const buf = fs_1.default.readFileSync(fullPath);
        const actualHash = crypto_1.default.createHash('sha256').update(buf).digest('hex');
        if (actualHash !== row.sha256_checksum) {
            res.status(409).json({
                error: 'PERINGATAN INTEGRITAS ALCOA+: Checksum SHA-256 berkas bukti tidak cocok!',
            });
            return;
        }
        const fname = row.evidence_filename || row.pdf_original_filename;
        res.setHeader('Content-Type', getEvidenceMimeType(fname));
        res.setHeader('Content-Disposition', `inline; filename="${sanitizeFilename(fname)}"`);
        res.setHeader('X-Content-SHA256', actualHash);
        res.send(buf);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/manual-results', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('LAB_RESULTS', 'create'), upload.single('evidence_file'), async (req, res) => {
    try {
        const body = req.body || {};
        let fileBuf = null;
        let evidenceFilename = String(body.evidence_filename || '').trim();
        if (req.file) {
            fileBuf = req.file.buffer;
            evidenceFilename = req.file.originalname || evidenceFilename || 'evidence.bin';
        }
        else if (body.evidence_base64) {
            const rawB64 = String(body.evidence_base64).replace(/^data:[^;]+;base64,/, '');
            fileBuf = Buffer.from(rawB64, 'base64');
            evidenceFilename = evidenceFilename || 'evidence_capture.jpg';
        }
        if (!fileBuf || fileBuf.length === 0) {
            res.status(400).json({
                error: 'Lampiran file bukti (.csv, .txt, .pdf, .jpg, atau .png) wajib diunggah',
            });
            return;
        }
        const db = await (0, database_1.getDb)();
        const computedSha256 = crypto_1.default.createHash('sha256').update(fileBuf).digest('hex');
        const existingBySha = await db.queryOne(`SELECT lab_results_id, sample_name FROM lab_results WHERE sha256_checksum = @sha`, { sha: computedSha256 });
        if (existingBySha) {
            res.status(409).json({
                error: `Duplikasi file bukti ditolak (SHA-256 sama dengan hasil uji '${existingBySha.sample_name}').`,
                code: 'DUPLICATE_SHA256',
            });
            return;
        }
        const qcSampleId = body.qc_sample_id ? String(body.qc_sample_id).trim() : '';
        const sampleNameInput = body.sample_name ? String(body.sample_name).trim() : '';
        const qcSample = qcSampleId
            ? await db.queryOne(`SELECT * FROM qc_samples WHERE qc_samples_id = @id`, { id: qcSampleId })
            : sampleNameInput
                ? await db.queryOne(`SELECT * FROM qc_samples WHERE LOWER(sample_name) = LOWER(@sn)`, {
                    sn: sampleNameInput,
                })
                : null;
        if (!qcSample) {
            res.status(404).json({ error: 'Sampel QC di antrean tidak ditemukan' });
            return;
        }
        const machineId = body.machine_id ? String(body.machine_id).trim() : '';
        const machineCode = body.machine_code ? String(body.machine_code).trim().toUpperCase() : '';
        const machine = machineId
            ? await db.queryOne(`SELECT * FROM mst_machines WHERE mst_machines_id = @id`, { id: machineId })
            : machineCode
                ? await db.queryOne(`SELECT * FROM mst_machines WHERE UPPER(machine_code) = @code`, {
                    code: machineCode,
                })
                : null;
        if (!machine) {
            res.status(404).json({ error: 'Instrumen/Mesin Lab tidak ditemukan di Master Mesin' });
            return;
        }
        let parsedParams = [];
        if (body.parameters) {
            try {
                const rawP = typeof body.parameters === 'string' ? JSON.parse(body.parameters) : body.parameters;
                if (Array.isArray(rawP))
                    parsedParams = rawP;
            }
            catch {
                parsedParams = [];
            }
        }
        const calculationNotes = body.calculation_notes ? String(body.calculation_notes).trim() : null;
        const profileCode = String(machine.input_profile_code || 'STANDARD_NOTES').trim();
        const evalRaw = String(body.evaluation_status || 'INFO').trim().toUpperCase();
        const evaluationStatus = evalRaw === 'PASS' ? 'PASS' : evalRaw === 'FAIL' ? 'FAIL' : 'INFO';
        const analyzedAt = body.analyzed_at ? String(body.analyzed_at) : (0, time_1.formatWibTimestamp)();
        const analystName = body.analyst_name ? String(body.analyst_name).trim() : req.user.full_name;
        const now = (0, time_1.formatWibTimestamp)();
        const relStoragePath = storePdfReadOnly(fileBuf, evidenceFilename, computedSha256);
        const priorSameMachine = await db.query(`SELECT lab_results_id, release_status, test_attempt_no
         FROM lab_results
         WHERE qc_sample_id = @qcId AND machine_id = @machineId
         ORDER BY ingested_at DESC`, { qcId: qcSample.qc_samples_id, machineId: machine.mst_machines_id });
        const latestPrior = priorSameMachine[0] ?? null;
        const retestOfId = latestPrior && (latestPrior.release_status === 'REJECTED' || latestPrior.release_status === 'OOS')
            ? latestPrior.lab_results_id
            : null;
        const nextAttemptNo = priorSameMachine.reduce((mx, row) => Math.max(mx, Number(row.test_attempt_no || 1)), 0) + 1;
        const labResultId = await (0, database_1.withTransaction)(async (tx) => {
            const newId = await tx.insert('lab_results', {
                qc_sample_id: qcSample.qc_samples_id,
                sample_name: qcSample.sample_name,
                result_id: `MAN-${machine.machine_code}-${Date.now()}`,
                template_code: profileCode,
                instrument_serial_no: machine.serial_number || null,
                method_name: body.method_name ? String(body.method_name).trim() : null,
                evaluation_status: evaluationStatus,
                machine_id: machine.mst_machines_id,
                analyst_user_id: req.user.mst_users_id,
                analyst_name: analystName,
                analyzed_at: analyzedAt,
                pdf_original_filename: evidenceFilename,
                pdf_storage_path: relStoragePath,
                pdf_size_bytes: fileBuf.length,
                sha256_checksum: computedSha256,
                match_status: 'MATCHED',
                release_status: 'PENDING_SPV',
                approval_status: 'PENDING_SUPERVISOR',
                input_mode: 'MANUAL_INSTRUMENT',
                evidence_filename: evidenceFilename,
                evidence_sha256: computedSha256,
                calculation_notes: calculationNotes,
                retest_of_lab_result_id: retestOfId,
                superseded_by_id: null,
                test_attempt_no: nextAttemptNo,
                format_version: 'FORMAT_BARU',
                raw_extracted_json: JSON.stringify({
                    profile: profileCode,
                    parameters: parsedParams,
                    calculation_notes: calculationNotes,
                }),
                security_level: 1,
                ingested_at: now,
            });
            for (const p of parsedParams) {
                if (!p || !p.param_name)
                    continue;
                await tx.insert('lab_result_parameters', {
                    lab_result_id: newId,
                    param_name: String(p.param_name).slice(0, 100),
                    param_value_num: p.value_num !== undefined && p.value_num !== null && p.value_num !== ''
                        ? Number(p.value_num)
                        : null,
                    param_value_text: String(p.value_text ?? p.value_num ?? '').slice(0, 255),
                    unit: p.unit ? String(p.unit).slice(0, 30) : null,
                    is_primary: p.is_primary ? 1 : 0,
                });
            }
            if (retestOfId) {
                await tx.execute(`UPDATE lab_results SET superseded_by_id = @newId WHERE lab_results_id = @prevId`, { newId, prevId: retestOfId });
            }
            const waitMin = qcSample.started_at
                ? (0, time_1.diffMinutes)(qcSample.sampled_at, qcSample.started_at)
                : (0, time_1.diffMinutes)(qcSample.sampled_at, analyzedAt);
            await tx.execute(`UPDATE qc_samples
           SET status = 'ANALYZED',
               started_at = COALESCE(started_at, @analyzedAt),
               completed_at = @analyzedAt,
               waiting_time_minutes = COALESCE(waiting_time_minutes, @waitMin)
           WHERE qc_samples_id = @id AND status IN ('QUEUED', 'IN_PROGRESS')`, { id: qcSample.qc_samples_id, analyzedAt, waitMin });
            await approvalService_1.ApprovalService.enqueueStep({
                entity_type: 'LAB_RESULT_RELEASE',
                entity_id: newId,
                submitted_by_id: req.user.mst_users_id,
                required_approval_level: 1,
                step_order: 1,
                note: `Verifikasi hasil uji ${qcSample.sample_name} (${machine.machine_code})`,
            }, tx);
            await (0, auditService_1.recordAudit)({
                actor_user_id: req.user.mst_users_id,
                actor_username: req.user.username,
                actor_role: req.user.role_code,
                ip_address: req.clientIp || '127.0.0.1',
                module_name: 'QC_LABS_MANUAL',
                action_type: 'LAB_RESULT_SUBMITTED',
                entity_type: 'lab_results',
                entity_id: newId,
                new_values: {
                    sample_name: qcSample.sample_name,
                    machine_code: machine.machine_code,
                    input_profile_code: profileCode,
                    evidence_filename: evidenceFilename,
                    evidence_sha256: computedSha256,
                    approval_status: 'PENDING_SUPERVISOR',
                },
                notes: `Submit hasil alat ${machine.machine_code} untuk sampel ${qcSample.sample_name} (SHA-256: ${computedSha256.slice(0, 12)}...)`,
            }, tx);
            return newId;
        });
        res.status(201).json({
            lab_results_id: labResultId,
            sample_name: qcSample.sample_name,
            machine_code: machine.machine_code,
            input_profile_code: profileCode,
            approval_status: 'PENDING_SUPERVISOR',
            release_status: 'PENDING_SPV',
            evidence_filename: evidenceFilename,
            evidence_sha256: computedSha256,
            parameters_count: parsedParams.length,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/ingest-errors', auth_1.requireAgentApiKey, async (req, res) => {
    try {
        const body = req.body || {};
        const stageRaw = String(body.error_stage || 'PARSER_ERROR').trim().toUpperCase();
        const allowedStages = new Set([
            'PARSER_ERROR',
            'HTTP_4XX',
            'DUPLICATE_SHA256',
            'VALIDATION_ERROR',
            'NETWORK_ERROR',
        ]);
        const errorStage = (allowedStages.has(stageRaw) ? stageRaw : 'PARSER_ERROR');
        const filename = String(body.pdf_original_filename || 'unknown.pdf').trim();
        const message = String(body.error_message || 'Kegagalan ingest tanpa pesan').trim();
        const db = await (0, database_1.getDb)();
        const logId = await recordIngestError(db, {
            source_agent: body.source_agent ? String(body.source_agent).trim() : 'python-watcher-agent',
            machine_code: body.machine_code ? String(body.machine_code).trim().toUpperCase() : null,
            instrument_type: body.instrument_type ? String(body.instrument_type).trim().toUpperCase() : null,
            pdf_original_filename: filename,
            sha256_checksum: body.sha256_checksum ? String(body.sha256_checksum).trim().toLowerCase() : null,
            error_stage: errorStage,
            http_status: body.http_status !== undefined && body.http_status !== null ? Number(body.http_status) : null,
            error_message: message,
            failed_file_path: body.failed_file_path ? String(body.failed_file_path).trim() : null,
            raw_context_json: body.raw_context_json
                ? typeof body.raw_context_json === 'string'
                    ? body.raw_context_json
                    : JSON.stringify(body.raw_context_json)
                : null,
        });
        res.status(201).json({ ok: true, ingest_error_logs_id: logId });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/ingest-errors', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('LAB_RESULTS', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'occurred_at', 'DESC', 50, 200);
        const where = ['1=1'];
        const params = {};
        if (req.query.error_stage) {
            where.push('error_stage = @stage');
            params.stage = String(req.query.error_stage).trim().toUpperCase();
        }
        if (dt.search) {
            where.push(`(LOWER(pdf_original_filename) LIKE LOWER(@q)
            OR LOWER(COALESCE(machine_code, '')) LIKE LOWER(@q)
            OR LOWER(error_message) LIKE LOWER(@q)
            OR LOWER(error_stage) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const sortMap = {
            occurred_at: `occurred_at ${dt.sortDir}, ingest_error_logs_id DESC`,
            pdf_original_filename: `pdf_original_filename ${dt.sortDir}`,
            machine_code: `machine_code ${dt.sortDir}`,
            error_stage: `error_stage ${dt.sortDir}`,
            http_status: `http_status ${dt.sortDir}`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.occurred_at;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `*`,
            fromWhereSql: `FROM ingest_error_logs WHERE ${where.join(' AND ')}`,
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
exports.default = router;
