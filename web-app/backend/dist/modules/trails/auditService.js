"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordAudit = recordAudit;
exports.queryAuditTrailsPaged = queryAuditTrailsPaged;
exports.queryAuditTrails = queryAuditTrails;
exports.generateAuditExcelBuffer = generateAuditExcelBuffer;
exports.generateAuditPdfBuffer = generateAuditPdfBuffer;
const exceljs_1 = __importDefault(require("exceljs"));
const pdfkit_1 = __importDefault(require("pdfkit"));
const database_1 = require("../../config/database");
const env_1 = require("../../config/env");
const time_1 = require("../../utils/time");
function sanitizeJson(value) {
    if (value === undefined || value === null)
        return null;
    return JSON.stringify(value, (key, val) => {
        if (key.toLowerCase().includes('password'))
            return '[REDACTED]';
        return val;
    });
}
/**
 * Permanently appends an immutable audit trail entry (INSERT only).
 */
async function recordAudit(input, tx) {
    const client = tx ?? (await (0, database_1.getDb)());
    return client.insert('sys_audit_trails', {
        event_time: (0, time_1.formatWibTimestamp)(),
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
function buildAuditFilterSql(filter) {
    const where = ['1=1'];
    const params = {};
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
        where.push(`(LOWER(actor_username) LIKE LOWER(@search)
        OR LOWER(module_name) LIKE LOWER(@search)
        OR LOWER(action_type) LIKE LOWER(@search)
        OR LOWER(entity_type) LIKE LOWER(@search)
        OR LOWER(COALESCE(entity_id, '')) LIKE LOWER(@search)
        OR LOWER(COALESCE(notes, '')) LIKE LOWER(@search))`);
        params.search = `%${filter.search}%`;
    }
    return { whereSql: where.join(' AND '), params };
}
async function queryAuditTrailsPaged(filter) {
    const db = await (0, database_1.getDb)();
    const { whereSql, params } = buildAuditFilterSql(filter);
    const dt = (0, database_1.parseDataTableQuery)(filter, 'event_time', 'DESC', 50, 200);
    const sortMap = {
        event_time: `event_time ${dt.sortDir}, sys_audit_trails_id DESC`,
        actor_username: `actor_username ${dt.sortDir}, event_time DESC`,
        module_name: `module_name ${dt.sortDir}, event_time DESC`,
        action_type: `action_type ${dt.sortDir}, event_time DESC`,
        entity_type: `entity_type ${dt.sortDir}, event_time DESC`,
    };
    const orderBySql = sortMap[dt.sortBy] || sortMap.event_time;
    return (0, database_1.queryPaged)(db, {
        selectSql: `sys_audit_trails_id, event_time, actor_user_id, actor_username, actor_role, ip_address,
                module_name, action_type, entity_type, entity_id, old_values_json, new_values_json, notes`,
        fromWhereSql: `FROM sys_audit_trails WHERE ${whereSql}`,
        orderBySql,
        params,
        page: dt.page,
        limit: dt.limit,
    });
}
async function queryAuditTrails(filter) {
    const db = await (0, database_1.getDb)();
    const { whereSql, params } = buildAuditFilterSql(filter);
    const limit = Math.min(Math.max(Number(filter.limit || 50), 1), 2000);
    if (env_1.env.dbDriver === 'mssql') {
        return db.query(`SELECT TOP (${limit}) sys_audit_trails_id, event_time, actor_user_id, actor_username, actor_role, ip_address,
              module_name, action_type, entity_type, entity_id, old_values_json, new_values_json, notes
       FROM sys_audit_trails
       WHERE ${whereSql}
       ORDER BY event_time DESC, sys_audit_trails_id DESC`, params);
    }
    return db.query(`SELECT sys_audit_trails_id, event_time, actor_user_id, actor_username, actor_role, ip_address,
            module_name, action_type, entity_type, entity_id, old_values_json, new_values_json, notes
     FROM sys_audit_trails
     WHERE ${whereSql}
     ORDER BY event_time DESC, sys_audit_trails_id DESC
     LIMIT ${limit}`, params);
}
async function generateAuditExcelBuffer(rows) {
    const workbook = new exceljs_1.default.Workbook();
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
async function generateAuditPdfBuffer(rows, exportedBy) {
    return new Promise((resolve, reject) => {
        const doc = new pdfkit_1.default({ margin: 36, size: 'A4', layout: 'landscape' });
        const chunks = [];
        doc.on('data', (chunk) => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        doc.fontSize(14).font('Helvetica-Bold').text('PT BALATIF MALANG — IMMUTABLE AUDIT TRAIL REPORT (CSV / BPOM)');
        doc.fontSize(9).font('Helvetica').text(`Diekspor oleh: ${exportedBy} | Waktu Cetak (WIB): ${(0, time_1.formatWibTimestamp)()} +07:00 | Total Baris: ${rows.length}`);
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
