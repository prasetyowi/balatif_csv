import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt, { SignOptions } from 'jsonwebtoken';
import { z } from 'zod';
import { getDb } from '../../config/database';
import { env } from '../../config/env';
import {
  FORBIDDEN_GENERIC_USERNAMES,
  requireAuth,
} from '../../middleware/auth';
import { buildUserMenuTree } from '../../middleware/rbac';
import { recordAudit } from '../trails/auditService';
import { formatWibTimestamp } from '../../utils/time';

const router = Router();

const loginSchema = z.object({
  username: z.string().min(2).max(80),
  password: z.string().min(4).max(128),
});

router.post('/login', async (req: Request, res: Response) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Username dan password wajib diisi' });
      return;
    }

    const username = parsed.data.username.trim();
    const ip = req.clientIp || '127.0.0.1';

    if (FORBIDDEN_GENERIC_USERNAMES.has(username.toLowerCase())) {
      await recordAudit({
        actor_username: username,
        actor_role: 'UNKNOWN',
        ip_address: ip,
        module_name: 'AUTH',
        action_type: 'LOGIN_FAILED',
        entity_type: 'mst_users',
        notes: 'Percobaan login menggunakan akun generik yang dilarang CSV',
      });
      res.status(403).json({
        error: 'Akun generik (seperti Administrator/Admin) dilarang. Gunakan akun personal Anda.',
      });
      return;
    }

    const db = await getDb();
    const user = await db.queryOne<{
      mst_users_id: string;
      username: string;
      full_name: string;
      email: string;
      password_hash: string;
      role_id: string;
      role_code: string;
      role_name: string;
      department: string;
      job_title: string;
      security_level: 1 | 2 | 3;
      approval_level: 0 | 1 | 2;
      supervisor_id: string | null;
      must_change_password?: number | boolean;
      password_changed_at?: string | null;
      is_active: number | boolean;
    }>(
      `SELECT u.*, r.role_code, r.role_name
       FROM mst_users u
       INNER JOIN mst_roles r ON r.mst_roles_id = u.role_id
       WHERE LOWER(u.username) = LOWER(@username)`,
      { username }
    );

    if (!user || !Boolean(user.is_active)) {
      await recordAudit({
        actor_username: username,
        actor_role: 'UNKNOWN',
        ip_address: ip,
        module_name: 'AUTH',
        action_type: 'LOGIN_FAILED',
        entity_type: 'mst_users',
        notes: 'Username tidak ditemukan atau nonaktif',
      });
      res.status(401).json({ error: 'Username atau password salah, atau akun nonaktif' });
      return;
    }

    const validPassword = await bcrypt.compare(parsed.data.password, user.password_hash);
    if (!validPassword) {
      await recordAudit({
        actor_user_id: user.mst_users_id,
        actor_username: user.username,
        actor_role: user.role_code,
        ip_address: ip,
        module_name: 'AUTH',
        action_type: 'LOGIN_FAILED',
        entity_type: 'mst_users',
        entity_id: user.mst_users_id,
        notes: 'Password tidak sesuai',
      });
      res.status(401).json({ error: 'Username atau password salah' });
      return;
    }

    await db.execute(
      `UPDATE mst_users SET last_login_at = @now WHERE mst_users_id = @id`,
      { now: formatWibTimestamp(), id: user.mst_users_id }
    );

    const signOptions: SignOptions = {
      expiresIn: env.jwtExpiresIn as SignOptions['expiresIn'],
    };
    const token = jwt.sign(
      { userId: user.mst_users_id, username: user.username },
      env.jwtSecret,
      signOptions
    );

    await recordAudit({
      actor_user_id: user.mst_users_id,
      actor_username: user.username,
      actor_role: user.role_code,
      ip_address: ip,
      module_name: 'AUTH',
      action_type: 'LOGIN',
      entity_type: 'mst_users',
      entity_id: user.mst_users_id,
      notes: `Login personal berhasil (${user.full_name})`,
    });

    const menus = await buildUserMenuTree(user.mst_users_id, user.role_id);

    res.json({
      token,
      user: {
        mst_users_id: user.mst_users_id,
        username: user.username,
        full_name: user.full_name,
        email: user.email,
        role_id: user.role_id,
        role_code: user.role_code,
        role_name: user.role_name,
        department: user.department,
        job_title: user.job_title,
        security_level: Number(user.security_level),
        approval_level: Number(user.approval_level),
        supervisor_id: user.supervisor_id,
        must_change_password: Boolean(user.must_change_password),
        password_changed_at: user.password_changed_at ?? null,
        is_active: Boolean(user.is_active),
      },
      menus: menus.tree,
      flat_menus: menus.flat,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

router.post('/logout', requireAuth, async (req: Request, res: Response) => {
  try {
    await recordAudit({
      actor_user_id: req.user!.mst_users_id,
      actor_username: req.user!.username,
      actor_role: req.user!.role_code,
      ip_address: req.clientIp || '127.0.0.1',
      module_name: 'AUTH',
      action_type: 'LOGOUT',
      entity_type: 'mst_users',
      entity_id: req.user!.mst_users_id,
      notes: 'Logout pengguna',
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

router.get('/me', requireAuth, (req: Request, res: Response) => {
  res.json({ user: req.user });
});

router.get('/my-menus', requireAuth, async (req: Request, res: Response) => {
  try {
    const menus = await buildUserMenuTree(req.user!.mst_users_id, req.user!.role_id);
    res.json({
      menus: menus.tree,
      flat_menus: menus.flat,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
