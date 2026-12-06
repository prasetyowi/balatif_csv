-- ============================================================================
-- Balatif Pharmaceutical Traceability & CSV System (BPOM Audit Ready)
-- Migration 003: FASE 1 BPOM Audit Remediation (Idempotent)
-- Adds:
--   - qc_samples.priority ('NORMAL' | 'URGENT')
--   - qc_samples.started_at, started_by_id, completed_at, waiting_time_minutes
--   - qc_samples.status extended with 'IN_PROGRESS'
--   - lab_results.detected_instrument_code
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Extend qc_samples with priority & buffer/testing lifecycle timestamps
IF COL_LENGTH('dbo.qc_samples', 'priority') IS NULL
    ALTER TABLE dbo.qc_samples ADD priority NVARCHAR(20) NOT NULL CONSTRAINT DF_qc_samples_priority DEFAULT 'NORMAL';
GO

IF OBJECT_ID('dbo.CK_qc_samples_priority', 'C') IS NULL
    ALTER TABLE dbo.qc_samples ADD CONSTRAINT CK_qc_samples_priority
    CHECK (priority IN ('NORMAL', 'URGENT'));
GO

IF COL_LENGTH('dbo.qc_samples', 'started_at') IS NULL
    ALTER TABLE dbo.qc_samples ADD started_at DATETIME2(3) NULL;
GO

IF COL_LENGTH('dbo.qc_samples', 'started_by_id') IS NULL
    ALTER TABLE dbo.qc_samples ADD started_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.qc_samples', 'completed_at') IS NULL
    ALTER TABLE dbo.qc_samples ADD completed_at DATETIME2(3) NULL;
GO

IF COL_LENGTH('dbo.qc_samples', 'waiting_time_minutes') IS NULL
    ALTER TABLE dbo.qc_samples ADD waiting_time_minutes INT NULL;
GO

-- Replace qc_samples.status check constraint to support IN_PROGRESS
DECLARE @qcStatusCheck NVARCHAR(200);
SELECT @qcStatusCheck = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.qc_samples') AND c.name = 'status';

IF @qcStatusCheck IS NOT NULL AND @qcStatusCheck <> 'CK_qc_samples_status_v2'
BEGIN
    EXEC('ALTER TABLE dbo.qc_samples DROP CONSTRAINT [' + @qcStatusCheck + ']');
END;
GO

IF OBJECT_ID('dbo.CK_qc_samples_status_v2', 'C') IS NULL
    ALTER TABLE dbo.qc_samples ADD CONSTRAINT CK_qc_samples_status_v2
    CHECK (status IN ('QUEUED', 'IN_PROGRESS', 'ANALYZED', 'RECONCILED'));
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_qc_samples_priority_sampled' AND object_id = OBJECT_ID('dbo.qc_samples'))
    CREATE INDEX IX_qc_samples_priority_sampled ON dbo.qc_samples(priority, status, sampled_at DESC);
GO

-- Backfill started_at, completed_at, and waiting_time_minutes for already analyzed/reconciled samples
UPDATE q
SET q.started_at = COALESCE(q.started_at, lr.analyzed_at),
    q.completed_at = COALESCE(q.completed_at, lr.analyzed_at),
    q.waiting_time_minutes = COALESCE(
        q.waiting_time_minutes,
        CASE WHEN lr.analyzed_at IS NOT NULL THEN DATEDIFF(MINUTE, q.sampled_at, lr.analyzed_at) ELSE NULL END
    )
FROM dbo.qc_samples q
INNER JOIN dbo.lab_results lr ON lr.qc_sample_id = q.qc_samples_id
WHERE q.status IN ('ANALYZED', 'RECONCILED')
  AND (q.completed_at IS NULL OR q.waiting_time_minutes IS NULL);
GO

-- 2. Extend lab_results with detected_instrument_code from PDF parser cross-check
IF COL_LENGTH('dbo.lab_results', 'detected_instrument_code') IS NULL
    ALTER TABLE dbo.lab_results ADD detected_instrument_code NVARCHAR(50) NULL;
GO
