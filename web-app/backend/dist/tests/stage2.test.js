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
const testDbPath = path_1.default.resolve(process.cwd(), './data/test_stage2.sqlite');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env_1.env.dbDriver = 'sqlite';
env_1.env.sqliteDbPath = testDbPath;
const initSqlite_1 = require("../scripts/initSqlite");
const database_1 = require("../config/database");
const app_1 = require("../app");
async function reqJson(baseUrl, method, url, body, token) {
    const res = await fetch(`${baseUrl}${url}`, {
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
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
        const itLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
            username: 'agus.it',
            password: 'Balatif#2026',
        });
        const itToken = itLogin.data.token;
        const spvLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
            username: 'hendro.spv',
            password: 'Balatif#2026',
        });
        const spvToken = spvLogin.data.token;
        const spvUsers = await reqJson(baseUrl, 'GET', '/api/users', undefined, spvToken);
        assert_1.default.strictEqual(spvUsers.status, 403);
        const itUsers = await reqJson(baseUrl, 'GET', '/api/users', undefined, itToken);
        assert_1.default.strictEqual(itUsers.status, 200);
        const rolesRes = await reqJson(baseUrl, 'GET', '/api/users/roles', undefined, itToken);
        const spvRole = rolesRes.data.data.find((r) => r.role_code === 'SUPERVISOR');
        const itRole = rolesRes.data.data.find((r) => r.role_code === 'ADMIN_IT');
        const badUser = await reqJson(baseUrl, 'POST', '/api/users', {
            username: 'admin',
            full_name: 'Generic Admin',
            email: 'admin@balatif.co.id',
            password: 'Password123',
            role_id: itRole.mst_roles_id,
            department: 'IT',
            job_title: 'Admin',
            security_level: 3,
            approval_level: 0,
        }, itToken);
        assert_1.default.strictEqual(badUser.status, 400);
        const createdUser = await reqJson(baseUrl, 'POST', '/api/users', {
            username: 'dewi.qa',
            full_name: 'Dewi Lestari, Apt.',
            email: 'dewi.lestari@balatif.co.id',
            password: 'Password123',
            role_id: spvRole.mst_roles_id,
            department: 'QA',
            job_title: 'QA Compliance Officer',
            security_level: 2,
            approval_level: 1,
        }, itToken);
        assert_1.default.strictEqual(createdUser.status, 201);
        (0, assert_1.default)(createdUser.data.mst_users_id);
        const createdMachine = await reqJson(baseUrl, 'POST', '/api/machines', {
            machine_code: 'HPLC-06',
            machine_name: 'HPLC Unit 6 Backup',
            area: 'LAB',
            machine_category: 'HPLC',
            control_mode: 'PROPRIETARY_PC',
            brand_model: 'Waters Arc HPLC',
            generation_tag: 'BARU',
            watch_folder_path: 'C:\\LabExports\\HPLC-06\\Reports',
        }, itToken);
        assert_1.default.strictEqual(createdMachine.status, 201);
        (0, assert_1.default)(createdMachine.data.mst_machines_id);
        const menusRes = await reqJson(baseUrl, 'GET', '/api/menus', undefined, itToken);
        assert_1.default.strictEqual(menusRes.status, 200);
        assert_1.default.strictEqual(menusRes.data.tree.length, 4);
        const qcRole = rolesRes.data.data.find((r) => r.role_code === 'OPERATOR_QC');
        const matrixRes = await reqJson(baseUrl, 'GET', `/api/permissions/role/${qcRole.mst_roles_id}`, undefined, itToken);
        assert_1.default.strictEqual(matrixRes.status, 200);
        const calMenu = matrixRes.data.matrix.find((m) => m.menu_code === 'LAB_CALIBRATIONS');
        const permUpdate = await reqJson(baseUrl, 'PUT', `/api/permissions/role/${qcRole.mst_roles_id}`, {
            items: [
                {
                    menu_id: calMenu.menu_id,
                    can_view: true,
                    can_create: false,
                    can_edit: false,
                    can_delete: false,
                    can_approve: false,
                    can_export: false,
                },
            ],
        }, itToken);
        assert_1.default.strictEqual(permUpdate.status, 200);
        const qcLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
            username: 'budi.qc',
            password: 'Balatif#2026',
        });
        (0, assert_1.default)(qcLogin.data.flat_menus.some((m) => m.menu_code === 'LAB_CALIBRATIONS'));
        const appOverview = await reqJson(baseUrl, 'GET', '/api/users/approvals/overview', undefined, spvToken);
        assert_1.default.strictEqual(appOverview.status, 200);
        console.log('STAGE 2 TESTS PASSED: UUID PKs Master Users, Machines, 3-Level Menus, Granular Permissions');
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
