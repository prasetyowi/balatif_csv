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
const testDbPath = path_1.default.resolve(process.cwd(), './data/test_stage1.sqlite');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env_1.env.dbDriver = 'sqlite';
env_1.env.sqliteDbPath = testDbPath;
const initSqlite_1 = require("../scripts/initSqlite");
const database_1 = require("../config/database");
const app_1 = require("../app");
async function requestJson(baseUrl, method, urlPath, body, token) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = text;
    try {
        data = JSON.parse(text);
    }
    catch {
        // raw text
    }
    return { status: res.status, data };
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function run() {
    (0, initSqlite_1.initializeSqliteDatabase)(testDbPath, true);
    const app = (0, app_1.createApp)();
    const server = http_1.default.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const addr = server.address();
    (0, assert_1.default)(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
        const health = await requestJson(baseUrl, 'GET', '/api/health');
        assert_1.default.strictEqual(health.status, 200);
        assert_1.default.strictEqual(health.data.database.ok, true);
        const genericLogin = await requestJson(baseUrl, 'POST', '/api/auth/login', {
            username: 'administrator',
            password: 'anypassword',
        });
        assert_1.default.strictEqual(genericLogin.status, 403);
        const qcLogin = await requestJson(baseUrl, 'POST', '/api/auth/login', {
            username: 'budi.qc',
            password: 'Balatif#2026',
        });
        assert_1.default.strictEqual(qcLogin.status, 200);
        (0, assert_1.default)(UUID_RE.test(qcLogin.data.user.mst_users_id), 'Expected UUID for mst_users_id');
        const qcMenuCodes = qcLogin.data.flat_menus.map((m) => m.menu_code);
        (0, assert_1.default)(qcMenuCodes.includes('QC_ANDON'));
        (0, assert_1.default)(!qcMenuCodes.includes('SYS_AUDIT_TRAILS'));
        const forbiddenTrails = await requestJson(baseUrl, 'GET', '/api/trails', undefined, qcLogin.data.token);
        assert_1.default.strictEqual(forbiddenTrails.status, 403);
        const mgrLogin = await requestJson(baseUrl, 'POST', '/api/auth/login', {
            username: 'ratna.mgr',
            password: 'Balatif#2026',
        });
        assert_1.default.strictEqual(mgrLogin.status, 200);
        assert_1.default.strictEqual(mgrLogin.data.menus.length, 4);
        const trailsRes = await requestJson(baseUrl, 'GET', '/api/trails', undefined, mgrLogin.data.token);
        assert_1.default.strictEqual(trailsRes.status, 200);
        (0, assert_1.default)(trailsRes.data.count >= 3);
        (0, assert_1.default)(UUID_RE.test(trailsRes.data.data[0].sys_audit_trails_id));
        const db = await (0, database_1.getDb)();
        let updateBlocked = false;
        try {
            await db.execute(`UPDATE sys_audit_trails SET notes = 'tampered'`);
        }
        catch {
            updateBlocked = true;
        }
        assert_1.default.strictEqual(updateBlocked, true);
        let deleteBlocked = false;
        try {
            await db.execute(`DELETE FROM sys_audit_trails`);
        }
        catch {
            deleteBlocked = true;
        }
        assert_1.default.strictEqual(deleteBlocked, true);
        console.log('STAGE 1 TESTS PASSED: UUID PKs, Personal Auth, 3-Level RBAC, Immutable Audit Trail');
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
