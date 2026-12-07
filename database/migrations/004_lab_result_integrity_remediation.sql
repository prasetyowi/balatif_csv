-- ============================================================================
-- Balatif Pharmaceutical Traceability & CSV System (BPOM Audit Ready)
-- Migration 004: Lab Result Integrity, Anti Hard-Delete, SHA-256 Uniqueness,
--                OOS/Re-test Chain, Multi-Batch QC Unique, & Ingest Error Logs
-- Idempotent migration for SQL Server.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Ensure sha256_checksum is strictly UNIQUE on dbo.lab_results
IF OBJECT_ID('dbo.UQ_lab_results_sha256', 'UQ') IS NULL
   AND NOT EXISTS (
       SELECT 1
       FROM sys.indexes i
       INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
       INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
       WHERE i.object_id = OBJECT_ID('dbo.lab_results')
         AND i.is_unique = 1
         AND c.name = 'sha256_checksum'
   )
BEGIN
    ALTER TABLE dbo.lab_results
        ADD CONSTRAINT UQ_lab_results_sha256 UNIQUE (sha256_checksum);
END;
GO

-- 2. Extend dbo.lab_results for OOS / Re-test chain & explicit release_status check
IF COL_LENGTH('dbo.lab_results', 'retest_of_lab_result_id') IS NULL
    ALTER TABLE dbo.lab_results ADD retest_of_lab_result_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'superseded_by_id') IS NULL
    ALTER TABLE dbo.lab_results ADD superseded_by_id UNIQUEIDENTIFIER NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'test_attempt_no') IS NULL
    ALTER TABLE dbo.lab_results ADD test_attempt_no INT NOT NULL CONSTRAINT DF_lab_results_attempt_no DEFAULT 1;
GO

IF OBJECT_ID('dbo.FK_lab_results_retest_of', 'F') IS NULL
    ALTER TABLE dbo.lab_results
        ADD CONSTRAINT FK_lab_results_retest_of
        FOREIGN KEY (retest_of_lab_result_id) REFERENCES dbo.lab_results(lab_results_id);
GO

IF OBJECT_ID('dbo.FK_lab_results_superseded_by', 'F') IS NULL
    ALTER TABLE dbo.lab_results
        ADD CONSTRAINT FK_lab_results_superseded_by
        FOREIGN KEY (superseded_by_id) REFERENCES dbo.lab_results(lab_results_id);
GO

DECLARE @lrRelCheck NVARCHAR(200);
SELECT @lrRelCheck = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.lab_results') AND c.name = 'release_status';

IF @lrRelCheck IS NOT NULL AND @lrRelCheck <> 'CK_lab_results_release_status_v2'
BEGIN
    EXEC('ALTER TABLE dbo.lab_results DROP CONSTRAINT [' + @lrRelCheck + ']');
END;
GO

IF OBJECT_ID('dbo.CK_lab_results_release_status_v2', 'C') IS NULL
    ALTER TABLE dbo.lab_results ADD CONSTRAINT CK_lab_results_release_status_v2
    CHECK (release_status IN ('PENDING_SPV', 'PENDING_PM', 'RELEASED', 'REJECTED', 'OOS', 'SUPERSEDED'));
GO

-- 3. Replace single-column UNIQUE on qc_samples.sample_name with composite UNIQUE(sample_name, batch_no, test_type)
DECLARE @qcSampleUq NVARCHAR(200);
SELECT @qcSampleUq = kc.name
FROM sys.key_constraints kc
INNER JOIN sys.index_columns ic ON kc.parent_object_id = ic.object_id AND kc.unique_index_id = ic.index_id
INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
WHERE kc.parent_object_id = OBJECT_ID('dbo.qc_samples')
  AND kc.type = 'UQ'
  AND c.name = 'sample_name'
  AND (
      SELECT COUNT(*)
      FROM sys.index_columns ic2
      WHERE ic2.object_id = kc.parent_object_id AND ic2.index_id = kc.unique_index_id
  ) = 1;

IF @qcSampleUq IS NOT NULL
BEGIN
    EXEC('ALTER TABLE dbo.qc_samples DROP CONSTRAINT [' + @qcSampleUq + ']');
END;
GO

IF OBJECT_ID('dbo.UQ_qc_samples_name_batch_type', 'UQ') IS NULL
    ALTER TABLE dbo.qc_samples
        ADD CONSTRAINT UQ_qc_samples_name_batch_type UNIQUE (sample_name, batch_no, test_type);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_qc_samples_sample_name' AND object_id = OBJECT_ID('dbo.qc_samples'))
    CREATE INDEX IX_qc_samples_sample_name ON dbo.qc_samples(sample_name);
GO

-- 4. Database-level Anti Hard-Delete triggers on dbo.lab_results and dbo.qc_samples
IF OBJECT_ID('dbo.TR_lab_results_no_delete', 'TR') IS NOT NULL
    DROP TRIGGER dbo.TR_lab_results_no_delete;
GO

CREATE TRIGGER dbo.TR_lab_results_no_delete
ON dbo.lab_results
INSTEAD OF DELETE
AS
BEGIN
    SET NOCOUNT ON;
    RAISERROR('CSV ALCOA+ VIOLATION: lab_results records cannot be hard-deleted.', 16, 1);
    ROLLBACK TRANSACTION;
END;
GO

IF OBJECT_ID('dbo.TR_qc_samples_no_delete', 'TR') IS NOT NULL
    DROP TRIGGER dbo.TR_qc_samples_no_delete;
GO

CREATE TRIGGER dbo.TR_qc_samples_no_delete
ON dbo.qc_samples
INSTEAD OF DELETE
AS
BEGIN
    SET NOCOUNT ON;
    RAISERROR('CSV ALCOA+ VIOLATION: qc_samples records cannot be hard-deleted.', 16, 1);
    ROLLBACK TRANSACTION;
END;
GO

-- 5. Persistent Ingest Error Logs table (Parser Error / HTTP 4xx / Duplicate SHA-256)
IF OBJECT_ID('dbo.ingest_error_logs', 'U') IS NULL
CREATE TABLE dbo.ingest_error_logs (
    ingest_error_logs_id  UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_ingest_error_logs PRIMARY KEY DEFAULT NEWID(),
    occurred_at           DATETIME2(3) NOT NULL DEFAULT SYSDATETIME(),
    source_agent          NVARCHAR(80) NOT NULL DEFAULT 'python-watcher-agent',
    machine_code          NVARCHAR(80) NULL,
    instrument_type       NVARCHAR(60) NULL,
    pdf_original_filename NVARCHAR(255) NOT NULL,
    sha256_checksum       CHAR(64) NULL,
    error_stage           NVARCHAR(40) NOT NULL CHECK (error_stage IN ('PARSER_ERROR', 'HTTP_4XX', 'DUPLICATE_SHA256', 'VALIDATION_ERROR', 'NETWORK_ERROR')),
    http_status           INT NULL,
    error_message         NVARCHAR(1500) NOT NULL,
    failed_file_path      NVARCHAR(500) NULL,
    raw_context_json      NVARCHAR(MAX) NULL
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ingest_error_logs_occurred' AND object_id = OBJECT_ID('dbo.ingest_error_logs'))
    CREATE INDEX IX_ingest_error_logs_occurred ON dbo.ingest_error_logs(occurred_at DESC);
GO
