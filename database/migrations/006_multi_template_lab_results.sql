-- ============================================================================
-- Balatif Pharmaceutical Traceability & CSV System (BPOM Audit Ready)
-- Migration 006: Multi-Template PDF Standardization & Dynamic Lab Parameters
--                (mst_machines serial_number/pdf_template_code,
--                 lab_results canonical fields + UNRECOGNIZED_TEMPLATE/NEEDS_REVIEW,
--                 lab_result_parameters table)
-- Idempotent migration for SQL Server.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Extend dbo.mst_machines (instruments)
IF COL_LENGTH('dbo.mst_machines', 'serial_number') IS NULL
    ALTER TABLE dbo.mst_machines ADD serial_number NVARCHAR(80) NULL;
GO

IF COL_LENGTH('dbo.mst_machines', 'pdf_template_code') IS NULL
    ALTER TABLE dbo.mst_machines ADD pdf_template_code NVARCHAR(50) NULL;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'UX_mst_machines_serial_number' AND object_id = OBJECT_ID('dbo.mst_machines')
)
    CREATE UNIQUE INDEX UX_mst_machines_serial_number
        ON dbo.mst_machines(serial_number)
        WHERE serial_number IS NOT NULL;
GO

-- 2. Generalize dbo.lab_results for multi-instrument & UNRECOGNIZED_TEMPLATE
IF EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_lab_results_match_status' AND object_id = OBJECT_ID('dbo.lab_results')
)
    DROP INDEX IX_lab_results_match_status ON dbo.lab_results;
GO

ALTER TABLE dbo.lab_results ALTER COLUMN sample_name NVARCHAR(120) NULL;
ALTER TABLE dbo.lab_results ALTER COLUMN machine_id UNIQUEIDENTIFIER NULL;
ALTER TABLE dbo.lab_results ALTER COLUMN analyst_name NVARCHAR(120) NULL;
ALTER TABLE dbo.lab_results ALTER COLUMN analyzed_at DATETIME2 NULL;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_lab_results_match_status' AND object_id = OBJECT_ID('dbo.lab_results')
)
    CREATE INDEX IX_lab_results_match_status ON dbo.lab_results(match_status, analyzed_at DESC);
GO

IF COL_LENGTH('dbo.lab_results', 'template_code') IS NULL
    ALTER TABLE dbo.lab_results
        ADD template_code NVARCHAR(50) NOT NULL
        CONSTRAINT DF_lab_results_template_code DEFAULT 'waters_empower';
GO

IF COL_LENGTH('dbo.lab_results', 'instrument_serial_no') IS NULL
    ALTER TABLE dbo.lab_results ADD instrument_serial_no NVARCHAR(80) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'method_name') IS NULL
    ALTER TABLE dbo.lab_results ADD method_name NVARCHAR(150) NULL;
GO

IF COL_LENGTH('dbo.lab_results', 'evaluation_status') IS NULL
    ALTER TABLE dbo.lab_results
        ADD evaluation_status NVARCHAR(20) NOT NULL
        CONSTRAINT DF_lab_results_eval_status DEFAULT 'INFO';
GO

IF OBJECT_ID('dbo.CK_lab_results_eval_status', 'C') IS NULL
    ALTER TABLE dbo.lab_results ADD CONSTRAINT CK_lab_results_eval_status
    CHECK (evaluation_status IN ('PASS', 'FAIL', 'INFO'));
GO

IF COL_LENGTH('dbo.lab_results', 'raw_extracted_json') IS NULL
    ALTER TABLE dbo.lab_results ADD raw_extracted_json NVARCHAR(MAX) NULL;
GO

IF OBJECT_ID('dbo.CK_lab_results_raw_extracted_json', 'C') IS NULL
    ALTER TABLE dbo.lab_results ADD CONSTRAINT CK_lab_results_raw_extracted_json
    CHECK (raw_extracted_json IS NULL OR ISJSON(raw_extracted_json) = 1);
GO

DECLARE @lrMatchCheck NVARCHAR(200);
SELECT @lrMatchCheck = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.lab_results') AND c.name = 'match_status';

IF @lrMatchCheck IS NOT NULL AND @lrMatchCheck <> 'CK_lab_results_match_status_v2'
BEGIN
    EXEC('ALTER TABLE dbo.lab_results DROP CONSTRAINT [' + @lrMatchCheck + ']');
END;
GO

IF OBJECT_ID('dbo.CK_lab_results_match_status_v2', 'C') IS NULL
    ALTER TABLE dbo.lab_results ADD CONSTRAINT CK_lab_results_match_status_v2
    CHECK (match_status IN ('MATCHED', 'UNMATCHED', 'RECONCILED', 'UNRECOGNIZED_TEMPLATE', 'NEEDS_REVIEW'));
GO

-- 3. Create dbo.lab_result_parameters
IF OBJECT_ID('dbo.lab_result_parameters', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.lab_result_parameters (
        lab_result_parameters_id UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_lab_result_parameters PRIMARY KEY DEFAULT NEWID(),
        lab_result_id UNIQUEIDENTIFIER NOT NULL,
        param_name NVARCHAR(100) NOT NULL,
        param_value_num NUMERIC(18, 6) NULL,
        param_value_text NVARCHAR(255) NOT NULL,
        unit NVARCHAR(30) NULL,
        is_primary BIT NOT NULL CONSTRAINT DF_lab_result_params_primary DEFAULT 0,
        CONSTRAINT FK_lab_result_params_lr FOREIGN KEY (lab_result_id) REFERENCES dbo.lab_results(lab_results_id) ON DELETE CASCADE
    );
    CREATE INDEX IX_lab_result_parameters_lr_id ON dbo.lab_result_parameters(lab_result_id);
END;
GO
