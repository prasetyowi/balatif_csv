"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const fs_1 = __importDefault(require("fs"));
const http_1 = __importDefault(require("http"));
const path_1 = __importDefault(require("path"));
const env_1 = require("../config/env");
const testDbPath = path_1.default.resolve(process.cwd(), './data/test_qc_manual_lims.sqlite');
const testPdfDir = path_1.default.resolve(process.cwd(), './data/test_qc_manual_pdfs');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env_1.env.dbDriver = 'sqlite';
env_1.env.sqliteDbPath = testDbPath;
env_1.env.pdfStorageDir = testPdfDir;
const database_1 = require("../config/database");
const app_1 = require("../app");
const initSqlite_1 = require("../scripts/initSqlite");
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
    for (const suffix of ['', '-wal', '-shm']) {
        if (fs_1.default.existsSync(testDbPath + suffix))
            fs_1.default.unlinkSync(testDbPath + suffix);
    }
    if (fs_1.default.existsSync(testPdfDir))
        fs_1.default.rmSync(testPdfDir, { recursive: true, force: true });
    await (0, initSqlite_1.initializeSqliteDatabase)(testDbPath, true);
    const app = (0, app_1.createApp)();
    const server = http_1.default.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
        const itAuth = await login(baseUrl, 'agus.it');
        const qcAuth = await login(baseUrl, 'budi.qc');
        const labAuth = await login(baseUrl, 'siti.lab');
        const spvAuth = await login(baseUrl, 'hendro.spv');
        const pmAuth = await login(baseUrl, 'ratna.mgr');
        // 1. Add a brand new Master Mesin (Viscometer) -> defaults to STANDARD_NOTES
        const machRes = await reqJson(baseUrl, 'POST', '/api/machines', {
            machine_code: 'VISC-01',
            machine_name: 'Brookfield Viscometer LV',
            area: 'LAB',
            machine_category: 'VISCOMETER',
            control_mode: 'MANUAL',
            brand_model: 'Brookfield DV2T',
            generation_tag: 'BARU',
        }, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(machRes.status, 201);
        const listLabMach = await reqJson(baseUrl, 'GET', '/api/machines?area=LAB&active_only=true', undefined, {
            Authorization: `Bearer ${labAuth.token}`,
        });
        assert_1.default.strictEqual(listLabMach.status, 200);
        const viscMach = listLabMach.data.data.find((m) => m.machine_code === 'VISC-01');
        (0, assert_1.default)(viscMach && viscMach.input_profile_code === 'STANDARD_NOTES');
        // 2. Register QC Sample
        const sampRes = await reqJson(baseUrl, 'POST', '/api/qc/samples', {
            sample_name: 'VISC-TEST-001',
            product_name: 'Sirup Paracetamol',
            batch_no: 'B261211V',
            shift: 'SHIFT_1',
            volume_ml: 50,
            test_type: 'RUTIN',
            priority: 'NORMAL',
        }, { Authorization: `Bearer ${qcAuth.token}` });
        assert_1.default.strictEqual(sampRes.status, 201);
        const qcSampleId = sampRes.data.qc_samples_id;
        // 3. Submit without evidence_file must fail with 400
        const noEvidence = await reqJson(baseUrl, 'POST', '/api/lab/manual-results', {
            qc_sample_id: qcSampleId,
            machine_id: viscMach.mst_machines_id,
            calculation_notes: 'Spindle 62 @ 30 RPM = 125 cP',
        }, { Authorization: `Bearer ${labAuth.token}` });
        assert_1.default.strictEqual(noEvidence.status, 400);
        // 4. Submit with CSV evidence_file -> PENDING_SUPERVISOR
        const fd1 = new FormData();
        fd1.append('qc_sample_id', qcSampleId);
        fd1.append('machine_id', viscMach.mst_machines_id);
        fd1.append('calculation_notes', 'Spindle 62 @ 30 RPM = 125.4 cP (faktor 1.0)');
        fd1.append('evaluation_status', 'PASS');
        fd1.append('parameters', JSON.stringify([{ param_name: 'Viskositas', value_num: 125.4, value_text: '125.4 cP', unit: 'cP', is_primary: true }]));
        fd1.append('evidence_file', new Blob(['time,cP\n0,125.4\n'], { type: 'text/csv' }), 'visc_run1.csv');
        const sub1 = await fetch(`${baseUrl}/api/lab/manual-results`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${labAuth.token}` },
            body: fd1,
        });
        assert_1.default.strictEqual(sub1.status, 201);
        const sub1Json = await sub1.json();
        assert_1.default.strictEqual(sub1Json.approval_status, 'PENDING_SUPERVISOR');
        assert_1.default.strictEqual(sub1Json.evidence_sha256.length, 64);
        // 5. Draft LIMS Report (before APPROVED) must return X-Report-Status: DRAFT
        const draftPdf = await fetch(`${baseUrl}/api/reports/lims/B261211V?format=pdf`, {
            headers: { Authorization: `Bearer ${labAuth.token}` },
        });
        assert_1.default.strictEqual(draftPdf.status, 200);
        assert_1.default.strictEqual(draftPdf.headers.get('x-report-status'), 'DRAFT');
        const draftXlsx = await fetch(`${baseUrl}/api/reports/lims/B261211V?format=xlsx`, {
            headers: { Authorization: `Bearer ${labAuth.token}` },
        });
        assert_1.default.strictEqual(draftXlsx.status, 200);
        // 6. RBAC: Analyst (approval_level 0) cannot approve
        const spvInbox1 = await reqJson(baseUrl, 'GET', '/api/approvals/inbox', undefined, {
            Authorization: `Bearer ${spvAuth.token}`,
        });
        const app1 = spvInbox1.data.items.find((x) => x.entity_id === sub1Json.lab_results_id);
        (0, assert_1.default)(app1);
        const opTryApprove = await reqJson(baseUrl, 'POST', `/api/approvals/${app1.trx_approvals_id}/approve`, { decision_note: 'Coba approve' }, { Authorization: `Bearer ${labAuth.token}` });
        assert_1.default.strictEqual(opTryApprove.status, 403);
        // 7. Supervisor rejects -> REVISION_REQUIRED & appears in QC Queue
        const spvReject = await reqJson(baseUrl, 'POST', `/api/approvals/${app1.trx_approvals_id}/reject`, { rejection_reason: 'Foto/CSV belum mencantumkan suhu sampel' }, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(spvReject.status, 200);
        const qcList = await reqJson(baseUrl, 'GET', '/api/qc/samples', undefined, {
            Authorization: `Bearer ${labAuth.token}`,
        });
        const revRow = qcList.data.data.find((s) => s.qc_samples_id === qcSampleId);
        assert_1.default.strictEqual(revRow.approval_status, 'REVISION_REQUIRED');
        // 8. Analyst re-submits corrected evidence -> Spv L1 Approve (PENDING_MANAGER) -> PM L2 Approve (APPROVED)
        const fd2 = new FormData();
        fd2.append('qc_sample_id', qcSampleId);
        fd2.append('machine_id', viscMach.mst_machines_id);
        fd2.append('calculation_notes', 'Spindle 62 @ 30 RPM = 126.0 cP pada suhu 25.0 C');
        fd2.append('evaluation_status', 'PASS');
        fd2.append('parameters', JSON.stringify([{ param_name: 'Viskositas', value_num: 126.0, value_text: '126.0 cP', unit: 'cP', is_primary: true }]));
        fd2.append('evidence_file', new Blob(['time,cP,temp\n0,126.0,25.0\n'], { type: 'text/csv' }), 'visc_run2.csv');
        const sub2 = await fetch(`${baseUrl}/api/lab/manual-results`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${labAuth.token}` },
            body: fd2,
        });
        assert_1.default.strictEqual(sub2.status, 201);
        const sub2Json = await sub2.json();
        const spvInbox2 = await reqJson(baseUrl, 'GET', '/api/approvals/inbox', undefined, {
            Authorization: `Bearer ${spvAuth.token}`,
        });
        const app2 = spvInbox2.data.items.find((x) => x.entity_id === sub2Json.lab_results_id);
        (0, assert_1.default)(app2);
        const l1Res = await reqJson(baseUrl, 'POST', `/api/approvals/${app2.trx_approvals_id}/approve`, { decision_note: 'Verifikasi L1 sesuai CSV' }, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(l1Res.status, 200);
        const pmInbox = await reqJson(baseUrl, 'GET', '/api/approvals/inbox', undefined, {
            Authorization: `Bearer ${pmAuth.token}`,
        });
        const appPm = pmInbox.data.items.find((x) => x.entity_id === sub2Json.lab_results_id);
        (0, assert_1.default)(appPm);
        const l2Res = await reqJson(baseUrl, 'POST', `/api/approvals/${appPm.trx_approvals_id}/approve`, { decision_note: 'Approved final LIMS' }, { Authorization: `Bearer ${pmAuth.token}` });
        assert_1.default.strictEqual(l2Res.status, 200);
        assert_1.default.strictEqual(l2Res.data.entity_status, 'RELEASED');
        // 9. Final LIMS Report after APPROVED (note: sub1 was rejected, so query specific sample or sub2's result)
        const finalPdf = await fetch(`${baseUrl}/api/reports/lims/${sub2Json.lab_results_id}?format=pdf`, {
            headers: { Authorization: `Bearer ${labAuth.token}` },
        });
        assert_1.default.strictEqual(finalPdf.status, 200);
        assert_1.default.strictEqual(finalPdf.headers.get('x-report-status'), 'FINAL_APPROVED');
        console.log('QC LABS MANUAL INPUT, MULTI-LEVEL APPROVAL & LIMS REPORT TESTS PASSED');
    }
    finally {
        await new Promise((resolve) => server.close(() => resolve()));
        await (0, database_1.closeDatabase)();
    }
}
run().catch((err) => {
    console.error(err);
    process.exit(1);
});
