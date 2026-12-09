"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const zod_1 = require("zod");
const database_1 = require("../../config/database");
const env_1 = require("../../config/env");
const auth_1 = require("../../middleware/auth");
const rbac_1 = require("../../middleware/rbac");
const auditService_1 = require("../trails/auditService");
const time_1 = require("../../utils/time");
const router = (0, express_1.Router)();
const loginSchema = zod_1.z.object({
    username: zod_1.z.string().min(2).max(80),
    password: zod_1.z.string().min(4).max(128),
});
router.post('/login', async (req, res) => {
    try {
        const parsed = loginSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: 'Username dan password wajib diisi' });
            return;
        }
        const username = parsed.data.username.trim();
        const ip = req.clientIp || '127.0.0.1';
        if (auth_1.FORBIDDEN_GENERIC_USERNAMES.has(username.toLowerCase())) {
            await (0, auditService_1.recordAudit)({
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
        const db = await (0, database_1.getDb)();
        const user = await db.queryOne(`SELECT u.*, r.role_code, r.role_name
       FROM mst_users u
       INNER JOIN mst_roles r ON r.mst_roles_id = u.role_id
       WHERE LOWER(u.username) = LOWER(@username)`, { username });
        if (!user || !Boolean(user.is_active)) {
            await (0, auditService_1.recordAudit)({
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
        const validPassword = await bcryptjs_1.default.compare(parsed.data.password, user.password_hash);
        if (!validPassword) {
            await (0, auditService_1.recordAudit)({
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
        await db.execute(`UPDATE mst_users SET last_login_at = @now WHERE mst_users_id = @id`, { now: (0, time_1.formatWibTimestamp)(), id: user.mst_users_id });
        const signOptions = {
            expiresIn: env_1.env.jwtExpiresIn,
        };
        const token = jsonwebtoken_1.default.sign({ userId: user.mst_users_id, username: user.username }, env_1.env.jwtSecret, signOptions);
        await (0, auditService_1.recordAudit)({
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
        const menus = await (0, rbac_1.buildUserMenuTree)(user.mst_users_id, user.role_id);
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.post('/logout', auth_1.requireAuth, async (req, res) => {
    try {
        await (0, auditService_1.recordAudit)({
            actor_user_id: req.user.mst_users_id,
            actor_username: req.user.username,
            actor_role: req.user.role_code,
            ip_address: req.clientIp || '127.0.0.1',
            module_name: 'AUTH',
            action_type: 'LOGOUT',
            entity_type: 'mst_users',
            entity_id: req.user.mst_users_id,
            notes: 'Logout pengguna',
        });
        res.json({ ok: true });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.get('/me', auth_1.requireAuth, (req, res) => {
    res.json({ user: req.user });
});
router.get('/my-menus', auth_1.requireAuth, async (req, res) => {
    try {
        const menus = await (0, rbac_1.buildUserMenuTree)(req.user.mst_users_id, req.user.role_id);
        res.json({
            menus: menus.tree,
            flat_menus: menus.flat,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
exports.default = router;
