-- ============================================================================
-- Balatif Pharmaceutical Traceability & CSV System (BPOM Audit Ready)
-- Seed 001: Roles, Personal Demo Users, 3-Level Menus, Permissions,
--           Lab & Production Machines, Products, Initial Calibration & Archive
-- All Primary/Foreign Keys use UNIQUEIDENTIFIER (<tablename>_id)
-- Default password for all personal demo users: Balatif#2026
-- ============================================================================

SET NOCOUNT ON;
GO

-- 1. Seed Roles
IF NOT EXISTS (SELECT 1 FROM dbo.mst_roles WHERE role_code = 'OPERATOR_QC')
INSERT INTO dbo.mst_roles (role_code, role_name, description, default_security_level, default_approval_level)
VALUES
('OPERATOR_QC',       'Operator QC (Sampling)',      'Operator pengambil sampel QC hulu',           1, 0),
('OPERATOR_LAB',      'Analis Laboratorium QC',      'Analis instrumen lab & hasil uji PDF',       1, 0),
('OPERATOR_PRODUKSI', 'Operator Produksi',           'Operator mesin cetak, coating, FBD & batch', 1, 0),
('SUPERVISOR',        'Supervisor QC / Produksi',    'Reviewer & Approver Tingkat 1',              2, 1),
('PLANT_MANAGER',     'Plant Manager / QA Head',     'Final Approver Tingkat 2 & Inspeksi BPOM',   3, 2),
('ADMIN_IT',          'IT CSV Administrator',        'Pengelola user, mesin, menu & hak akses',    3, 0);
GO

-- 2. Seed Personal Users (Strictly Personal Accounts - NO Generic Administrator)
DECLARE @rQC   UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'OPERATOR_QC');
DECLARE @rLab  UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'OPERATOR_LAB');
DECLARE @rProd UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'OPERATOR_PRODUKSI');
DECLARE @rSpv  UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'SUPERVISOR');
DECLARE @rMgr  UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'PLANT_MANAGER');
DECLARE @rIT   UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'ADMIN_IT');
DECLARE @pw NVARCHAR(255) = '$2a$10$DbD2UaNsTfonp5dkps8y..FPysEMwdCOVGkdd6FbG7mHGa2l5ci4q';

IF NOT EXISTS (SELECT 1 FROM dbo.mst_users WHERE username = 'ratna.mgr')
INSERT INTO dbo.mst_users (username, full_name, email, password_hash, role_id, department, job_title, security_level, approval_level, supervisor_id)
VALUES ('ratna.mgr', 'Dr. Ratna Puspita, Apt.', 'ratna.puspita@balatif.co.id', @pw, @rMgr, 'QA', 'Plant Manager', 3, 2, NULL);

DECLARE @mgrId UNIQUEIDENTIFIER = (SELECT mst_users_id FROM dbo.mst_users WHERE username = 'ratna.mgr');

IF NOT EXISTS (SELECT 1 FROM dbo.mst_users WHERE username = 'hendro.spv')
INSERT INTO dbo.mst_users (username, full_name, email, password_hash, role_id, department, job_title, security_level, approval_level, supervisor_id)
VALUES ('hendro.spv', 'Hendro Kusumo, S.Farm., Apt.', 'hendro.kusumo@balatif.co.id', @pw, @rSpv, 'QC', 'Supervisor QC & Validasi', 2, 1, @mgrId);

DECLARE @spvId UNIQUEIDENTIFIER = (SELECT mst_users_id FROM dbo.mst_users WHERE username = 'hendro.spv');

IF NOT EXISTS (SELECT 1 FROM dbo.mst_users WHERE username = 'budi.qc')
INSERT INTO dbo.mst_users (username, full_name, email, password_hash, role_id, department, job_title, security_level, approval_level, supervisor_id)
VALUES ('budi.qc', 'Budi Santoso', 'budi.santoso@balatif.co.id', @pw, @rQC, 'QC', 'Operator Sampling QC', 1, 0, @spvId);

