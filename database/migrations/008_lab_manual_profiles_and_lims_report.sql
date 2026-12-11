-- ============================================================================
-- Balatif Pharmaceutical Traceability & CSV System (BPOM Audit Ready)
-- Migration 008: Dynamic QC Lab Instrument Input Profiles, Evidence Checksum,
--                Multi-Level Approval Status, & LIMS Report Audit Trail
-- Idempotent migration for SQL Server.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Extend dbo.mst_machines with input_profile_code
IF COL_LENGTH('dbo.mst_machines', 'input_profile_code') IS NULL
    ALTER TABLE dbo.mst_machines ADD input_profile_code NVARCHAR(50) NULL;
GO

-- 2. Extend dbo.lab_results with manual input, calculation_notes, evidence, & approval_status
IF COL_LENGTH('dbo.lab_results', 'calculation_notes') IS NULL
    ALTER TABLE dbo.lab_results ADD calculation_notes NVARCHAR(MAX) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'input_mode') IS NULL
    ALTER TABLE dbo.lab_results ADD input_mode NVARCHAR(30) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'evidence_filename') IS NULL
    ALTER TABLE dbo.lab_results ADD evidence_filename NVARCHAR(255) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'evidence_sha256') IS NULL
    ALTER TABLE dbo.lab_results ADD evidence_sha256 NVARCHAR(64) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'approval_status') IS NULL
    ALTER TABLE dbo.lab_results ADD approval_status NVARCHAR(30) NULL;
GO

-- 3. Extend sys_audit_trails.action_type for QC Lab Manual Input & Approval
DECLARE @atLabManCheck NVARCHAR(200);
SELECT @atLabManCheck = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.sys_audit_trails') AND c.name = 'action_type';

IF @atLabManCheck IS NOT NULL AND @atLabManCheck <> 'CK_sys_audit_trails_action_v5'
BEGIN
    EXEC('ALTER TABLE dbo.sys_audit_trails DROP CONSTRAINT [' + @atLabManCheck + ']');
END;
GO

IF OBJECT_ID('dbo.CK_sys_audit_trails_action_v5', 'C') IS NULL
    ALTER TABLE dbo.sys_audit_trails ADD CONSTRAINT CK_sys_audit_trails_action_v5
    CHECK (action_type IN (
        'LOGIN', 'LOGOUT', 'LOGIN_FAILED',
        'CREATE', 'UPDATE', 'DELETE',
        'APPROVE', 'REJECT',
        'INGEST_PDF', 'RECONCILE', 'REQUEST_REMATCH', 'RELEASE_BATCH', 'HMI_SYNC', 'EXPORT',
        'DIGITAL_LOGBOOK', 'RECORD_MASS_BALANCE', 'HMI_USB_IMPORT', 'OFFLINE_LOGIN',
        'USER_PASSWORD_CHANGED', 'USER_PROFILE_UPDATED', 'USER_PASSWORD_RESET',
        'LAB_RESULT_SUBMITTED', 'LAB_RESULT_APPROVED_L1', 'LAB_RESULT_APPROVED_FINAL', 'LAB_RESULT_REVISION_REQUIRED'
    ));
GO
