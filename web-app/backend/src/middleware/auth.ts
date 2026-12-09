import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { getDb } from '../config/database';
import { env } from '../config/env';
import { AuthUser } from '../types/auth';

export const FORBIDDEN_GENERIC_USERNAMES = new Set([
  'admin',
  'administrator',
  'root',
  'superuser',
  'shared',
  'generic',
]);

export interface JwtPayload {
  userId: string;
  username: string;
}

export function extractClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}

export function attachClientIp(req: Request, _res: Response, next: NextFunction): void {
  req.clientIp = extractClientIp(req);
  next();
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Token autentikasi personal diperlukan' });
      return;
    }

    const token = header.slice(7).trim();
    const decoded = jwt.verify(token, env.jwtSecret) as JwtPayload;

    if (FORBIDDEN_GENERIC_USERNAMES.has(decoded.username.toLowerCase())) {
      res.status(403).json({
        error: 'Akun generik dilarang untuk operasional CSV BPOM',
      });
      return;
    }

    const db = await getDb();
    const userRow = await db.queryOne<{
      mst_users_id: string;
      username: string;
      full_name: string;
      email: string;
      role_id: string;
      role_code: string;
      role_name: string;
      department: AuthUser['department'];
      job_title: string;
      security_level: 1 | 2 | 3;
      approval_level: 0 | 1 | 2;
      supervisor_id: string | null;
      must_change_password?: number | boolean;
      password_changed_at?: string | null;
      is_active: number | boolean;
    }>(
      `SELECT u.mst_users_id, u.username, u.full_name, u.email, u.role_id,
              r.role_code, r.role_name, u.department, u.job_title,
              u.security_level, u.approval_level, u.supervisor_id,
              u.must_change_password, u.password_changed_at, u.is_active
       FROM mst_users u
       INNER JOIN mst_roles r ON r.mst_roles_id = u.role_id
       WHERE u.mst_users_id = @id`,
      { id: decoded.userId }
    );

    if (!userRow || !Boolean(userRow.is_active)) {
      res.status(401).json({ error: 'Akun pengguna tidak ditemukan atau nonaktif' });
      return;
    }

    req.user = {
      mst_users_id: userRow.mst_users_id,
      username: userRow.username,
      full_name: userRow.full_name,
      email: userRow.email,
      role_id: userRow.role_id,
      role_code: userRow.role_code,
      role_name: userRow.role_name,
      department: userRow.department,
      job_title: userRow.job_title,
      security_level: Number(userRow.security_level) as 1 | 2 | 3,
      approval_level: Number(userRow.approval_level) as 0 | 1 | 2,
      supervisor_id: userRow.supervisor_id,
      must_change_password: Boolean(userRow.must_change_password),
      password_changed_at: userRow.password_changed_at ?? null,
      is_active: Boolean(userRow.is_active),
    };
    next();
  } catch {
    res.status(401).json({ error: 'Token tidak valid atau telah kedaluwarsa' });
  }
}

export function requireAgentApiKey(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const apiKey = req.headers['x-agent-api-key'];
  if (!apiKey || apiKey !== env.agentApiKey) {
    res.status(401).json({ error: 'Unauthorized Python Agent: X-Agent-Api-Key tidak valid' });
    return;
  }
  next();
}