IF NOT EXISTS (SELECT 1 FROM dbo.mst_users WHERE username = 'siti.lab')
INSERT INTO dbo.mst_users (username, full_name, email, password_hash, role_id, department, job_title, security_level, approval_level, supervisor_id)
VALUES ('siti.lab', 'Siti Rahmawati, S.Si.', 'siti.rahmawati@balatif.co.id', @pw, @rLab, 'LAB', 'Analis Laboratorium Instrumen', 1, 0, @spvId);

IF NOT EXISTS (SELECT 1 FROM dbo.mst_users WHERE username = 'andi.prod')
INSERT INTO dbo.mst_users (username, full_name, email, password_hash, role_id, department, job_title, security_level, approval_level, supervisor_id)
VALUES ('andi.prod', 'Andi Wijaya', 'andi.wijaya@balatif.co.id', @pw, @rProd, 'PRODUKSI', 'Operator Lini Tablet & Coating', 1, 0, @spvId);

IF NOT EXISTS (SELECT 1 FROM dbo.mst_users WHERE username = 'agus.it')
INSERT INTO dbo.mst_users (username, full_name, email, password_hash, role_id, department, job_title, security_level, approval_level, supervisor_id)
VALUES ('agus.it', 'Agus Prasetyo, S.Kom.', 'agus.prasetyo@balatif.co.id', @pw, @rIT, 'IT', 'CSV & Automation Engineer', 3, 0, @mgrId);
GO

