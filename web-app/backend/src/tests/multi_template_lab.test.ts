import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { env } from '../config/env';

const testDbPath = path.resolve(process.cwd(), './data/test_multi_tpl.sqlite');
const testPdfDir = path.resolve(process.cwd(), './data/test_multi_tpl_pdfs');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env.dbDriver = 'sqlite';
env.sqliteDbPath = testDbPath;
env.pdfStorageDir = testPdfDir;

import { closeDatabase } from '../config/database';
import { createApp } from '../app';
import { initializeSqliteDatabase } from '../scripts/initSqlite';

async function reqJson(
  baseUrl: string,
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {}
) {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

async function login(baseUrl: string, username: string) {
  const res = await reqJson(baseUrl, 'POST', '/api/auth/login', {
    username,
    password: 'Balatif#2026',
  });
  assert.strictEqual(res.status, 200, `Login failed for ${username}`);
  return res.data;
}

async function run() {
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(testDbPath + suffix)) fs.unlinkSync(testDbPath + suffix);
  }
  if (fs.existsSync(testPdfDir)) fs.rmSync(testPdfDir, { recursive: true, force: true });

  await initializeSqliteDatabase(testDbPath, true);
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const itAuth = await login(baseUrl, 'agus.it');
    const qcAuth = await login(baseUrl, 'hendro.spv');

    // 1. Register Metrohm KF machine by serial_number + pdf_template_code
    const machRes = await reqJson(
      baseUrl,
      'POST',
      '/api/machines',
      {
        machine_code: 'KF-ECO-01',
        machine_name: 'Metrohm Eco KF Titrator',
        area: 'LAB',
        machine_category: 'KF_TITRATOR',
        control_mode: 'PROPRIETARY_PC',
        brand_model: 'Metrohm Eco KF',
        generation_tag: 'BARU',
        serial_number: '001000645998',
        pdf_template_code: 'metrohm_kf',
      },
      { Authorization: `Bearer ${itAuth.token}` }
    );
    assert.strictEqual(machRes.status, 201);

    // 2. Ingest Metrohm KF matched by serial_number (no machine_code) + null analyst + dynamic parameters
    const pdf1 = Buffer.from('%PDF-1.4\n%Metrohm Test\n');
    const sha1 = crypto.createHash('sha256').update(pdf1).digest('hex');
    const ingest1 = await reqJson(
      baseUrl,
      'POST',
      '/api/lab/ingest',
      {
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
      },
      { 'X-Agent-Api-Key': env.agentApiKey }
    );
    assert.strictEqual(ingest1.status, 201);
    assert.strictEqual(ingest1.data.machine_code, 'KF-ECO-01');
    assert.strictEqual(ingest1.data.analyst_name, null);
    assert.strictEqual(ingest1.data.parameters_count, 2);

    // 3. Ingest UNKNOWN template -> UNRECOGNIZED_TEMPLATE without fake defaults
    const pdf2 = Buffer.from('%PDF-1.4\n%Unknown Lab PDF\n');
    const sha2 = crypto.createHash('sha256').update(pdf2).digest('hex');
    const ingest2 = await reqJson(
      baseUrl,
      'POST',
      '/api/lab/ingest',
      {
        template_code: 'UNKNOWN',
        pdf_original_filename: 'RandomInstrument.pdf',
        pdf_base64: pdf2.toString('base64'),
        sha256_checksum: sha2,
        raw_extracted_json: { raw_text_excerpt: 'Unrecognized layout' },
      },
      { 'X-Agent-Api-Key': env.agentApiKey }
    );
    assert.strictEqual(ingest2.status, 201);
    assert.strictEqual(ingest2.data.template_code, 'UNKNOWN');
    assert.strictEqual(ingest2.data.match_status, 'UNRECOGNIZED_TEMPLATE');
    assert.strictEqual(ingest2.data.machine_code, null);
    assert.strictEqual(ingest2.data.analyst_name, null);

    // 4. Verify Quarantine / Unmatched endpoint returns UNRECOGNIZED_TEMPLATE
    const qRes = await reqJson(baseUrl, 'GET', '/api/qc/unmatched', undefined, {
      Authorization: `Bearer ${qcAuth.token}`,
    });
    assert.strictEqual(qRes.status, 200);
    assert(qRes.data.data.some((r: any) => r.match_status === 'UNRECOGNIZED_TEMPLATE' && r.template_code === 'UNKNOWN'));

    // 5. Verify /api/lab/results returns dynamic parameters
    const lrRes = await reqJson(baseUrl, 'GET', '/api/lab/results', undefined, {
      Authorization: `Bearer ${qcAuth.token}`,
    });
    assert.strictEqual(lrRes.status, 200);
    const metrohmRow = lrRes.data.data.find((r: any) => r.template_code === 'metrohm_kf');
    assert(metrohmRow && metrohmRow.parameters.length === 2);

    console.log('MULTI-TEMPLATE LAB & QUARANTINE TESTS PASSED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
