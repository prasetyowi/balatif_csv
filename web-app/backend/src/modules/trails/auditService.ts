import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { DbClient, getDb, parseDataTableQuery, queryPaged } from '../../config/database';
import { env } from '../../config/env';
import { formatWibTimestamp } from '../../utils/time';

export type AuditActionType =
  | 'LOGIN'
  | 'LOGOUT'
  | 'LOGIN_FAILED'
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'APPROVE'
  | 'REJECT'
  | 'INGEST_PDF'
  | 'RECONCILE'
  | 'REQUEST_REMATCH'
  | 'RELEASE_BATCH'
  | 'HMI_SYNC'
  | 'EXPORT'
  | 'DIGITAL_LOGBOOK'
  | 'RECORD_MASS_BALANCE'
  | 'HMI_USB_IMPORT'
  | 'OFFLINE_LOGIN'
  | 'USER_PASSWORD_CHANGED'
  | 'USER_PROFILE_UPDATED'
  | 'USER_PASSWORD_RESET'
  | 'LAB_RESULT_SUBMITTED'
  | 'LAB_RESULT_APPROVED_L1'
  | 'LAB_RESULT_APPROVED_FINAL'
  | 'LAB_RESULT_REVISION_REQUIRED';

export interface AuditLogInput {
  actor_user_id?: string | null;
  actor_username: string;
  actor_role: string;
  ip_address: string;
  module_name: string;
  action_type: AuditActionType;
  entity_type: string;
  entity_id?: string | null;
  old_values?: unknown;
  new_values?: unknown;
  notes?: string | null;
}

export interface AuditTrailRecord {
  sys_audit_trails_id: string;
  event_time: string;
  actor_user_id: string | null;
  actor_username: string;
  actor_role: string;
  ip_address: string;
  module_name: string;
  action_type: AuditActionType;
  entity_type: string;
  entity_id: string | null;
  old_values_json: string | null;
  new_values_json: string | null;
  notes: string | null;
}

function sanitizeJson(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value, (key, val) => {
    if (key.toLowerCase().includes('password')) return '[REDACTED]';
    return val;
  });
}

/**
 * Permanently appends an immutable audit trail entry (INSERT only).
 */
export async function recordAudit(
  input: AuditLogInput,
  tx?: DbClient
): Promise<string> {
  const client = tx ?? (await getDb());
  return client.insert('sys_audit_trails', {
    event_time: formatWibTimestamp(),
    actor_user_id: input.actor_user_id ?? null,
    actor_username: input.actor_username,
    actor_role: input.actor_role,
    ip_address: input.ip_address || '127.0.0.1',
    module_name: input.module_name,
    action_type: input.action_type,
    entity_type: input.entity_type,
    entity_id: input.entity_id !== undefined && input.entity_id !== null ? String(input.entity_id) : null,
    old_values_json: sanitizeJson(input.old_values),
    new_values_json: sanitizeJson(input.new_values),
    notes: input.notes ?? null,
  });
}

export interface AuditQueryFilter {
  date_from?: string;
  date_to?: string;
  actor_username?: string;
  module_name?: string;
  action_type?: string;
  entity_type?: string;
  search?: string;
  limit?: number;
}

function buildAuditFilterSql(filter: AuditQueryFilter): { whereSql: string; params: Record<string, unknown> } {
  const where: string[] = ['1=1'];
  const params: Record<string, unknown> = {};

  if (filter.date_from) {
    where.push('event_time >= @date_from');
    params.date_from = filter.date_from.length === 10 ? `${filter.date_from} 00:00:00.000` : filter.date_from;
  }
  if (filter.date_to) {
    where.push('event_time <= @date_to');
    params.date_to = filter.date_to.length === 10 ? `${filter.date_to} 23:59:59.999` : filter.date_to;
  }
  if (filter.actor_username) {
    where.push('LOWER(actor_username) LIKE LOWER(@actor_username)');
    params.actor_username = `%${filter.actor_username}%`;
  }
  if (filter.module_name) {
    where.push('module_name = @module_name');
    params.module_name = filter.module_name;
  }
  if (filter.action_type) {
    where.push('action_type = @action_type');
    params.action_type = filter.action_type;
  }
  if (filter.entity_type) {
    where.push('entity_type = @entity_type');
    params.entity_type = filter.entity_type;
  }
  if (filter.search) {
    where.push(
      `(LOWER(actor_username) LIKE LOWER(@search)
        OR LOWER(module_name) LIKE LOWER(@search)
        OR LOWER(action_type) LIKE LOWER(@search)
        OR LOWER(entity_type) LIKE LOWER(@search)
        OR LOWER(COALESCE(entity_id, '')) LIKE LOWER(@search)
        OR LOWER(COALESCE(notes, '')) LIKE LOWER(@search))`
    );
    params.search = `%${filter.search}%`;
  }

  return { whereSql: where.join(' AND '), params };
}

