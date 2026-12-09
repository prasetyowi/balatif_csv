export type Department = 'QC' | 'LAB' | 'PRODUKSI' | 'QA' | 'IT';

export type PermissionAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'approve'
  | 'export';

export interface AuthUser {
  mst_users_id: string;
  username: string;
  full_name: string;
  email: string;
  role_id: string;
  role_code: string;
  role_name: string;
  department: Department;
  job_title: string;
  security_level: 1 | 2 | 3;
  approval_level: 0 | 1 | 2;
  supervisor_id: string | null;
  must_change_password?: boolean;
  password_changed_at?: string | null;
  is_active: boolean;
}

export interface MenuPermissions {
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
  can_export: boolean;
}

export interface MenuNode {
  mst_menus_id: string;
  parent_id: string | null;
  menu_level: 1 | 2 | 3;
  menu_code: string;
  menu_name: string;
  route_path: string;
  icon_name: string | null;
  sort_order: number;
  is_active: boolean;
  permissions: MenuPermissions;
  children: MenuNode[];
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      clientIp?: string;
    }
  }
}
