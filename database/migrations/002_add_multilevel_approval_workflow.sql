-- ============================================================================
-- Balatif Pharmaceutical Traceability & CSV System (BPOM Audit Ready)
-- Migration 002: Incremental Multi-Level Approval Workflow (Idempotent)
-- Preserves 001_init_schema.sql and all existing records.
-- Note: Uses UNIQUEIDENTIFIER matching <tablename>_id PKs in 001_init_schema.sql
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Extend lab_results for 2-tier release workflow & UNMATCHED rematch requests
IF COL_LENGTH('dbo.lab_results', 'release_status') IS NULL
    ALTER TABLE dbo.lab_results ADD release_status NVARCHAR(30) NOT NULL CONSTRAINT DF_lab_results_release_status DEFAULT 'PENDING_SPV';
GO

IF COL_LENGTH('dbo.lab_results', 'requested_sample_name') IS NULL
    ALTER TABLE dbo.lab_results ADD requested_sample_name NVARCHAR(120) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'requested_qc_sample_id') IS NULL
    ALTER TABLE dbo.lab_results ADD requested_qc_sample_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'rematch_reason') IS NULL
    ALTER TABLE dbo.lab_results ADD rematch_reason NVARCHAR(500) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'rematch_requested_by_id') IS NULL
    ALTER TABLE dbo.lab_results ADD rematch_requested_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'rematch_requested_at') IS NULL
    ALTER TABLE dbo.lab_results ADD rematch_requested_at DATETIME2(3) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'reviewed_by_id') IS NULL
    ALTER TABLE dbo.lab_results ADD reviewed_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'reviewed_at') IS NULL
    ALTER TABLE dbo.lab_results ADD reviewed_at DATETIME2(3) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'released_by_id') IS NULL
    ALTER TABLE dbo.lab_results ADD released_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'released_at') IS NULL
    ALTER TABLE dbo.lab_results ADD released_at DATETIME2(3) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'rejection_note') IS NULL
    ALTER TABLE dbo.lab_results ADD rejection_note NVARCHAR(1000) NULL;
GO

-- Existing ARSIP_LAMA records should be marked RELEASED so archive audit remains compliant
UPDATE dbo.lab_results
SET release_status = 'RELEASED'
WHERE format_version = 'ARSIP_LAMA' AND release_status = 'PENDING_SPV';
GO

-- 2. Extend mst_products for 2-tier SOP/weight change approval
IF COL_LENGTH('dbo.mst_products', 'approval_status') IS NULL
    ALTER TABLE dbo.mst_products ADD approval_status NVARCHAR(30) NOT NULL CONSTRAINT DF_mst_products_approval_status DEFAULT 'APPROVED';
GO

IF COL_LENGTH('dbo.mst_products', 'submitted_by_id') IS NULL
    ALTER TABLE dbo.mst_products ADD submitted_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.mst_products', 'reviewed_by_id') IS NULL
    ALTER TABLE dbo.mst_products ADD reviewed_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.mst_products', 'reviewed_at') IS NULL
    ALTER TABLE dbo.mst_products ADD reviewed_at DATETIME2(3) NULL;
GO

IF COL_LENGTH('dbo.mst_products', 'approved_by_id') IS NULL
    ALTER TABLE dbo.mst_products ADD approved_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.mst_products', 'approved_at') IS NULL
    ALTER TABLE dbo.mst_products ADD approved_at DATETIME2(3) NULL;
GO

IF COL_LENGTH('dbo.mst_products', 'rejection_note') IS NULL
    ALTER TABLE dbo.mst_products ADD rejection_note NVARCHAR(1000) NULL;
GO

-- 3. Extend prod_batches with investigation_note, linked_hmi_alarm_id, submitted_by_id & unified status check
IF COL_LENGTH('dbo.prod_batches', 'investigation_note') IS NULL
    ALTER TABLE dbo.prod_batches ADD investigation_note NVARCHAR(MAX) NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'linked_hmi_alarm_id') IS NULL
    ALTER TABLE dbo.prod_batches ADD linked_hmi_alarm_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'submitted_by_id') IS NULL
    ALTER TABLE dbo.prod_batches ADD submitted_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'reviewed_by_id') IS NULL
    ALTER TABLE dbo.prod_batches ADD reviewed_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'reviewed_at') IS NULL
    ALTER TABLE dbo.prod_batches ADD reviewed_at DATETIME2(3) NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'approved_by_id') IS NULL
    ALTER TABLE dbo.prod_batches ADD approved_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'approved_at') IS NULL
    ALTER TABLE dbo.prod_batches ADD approved_at DATETIME2(3) NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'rejection_note') IS NULL
    ALTER TABLE dbo.prod_batches ADD rejection_note NVARCHAR(1000) NULL;
