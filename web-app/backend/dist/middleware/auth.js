"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FORBIDDEN_GENERIC_USERNAMES = void 0;
exports.extractClientIp = extractClientIp;
exports.attachClientIp = attachClientIp;
exports.requireAuth = requireAuth;
exports.requireAgentApiKey = requireAgentApiKey;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const database_1 = require("../config/database");
const env_1 = require("../config/env");
exports.FORBIDDEN_GENERIC_USERNAMES = new Set([
    'admin',
    'administrator',
    'root',
    'superuser',
    'shared',
    'generic',
]);
function extractClientIp(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) {
        return forwarded.split(',')[0].trim();
    }
    return req.ip || req.socket.remoteAddress || '127.0.0.1';
}
function attachClientIp(req, _res, next) {
    req.clientIp = extractClientIp(req);
    next();
}
async function requireAuth(req, res, next) {
    try {
        const header = req.headers.authorization;
        if (!header || !header.startsWith('Bearer ')) {
            res.status(401).json({ error: 'Token autentikasi personal diperlukan' });
            return;
        }
        const token = header.slice(7).trim();
        const decoded = jsonwebtoken_1.default.verify(token, env_1.env.jwtSecret);
        if (exports.FORBIDDEN_GENERIC_USERNAMES.has(decoded.username.toLowerCase())) {
            res.status(403).json({
                error: 'Akun generik dilarang untuk operasional CSV BPOM',
            });
            return;
        }
        const db = await (0, database_1.getDb)();
        const userRow = await db.queryOne(`SELECT u.mst_users_id, u.username, u.full_name, u.email, u.role_id,
              r.role_code, r.role_name, u.department, u.job_title,
              u.security_level, u.approval_level, u.supervisor_id,
              u.must_change_password, u.password_changed_at, u.is_active
       FROM mst_users u
       INNER JOIN mst_roles r ON r.mst_roles_id = u.role_id
       WHERE u.mst_users_id = @id`, { id: decoded.userId });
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
            security_level: Number(userRow.security_level),
            approval_level: Number(userRow.approval_level),
            supervisor_id: userRow.supervisor_id,
            must_change_password: Boolean(userRow.must_change_password),
            password_changed_at: userRow.password_changed_at ?? null,
            is_active: Boolean(userRow.is_active),
        };
        next();
    }
    catch {
        res.status(401).json({ error: 'Token tidak valid atau telah kedaluwarsa' });
    }
}
function requireAgentApiKey(req, res, next) {
    const apiKey = req.headers['x-agent-api-key'];
    if (!apiKey || apiKey !== env_1.env.agentApiKey) {
        res.status(401).json({ error: 'Unauthorized Python Agent: X-Agent-Api-Key tidak valid' });
        return;
    }
    next();
}
