import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { env } from '../config/env';

const testDbPath = path.resolve(process.cwd(), './data/test_stage2.sqlite');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env.dbDriver = 'sqlite';
env.sqliteDbPath = testDbPath;

import { initializeSqliteDatabase } from '../scripts/initSqlite';
import { closeDatabase } from '../config/database';
import { createApp } from '../app';

async function reqJson(baseUrl: string, method: string, url: string, body?: unknown, token?: string) {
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
  initializeSqliteDatabase(testDbPath, true);
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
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
    assert.strictEqual(spvUsers.status, 403);
    const itUsers = await reqJson(baseUrl, 'GET', '/api/users', undefined, itToken);
    assert.strictEqual(itUsers.status, 200);

    const rolesRes = await reqJson(baseUrl, 'GET', '/api/users/roles', undefined, itToken);
    const spvRole = rolesRes.data.data.find((r: any) => r.role_code === 'SUPERVISOR');
    const itRole = rolesRes.data.data.find((r: any) => r.role_code === 'ADMIN_IT');

    const badUser = await reqJson(
      baseUrl,
      'POST',
      '/api/users',
      {
        username: 'admin',
        full_name: 'Generic Admin',
        email: 'admin@balatif.co.id',
        password: 'Password123',
        role_id: itRole.mst_roles_id,
        department: 'IT',
        job_title: 'Admin',
        security_level: 3,
        approval_level: 0,
      },
      itToken
    );
    assert.strictEqual(badUser.status, 400);

    const createdUser = await reqJson(
      baseUrl,
      'POST',
      '/api/users',
      {
        username: 'dewi.qa',
        full_name: 'Dewi Lestari, Apt.',
        email: 'dewi.lestari@balatif.co.id',
        password: 'Password123',
        role_id: spvRole.mst_roles_id,
        department: 'QA',
        job_title: 'QA Compliance Officer',
        security_level: 2,
        approval_level: 1,
      },
      itToken
    );
    assert.strictEqual(createdUser.status, 201);
    assert(createdUser.data.mst_users_id);

    const createdMachine = await reqJson(
      baseUrl,
      'POST',
      '/api/machines',
      {
        machine_code: 'HPLC-06',
        machine_name: 'HPLC Unit 6 Backup',
        area: 'LAB',
        machine_category: 'HPLC',
        control_mode: 'PROPRIETARY_PC',
        brand_model: 'Waters Arc HPLC',
        generation_tag: 'BARU',
        watch_folder_path: 'C:\\LabExports\\HPLC-06\\Reports',
      },
      itToken
    );
    assert.strictEqual(createdMachine.status, 201);
    assert(createdMachine.data.mst_machines_id);

    const menusRes = await reqJson(baseUrl, 'GET', '/api/menus', undefined, itToken);
    assert.strictEqual(menusRes.status, 200);
    assert.strictEqual(menusRes.data.tree.length, 4);

    const qcRole = rolesRes.data.data.find((r: any) => r.role_code === 'OPERATOR_QC');
    const matrixRes = await reqJson(
      baseUrl,
      'GET',
      `/api/permissions/role/${qcRole.mst_roles_id}`,
      undefined,
      itToken
    );
    assert.strictEqual(matrixRes.status, 200);
    const calMenu = matrixRes.data.matrix.find((m: any) => m.menu_code === 'LAB_CALIBRATIONS');
    const permUpdate = await reqJson(
      baseUrl,
      'PUT',
      `/api/permissions/role/${qcRole.mst_roles_id}`,
      {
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
      },
      itToken
    );
    assert.strictEqual(permUpdate.status, 200);

    const qcLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
      username: 'budi.qc',
      password: 'Balatif#2026',
    });
    assert(qcLogin.data.flat_menus.some((m: any) => m.menu_code === 'LAB_CALIBRATIONS'));

    const appOverview = await reqJson(baseUrl, 'GET', '/api/users/approvals/overview', undefined, spvToken);
    assert.strictEqual(appOverview.status, 200);

    console.log('STAGE 2 TESTS PASSED: UUID PKs Master Users, Machines, 3-Level Menus, Granular Permissions');
  } finally {
    server.close();
    closeDatabase();
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
