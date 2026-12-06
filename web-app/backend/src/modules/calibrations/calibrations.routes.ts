import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router, Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { getDb, parseDataTableQuery, queryPaged, withTransaction } from '../../config/database';
import { env } from '../../config/env';
import { requireAuth } from '../../middleware/auth';
import { requireApprovalLevel, requireMenuPermission } from '../../middleware/rbac';
import { ApprovalError, ApprovalService } from '../approvals/approvalService';
import { recordAudit } from '../trails/auditService';
import { formatWibDateOnly, formatWibTimestamp, toDateOnlyStr } from '../../utils/time';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const createCalibrationSchema = z.object({
  machine_id: z.string().uuid(),
  qualification_type: z.enum(['IQ', 'OQ', 'PQ', 'IQ/OQ/PQ', 'KALIBRASI_BERKALA']),
  last_qualification_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  next_qualification_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  engineer_name: z.string().min(2).max(150),
  vendor_name: z.string().min(2).max(150),
  certificate_no: z.string().min(2).max(120),
  notes: z.string().max(500).nullable().optional(),
});

const approvalDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  comment: z.string().min(3).max(1000).optional(),
  decision_note: z.string().min(3).max(1000).optional(),
});

export function computeCalibrationStatus(
  nextDateVal: string | Date,
  approvalStatus: string,
  refDateVal: string | Date = formatWibDateOnly()
): { status: 'VALID' | 'DUE_SOON' | 'EXPIRED' | 'PENDING_APPROVAL' | 'REJECTED'; days_remaining: number } {
  const ref = new Date(`${toDateOnlyStr(refDateVal)}T00:00:00Z`).getTime();
  const next = new Date(`${toDateOnlyStr(nextDateVal)}T00:00:00Z`).getTime();
  const days = Math.ceil((next - ref) / 86400000);

  if (approvalStatus === 'REJECTED') return { status: 'REJECTED', days_remaining: days };
  if (approvalStatus !== 'APPROVED') return { status: 'PENDING_APPROVAL', days_remaining: days };
  if (days < 0) return { status: 'EXPIRED', days_remaining: days };
  if (days <= 30) return { status: 'DUE_SOON', days_remaining: days };
  return { status: 'VALID', days_remaining: days };
}

export function resolveCalibrationOnTestDate(
  approvedCalibrations: Array<any>,
  machineId: string,
  testDateOnly: string
): {
  status: 'VALID_ON_TEST_DATE' | 'EXPIRED_ON_TEST_DATE' | 'NO_CALIBRATION_RECORD';
  certificate_no: string | null;
  valid_until: string | null;
} {
  // Only consider approved calibrations performed on or before the test date (no future certificate fallback)
  const matchingCal = approvedCalibrations.find(
    (c) => c.machine_id === machineId && toDateOnlyStr(c.last_qualification_date) <= testDateOnly
  );
  if (!matchingCal) {
    return { status: 'NO_CALIBRATION_RECORD', certificate_no: null, valid_until: null };
  }
  const calc = computeCalibrationStatus(
    matchingCal.next_qualification_date,
    matchingCal.approval_status,
    testDateOnly
  );
  return {
    status: calc.status === 'EXPIRED' ? 'EXPIRED_ON_TEST_DATE' : 'VALID_ON_TEST_DATE',
    certificate_no: matchingCal.certificate_no || null,
    valid_until: toDateOnlyStr(matchingCal.next_qualification_date),
  };
}

