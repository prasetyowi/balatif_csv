import fs from 'fs';
import { createApp } from './app';
import { env } from './config/env';
import { initializeSqliteDatabase } from './scripts/initSqlite';

async function start() {
  fs.mkdirSync(env.pdfStorageDir, { recursive: true });
  fs.mkdirSync(env.certStorageDir, { recursive: true });

  if (env.dbDriver === 'sqlite') {
    initializeSqliteDatabase(env.sqliteDbPath, false);
  }

  const app = createApp();
  app.listen(env.port, () => {
    console.log(
      `[Balatif CSV Backend] running on http://localhost:${env.port} (DB=${env.dbDriver}, TZ=${env.timezoneOffset})`
    );
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