-- 3. Seed 3-Level Dynamic Menu Hierarchy
IF NOT EXISTS (SELECT 1 FROM dbo.mst_menus WHERE menu_code = 'MASTER_DATA')
BEGIN
    INSERT INTO dbo.mst_menus (parent_id, menu_level, menu_code, menu_name, route_path, icon_name, sort_order) VALUES
    (NULL, 1, 'MASTER_DATA',      'Master Data',               '/master',     'Database',     10),
    (NULL, 1, 'LAB_QC',           'Laboratorium & QC',         '/lab-qc',     'FlaskConical', 20),
    (NULL, 1, 'PRODUKSI',         'Produksi & Mass Balance',   '/produksi',   'Factory',      30),
    (NULL, 1, 'AUDIT_COMPLIANCE', 'Audit & Compliance',        '/audit',      'ShieldCheck',  40);

    DECLARE @mMaster UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'MASTER_DATA');
    DECLARE @mLabQC  UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'LAB_QC');
    DECLARE @mProd   UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'PRODUKSI');
    DECLARE @mAudit  UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'AUDIT_COMPLIANCE');

    INSERT INTO dbo.mst_menus (parent_id, menu_level, menu_code, menu_name, route_path, icon_name, sort_order) VALUES
    (@mMaster, 2, 'MASTER_USERS',       'Master Pengguna',          '/master/users',       'Users',       11),
    (@mMaster, 2, 'MASTER_MACHINES',    'Master Mesin',             '/master/machines',    'Cpu',         12),
    (@mMaster, 2, 'MASTER_MENUS',       'Master Menu Web',          '/master/menus',       'Menu',        13),
    (@mMaster, 2, 'MASTER_PERMISSIONS', 'Hak Akses',                '/master/permissions', 'KeyRound',    14),
    (@mMaster, 2, 'MASTER_PRODUCTS',    'Resep & SOP Bobot Produk', '/master/products',    'PackageCheck',15);

    INSERT INTO dbo.mst_menus (parent_id, menu_level, menu_code, menu_name, route_path, icon_name, sort_order) VALUES
    (@mLabQC, 2, 'QC_ANDON',         'Andon Input Sampling QC',  '/lab-qc/andon',        'ClipboardList', 21),
    (@mLabQC, 2, 'LAB_RESULTS',      'Hasil Uji & Ingest PDF',   '/lab-qc/results',      'FileCheck2',    22),
    (@mLabQC, 2, 'LAB_CALIBRATIONS', 'Kalibrasi Instrumen Lab',  '/lab-qc/calibrations', 'Gauge',         23);

    INSERT INTO dbo.mst_menus (parent_id, menu_level, menu_code, menu_name, route_path, icon_name, sort_order) VALUES
    (@mProd, 2, 'PROD_MANUAL_LOGBOOK', 'Logbook Mesin Manual',         '/produksi/manual-logbook', 'Tablet',      31),
    (@mProd, 2, 'PROD_MASS_BALANCE',   'Kalkulasi & Mass Balance',     '/produksi/mass-balance',   'Scale',       32),
    (@mProd, 2, 'PROD_HMI_CROSSCHECK', 'Log HMI Cetak Tablet',         '/produksi/hmi-logs',       'Activity',    33);

    INSERT INTO dbo.mst_menus (parent_id, menu_level, menu_code, menu_name, route_path, icon_name, sort_order) VALUES
    (@mAudit, 2, 'BPOM_AUDIT_SEARCH', 'Pencarian Audit BPOM',   '/audit/bpom-search',  'SearchCheck', 41),
    (@mAudit, 2, 'SYS_AUDIT_TRAILS',  'Audit Trail Immutable',  '/audit/trails',       'History',     42);

    DECLARE @mUsers UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'MASTER_USERS');
    DECLARE @mMach  UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'MASTER_MACHINES');
    DECLARE @mAndon UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'QC_ANDON');
    DECLARE @mBpom  UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'BPOM_AUDIT_SEARCH');

    INSERT INTO dbo.mst_menus (parent_id, menu_level, menu_code, menu_name, route_path, icon_name, sort_order) VALUES
    (@mUsers, 3, 'MASTER_USERS_LIST',     'Daftar Akun Personal',          '/master/users/list',        'UserCheck',     111),
    (@mUsers, 3, 'MASTER_USERS_APPROVAL', 'Tingkatan Approval',            '/master/users/approvals',   'GitMerge',      112),
    (@mMach,  3, 'MASTER_MACHINES_LAB',   'Instrumen Laboratorium',        '/master/machines/lab',      'Microscope',    121),
    (@mMach,  3, 'MASTER_MACHINES_PROD',  'Mesin Lini Produksi',           '/master/machines/prod',     'Cog',           122),
    (@mAndon, 3, 'QC_ANDON_QUEUE',        'Antrean Sampel & Input QC',     '/lab-qc/andon/queue',       'ListChecks',    211),
    (@mAndon, 3, 'QC_ANDON_UNMATCHED',    'Peringatan Unmatched & Rekon',  '/lab-qc/andon/unmatched',   'AlertTriangle', 212),
    (@mBpom,  3, 'BPOM_AUDIT_ACTIVE',     'Format Baru (Aktif)',           '/audit/bpom-search/active', 'FileSpreadsheet',411),
    (@mBpom,  3, 'BPOM_AUDIT_ARCHIVE',    'Database Arsip Lama',           '/audit/bpom-search/archive','Archive',       412);
END;
GO

