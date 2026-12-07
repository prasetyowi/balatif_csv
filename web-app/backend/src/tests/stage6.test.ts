import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { env } from '../config/env';

const testDbPath = path.resolve(process.cwd(), './data/test_stage6.sqlite');
const testPdfDir = path.resolve(process.cwd(), './data/test_stage6_pdfs');
process.env.DB_DRIVER = 'sqlite';
process.env.SQLITE_DB_PATH = testDbPath;
env.dbDriver = 'sqlite';
env.sqliteDbPath = testDbPath;
env.pdfStorageDir = testPdfDir;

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

async function login(baseUrl: string, username: string) {
  const res = await reqJson(baseUrl, 'POST', '/api/auth/login', {
    username,
    password: 'Balatif#2026',
  });
  assert.strictEqual(res.status, 200, `Login failed for ${username}: ${JSON.stringify(res.data)}`);
  return res.data;
}

async function run() {
  fs.rmSync(testPdfDir, { recursive: true, force: true });
  initializeSqliteDatabase(testDbPath, true);
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const qcAuth = await login(baseUrl, 'budi.qc');
    const labAuth = await login(baseUrl, 'siti.lab');
    const prodAuth = await login(baseUrl, 'andi.prod');
    const spvAuth = await login(baseUrl, 'hendro.spv');
    const mgrAuth = await login(baseUrl, 'ratna.mgr');
    const itAuth = await login(baseUrl, 'agus.it');

    // Verify APPROVAL_INBOX menu exists in Supervisor & Plant Manager dynamic menus
    assert(spvAuth.flat_menus.some((m: any) => m.menu_code === 'APPROVAL_INBOX'));
    assert(mgrAuth.flat_menus.some((m: any) => m.menu_code === 'APPROVAL_INBOX'));

    // =========================================================================
    // FLOW 0: QC Sample Input & Digital Logbook Manual -> 0-Tier (Instant)
    // =========================================================================
    const qcSample = await reqJson(
      baseUrl,
      'POST',
      '/api/qc/samples',
      {
        sample_name: 'PCT-S6-001',
        product_name: 'Paracetamol 500 mg Tablet',
        batch_no: 'B261206S6',
        shift: 'SHIFT_1',
        volume_ml: 20.0,
        test_type: 'RUTIN',
      },
      { Authorization: `Bearer ${qcAuth.token}` }
    );
    assert.strictEqual(qcSample.status, 201);
    assert.strictEqual(qcSample.data.status, 'QUEUED');

    // =========================================================================
    // FLOW 1: Lab Result 2-Tier Release (PENDING_SPV -> PENDING_PM -> RELEASED)
    // =========================================================================
    const dummyPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
    const sha256 = crypto.createHash('sha256').update(dummyPdf).digest('hex');

    const ingest = await reqJson(
      baseUrl,
      'POST',
      '/api/lab/ingest',
      {
        sample_name: 'PCT-S6-001',
        machine_code: 'HPLC-03',
        analyst_name: 'Siti Rahmawati, S.Si.',
        analyzed_at: '2026-12-05 19:00:00.000',
        result_id: 'S6-RES-001',
        pdf_original_filename: 'PCT-S6-001.pdf',
        pdf_base64: dummyPdf.toString('base64'),
        sha256_checksum: sha256,
      },
      { 'X-Agent-Api-Key': env.agentApiKey }
    );
    assert.strictEqual(ingest.status, 201);
    assert.strictEqual(ingest.data.match_status, 'MATCHED');
    assert.strictEqual(ingest.data.release_status, 'PENDING_SPV');

    // Supervisor sees LAB_RESULT_RELEASE in inbox
    const spvInbox1 = await reqJson(baseUrl, 'GET', '/api/approvals/inbox', undefined, {
      Authorization: `Bearer ${spvAuth.token}`,
    });
    assert.strictEqual(spvInbox1.status, 200);
    const relStep1 = spvInbox1.data.items.find(
      (i: any) => i.entity_type === 'LAB_RESULT_RELEASE' && i.entity_id === ingest.data.lab_results_id
    );
    assert(relStep1, 'Expected LAB_RESULT_RELEASE step 1 in Supervisor inbox');

    // Operator cannot approve
    const opTryApprove = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${relStep1.trx_approvals_id}/approve`,
      { decision_note: 'Coba approve' },
      { Authorization: `Bearer ${labAuth.token}` }
    );
    assert.strictEqual(opTryApprove.status, 403);

    // Plant Manager cannot skip step 1 when step requires level 1? Wait: level 2 >= 1, OR step 1 -> step 2.
    // Supervisor approves step 1 -> moves to PENDING_PM
    const relSpvOk = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${relStep1.trx_approvals_id}/approve`,
      { decision_note: 'Kromatogram memenuhi syarat RSD < 1%' },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(relSpvOk.status, 200);
    assert.strictEqual(relSpvOk.data.entity_status, 'PENDING_PM');

    // Plant Manager sees step 2 in inbox and releases
    const mgrInbox1 = await reqJson(baseUrl, 'GET', '/api/approvals/inbox', undefined, {
      Authorization: `Bearer ${mgrAuth.token}`,
    });
    const relStep2 = mgrInbox1.data.items.find(
      (i: any) => i.entity_type === 'LAB_RESULT_RELEASE' && i.entity_id === ingest.data.lab_results_id
    );
    assert(relStep2);

    // Supervisor cannot approve level 2 step
    const spvTryStep2 = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${relStep2.trx_approvals_id}/approve`,
      { decision_note: 'Coba bypass PM' },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(spvTryStep2.status, 403);

    const relMgrOk = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${relStep2.trx_approvals_id}/approve`,
      { decision_note: 'Final release disetujui QA/Plant Manager' },
      { Authorization: `Bearer ${mgrAuth.token}` }
    );
    assert.strictEqual(relMgrOk.status, 200);
    assert.strictEqual(relMgrOk.data.entity_status, 'RELEASED');

    // Verify BPOM Audit Search shows Reviewer & Final Approver names + timestamps
    const bpomCheck = await reqJson(
      baseUrl,
      'GET',
      '/api/audit/bpom-search?q=PCT-S6-001',
      undefined,
      { Authorization: `Bearer ${mgrAuth.token}` }
    );
    assert.strictEqual(bpomCheck.status, 200);
    assert.strictEqual(bpomCheck.data.data[0].approval_signoff.release_status, 'RELEASED');
    assert.strictEqual(
      bpomCheck.data.data[0].approval_signoff.reviewed_by_name,
      'Hendro Kusumo, S.Farm., Apt.'
    );
    assert.strictEqual(
      bpomCheck.data.data[0].approval_signoff.released_by_name,
      'Dr. Ratna Puspita, Apt.'
    );

    // =========================================================================
    // FLOW 2: UNMATCHED Request-Rematch -> Reject (must have note) -> Re-request -> Approve
    // =========================================================================
    const qcSample2 = await reqJson(
      baseUrl,
      'POST',
      '/api/qc/samples',
      {
        sample_name: 'AMX-S6-002',
        product_name: 'Amoxicillin 500 mg Kaplet Salut',
        batch_no: 'B261206AMX',
        shift: 'SHIFT_2',
        volume_ml: 25.0,
        test_type: 'STABILITAS',
      },
      { Authorization: `Bearer ${qcAuth.token}` }
    );
    assert.strictEqual(qcSample2.status, 201);

    const dummyPdf2 = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Stage6Unmatched 1 >>\nendobj\n%%EOF\n');
    const sha256Unmatched = crypto.createHash('sha256').update(dummyPdf2).digest('hex');

    const ingestUnmatched = await reqJson(
      baseUrl,
      'POST',
      '/api/lab/ingest',
      {
        sample_name: 'AMX-S6-TYPO',
        machine_code: 'HPLC-03',
        analyst_name: 'Siti Rahmawati, S.Si.',
        analyzed_at: '2026-12-05 19:10:00.000',
        pdf_original_filename: 'AMX-TYPO.pdf',
        pdf_base64: dummyPdf2.toString('base64'),
        sha256_checksum: sha256Unmatched,
      },
      { 'X-Agent-Api-Key': env.agentApiKey }
    );
    assert.strictEqual(ingestUnmatched.data.match_status, 'UNMATCHED');

    const reqRematch = await reqJson(
      baseUrl,
      'POST',
      `/api/lab/results/${ingestUnmatched.data.lab_results_id}/request-rematch`,
      {
        requested_qc_sample_id: qcSample2.data.qc_samples_id,
        rematch_reason: 'Typo input nama sampel di software instrumen',
      },
      { Authorization: `Bearer ${labAuth.token}` }
    );
    assert.strictEqual(reqRematch.status, 201);

    // Reject without note fails 400
    const rejectEmpty = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${reqRematch.data.trx_approvals_id}/reject`,
      { decision_note: '' },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(rejectEmpty.status, 400);

    // Reject with note succeeds
    const rejectOk = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${reqRematch.data.trx_approvals_id}/reject`,
      { decision_note: 'Lampirkan no batch pada alasan koreksi' },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(rejectOk.status, 200);
    assert.strictEqual(rejectOk.data.entity_status, 'UNMATCHED');

    // Re-request rematch with complete note, then Supervisor approves
    const reqRematch2 = await reqJson(
      baseUrl,
      'POST',
      `/api/lab/results/${ingestUnmatched.data.lab_results_id}/request-rematch`,
      {
        requested_sample_name: 'AMX-S6-002',
        rematch_reason: 'Typo input AMX-S6-TYPO seharusnya AMX-S6-002 Batch B261206AMX',
      },
      { Authorization: `Bearer ${labAuth.token}` }
    );
    assert.strictEqual(reqRematch2.status, 201);

    const approveRematch = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${reqRematch2.data.trx_approvals_id}/approve`,
      { decision_note: 'Koreksi batch B261206AMX disetujui Supervisor' },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(approveRematch.status, 200);
    assert.strictEqual(approveRematch.data.entity_status, 'RECONCILED');
    assert(approveRematch.data.next_trx_approvals_id, 'Should enqueue LAB_RESULT_RELEASE');

    // =========================================================================
    // FLOW 3: Master Product SOP (2-Tier) + Anti Self-Approval + Mass Balance Anomaly w/ HMI Alarm
    // =========================================================================
    const newProd = await reqJson(
      baseUrl,
      'POST',
      '/api/production/products',
      {
        product_code: 'PRD-S6-500',
        product_name: 'Balatif S6 500 mg Tablet',
        dosage_form: 'TABLET',
        std_tablet_weight_mg: 500.0,
        deviation_tolerance_pct: 0.1,
      },
      { Authorization: `Bearer ${itAuth.token}` }
    );
    assert.strictEqual(newProd.status, 201);
    assert.strictEqual(newProd.data.approval_status, 'PENDING_SPV');

    const machinesRes = await reqJson(baseUrl, 'GET', '/api/machines?area=PRODUKSI', undefined, {
      Authorization: `Bearer ${prodAuth.token}`,
    });
    const tblHmi = machinesRes.data.data.find((m: any) => m.machine_code === 'TBL-HMI-01');

    // Unapproved product CANNOT be used in Mass Balance
    const mbBlocked = await reqJson(
      baseUrl,
      'POST',
      '/api/production/mass-balance',
      {
        batch_no: 'B261206MB',
        product_id: newProd.data.mst_products_id,
        machine_id: tblHmi.mst_machines_id,
        shift: 'SHIFT_1',
        raw_material_kg: 10.0,
        good_tablets: 19800,
        reject_weight_g: 100.0,
      },
      { Authorization: `Bearer ${prodAuth.token}` }
    );
    assert.strictEqual(mbBlocked.status, 400);

    // Anti Self-Approval: suppose Supervisor creates a calibration -> Supervisor CANNOT approve own submission
    const selfCal = await reqJson(
      baseUrl,
      'POST',
      '/api/calibrations',
      {
        machine_id: machinesRes.data.data[0].mst_machines_id, // wait need LAB machine
        qualification_type: 'IQ/OQ/PQ',
        last_qualification_date: '2026-12-01',
        next_qualification_date: '2027-12-01',
        engineer_name: 'Ir. Test',
        vendor_name: 'PT Test',
        certificate_no: 'CAL-SELF-01',
      },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(selfCal.status, 400); // LAB area check

    const labMachines = await reqJson(baseUrl, 'GET', '/api/machines?area=LAB', undefined, {
      Authorization: `Bearer ${spvAuth.token}`,
    });
    const selfCalOk = await reqJson(
      baseUrl,
      'POST',
      '/api/calibrations',
      {
        machine_id: labMachines.data.data[0].mst_machines_id,
        qualification_type: 'IQ/OQ/PQ',
        last_qualification_date: '2026-12-01',
        next_qualification_date: '2027-12-01',
        engineer_name: 'Ir. Test',
        vendor_name: 'PT Test',
        certificate_no: 'CAL-SELF-01',
      },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(selfCalOk.status, 201);

    const selfApproveAttempt = await reqJson(
      baseUrl,
      'POST',
      `/api/calibrations/${selfCalOk.data.lab_calibrations_id}/approve`,
      { decision: 'APPROVE', decision_note: 'Self approve test' },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(selfApproveAttempt.status, 403, 'Anti self-approval must block 403');

    // Approve new product SOP via 2 tiers (SPV -> PM)
    const spvInboxProd = await reqJson(baseUrl, 'GET', '/api/approvals/inbox', undefined, {
      Authorization: `Bearer ${spvAuth.token}`,
    });
    const prodStep1 = spvInboxProd.data.items.find(
      (i: any) => i.entity_type === 'MST_PRODUCT' && i.entity_id === newProd.data.mst_products_id
    );
    const prodSpvOk = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${prodStep1.trx_approvals_id}/approve`,
      { decision_note: 'Bobot standar 500 mg sesuai SOP' },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(prodSpvOk.data.entity_status, 'PENDING_PM');

    const prodMgrOk = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${prodSpvOk.data.next_trx_approvals_id}/approve`,
      { decision_note: 'Disetujui aktif untuk produksi' },
      { Authorization: `Bearer ${mgrAuth.token}` }
    );
    assert.strictEqual(prodMgrOk.data.entity_status, 'APPROVED');

    // Sync HMI Alarm History then submit Mass Balance Anomaly linked to Alarm ID
    const hmiSync = await reqJson(
      baseUrl,
      'POST',
      '/api/production/hmi-sync',
      {
        logs: [
          {
            machine_code: 'TBL-HMI-01',
            batch_no: 'B261206MB',
            log_type: 'ALARM_HISTORY',
            event_code: 'ALM-S6-99',
            description: 'Feeder jam causing 50 tablet scrap',
            event_time: '2026-12-05 18:50:00.000',
          },
        ],
      },
      { 'X-Agent-Api-Key': env.agentApiKey }
    );
    assert.strictEqual(hmiSync.status, 201);
    const alarmId = hmiSync.data.ids[0];

    const mbAnomaly = await reqJson(
      baseUrl,
      'POST',
      '/api/production/mass-balance',
      {
        batch_no: 'B261206MB',
        product_id: newProd.data.mst_products_id,
        machine_id: tblHmi.mst_machines_id,
        shift: 'SHIFT_1',
        raw_material_kg: 10.0,
        good_tablets: 19750,
        reject_weight_g: 100.0,
        investigation_note: 'Terjadi gangguan feeder sesuai bukti alarm ALM-S6-99',
        linked_hmi_alarm_id: alarmId,
      },
      { Authorization: `Bearer ${prodAuth.token}` }
    );
    assert.strictEqual(mbAnomaly.status, 201);
    assert.strictEqual(mbAnomaly.data.variance_tablets, 50);

    // 2-tier approval for anomaly (SPV -> PM -> APPROVED)
    const spvInboxMb = await reqJson(baseUrl, 'GET', '/api/approvals/inbox', undefined, {
      Authorization: `Bearer ${spvAuth.token}`,
    });
    const mbStep1 = spvInboxMb.data.items.find(
      (i: any) => i.entity_type === 'PROD_BATCH' && i.entity_id === mbAnomaly.data.prod_batches_id
    );
    const mbSpvOk = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${mbStep1.trx_approvals_id}/approve`,
      { decision_note: 'Bukti alarm HMI sesuai dengan variance 50 tab' },
      { Authorization: `Bearer ${spvAuth.token}` }
    );
    assert.strictEqual(mbSpvOk.data.entity_status, 'PENDING_PM');

    const mbMgrOk = await reqJson(
      baseUrl,
      'POST',
      `/api/approvals/${mbSpvOk.data.next_trx_approvals_id}/approve`,
      { decision_note: 'Final approval anomali batch disetujui' },
      { Authorization: `Bearer ${mgrAuth.token}` }
    );
    assert.strictEqual(mbMgrOk.data.entity_status, 'APPROVED');

    // Verify Audit Trail has REQUEST_REMATCH & RELEASE_BATCH & APPROVE & REJECT
    const trails = await reqJson(baseUrl, 'GET', '/api/trails?limit=100', undefined, {
      Authorization: `Bearer ${mgrAuth.token}`,
    });
    const actionTypes = new Set(trails.data.data.map((t: any) => t.action_type));
    assert(actionTypes.has('REQUEST_REMATCH'));
    assert(actionTypes.has('RELEASE_BATCH'));
    assert(actionTypes.has('APPROVE'));
    assert(actionTypes.has('REJECT'));

    console.log('STAGE 6 TESTS PASSED: Multi-Level Approval Workflow, Inbox, Request-Rematch, Anti-Self-Approval, Audit Trail');
  } finally {
    server.close();
    closeDatabase();
    if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
    fs.rmSync(testPdfDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