router.get(
  '/',
  requireAuth,
  requireMenuPermission('LAB_CALIBRATIONS', 'view'),
  async (req: Request, res: Response) => {
    try {
      const db = await getDb();
      const dt = parseDataTableQuery(req.query, 'next_qualification_date', 'ASC', 50, 200);
      const where: string[] = ['c.security_level <= @maxSec'];
      const params: Record<string, unknown> = { maxSec: req.user!.security_level };

      if (dt.search) {
        where.push(
          `(LOWER(m.machine_code) LIKE LOWER(@q)
            OR LOWER(m.machine_name) LIKE LOWER(@q)
            OR LOWER(m.brand_model) LIKE LOWER(@q)
            OR LOWER(c.certificate_no) LIKE LOWER(@q)
            OR LOWER(c.engineer_name) LIKE LOWER(@q)
            OR LOWER(c.vendor_name) LIKE LOWER(@q)
            OR LOWER(COALESCE(pic.full_name, '')) LIKE LOWER(@q))`
        );
        params.q = `%${dt.search}%`;
      }

      const sortMap: Record<string, string> = {
        next_qualification_date: `c.next_qualification_date ${dt.sortDir}, c.lab_calibrations_id DESC`,
        last_qualification_date: `c.last_qualification_date ${dt.sortDir}`,
        machine_code: `m.machine_code ${dt.sortDir}`,
        approval_status: `c.approval_status ${dt.sortDir}`,
        engineer_name: `c.engineer_name ${dt.sortDir}`,
        created_at: `c.created_at ${dt.sortDir}`,
      };
      const orderBySql = sortMap[dt.sortBy] || sortMap.next_qualification_date;

      const paged = await queryPaged<any>(db, {
        selectSql: `c.*, m.machine_code, m.machine_name, m.brand_model, m.generation_tag,
                    m.pic_user_id, pic.full_name AS pic_name,
                    u.full_name AS submitted_by_name,
                    ta.trx_approvals_id AS pending_approval_id,
                    ta.required_approval_level AS pending_approval_level`,
        fromWhereSql: `FROM lab_calibrations c
                       INNER JOIN mst_machines m ON m.mst_machines_id = c.machine_id
                       INNER JOIN mst_users u ON u.mst_users_id = c.submitted_by_id
                       LEFT JOIN mst_users pic ON pic.mst_users_id = m.pic_user_id
                       LEFT JOIN trx_approvals ta
                         ON ta.entity_type = 'LAB_CALIBRATION'
                        AND ta.entity_id = c.lab_calibrations_id
                        AND ta.status = 'PENDING'
                       WHERE ${where.join(' AND ')}`,
        orderBySql,
        params,
        page: dt.page,
        limit: dt.limit,
      });

      const enriched = paged.rows.map((r) => {
        const calc = computeCalibrationStatus(r.next_qualification_date, r.approval_status);
        return {
          ...r,
          last_qualification_date: toDateOnlyStr(r.last_qualification_date),
          next_qualification_date: toDateOnlyStr(r.next_qualification_date),
          computed_status: calc.status,
          days_remaining: calc.days_remaining,
        };
      });

      res.json({
        data: enriched,
        total: paged.total,
        page: paged.page,
        limit: paged.limit,
        total_pages: paged.total_pages,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.post(
  '/',
  requireAuth,
  requireMenuPermission('LAB_CALIBRATIONS', 'create'),
  upload.single('certificate'),
  async (req: Request, res: Response) => {
    try {
      const parsed = createCalibrationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data kalibrasi tidak valid', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const db = await getDb();
      const machine = await db.queryOne<{ mst_machines_id: string; machine_code: string; area: string }>(
        `SELECT mst_machines_id, machine_code, area FROM mst_machines WHERE mst_machines_id = @id`,
        { id: d.machine_id }
      );
      if (!machine || machine.area !== 'LAB') {
        res.status(400).json({ error: 'Mesin harus terdaftar sebagai instrumen area LAB' });
        return;
      }

      let certPath: string | null = null;
      let certSha: string | null = null;
      if (req.file && req.file.buffer.length > 0) {
        certSha = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
        fs.mkdirSync(env.certStorageDir, { recursive: true });
        const safeName = `${certSha.slice(0, 12)}_${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const fullPath = path.join(env.certStorageDir, safeName);
        if (!fs.existsSync(fullPath)) {
          fs.writeFileSync(fullPath, req.file.buffer, { flag: 'wx' });
          try {
            fs.chmodSync(fullPath, 0o444);
          } catch {
            // ignore on unsupported FS
          }
        }
        certPath = safeName;
      }

      const now = formatWibTimestamp();
      const id = await withTransaction(async (tx) => {
        const newId = await tx.insert('lab_calibrations', {
          machine_id: d.machine_id,
          qualification_type: d.qualification_type,
          last_qualification_date: d.last_qualification_date,
          next_qualification_date: d.next_qualification_date,
          engineer_name: d.engineer_name.trim(),
          vendor_name: d.vendor_name.trim(),
          certificate_no: d.certificate_no.trim(),
          certificate_file_path: certPath,
          certificate_sha256: certSha,
          approval_status: 'PENDING_SPV',
          submitted_by_id: req.user!.mst_users_id,
          security_level: 1,
          notes: d.notes ?? null,
          created_at: now,
          updated_at: now,
        });

        await ApprovalService.enqueueStep(
          {
            entity_type: 'LAB_CALIBRATION',
            entity_id: newId,
            submitted_by_id: req.user!.mst_users_id,
            required_approval_level: 1,
            step_order: 1,
            note: `Kalibrasi ${machine.machine_code} (${d.certificate_no})`,
          },
          tx
        );

        await recordAudit(
          {
            actor_user_id: req.user!.mst_users_id,
            actor_username: req.user!.username,
            actor_role: req.user!.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'LAB_CALIBRATIONS',
            action_type: 'CREATE',
            entity_type: 'lab_calibrations',
            entity_id: newId,
            new_values: { ...d, machine_code: machine.machine_code, certificate_sha256: certSha },
            notes: `Pengajuan catatan kalibrasi ${machine.machine_code} (${d.certificate_no})`,
          },
          tx
        );
        return newId;
      });

      res.status(201).json({ lab_calibrations_id: id, approval_status: 'PENDING_SPV' });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.post(
  '/:id/approve',
  requireAuth,
  requireMenuPermission('LAB_CALIBRATIONS', 'approve'),
  requireApprovalLevel(1),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const parsed = approvalDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Keputusan dan komentar approval wajib diisi' });
        return;
      }

      const db = await getDb();
      const pending = await db.queryOne<{ trx_approvals_id: string }>(
        `SELECT trx_approvals_id FROM trx_approvals WHERE entity_type = 'LAB_CALIBRATION' AND entity_id = @id AND status = 'PENDING'`,
        { id }
      );
      if (!pending) {
        res.status(400).json({ error: 'Tidak ada langkah approval PENDING untuk kalibrasi ini' });
        return;
      }

      const note = parsed.data.decision_note || parsed.data.comment || 'Disetujui';
      const result = await ApprovalService.processDecision(
        pending.trx_approvals_id,
        parsed.data.decision,
        note,
        req.user!,
        req.clientIp || '127.0.0.1'
      );

      res.json({ ok: true, lab_calibrations_id: id, approval_status: result.entity_status });
    } catch (err) {
      if (err instanceof ApprovalError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

router.get(
  '/:id/certificate',
  requireAuth,
  requireMenuPermission('LAB_CALIBRATIONS', 'view'),
  async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const db = await getDb();
      const cal = await db.queryOne<{ certificate_file_path: string | null }>(
        `SELECT certificate_file_path FROM lab_calibrations WHERE lab_calibrations_id = @id`,
        { id }
      );
      if (!cal || !cal.certificate_file_path) {
        res.status(404).json({ error: 'Sertifikat PDF belum diunggah' });
        return;
      }
      const fullPath = path.resolve(env.certStorageDir, cal.certificate_file_path);
      if (!fullPath.startsWith(env.certStorageDir) || !fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Berkas sertifikat tidak ditemukan' });
        return;
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline');
      res.send(fs.readFileSync(fullPath));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  }
);

export default router;