-- 4. Seed Role Menu Permissions Matrix
IF NOT EXISTS (SELECT 1 FROM dbo.mst_role_menu_permissions)
BEGIN
    DECLARE @roleIT  UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'ADMIN_IT');
    DECLARE @roleMgr UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'PLANT_MANAGER');
    DECLARE @roleSpv UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'SUPERVISOR');
    DECLARE @roleQC  UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'OPERATOR_QC');
    DECLARE @roleLab UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'OPERATOR_LAB');
    DECLARE @rolePrd UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'OPERATOR_PRODUKSI');

    INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
    SELECT @roleIT, mst_menus_id, 1,
           CASE WHEN menu_code LIKE 'MASTER_%' THEN 1 ELSE 0 END,
           CASE WHEN menu_code LIKE 'MASTER_%' THEN 1 ELSE 0 END,
           CASE WHEN menu_code IN ('MASTER_USERS','MASTER_MACHINES','MASTER_MENUS','MASTER_PRODUCTS') THEN 1 ELSE 0 END,
           0, 1
    FROM dbo.mst_menus;

    INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
    SELECT @roleMgr, mst_menus_id, 1, 1, 1, 0, 1, 1 FROM dbo.mst_menus;

    INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
    SELECT @roleSpv, mst_menus_id, 1,
           CASE WHEN menu_code LIKE 'MASTER_%' THEN 0 ELSE 1 END,
           CASE WHEN menu_code LIKE 'MASTER_%' THEN 0 ELSE 1 END,
           0,
           CASE WHEN menu_code IN ('QC_ANDON','QC_ANDON_UNMATCHED','LAB_CALIBRATIONS','PROD_MASS_BALANCE') THEN 1 ELSE 0 END,
           1
    FROM dbo.mst_menus;

    INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
    SELECT @roleQC, mst_menus_id, 1,
           CASE WHEN menu_code IN ('QC_ANDON','QC_ANDON_QUEUE') THEN 1 ELSE 0 END,
           0, 0, 0, 0
    FROM dbo.mst_menus
    WHERE menu_code IN ('LAB_QC','QC_ANDON','QC_ANDON_QUEUE','LAB_RESULTS');

    INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
    SELECT @roleLab, mst_menus_id, 1,
           CASE WHEN menu_code IN ('LAB_RESULTS','LAB_CALIBRATIONS') THEN 1 ELSE 0 END,
           0, 0, 0, 0
    FROM dbo.mst_menus
    WHERE menu_code IN ('LAB_QC','QC_ANDON','QC_ANDON_QUEUE','LAB_RESULTS','LAB_CALIBRATIONS');

    INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
    SELECT @rolePrd, mst_menus_id, 1,
           CASE WHEN menu_code IN ('PROD_MANUAL_LOGBOOK','PROD_MASS_BALANCE') THEN 1 ELSE 0 END,
           CASE WHEN menu_code IN ('PROD_MANUAL_LOGBOOK') THEN 1 ELSE 0 END,
           0, 0, 0
    FROM dbo.mst_menus
    WHERE menu_code IN ('PRODUKSI','PROD_MANUAL_LOGBOOK','PROD_MASS_BALANCE','PROD_HMI_CROSSCHECK');
END;
GO

-- 5. Seed Master Machines (Lab Instruments & Production Lines)
DECLARE @sitiId UNIQUEIDENTIFIER = (SELECT mst_users_id FROM dbo.mst_users WHERE username = 'siti.lab');
DECLARE @andiId UNIQUEIDENTIFIER = (SELECT mst_users_id FROM dbo.mst_users WHERE username = 'andi.prod');

