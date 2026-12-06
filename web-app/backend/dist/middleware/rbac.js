"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getEffectiveMenuPermissions = getEffectiveMenuPermissions;
exports.buildUserMenuTree = buildUserMenuTree;
exports.requireMenuPermission = requireMenuPermission;
exports.requireApprovalLevel = requireApprovalLevel;
const database_1 = require("../config/database");
function resolvePerm(overrideVal, roleVal) {
    if (overrideVal !== null && overrideVal !== undefined) {
        return Boolean(overrideVal);
    }
    return Boolean(roleVal);
}
async function getEffectiveMenuPermissions(userId, roleId, menuCode) {
    const db = await (0, database_1.getDb)();
    const row = await db.queryOne(`SELECT m.mst_menus_id, m.parent_id, m.menu_level, m.menu_code, m.menu_name,
            m.route_path, m.icon_name, m.sort_order, m.is_active,
            rmp.can_view AS r_view, rmp.can_create AS r_create, rmp.can_edit AS r_edit,
            rmp.can_delete AS r_delete, rmp.can_approve AS r_approve, rmp.can_export AS r_export,
            umo.can_view AS u_view, umo.can_create AS u_create, umo.can_edit AS u_edit,
            umo.can_delete AS u_delete, umo.can_approve AS u_approve, umo.can_export AS u_export
     FROM mst_menus m
     LEFT JOIN mst_role_menu_permissions rmp
       ON rmp.menu_id = m.mst_menus_id AND rmp.role_id = @roleId
     LEFT JOIN mst_user_menu_overrides umo
       ON umo.menu_id = m.mst_menus_id AND umo.user_id = @userId
     WHERE m.menu_code = @menuCode AND m.is_active = 1`, { userId, roleId, menuCode });
    if (!row)
        return null;
    return {
        can_view: resolvePerm(row.u_view, row.r_view),
        can_create: resolvePerm(row.u_create, row.r_create),
        can_edit: resolvePerm(row.u_edit, row.r_edit),
        can_delete: resolvePerm(row.u_delete, row.r_delete),
        can_approve: resolvePerm(row.u_approve, row.r_approve),
        can_export: resolvePerm(row.u_export, row.r_export),
    };
}
async function buildUserMenuTree(userId, roleId) {
    const db = await (0, database_1.getDb)();
    const rows = await db.query(`SELECT m.mst_menus_id, m.parent_id, m.menu_level, m.menu_code, m.menu_name,
            m.route_path, m.icon_name, m.sort_order, m.is_active,
            rmp.can_view AS r_view, rmp.can_create AS r_create, rmp.can_edit AS r_edit,
            rmp.can_delete AS r_delete, rmp.can_approve AS r_approve, rmp.can_export AS r_export,
            umo.can_view AS u_view, umo.can_create AS u_create, umo.can_edit AS u_edit,
            umo.can_delete AS u_delete, umo.can_approve AS u_approve, umo.can_export AS u_export
     FROM mst_menus m
     LEFT JOIN mst_role_menu_permissions rmp
       ON rmp.menu_id = m.mst_menus_id AND rmp.role_id = @roleId
     LEFT JOIN mst_user_menu_overrides umo
       ON umo.menu_id = m.mst_menus_id AND umo.user_id = @userId
     WHERE m.is_active = 1
     ORDER BY m.menu_level ASC, m.sort_order ASC, m.mst_menus_id ASC`, { userId, roleId });
    const visibleNodes = new Map();
    const flat = [];
    for (const r of rows) {
        const permissions = {
            can_view: resolvePerm(r.u_view, r.r_view),
            can_create: resolvePerm(r.u_create, r.r_create),
            can_edit: resolvePerm(r.u_edit, r.r_edit),
            can_delete: resolvePerm(r.u_delete, r.r_delete),
            can_approve: resolvePerm(r.u_approve, r.r_approve),
            can_export: resolvePerm(r.u_export, r.r_export),
        };
        if (!permissions.can_view)
            continue;
        const node = {
            mst_menus_id: r.mst_menus_id,
            parent_id: r.parent_id,
            menu_level: Number(r.menu_level),
            menu_code: r.menu_code,
            menu_name: r.menu_name,
            route_path: r.route_path,
            icon_name: r.icon_name,
            sort_order: r.sort_order,
            is_active: Boolean(r.is_active),
            permissions,
            children: [],
        };
        visibleNodes.set(node.mst_menus_id, node);
        flat.push({
            mst_menus_id: node.mst_menus_id,
            parent_id: node.parent_id,
            menu_level: node.menu_level,
            menu_code: node.menu_code,
            menu_name: node.menu_name,
            route_path: node.route_path,
            icon_name: node.icon_name,
            sort_order: node.sort_order,
            is_active: node.is_active,
            permissions: node.permissions,
        });
    }
    const roots = [];
    for (const node of visibleNodes.values()) {
        if (node.parent_id && visibleNodes.has(node.parent_id)) {
            visibleNodes.get(node.parent_id).children.push(node);
        }
        else if (node.menu_level === 1) {
            roots.push(node);
        }
    }
    return { tree: roots, flat };
}
/**
 * Middleware enforcing backend RBAC permission against Menu, Sub Menu, or Detail Sub Menu.
 */
function requireMenuPermission(menuCode, action) {
    return async (req, res, next) => {
        if (!req.user) {
            res.status(401).json({ error: 'Autentikasi diperlukan' });
            return;
        }
        try {
            const perms = await getEffectiveMenuPermissions(req.user.mst_users_id, req.user.role_id, menuCode);
            const col = `can_${action}`;
            if (!perms || !perms[col]) {
                res.status(403).json({
                    error: `Akses ditolak: Anda tidak memiliki izin '${action}' pada menu '${menuCode}'`,
                });
                return;
            }
            next();
        }
        catch (err) {
            res.status(500).json({ error: err.message });
        }
    };
}
/**
 * Middleware enforcing hierarchical approval authority (1 = Reviewer/Spv, 2 = Final Approver/Manager).
 */
function requireApprovalLevel(minLevel) {
    return (req, res, next) => {
        if (!req.user) {
            res.status(401).json({ error: 'Autentikasi diperlukan' });
            return;
        }
        if (req.user.approval_level < minLevel) {
            res.status(403).json({
                error: `Otoritas approval tidak mencukupi (membutuhkan Approval Level ${minLevel}, akun Anda Level ${req.user.approval_level})`,
            });
            return;
        }
        next();
    };
}
