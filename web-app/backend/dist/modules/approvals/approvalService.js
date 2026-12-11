"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ApprovalService = exports.ApprovalError = void 0;
exports.canSelfApprove = canSelfApprove;
const database_1 = require("../../config/database");
const time_1 = require("../../utils/time");
const auditService_1 = require("../trails/auditService");
const TOP_APPROVAL_LEVEL = 2;
const SELF_APPROVAL_ELIGIBLE_ENTITIES = new Set([
    'LAB_CALIBRATION',
    'LAB_RESULT_RELEASE',
]);
function canSelfApprove(actorApprovalLevel, entityType) {
    return (actorApprovalLevel >= TOP_APPROVAL_LEVEL &&
        SELF_APPROVAL_ELIGIBLE_ENTITIES.has(entityType));
}
class ApprovalError extends Error {
    statusCode;
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
    }
}
exports.ApprovalError = ApprovalError;
class ApprovalService {
    /**
     * Creates a PENDING step in trx_approvals inside an active transaction (or fresh DB).
     */
    static async enqueueStep(input, tx) {
        const client = tx ?? (await (0, database_1.getDb)());
        const now = (0, time_1.formatWibTimestamp)();
        const level = input.required_approval_level ?? 1;
        const stepOrder = input.step_order ?? 1;
        // Supersede any stale PENDING row for the same entity_type & entity_id
        await client.execute(`DELETE FROM trx_approvals WHERE entity_type = @et AND entity_id = @eid AND status = 'PENDING'`, { et: input.entity_type, eid: input.entity_id });
        return client.insert('trx_approvals', {
            entity_type: input.entity_type,
            entity_id: input.entity_id,
            step_order: stepOrder,
            required_approval_level: level,
            approval_level: level,
            submitted_by_id: input.submitted_by_id,
            approver_id: null,
            status: 'PENDING',
            comment: input.note ?? null,
            decision_note: null,
            decided_at: null,
            created_at: now,
        });
    }
    static async getPendingCountForUser(user) {
        if (user.approval_level < 1)
            return 0;
        const db = await (0, database_1.getDb)();
        const selfRuleSql = user.approval_level >= TOP_APPROVAL_LEVEL
            ? `(a.submitted_by_id IS NULL OR a.submitted_by_id <> @uid OR a.entity_type IN ('LAB_CALIBRATION', 'LAB_RESULT_RELEASE'))`
            : `(a.submitted_by_id IS NULL OR a.submitted_by_id <> @uid)`;
        const row = await db.queryOne(`SELECT COUNT(*) AS total
       FROM trx_approvals a
       WHERE a.status = 'PENDING'
         AND a.required_approval_level = @userLevel
         AND ${selfRuleSql}`, { userLevel: user.approval_level, uid: user.mst_users_id });
        return Number(row?.total ?? 0);
    }
    /**
     * Lists pending approvals matching the current user's approval_level,
     * server-side paginated (TOP 50), searchable, sortable, and enriched with
     * qc_samples timing/operator columns & PDF link.
     */
    static async getInboxForUser(user, opts = {}) {
        if (user.approval_level < 1) {
            return {
                items: [],
                history: [],
                total_items: 0,
                total_history: 0,
                page: 1,
                limit: 50,
                total_pages: 1,
            };
        }
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(opts, 'created_at', 'DESC', 50, 200);
        const where = [
            "a.status = 'PENDING'",
            'a.required_approval_level = @userLevel',
        ];
        const params = { userLevel: user.approval_level };
        if (dt.search) {
            where.push(`(LOWER(COALESCE(a.comment, '')) LIKE LOWER(@q)
          OR LOWER(a.entity_type) LIKE LOWER(@q)
          OR LOWER(COALESCE(sub.full_name, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(lr.sample_name, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(lr.requested_sample_name, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(lr.analyst_name, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(qc.sample_name, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(qc.batch_no, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(qc.product_name, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(qc_start.full_name, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(pb.batch_no, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(pb_p.product_name, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(cal.certificate_no, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(cal_m.machine_code, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(prd.product_code, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(prd.product_name, '')) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const inboxSortMap = {
            created_at: `a.created_at ${dt.sortDir}`,
            entity_type: `a.entity_type ${dt.sortDir}, a.created_at DESC`,
            submitted_by_name: `sub.full_name ${dt.sortDir}, a.created_at DESC`,
            sampled_at: `qc.sampled_at ${dt.sortDir}, a.created_at DESC`,
            started_at: `qc.started_at ${dt.sortDir}, a.created_at DESC`,
            completed_at: `qc.completed_at ${dt.sortDir}, a.created_at DESC`,
            waiting_time_minutes: `qc.waiting_time_minutes ${dt.sortDir}, a.created_at DESC`,
            started_by_name: `qc_start.full_name ${dt.sortDir}, a.created_at DESC`,
        };
        const orderBySql = inboxSortMap[dt.sortBy] || inboxSortMap.created_at;
        const fromWhereSql = `
      FROM trx_approvals a
      LEFT JOIN mst_users sub ON sub.mst_users_id = a.submitted_by_id
      LEFT JOIN lab_results lr
        ON a.entity_type IN ('LAB_RESULT_RELEASE', 'LAB_RESULT_REMATCH')
       AND lr.lab_results_id = a.entity_id
      LEFT JOIN mst_machines lr_m ON lr_m.mst_machines_id = lr.machine_id
      LEFT JOIN qc_samples qc
        ON qc.qc_samples_id = COALESCE(lr.requested_qc_sample_id, lr.qc_sample_id)
      LEFT JOIN mst_users qc_start ON qc_start.mst_users_id = qc.started_by_id
      LEFT JOIN prod_batches pb
        ON a.entity_type = 'PROD_BATCH' AND pb.prod_batches_id = a.entity_id
      LEFT JOIN mst_products pb_p ON pb_p.mst_products_id = pb.product_id
      LEFT JOIN mst_machines pb_m ON pb_m.mst_machines_id = pb.machine_id
      LEFT JOIN prod_hmi_logs hmi ON hmi.prod_hmi_logs_id = pb.linked_hmi_alarm_id
      LEFT JOIN lab_calibrations cal
        ON a.entity_type = 'LAB_CALIBRATION' AND cal.lab_calibrations_id = a.entity_id
      LEFT JOIN mst_machines cal_m ON cal_m.mst_machines_id = cal.machine_id
      LEFT JOIN mst_products prd
        ON a.entity_type = 'MST_PRODUCT' AND prd.mst_products_id = a.entity_id
      WHERE ${where.join(' AND ')}`;
        const { topClause: histTop, limitClause: histLimit } = (0, database_1.buildLimitClauses)(50, 200);
        const [pagedPending, history, countHistoryRow] = await Promise.all([
            (0, database_1.queryPaged)(db, {
                selectSql: `a.*,
                    sub.username AS submitted_by_username,
                    sub.full_name AS submitted_by_name,
                    lr.sample_name AS lr_sample_name,
                    lr.requested_sample_name AS lr_requested_sample_name,
                    lr.rematch_reason AS lr_rematch_reason,
                    lr.analyst_name AS lr_analyst_name,
                    lr.analyzed_at AS lr_analyzed_at,
                    lr.match_status AS lr_match_status,
                    lr.release_status AS lr_release_status,
                    lr.approval_status AS lr_approval_status,
                    lr.calculation_notes AS lr_calculation_notes,
                    lr.evidence_filename AS lr_evidence_filename,
                    lr.evidence_sha256 AS lr_evidence_sha256,
                    lr.input_mode AS lr_input_mode,
                    lr.pdf_original_filename AS lr_pdf_original_filename,
                    lr.format_version AS lr_format_version,
                    lr_m.machine_code AS lr_machine_code,
                    qc.sampled_at AS qc_sampled_at,
                    qc.started_at AS qc_started_at,
                    qc.completed_at AS qc_completed_at,
                    qc.waiting_time_minutes AS qc_waiting_time_minutes,
                    qc.batch_no AS qc_batch_no,
                    qc.product_name AS qc_product_name,
                    qc_start.full_name AS qc_started_by_name,
                    pb.batch_no AS pb_batch_no,
                    pb.variance_tablets AS pb_variance_tablets,
                    pb.target_tablets AS pb_target_tablets,
                    pb.good_tablets AS pb_good_tablets,
                    pb.reject_tablets_calc AS pb_reject_tablets_calc,
                    pb.approval_status AS pb_approval_status,
                    COALESCE(pb.investigation_note, pb.investigation_notes) AS pb_investigation_note,
                    pb.linked_hmi_alarm_id AS pb_linked_hmi_alarm_id,
                    pb_p.product_name AS pb_product_name,
                    pb_m.machine_code AS pb_machine_code,
                    hmi.event_code AS pb_linked_alarm_code,
                    hmi.description AS pb_linked_alarm_desc,
                    cal.qualification_type AS cal_qualification_type,
                    cal.certificate_no AS cal_certificate_no,
                    cal.certificate_file_path AS cal_certificate_file_path,
                    cal.last_qualification_date AS cal_last_qualification_date,
                    cal.next_qualification_date AS cal_next_qualification_date,
                    cal.vendor_name AS cal_vendor_name,
                    cal.approval_status AS cal_approval_status,
                    cal_m.machine_code AS cal_machine_code,
                    cal_m.machine_name AS cal_machine_name,
                    prd.product_code AS prd_product_code,
                    prd.product_name AS prd_product_name,
                    prd.dosage_form AS prd_dosage_form,
                    prd.std_tablet_weight_mg AS prd_std_tablet_weight_mg,
                    prd.deviation_tolerance_pct AS prd_deviation_tolerance_pct,
                    prd.punch_die_spec AS prd_punch_die_spec,
                    prd.sop_reference AS prd_sop_reference,
                    prd.approval_status AS prd_approval_status`,
                fromWhereSql,
                orderBySql,
                params,
                page: dt.page,
                limit: dt.limit,
            }),
            db.query(`SELECT ${histTop}a.*, app.username AS approver_username, app.full_name AS approver_name,
                sub.username AS submitted_by_username, sub.full_name AS submitted_by_name
         FROM trx_approvals a
         LEFT JOIN mst_users app ON app.mst_users_id = a.approver_id
         LEFT JOIN mst_users sub ON sub.mst_users_id = a.submitted_by_id
         WHERE a.status IN ('APPROVED', 'REJECTED')
         ORDER BY a.decided_at DESC${histLimit}`),
            db.queryOne(`SELECT COUNT(*) AS total FROM trx_approvals WHERE status IN ('APPROVED', 'REJECTED')`),
        ]);
        const pendingRows = pagedPending.rows;
        const enriched = pendingRows.map((row) => {
            let summary = {};
            let pdfUrl = null;
            let pdfFilename = null;
            if (row.entity_type === 'LAB_RESULT_RELEASE' || row.entity_type === 'LAB_RESULT_REMATCH') {
                summary = {
                    sample_name: row.lr_sample_name,
                    requested_sample_name: row.lr_requested_sample_name,
                    rematch_reason: row.lr_rematch_reason,
                    analyst_name: row.lr_analyst_name,
                    analyzed_at: row.lr_analyzed_at,
                    match_status: row.lr_match_status,
                    release_status: row.lr_release_status,
                    approval_status: row.lr_approval_status,
                    calculation_notes: row.lr_calculation_notes,
                    evidence_filename: row.lr_evidence_filename,
                    evidence_sha256: row.lr_evidence_sha256,
                    input_mode: row.lr_input_mode,
                    machine_code: row.lr_machine_code,
                    batch_no: row.qc_batch_no,
                    product_name: row.qc_product_name,
                };
                if (row.lr_format_version === 'FORMAT_BARU') {
                    pdfUrl =
                        row.lr_input_mode === 'MANUAL_INSTRUMENT'
                            ? `/api/lab/results/${row.entity_id}/evidence`
                            : `/api/lab/results/${row.entity_id}/pdf`;
                    pdfFilename = row.lr_evidence_filename || row.lr_pdf_original_filename || 'hasil_uji.pdf';
                }
            }
            else if (row.entity_type === 'PROD_BATCH') {
                summary = {
                    batch_no: row.pb_batch_no,
                    variance_tablets: row.pb_variance_tablets,
                    target_tablets: row.pb_target_tablets,
                    good_tablets: row.pb_good_tablets,
                    reject_tablets_calc: row.pb_reject_tablets_calc,
                    approval_status: row.pb_approval_status,
                    investigation_note: row.pb_investigation_note,
                    linked_hmi_alarm_id: row.pb_linked_hmi_alarm_id,
                    product_name: row.pb_product_name,
                    machine_code: row.pb_machine_code,
                    linked_alarm_code: row.pb_linked_alarm_code,
                    linked_alarm_desc: row.pb_linked_alarm_desc,
                };
            }
            else if (row.entity_type === 'LAB_CALIBRATION') {
                summary = {
                    qualification_type: row.cal_qualification_type,
                    certificate_no: row.cal_certificate_no,
                    last_qualification_date: row.cal_last_qualification_date,
                    next_qualification_date: row.cal_next_qualification_date,
                    vendor_name: row.cal_vendor_name,
                    approval_status: row.cal_approval_status,
                    machine_code: row.cal_machine_code,
                    machine_name: row.cal_machine_name,
                };
                if (row.cal_certificate_file_path) {
                    pdfUrl = `/api/calibrations/${row.entity_id}/certificate`;
                    pdfFilename = row.cal_certificate_no ? `Sertifikat_${row.cal_certificate_no}.pdf` : 'sertifikat.pdf';
                }
            }
            else if (row.entity_type === 'MST_PRODUCT') {
                summary = {
                    product_code: row.prd_product_code,
                    product_name: row.prd_product_name,
                    dosage_form: row.prd_dosage_form,
                    std_tablet_weight_mg: row.prd_std_tablet_weight_mg,
                    deviation_tolerance_pct: row.prd_deviation_tolerance_pct,
                    punch_die_spec: row.prd_punch_die_spec,
                    sop_reference: row.prd_sop_reference,
                    approval_status: row.prd_approval_status,
                };
            }
            const waitMin = row.qc_waiting_time_minutes !== null && row.qc_waiting_time_minutes !== undefined
                ? Number(row.qc_waiting_time_minutes)
                : row.qc_sampled_at
                    ? (0, time_1.diffMinutes)(row.qc_sampled_at, row.qc_started_at || row.lr_analyzed_at)
                    : null;
            const isSelfSubmitted = Boolean(row.submitted_by_id) &&
                String(row.submitted_by_id).toLowerCase() === user.mst_users_id.toLowerCase();
            const canAct = !isSelfSubmitted || canSelfApprove(user.approval_level, row.entity_type);
            return {
                trx_approvals_id: row.trx_approvals_id,
                entity_type: row.entity_type,
                entity_id: row.entity_id,
                step_order: row.step_order,
                required_approval_level: row.required_approval_level,
                approval_level: row.approval_level,
                submitted_by_id: row.submitted_by_id,
                submitted_by_username: row.submitted_by_username,
                submitted_by_name: row.submitted_by_name,
                status: row.status,
                comment: row.comment,
                created_at: row.created_at,
                is_self_submitted: isSelfSubmitted,
                can_act: canAct,
                sampled_at: row.qc_sampled_at || null,
                started_at: row.qc_started_at || null,
                completed_at: row.qc_completed_at || null,
                waiting_time_minutes: waitMin,
                started_by_name: row.qc_started_by_name || null,
                pdf_url: pdfUrl,
                pdf_filename: pdfFilename,
                summary,
            };
        });
        return {
            items: enriched,
            history,
            total_items: pagedPending.total,
            total_history: Number(countHistoryRow?.total ?? history.length),
            page: pagedPending.page,
            limit: pagedPending.limit,
            total_pages: pagedPending.total_pages,
        };
    }
    static async getHistoryPaged(opts = {}) {
        const db = await (0, database_1.getDb)();
        const dt = (0, database_1.parseDataTableQuery)(opts, 'decided_at', 'DESC', 50, 200);
        const where = ["a.status IN ('APPROVED', 'REJECTED')"];
        const params = {};
        if (dt.search) {
            where.push(`(LOWER(a.entity_type) LIKE LOWER(@q)
          OR LOWER(a.status) LIKE LOWER(@q)
          OR LOWER(COALESCE(app.full_name, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(app.username, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(a.decision_note, '')) LIKE LOWER(@q)
          OR LOWER(COALESCE(a.comment, '')) LIKE LOWER(@q))`);
            params.q = `%${dt.search}%`;
        }
        const sortMap = {
            decided_at: `a.decided_at ${dt.sortDir}`,
            entity_type: `a.entity_type ${dt.sortDir}, a.decided_at DESC`,
            approver_name: `app.full_name ${dt.sortDir}`,
            status: `a.status ${dt.sortDir}, a.decided_at DESC`,
        };
        const orderBySql = sortMap[dt.sortBy] || sortMap.decided_at;
        const paged = await (0, database_1.queryPaged)(db, {
            selectSql: `a.*, app.username AS approver_username, app.full_name AS approver_name,
                  sub.username AS submitted_by_username, sub.full_name AS submitted_by_name`,
            fromWhereSql: `FROM trx_approvals a
                     LEFT JOIN mst_users app ON app.mst_users_id = a.approver_id
                     LEFT JOIN mst_users sub ON sub.mst_users_id = a.submitted_by_id
                     WHERE ${where.join(' AND ')}`,
            orderBySql,
            params,
            page: dt.page,
            limit: dt.limit,
        });
        return {
            data: paged.rows,
            total: paged.total,
            page: paged.page,
            limit: paged.limit,
            total_pages: paged.total_pages,
        };
    }
    /**
     * Approves or rejects a pending trx_approvals step, enforcing:
     *  - approval_level >= required_approval_level
     *  - anti self-approval (actor_id != submitted_by_id)
     *  - mandatory decision_note on rejection
     *  - entity state machine transitions & next-step creation
     *  - immutable audit trail entry
     */
    static async processDecision(approvalId, decision, decisionNote, actor, ipAddress, rejectOutcome = 'REJECTED') {
        const cleanNote = decisionNote.trim();
        if (decision === 'REJECT' && cleanNote.length < 3) {
            throw new ApprovalError(400, 'Catatan alasan penolakan (decision_note) wajib diisi');
        }
        return (0, database_1.withTransaction)(async (tx) => {
            const approval = await tx.queryOne(`SELECT * FROM trx_approvals WHERE trx_approvals_id = @id`, { id: approvalId });
            if (!approval) {
                throw new ApprovalError(404, 'Antrean approval tidak ditemukan');
            }
            if (approval.status !== 'PENDING') {
                throw new ApprovalError(400, `Item approval sudah berstatus ${approval.status}`);
            }
            const reqLevel = Number(approval.required_approval_level || approval.approval_level || 1);
            if (actor.approval_level < reqLevel) {
                throw new ApprovalError(403, `Otoritas tidak mencukupi: membutuhkan Approval Level ${reqLevel}, akun Anda Level ${actor.approval_level}`);
            }
            const isSelfSubmitted = Boolean(approval.submitted_by_id) &&
                String(approval.submitted_by_id).toLowerCase() === actor.mst_users_id.toLowerCase();
            const isTopLevelSelfApproval = isSelfSubmitted && canSelfApprove(actor.approval_level, String(approval.entity_type));
            if (isSelfSubmitted && !isTopLevelSelfApproval) {
                throw new ApprovalError(403, 'Pelanggaran ALCOA+ (Anti Self-Approval): Anda dilarang menyetujui atau menolak pengajuan Anda sendiri');
            }
            const auditSelfTrack = isTopLevelSelfApproval
                ? { self_approved_by_top_level: true, submitted_by_id: approval.submitted_by_id }
                : {};
            const trackedNote = isTopLevelSelfApproval
                ? `[Self-Approval Level Tertinggi] ${cleanNote || (decision === 'APPROVE' ? 'Disetujui' : 'Ditolak')}`
                : cleanNote;
            const now = (0, time_1.formatWibTimestamp)();
            const stepStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
            await tx.execute(`UPDATE trx_approvals
         SET status = @status,
             approver_id = @approverId,
             comment = @note,
             decision_note = @note,
             decided_at = @now
         WHERE trx_approvals_id = @id`, {
                id: approvalId,
                status: stepStatus,
                approverId: actor.mst_users_id,
                note: cleanNote || (decision === 'APPROVE' ? 'Disetujui' : 'Ditolak'),
                now,
            });
            const entityType = approval.entity_type;
            const entityId = String(approval.entity_id);
            let nextEntityStatus = stepStatus;
            let nextStepId = null;
            if (entityType === 'LAB_RESULT_RELEASE') {
                const lr = await tx.queryOne(`SELECT * FROM lab_results WHERE lab_results_id = @id`, {
                    id: entityId,
                });
                if (!lr)
                    throw new ApprovalError(404, 'Hasil uji lab tidak ditemukan');
                if (decision === 'REJECT') {
                    nextEntityStatus = rejectOutcome === 'OOS' ? 'OOS' : 'REJECTED';
                    await tx.execute(`UPDATE lab_results
             SET release_status = @relStatus, approval_status = 'REVISION_REQUIRED', rejection_note = @note
             WHERE lab_results_id = @id`, { id: entityId, relStatus: nextEntityStatus, note: cleanNote });
                }
                else if (Number(approval.step_order) === 1) {
                    nextEntityStatus = 'PENDING_PM';
                    await tx.execute(`UPDATE lab_results
             SET release_status = 'PENDING_PM', approval_status = 'PENDING_MANAGER',
                 reviewed_by_id = @uid, reviewed_at = @now
             WHERE lab_results_id = @id`, { id: entityId, uid: actor.mst_users_id, now });
                    nextStepId = await ApprovalService.enqueueStep({
                        entity_type: 'LAB_RESULT_RELEASE',
                        entity_id: entityId,
                        submitted_by_id: approval.submitted_by_id,
                        required_approval_level: 2,
                        step_order: 2,
                        note: `Lanjut final release hasil uji ${lr.sample_name}`,
                    }, tx);
                }
                else {
                    nextEntityStatus = 'RELEASED';
                    await tx.execute(`UPDATE lab_results
             SET release_status = 'RELEASED', approval_status = 'APPROVED',
                 released_by_id = @uid, released_at = @now
             WHERE lab_results_id = @id`, { id: entityId, uid: actor.mst_users_id, now });
                }
                await (0, auditService_1.recordAudit)({
                    actor_user_id: actor.mst_users_id,
                    actor_username: actor.username,
                    actor_role: actor.role_code,
                    ip_address: ipAddress,
                    module_name: 'LAB_RESULTS',
                    action_type: lr.input_mode === 'MANUAL_INSTRUMENT'
                        ? decision === 'REJECT'
                            ? 'LAB_RESULT_REVISION_REQUIRED'
                            : nextEntityStatus === 'RELEASED'
                                ? 'LAB_RESULT_APPROVED_FINAL'
                                : 'LAB_RESULT_APPROVED_L1'
                        : decision === 'REJECT'
                            ? 'REJECT'
                            : nextEntityStatus === 'RELEASED'
                                ? 'RELEASE_BATCH'
                                : 'APPROVE',
                    entity_type: 'lab_results',
                    entity_id: entityId,
                    old_values: { release_status: lr.release_status, approval_status: lr.approval_status },
                    new_values: {
                        release_status: nextEntityStatus,
                        approval_status: decision === 'REJECT'
                            ? 'REVISION_REQUIRED'
                            : nextEntityStatus === 'RELEASED'
                                ? 'APPROVED'
                                : 'PENDING_MANAGER',
                        ...auditSelfTrack,
                    },
                    notes: trackedNote,
                }, tx);
            }
            else if (entityType === 'LAB_RESULT_REMATCH') {
                const lr = await tx.queryOne(`SELECT * FROM lab_results WHERE lab_results_id = @id`, {
                    id: entityId,
                });
                if (!lr)
                    throw new ApprovalError(404, 'Hasil uji lab tidak ditemukan');
                if (decision === 'REJECT') {
                    nextEntityStatus = 'UNMATCHED';
                    await tx.execute(`UPDATE lab_results
             SET rejection_note = @note, requested_sample_name = NULL, requested_qc_sample_id = NULL
             WHERE lab_results_id = @id`, { id: entityId, note: cleanNote });
                    await (0, auditService_1.recordAudit)({
                        actor_user_id: actor.mst_users_id,
                        actor_username: actor.username,
                        actor_role: actor.role_code,
                        ip_address: ipAddress,
                        module_name: 'QC_ANDON',
                        action_type: 'REJECT',
                        entity_type: 'lab_results',
                        entity_id: entityId,
                        old_values: { requested_sample_name: lr.requested_sample_name },
                        new_values: { match_status: 'UNMATCHED' },
                        notes: `Penolakan koreksi rematch: ${cleanNote}`,
                    }, tx);
                }
                else {
                    let qcTarget = null;
                    if (lr.requested_qc_sample_id) {
                        qcTarget = await tx.queryOne(`SELECT * FROM qc_samples WHERE qc_samples_id = @id`, { id: lr.requested_qc_sample_id });
                    }
                    else if (lr.requested_sample_name) {
                        qcTarget = await tx.queryOne(`SELECT * FROM qc_samples WHERE LOWER(sample_name) = LOWER(@sn)`, { sn: lr.requested_sample_name });
                    }
                    if (!qcTarget) {
                        throw new ApprovalError(404, 'Sampel QC target untuk rematch tidak ditemukan');
                    }
                    nextEntityStatus = 'RECONCILED';
                    await tx.execute(`UPDATE lab_results
             SET qc_sample_id = @qcId,
                 sample_name = @qcSampleName,
                 match_status = 'RECONCILED',
                 release_status = 'PENDING_SPV',
                 reconciled_by_id = @uid,
                 reconciled_at = @now,
                 reconcile_reason = @reason,
                 rejection_note = NULL
             WHERE lab_results_id = @id`, {
                        id: entityId,
                        qcId: qcTarget.qc_samples_id,
                        qcSampleName: qcTarget.sample_name,
                        uid: actor.mst_users_id,
                        now,
                        reason: lr.rematch_reason || cleanNote,
                    });
                    const waitMin = qcTarget.started_at
                        ? (0, time_1.diffMinutes)(qcTarget.sampled_at, qcTarget.started_at)
                        : (0, time_1.diffMinutes)(qcTarget.sampled_at, lr.analyzed_at);
                    await tx.execute(`UPDATE qc_samples
             SET status = 'RECONCILED',
                 started_at = COALESCE(started_at, @analyzedAt),
                 completed_at = COALESCE(completed_at, @analyzedAt),
                 waiting_time_minutes = COALESCE(waiting_time_minutes, @waitMin)
             WHERE qc_samples_id = @qcId`, { qcId: qcTarget.qc_samples_id, analyzedAt: lr.analyzed_at, waitMin });
                    // Once matched/reconciled, trigger standard 2-tier release workflow
                    nextStepId = await ApprovalService.enqueueStep({
                        entity_type: 'LAB_RESULT_RELEASE',
                        entity_id: entityId,
                        submitted_by_id: lr.rematch_requested_by_id || approval.submitted_by_id,
                        required_approval_level: 1,
                        step_order: 1,
                        note: `Rilis hasil uji pasca-rekonsiliasi ${qcTarget.sample_name}`,
                    }, tx);
                    await (0, auditService_1.recordAudit)({
                        actor_user_id: actor.mst_users_id,
                        actor_username: actor.username,
                        actor_role: actor.role_code,
                        ip_address: ipAddress,
                        module_name: 'QC_ANDON',
                        action_type: 'RECONCILE',
                        entity_type: 'lab_results',
                        entity_id: entityId,
                        old_values: {
                            sample_name: lr.sample_name,
                            qc_sample_id: lr.qc_sample_id,
                            match_status: lr.match_status,
                        },
                        new_values: {
                            sample_name: qcTarget.sample_name,
                            qc_sample_id: qcTarget.qc_samples_id,
                            match_status: 'RECONCILED',
                        },
                        notes: `${lr.rematch_reason || ''} | Disetujui: ${cleanNote}`,
                    }, tx);
                }
            }
            else if (entityType === 'PROD_BATCH') {
                const batch = await tx.queryOne(`SELECT * FROM prod_batches WHERE prod_batches_id = @id`, { id: entityId });
                if (!batch)
                    throw new ApprovalError(404, 'Data batch produksi tidak ditemukan');
                const isAnomaly = Number(batch.variance_tablets) !== 0;
                if (decision === 'REJECT') {
                    nextEntityStatus = 'REJECTED';
                    await tx.execute(`UPDATE prod_batches SET approval_status = 'REJECTED', rejection_note = @note, updated_at = @now WHERE prod_batches_id = @id`, { id: entityId, note: cleanNote, now });
                }
                else if (Number(approval.step_order) === 1 && isAnomaly) {
                    // Anomaly requires 2 levels: SPV -> PENDING_PM -> PM
                    nextEntityStatus = 'PENDING_PM';
                    await tx.execute(`UPDATE prod_batches
             SET approval_status = 'PENDING_PM', reviewed_by_id = @uid, reviewed_at = @now, updated_at = @now
             WHERE prod_batches_id = @id`, { id: entityId, uid: actor.mst_users_id, now });
                    nextStepId = await ApprovalService.enqueueStep({
                        entity_type: 'PROD_BATCH',
                        entity_id: entityId,
                        submitted_by_id: approval.submitted_by_id,
                        required_approval_level: 2,
                        step_order: 2,
                        note: `Final approval anomali Mass Balance Batch ${batch.batch_no} (Variance: ${batch.variance_tablets})`,
                    }, tx);
                }
                else {
                    // Either Normal (Step 1 SPV -> APPROVED) or Anomaly Step 2 (PM -> APPROVED)
                    nextEntityStatus = 'APPROVED';
                    if (Number(approval.step_order) === 1) {
                        await tx.execute(`UPDATE prod_batches
               SET approval_status = 'APPROVED', reviewed_by_id = @uid, reviewed_at = @now,
                   approved_by_id = @uid, approved_at = @now, updated_at = @now
               WHERE prod_batches_id = @id`, { id: entityId, uid: actor.mst_users_id, now });
                    }
                    else {
                        await tx.execute(`UPDATE prod_batches
               SET approval_status = 'APPROVED', approved_by_id = @uid, approved_at = @now, updated_at = @now
               WHERE prod_batches_id = @id`, { id: entityId, uid: actor.mst_users_id, now });
                    }
                }
                await (0, auditService_1.recordAudit)({
                    actor_user_id: actor.mst_users_id,
                    actor_username: actor.username,
                    actor_role: actor.role_code,
                    ip_address: ipAddress,
                    module_name: 'PROD_MASS_BALANCE',
                    action_type: decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
                    entity_type: 'prod_batches',
                    entity_id: entityId,
                    old_values: { approval_status: batch.approval_status },
                    new_values: { approval_status: nextEntityStatus },
                    notes: cleanNote,
                }, tx);
            }
            else if (entityType === 'LAB_CALIBRATION') {
                const cal = await tx.queryOne(`SELECT * FROM lab_calibrations WHERE lab_calibrations_id = @id`, { id: entityId });
                if (!cal)
                    throw new ApprovalError(404, 'Data kalibrasi tidak ditemukan');
                if (decision === 'REJECT') {
                    nextEntityStatus = 'REJECTED';
                    await tx.execute(`UPDATE lab_calibrations SET approval_status = 'REJECTED', updated_at = @now WHERE lab_calibrations_id = @id`, { id: entityId, now });
                }
                else if (Number(approval.step_order) === 1) {
                    nextEntityStatus = 'PENDING_PM';
                    await tx.execute(`UPDATE lab_calibrations SET approval_status = 'PENDING_PM', updated_at = @now WHERE lab_calibrations_id = @id`, { id: entityId, now });
                    nextStepId = await ApprovalService.enqueueStep({
                        entity_type: 'LAB_CALIBRATION',
                        entity_id: entityId,
                        submitted_by_id: approval.submitted_by_id,
                        required_approval_level: 2,
                        step_order: 2,
                        note: `Final approval kalibrasi sertifikat ${cal.certificate_no}`,
                    }, tx);
                }
                else {
                    nextEntityStatus = 'APPROVED';
                    await tx.execute(`UPDATE lab_calibrations SET approval_status = 'APPROVED', updated_at = @now WHERE lab_calibrations_id = @id`, { id: entityId, now });
                }
                await (0, auditService_1.recordAudit)({
                    actor_user_id: actor.mst_users_id,
                    actor_username: actor.username,
                    actor_role: actor.role_code,
                    ip_address: ipAddress,
                    module_name: 'LAB_CALIBRATIONS',
                    action_type: decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
                    entity_type: 'lab_calibrations',
                    entity_id: entityId,
                    old_values: { approval_status: cal.approval_status },
                    new_values: { approval_status: nextEntityStatus, ...auditSelfTrack },
                    notes: trackedNote,
                }, tx);
            }
            else if (entityType === 'MST_PRODUCT') {
                const prd = await tx.queryOne(`SELECT * FROM mst_products WHERE mst_products_id = @id`, { id: entityId });
                if (!prd)
                    throw new ApprovalError(404, 'Data master produk tidak ditemukan');
                if (decision === 'REJECT') {
                    nextEntityStatus = 'REJECTED';
                    await tx.execute(`UPDATE mst_products SET approval_status = 'REJECTED', rejection_note = @note, updated_at = @now WHERE mst_products_id = @id`, { id: entityId, note: cleanNote, now });
                }
                else if (Number(approval.step_order) === 1) {
                    nextEntityStatus = 'PENDING_PM';
                    await tx.execute(`UPDATE mst_products
             SET approval_status = 'PENDING_PM', reviewed_by_id = @uid, reviewed_at = @now, updated_at = @now
             WHERE mst_products_id = @id`, { id: entityId, uid: actor.mst_users_id, now });
                    nextStepId = await ApprovalService.enqueueStep({
                        entity_type: 'MST_PRODUCT',
                        entity_id: entityId,
                        submitted_by_id: approval.submitted_by_id,
                        required_approval_level: 2,
                        step_order: 2,
                        note: `Final approval SOP produk ${prd.product_code}`,
                    }, tx);
                }
                else {
                    nextEntityStatus = 'APPROVED';
                    await tx.execute(`UPDATE mst_products
             SET approval_status = 'APPROVED', approved_by_id = @uid, approved_at = @now, updated_at = @now
             WHERE mst_products_id = @id`, { id: entityId, uid: actor.mst_users_id, now });
                }
                await (0, auditService_1.recordAudit)({
                    actor_user_id: actor.mst_users_id,
                    actor_username: actor.username,
                    actor_role: actor.role_code,
                    ip_address: ipAddress,
                    module_name: 'MASTER_PRODUCTS',
                    action_type: decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
                    entity_type: 'mst_products',
                    entity_id: entityId,
                    old_values: { approval_status: prd.approval_status },
                    new_values: { approval_status: nextEntityStatus },
                    notes: cleanNote,
                }, tx);
            }
            return {
                trx_approvals_id: approvalId,
                entity_type: entityType,
                entity_id: entityId,
                step_status: stepStatus,
                entity_status: nextEntityStatus,
                next_trx_approvals_id: nextStepId,
            };
        });
    }
}
exports.ApprovalService = ApprovalService;