IF NOT EXISTS (SELECT 1 FROM dbo.mst_machines WHERE machine_code = 'HPLC-01')
INSERT INTO dbo.mst_machines (machine_code, machine_name, area, machine_category, control_mode, brand_model, generation_tag, pic_user_id, watch_folder_path, hmi_connection_config)
VALUES
('HPLC-01',     'HPLC Unit 1 (Waters Legacy)',      'LAB',      'HPLC',           'PROPRIETARY_PC', 'Waters e2695 Separations Module',  'TUA',      @sitiId, 'C:\LabExports\HPLC-01\Reports', NULL),
('HPLC-02',     'HPLC Unit 2 (Shimadzu)',           'LAB',      'HPLC',           'PROPRIETARY_PC', 'Shimadzu Prominence LC-20AD',      'MENENGAH', @sitiId, 'C:\LabExports\HPLC-02\Reports', NULL),
('HPLC-03',     'HPLC Unit 3 (Waters Alliance)',    'LAB',      'HPLC',           'PROPRIETARY_PC', 'Waters Alliance e2695 PDA',        'MENENGAH', @sitiId, 'C:\LabExports\HPLC-03\Reports', NULL),
('HPLC-04',     'HPLC Unit 4 (Agilent)',            'LAB',      'HPLC',           'PROPRIETARY_PC', 'Agilent 1260 Infinity II',         'BARU',     @sitiId, 'C:\LabExports\HPLC-04\Reports', NULL),
('HPLC-05',     'HPLC Unit 5 (Ekspansi)',           'LAB',      'HPLC',           'PROPRIETARY_PC', 'Agilent 1260 Infinity II Prime',   'BARU',     @sitiId, 'C:\LabExports\HPLC-05\Reports', NULL),
('POL-01',      'Polarimeter Digital',              'LAB',      'POLARIMETER',    'PROPRIETARY_PC', 'Rudolph Autopol IV',               'MENENGAH', @sitiId, 'C:\LabExports\POL-01\Reports',  NULL),
('UV-01',       'Spektrofotometer UV-Vis',          'LAB',      'SPEKTRO',        'PROPRIETARY_PC', 'Shimadzu UV-1900i',                'BARU',     @sitiId, 'C:\LabExports\UV-01\Reports',   NULL),
('TIT-01',      'Auto Titrator Potensiometrik',     'LAB',      'TITRASI',        'PROPRIETARY_PC', 'Metrohm 916 Ti-Touch',             'MENENGAH', @sitiId, 'C:\LabExports\TIT-01\Reports',  NULL),
('FTIR-01',     'FTIR Spectrometer',                'LAB',      'FTIR',           'PROPRIETARY_PC', 'PerkinElmer Spectrum Two',         'BARU',     @sitiId, 'C:\LabExports\FTIR-01\Reports', NULL),
('TBL-HMI-01',  'Mesin Cetak Tablet HMI 1',         'PRODUKSI', 'TABLET_PRESS',   'HMI',            'Fette 1200i Rotary Press',         'BARU',     @andiId, NULL, '{"protocol":"MODBUS_TCP","host":"192.168.20.11","port":502}'),
('TBL-HMI-02',  'Mesin Cetak Tablet HMI 2',         'PRODUKSI', 'TABLET_PRESS',   'HMI',            'Korsch XL 100 HMI',                'MENENGAH', @andiId, NULL, '{"protocol":"OPC_UA","endpoint":"opc.tcp://192.168.20.12:4840"}'),
('GRAN-HMI-01', 'Mesin Granulasi High-Shear HMI',   'PRODUKSI', 'GRANULATOR',     'HMI',            'Diosna P/VAC 100 HMI',             'BARU',     @andiId, NULL, '{"protocol":"CSV_EXPORT","folder":"C:\\HMIExports\\GRAN-HMI-01"}'),
('COAT-MAN-01', 'Coating Film (Kenop RPM Manual)',  'PRODUKSI', 'COATING',        'MANUAL',         'Glatt Coater Manual Series',       'TUA',      @andiId, NULL, NULL),
('FBD-MAN-01',  'Fluid Bed Dryer (FBD) Manual',     'PRODUKSI', 'FBD',            'MANUAL',         'Aeromatic FBD-60 Manual',          'TUA',      @andiId, NULL, NULL),
('MIX-MAN-01',  'Pencampuran Kering/Basah/Sirup',   'PRODUKSI', 'MIXER',          'MANUAL',         'Supermixer & Planetary Mix',       'TUA',      @andiId, NULL, NULL),
('TBL-MAN-01',  'Mesin Cetak Tablet Non-HMI',       'PRODUKSI', 'TABLET_PRESS',   'MANUAL',         'Cadmach CMB4 Manual',              'TUA',      @andiId, NULL, NULL);
GO

-- 6. Seed Master Products (SOP & Bobot Standar)
IF NOT EXISTS (SELECT 1 FROM dbo.mst_products WHERE product_code = 'PRD-PCT500')
INSERT INTO dbo.mst_products (product_code, product_name, dosage_form, std_tablet_weight_mg, deviation_tolerance_pct, punch_die_spec, sop_reference)
VALUES
('PRD-PCT500', 'Paracetamol 500 mg Tablet',        'TABLET', 500.00, 0.10, 'Punch & Die Round Flat 12.0 mm (B-Tool)',  'SOP-PRD-001 Rev.04'),
('PRD-AMX500', 'Amoxicillin 500 mg Kaplet Salut',  'KAPLET', 650.00, 0.15, 'Punch & Die Oblong 18.5 x 8.0 mm',         'SOP-PRD-008 Rev.02'),
('PRD-CTM004', 'Chlorpheniramine Maleate 4 mg',    'TABLET', 150.00, 0.10, 'Punch & Die Round Concave 7.0 mm',         'SOP-PRD-012 Rev.03');
GO

