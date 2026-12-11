"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const database_1 = require("../../config/database");
const auth_1 = require("../../middleware/auth");
const rbac_1 = require("../../middleware/rbac");
const time_1 = require("../../utils/time");
const calibrations_routes_1 = require("../calibrations/calibrations.routes");
const lab_routes_1 = require("../lab/lab.routes");
const VALID_MATCH_STATUSES = new Set(['MATCHED', 'UNMATCHED', 'RECONCILED']);
const VALID_RELEASE_STATUSES = new Set([
    'PENDING_SPV',
    'PENDING_PM',
    'RELEASED',
    'REJECTED',
    'OOS',
    'SUPERSEDED',
]);
const router = (0, express_1.Router)();
router.get('/bpom-search', auth_1.requireAuth, (0, rbac_1.requireMenuPermission)('BPOM_AUDIT_SEARCH', 'view'), async (req, res) => {
    try {
        const db = await (0, database_1.getDb)();
        const mode = req.query.mode === 'INTERNAL' ? 'INTERNAL' : 'SERAGAM';
        const where = ['lr.security_level <= @maxSec'];
        const params = { maxSec: req.user.security_level };
        if (req.query.q) {
            where.push(`(LOWER(lr.sample_name) LIKE LOWER(@q)
            OR LOWER(lr.analyst_name) LIKE LOWER(@q)
            OR LOWER(m.machine_code) LIKE LOWER(@q)
            OR LOWER(COALESCE(qc.batch_no, '')) LIKE LOWER(@q)
            OR LOWER(COALESCE(qc.product_name, '')) LIKE LOWER(@q))`);
            params.q = `%${String(req.query.q).trim()}%`;
        }
        if (req.query.shift) {
            where.push('qc.shift = @shift');
            params.shift = req.query.shift;
        }
        if (req.query.machine_code) {
            where.push('UPPER(m.machine_code) = UPPER(@machineCode)');
            params.machineCode = String(req.query.machine_code).trim();
        }
        if (req.query.machine_id) {
            where.push('m.mst_machines_id = @machineId');
            params.machineId = String(req.query.machine_id).trim();
        }
        if (req.query.product_name) {
            where.push("LOWER(COALESCE(qc.product_name, '')) LIKE LOWER(@productName)");
            params.productName = `%${String(req.query.product_name).trim()}%`;
        }
        if (req.query.batch_no) {
            where.push("LOWER(COALESCE(qc.batch_no, '')) LIKE LOWER(@batchNo)");
            params.batchNo = `%${String(req.query.batch_no).trim()}%`;
        }
        if (req.query.format_version && req.query.format_version !== 'ALL') {
            where.push('lr.format_version = @fmt');
            params.fmt = req.query.format_version;
        }
        const matchStatuses = (0, lab_routes_1.parseMultiStatusParam)(req.query.match_status, VALID_MATCH_STATUSES);
        if (matchStatuses.length > 0) {
            const ph = matchStatuses.map((st, idx) => {
                const k = `matchStatus_${idx}`;
                params[k] = st;
                return `@${k}`;
            });
            where.push(`lr.match_status IN (${ph.join(', ')})`);
        }
        const releaseStatuses = (0, lab_routes_1.parseMultiStatusParam)(req.query.release_status, VALID_RELEASE_STATUSES);
        if (releaseStatuses.length > 0) {
            const ph = releaseStatuses.map((st, idx) => {
                const k = `releaseStatus_${idx}`;
                params[k] = st;
                return `@${k}`;
            });
            where.push(`lr.release_status IN (${ph.join(', ')})`);
        }
        if (req.query.date_from) {
            where.push('lr.analyzed_at >= @dateFrom');
            params.dateFrom = `${req.query.date_from} 00:00:00.000`;
        }
        if (req.query.date_to) {
            where.push('lr.analyzed_at <= @dateTo');
            params.dateTo = `${req.query.date_to} 23:59:59.999`;
        }
        const dt = (0, database_1.parseDataTableQuery)(req.query, 'analyzed_at', 'DESC', 50, 200);
        const sortMap = {
            analyzed_at: `lr.analyzed_at ${dt.sortDir}, lr.lab_results_id DESC`,
            sample_name: `lr.sample_name ${dt.sortDir}`,
            batch_no: `qc.batch_no ${dt.sortDir}`,
            product_name: `qc.product_name ${dt.sortDir}`,
            machine_code: `m.machine_code ${dt.sortDir}`,
            sampled_at: `qc.sampled_at ${dt.sortDir}`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.analyzed_at;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `lr.lab_results_id, lr.sample_name, lr.result_id, lr.machine_id,
                    lr.analyst_name, lr.analyzed_at, lr.vial_no, lr.injection_no,
                    lr.injection_volume, lr.run_time_min, lr.pdf_original_filename,
                    lr.sha256_checksum, lr.match_status, lr.release_status,
                    lr.retest_of_lab_result_id, lr.superseded_by_id, lr.test_attempt_no,
                    lr.reviewed_at, lr.released_at, lr.rejection_note,
                    rev.full_name AS reviewed_by_name, rev.username AS reviewed_by_username,
                    rel.full_name AS released_by_name, rel.username AS released_by_username,
                    lr.format_version, lr.ingested_at,
                    m.machine_code, m.machine_name, m.machine_category, m.brand_model, m.generation_tag,
                    qc.qc_samples_id, qc.batch_no, qc.product_name, qc.shift,
                    qc.volume_ml, qc.test_type, qc.priority, qc.sampled_at,
                    qc.started_at, qc.completed_at, qc.waiting_time_minutes, qc.status AS qc_status,
                    u_qc.full_name AS sampled_by_name, u_qc.username AS sampled_by_username`,
            fromWhereSql: `FROM lab_results lr
                       INNER JOIN mst_machines m ON m.mst_machines_id = lr.machine_id
                       LEFT JOIN qc_samples qc ON qc.qc_samples_id = lr.qc_sample_id
                       LEFT JOIN mst_users u_qc ON u_qc.mst_users_id = qc.sampled_by_id
                       LEFT JOIN mst_users rev ON rev.mst_users_id = lr.reviewed_by_id
                       LEFT JOIN mst_users rel ON rel.mst_users_id = lr.released_by_id
                       WHERE ${where.join(' AND ')}`,
            orderBySql,
            params,
            page: dt.page,
            limit: dt.limit,
        });
        const rows = paged.rows;
        const allCalibrations = await db.query(`SELECT * FROM lab_calibrations WHERE approval_status = 'APPROVED' ORDER BY last_qualification_date DESC`);
        const prodBatches = await db.query(`SELECT b.prod_batches_id, b.batch_no, b.shift, b.raw_material_kg, b.target_tablets,
                b.good_tablets, b.reject_tablets_calc, b.variance_tablets, b.approval_status,
                b.reviewed_at AS batch_reviewed_at, b.approved_at AS batch_approved_at,
                rev.full_name AS batch_reviewed_by_name,
                app.full_name AS batch_approved_by_name,
                pm.machine_code AS prod_machine_code, pm.machine_name AS prod_machine_name
         FROM prod_batches b
         INNER JOIN mst_machines pm ON pm.mst_machines_id = b.machine_id
         LEFT JOIN mst_users rev ON rev.mst_users_id = b.reviewed_by_id
         LEFT JOIN mst_users app ON app.mst_users_id = b.approved_by_id`);
        const records = rows.map((r) => {
            const testDateOnly = (0, time_1.toDateOnlyStr)(r.analyzed_at);
            const cal = (0, calibrations_routes_1.resolveCalibrationOnTestDate)(allCalibrations, r.machine_id, testDateOnly);
            const linkedBatch = r.batch_no
                ? prodBatches.find((b) => b.batch_no === r.batch_no) ?? null
                : null;
            const computedWaitMin = r.waiting_time_minutes !== null && r.waiting_time_minutes !== undefined
                ? Number(r.waiting_time_minutes)
                : r.sampled_at
                    ? (0, time_1.diffMinutes)(r.sampled_at, r.started_at || r.analyzed_at)
                    : null;
            const base = {
                lab_results_id: r.lab_results_id,
                mode,
                format_version: r.format_version,
                match_status: r.match_status,
                release_status: r.release_status,
                retest_of_lab_result_id: r.retest_of_lab_result_id || null,
                superseded_by_id: r.superseded_by_id || null,
                test_attempt_no: Number(r.test_attempt_no || 1),
                approval_signoff: {
                    release_status: r.release_status,
                    reviewed_by_name: r.reviewed_by_name || null,
                    reviewed_at: r.reviewed_at || null,
                    released_by_name: r.released_by_name || null,
                    released_at: r.released_at || null,
                    rejection_note: r.rejection_note || null,
                },
                upstream_qc: {
                    qc_samples_id: r.qc_samples_id,
                    sample_name: r.sample_name,
                    product_name: r.product_name || '-',
                    batch_no: r.batch_no || '-',
                    shift: r.shift || '-',
                    priority: r.priority || 'NORMAL',
                    volume_ml: r.volume_ml,
                    test_type: r.test_type || '-',
                    sampled_by_name: r.sampled_by_name || '-',
                    sampled_at: r.sampled_at || null,
                    started_at: r.started_at || null,
                    completed_at: r.completed_at || null,
                    production_batch: linkedBatch,
                },
                buffer: {
                    waiting_time_minutes: computedWaitMin,
                },
                downstream_lab: {
                    machine_code: r.machine_code,
                    machine_name: r.machine_name,
                    machine_category: r.machine_category,
                    brand_model: r.brand_model,
                    analyst_name: r.analyst_name,
                    analyzed_at: r.analyzed_at,
                    calibration_status_on_test_date: cal.status,
                    calibration_certificate_no: cal.certificate_no,
                    calibration_valid_until: cal.valid_until,
                    sha256_checksum: r.sha256_checksum,
                    pdf_original_filename: r.pdf_original_filename,
                    pdf_url: `/api/lab/results/${r.lab_results_id}/evidence`,
                },
            };
            if (mode === 'INTERNAL') {
                return {
                    ...base,
                    internal_details: {
                        generation_tag: r.generation_tag,
                        result_id: r.result_id,
                        vial_no: r.vial_no,
                        injection_no: r.injection_no,
                        injection_volume: r.injection_volume,
                        run_time_min: r.run_time_min,
                        ingested_at: r.ingested_at,
                    },
                };
            }
            return base;
        });
        res.json({
            mode,
            count: records.length,
            total: paged.total,
            page: paged.page,
            limit: paged.limit,
            total_pages: paged.total_pages,
            data: records,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
exports.default = router;
