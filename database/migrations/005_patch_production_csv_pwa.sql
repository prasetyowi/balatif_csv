-- ============================================================================
-- Balatif Pharmaceutical Traceability & CSV System (BPOM Audit Ready)
-- Migration 005: Production CSV & PWA Offline-First Patch (Idempotent)
-- Scope: Strictly Production & Shared Machine/Audit Extensions (No Lab changes)
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Extend dbo.prod_batches for Offline Sync Idempotency, HMI_BASIC, & HMI Photo Evidence
IF COL_LENGTH('dbo.prod_batches', 'client_uuid') IS NULL
    ALTER TABLE dbo.prod_batches ADD client_uuid NVARCHAR(64) NULL;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'UX_prod_batches_client_uuid' AND object_id = OBJECT_ID('dbo.prod_batches')
)
    CREATE UNIQUE INDEX UX_prod_batches_client_uuid
        ON dbo.prod_batches(client_uuid)
        WHERE client_uuid IS NOT NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'set_hz') IS NULL
    ALTER TABLE dbo.prod_batches ADD set_hz DECIMAL(6,2) NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'time_set_min') IS NULL
    ALTER TABLE dbo.prod_batches ADD time_set_min INT NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'run_time_min') IS NULL
    ALTER TABLE dbo.prod_batches ADD run_time_min INT NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'hmi_photo_path') IS NULL
    ALTER TABLE dbo.prod_batches ADD hmi_photo_path NVARCHAR(255) NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'hmi_photo_sha256') IS NULL
    ALTER TABLE dbo.prod_batches ADD hmi_photo_sha256 NVARCHAR(64) NULL;
GO

IF COL_LENGTH('dbo.prod_batches', 'line_clearance_verified') IS NULL
    ALTER TABLE dbo.prod_batches
        ADD line_clearance_verified BIT NOT NULL
        CONSTRAINT DF_prod_batches_line_clearance DEFAULT 0;
GO

IF COL_LENGTH('dbo.prod_batches', 'investigation_note') IS NULL
    ALTER TABLE dbo.prod_batches ADD investigation_note NVARCHAR(MAX) NULL;
GO

-- 2. Extend dbo.mst_machines.control_mode to support HMI_FULL and HMI_BASIC alongside HMI, MANUAL, PROPRIETARY_PC
DECLARE @cmCheck NVARCHAR(200);
SELECT @cmCheck = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.mst_machines') AND c.name = 'control_mode';

IF @cmCheck IS NOT NULL AND @cmCheck <> 'CK_mst_machines_control_mode_v2'
BEGIN
    EXEC('ALTER TABLE dbo.mst_machines DROP CONSTRAINT [' + @cmCheck + ']');
END;
GO

IF OBJECT_ID('dbo.CK_mst_machines_control_mode_v2', 'C') IS NULL
    ALTER TABLE dbo.mst_machines ADD CONSTRAINT CK_mst_machines_control_mode_v2
    CHECK (control_mode IN ('PROPRIETARY_PC', 'HMI', 'HMI_FULL', 'HMI_BASIC', 'MANUAL'));
GO

-- 3. Extend dbo.prod_hmi_logs for USB CSV/TXT Upload Tracking
IF COL_LENGTH('dbo.prod_hmi_logs', 'source_type') IS NULL
    ALTER TABLE dbo.prod_hmi_logs
        ADD source_type NVARCHAR(20) NOT NULL
        CONSTRAINT DF_prod_hmi_logs_source_type DEFAULT 'AGENT';
GO

IF OBJECT_ID('dbo.CK_prod_hmi_logs_source_type', 'C') IS NULL
    ALTER TABLE dbo.prod_hmi_logs ADD CONSTRAINT CK_prod_hmi_logs_source_type
    CHECK (source_type IN ('AGENT', 'USB_UPLOAD'));
GO

IF COL_LENGTH('dbo.prod_hmi_logs', 'source_file_sha256') IS NULL
    ALTER TABLE dbo.prod_hmi_logs ADD source_file_sha256 NVARCHAR(64) NULL;
GO

-- 4. Extend sys_audit_trails.action_type non-breakingly for Production & Offline actions
DECLARE @atProdCheck NVARCHAR(200);
SELECT @atProdCheck = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.sys_audit_trails') AND c.name = 'action_type';

IF @atProdCheck IS NOT NULL AND @atProdCheck <> 'CK_sys_audit_trails_action_v3'
BEGIN
    EXEC('ALTER TABLE dbo.sys_audit_trails DROP CONSTRAINT [' + @atProdCheck + ']');
END;
GO

IF OBJECT_ID('dbo.CK_sys_audit_trails_action_v3', 'C') IS NULL
    ALTER TABLE dbo.sys_audit_trails ADD CONSTRAINT CK_sys_audit_trails_action_v3
    CHECK (action_type IN (
        'LOGIN', 'LOGOUT', 'LOGIN_FAILED',
        'CREATE', 'UPDATE', 'DELETE',
        'APPROVE', 'REJECT',
        'INGEST_PDF', 'RECONCILE', 'REQUEST_REMATCH', 'RELEASE_BATCH', 'HMI_SYNC', 'EXPORT',
        'DIGITAL_LOGBOOK', 'RECORD_MASS_BALANCE', 'HMI_USB_IMPORT', 'OFFLINE_LOGIN'
    ));
GO
