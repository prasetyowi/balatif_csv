import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

export const env = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  timezoneOffset: process.env.TIMEZONE_OFFSET || '+07:00',
  dbDriver: (process.env.DB_DRIVER || 'mssql') as 'mssql' | 'sqlite',
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_NAME || 'balatif_csv',
    user: process.env.DB_USER || 'sa',
    password: process.env.DB_PASSWORD || 'YourStrong!Passw0rd',
    encrypt: process.env.DB_ENCRYPT === 'true',
    trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false',
  },
  sqliteDbPath: path.resolve(
    process.cwd(),
    process.env.SQLITE_DB_PATH || './data/balatif_csv.sqlite'
  ),
  jwtSecret:
    process.env.JWT_SECRET || 'balatif-csv-dev-secret-change-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  agentApiKey: process.env.AGENT_API_KEY || 'balatif-agent-secret-key-2026',
  pdfStorageDir: path.resolve(
    process.cwd(),
    process.env.PDF_STORAGE_DIR || './storage/lab-pdfs'
  ),
  certStorageDir: path.resolve(
    process.cwd(),
    process.env.CERT_STORAGE_DIR || './storage/certificates'
  ),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
};
