"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ApprovalService = exports.ApprovalError = void 0;
const database_1 = require("../../config/database");
const time_1 = require("../../utils/time");
const auditService_1 = require("../trails/auditService");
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
    /**
     * Lists pending approvals matching the current user's approval_level,
     * enriched with entity details (excluding or flagging self-submitted items).
     */
    static async getInboxForUser(user) {
        if (user.approval_level < 1) {
            return { items: [], history: [] };
        }
        const db = await (0, database_1.getDb)();
        const pendingRows = await db.query(`SELECT a.*, sub.username AS submitted_by_username, sub.full_name AS submitted_by_name
       FROM trx_approvals a
       LEFT JOIN mst_users sub ON sub.mst_users_id = a.submitted_by_id
       WHERE a.status = 'PENDING'
         AND a.required_approval_level = @userLevel
       ORDER BY a.created_at DESC`, { userLevel: user.approval_level });
        const enriched = [];
        for (const row of pendingRows) {
            let summary = {};
            if (row.entity_type === 'LAB_RESULT_RELEASE' || row.entity_type === 'LAB_RESULT_REMATCH') {
                const lr = await db.queryOne(`SELECT lr.sample_name, lr.requested_sample_name, lr.rematch_reason, lr.analyst_name,
                  lr.analyzed_at, lr.match_status, lr.release_status, m.machine_code,
                  qc.batch_no, qc.product_name
           FROM lab_results lr
           INNER JOIN mst_machines m ON m.mst_machines_id = lr.machine_id
           LEFT JOIN qc_samples qc ON qc.qc_samples_id = COALESCE(lr.requested_qc_sample_id, lr.qc_sample_id)
           WHERE lr.lab_results_id = @id`, { id: row.entity_id });
                if (lr)
                    summary = lr;
            }
            else if (row.entity_type === 'PROD_BATCH') {
                const pb = await db.queryOne(`SELECT b.batch_no, b.variance_tablets, b.target_tablets, b.good_tablets,
                  b.reject_tablets_calc, b.approval_status,
                  COALESCE(b.investigation_note, b.investigation_notes) AS investigation_note,
                  b.linked_hmi_alarm_id, p.product_name, m.machine_code,
                  hmi.event_code AS linked_alarm_code, hmi.description AS linked_alarm_desc
           FROM prod_batches b
           INNER JOIN mst_products p ON p.mst_products_id = b.product_id
           INNER JOIN mst_machines m ON m.mst_machines_id = b.machine_id
           LEFT JOIN prod_hmi_logs hmi ON hmi.prod_hmi_logs_id = b.linked_hmi_alarm_id
           WHERE b.prod_batches_id = @id`, { id: row.entity_id });
                if (pb)
                    summary = pb;
            }
            else if (row.entity_type === 'LAB_CALIBRATION') {
                const cal = await db.queryOne(`SELECT c.qualification_type, c.certificate_no, c.last_qualification_date,
                  c.next_qualification_date, c.vendor_name, c.approval_status,
                  m.machine_code, m.machine_name
           FROM lab_calibrations c
           INNER JOIN mst_machines m ON m.mst_machines_id = c.machine_id
           WHERE c.lab_calibrations_id = @id`, { id: row.entity_id });
                if (cal)
                    summary = cal;
            }
            else if (row.entity_type === 'MST_PRODUCT') {
                const prd = await db.queryOne(`SELECT product_code, product_name, dosage_form, std_tablet_weight_mg,
                  deviation_tolerance_pct, punch_die_spec, sop_reference, approval_status
           FROM mst_products WHERE mst_products_id = @id`, { id: row.entity_id });
                if (prd)
                    summary = prd;
            }
            const isSelfSubmitted = Boolean(row.submitted_by_id) &&
                String(row.submitted_by_id).toLowerCase() === user.mst_users_id.toLowerCase();
            enriched.push({
                ...row,
                is_self_submitted: isSelfSubmitted,
                can_act: !isSelfSubmitted,
                summary,
            });
        }
        const history = await db.query(`SELECT a.*, app.username AS approver_username, app.full_name AS approver_name,
              sub.username AS submitted_by_username, sub.full_name AS submitted_by_name
       FROM trx_approvals a
       LEFT JOIN mst_users app ON app.mst_users_id = a.approver_id
       LEFT JOIN mst_users sub ON sub.mst_users_id = a.submitted_by_id
       WHERE a.status IN ('APPROVED', 'REJECTED')
       ORDER BY a.decided_at DESC`);
        return { items: enriched, history };
    }
    /**
     * Approves or rejects a pending trx_approvals step, enforcing:
     *  - approval_level >= required_approval_level
     *  - anti self-approval (actor_id != submitted_by_id)
     *  - mandatory decision_note on rejection
     *  - entity state machine transitions & next-step creation
     *  - immutable audit trail entry
     */
    static async processDecision(approvalId, decision, decisionNote, actor, ipAddress) {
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
            if (approval.submitted_by_id &&
                String(approval.submitted_by_id).toLowerCase() === actor.mst_users_id.toLowerCase()) {
                throw new ApprovalError(403, 'Pelanggaran ALCOA+ (Anti Self-Approval): Anda dilarang menyetujui atau menolak pengajuan Anda sendiri');
            }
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
                    nextEntityStatus = 'REJECTED';
                    await tx.execute(`UPDATE lab_results SET release_status = 'REJECTED', rejection_note = @note WHERE lab_results_id = @id`, { id: entityId, note: cleanNote });
                }
                else if (Number(approval.step_order) === 1) {
                    nextEntityStatus = 'PENDING_PM';
                    await tx.execute(`UPDATE lab_results
             SET release_status = 'PENDING_PM', reviewed_by_id = @uid, reviewed_at = @now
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
             SET release_status = 'RELEASED', released_by_id = @uid, released_at = @now
             WHERE lab_results_id = @id`, { id: entityId, uid: actor.mst_users_id, now });
                }
                await (0, auditService_1.recordAudit)({
                    actor_user_id: actor.mst_users_id,
                    actor_username: actor.username,
                    actor_role: actor.role_code,
                    ip_address: ipAddress,
                    module_name: 'LAB_RESULTS',
                    action_type: decision === 'REJECT'
                        ? 'REJECT'
                        : nextEntityStatus === 'RELEASED'
                            ? 'RELEASE_BATCH'
                            : 'APPROVE',
                    entity_type: 'lab_results',
                    entity_id: entityId,
                    old_values: { release_status: lr.release_status },
                    new_values: { release_status: nextEntityStatus },
                    notes: cleanNote,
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
                    await tx.execute(`UPDATE qc_samples SET status = 'RECONCILED' WHERE qc_samples_id = @qcId`, { qcId: qcTarget.qc_samples_id });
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
                    new_values: { approval_status: nextEntityStatus },
                    notes: cleanNote,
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