GO

-- Drop existing check constraint on prod_batches.approval_status (if auto-named) and replace with unified state machine
DECLARE @pbCheckName NVARCHAR(200);
SELECT @pbCheckName = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.prod_batches') AND c.name = 'approval_status';

IF @pbCheckName IS NOT NULL
BEGIN
    EXEC('ALTER TABLE dbo.prod_batches DROP CONSTRAINT [' + @pbCheckName + ']');
END;
GO

IF OBJECT_ID('dbo.CK_prod_batches_approval_status_v2', 'C') IS NULL
    ALTER TABLE dbo.prod_batches ADD CONSTRAINT CK_prod_batches_approval_status_v2
    CHECK (approval_status IN (
        'BALANCED', 'PENDING_SPV', 'PENDING_PM',
        'ANOMALY_PENDING_APPROVAL', 'PENDING_FINAL_APPROVAL',
        'APPROVED', 'REJECTED'
    ));
GO

-- 4. Unify lab_calibrations approval_status constraint to also allow PENDING_SPV / PENDING_PM
DECLARE @lcCheckName NVARCHAR(200);
SELECT @lcCheckName = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.lab_calibrations') AND c.name = 'approval_status';

IF @lcCheckName IS NOT NULL
BEGIN
    EXEC('ALTER TABLE dbo.lab_calibrations DROP CONSTRAINT [' + @lcCheckName + ']');
END;
GO

IF OBJECT_ID('dbo.CK_lab_calibrations_approval_status_v2', 'C') IS NULL
    ALTER TABLE dbo.lab_calibrations ADD CONSTRAINT CK_lab_calibrations_approval_status_v2
    CHECK (approval_status IN ('PENDING_REVIEW', 'PENDING_FINAL', 'PENDING_SPV', 'PENDING_PM', 'APPROVED', 'REJECTED'));
GO

-- 5. Extend trx_approvals for multi-step state machine & inbox
IF COL_LENGTH('dbo.trx_approvals', 'step_order') IS NULL
    ALTER TABLE dbo.trx_approvals ADD step_order INT NOT NULL CONSTRAINT DF_trx_approvals_step_order DEFAULT 1;
GO

IF COL_LENGTH('dbo.trx_approvals', 'required_approval_level') IS NULL
    ALTER TABLE dbo.trx_approvals ADD required_approval_level INT NOT NULL CONSTRAINT DF_trx_approvals_req_level DEFAULT 1;
GO

IF COL_LENGTH('dbo.trx_approvals', 'submitted_by_id') IS NULL
    ALTER TABLE dbo.trx_approvals ADD submitted_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.trx_approvals', 'decision_note') IS NULL
    ALTER TABLE dbo.trx_approvals ADD decision_note NVARCHAR(MAX) NULL;
GO

IF COL_LENGTH('dbo.trx_approvals', 'created_at') IS NULL
    ALTER TABLE dbo.trx_approvals ADD created_at DATETIME2(3) NOT NULL CONSTRAINT DF_trx_approvals_created_at DEFAULT SYSDATETIME();
GO

-- Allow approver_id and decided_at to be NULL while status = 'PENDING', and allow status = 'PENDING'
ALTER TABLE dbo.trx_approvals ALTER COLUMN approver_id UNIQUEIDENTIFIER NULL;
ALTER TABLE dbo.trx_approvals ALTER COLUMN comment NVARCHAR(1000) NULL;
ALTER TABLE dbo.trx_approvals ALTER COLUMN decided_at DATETIME2(3) NULL;
GO

DECLARE @taStatusCheck NVARCHAR(200);
SELECT @taStatusCheck = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.trx_approvals') AND c.name = 'status';

IF @taStatusCheck IS NOT NULL
BEGIN
    EXEC('ALTER TABLE dbo.trx_approvals DROP CONSTRAINT [' + @taStatusCheck + ']');
END;
GO

IF OBJECT_ID('dbo.CK_trx_approvals_status_v2', 'C') IS NULL
    ALTER TABLE dbo.trx_approvals ADD CONSTRAINT CK_trx_approvals_status_v2
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED'));
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_trx_approvals_entity_status' AND object_id = OBJECT_ID('dbo.trx_approvals'))
    CREATE INDEX IX_trx_approvals_entity_status ON dbo.trx_approvals(entity_type, entity_id, status);