-- 7. Seed Initial Lab Calibrations
DECLARE @hplc3Id   UNIQUEIDENTIFIER = (SELECT mst_machines_id FROM dbo.mst_machines WHERE machine_code = 'HPLC-03');
DECLARE @hplc1Id   UNIQUEIDENTIFIER = (SELECT mst_machines_id FROM dbo.mst_machines WHERE machine_code = 'HPLC-01');
DECLARE @spvUserId UNIQUEIDENTIFIER = (SELECT mst_users_id FROM dbo.mst_users WHERE username = 'hendro.spv');

IF NOT EXISTS (SELECT 1 FROM dbo.lab_calibrations)
INSERT INTO dbo.lab_calibrations (machine_id, qualification_type, last_qualification_date, next_qualification_date, engineer_name, vendor_name, certificate_no, approval_status, submitted_by_id, security_level, notes)
VALUES
(@hplc3Id, 'IQ/OQ/PQ',          '2026-06-15', '2027-06-15', 'Ir. Dimas Nugroho', 'PT Waters Nusantara', 'CAL-WTR-2026-003', 'APPROVED', @spvUserId, 2, 'Kualifikasi berkala tahunan lulus semua parameter RSD < 1.0%'),
(@hplc1Id, 'KALIBRASI_BERKALA', '2025-11-01', '2026-11-01', 'Ir. Rudi Hartono',  'PT Mitra Kalibrasi',  'CAL-WTR-2025-091', 'APPROVED', @spvUserId, 2, 'Contoh status EXPIRED untuk demo verifikasi kepatuhan audit');
GO

-- 8. Seed 1 Archive (ARSIP_LAMA) Sample & Lab Result for Historical Filter Demo
DECLARE @pctId        UNIQUEIDENTIFIER = (SELECT mst_products_id FROM dbo.mst_products WHERE product_code = 'PRD-PCT500');
DECLARE @budiId       UNIQUEIDENTIFIER = (SELECT mst_users_id FROM dbo.mst_users WHERE username = 'budi.qc');
DECLARE @sitiUserId   UNIQUEIDENTIFIER = (SELECT mst_users_id FROM dbo.mst_users WHERE username = 'siti.lab');
DECLARE @hplc1Machine UNIQUEIDENTIFIER = (SELECT mst_machines_id FROM dbo.mst_machines WHERE machine_code = 'HPLC-01');

IF NOT EXISTS (SELECT 1 FROM dbo.qc_samples WHERE sample_name = 'ARC-2024-PCT-001')
BEGIN
    DECLARE @arcSampleId UNIQUEIDENTIFIER = NEWID();
    INSERT INTO dbo.qc_samples (qc_samples_id, sample_name, product_id, product_name, batch_no, shift, volume_ml, test_type, sampled_by_id, sampled_at, status, security_level, notes)
    VALUES (@arcSampleId, 'ARC-2024-PCT-001', @pctId, 'Paracetamol 500 mg Tablet', 'B240901A', 'SHIFT_1', 25.00, 'RUTIN', @budiId, '2024-09-12 08:15:00.000', 'ANALYZED', 1, 'Migrasi arsip format lama');

    INSERT INTO dbo.lab_results (qc_sample_id, sample_name, result_id, machine_id, analyst_user_id, analyst_name, analyzed_at, vial_no, injection_no, injection_volume, run_time_min, pdf_original_filename, pdf_storage_path, pdf_size_bytes, sha256_checksum, match_status, format_version, security_level, ingested_at)
    VALUES (@arcSampleId, 'ARC-2024-PCT-001', 'OLD-RES-8891', @hplc1Machine, @sitiUserId, 'Siti Rahmawati, S.Si.', '2024-09-12 09:05:00.000', 'V-01', '1', 10.000, 12.50, 'ARC-2024-PCT-001.pdf', 'archive/ARC-2024-PCT-001.pdf', 0, REPLICATE('a', 64), 'MATCHED', 'ARSIP_LAMA', 1, '2024-09-12 09:06:00.000');
END;
GO
