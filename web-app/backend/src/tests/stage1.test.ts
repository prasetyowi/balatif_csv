import assert from 'assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { env } from '../config/env';

const testDbPath = path.resolve(process.cwd(), './data/test_stage1.sqlite');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env.dbDriver = 'sqlite';
env.sqliteDbPath = testDbPath;

import { initializeSqliteDatabase } from '../scripts/initSqlite';
import { closeDatabase, getDb } from '../config/database';
import { createApp } from '../app';

async function requestJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  body?: unknown,
  token?: string
): Promise<{ status: number; data: any }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    // raw text
  }
  return { status: res.status, data };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function run() {
  initializeSqliteDatabase(testDbPath, true);
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const health = await requestJson(baseUrl, 'GET', '/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.data.database.ok, true);

    const genericLogin = await requestJson(baseUrl, 'POST', '/api/auth/login', {
      username: 'administrator',
      password: 'anypassword',
    });
    assert.strictEqual(genericLogin.status, 403);

    const qcLogin = await requestJson(baseUrl, 'POST', '/api/auth/login', {
      username: 'budi.qc',
      password: 'Balatif#2026',
    });
    assert.strictEqual(qcLogin.status, 200);
    assert(UUID_RE.test(qcLogin.data.user.mst_users_id), 'Expected UUID for mst_users_id');
    const qcMenuCodes = qcLogin.data.flat_menus.map((m: any) => m.menu_code);
    assert(qcMenuCodes.includes('QC_ANDON'));
    assert(!qcMenuCodes.includes('SYS_AUDIT_TRAILS'));

    const forbiddenTrails = await requestJson(
      baseUrl,
      'GET',
      '/api/trails',
      undefined,
      qcLogin.data.token
    );
    assert.strictEqual(forbiddenTrails.status, 403);

    const mgrLogin = await requestJson(baseUrl, 'POST', '/api/auth/login', {
      username: 'ratna.mgr',
      password: 'Balatif#2026',
    });
    assert.strictEqual(mgrLogin.status, 200);
    assert.strictEqual(mgrLogin.data.menus.length, 4);

    const trailsRes = await requestJson(
      baseUrl,
      'GET',
      '/api/trails',
      undefined,
      mgrLogin.data.token
    );
    assert.strictEqual(trailsRes.status, 200);
    assert(trailsRes.data.count >= 3);
    assert(UUID_RE.test(trailsRes.data.data[0].sys_audit_trails_id));

    const db = await getDb();
    let updateBlocked = false;
    try {
      await db.execute(`UPDATE sys_audit_trails SET notes = 'tampered'`);
    } catch {
      updateBlocked = true;
    }
    assert.strictEqual(updateBlocked, true);

    let deleteBlocked = false;
    try {
      await db.execute(`DELETE FROM sys_audit_trails`);
    } catch {
      deleteBlocked = true;
    }
    assert.strictEqual(deleteBlocked, true);

    console.log('STAGE 1 TESTS PASSED: UUID PKs, Personal Auth, 3-Level RBAC, Immutable Audit Trail');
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
