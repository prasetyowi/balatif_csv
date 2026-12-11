import fs from 'fs';
import path from 'path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env';
import { testDatabaseConnection } from './config/database';
import { attachClientIp } from './middleware/auth';
import authRoutes from './modules/auth/auth.routes';
import trailsRoutes from './modules/trails/trails.routes';
import usersRoutes from './modules/users/users.routes';
import machinesRoutes from './modules/machines/machines.routes';
import menusRoutes from './modules/menus/menus.routes';
import permissionsRoutes from './modules/permissions/permissions.routes';
import qcRoutes from './modules/qc/qc.routes';
import labRoutes from './modules/lab/lab.routes';
import calibrationsRoutes from './modules/calibrations/calibrations.routes';
import bpomAuditRoutes from './modules/audit/bpom.routes';
import productionRoutes from './modules/production/production.routes';
import approvalsRoutes from './modules/approvals/approvals.routes';
import reportsRoutes from './modules/reports/reports.routes';
import { formatWibIso } from './utils/time';

export function createApp() {
  const app = express();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          frameSrc: ["'self'", 'blob:'],
          objectSrc: ["'self'", 'blob:'],
          upgradeInsecureRequests: null,
        },
      },
    })
  );
  app.use(
    cors({
      origin: env.corsOrigin,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));
  app.use(attachClientIp);

  app.get('/api/health', async (_req, res) => {
    try {
      const dbStatus = await testDatabaseConnection();
      res.json({
        status: 'OK',
        service: 'balatif-csv-backend',
        server_time_wib: formatWibIso(),
        timezone: env.timezoneOffset,
        database: dbStatus,
      });
    } catch (err) {
      res.status(500).json({ status: 'ERROR', error: (err as Error).message });
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/machines', machinesRoutes);
  app.use('/api/menus', menusRoutes);
  app.use('/api/permissions', permissionsRoutes);
  app.use('/api/qc', qcRoutes);
  app.use('/api/lab', labRoutes);
  app.use('/api/calibrations', calibrationsRoutes);
  app.use('/api/audit', bpomAuditRoutes);
  app.use('/api/production', productionRoutes);
  app.use('/api/approvals', approvalsRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api/trails', trailsRoutes);

  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(path.join(frontendDist, 'index.html'))) {
    app.use(express.static(frontendDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        service: 'balatif-csv-backend',
        message: 'API Backend aktif. Jalankan frontend dev server di http://localhost:5173 atau build web-app/frontend terlebih dahulu.',
        health: '/api/health',
      });
    });
  }

  return app;
}
