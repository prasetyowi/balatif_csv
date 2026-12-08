"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const assert_1 = __importDefault(require("assert"));
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const http_1 = __importDefault(require("http"));
const path_1 = __importDefault(require("path"));
const env_1 = require("../config/env");
const testDbPath = path_1.default.resolve(process.cwd(), './data/test_prod_pwa.sqlite');
const testCertDir = path_1.default.resolve(process.cwd(), './data/test_prod_certs');
const testPhotoDir = path_1.default.resolve(testCertDir, '../hmi-photos');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env_1.env.dbDriver = 'sqlite';
env_1.env.sqliteDbPath = testDbPath;
env_1.env.certStorageDir = testCertDir;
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
    fs_1.default.rmSync(testCertDir, { recursive: true, force: true });
    fs_1.default.rmSync(testPhotoDir, { recursive: true, force: true });
    (0, initSqlite_1.initializeSqliteDatabase)(testDbPath, true);
    const app = (0, app_1.createApp)();
    const server = http_1.default.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const addr = server.address();
    (0, assert_1.default)(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
        const itAuth = await login(baseUrl, 'agus.it');
        const prodAuth = await login(baseUrl, 'andi.prod');
        const spvAuth = await login(baseUrl, 'hendro.spv');
        const mgrAuth = await login(baseUrl, 'ratna.mgr');
        // 1. Create HMI_BASIC machine & verify offline-bundle
        const hmiBasicMach = await reqJson(baseUrl, 'POST', '/api/machines', {
            machine_code: 'MIX-HMIB-01',
            machine_name: 'Mixer Inverter Basic 1',
            area: 'PRODUKSI',
            machine_category: 'MIXER',
            control_mode: 'HMI_BASIC',
            brand_model: 'Delta VFD Panel',
            generation_tag: 'MENENGAH',
        }, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(hmiBasicMach.status, 201);
        const bundleRes = await reqJson(baseUrl, 'GET', '/api/production/offline-bundle', undefined, {
            Authorization: `Bearer ${prodAuth.token}`,
        });
        assert_1.default.strictEqual(bundleRes.status, 200);
        (0, assert_1.default)(bundleRes.data.machines.some((m) => m.machine_code === 'MIX-HMIB-01' && m.control_mode === 'HMI_BASIC'));
        (0, assert_1.default)(bundleRes.data.products.length >= 1);
        const prodItem = bundleRes.data.products[0];
        // 2. Digital Logbook HMI_BASIC (SET HZ 40.0, Time SET 20, RUN Time 20) + HMI Photo + client_uuid idempotency
        const tinyJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
        const expectedPhotoSha = crypto_1.default.createHash('sha256').update(tinyJpeg).digest('hex');
        const cuuid1 = crypto_1.default.randomUUID();
        const logRes = await reqJson(baseUrl, 'POST', '/api/production/manual-logbook', {
            client_uuid: cuuid1,
            batch_no: 'B261208HMI',
            product_id: prodItem.mst_products_id,
            machine_id: hmiBasicMach.data.mst_machines_id,
            shift: 'SHIFT_1',
            set_hz: 40.0,
            time_set_min: 20,
            run_time_min: 20,
            line_clearance_verified: true,
            hmi_photo_base64: `data:image/jpeg;base64,${tinyJpeg.toString('base64')}`,
            hmi_photo_filename: 'panel_hz40.jpg',
        }, { Authorization: `Bearer ${prodAuth.token}` });
        assert_1.default.strictEqual(logRes.status, 201);
        assert_1.default.strictEqual(logRes.data.hmi_photo_sha256, expectedPhotoSha);
        const photoFetch = await fetch(`${baseUrl}/api/production/batches/${logRes.data.prod_batches_id}/photo`, { headers: { Authorization: `Bearer ${prodAuth.token}` } });
        assert_1.default.strictEqual(photoFetch.status, 200);
        assert_1.default.strictEqual(photoFetch.headers.get('x-content-sha256'), expectedPhotoSha);
        // Duplicate client_uuid returns deduplicated: true without inserting again
        const logDup = await reqJson(baseUrl, 'POST', '/api/production/manual-logbook', {
            client_uuid: cuuid1,
            batch_no: 'B261208HMI',
            product_id: prodItem.mst_products_id,
            machine_id: hmiBasicMach.data.mst_machines_id,
            shift: 'SHIFT_1',
            set_hz: 40.0,
        }, { Authorization: `Bearer ${prodAuth.token}` });
        assert_1.default.strictEqual(logDup.status, 200);
        assert_1.default.strictEqual(logDup.data.deduplicated, true);
        // 3. Mass Balance variance == 0 (1-tier SPV -> APPROVED) vs variance != 0 (2-tier SPV -> PM -> APPROVED)
        const stdMg = Number(prodItem.std_tablet_weight_mg);
        const targetExact = Math.round((10 * 1_000_000) / stdMg);
        const rejExact = Math.round((100 * 1_000) / stdMg);
        const goodExact = targetExact - rejExact;
        const mbNormal = await reqJson(baseUrl, 'POST', '/api/production/mass-balance', {
            client_uuid: crypto_1.default.randomUUID(),
            batch_no: 'B261208NORM',
            product_id: prodItem.mst_products_id,
            machine_id: hmiBasicMach.data.mst_machines_id,
            shift: 'SHIFT_1',
            raw_material_kg: 10,
            good_tablets: goodExact,
            reject_weight_g: 100,
        }, { Authorization: `Bearer ${prodAuth.token}` });
        assert_1.default.strictEqual(mbNormal.status, 201);
        assert_1.default.strictEqual(mbNormal.data.variance_tablets, 0);
        const spvApproveNormal = await reqJson(baseUrl, 'POST', `/api/production/mass-balance/${mbNormal.data.prod_batches_id}/approve`, { decision: 'APPROVE', decision_note: 'Mass balance nol selisih klop' }, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(spvApproveNormal.status, 200);
        assert_1.default.strictEqual(spvApproveNormal.data.approval_status, 'APPROVED');
        // Anomaly (variance != 0) without investigation_note -> 400
        const mbBad = await reqJson(baseUrl, 'POST', '/api/production/mass-balance', {
            batch_no: 'B261208ANOM',
            product_id: prodItem.mst_products_id,
            machine_id: hmiBasicMach.data.mst_machines_id,
            shift: 'SHIFT_2',
            raw_material_kg: 10,
            good_tablets: goodExact - 15,
            reject_weight_g: 100,
        }, { Authorization: `Bearer ${prodAuth.token}` });
        assert_1.default.strictEqual(mbBad.status, 400);
        const mbAnomaly = await reqJson(baseUrl, 'POST', '/api/production/mass-balance', {
            batch_no: 'B261208ANOM',
            product_id: prodItem.mst_products_id,
            machine_id: hmiBasicMach.data.mst_machines_id,
            shift: 'SHIFT_2',
            raw_material_kg: 10,
            good_tablets: goodExact - 15,
            reject_weight_g: 100,
            investigation_note: 'Susut 15 tablet pada start-up mesin',
        }, { Authorization: `Bearer ${prodAuth.token}` });
        assert_1.default.strictEqual(mbAnomaly.status, 201);
        assert_1.default.strictEqual(mbAnomaly.data.variance_tablets, 15);
        const spvStep1 = await reqJson(baseUrl, 'POST', `/api/production/mass-balance/${mbAnomaly.data.prod_batches_id}/approve`, { decision: 'APPROVE', decision_note: 'Terverifikasi oleh Spv' }, { Authorization: `Bearer ${spvAuth.token}` });
        assert_1.default.strictEqual(spvStep1.status, 200);
        assert_1.default.strictEqual(spvStep1.data.approval_status, 'PENDING_PM');
        const mgrStep2 = await reqJson(baseUrl, 'POST', `/api/production/mass-balance/${mbAnomaly.data.prod_batches_id}/approve`, { decision: 'APPROVE', decision_note: 'Final release anomali oleh PM' }, { Authorization: `Bearer ${mgrAuth.token}` });
        assert_1.default.strictEqual(mgrStep2.status, 200);
        assert_1.default.strictEqual(mgrStep2.data.approval_status, 'APPROVED');
        // 4. USB HMI CSV Import (COUNTER, ALARM_HISTORY, AUDIT_CONTROL)
        const csvContent = [
            'machine_code,batch_no,log_type,event_code,description,counter_value,production_rate,event_time',
            'TBL-HMI-01,B261208ANOM,AUDIT_CONTROL,PUNCH-01,Line clearance punch & die,,,2026-12-08 08:00:00.000',
            'TBL-HMI-01,B261208ANOM,ALARM_HISTORY,ALM-09,Tekanan kompresi tinggi,,,2026-12-08 09:15:00.000',
            `TBL-HMI-01,B261208ANOM,COUNTER,CNT-END,Total counter akhir,${goodExact - 15},1200,2026-12-08 10:00:00.000`,
        ].join('\n');
        const usbImport = await reqJson(baseUrl, 'POST', '/api/production/hmi-import-usb', { filename: 'usb_hmi_b261208.csv', content_text: csvContent }, { Authorization: `Bearer ${prodAuth.token}` });
        assert_1.default.strictEqual(usbImport.status, 201);
        assert_1.default.strictEqual(usbImport.data.imported_count, 3);
        (0, assert_1.default)(usbImport.data.source_file_sha256);
        const crossRes = await reqJson(baseUrl, 'GET', '/api/production/hmi-crosscheck?batch_no=B261208ANOM', undefined, { Authorization: `Bearer ${prodAuth.token}` });
        assert_1.default.strictEqual(crossRes.status, 200);
        assert_1.default.strictEqual(crossRes.data.logs.length, 3);
        (0, assert_1.default)(crossRes.data.logs.every((l) => l.source_type === 'USB_UPLOAD'));
        // 5. Offline login audit trail
        const offAudit = await reqJson(baseUrl, 'POST', '/api/production/offline-login-audit', { username: 'andi.prod', role_code: 'OPERATOR_PRODUKSI', offline_login_at: '2026-12-08T14:00:00Z' }, { Authorization: `Bearer ${prodAuth.token}` });
        assert_1.default.strictEqual(offAudit.status, 201);
        console.log('PRODUCTION CSV & PWA OFFLINE TESTS PASSED');
    }
    finally {
        await (0, database_1.closeDatabase)();
        server.close();
        fs_1.default.rmSync(testDbPath, { force: true });
        fs_1.default.rmSync(testCertDir, { recursive: true, force: true });
        fs_1.default.rmSync(testPhotoDir, { recursive: true, force: true });
    }
}
run().catch((err) => {
    console.error(err);
    process.exit(1);
});
