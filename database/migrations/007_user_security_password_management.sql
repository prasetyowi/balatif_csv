-- ============================================================================
-- Balatif Pharmaceutical Traceability & CSV System (BPOM Audit Ready)
-- Migration 007: User Profile Management, Password Policy, Force Change
--                Password, & Offline PIN Sync
-- Idempotent migration for SQL Server.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Extend dbo.mst_users
IF COL_LENGTH('dbo.mst_users', 'pin_salt') IS NULL
    ALTER TABLE dbo.mst_users ADD pin_salt NVARCHAR(64) NULL;
GO

IF COL_LENGTH('dbo.mst_users', 'pin_hash_sha256') IS NULL
    ALTER TABLE dbo.mst_users ADD pin_hash_sha256 NVARCHAR(64) NULL;
GO

IF COL_LENGTH('dbo.mst_users', 'must_change_password') IS NULL
    ALTER TABLE dbo.mst_users
        ADD must_change_password BIT NOT NULL
        CONSTRAINT DF_mst_users_must_change_pw DEFAULT 0;
GO

IF COL_LENGTH('dbo.mst_users', 'password_changed_at') IS NULL
    ALTER TABLE dbo.mst_users ADD password_changed_at DATETIME2 NULL;
GO

IF COL_LENGTH('dbo.mst_users', 'updated_by') IS NULL
    ALTER TABLE dbo.mst_users ADD updated_by NVARCHAR(80) NULL;
GO

-- 2. Extend sys_audit_trails.action_type for user password & profile audit events
DECLARE @atUserCheck NVARCHAR(200);
SELECT @atUserCheck = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.sys_audit_trails') AND c.name = 'action_type';

IF @atUserCheck IS NOT NULL AND @atUserCheck <> 'CK_sys_audit_trails_action_v4'
BEGIN
    EXEC('ALTER TABLE dbo.sys_audit_trails DROP CONSTRAINT [' + @atUserCheck + ']');
END;
GO

IF OBJECT_ID('dbo.CK_sys_audit_trails_action_v4', 'C') IS NULL
    ALTER TABLE dbo.sys_audit_trails ADD CONSTRAINT CK_sys_audit_trails_action_v4
    CHECK (action_type IN (
        'LOGIN', 'LOGOUT', 'LOGIN_FAILED',
        'CREATE', 'UPDATE', 'DELETE',
        'APPROVE', 'REJECT',
        'INGEST_PDF', 'RECONCILE', 'REQUEST_REMATCH', 'RELEASE_BATCH', 'HMI_SYNC', 'EXPORT',
        'DIGITAL_LOGBOOK', 'RECORD_MASS_BALANCE', 'HMI_USB_IMPORT', 'OFFLINE_LOGIN',
        'USER_PASSWORD_CHANGED', 'USER_PROFILE_UPDATED', 'USER_PASSWORD_RESET'
    ));
GO
