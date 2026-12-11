"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initializeSqliteDatabase = initializeSqliteDatabase;
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const env_1 = require("../config/env");
function initializeSqliteDatabase(dbPath = env_1.env.sqliteDbPath, reset = false) {
    fs_1.default.mkdirSync(path_1.default.dirname(dbPath), { recursive: true });
    if (reset && fs_1.default.existsSync(dbPath)) {
        fs_1.default.unlinkSync(dbPath);
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(`
    CREATE TABLE IF NOT EXISTS mst_roles (
      mst_roles_id TEXT PRIMARY KEY,
      role_code TEXT NOT NULL UNIQUE,
      role_name TEXT NOT NULL,
      description TEXT,
      default_security_level INTEGER NOT NULL CHECK (default_security_level IN (1, 2, 3)),
      default_approval_level INTEGER NOT NULL DEFAULT 0 CHECK (default_approval_level IN (0, 1, 2)),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
    );

    CREATE TABLE IF NOT EXISTS mst_users (
      mst_users_id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role_id TEXT NOT NULL REFERENCES mst_roles(mst_roles_id),
      department TEXT NOT NULL CHECK (department IN ('QC', 'LAB', 'PRODUKSI', 'QA', 'IT')),
      job_title TEXT NOT NULL,
      security_level INTEGER NOT NULL CHECK (security_level IN (1, 2, 3)),
      approval_level INTEGER NOT NULL DEFAULT 0 CHECK (approval_level IN (0, 1, 2)),
      supervisor_id TEXT NULL REFERENCES mst_users(mst_users_id),
      pin_salt TEXT NULL,
      pin_hash_sha256 TEXT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      password_changed_at TEXT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      updated_by TEXT NULL,
      CHECK (LOWER(username) NOT IN ('admin', 'administrator', 'root', 'superuser', 'shared', 'generic'))
    );

    CREATE TABLE IF NOT EXISTS mst_menus (
      mst_menus_id TEXT PRIMARY KEY,
      parent_id TEXT NULL REFERENCES mst_menus(mst_menus_id),
      menu_level INTEGER NOT NULL CHECK (menu_level IN (1, 2, 3)),
      menu_code TEXT NOT NULL UNIQUE,
      menu_name TEXT NOT NULL,
      route_path TEXT NOT NULL,
      icon_name TEXT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
    );

    CREATE TABLE IF NOT EXISTS mst_role_menu_permissions (
      mst_role_menu_permissions_id TEXT PRIMARY KEY,
      role_id TEXT NOT NULL REFERENCES mst_roles(mst_roles_id) ON DELETE CASCADE,
      menu_id TEXT NOT NULL REFERENCES mst_menus(mst_menus_id) ON DELETE CASCADE,
      can_view INTEGER NOT NULL DEFAULT 0,
      can_create INTEGER NOT NULL DEFAULT 0,
      can_edit INTEGER NOT NULL DEFAULT 0,
      can_delete INTEGER NOT NULL DEFAULT 0,
      can_approve INTEGER NOT NULL DEFAULT 0,
      can_export INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      UNIQUE (role_id, menu_id)
    );

    CREATE TABLE IF NOT EXISTS mst_user_menu_overrides (
      mst_user_menu_overrides_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES mst_users(mst_users_id) ON DELETE CASCADE,
      menu_id TEXT NOT NULL REFERENCES mst_menus(mst_menus_id) ON DELETE CASCADE,
      can_view INTEGER NULL,
      can_create INTEGER NULL,
      can_edit INTEGER NULL,
      can_delete INTEGER NULL,
      can_approve INTEGER NULL,
      can_export INTEGER NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      UNIQUE (user_id, menu_id)
    );

    CREATE TABLE IF NOT EXISTS mst_machines (
      mst_machines_id TEXT PRIMARY KEY,
      machine_code TEXT NOT NULL UNIQUE,
      machine_name TEXT NOT NULL,
      area TEXT NOT NULL CHECK (area IN ('LAB', 'PRODUKSI')),
      machine_category TEXT NOT NULL,
      control_mode TEXT NOT NULL CHECK (control_mode IN ('PROPRIETARY_PC', 'HMI', 'HMI_FULL', 'HMI_BASIC', 'MANUAL')),
      brand_model TEXT NOT NULL,
      generation_tag TEXT NOT NULL CHECK (generation_tag IN ('TUA', 'MENENGAH', 'BARU')),
      pic_user_id TEXT NULL REFERENCES mst_users(mst_users_id),
      watch_folder_path TEXT NULL,
      hmi_connection_config TEXT NULL,
      serial_number TEXT NULL,
      pdf_template_code TEXT NULL,
      input_profile_code TEXT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS UX_mst_machines_serial_number
      ON mst_machines(serial_number)
      WHERE serial_number IS NOT NULL;

    CREATE TABLE IF NOT EXISTS mst_products (
      mst_products_id TEXT PRIMARY KEY,
      product_code TEXT NOT NULL UNIQUE,
      product_name TEXT NOT NULL,
      dosage_form TEXT NOT NULL DEFAULT 'TABLET',
      std_tablet_weight_mg REAL NOT NULL CHECK (std_tablet_weight_mg > 0),
      deviation_tolerance_pct REAL NOT NULL DEFAULT 0.10,
      punch_die_spec TEXT NULL,
      sop_reference TEXT NULL,
      approval_status TEXT NOT NULL DEFAULT 'APPROVED',
      submitted_by_id TEXT NULL,
      reviewed_by_id TEXT NULL,
      reviewed_at TEXT NULL,
      approved_by_id TEXT NULL,
      approved_at TEXT NULL,
      rejection_note TEXT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
    );

    CREATE TABLE IF NOT EXISTS qc_samples (
      qc_samples_id TEXT PRIMARY KEY,
      sample_name TEXT NOT NULL,
      product_id TEXT NULL REFERENCES mst_products(mst_products_id),
      product_name TEXT NOT NULL,
      batch_no TEXT NOT NULL,
      shift TEXT NOT NULL CHECK (shift IN ('SHIFT_1', 'SHIFT_2', 'SHIFT_3')),
      volume_ml REAL NOT NULL CHECK (volume_ml >= 0),
      test_type TEXT NOT NULL CHECK (test_type IN ('RUTIN', 'STABILITAS', 'RETAIN')),
      sampled_by_id TEXT NOT NULL REFERENCES mst_users(mst_users_id),
      sampled_at TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('NORMAL', 'URGENT')),
      status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'IN_PROGRESS', 'ANALYZED', 'RECONCILED')),
      started_at TEXT NULL,
      started_by_id TEXT NULL REFERENCES mst_users(mst_users_id),
      completed_at TEXT NULL,
      waiting_time_minutes INTEGER NULL,
      security_level INTEGER NOT NULL DEFAULT 1,
      notes TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      UNIQUE (sample_name, batch_no, test_type)
    );

    CREATE INDEX IF NOT EXISTS IX_qc_samples_sample_name ON qc_samples(sample_name);

    CREATE TABLE IF NOT EXISTS lab_results (
      lab_results_id TEXT PRIMARY KEY,
      qc_sample_id TEXT NULL REFERENCES qc_samples(qc_samples_id),
      sample_name TEXT NULL,
      result_id TEXT NULL,
      template_code TEXT NOT NULL DEFAULT 'waters_empower',
      instrument_serial_no TEXT NULL,
      method_name TEXT NULL,
      evaluation_status TEXT NOT NULL DEFAULT 'INFO' CHECK (evaluation_status IN ('PASS', 'FAIL', 'INFO')),
      detected_instrument_code TEXT NULL,
      machine_id TEXT NULL REFERENCES mst_machines(mst_machines_id),
      analyst_user_id TEXT NULL REFERENCES mst_users(mst_users_id),
      analyst_name TEXT NULL,
      analyzed_at TEXT NULL,
      vial_no TEXT NULL,
      injection_no TEXT NULL,
      injection_volume REAL NULL,
      run_time_min REAL NULL,
      pdf_original_filename TEXT NOT NULL,
      pdf_storage_path TEXT NOT NULL,
      pdf_size_bytes INTEGER NOT NULL DEFAULT 0,
      sha256_checksum TEXT NOT NULL UNIQUE,
      match_status TEXT NOT NULL CHECK (match_status IN ('MATCHED', 'UNMATCHED', 'RECONCILED', 'UNRECOGNIZED_TEMPLATE', 'NEEDS_REVIEW')),
      format_version TEXT NOT NULL DEFAULT 'FORMAT_BARU' CHECK (format_version IN ('FORMAT_BARU', 'ARSIP_LAMA')),
      raw_metadata_json TEXT NULL,
      raw_extracted_json TEXT NULL,
      calculation_notes TEXT NULL,
      input_mode TEXT NULL,
      evidence_filename TEXT NULL,
      evidence_sha256 TEXT NULL,
      approval_status TEXT NULL,
      reconciled_by_id TEXT NULL REFERENCES mst_users(mst_users_id),
      reconciled_at TEXT NULL,
      reconcile_reason TEXT NULL,
      release_status TEXT NOT NULL DEFAULT 'PENDING_SPV' CHECK (release_status IN ('PENDING_SPV', 'PENDING_PM', 'RELEASED', 'REJECTED', 'OOS', 'SUPERSEDED')),
      retest_of_lab_result_id TEXT NULL REFERENCES lab_results(lab_results_id),
      superseded_by_id TEXT NULL REFERENCES lab_results(lab_results_id),
      test_attempt_no INTEGER NOT NULL DEFAULT 1,
      requested_sample_name TEXT NULL,
      requested_qc_sample_id TEXT NULL,
      rematch_reason TEXT NULL,
      rematch_requested_by_id TEXT NULL,
      rematch_requested_at TEXT NULL,
      reviewed_by_id TEXT NULL,
      reviewed_at TEXT NULL,
      released_by_id TEXT NULL,
      released_at TEXT NULL,
      rejection_note TEXT NULL,
      security_level INTEGER NOT NULL DEFAULT 1,
      ingested_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
    );

    CREATE TABLE IF NOT EXISTS lab_result_parameters (
      lab_result_parameters_id TEXT PRIMARY KEY,
      lab_result_id TEXT NOT NULL REFERENCES lab_results(lab_results_id) ON DELETE CASCADE,
      param_name TEXT NOT NULL,
      param_value_num REAL NULL,
      param_value_text TEXT NOT NULL,
      unit TEXT NULL,
      is_primary INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS IX_lab_result_parameters_lr_id ON lab_result_parameters(lab_result_id);

    CREATE TABLE IF NOT EXISTS lab_calibrations (
      lab_calibrations_id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL REFERENCES mst_machines(mst_machines_id),
      qualification_type TEXT NOT NULL CHECK (qualification_type IN ('IQ', 'OQ', 'PQ', 'IQ/OQ/PQ', 'KALIBRASI_BERKALA')),
      last_qualification_date TEXT NOT NULL,
      next_qualification_date TEXT NOT NULL,
      engineer_name TEXT NOT NULL,
      vendor_name TEXT NOT NULL,
      certificate_no TEXT NOT NULL,
      certificate_file_path TEXT NULL,
      certificate_sha256 TEXT NULL,
      approval_status TEXT NOT NULL DEFAULT 'PENDING_SPV' CHECK (approval_status IN ('PENDING_REVIEW', 'PENDING_FINAL', 'PENDING_SPV', 'PENDING_PM', 'APPROVED', 'REJECTED')),
      submitted_by_id TEXT NOT NULL REFERENCES mst_users(mst_users_id),
      security_level INTEGER NOT NULL DEFAULT 2,
      notes TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
    );

    CREATE TABLE IF NOT EXISTS prod_batches (
      prod_batches_id TEXT PRIMARY KEY,
      batch_no TEXT NOT NULL,
      product_id TEXT NOT NULL REFERENCES mst_products(mst_products_id),
      machine_id TEXT NOT NULL REFERENCES mst_machines(mst_machines_id),
      shift TEXT NOT NULL DEFAULT 'SHIFT_1' CHECK (shift IN ('SHIFT_1', 'SHIFT_2', 'SHIFT_3')),
      operator_id TEXT NOT NULL REFERENCES mst_users(mst_users_id),
      raw_material_kg REAL NOT NULL DEFAULT 0,
      target_tablets REAL NOT NULL DEFAULT 0,
      good_tablets REAL NOT NULL DEFAULT 0,
      reject_weight_g REAL NOT NULL DEFAULT 0,
      reject_tablets_calc REAL NOT NULL DEFAULT 0,
      variance_tablets REAL NOT NULL DEFAULT 0,
      inlet_temp_c REAL NULL,
      outlet_temp_c REAL NULL,
      rpm REAL NULL,
      set_hz REAL NULL,
      time_set_min INTEGER NULL,
      run_time_min INTEGER NULL,
      hmi_photo_path TEXT NULL,
      hmi_photo_sha256 TEXT NULL,
      line_clearance_verified INTEGER NOT NULL DEFAULT 0,
      client_uuid TEXT NULL,
      manual_params_json TEXT NULL,
      investigation_notes TEXT NULL,
      investigation_note TEXT NULL,
      linked_hmi_alarm_id TEXT NULL,
      submitted_by_id TEXT NULL,
      reviewed_by_id TEXT NULL,
      reviewed_at TEXT NULL,
      approved_by_id TEXT NULL,
      approved_at TEXT NULL,
      rejection_note TEXT NULL,
      approval_status TEXT NOT NULL DEFAULT 'PENDING_SPV' CHECK (approval_status IN ('BALANCED', 'PENDING_SPV', 'PENDING_PM', 'ANOMALY_PENDING_APPROVAL', 'PENDING_FINAL_APPROVAL', 'APPROVED', 'REJECTED')),
      security_level INTEGER NOT NULL DEFAULT 1,
      recorded_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
    );

    CREATE TABLE IF NOT EXISTS prod_hmi_logs (
      prod_hmi_logs_id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL REFERENCES mst_machines(mst_machines_id),
      batch_no TEXT NOT NULL,
      log_type TEXT NOT NULL CHECK (log_type IN ('COUNTER', 'ALARM_HISTORY', 'AUDIT_CONTROL')),
      event_code TEXT NULL,
      description TEXT NOT NULL,
      counter_value REAL NULL,
      production_rate REAL NULL,
      raw_payload_json TEXT NULL,
      source_type TEXT NOT NULL DEFAULT 'AGENT' CHECK (source_type IN ('AGENT', 'USB_UPLOAD')),
      source_file_sha256 TEXT NULL,
      event_time TEXT NOT NULL,
      synced_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS UX_prod_batches_client_uuid ON prod_batches(client_uuid) WHERE client_uuid IS NOT NULL;

    CREATE TABLE IF NOT EXISTS trx_approvals (
      trx_approvals_id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      step_order INTEGER NOT NULL DEFAULT 1,
      required_approval_level INTEGER NOT NULL DEFAULT 1,
      approval_level INTEGER NOT NULL CHECK (approval_level IN (1, 2)),
      submitted_by_id TEXT NULL,
      approver_id TEXT NULL REFERENCES mst_users(mst_users_id),
      status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
      comment TEXT NULL,
      decision_note TEXT NULL,
      decided_at TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', '+7 hours'))
    );

    CREATE TABLE IF NOT EXISTS sys_audit_trails (
      sys_audit_trails_id TEXT PRIMARY KEY,
      event_time TEXT NOT NULL,
      actor_user_id TEXT NULL,
      actor_username TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      module_name TEXT NOT NULL,
      action_type TEXT NOT NULL CHECK (action_type IN (
        'LOGIN', 'LOGOUT', 'LOGIN_FAILED',
        'CREATE', 'UPDATE', 'DELETE',
        'APPROVE', 'REJECT',
        'INGEST_PDF', 'RECONCILE', 'REQUEST_REMATCH', 'RELEASE_BATCH', 'HMI_SYNC', 'EXPORT',
        'DIGITAL_LOGBOOK', 'RECORD_MASS_BALANCE', 'HMI_USB_IMPORT', 'OFFLINE_LOGIN',
        'USER_PASSWORD_CHANGED', 'USER_PROFILE_UPDATED', 'USER_PASSWORD_RESET',
        'LAB_RESULT_SUBMITTED', 'LAB_RESULT_APPROVED_L1', 'LAB_RESULT_APPROVED_FINAL', 'LAB_RESULT_REVISION_REQUIRED'
      )),
      entity_type TEXT NOT NULL,
      entity_id TEXT NULL,
      old_values_json TEXT NULL,
      new_values_json TEXT NULL,
      notes TEXT NULL
    );

    CREATE TRIGGER IF NOT EXISTS TR_sys_audit_trails_no_update
    BEFORE UPDATE ON sys_audit_trails
    BEGIN
      SELECT RAISE(ABORT, 'CSV ALCOA+ VIOLATION: sys_audit_trails is strictly immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS TR_sys_audit_trails_no_delete
    BEFORE DELETE ON sys_audit_trails
    BEGIN
      SELECT RAISE(ABORT, 'CSV ALCOA+ VIOLATION: sys_audit_trails is strictly immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS TR_lab_results_no_delete
    BEFORE DELETE ON lab_results
    BEGIN
      SELECT RAISE(ABORT, 'CSV ALCOA+ VIOLATION: lab_results records cannot be hard-deleted.');
    END;

    CREATE TRIGGER IF NOT EXISTS TR_qc_samples_no_delete
    BEFORE DELETE ON qc_samples
    BEGIN
      SELECT RAISE(ABORT, 'CSV ALCOA+ VIOLATION: qc_samples records cannot be hard-deleted.');
    END;

    CREATE TABLE IF NOT EXISTS ingest_error_logs (
      ingest_error_logs_id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      source_agent TEXT NOT NULL DEFAULT 'python-watcher-agent',
      machine_code TEXT NULL,
      instrument_type TEXT NULL,
      pdf_original_filename TEXT NOT NULL,
      sha256_checksum TEXT NULL,
      error_stage TEXT NOT NULL CHECK (error_stage IN ('PARSER_ERROR', 'HTTP_4XX', 'DUPLICATE_SHA256', 'VALIDATION_ERROR', 'NETWORK_ERROR')),
      http_status INTEGER NULL,
      error_message TEXT NOT NULL,
      failed_file_path TEXT NULL,
      raw_context_json TEXT NULL
    );

    CREATE INDEX IF NOT EXISTS IX_ingest_error_logs_occurred ON ingest_error_logs(occurred_at DESC);
  `);
    const existingRoles = db.prepare('SELECT COUNT(*) AS cnt FROM mst_roles').get();
    if (existingRoles.cnt === 0) {
        seedSqliteData(db);
    }
    db.close();
}
function seedSqliteData(db) {
    const pw = bcryptjs_1.default.hashSync('Balatif#2026', 10);
    db.exec('BEGIN IMMEDIATE;');
    try {
        const insertRole = db.prepare(`INSERT INTO mst_roles (mst_roles_id, role_code, role_name, description, default_security_level, default_approval_level) VALUES (?, ?, ?, ?, ?, ?)`);
        const roles = [
            ['OPERATOR_QC', 'Operator QC (Sampling)', 'Operator pengambil sampel QC hulu', 1, 0],
            ['OPERATOR_LAB', 'Analis Laboratorium QC', 'Analis instrumen lab & hasil uji PDF', 1, 0],
            ['OPERATOR_PRODUKSI', 'Operator Produksi', 'Operator mesin cetak, coating, FBD & batch', 1, 0],
            ['SUPERVISOR', 'Supervisor QC / Produksi', 'Reviewer & Approver Tingkat 1', 2, 1],
            ['PLANT_MANAGER', 'Plant Manager / QA Head', 'Final Approver Tingkat 2 & Inspeksi BPOM', 3, 2],
            ['ADMIN_IT', 'IT CSV Administrator', 'Pengelola user, mesin, menu & hak akses', 3, 0],
        ];
        const roleMap = new Map();
        for (const r of roles) {
            const rid = crypto_1.default.randomUUID();
            insertRole.run(rid, ...r);
            roleMap.set(r[0], rid);
        }
        const insertUser = db.prepare(`INSERT INTO mst_users (mst_users_id, username, full_name, email, password_hash, role_id, department, job_title, security_level, approval_level, supervisor_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        const mgrId = crypto_1.default.randomUUID();
        insertUser.run(mgrId, 'ratna.mgr', 'Dr. Ratna Puspita, Apt.', 'ratna.puspita@balatif.co.id', pw, roleMap.get('PLANT_MANAGER'), 'QA', 'Plant Manager', 3, 2, null);
        const spvId = crypto_1.default.randomUUID();
        insertUser.run(spvId, 'hendro.spv', 'Hendro Kusumo, S.Farm., Apt.', 'hendro.kusumo@balatif.co.id', pw, roleMap.get('SUPERVISOR'), 'QC', 'Supervisor QC & Validasi', 2, 1, mgrId);
        const budiId = crypto_1.default.randomUUID();
        insertUser.run(budiId, 'budi.qc', 'Budi Santoso', 'budi.santoso@balatif.co.id', pw, roleMap.get('OPERATOR_QC'), 'QC', 'Operator Sampling QC', 1, 0, spvId);
        const sitiId = crypto_1.default.randomUUID();
        insertUser.run(sitiId, 'siti.lab', 'Siti Rahmawati, S.Si.', 'siti.rahmawati@balatif.co.id', pw, roleMap.get('OPERATOR_LAB'), 'LAB', 'Analis Laboratorium Instrumen', 1, 0, spvId);
        const andiId = crypto_1.default.randomUUID();
        insertUser.run(andiId, 'andi.prod', 'Andi Wijaya', 'andi.wijaya@balatif.co.id', pw, roleMap.get('OPERATOR_PRODUKSI'), 'PRODUKSI', 'Operator Lini Tablet & Coating', 1, 0, spvId);
        const agusId = crypto_1.default.randomUUID();
        insertUser.run(agusId, 'agus.it', 'Agus Prasetyo, S.Kom.', 'agus.prasetyo@balatif.co.id', pw, roleMap.get('ADMIN_IT'), 'IT', 'CSV & Automation Engineer', 3, 0, mgrId);
        const insertMenu = db.prepare(`INSERT INTO mst_menus (mst_menus_id, parent_id, menu_level, menu_code, menu_name, route_path, icon_name, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
        const menuMap = new Map();
        const addMenu = (parentCode, level, code, name, route, icon, order) => {
            const parentId = parentCode ? menuMap.get(parentCode) ?? null : null;
            const mid = crypto_1.default.randomUUID();
            insertMenu.run(mid, parentId, level, code, name, route, icon, order);
            menuMap.set(code, mid);
        };
        addMenu(null, 1, 'MASTER_DATA', 'Master Data', '/master', 'Database', 10);
        addMenu(null, 1, 'LAB_QC', 'Laboratorium & QC', '/lab-qc', 'FlaskConical', 20);
        addMenu(null, 1, 'PRODUKSI', 'Produksi & Mass Balance', '/produksi', 'Factory', 30);
        addMenu(null, 1, 'AUDIT_COMPLIANCE', 'Audit & Compliance', '/audit', 'ShieldCheck', 40);
        addMenu('MASTER_DATA', 2, 'MASTER_USERS', 'Master Pengguna', '/master/users', 'Users', 11);
        addMenu('MASTER_DATA', 2, 'MASTER_MACHINES', 'Master Mesin', '/master/machines', 'Cpu', 12);
        addMenu('MASTER_DATA', 2, 'MASTER_MENUS', 'Master Menu Web', '/master/menus', 'Menu', 13);
        addMenu('MASTER_DATA', 2, 'MASTER_PERMISSIONS', 'Hak Akses', '/master/permissions', 'KeyRound', 14);
        addMenu('MASTER_DATA', 2, 'MASTER_PRODUCTS', 'Resep & SOP Bobot Produk', '/master/products', 'PackageCheck', 15);
        addMenu('LAB_QC', 2, 'QC_ANDON', 'Andon Input Sampling QC', '/lab-qc/andon', 'ClipboardList', 21);
        addMenu('LAB_QC', 2, 'LAB_RESULTS', 'Hasil Uji & Ingest PDF', '/lab-qc/results', 'FileCheck2', 22);
        addMenu('LAB_QC', 2, 'LAB_CALIBRATIONS', 'Kalibrasi Instrumen Lab', '/lab-qc/calibrations', 'Gauge', 23);
        addMenu('PRODUKSI', 2, 'PROD_MANUAL_LOGBOOK', 'Logbook Mesin Manual', '/produksi/manual-logbook', 'Tablet', 31);
        addMenu('PRODUKSI', 2, 'PROD_MASS_BALANCE', 'Kalkulasi & Mass Balance', '/produksi/mass-balance', 'Scale', 32);
        addMenu('PRODUKSI', 2, 'PROD_HMI_CROSSCHECK', 'Log HMI Cetak Tablet', '/produksi/hmi-logs', 'Activity', 33);
        addMenu('AUDIT_COMPLIANCE', 2, 'APPROVAL_INBOX', 'Kotak Masuk Approval', '/audit/approvals-inbox', 'Inbox', 40);
        addMenu('AUDIT_COMPLIANCE', 2, 'BPOM_AUDIT_SEARCH', 'Pencarian Audit BPOM', '/audit/bpom-search', 'SearchCheck', 41);
        addMenu('AUDIT_COMPLIANCE', 2, 'SYS_AUDIT_TRAILS', 'Audit Trail Immutable', '/audit/trails', 'History', 42);
        addMenu('MASTER_USERS', 3, 'MASTER_USERS_LIST', 'Daftar Akun Personal', '/master/users/list', 'UserCheck', 111);
        addMenu('MASTER_USERS', 3, 'MASTER_USERS_APPROVAL', 'Tingkatan Approval', '/master/users/approvals', 'GitMerge', 112);
        addMenu('MASTER_MACHINES', 3, 'MASTER_MACHINES_LAB', 'Instrumen Laboratorium', '/master/machines/lab', 'Microscope', 121);
        addMenu('MASTER_MACHINES', 3, 'MASTER_MACHINES_PROD', 'Mesin Lini Produksi', '/master/machines/prod', 'Cog', 122);
        addMenu('QC_ANDON', 3, 'QC_ANDON_QUEUE', 'Antrean Sampel & Input QC', '/lab-qc/andon/queue', 'ListChecks', 211);
        addMenu('QC_ANDON', 3, 'QC_ANDON_UNMATCHED', 'Peringatan Unmatched & Rekon', '/lab-qc/andon/unmatched', 'AlertTriangle', 212);
        addMenu('BPOM_AUDIT_SEARCH', 3, 'BPOM_AUDIT_ACTIVE', 'Format Baru (Aktif)', '/audit/bpom-search/active', 'FileSpreadsheet', 411);
        addMenu('BPOM_AUDIT_SEARCH', 3, 'BPOM_AUDIT_ARCHIVE', 'Database Arsip Lama', '/audit/bpom-search/archive', 'Archive', 412);
        const insertPerm = db.prepare(`INSERT INTO mst_role_menu_permissions (mst_role_menu_permissions_id, role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        const allCodes = Array.from(menuMap.keys());
        for (const code of allCodes) {
            const mId = menuMap.get(code);
            const isMaster = code.startsWith('MASTER_');
            const canDel = ['MASTER_USERS', 'MASTER_MACHINES', 'MASTER_MENUS', 'MASTER_PRODUCTS'].includes(code) ? 1 : 0;
            insertPerm.run(crypto_1.default.randomUUID(), roleMap.get('ADMIN_IT'), mId, 1, isMaster ? 1 : 0, isMaster ? 1 : 0, canDel, 0, 1);
            insertPerm.run(crypto_1.default.randomUUID(), roleMap.get('PLANT_MANAGER'), mId, 1, 1, 1, 0, 1, 1);
            const spvApprove = ['QC_ANDON', 'QC_ANDON_UNMATCHED', 'LAB_CALIBRATIONS', 'PROD_MASS_BALANCE', 'APPROVAL_INBOX', 'LAB_RESULTS', 'MASTER_PRODUCTS'].includes(code) ? 1 : 0;
            insertPerm.run(crypto_1.default.randomUUID(), roleMap.get('SUPERVISOR'), mId, 1, isMaster ? 0 : 1, isMaster ? 0 : 1, 0, spvApprove, 1);
        }
        for (const code of ['LAB_QC', 'QC_ANDON', 'QC_ANDON_QUEUE', 'QC_ANDON_UNMATCHED', 'LAB_RESULTS']) {
            const canCreate = ['QC_ANDON', 'QC_ANDON_QUEUE', 'QC_ANDON_UNMATCHED'].includes(code) ? 1 : 0;
            insertPerm.run(crypto_1.default.randomUUID(), roleMap.get('OPERATOR_QC'), menuMap.get(code), 1, canCreate, 0, 0, 0, 0);
        }
        for (const code of ['LAB_QC', 'QC_ANDON', 'QC_ANDON_QUEUE', 'QC_ANDON_UNMATCHED', 'LAB_RESULTS', 'LAB_CALIBRATIONS']) {
            const canCreate = ['LAB_RESULTS', 'LAB_CALIBRATIONS', 'QC_ANDON_UNMATCHED'].includes(code) ? 1 : 0;
            insertPerm.run(crypto_1.default.randomUUID(), roleMap.get('OPERATOR_LAB'), menuMap.get(code), 1, canCreate, 0, 0, 0, 0);
        }
        for (const code of ['PRODUKSI', 'PROD_MANUAL_LOGBOOK', 'PROD_MASS_BALANCE', 'PROD_HMI_CROSSCHECK']) {
            const canCreate = ['PROD_MANUAL_LOGBOOK', 'PROD_MASS_BALANCE'].includes(code) ? 1 : 0;
            const canEdit = code === 'PROD_MANUAL_LOGBOOK' ? 1 : 0;
            insertPerm.run(crypto_1.default.randomUUID(), roleMap.get('OPERATOR_PRODUKSI'), menuMap.get(code), 1, canCreate, canEdit, 0, 0, 0);
        }
        const insertMachine = db.prepare(`INSERT INTO mst_machines (mst_machines_id, machine_code, machine_name, area, machine_category, control_mode, brand_model, generation_tag, pic_user_id, watch_folder_path, hmi_connection_config)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        const hplc1Id = crypto_1.default.randomUUID();
        insertMachine.run(hplc1Id, 'HPLC-01', 'HPLC Unit 1 (Waters Legacy)', 'LAB', 'HPLC', 'PROPRIETARY_PC', 'Waters e2695 Separations Module', 'TUA', sitiId, 'C:\\LabExports\\HPLC-01\\Reports', null);
        insertMachine.run(crypto_1.default.randomUUID(), 'HPLC-02', 'HPLC Unit 2 (Shimadzu)', 'LAB', 'HPLC', 'PROPRIETARY_PC', 'Shimadzu Prominence LC-20AD', 'MENENGAH', sitiId, 'C:\\LabExports\\HPLC-02\\Reports', null);
        const hplc3Id = crypto_1.default.randomUUID();
        insertMachine.run(hplc3Id, 'HPLC-03', 'HPLC Unit 3 (Waters Alliance)', 'LAB', 'HPLC', 'PROPRIETARY_PC', 'Waters Alliance e2695 PDA', 'MENENGAH', sitiId, 'C:\\LabExports\\HPLC-03\\Reports', null);
        insertMachine.run(crypto_1.default.randomUUID(), 'HPLC-04', 'HPLC Unit 4 (Agilent)', 'LAB', 'HPLC', 'PROPRIETARY_PC', 'Agilent 1260 Infinity II', 'BARU', sitiId, 'C:\\LabExports\\HPLC-04\\Reports', null);
        insertMachine.run(crypto_1.default.randomUUID(), 'HPLC-05', 'HPLC Unit 5 (Ekspansi)', 'LAB', 'HPLC', 'PROPRIETARY_PC', 'Agilent 1260 Infinity II Prime', 'BARU', sitiId, 'C:\\LabExports\\HPLC-05\\Reports', null);
        insertMachine.run(crypto_1.default.randomUUID(), 'POL-01', 'Polarimeter Digital', 'LAB', 'POLARIMETER', 'PROPRIETARY_PC', 'Rudolph Autopol IV', 'MENENGAH', sitiId, 'C:\\LabExports\\POL-01\\Reports', null);
        insertMachine.run(crypto_1.default.randomUUID(), 'UV-01', 'Spektrofotometer UV-Vis', 'LAB', 'SPEKTRO', 'PROPRIETARY_PC', 'Shimadzu UV-1900i', 'BARU', sitiId, 'C:\\LabExports\\UV-01\\Reports', null);
        insertMachine.run(crypto_1.default.randomUUID(), 'TIT-01', 'Auto Titrator Potensiometrik', 'LAB', 'TITRASI', 'PROPRIETARY_PC', 'Metrohm 916 Ti-Touch', 'MENENGAH', sitiId, 'C:\\LabExports\\TIT-01\\Reports', null);
        insertMachine.run(crypto_1.default.randomUUID(), 'FTIR-01', 'FTIR Spectrometer', 'LAB', 'FTIR', 'PROPRIETARY_PC', 'PerkinElmer Spectrum Two', 'BARU', sitiId, 'C:\\LabExports\\FTIR-01\\Reports', null);
        insertMachine.run(crypto_1.default.randomUUID(), 'TBL-HMI-01', 'Mesin Cetak Tablet HMI 1', 'PRODUKSI', 'TABLET_PRESS', 'HMI', 'Fette 1200i Rotary Press', 'BARU', andiId, null, '{"protocol":"MODBUS_TCP","host":"192.168.20.11","port":502}');
        insertMachine.run(crypto_1.default.randomUUID(), 'TBL-HMI-02', 'Mesin Cetak Tablet HMI 2', 'PRODUKSI', 'TABLET_PRESS', 'HMI', 'Korsch XL 100 HMI', 'MENENGAH', andiId, null, '{"protocol":"OPC_UA","endpoint":"opc.tcp://192.168.20.12:4840"}');
        insertMachine.run(crypto_1.default.randomUUID(), 'GRAN-HMI-01', 'Mesin Granulasi High-Shear HMI', 'PRODUKSI', 'GRANULATOR', 'HMI', 'Diosna P/VAC 100 HMI', 'BARU', andiId, null, '{"protocol":"CSV_EXPORT","folder":"C:\\\\HMIExports\\\\GRAN-HMI-01"}');
        insertMachine.run(crypto_1.default.randomUUID(), 'COAT-MAN-01', 'Coating Film (Kenop RPM Manual)', 'PRODUKSI', 'COATING', 'MANUAL', 'Glatt Coater Manual Series', 'TUA', andiId, null, null);
        insertMachine.run(crypto_1.default.randomUUID(), 'FBD-MAN-01', 'Fluid Bed Dryer (FBD) Manual', 'PRODUKSI', 'FBD', 'MANUAL', 'Aeromatic FBD-60 Manual', 'TUA', andiId, null, null);
        insertMachine.run(crypto_1.default.randomUUID(), 'MIX-MAN-01', 'Pencampuran Kering/Basah/Sirup', 'PRODUKSI', 'MIXER', 'MANUAL', 'Supermixer & Planetary Mix', 'TUA', andiId, null, null);
        insertMachine.run(crypto_1.default.randomUUID(), 'TBL-MAN-01', 'Mesin Cetak Tablet Non-HMI', 'PRODUKSI', 'TABLET_PRESS', 'MANUAL', 'Cadmach CMB4 Manual', 'TUA', andiId, null, null);
        const insertProd = db.prepare(`INSERT INTO mst_products (mst_products_id, product_code, product_name, dosage_form, std_tablet_weight_mg, deviation_tolerance_pct, punch_die_spec, sop_reference)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
        const pctId = crypto_1.default.randomUUID();
        insertProd.run(pctId, 'PRD-PCT500', 'Paracetamol 500 mg Tablet', 'TABLET', 500.0, 0.1, 'Punch & Die Round Flat 12.0 mm (B-Tool)', 'SOP-PRD-001 Rev.04');
        insertProd.run(crypto_1.default.randomUUID(), 'PRD-AMX500', 'Amoxicillin 500 mg Kaplet Salut', 'KAPLET', 650.0, 0.15, 'Punch & Die Oblong 18.5 x 8.0 mm', 'SOP-PRD-008 Rev.02');
        insertProd.run(crypto_1.default.randomUUID(), 'PRD-CTM004', 'Chlorpheniramine Maleate 4 mg', 'TABLET', 150.0, 0.1, 'Punch & Die Round Concave 7.0 mm', 'SOP-PRD-012 Rev.03');
        const insertCal = db.prepare(`INSERT INTO lab_calibrations (lab_calibrations_id, machine_id, qualification_type, last_qualification_date, next_qualification_date, engineer_name, vendor_name, certificate_no, approval_status, submitted_by_id, security_level, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        insertCal.run(crypto_1.default.randomUUID(), hplc3Id, 'IQ/OQ/PQ', '2026-06-15', '2027-06-15', 'Ir. Dimas Nugroho', 'PT Waters Nusantara', 'CAL-WTR-2026-003', 'APPROVED', spvId, 2, 'Kualifikasi berkala tahunan lulus semua parameter RSD < 1.0%');
        insertCal.run(crypto_1.default.randomUUID(), hplc1Id, 'KALIBRASI_BERKALA', '2025-11-01', '2026-11-01', 'Ir. Rudi Hartono', 'PT Mitra Kalibrasi', 'CAL-WTR-2025-091', 'APPROVED', spvId, 2, 'Contoh status EXPIRED untuk demo verifikasi kepatuhan audit');
        const arcSampleId = crypto_1.default.randomUUID();
        db.prepare(`INSERT INTO qc_samples (qc_samples_id, sample_name, product_id, product_name, batch_no, shift, volume_ml, test_type, sampled_by_id, sampled_at, status, security_level, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(arcSampleId, 'ARC-2024-PCT-001', pctId, 'Paracetamol 500 mg Tablet', 'B240901A', 'SHIFT_1', 25.0, 'RUTIN', budiId, '2024-09-12 08:15:00.000', 'ANALYZED', 1, 'Migrasi arsip format lama');
        db.prepare(`INSERT INTO lab_results (lab_results_id, qc_sample_id, sample_name, result_id, machine_id, analyst_user_id, analyst_name, analyzed_at, vial_no, injection_no, injection_volume, run_time_min, pdf_original_filename, pdf_storage_path, pdf_size_bytes, sha256_checksum, match_status, release_status, format_version, security_level, ingested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(crypto_1.default.randomUUID(), arcSampleId, 'ARC-2024-PCT-001', 'OLD-RES-8891', hplc1Id, sitiId, 'Siti Rahmawati, S.Si.', '2024-09-12 09:05:00.000', 'V-01', '1', 10.0, 12.5, 'ARC-2024-PCT-001.pdf', 'archive/ARC-2024-PCT-001.pdf', 0, 'a'.repeat(64), 'MATCHED', 'RELEASED', 'ARSIP_LAMA', 1, '2024-09-12 09:06:00.000');
        db.exec('COMMIT;');
    }
    catch (err) {
        db.exec('ROLLBACK;');
        throw err;
    }
}
if (require.main === module) {
    const reset = process.argv.includes('--reset');
    initializeSqliteDatabase(env_1.env.sqliteDbPath, reset);
    console.log(`SQLite DB initialized at ${env_1.env.sqliteDbPath} (reset=${reset})`);
}