export async function queryAuditTrailsPaged(
  filter: AuditQueryFilter & { page?: number; sort_by?: string; sort_dir?: string }
) {
  const db = await getDb();
  const { whereSql, params } = buildAuditFilterSql(filter);
  const dt = parseDataTableQuery(filter as Record<string, unknown>, 'event_time', 'DESC', 50, 200);
  const sortMap: Record<string, string> = {
    event_time: `event_time ${dt.sortDir}, sys_audit_trails_id DESC`,
    actor_username: `actor_username ${dt.sortDir}, event_time DESC`,
    module_name: `module_name ${dt.sortDir}, event_time DESC`,
    action_type: `action_type ${dt.sortDir}, event_time DESC`,
    entity_type: `entity_type ${dt.sortDir}, event_time DESC`,
  };
  const orderBySql = sortMap[dt.sortBy] || sortMap.event_time;

  return queryPaged<AuditTrailRecord>(db, {
    selectSql: `sys_audit_trails_id, event_time, actor_user_id, actor_username, actor_role, ip_address,
                module_name, action_type, entity_type, entity_id, old_values_json, new_values_json, notes`,
    fromWhereSql: `FROM sys_audit_trails WHERE ${whereSql}`,
    orderBySql,
    params,
    page: dt.page,
    limit: dt.limit,
  });
}

export async function queryAuditTrails(
  filter: AuditQueryFilter
): Promise<AuditTrailRecord[]> {
  const db = await getDb();
  const { whereSql, params } = buildAuditFilterSql(filter);
  const limit = Math.min(Math.max(Number(filter.limit || 50), 1), 2000);

  if (env.dbDriver === 'mssql') {
    return db.query<AuditTrailRecord>(
      `SELECT TOP (${limit}) sys_audit_trails_id, event_time, actor_user_id, actor_username, actor_role, ip_address,
              module_name, action_type, entity_type, entity_id, old_values_json, new_values_json, notes
       FROM sys_audit_trails
       WHERE ${whereSql}
       ORDER BY event_time DESC, sys_audit_trails_id DESC`,
      params
    );
  }

  return db.query<AuditTrailRecord>(
    `SELECT sys_audit_trails_id, event_time, actor_user_id, actor_username, actor_role, ip_address,
            module_name, action_type, entity_type, entity_id, old_values_json, new_values_json, notes
     FROM sys_audit_trails
     WHERE ${whereSql}
     ORDER BY event_time DESC, sys_audit_trails_id DESC
     LIMIT ${limit}`,
    params
  );
}

export async function generateAuditExcelBuffer(
  rows: AuditTrailRecord[]
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Balatif CSV System';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Immutable Audit Trail');

  sheet.columns = [
    { header: 'Audit ID (UUID)', key: 'sys_audit_trails_id', width: 38 },
    { header: 'Waktu Kejadian (WIB)', key: 'event_time', width: 24 },
    { header: 'Username Personal', key: 'actor_username', width: 20 },
    { header: 'Role', key: 'actor_role', width: 18 },
    { header: 'IP Address', key: 'ip_address', width: 16 },
    { header: 'Modul', key: 'module_name', width: 18 },
    { header: 'Aksi', key: 'action_type', width: 15 },
    { header: 'Entitas', key: 'entity_type', width: 18 },
    { header: 'ID Entitas', key: 'entity_id', width: 38 },
    { header: 'Catatan', key: 'notes', width: 35 },
    { header: 'Nilai Lama (JSON)', key: 'old_values_json', width: 40 },
    { header: 'Nilai Baru (JSON)', key: 'new_values_json', width: 40 },
  ];

  sheet.getRow(1).font = { bold: true };
  rows.forEach((r) => sheet.addRow(r));

  const buf = await workbook.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function generateAuditPdfBuffer(
  rows: AuditTrailRecord[],
  exportedBy: string
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 36, size: 'A4', layout: 'landscape' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(14).font('Helvetica-Bold').text('PT BALATIF MALANG — IMMUTABLE AUDIT TRAIL REPORT (CSV / BPOM)');
    doc.fontSize(9).font('Helvetica').text(
      `Diekspor oleh: ${exportedBy} | Waktu Cetak (WIB): ${formatWibTimestamp()} +07:00 | Total Baris: ${rows.length}`
    );
    doc.moveDown(0.75);

    rows.slice(0, 500).forEach((row) => {
      const line = `[${row.sys_audit_trails_id.slice(0, 8)}] ${row.event_time} | ${row.actor_username} (${row.actor_role}) | ${row.ip_address} | ${row.module_name}.${row.action_type} | ${row.entity_type}:${row.entity_id ?? '-'} | ${row.notes ?? ''}`;
      doc.fontSize(8).text(line, { width: 760 });
      if (doc.y > 530) {
        doc.addPage();
      }
    });

    doc.end();
  });
}
