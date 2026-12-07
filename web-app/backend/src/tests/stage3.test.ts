import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { env } from '../config/env';

const testDbPath = path.resolve(process.cwd(), './data/test_stage3.sqlite');
const testPdfDir = path.resolve(process.cwd(), './data/test_stage3_pdfs');
const testCertDir = path.resolve(process.cwd(), './data/test_stage3_certs');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env.dbDriver = 'sqlite';
env.sqliteDbPath = testDbPath;
env.pdfStorageDir = testPdfDir;
env.certStorageDir = testCertDir;

import { initializeSqliteDatabase } from '../scripts/initSqlite';
import { closeDatabase } from '../config/database';
import { createApp } from '../app';

async function reqJson(baseUrl: string, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

async function run() {
  fs.rmSync(testPdfDir, { recursive: true, force: true });
  fs.rmSync(testCertDir, { recursive: true, force: true });
  initializeSqliteDatabase(testDbPath, true);

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const qcLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
      username: 'budi.qc',
      password: 'Balatif#2026',
    });
    const qcToken = qcLogin.data.token;

    const labLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
      username: 'siti.lab',
      password: 'Balatif#2026',
    });
    const labToken = labLogin.data.token;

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

    const s1 = await reqJson(
      baseUrl,
      'POST',
      '/api/qc/samples',
      {
        sample_name: 'PCT-B261201-S1',
        product_name: 'Paracetamol 500 mg Tablet',
        batch_no: 'B261201',
        shift: 'SHIFT_1',
        volume_ml: 25.5,
        test_type: 'RUTIN',
      },
      { Authorization: `Bearer ${qcToken}` }
    );
    assert.strictEqual(s1.status, 201);

    const s1Dup = await reqJson(
      baseUrl,
      'POST',
      '/api/qc/samples',
      {
        sample_name: 'PCT-B261201-S1',
        product_name: 'Paracetamol 500 mg Tablet',
        batch_no: 'B261201',
        shift: 'SHIFT_1',
        volume_ml: 25.5,
        test_type: 'RUTIN',
      },
      { Authorization: `Bearer ${qcToken}` }
    );
    assert.strictEqual(s1Dup.status, 409);

    const dummyPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
    const sha256 = crypto.createHash('sha256').update(dummyPdf).digest('hex');

    const ingestMatched = await reqJson(
      baseUrl,
      'POST',
      '/api/lab/ingest',
      {
        sample_name: 'PCT-B261201-S1',
        machine_code: 'HPLC-03',
        analyst_name: 'Siti Rahmawati, S.Si.',
        analyzed_at: '2026-12-05 18:10:00.000',
        result_id: 'RES-9901',
        vial_no: 'V-12',
        injection_no: '1',
        injection_volume: 10.0,
        run_time_min: 14.25,
        pdf_original_filename: 'PCT-B261201-S1_HPLC03.pdf',
        pdf_base64: dummyPdf.toString('base64'),
        sha256_checksum: sha256,
      },
      { 'X-Agent-Api-Key': env.agentApiKey }
    );
    assert.strictEqual(ingestMatched.status, 201);
    assert.strictEqual(ingestMatched.data.match_status, 'MATCHED');

    const pdfRes = await fetch(`${baseUrl}/api/lab/results/${ingestMatched.data.lab_results_id}/pdf`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.strictEqual(pdfRes.status, 200);
    assert.strictEqual(pdfRes.headers.get('x-content-sha256'), sha256);

    const s2 = await reqJson(
      baseUrl,
      'POST',
      '/api/qc/samples',
      {
        sample_name: 'AMX-B261202-S1',
        product_name: 'Amoxicillin 500 mg Kaplet Salut',
        batch_no: 'B261202',
        shift: 'SHIFT_2',
        volume_ml: 30.0,
        test_type: 'STABILITAS',
      },
      { Authorization: `Bearer ${qcToken}` }
    );
    assert.strictEqual(s2.status, 201);

    const dummyPdf2 = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Unmatched 1 >>\nendobj\n%%EOF\n');
    const sha256Unmatched = crypto.createHash('sha256').update(dummyPdf2).digest('hex');

    const ingestUnmatched = await reqJson(
      baseUrl,
      'POST',
      '/api/lab/ingest',
      {
        sample_name: 'AMX-B261202-TYPO',
        machine_code: 'HPLC-03',
        analyst_name: 'Siti Rahmawati, S.Si.',
        analyzed_at: '2026-12-05 18:20:00.000',
        pdf_original_filename: 'AMX_TYPO.pdf',
        pdf_base64: dummyPdf2.toString('base64'),
        sha256_checksum: sha256Unmatched,
      },
      { 'X-Agent-Api-Key': env.agentApiKey }
    );
    assert.strictEqual(ingestUnmatched.status, 201);
    assert.strictEqual(ingestUnmatched.data.match_status, 'UNMATCHED');

    const reconcile = await reqJson(
      baseUrl,
      'POST',
      `/api/qc/reconcile/${ingestUnmatched.data.lab_results_id}`,
      {
        qc_sample_id: s2.data.qc_samples_id,
        reconcile_reason: 'Analis salah ketik suffix TYPO saat input di Empower, batch sama B261202',
      },
      { Authorization: `Bearer ${spvToken}` }
    );
    assert.strictEqual(reconcile.status, 200);
    assert.strictEqual(reconcile.data.match_status, 'RECONCILED');

    const machinesRes = await reqJson(baseUrl, 'GET', '/api/machines?area=LAB', undefined, {
      Authorization: `Bearer ${spvToken}`,
    });
    const hplc4 = machinesRes.data.data.find((m: any) => m.machine_code === 'HPLC-04');

    const calCreate = await reqJson(
      baseUrl,
      'POST',
      '/api/calibrations',
      {
        machine_id: hplc4.mst_machines_id,
        qualification_type: 'IQ/OQ/PQ',
        last_qualification_date: '2026-12-01',
        next_qualification_date: '2027-12-01',
        engineer_name: 'Ir. Bagus Setiawan',
        vendor_name: 'PT Agilent Indonesia',
        certificate_no: 'CAL-AGL-2026-044',
      },
      { Authorization: `Bearer ${labToken}` }
    );
    assert.strictEqual(calCreate.status, 201);
    assert.strictEqual(calCreate.data.approval_status, 'PENDING_SPV');

    const calSpv = await reqJson(
      baseUrl,
      'POST',
      `/api/calibrations/${calCreate.data.lab_calibrations_id}/approve`,
      { decision: 'APPROVE', comment: 'Dokumen OQ lengkap, lanjut ke Plant Manager' },
      { Authorization: `Bearer ${spvToken}` }
    );
    assert.strictEqual(calSpv.status, 200);
    assert.strictEqual(calSpv.data.approval_status, 'PENDING_PM');

    const calMgr = await reqJson(
      baseUrl,
      'POST',
      `/api/calibrations/${calCreate.data.lab_calibrations_id}/approve`,
      { decision: 'APPROVE', comment: 'Disetujui final untuk operasional QC' },
      { Authorization: `Bearer ${mgrToken}` }
    );
    assert.strictEqual(calMgr.status, 200);
    assert.strictEqual(calMgr.data.approval_status, 'APPROVED');

    const bpomSeragam = await reqJson(
      baseUrl,
      'GET',
      '/api/audit/bpom-search?q=PCT-B261201-S1&mode=SERAGAM&format_version=FORMAT_BARU',
      undefined,
      { Authorization: `Bearer ${mgrToken}` }
    );
    assert.strictEqual(bpomSeragam.status, 200);
    assert.strictEqual(bpomSeragam.data.count, 1);
    assert.strictEqual(bpomSeragam.data.data[0].internal_details, undefined);
    assert.strictEqual(
      bpomSeragam.data.data[0].downstream_lab.calibration_status_on_test_date,
      'VALID_ON_TEST_DATE'
    );

    const bpomInternal = await reqJson(
      baseUrl,
      'GET',
      '/api/audit/bpom-search?q=PCT-B261201-S1&mode=INTERNAL&format_version=FORMAT_BARU',
      undefined,
      { Authorization: `Bearer ${mgrToken}` }
    );
    assert.strictEqual(bpomInternal.status, 200);
    assert.strictEqual(bpomInternal.data.data[0].internal_details.result_id, 'RES-9901');

    const bpomArchive = await reqJson(
      baseUrl,
      'GET',
      '/api/audit/bpom-search?format_version=ARSIP_LAMA',
      undefined,
      { Authorization: `Bearer ${mgrToken}` }
    );
    assert.strictEqual(bpomArchive.status, 200);
    assert.strictEqual(bpomArchive.data.count, 1);

    console.log('STAGE 3 TESTS PASSED: UUID PKs QC Andon, PDF Ingest+SHA256, Calibration Approval, BPOM Audit Search');
  } finally {
    server.close();
    closeDatabase();
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
    fs.rmSync(testPdfDir, { recursive: true, force: true });
    fs.rmSync(testCertDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