GO

-- 6. Extend sys_audit_trails action_type check to include REQUEST_REMATCH and RELEASE_BATCH
DECLARE @atCheck NVARCHAR(200);
SELECT @atCheck = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.sys_audit_trails') AND c.name = 'action_type';

IF @atCheck IS NOT NULL
BEGIN
    EXEC('ALTER TABLE dbo.sys_audit_trails DROP CONSTRAINT [' + @atCheck + ']');
END;
GO

IF OBJECT_ID('dbo.CK_sys_audit_trails_action_v2', 'C') IS NULL
    ALTER TABLE dbo.sys_audit_trails ADD CONSTRAINT CK_sys_audit_trails_action_v2
    CHECK (action_type IN (
        'LOGIN', 'LOGOUT', 'LOGIN_FAILED',
        'CREATE', 'UPDATE', 'DELETE',
        'APPROVE', 'REJECT',
        'INGEST_PDF', 'RECONCILE', 'REQUEST_REMATCH', 'RELEASE_BATCH', 'HMI_SYNC', 'EXPORT'
    ));
GO

-- 7. Seed Menu: Kotak Masuk Approval (APPROVAL_INBOX) under AUDIT_COMPLIANCE
DECLARE @mAudit UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'AUDIT_COMPLIANCE');
IF @mAudit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.mst_menus WHERE menu_code = 'APPROVAL_INBOX')
BEGIN
    DECLARE @inboxId UNIQUEIDENTIFIER = NEWID();
    INSERT INTO dbo.mst_menus (mst_menus_id, parent_id, menu_level, menu_code, menu_name, route_path, icon_name, sort_order, is_active)
    VALUES (@inboxId, @mAudit, 2, 'APPROVAL_INBOX', 'Kotak Masuk Approval', '/audit/approvals-inbox', 'Inbox', 40, 1);

    DECLARE @rSpv UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'SUPERVISOR');
    DECLARE @rMgr UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'PLANT_MANAGER');
    DECLARE @rIT  UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'ADMIN_IT');

    IF @rSpv IS NOT NULL
        INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
        VALUES (@rSpv, @inboxId, 1, 0, 0, 0, 1, 1);

    IF @rMgr IS NOT NULL
        INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
        VALUES (@rMgr, @inboxId, 1, 0, 0, 0, 1, 1);

    IF @rIT IS NOT NULL
        INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
        VALUES (@rIT, @inboxId, 1, 0, 0, 0, 0, 1);
END;
GO

-- Ensure OPERATOR_LAB & OPERATOR_QC can view/create rematch requests on QC_ANDON_UNMATCHED if needed
DECLARE @mUnmatched UNIQUEIDENTIFIER = (SELECT mst_menus_id FROM dbo.mst_menus WHERE menu_code = 'QC_ANDON_UNMATCHED');
DECLARE @rLab UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'OPERATOR_LAB');
DECLARE @rQC  UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'OPERATOR_QC');
IF @mUnmatched IS NOT NULL
BEGIN
    IF @rLab IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.mst_role_menu_permissions WHERE role_id = @rLab AND menu_id = @mUnmatched)
        INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
        VALUES (@rLab, @mUnmatched, 1, 1, 0, 0, 0, 0);
    IF @rQC IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.mst_role_menu_permissions WHERE role_id = @rQC AND menu_id = @mUnmatched)
        INSERT INTO dbo.mst_role_menu_permissions (role_id, menu_id, can_view, can_create, can_edit, can_delete, can_approve, can_export)
        VALUES (@rQC, @mUnmatched, 1, 1, 0, 0, 0, 0);
END;
GO

-- Ensure SUPERVISOR has can_approve = 1 on LAB_RESULTS and MASTER_PRODUCTS
DECLARE @rSpvId UNIQUEIDENTIFIER = (SELECT mst_roles_id FROM dbo.mst_roles WHERE role_code = 'SUPERVISOR');
IF @rSpvId IS NOT NULL
BEGIN
    UPDATE rmp
    SET rmp.can_approve = 1
    FROM dbo.mst_role_menu_permissions rmp
    INNER JOIN dbo.mst_menus m ON m.mst_menus_id = rmp.menu_id
    WHERE rmp.role_id = @rSpvId AND m.menu_code IN ('LAB_RESULTS', 'MASTER_PRODUCTS');
END;
GO
