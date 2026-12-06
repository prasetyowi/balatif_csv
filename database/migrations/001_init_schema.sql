-- ============================================================================
-- Balatif Pharmaceutical Traceability & CSV System (BPOM Audit Ready)
-- Migration 001: Initial Microsoft SQL Server Schema (UNIQUEIDENTIFIER PKs)
-- Standards: ALCOA+, 21 CFR Part 11 / BPOM CPOB CSV, +07:00 WIB
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Master Roles
IF OBJECT_ID('dbo.mst_roles', 'U') IS NULL
CREATE TABLE dbo.mst_roles (
    mst_roles_id            UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_mst_roles PRIMARY KEY DEFAULT NEWID(),
    role_code               NVARCHAR(50) NOT NULL UNIQUE,
    role_name               NVARCHAR(100) NOT NULL,
    description             NVARCHAR(255) NULL,
    default_security_level  TINYINT NOT NULL CHECK (default_security_level IN (1, 2, 3)),
    default_approval_level  TINYINT NOT NULL DEFAULT 0 CHECK (default_approval_level IN (0, 1, 2)),
    is_active               BIT NOT NULL DEFAULT 1,
    created_at              DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    updated_at              DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

-- 2. Master Users (Personal Accounts Only - No Generic Accounts)
IF OBJECT_ID('dbo.mst_users', 'U') IS NULL
CREATE TABLE dbo.mst_users (
    mst_users_id    UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_mst_users PRIMARY KEY DEFAULT NEWID(),
    username        NVARCHAR(80) NOT NULL UNIQUE,
    full_name       NVARCHAR(150) NOT NULL,
    email           NVARCHAR(150) NOT NULL UNIQUE,
    password_hash   NVARCHAR(255) NOT NULL,
    role_id         UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_roles(mst_roles_id),
    department      NVARCHAR(30) NOT NULL CHECK (department IN ('QC', 'LAB', 'PRODUKSI', 'QA', 'IT')),
    job_title       NVARCHAR(100) NOT NULL,
    security_level  TINYINT NOT NULL CHECK (security_level IN (1, 2, 3)),
    approval_level  TINYINT NOT NULL DEFAULT 0 CHECK (approval_level IN (0, 1, 2)),
    supervisor_id   UNIQUEIDENTIFIER NULL FOREIGN KEY REFERENCES dbo.mst_users(mst_users_id),
    is_active       BIT NOT NULL DEFAULT 1,
    last_login_at   DATETIME2(3) NULL,
    created_at      DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    updated_at      DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT CK_mst_users_no_generic CHECK (LOWER(username) NOT IN ('admin', 'administrator', 'root', 'superuser', 'shared', 'generic'))
);
GO

-- 3. Master Menus (3-Level Dynamic Hierarchy)
IF OBJECT_ID('dbo.mst_menus', 'U') IS NULL
CREATE TABLE dbo.mst_menus (
    mst_menus_id    UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_mst_menus PRIMARY KEY DEFAULT NEWID(),
    parent_id       UNIQUEIDENTIFIER NULL FOREIGN KEY REFERENCES dbo.mst_menus(mst_menus_id),
    menu_level      TINYINT NOT NULL CHECK (menu_level IN (1, 2, 3)),
    menu_code       NVARCHAR(80) NOT NULL UNIQUE,
    menu_name       NVARCHAR(120) NOT NULL,
    route_path      NVARCHAR(200) NOT NULL,
    icon_name       NVARCHAR(60) NULL,
    sort_order      INT NOT NULL DEFAULT 0,
    is_active       BIT NOT NULL DEFAULT 1,
    created_at      DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    updated_at      DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

-- 4. Role Menu Permissions (Granular 6-Action Matrix)
IF OBJECT_ID('dbo.mst_role_menu_permissions', 'U') IS NULL
CREATE TABLE dbo.mst_role_menu_permissions (
    mst_role_menu_permissions_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_mst_role_menu_permissions PRIMARY KEY DEFAULT NEWID(),
    role_id         UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_roles(mst_roles_id) ON DELETE CASCADE,
    menu_id         UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_menus(mst_menus_id) ON DELETE CASCADE,
    can_view        BIT NOT NULL DEFAULT 0,
    can_create      BIT NOT NULL DEFAULT 0,
    can_edit        BIT NOT NULL DEFAULT 0,
    can_delete      BIT NOT NULL DEFAULT 0,
    can_approve     BIT NOT NULL DEFAULT 0,
    can_export      BIT NOT NULL DEFAULT 0,
    updated_at      DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT UQ_role_menu UNIQUE (role_id, menu_id)
);
GO

-- 4b. Optional Per-User Menu Permission Overrides
IF OBJECT_ID('dbo.mst_user_menu_overrides', 'U') IS NULL
CREATE TABLE dbo.mst_user_menu_overrides (
    mst_user_menu_overrides_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_mst_user_menu_overrides PRIMARY KEY DEFAULT NEWID(),
    user_id         UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_users(mst_users_id) ON DELETE CASCADE,
    menu_id         UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_menus(mst_menus_id) ON DELETE CASCADE,
    can_view        BIT NULL,
    can_create      BIT NULL,
    can_edit        BIT NULL,
    can_delete      BIT NULL,
    can_approve     BIT NULL,
    can_export      BIT NULL,
    updated_at      DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT UQ_user_menu UNIQUE (user_id, menu_id)
);
GO

-- 5. Master Machines (Lab Instruments & Production Machinery)
IF OBJECT_ID('dbo.mst_machines', 'U') IS NULL
CREATE TABLE dbo.mst_machines (
    mst_machines_id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_mst_machines PRIMARY KEY DEFAULT NEWID(),
    machine_code            NVARCHAR(50) NOT NULL UNIQUE,
    machine_name            NVARCHAR(150) NOT NULL,
    area                    NVARCHAR(20) NOT NULL CHECK (area IN ('LAB', 'PRODUKSI')),
    machine_category        NVARCHAR(60) NOT NULL,
    control_mode            NVARCHAR(30) NOT NULL CHECK (control_mode IN ('PROPRIETARY_PC', 'HMI', 'MANUAL')),
    brand_model             NVARCHAR(150) NOT NULL,
    generation_tag          NVARCHAR(20) NOT NULL CHECK (generation_tag IN ('TUA', 'MENENGAH', 'BARU')),
    pic_user_id             UNIQUEIDENTIFIER NULL FOREIGN KEY REFERENCES dbo.mst_users(mst_users_id),
    watch_folder_path       NVARCHAR(500) NULL,
    hmi_connection_config   NVARCHAR(MAX) NULL,
    is_active               BIT NOT NULL DEFAULT 1,
    created_at              DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    updated_at              DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

-- 6. Master Products (SOP & Standard Tablet Weights)
IF OBJECT_ID('dbo.mst_products', 'U') IS NULL
CREATE TABLE dbo.mst_products (
    mst_products_id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_mst_products PRIMARY KEY DEFAULT NEWID(),
    product_code            NVARCHAR(50) NOT NULL UNIQUE,
    product_name            NVARCHAR(180) NOT NULL,
    dosage_form             NVARCHAR(60) NOT NULL DEFAULT 'TABLET',
    std_tablet_weight_mg    DECIMAL(18,2) NOT NULL CHECK (std_tablet_weight_mg > 0),
    deviation_tolerance_pct DECIMAL(18,2) NOT NULL DEFAULT 0.10,
    punch_die_spec          NVARCHAR(150) NULL,
    sop_reference           NVARCHAR(100) NULL,
    is_active               BIT NOT NULL DEFAULT 1,
    created_at              DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    updated_at              DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

-- 7. QC Samples (Andon Input Sampling QC - Upstream Buffer)
IF OBJECT_ID('dbo.qc_samples', 'U') IS NULL
CREATE TABLE dbo.qc_samples (
    qc_samples_id   UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_qc_samples PRIMARY KEY DEFAULT NEWID(),
    sample_name     NVARCHAR(120) NOT NULL UNIQUE,
    product_id      UNIQUEIDENTIFIER NULL FOREIGN KEY REFERENCES dbo.mst_products(mst_products_id),
    product_name    NVARCHAR(180) NOT NULL,
    batch_no        NVARCHAR(80) NOT NULL,
    shift           NVARCHAR(20) NOT NULL CHECK (shift IN ('SHIFT_1', 'SHIFT_2', 'SHIFT_3')),
    volume_ml       DECIMAL(18,2) NOT NULL CHECK (volume_ml >= 0),
    test_type       NVARCHAR(20) NOT NULL CHECK (test_type IN ('RUTIN', 'STABILITAS', 'RETAIN')),
    sampled_by_id   UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_users(mst_users_id),
    sampled_at      DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    status          NVARCHAR(30) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'ANALYZED', 'RECONCILED')),
    security_level  TINYINT NOT NULL DEFAULT 1,
    notes           NVARCHAR(500) NULL,
    created_at      DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

CREATE INDEX IX_qc_samples_batch ON dbo.qc_samples(batch_no);
CREATE INDEX IX_qc_samples_status_sampled ON dbo.qc_samples(status, sampled_at DESC);
GO

-- 8. Lab Results (Ingested PDF Reports + SHA-256 + Metadata)
IF OBJECT_ID('dbo.lab_results', 'U') IS NULL
CREATE TABLE dbo.lab_results (
    lab_results_id          UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_lab_results PRIMARY KEY DEFAULT NEWID(),
    qc_sample_id            UNIQUEIDENTIFIER NULL FOREIGN KEY REFERENCES dbo.qc_samples(qc_samples_id),
    sample_name             NVARCHAR(120) NOT NULL,
    result_id               NVARCHAR(120) NULL,
    machine_id              UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_machines(mst_machines_id),
    analyst_user_id         UNIQUEIDENTIFIER NULL FOREIGN KEY REFERENCES dbo.mst_users(mst_users_id),
    analyst_name            NVARCHAR(150) NOT NULL,
    analyzed_at             DATETIME2(3) NOT NULL,
    vial_no                 NVARCHAR(60) NULL,
    injection_no            NVARCHAR(60) NULL,
    injection_volume        DECIMAL(18,3) NULL,
    run_time_min            DECIMAL(18,2) NULL,
    pdf_original_filename   NVARCHAR(255) NOT NULL,
    pdf_storage_path        NVARCHAR(500) NOT NULL,
    pdf_size_bytes          BIGINT NOT NULL DEFAULT 0,
    sha256_checksum         CHAR(64) NOT NULL,
    match_status            NVARCHAR(30) NOT NULL CHECK (match_status IN ('MATCHED', 'UNMATCHED', 'RECONCILED')),
    format_version          NVARCHAR(30) NOT NULL DEFAULT 'FORMAT_BARU' CHECK (format_version IN ('FORMAT_BARU', 'ARSIP_LAMA')),
    raw_metadata_json       NVARCHAR(MAX) NULL,
    reconciled_by_id        UNIQUEIDENTIFIER NULL FOREIGN KEY REFERENCES dbo.mst_users(mst_users_id),
    reconciled_at           DATETIME2(3) NULL,
    reconcile_reason        NVARCHAR(500) NULL,
    security_level          TINYINT NOT NULL DEFAULT 1,
    ingested_at             DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

CREATE INDEX IX_lab_results_sample_name ON dbo.lab_results(sample_name);
CREATE INDEX IX_lab_results_match_status ON dbo.lab_results(match_status, analyzed_at DESC);
CREATE INDEX IX_lab_results_sha256 ON dbo.lab_results(sha256_checksum);
GO

-- 9. Lab Calibrations & Instrument Qualifications
IF OBJECT_ID('dbo.lab_calibrations', 'U') IS NULL
CREATE TABLE dbo.lab_calibrations (
    lab_calibrations_id     UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_lab_calibrations PRIMARY KEY DEFAULT NEWID(),
    machine_id              UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_machines(mst_machines_id),
    qualification_type      NVARCHAR(60) NOT NULL CHECK (qualification_type IN ('IQ', 'OQ', 'PQ', 'IQ/OQ/PQ', 'KALIBRASI_BERKALA')),
    last_qualification_date DATE NOT NULL,
    next_qualification_date DATE NOT NULL,
    engineer_name           NVARCHAR(150) NOT NULL,
    vendor_name             NVARCHAR(150) NOT NULL,
    certificate_no          NVARCHAR(120) NOT NULL,
    certificate_file_path   NVARCHAR(500) NULL,
    certificate_sha256      CHAR(64) NULL,
    approval_status         NVARCHAR(30) NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (approval_status IN ('PENDING_REVIEW', 'PENDING_FINAL', 'APPROVED', 'REJECTED')),
    submitted_by_id         UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_users(mst_users_id),
    security_level          TINYINT NOT NULL DEFAULT 2,
    notes                   NVARCHAR(500) NULL,
    created_at              DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    updated_at              DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

-- 10. Production Batches & Mass Balance (Zero Unaccounted Variance)
IF OBJECT_ID('dbo.prod_batches', 'U') IS NULL
CREATE TABLE dbo.prod_batches (
    prod_batches_id         UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_prod_batches PRIMARY KEY DEFAULT NEWID(),
    batch_no                NVARCHAR(80) NOT NULL,
    product_id              UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_products(mst_products_id),
    machine_id              UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_machines(mst_machines_id),
    shift                   NVARCHAR(20) NOT NULL DEFAULT 'SHIFT_1' CHECK (shift IN ('SHIFT_1', 'SHIFT_2', 'SHIFT_3')),
    operator_id             UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_users(mst_users_id),
    raw_material_kg         DECIMAL(18,3) NOT NULL DEFAULT 0,
    target_tablets          DECIMAL(18,2) NOT NULL DEFAULT 0,
    good_tablets            DECIMAL(18,2) NOT NULL DEFAULT 0,
    reject_weight_g         DECIMAL(18,3) NOT NULL DEFAULT 0,
    reject_tablets_calc     DECIMAL(18,2) NOT NULL DEFAULT 0,
    variance_tablets        DECIMAL(18,2) NOT NULL DEFAULT 0,
    inlet_temp_c            DECIMAL(18,2) NULL,
    outlet_temp_c           DECIMAL(18,2) NULL,
    rpm                     DECIMAL(18,2) NULL,
    manual_params_json      NVARCHAR(MAX) NULL,
    investigation_notes     NVARCHAR(1000) NULL,
    approval_status         NVARCHAR(40) NOT NULL DEFAULT 'BALANCED'
                            CHECK (approval_status IN ('BALANCED', 'ANOMALY_PENDING_APPROVAL', 'PENDING_FINAL_APPROVAL', 'APPROVED', 'REJECTED')),
    security_level          TINYINT NOT NULL DEFAULT 1,
    recorded_at             DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    updated_at              DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

CREATE INDEX IX_prod_batches_batch_no ON dbo.prod_batches(batch_no);
GO

-- 11. Production HMI Logs (3 Cross-Check Evidence Streams)
IF OBJECT_ID('dbo.prod_hmi_logs', 'U') IS NULL
CREATE TABLE dbo.prod_hmi_logs (
    prod_hmi_logs_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_prod_hmi_logs PRIMARY KEY DEFAULT NEWID(),
    machine_id       UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_machines(mst_machines_id),
    batch_no         NVARCHAR(80) NOT NULL,
    log_type         NVARCHAR(30) NOT NULL CHECK (log_type IN ('COUNTER', 'ALARM_HISTORY', 'AUDIT_CONTROL')),
    event_code       NVARCHAR(80) NULL,
    description      NVARCHAR(500) NOT NULL,
    counter_value    DECIMAL(18,2) NULL,
    production_rate  DECIMAL(18,2) NULL,
    raw_payload_json NVARCHAR(MAX) NULL,
    event_time       DATETIME2(3) NOT NULL,
    synced_at        DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

CREATE INDEX IX_prod_hmi_logs_machine_batch ON dbo.prod_hmi_logs(machine_id, batch_no, log_type);
GO

-- 12. Generic Multi-Level Approvals
IF OBJECT_ID('dbo.trx_approvals', 'U') IS NULL
CREATE TABLE dbo.trx_approvals (
    trx_approvals_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_trx_approvals PRIMARY KEY DEFAULT NEWID(),
    entity_type      NVARCHAR(60) NOT NULL,
    entity_id        UNIQUEIDENTIFIER NOT NULL,
    approval_level   TINYINT NOT NULL CHECK (approval_level IN (1, 2)),
    approver_id      UNIQUEIDENTIFIER NOT NULL FOREIGN KEY REFERENCES dbo.mst_users(mst_users_id),
    status           NVARCHAR(20) NOT NULL CHECK (status IN ('APPROVED', 'REJECTED')),
    comment          NVARCHAR(1000) NOT NULL,
    decided_at       DATETIME2(3) NOT NULL DEFAULT SYSDATETIME()
);
GO

CREATE INDEX IX_trx_approvals_entity ON dbo.trx_approvals(entity_type, entity_id);
GO

-- 13. Immutable System Audit Trail (ALCOA+ Mandatory)
IF OBJECT_ID('dbo.sys_audit_trails', 'U') IS NULL
CREATE TABLE dbo.sys_audit_trails (
    sys_audit_trails_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_sys_audit_trails PRIMARY KEY DEFAULT NEWID(),
    event_time          DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    actor_user_id       UNIQUEIDENTIFIER NULL,
    actor_username      NVARCHAR(80) NOT NULL,
    actor_role          NVARCHAR(60) NOT NULL,
    ip_address          NVARCHAR(64) NOT NULL,
    module_name         NVARCHAR(60) NOT NULL,
    action_type         NVARCHAR(40) NOT NULL CHECK (action_type IN (
                            'LOGIN', 'LOGOUT', 'LOGIN_FAILED',
                            'CREATE', 'UPDATE', 'DELETE',
                            'APPROVE', 'REJECT',
                            'INGEST_PDF', 'RECONCILE', 'HMI_SYNC', 'EXPORT'
                        )),
    entity_type         NVARCHAR(60) NOT NULL,
    entity_id           NVARCHAR(500) NULL,
    old_values_json     NVARCHAR(MAX) NULL,
    new_values_json     NVARCHAR(MAX) NULL,
    notes               NVARCHAR(1000) NULL
);
GO

CREATE INDEX IX_audit_trails_event_time ON dbo.sys_audit_trails(event_time DESC);
CREATE INDEX IX_audit_trails_module_actor ON dbo.sys_audit_trails(module_name, actor_username);
GO

-- Immutability Trigger on sys_audit_trails (Prevent UPDATE or DELETE even at DB level)
IF OBJECT_ID('dbo.TR_sys_audit_trails_immutable', 'TR') IS NOT NULL
    DROP TRIGGER dbo.TR_sys_audit_trails_immutable;
GO

CREATE TRIGGER dbo.TR_sys_audit_trails_immutable
ON dbo.sys_audit_trails
INSTEAD OF UPDATE, DELETE
AS
BEGIN
    SET NOCOUNT ON;
    RAISERROR('CSV ALCOA+ VIOLATION: sys_audit_trails is strictly immutable. UPDATE and DELETE operations are prohibited.', 16, 1);
    ROLLBACK TRANSACTION;
END;
GO
