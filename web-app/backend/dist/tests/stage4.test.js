"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const http_1 = __importDefault(require("http"));
const env_1 = require("../config/env");
const testDbPath = path_1.default.resolve(process.cwd(), './data/test_stage4.sqlite');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env_1.env.dbDriver = 'sqlite';
env_1.env.sqliteDbPath = testDbPath;
const initSqlite_1 = require("../scripts/initSqlite");
const database_1 = require("../config/database");
const app_1 = require("../app");
async function reqJson(baseUrl, method, url, body, headers = {}) {
    const res = await fetch(`${baseUrl}${url}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
}
async function run() {
    (0, initSqlite_1.initializeSqliteDatabase)(testDbPath, true);
    const app = (0, app_1.createApp)();
    const server = http_1.default.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const addr = server.address();
    (0, assert_1.default)(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
        const prodLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
            username: 'andi.prod',
            password: 'Balatif#2026',
        });
        const prodToken = prodLogin.data.token;
        const spvLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
            username: 'hendro.spv',
            password: 'Balatif#2026',
        });
        const spvToken = spvLogin.data.token;
        const mgrLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
            username: 'ratna.mgr',
            password: 'Balatif#2026',
        });
        const mgrToken = mgrLogin.data.token;
        const productsRes = await reqJson(baseUrl, 'GET', '/api/production/products', undefined, {
            Authorization: `Bearer ${prodToken}`,
        });
        assert_1.default.strictEqual(productsRes.status, 200);
        const pct = productsRes.data.data.find((p) => p.product_code === 'PRD-PCT500');
        assert_1.default.strictEqual(Number(pct.std_tablet_weight_mg), 500);
        const machinesRes = await reqJson(baseUrl, 'GET', '/api/machines?area=PRODUKSI', undefined, {
            Authorization: `Bearer ${prodToken}`,
        });
        const coatMan = machinesRes.data.data.find((m) => m.machine_code === 'COAT-MAN-01');
        const tblHmi = machinesRes.data.data.find((m) => m.machine_code === 'TBL-HMI-01');
        const manualLog = await reqJson(baseUrl, 'POST', '/api/production/manual-logbook', {
            batch_no: 'B261205-COAT',
            product_id: pct.mst_products_id,
            machine_id: coatMan.mst_machines_id,
            shift: 'SHIFT_1',
            inlet_temp_c: 62.5,
            outlet_temp_c: 44.2,
            rpm: 12.0,
            manual_params_json: { spray_pressure_bar: 1.8 },
        }, { Authorization: `Bearer ${prodToken}` });
        assert_1.default.strictEqual(manualLog.status, 201);
        const mbBalanced = await reqJson(baseUrl, 'POST', '/api/production/mass-balance', {
            batch_no: 'B261205-BAL',
            product_id: pct.mst_products_id,
            machine_id: tblHmi.mst_machines_id,
            shift: 'SHIFT_1',
            raw_material_kg: 10.0,
            good_tablets: 19800,
            reject_weight_g: 100.0,
        }, { Authorization: `Bearer ${prodToken}` });
        assert_1.default.strictEqual(mbBalanced.status, 201);
        assert_1.default.strictEqual(mbBalanced.data.target_tablets, 20000);
        assert_1.default.strictEqual(mbBalanced.data.reject_tablets_calc, 200);
        assert_1.default.strictEqual(mbBalanced.data.variance_tablets, 0);
        assert_1.default.strictEqual(mbBalanced.data.approval_status, 'PENDING_SPV');
        const balSpvApprove = await reqJson(baseUrl, 'POST', `/api/production/mass-balance/${mbBalanced.data.prod_batches_id}/approve`, { decision: 'APPROVE', decision_note: 'Mass balance normal 0 variance terverifikasi' }, { Authorization: `Bearer ${spvToken}` });
        assert_1.default.strictEqual(balSpvApprove.status, 200);
        assert_1.default.strictEqual(balSpvApprove.data.approval_status, 'APPROVED');
        const mbAnomalyFail = await reqJson(baseUrl, 'POST', '/api/production/mass-balance', {
            batch_no: 'B261205-ANO',
            product_id: pct.mst_products_id,
            machine_id: tblHmi.mst_machines_id,
            shift: 'SHIFT_1',
            raw_material_kg: 10.0,
            good_tablets: 19700,
            reject_weight_g: 100.0,
        }, { Authorization: `Bearer ${prodToken}` });
        assert_1.default.strictEqual(mbAnomalyFail.status, 400);
        const mbAnomaly = await reqJson(baseUrl, 'POST', '/api/production/mass-balance', {
            batch_no: 'B261205-ANO',
            product_id: pct.mst_products_id,
            machine_id: tblHmi.mst_machines_id,
            shift: 'SHIFT_1',
            raw_material_kg: 10.0,
            good_tablets: 19700,
            reject_weight_g: 100.0,
            investigation_notes: 'Ditemukan serbuk tersisa di hopper akibat gangguan feeder awal batch',
        }, { Authorization: `Bearer ${prodToken}` });
        assert_1.default.strictEqual(mbAnomaly.status, 201);
        assert_1.default.strictEqual(mbAnomaly.data.variance_tablets, 100);
        assert_1.default.strictEqual(mbAnomaly.data.approval_status, 'PENDING_SPV');
        const spvApprove = await reqJson(baseUrl, 'POST', `/api/production/mass-balance/${mbAnomaly.data.prod_batches_id}/approve`, { decision: 'APPROVE', comment: 'Investigasi feeder terverifikasi di lantai produksi' }, { Authorization: `Bearer ${spvToken}` });
        assert_1.default.strictEqual(spvApprove.status, 200);
        assert_1.default.strictEqual(spvApprove.data.approval_status, 'PENDING_PM');
        const mgrApprove = await reqJson(baseUrl, 'POST', `/api/production/mass-balance/${mbAnomaly.data.prod_batches_id}/approve`, { decision: 'APPROVE', comment: 'Disetujui final QA/Plant Manager' }, { Authorization: `Bearer ${mgrToken}` });
        assert_1.default.strictEqual(mgrApprove.status, 200);
        assert_1.default.strictEqual(mgrApprove.data.approval_status, 'APPROVED');
        const hmiSync = await reqJson(baseUrl, 'POST', '/api/production/hmi-sync', {
            logs: [
                {
                    machine_code: 'TBL-HMI-01',
                    batch_no: 'B261205-BAL',
                    log_type: 'COUNTER',
                    description: 'Total Tablet Counter End of Batch',
                    counter_value: 19800,
                    production_rate: 1200,
                    event_time: '2026-12-05 17:40:00.000',
                },
                {
                    machine_code: 'TBL-HMI-01',
                    batch_no: 'B261205-BAL',
                    log_type: 'ALARM_HISTORY',
                    event_code: 'ALM-FEED-02',
                    description: 'Tekanan kompresi melewati batas 20 kN — 200 tablet dialihkan ke reject',
                    event_time: '2026-12-05 16:15:00.000',
                },
                {
                    machine_code: 'TBL-HMI-01',
                    batch_no: 'B261205-BAL',
                    log_type: 'AUDIT_CONTROL',
                    event_code: 'PUNCH-CLR-01',
                    description: 'Pembongkaran & pembersihan Punch & Die 12mm selesai (Line Clearance)',
                    event_time: '2026-12-05 14:00:00.000',
                },
            ],
        }, { 'X-Agent-Api-Key': env_1.env.agentApiKey });
        assert_1.default.strictEqual(hmiSync.status, 201);
        assert_1.default.strictEqual(hmiSync.data.synced_count, 3);
        const crossCheck = await reqJson(baseUrl, 'GET', '/api/production/hmi-crosscheck?batch_no=B261205-BAL', undefined, { Authorization: `Bearer ${mgrToken}` });
        assert_1.default.strictEqual(crossCheck.status, 200);
        assert_1.default.strictEqual(crossCheck.data.summaries[0].counter_delta, 0);
        assert_1.default.strictEqual(crossCheck.data.summaries[0].alarm_count, 1);
        assert_1.default.strictEqual(crossCheck.data.summaries[0].audit_control_count, 1);
        console.log('STAGE 4 TESTS PASSED: UUID PKs Products SOP, Manual Logbook, Mass Balance, HMI Cross-Check');
    }
    finally {
        server.close();
        (0, database_1.closeDatabase)();
        if (fs_1.default.existsSync(testDbPath))
            fs_1.default.unlinkSync(testDbPath);
    }
}
run().catch((err) => {
    console.error(err);
    process.exit(1);
});
