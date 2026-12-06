import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../../config/database';
import { requireAuth } from '../../middleware/auth';
import { requireApprovalLevel, requireMenuPermission } from '../../middleware/rbac';
import { ApprovalError, ApprovalService } from '../approvals/approvalService';
import { recordAudit } from '../trails/auditService';
import { diffMinutes, formatWibTimestamp } from '../../utils/time';

const router = Router();

const createSampleSchema = z.object({
  sample_name: z.string().min(3).max(120),
  product_id: z.string().uuid().nullable().optional(),
  product_name: z.string().min(2).max(180),
  batch_no: z.string().min(2).max(80),
  shift: z.enum(['SHIFT_1', 'SHIFT_2', 'SHIFT_3']),
  volume_ml: z.number().min(0),
  test_type: z.enum(['RUTIN', 'STABILITAS', 'RETAIN']),
  notes: z.string().max(500).nullable().optional(),
});

const reconcileSchema = z.object({
  qc_sample_id: z.string().uuid(),
  reconcile_reason: z.string().min(5).max(500),
});

router.get(
  '/samples',
  requireAuth,
  requireMenuPermission('QC_ANDON', 'view'),
  async (req: Request, res: Response) => {
    try {
      const db = await getDb();
      const where: string[] = ['s.security_level <= @maxSec'];
      const params: Record<string, unknown> = { maxSec: req.user!.security_level };

      if (req.query.status) {
        where.push('s.status = @status');
        params.status = req.query.status;
      }
      if (req.query.shift) {
        where.push('s.shift = @shift');
        params.shift = req.query.shift;
      }
      if (req.query.search) {
        where.push(
          '(LOWER(s.sample_name) LIKE LOWER(@q) OR LOWER(s.batch_no) LIKE LOWER(@q) OR LOWER(s.product_name) LIKE LOWER(@q))'
        );
        params.q = `%${req.query.search}%`;
      }

      const rows = await db.query<any>(
        `SELECT s.*, u.full_name AS sampled_by_name, u.username AS sampled_by_username,
                lr.lab_results_id, lr.analyzed_at, lr.analyst_name, lr.match_status, lr.release_status,
                m.machine_code
         FROM qc_samples s
         INNER JOIN mst_users u ON u.mst_users_id = s.sampled_by_id
         LEFT JOIN lab_results lr ON lr.qc_sample_id = s.qc_samples_id
         LEFT JOIN mst_machines m ON m.mst_machines_id = lr.machine_id
         WHERE ${where.join(' AND ')}
         ORDER BY s.sampled_at DESC, s.qc_samples_id DESC`,
        params
      );

      const enriched = rows.map((r) => ({
        ...r,
        waiting_time_minutes: r.analyzed_at ? diffMinutes(r.sampled_at, r.analyzed_at) : null,
      }));

      res.json({ data: enriched });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.post(
  '/samples',
  requireAuth,
  requireMenuPermission('QC_ANDON', 'create'),
  async (req: Request, res: Response) => {
    try {
      const parsed = createSampleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data sampling QC tidak valid', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const sampleName = d.sample_name.trim();
      const db = await getDb();

      const dup = await db.queryOne(
        `SELECT qc_samples_id FROM qc_samples WHERE LOWER(sample_name) = LOWER(@sampleName)`,
        { sampleName }
      );
      if (dup) {
        res.status(409).json({
          error: `Duplikasi ditolak: Sample Name '${sampleName}' sudah terdaftar di sistem`,
        });
        return;
      }

      const now = formatWibTimestamp();
      const id = await withTransaction(async (tx) => {
        const newId = await tx.insert('qc_samples', {
          sample_name: sampleName,
          product_id: d.product_id ?? null,
          product_name: d.product_name.trim(),
          batch_no: d.batch_no.trim().toUpperCase(),
          shift: d.shift,
          volume_ml: Number(d.volume_ml.toFixed(2)),
          test_type: d.test_type,
          sampled_by_id: req.user!.mst_users_id,
          sampled_at: now,
          status: 'QUEUED',
          security_level: 1,
          notes: d.notes ?? null,
          created_at: now,
        });

        await recordAudit(
          {
            actor_user_id: req.user!.mst_users_id,
            actor_username: req.user!.username,
            actor_role: req.user!.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'QC_ANDON',
            action_type: 'CREATE',
            entity_type: 'qc_samples',
            entity_id: newId,
            new_values: {
              sample_name: sampleName,
              product_name: d.product_name,
              batch_no: d.batch_no,
              shift: d.shift,
              volume_ml: d.volume_ml,
              test_type: d.test_type,
              sampled_at: now,
            },
            notes: `Input sampling QC hulu (0-tier tanpa approval) untuk ${sampleName} (Batch ${d.batch_no})`,
          },
          tx
        );

        return newId;
      });

      res.status(201).json({
        qc_samples_id: id,
        sample_name: sampleName,
        sampled_by: req.user!.full_name,
        sampled_at: now,
        status: 'QUEUED',
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.get(
  '/unmatched',
  requireAuth,
  requireMenuPermission('QC_ANDON', 'view'),
  async (req: Request, res: Response) => {
    try {
      const db = await getDb();
      const rows = await db.query(
        `SELECT lr.lab_results_id, lr.sample_name, lr.result_id, lr.analyst_name, lr.analyzed_at,
                lr.pdf_original_filename, lr.sha256_checksum, lr.match_status,
                lr.requested_sample_name, lr.requested_qc_sample_id, lr.rematch_reason,
                lr.rematch_requested_at, lr.rejection_note,
                req_u.full_name AS rematch_requested_by_name,
                ta.trx_approvals_id AS pending_rematch_approval_id,
                m.machine_code, m.machine_name
         FROM lab_results lr
         INNER JOIN mst_machines m ON m.mst_machines_id = lr.machine_id
         LEFT JOIN mst_users req_u ON req_u.mst_users_id = lr.rematch_requested_by_id
         LEFT JOIN trx_approvals ta
           ON ta.entity_type = 'LAB_RESULT_REMATCH'
          AND ta.entity_id = lr.lab_results_id
          AND ta.status = 'PENDING'
         WHERE lr.match_status = 'UNMATCHED' AND lr.security_level <= @maxSec
         ORDER BY lr.ingested_at DESC`,
        { maxSec: req.user!.security_level }
      );
      res.json({ data: rows });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.post(
  '/reconcile/:labResultId',
  requireAuth,
  requireMenuPermission('QC_ANDON_UNMATCHED', 'approve'),
  requireApprovalLevel(1),
  async (req: Request, res: Response) => {
    try {
      const labResultId = String(req.params.labResultId);
      const parsed = reconcileSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Alasan rekonsiliasi dan ID sampel QC wajib diisi' });
        return;
      }

      const db = await getDb();
      const pending = await db.queryOne<{ trx_approvals_id: string }>(
        `SELECT trx_approvals_id FROM trx_approvals WHERE entity_type = 'LAB_RESULT_REMATCH' AND entity_id = @id AND status = 'PENDING'`,
        { id: labResultId }
      );

      if (pending) {
        await db.execute(
          `UPDATE lab_results SET requested_qc_sample_id = @qcId, rematch_reason = @reason WHERE lab_results_id = @id`,
          { id: labResultId, qcId: parsed.data.qc_sample_id, reason: parsed.data.reconcile_reason.trim() }
        );
        const result = await ApprovalService.processDecision(
          pending.trx_approvals_id,
          'APPROVE',
          parsed.data.reconcile_reason.trim(),
          req.user!,
          req.clientIp || '127.0.0.1'
        );
        res.json({ ok: true, match_status: 'RECONCILED', qc_sample_id: parsed.data.qc_sample_id, ...result });
        return;
      }

      const labRow = await db.queryOne<any>(
        `SELECT * FROM lab_results WHERE lab_results_id = @id`,
        { id: labResultId }
      );
      if (!labRow) {
        res.status(404).json({ error: 'Hasil uji lab tidak ditemukan' });
        return;
      }
      if (labRow.match_status !== 'UNMATCHED') {
        res.status(400).json({ error: 'Hanya hasil uji berstatus UNMATCHED yang dapat direkonsiliasi' });
        return;
      }

      const qcRow = await db.queryOne<any>(
        `SELECT * FROM qc_samples WHERE qc_samples_id = @id`,
        { id: parsed.data.qc_sample_id }
      );
      if (!qcRow) {
        res.status(404).json({ error: 'Sampel QC target tidak ditemukan' });
        return;
      }

      const now = formatWibTimestamp();
      await withTransaction(async (tx) => {
        await tx.execute(
          `UPDATE lab_results
           SET qc_sample_id = @qcId,
               sample_name = @qcSampleName,
               match_status = 'RECONCILED',
               release_status = 'PENDING_SPV',
               reconciled_by_id = @userId,
               reconciled_at = @now,
               reconcile_reason = @reason
           WHERE lab_results_id = @id`,
          {
            id: labResultId,
            qcId: qcRow.qc_samples_id,
            qcSampleName: qcRow.sample_name,
            userId: req.user!.mst_users_id,
            now,
            reason: parsed.data.reconcile_reason.trim(),
          }
        );

        await tx.execute(
          `UPDATE qc_samples SET status = 'RECONCILED' WHERE qc_samples_id = @qcId`,
          { qcId: qcRow.qc_samples_id }
        );

        await tx.insert('trx_approvals', {
          entity_type: 'LAB_RESULT_REMATCH',
          entity_id: labResultId,
          step_order: 1,
          required_approval_level: 1,
          approval_level: req.user!.approval_level,
          submitted_by_id: labRow.analyst_user_id ?? null,
          approver_id: req.user!.mst_users_id,
          status: 'APPROVED',
          comment: `Rekonsiliasi '${labRow.sample_name}' -> QC '${qcRow.sample_name}': ${parsed.data.reconcile_reason}`,
          decision_note: parsed.data.reconcile_reason.trim(),
          decided_at: now,
          created_at: now,
        });

        await ApprovalService.enqueueStep(
          {
            entity_type: 'LAB_RESULT_RELEASE',
            entity_id: labResultId,
            submitted_by_id: labRow.analyst_user_id ?? null,
            required_approval_level: 1,
            step_order: 1,
            note: `Rilis hasil uji pasca-rekonsiliasi ${qcRow.sample_name}`,
          },
          tx
        );

        await recordAudit(
          {
            actor_user_id: req.user!.mst_users_id,
            actor_username: req.user!.username,
            actor_role: req.user!.role_code,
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
          },
          tx
        );
      });

      res.json({ ok: true, match_status: 'RECONCILED', qc_sample_id: qcRow.qc_samples_id });
    } catch (err) {
      if (err instanceof ApprovalError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

export default router;
