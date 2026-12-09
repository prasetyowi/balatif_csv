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
const testDbPath = path_1.default.resolve(process.cwd(), './data/test_user_mgmt.sqlite');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env_1.env.dbDriver = 'sqlite';
env_1.env.sqliteDbPath = testDbPath;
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
async function login(baseUrl, username, password = 'Balatif#2026') {
    return reqJson(baseUrl, 'POST', '/api/auth/login', { username, password });
}
async function run() {
    for (const suffix of ['', '-wal', '-shm']) {
        if (fs_1.default.existsSync(testDbPath + suffix))
            fs_1.default.unlinkSync(testDbPath + suffix);
    }
    await (0, initSqlite_1.initializeSqliteDatabase)(testDbPath, true);
    const app = (0, app_1.createApp)();
    const server = http_1.default.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    try {
        const itLogin = await login(baseUrl, 'agus.it');
        assert_1.default.strictEqual(itLogin.status, 200);
        const itToken = itLogin.data.token;
        const opLogin = await login(baseUrl, 'budi.qc');
        assert_1.default.strictEqual(opLogin.status, 200);
        const opToken = opLogin.data.token;
        const spvLogin = await login(baseUrl, 'hendro.spv');
        assert_1.default.strictEqual(spvLogin.status, 200);
        const spvToken = spvLogin.data.token;
        const prodLogin = await login(baseUrl, 'andi.prod');
        assert_1.default.strictEqual(prodLogin.status, 200);
        const prodId = prodLogin.data.user.mst_users_id;
        // 1. RBAC: Level 1 & Level 2 must get 403 on GET / PUT / reset-password
        for (const tok of [opToken, spvToken]) {
            const g = await reqJson(baseUrl, 'GET', '/api/users', undefined, { Authorization: `Bearer ${tok}` });
            assert_1.default.strictEqual(g.status, 403);
            const p = await reqJson(baseUrl, 'PUT', `/api/users/${prodId}`, { full_name: 'X', reason_for_change: 'Coba ubah tanpa izin' }, { Authorization: `Bearer ${tok}` });
            assert_1.default.strictEqual(p.status, 403);
            const r = await reqJson(baseUrl, 'POST', `/api/users/${prodId}/reset-password`, { temporary_password: 'TempPass#2026', reason_for_change: 'Coba reset' }, { Authorization: `Bearer ${tok}` });
            assert_1.default.strictEqual(r.status, 403);
        }
        // 2. Self change password: wrong old password & weak new password rejected
        const badOld = await reqJson(baseUrl, 'POST', '/api/users/change-password', {
            current_password: 'WrongPassword#1',
            new_password: 'NewStrong#2026',
            confirm_password: 'NewStrong#2026',
        }, { Authorization: `Bearer ${opToken}` });
        assert_1.default.strictEqual(badOld.status, 400);
        const weakPw = await reqJson(baseUrl, 'POST', '/api/users/change-password', {
            current_password: 'Balatif#2026',
            new_password: 'weak',
            confirm_password: 'weak',
        }, { Authorization: `Bearer ${opToken}` });
        assert_1.default.strictEqual(weakPw.status, 400);
        const okPw = await reqJson(baseUrl, 'POST', '/api/users/change-password', {
            current_password: 'Balatif#2026',
            new_password: 'BudiNewPass#2026',
            confirm_password: 'BudiNewPass#2026',
        }, { Authorization: `Bearer ${opToken}` });
        assert_1.default.strictEqual(okPw.status, 200);
        const oldLogin = await login(baseUrl, 'budi.qc', 'Balatif#2026');
        assert_1.default.strictEqual(oldLogin.status, 401);
        const newLogin = await login(baseUrl, 'budi.qc', 'BudiNewPass#2026');
        assert_1.default.strictEqual(newLogin.status, 200);
        // Audit trail must log USER_PASSWORD_CHANGED without password text
        const db = await (0, database_1.getDb)();
        const pwAudit = await db.queryOne(`SELECT * FROM sys_audit_trails WHERE action_type = 'USER_PASSWORD_CHANGED' ORDER BY event_time DESC`);
        (0, assert_1.default)(pwAudit);
        (0, assert_1.default)(!JSON.stringify(pwAudit).includes('BudiNewPass#2026'));
        // 3. Level 3 PUT without reason_for_change rejected (400) & self-deactivation rejected (400)
        const noReason = await reqJson(baseUrl, 'PUT', `/api/users/${prodId}`, { full_name: 'Andi Updated' }, { Authorization: `Bearer ${itToken}` });
        assert_1.default.strictEqual(noReason.status, 400);
        const selfDeactivate = await reqJson(baseUrl, 'PUT', `/api/users/${itLogin.data.user.mst_users_id}`, { is_active: false, reason_for_change: 'Coba nonaktifkan diri sendiri' }, { Authorization: `Bearer ${itToken}` });
        assert_1.default.strictEqual(selfDeactivate.status, 400);
        // 4. Reset password sets must_change_password = true
        const resetRes = await reqJson(baseUrl, 'POST', `/api/users/${prodId}/reset-password`, {
            temporary_password: 'ResetTemp#2026',
            reason_for_change: 'Operator lupa password',
        }, { Authorization: `Bearer ${itToken}` });
        assert_1.default.strictEqual(resetRes.status, 200);
        assert_1.default.strictEqual(resetRes.data.must_change_password, true);
        const prodTempLogin = await login(baseUrl, 'andi.prod', 'ResetTemp#2026');
        assert_1.default.strictEqual(prodTempLogin.status, 200);
        assert_1.default.strictEqual(prodTempLogin.data.user.must_change_password, true);
        const resetAudit = await db.queryOne(`SELECT * FROM sys_audit_trails WHERE action_type = 'USER_PASSWORD_RESET' ORDER BY event_time DESC`);
        (0, assert_1.default)(resetAudit);
        (0, assert_1.default)(!JSON.stringify(resetAudit).includes('ResetTemp#2026'));
        // 5. Deactivate user -> login rejected (401) and excluded from offline-bundle
        const deactRes = await reqJson(baseUrl, 'PUT', `/api/users/${prodId}`, { is_active: false, reason_for_change: 'Resign dari departemen produksi' }, { Authorization: `Bearer ${itToken}` });
        assert_1.default.strictEqual(deactRes.status, 200);
        const deactLogin = await login(baseUrl, 'andi.prod', 'ResetTemp#2026');
        assert_1.default.strictEqual(deactLogin.status, 401);
        const bundleRes = await reqJson(baseUrl, 'GET', '/api/production/offline-bundle', undefined, {
            Authorization: `Bearer ${itToken}`,
        });
        assert_1.default.strictEqual(bundleRes.status, 200);
        (0, assert_1.default)(!bundleRes.data.offline_users.some((u) => u.username === 'andi.prod'));
        console.log('USER MANAGEMENT & PASSWORD POLICY TESTS PASSED');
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
