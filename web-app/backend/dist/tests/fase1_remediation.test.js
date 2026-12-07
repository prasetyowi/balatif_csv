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
        // 9. Duplicate SHA-256 returns 409 and records in ingest_error_logs
        const dupShaRes = await reqJson(baseUrl, 'POST', '/api/lab/ingest', {
            sample_name: 'PCT-F1-001',
            machine_code: 'HPLC-03',
            analyst_name: labAuth.user.full_name,
            pdf_base64: dummyPdf.toString('base64'),
            pdf_original_filename: 'PCT-F1-001_DUP.pdf',
        }, { 'X-Agent-Api-Key': env_1.env.agentApiKey });
        assert_1.default.strictEqual(dupShaRes.status, 409);
        assert_1.default.strictEqual(dupShaRes.data.code, 'DUPLICATE_SHA256');
        // 10. Multi-batch qc_samples: same sample_name with different batch_no allowed, exact same combo rejected 409
        const multiBatch1 = await reqJson(baseUrl, 'POST', '/api/qc/samples', {
            sample_name: 'MULTI-SMP-01',
            product_name: 'Paracetamol 500 mg Tablet',
            batch_no: 'BATCH-A1',
            shift: 'SHIFT_1',
            volume_ml: 20,
            test_type: 'RUTIN',
            priority: 'NORMAL',
        }, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(multiBatch1.status, 201);
        const multiBatch2 = await reqJson(baseUrl, 'POST', '/api/qc/samples', {
            sample_name: 'MULTI-SMP-01',
            product_name: 'Paracetamol 500 mg Tablet',
            batch_no: 'BATCH-A2',
            shift: 'SHIFT_1',
            volume_ml: 20,
            test_type: 'RUTIN',
            priority: 'NORMAL',
        }, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(multiBatch2.status, 201);
        const multiBatchDup = await reqJson(baseUrl, 'POST', '/api/qc/samples', {
            sample_name: 'MULTI-SMP-01',
            product_name: 'Paracetamol 500 mg Tablet',
            batch_no: 'BATCH-A1',
            shift: 'SHIFT_1',
            volume_ml: 20,
            test_type: 'RUTIN',
            priority: 'NORMAL',
        }, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(multiBatchDup.status, 409);
        // 11. OOS rejection + Re-test chain + Multi-instrument without duplicating buffer rows
        const oosQc = await reqJson(baseUrl, 'POST', '/api/qc/samples', {
            sample_name: 'OOS-CHAIN-01',
            product_name: 'Paracetamol 500 mg Tablet',
            batch_no: 'B261207OOS',
            shift: 'SHIFT_1',
            volume_ml: 30,
            test_type: 'RUTIN',
            priority: 'URGENT',
        }, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(oosQc.status, 201);
        const pdfAttempt1 = Buffer.from('%PDF-1.4 OOS-ATTEMPT-1');
        const ing1 = await reqJson(baseUrl, 'POST', '/api/lab/ingest', {
            sample_name: 'OOS-CHAIN-01',
            machine_code: 'HPLC-03',
            analyst_name: labAuth.user.full_name,
            pdf_base64: pdfAttempt1.toString('base64'),
            pdf_original_filename: 'HPLC-03_OOS1.pdf',
        }, { 'X-Agent-Api-Key': env_1.env.agentApiKey });
        assert_1.default.strictEqual(ing1.status, 201);
        assert_1.default.strictEqual(ing1.data.test_attempt_no, 1);
        const inboxForOos = await reqJson(baseUrl, 'GET', '/api/approvals/inbox', undefined, {
            Authorization: `Bearer ${spvAuth.token}`,
        });
        const oosApp = inboxForOos.data.items.find((x) => x.entity_id === ing1.data.lab_results_id);
        (0, assert_1.default)(oosApp);
        const rejectOos = await reqJson(baseUrl, 'POST', `/api/approvals/${oosApp.trx_approvals_id}/reject`, { decision_note: 'Assay 88.5% di bawah batas spesifikasi 95-105%', reject_type: 'OOS' }, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(rejectOos.status, 200);
        assert_1.default.strictEqual(rejectOos.data.entity_status, 'OOS');
        const pdfAttempt2 = Buffer.from('%PDF-1.4 OOS-ATTEMPT-2-RETEST');
        const ing2 = await reqJson(baseUrl, 'POST', '/api/lab/ingest', {
            sample_name: 'OOS-CHAIN-01',
            machine_code: 'HPLC-03',
            analyst_name: labAuth.user.full_name,
            pdf_base64: pdfAttempt2.toString('base64'),
            pdf_original_filename: 'HPLC-03_OOS2_RETEST.pdf',
        }, { 'X-Agent-Api-Key': env_1.env.agentApiKey });
        assert_1.default.strictEqual(ing2.status, 201);
        assert_1.default.strictEqual(ing2.data.test_attempt_no, 2);
        assert_1.default.strictEqual(ing2.data.retest_of_lab_result_id, ing1.data.lab_results_id);
        assert_1.default.strictEqual(ing2.data.match_status, 'MATCHED');
        // Second machine (POL-01) for same ANALYZED sample stays MATCHED
        const pdfSecondInst = Buffer.from('%PDF-1.4 SECOND-INSTRUMENT-POL01');
        const ing3 = await reqJson(baseUrl, 'POST', '/api/lab/ingest', {
            sample_name: 'OOS-CHAIN-01',
            machine_code: 'POL-01',
            analyst_name: labAuth.user.full_name,
            pdf_base64: pdfSecondInst.toString('base64'),
            pdf_original_filename: 'POL-01_OOS_CHAIN.pdf',
        }, { 'X-Agent-Api-Key': env_1.env.agentApiKey });
        assert_1.default.strictEqual(ing3.status, 201);
        assert_1.default.strictEqual(ing3.data.match_status, 'MATCHED');
        // Buffer query returns only 1 row for OOS-CHAIN-01 even with 3 lab_results
        const qcSearchOos = await reqJson(baseUrl, 'GET', '/api/qc/samples?search=OOS-CHAIN-01', undefined, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(qcSearchOos.status, 200);
        assert_1.default.strictEqual(qcSearchOos.data.data.length, 1);
        assert_1.default.strictEqual(qcSearchOos.data.data[0].lab_results_count, 3);
        // Check attempt 1 superseded_by_id points to attempt 2
        const labOosList = await reqJson(baseUrl, 'GET', '/api/lab/results?search=OOS-CHAIN-01&release_status=OOS,PENDING_SPV', undefined, { Authorization: `Bearer ${spvAuth.token}` });
        const att1Row = labOosList.data.data.find((x) => x.lab_results_id === ing1.data.lab_results_id);
        assert_1.default.strictEqual(att1Row.release_status, 'OOS');
        assert_1.default.strictEqual(att1Row.superseded_by_id, ing2.data.lab_results_id);
        // 12. Ingest error logs + DB anti-hard-delete trigger check
        const parserErrRes = await reqJson(baseUrl, 'POST', '/api/lab/ingest-errors', {
            machine_code: 'HPLC-03',
            instrument_type: 'HPLC',
            pdf_original_filename: 'HPLC-03_CORRUPT.pdf',
            error_stage: 'PARSER_ERROR',
            error_message: 'EOF marker not found',
            failed_file_path: '/watch_folders/HPLC/2026/12/failed/HPLC-03_CORRUPT.pdf',
        }, { 'X-Agent-Api-Key': env_1.env.agentApiKey });
        assert_1.default.strictEqual(parserErrRes.status, 201);
        const errLogs = await reqJson(baseUrl, 'GET', '/api/lab/ingest-errors', undefined, {
            Authorization: `Bearer ${spvAuth.token}`,
        });
        assert_1.default.strictEqual(errLogs.status, 200);
        (0, assert_1.default)(errLogs.data.data.some((e) => e.error_stage === 'DUPLICATE_SHA256'));
        (0, assert_1.default)(errLogs.data.data.some((e) => e.error_stage === 'PARSER_ERROR'));
        const rawDb = await (0, database_1.getDb)();
        let deleteBlocked = false;
        try {
            await rawDb.execute(`DELETE FROM lab_results WHERE lab_results_id = @id`, {
                id: ing1.data.lab_results_id,
            });
        }
        catch (e) {
            deleteBlocked = String(e.message).includes('CSV ALCOA+ VIOLATION');
        }
        (0, assert_1.default)(deleteBlocked, 'Expected DB trigger to block DELETE FROM lab_results');
        let qcDeleteBlocked = false;
        try {
            await rawDb.execute(`DELETE FROM qc_samples WHERE qc_samples_id = @id`, {
                id: oosQc.data.qc_samples_id,
            });
        }
        catch (e) {
            qcDeleteBlocked = String(e.message).includes('CSV ALCOA+ VIOLATION');
        }
        (0, assert_1.default)(qcDeleteBlocked, 'Expected DB trigger to block DELETE FROM qc_samples');
        // 13. Top-level (approval_level = 2, Plant Manager) self-approval on LAB_CALIBRATION & LAB_RESULT_RELEASE with Audit Trail tracking
        const mgrAuth = await login(baseUrl, 'ratna.mgr');
        const calByMgr = await reqJson(baseUrl, 'POST', '/api/calibrations', {
            machine_id: hplc03.mst_machines_id,
            qualification_type: 'KALIBRASI_BERKALA',
            last_qualification_date: '2026-12-01',
            next_qualification_date: '2027-12-01',
            engineer_name: 'Ir. Andi',
            vendor_name: 'PT Kalibrasi',
            certificate_no: 'CAL-MGR-SELF-01',
        }, { Authorization: `Bearer ${mgrAuth.token}` });
        assert_1.default.strictEqual(calByMgr.status, 201);
        const mgrCalStep1 = await reqJson(baseUrl, 'POST', `/api/calibrations/${calByMgr.data.lab_calibrations_id}/approve`, { decision: 'APPROVE', decision_note: 'Review step 1 oleh PM' }, { Authorization: `Bearer ${mgrAuth.token}` });
        assert_1.default.strictEqual(mgrCalStep1.status, 200);
        assert_1.default.strictEqual(mgrCalStep1.data.approval_status, 'PENDING_PM');
        const mgrCalStep2 = await reqJson(baseUrl, 'POST', `/api/calibrations/${calByMgr.data.lab_calibrations_id}/approve`, { decision: 'APPROVE', decision_note: 'Final approval kalibrasi oleh PM' }, { Authorization: `Bearer ${mgrAuth.token}` });
        assert_1.default.strictEqual(mgrCalStep2.status, 200);
        assert_1.default.strictEqual(mgrCalStep2.data.approval_status, 'APPROVED');
        // Verify self-approval is explicitly tracked in sys_audit_trails
        const auditMgr = await reqJson(baseUrl, 'GET', '/api/trails?module=LAB_CALIBRATIONS&limit=50', undefined, { Authorization: `Bearer ${mgrAuth.token}` });
        (0, assert_1.default)(auditMgr.data.data.some((t) => t.entity_id === calByMgr.data.lab_calibrations_id &&
            String(t.notes || '').includes('[Self-Approval Level Tertinggi]')), 'Expected [Self-Approval Level Tertinggi] in sys_audit_trails');
        // Level 1 Supervisor still cannot self-approve own calibration
        const calBySpv = await reqJson(baseUrl, 'POST', '/api/calibrations', {
            machine_id: hplc03.mst_machines_id,
            qualification_type: 'KALIBRASI_BERKALA',
            last_qualification_date: '2026-12-01',
            next_qualification_date: '2027-12-01',
            engineer_name: 'Ir. Andi',
            vendor_name: 'PT Kalibrasi',
            certificate_no: 'CAL-SPV-SELF-02',
        }, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(calBySpv.status, 201);
        const spvSelfTry = await reqJson(baseUrl, 'POST', `/api/calibrations/${calBySpv.data.lab_calibrations_id}/approve`, { decision: 'APPROVE', decision_note: 'Coba approve sendiri' }, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(spvSelfTry.status, 403);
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
