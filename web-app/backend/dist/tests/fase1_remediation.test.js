"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const http_1 = __importDefault(require("http"));
const env_1 = require("../config/env");
const testDbPath = path_1.default.resolve(process.cwd(), './data/test_fase1.sqlite');
const testPdfDir = path_1.default.resolve(process.cwd(), './data/test_fase1_pdfs');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env_1.env.dbDriver = 'sqlite';
env_1.env.sqliteDbPath = testDbPath;
env_1.env.pdfStorageDir = testPdfDir;
const initSqlite_1 = require("../scripts/initSqlite");
const database_1 = require("../config/database");
const app_1 = require("../app");
const time_1 = require("../utils/time");
async function reqJson(baseUrl, method, url, body, headers = {}) {
    const res = await fetch(`${baseUrl}${url}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
}
async function login(baseUrl, username) {
    const res = await reqJson(baseUrl, 'POST', '/api/auth/login', {
        username,
        password: 'Balatif#2026',
    });
    assert_1.default.strictEqual(res.status, 200, `Login failed for ${username}`);
    return res.data;
}
async function run() {
    fs_1.default.rmSync(testPdfDir, { recursive: true, force: true });
    (0, initSqlite_1.initializeSqliteDatabase)(testDbPath, true);
    const app = (0, app_1.createApp)();
    const server = http_1.default.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const addr = server.address();
    (0, assert_1.default)(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
        const qcAuth = await login(baseUrl, 'budi.qc');
        const labAuth = await login(baseUrl, 'siti.lab');
        const spvAuth = await login(baseUrl, 'hendro.spv');
        // 1. Sample Name regex validation rejects unsupported special symbols, accepts format like '0010148281 (11.06.26)'
        const badSample = await reqJson(baseUrl, 'POST', '/api/qc/samples', {
            sample_name: 'INVALID@SAMPLE#NAME',
            product_name: 'Paracetamol 500 mg Tablet',
            batch_no: 'B261206F1',
            shift: 'SHIFT_1',
            volume_ml: 25,
            test_type: 'RUTIN',
            priority: 'URGENT',
        }, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(badSample.status, 400);
        const jascoStyleSample = await reqJson(baseUrl, 'POST', '/api/qc/samples', {
            sample_name: '0010148281 (11.06.26)',
            product_name: 'Ibuprofen 400mg',
            batch_no: 'B261126-01',
            shift: 'SHIFT_1',
            volume_ml: 25,
            test_type: 'RUTIN',
            priority: 'NORMAL',
        }, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(jascoStyleSample.status, 201);
        assert_1.default.strictEqual(jascoStyleSample.data.sample_name, '0010148281 (11.06.26)');
        // 2. Valid urgent sample input + start-test transition
        const goodSample = await reqJson(baseUrl, 'POST', '/api/qc/samples', {
            sample_name: 'pct-f1-001',
            product_name: 'Paracetamol 500 mg Tablet',
            batch_no: 'B261206F1',
            shift: 'SHIFT_1',
            volume_ml: 25,
            test_type: 'RUTIN',
            priority: 'URGENT',
        }, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(goodSample.status, 201);
        assert_1.default.strictEqual(goodSample.data.sample_name, 'PCT-F1-001');
        assert_1.default.strictEqual(goodSample.data.priority, 'URGENT');
        const startRes = await reqJson(baseUrl, 'POST', `/api/qc/samples/${goodSample.data.qc_samples_id}/start-test`, undefined, { Authorization: `Bearer ${labAuth.token}` });
        assert_1.default.strictEqual(startRes.status, 200);
        assert_1.default.strictEqual(startRes.data.status, 'IN_PROGRESS');
        (0, assert_1.default)(startRes.data.started_at);
        // 3. Ingest PDF with normalized analyst_name ("Siti Rahmawati" -> matches "Siti Rahmawati, S.Si.")
        // and test date BEFORE seeded calibration (no future certificate fallback!)
        const dummyPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
        const sha256 = crypto_1.default.createHash('sha256').update(dummyPdf).digest('hex');
        const ingest = await reqJson(baseUrl, 'POST', '/api/lab/ingest', {
            sample_name: 'PCT-F1-001',
            machine_code: 'HPLC-03',
            detected_instrument_code: 'HPLC-01',
            analyst_name: 'Siti Rahmawati',
            analyzed_at: '2020-01-15 10:00:00.000',
            result_id: 'F1-RES-001',
            vial_no: 'V-12',
            injection_no: '2',
            injection_volume: 15,
            run_time_min: 12.5,
            pdf_original_filename: 'PCT-F1-001.pdf',
            pdf_base64: dummyPdf.toString('base64'),
            sha256_checksum: sha256,
        }, { 'X-Agent-Api-Key': env_1.env.agentApiKey });
        assert_1.default.strictEqual(ingest.status, 201);
        const labList = await reqJson(baseUrl, 'GET', '/api/lab/results?search=PCT-F1-001&limit=50&sort_by=started_at&sort_dir=DESC', undefined, { Authorization: `Bearer ${labAuth.token}` });
        assert_1.default.strictEqual(labList.status, 200);
        assert_1.default.strictEqual(labList.data.limit, 50);
        (0, assert_1.default)(typeof labList.data.total === 'number');
        const rec = labList.data.data.find((x) => x.sample_name === 'PCT-F1-001');
        (0, assert_1.default)(rec);
        (0, assert_1.default)(rec.analyst_user_id, 'Expected normalized analyst_name to resolve analyst_user_id');
        assert_1.default.strictEqual(rec.detected_instrument_code, 'HPLC-01');
        assert_1.default.strictEqual(rec.calibration_status_on_test_date, 'NO_CALIBRATION_RECORD');
        (0, assert_1.default)(rec.sampled_at, 'Expected qc_samples.sampled_at on lab_results');
        (0, assert_1.default)(rec.started_at, 'Expected qc_samples.started_at on lab_results');
        (0, assert_1.default)(rec.completed_at, 'Expected qc_samples.completed_at on lab_results');
        (0, assert_1.default)(rec.started_by_name, 'Expected qc_samples started_by_name on lab_results');
        (0, assert_1.default)(typeof rec.waiting_time_minutes === 'number');
        // 3b. Check QC samples TOP 50 + sort + total
        const qcList = await reqJson(baseUrl, 'GET', '/api/qc/samples?limit=50&sort_by=waiting_time_minutes&sort_dir=DESC&search=PCT-F1-001', undefined, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(qcList.status, 200);
        assert_1.default.strictEqual(qcList.data.limit, 50);
        (0, assert_1.default)(qcList.data.total >= 1);
        (0, assert_1.default)(qcList.data.data[0].started_by_name);
        // 3c. Check Approvals Inbox Count + Server-Side TOP 50 + qc_samples columns + PDF url
        const countRes = await reqJson(baseUrl, 'GET', '/api/approvals/inbox/count', undefined, {
            Authorization: `Bearer ${spvAuth.token}`,
        });
        assert_1.default.strictEqual(countRes.status, 200);
        (0, assert_1.default)(countRes.data.pending_count >= 1);
        const inboxRes = await reqJson(baseUrl, 'GET', '/api/approvals/inbox?limit=50&sort_by=sampled_at&sort_dir=DESC&search=PCT-F1-001', undefined, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(inboxRes.status, 200);
        assert_1.default.strictEqual(inboxRes.data.limit, 50);
        (0, assert_1.default)(inboxRes.data.total_items >= 1);
        const inboxItem = inboxRes.data.items.find((x) => x.entity_type === 'LAB_RESULT_RELEASE' && x.summary.sample_name === 'PCT-F1-001');
        (0, assert_1.default)(inboxItem, 'Expected PCT-F1-001 in Supervisor inbox');
        (0, assert_1.default)(inboxItem.sampled_at);
        (0, assert_1.default)(inboxItem.started_at);
        (0, assert_1.default)(inboxItem.completed_at);
        (0, assert_1.default)(inboxItem.started_by_name);
        (0, assert_1.default)(typeof inboxItem.waiting_time_minutes === 'number');
        assert_1.default.strictEqual(inboxItem.pdf_url, `/api/lab/results/${inboxItem.entity_id}/pdf`);
        // 3d. Reject item via approval inbox and verify rejected_by_name is exposed on /api/lab/results
        const rejectRes = await reqJson(baseUrl, 'POST', `/api/approvals/${inboxItem.trx_approvals_id}/reject`, { decision_note: 'Kromatogram perlu injeksi ulang' }, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(rejectRes.status, 200);
        assert_1.default.strictEqual(rejectRes.data.entity_status, 'REJECTED');
        const labAfterReject = await reqJson(baseUrl, 'GET', '/api/lab/results?search=PCT-F1-001', undefined, { Authorization: `Bearer ${labAuth.token}` });
        assert_1.default.strictEqual(labAfterReject.status, 200);
        const rejectedRec = labAfterReject.data.data.find((x) => x.sample_name === 'PCT-F1-001');
        assert_1.default.strictEqual(rejectedRec.release_status, 'REJECTED');
        assert_1.default.strictEqual(rejectedRec.rejected_by_name, spvAuth.user.full_name);
        (0, assert_1.default)(rejectedRec.rejected_by_role);
        (0, assert_1.default)(rejectedRec.rejected_at);
        // 4. BPOM audit search supports machine_code, product_name, batch_no and no future calibration fallback
        const auditRes = await reqJson(baseUrl, 'GET', '/api/audit/bpom-search?machine_code=HPLC-03&batch_no=B261206F1&product_name=Paracetamol&mode=INTERNAL', undefined, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(auditRes.status, 200);
        const auditRec = auditRes.data.data.find((x) => x.upstream_qc.sample_name === 'PCT-F1-001');
        (0, assert_1.default)(auditRec);
        assert_1.default.strictEqual(auditRec.upstream_qc.priority, 'URGENT');
        (0, assert_1.default)(auditRec.upstream_qc.started_at);
        assert_1.default.strictEqual(auditRec.downstream_lab.calibration_status_on_test_date, 'NO_CALIBRATION_RECORD');
        (0, assert_1.default)(auditRec.downstream_lab.brand_model);
        // 5. Calibrations expose pic_name & brand_model, and machines/pic-options returns active users
        const calRes = await reqJson(baseUrl, 'GET', '/api/calibrations', undefined, {
            Authorization: `Bearer ${spvAuth.token}`,
        });
        assert_1.default.strictEqual(calRes.status, 200);
        (0, assert_1.default)(calRes.data.data.length > 0);
        (0, assert_1.default)('pic_name' in calRes.data.data[0]);
        (0, assert_1.default)('brand_model' in calRes.data.data[0]);
        const picRes = await reqJson(baseUrl, 'GET', '/api/machines/pic-options', undefined, {
            Authorization: `Bearer ${labAuth.token}`,
        });
        assert_1.default.strictEqual(picRes.status, 200);
        (0, assert_1.default)(picRes.data.data.length > 0);
        // 6. Verify diffMinutes stays accurate across mssql Date (WIB digits in Z) & naive WIB strings
        const itAuth = await login(baseUrl, 'agus.it');
        const dm1 = (0, time_1.diffMinutes)(new Date('2026-12-06T14:45:59.495Z'), '2026-12-06 14:48:04.015');
        (0, assert_1.default)(Math.abs(dm1 - 2.08) < 0.05, `Expected ~2.08 min, got ${dm1}`);
        const dm2 = (0, time_1.diffMinutes)('2026-12-06 14:45:59.495', '2026-12-06T14:48:04.015+07:00');
        (0, assert_1.default)(Math.abs(dm2 - 2.08) < 0.05, `Expected ~2.08 min for +07:00 string, got ${dm2}`);
        // 7. Master Machines: create, duplicate code warning, edit code, block edit/delete if used, delete unused
        const newMach = await reqJson(baseUrl, 'POST', '/api/machines', {
            machine_code: 'HPLC-TEST-99',
            machine_name: 'HPLC Test Unused',
            area: 'LAB',
            machine_category: 'HPLC',
            control_mode: 'PROPRIETARY_PC',
            brand_model: 'Waters Test',
            generation_tag: 'BARU',
        }, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(newMach.status, 201);
        // Duplicate code on create returns 409
        const dupCreate = await reqJson(baseUrl, 'POST', '/api/machines', {
            machine_code: 'HPLC-TEST-99',
            machine_name: 'Duplicate',
            area: 'LAB',
            machine_category: 'HPLC',
            control_mode: 'PROPRIETARY_PC',
            brand_model: 'Waters',
            generation_tag: 'BARU',
        }, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(dupCreate.status, 409);
        // Duplicate code on edit returns 409
        const dupEdit = await reqJson(baseUrl, 'PUT', `/api/machines/${newMach.data.mst_machines_id}`, { machine_code: 'HPLC-03' }, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(dupEdit.status, 409);
        // Rename unused machine code succeeds
        const renameOk = await reqJson(baseUrl, 'PUT', `/api/machines/${newMach.data.mst_machines_id}`, { machine_code: 'HPLC-TEST-99B' }, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(renameOk.status, 200);
        // Delete unused machine succeeds
        const delUnused = await reqJson(baseUrl, 'DELETE', `/api/machines/${newMach.data.mst_machines_id}`, undefined, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(delUnused.status, 200);
        // Used machine (HPLC-03) blocks both code rename and delete with 409
        const machList = await reqJson(baseUrl, 'GET', '/api/machines?search=HPLC-03', undefined, {
            Authorization: `Bearer ${itAuth.token}`,
        });
        const hplc03 = machList.data.data.find((m) => m.machine_code === 'HPLC-03');
        (0, assert_1.default)(hplc03);
        assert_1.default.strictEqual(Number(hplc03.is_used), 1);
        const usedRename = await reqJson(baseUrl, 'PUT', `/api/machines/${hplc03.mst_machines_id}`, { machine_code: 'HPLC-03-NEW' }, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(usedRename.status, 409);
        const usedDelete = await reqJson(baseUrl, 'DELETE', `/api/machines/${hplc03.mst_machines_id}`, undefined, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(usedDelete.status, 409);
        // 8. Multi-status filtering on /api/lab/results and /api/audit/bpom-search
        const labMulti = await reqJson(baseUrl, 'GET', '/api/lab/results?match_status=MATCHED,RECONCILED&release_status=PENDING_SPV,RELEASED', undefined, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(labMulti.status, 200);
        (0, assert_1.default)(Array.isArray(labMulti.data.data));
        (0, assert_1.default)(labMulti.data.data.length >= 1);
        (0, assert_1.default)(labMulti.data.data.every((r) => ['MATCHED', 'RECONCILED'].includes(r.match_status) &&
            ['PENDING_SPV', 'RELEASED'].includes(r.release_status)));
        const labNone = await reqJson(baseUrl, 'GET', '/api/lab/results?match_status=UNMATCHED&release_status=RELEASED', undefined, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(labNone.status, 200);
        (0, assert_1.default)(labNone.data.data.every((r) => r.match_status === 'UNMATCHED' && r.release_status === 'RELEASED'));
        const bpomMulti = await reqJson(baseUrl, 'GET', '/api/audit/bpom-search?match_status=MATCHED,RECONCILED&release_status=PENDING_SPV,RELEASED&format_version=ALL', undefined, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(bpomMulti.status, 200);
        (0, assert_1.default)(bpomMulti.data.data.length >= 1);
        (0, assert_1.default)(bpomMulti.data.data.every((r) => ['MATCHED', 'RECONCILED'].includes(r.match_status) &&
            ['PENDING_SPV', 'RELEASED'].includes(r.release_status)));
        console.log('FASE 1 REMEDIATION TESTS PASSED');
    }
    finally {
        await (0, database_1.closeDatabase)();
        server.close();
        fs_1.default.rmSync(testDbPath, { force: true });
        fs_1.default.rmSync(testPdfDir, { recursive: true, force: true });
    }
}
run().catch((err) => {
    console.error(err);
    process.exit(1);
});
