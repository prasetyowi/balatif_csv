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
const testDbPath = path_1.default.resolve(process.cwd(), './data/test_multi_tpl.sqlite');
const testPdfDir = path_1.default.resolve(process.cwd(), './data/test_multi_tpl_pdfs');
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
        const qcAuth = await login(baseUrl, 'hendro.spv');
        // 1. Register Metrohm KF machine by serial_number + pdf_template_code
        const machRes = await reqJson(baseUrl, 'POST', '/api/machines', {
            machine_code: 'KF-ECO-01',
            machine_name: 'Metrohm Eco KF Titrator',
            area: 'LAB',
            machine_category: 'KF_TITRATOR',
            control_mode: 'PROPRIETARY_PC',
            brand_model: 'Metrohm Eco KF',
            generation_tag: 'BARU',
            serial_number: '001000645998',
            pdf_template_code: 'metrohm_kf',
        }, { Authorization: `Bearer ${itAuth.token}` });
        assert_1.default.strictEqual(machRes.status, 201);
        // 2. Ingest Metrohm KF matched by serial_number (no machine_code) + null analyst + dynamic parameters
        const pdf1 = Buffer.from('%PDF-1.4\n%Metrohm Test\n');
        const sha1 = crypto_1.default.createHash('sha256').update(pdf1).digest('hex');
        const ingest1 = await reqJson(baseUrl, 'POST', '/api/lab/ingest', {
            template_code: 'metrohm_kf',
            sample_name: '6001.8',
            result_id: 'METROHM-001000645998-20261127202516',
            instrument_serial_no: '001000645998',
            method_name: 'KFT_Ipol',
            evaluation_status: 'INFO',
            analyzed_at: '2026-11-27T20:25:16+07:00',
            pdf_original_filename: 'MetrohmEcoKFTitratorReport.pdf',
            pdf_base64: pdf1.toString('base64'),
            sha256_checksum: sha1,
            parameters: [
                { param_name: 'Water', value_num: 5.24, value_text: '5.24 %', unit: '%', is_primary: true },
                { param_name: 'Sample size', value_num: 0.1408, value_text: '0.1408 g', unit: 'g', is_primary: false },
            ],
            raw_extracted_json: { ID1: '6001.8', 'R1 = Water': '5.24 %' },
        }, { 'X-Agent-Api-Key': env_1.env.agentApiKey });
        assert_1.default.strictEqual(ingest1.status, 201);
        assert_1.default.strictEqual(ingest1.data.machine_code, 'KF-ECO-01');
        assert_1.default.strictEqual(ingest1.data.analyst_name, null);
        assert_1.default.strictEqual(ingest1.data.parameters_count, 2);
        // 3. Ingest UNKNOWN template -> UNRECOGNIZED_TEMPLATE without fake defaults
        const pdf2 = Buffer.from('%PDF-1.4\n%Unknown Lab PDF\n');
        const sha2 = crypto_1.default.createHash('sha256').update(pdf2).digest('hex');
        const ingest2 = await reqJson(baseUrl, 'POST', '/api/lab/ingest', {
            template_code: 'UNKNOWN',
            pdf_original_filename: 'RandomInstrument.pdf',
            pdf_base64: pdf2.toString('base64'),
            sha256_checksum: sha2,
            raw_extracted_json: { raw_text_excerpt: 'Unrecognized layout' },
        }, { 'X-Agent-Api-Key': env_1.env.agentApiKey });
        assert_1.default.strictEqual(ingest2.status, 201);
        assert_1.default.strictEqual(ingest2.data.template_code, 'UNKNOWN');
        assert_1.default.strictEqual(ingest2.data.match_status, 'UNRECOGNIZED_TEMPLATE');
        assert_1.default.strictEqual(ingest2.data.machine_code, null);
        assert_1.default.strictEqual(ingest2.data.analyst_name, null);
        // 4. Verify Quarantine / Unmatched endpoint returns UNRECOGNIZED_TEMPLATE
        const qRes = await reqJson(baseUrl, 'GET', '/api/qc/unmatched', undefined, {
            Authorization: `Bearer ${qcAuth.token}`,
        });
        assert_1.default.strictEqual(qRes.status, 200);
        (0, assert_1.default)(qRes.data.data.some((r) => r.match_status === 'UNRECOGNIZED_TEMPLATE' && r.template_code === 'UNKNOWN'));
        // 5. Verify /api/lab/results returns dynamic parameters
        const lrRes = await reqJson(baseUrl, 'GET', '/api/lab/results', undefined, {
            Authorization: `Bearer ${qcAuth.token}`,
        });
        assert_1.default.strictEqual(lrRes.status, 200);
        const metrohmRow = lrRes.data.data.find((r) => r.template_code === 'metrohm_kf');
        (0, assert_1.default)(metrohmRow && metrohmRow.parameters.length === 2);
        console.log('MULTI-TEMPLATE LAB & QUARANTINE TESTS PASSED');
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
