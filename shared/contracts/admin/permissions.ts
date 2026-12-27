export const PERMISSIONS = [
  'dashboard.view', 'requests.view', 'requests.intervene', 'requests.cancel', 'pii.reveal',
  'users.view', 'users.block', 'privacy.manage', 'partners.view', 'partners.review', 'partners.suspend',
  'ai.view', 'ai.playground', 'comms.view', 'finance.view', 'finance.budgets', 'support.view', 'support.manage',
  'staff.view', 'staff.manage', 'audit.view', 'system.view',
] as const
export type Permission = (typeof PERMISSIONS)[number]

export const ROLES = [
  'owner', 'general_manager', 'ops_manager', 'ops_agent', 'support', 'partner_manager', 'quality', 'finance', 'viewer',
] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABELS: Record<Role, { ar: string; en: string }> = {
  owner: { ar: 'المالك', en: 'Owner' },
  general_manager: { ar: 'المدير العام', en: 'General manager' },
  ops_manager: { ar: 'مدير العمليات', en: 'Operations manager' },
  ops_agent: { ar: 'موظف العمليات', en: 'Operations agent' },
  support: { ar: 'الدعم الفني', en: 'Support' },
  partner_manager: { ar: 'مسؤول الشركاء', en: 'Partner manager' },
  quality: { ar: 'مسؤول الجودة', en: 'Quality lead' },
  finance: { ar: 'المسؤول المالي', en: 'Finance' },
  viewer: { ar: 'قراءة فقط', en: 'Read only' },
}

const VIEW: Permission[] = ['dashboard.view', 'requests.view', 'users.view', 'partners.view', 'comms.view', 'system.view']

/** The single source of truth. The server MUST enforce this matrix; the UI only mirrors it. */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  general_manager: PERMISSIONS.filter((p) => p !== 'staff.manage'),
  ops_manager: [...VIEW, 'requests.intervene', 'requests.cancel', 'pii.reveal', 'users.block', 'ai.view', 'support.view', 'support.manage', 'staff.view', 'audit.view'],
  ops_agent: ['dashboard.view', 'requests.view', 'requests.intervene', 'users.view', 'partners.view', 'comms.view'],
  support: ['dashboard.view', 'requests.view', 'users.view', 'support.view', 'support.manage', 'pii.reveal'],
  partner_manager: ['dashboard.view', 'requests.view', 'partners.view', 'partners.review', 'partners.suspend', 'support.view'],
  quality: ['dashboard.view', 'requests.view', 'partners.view', 'ai.view', 'ai.playground', 'support.view'],
  finance: ['dashboard.view', 'finance.view', 'finance.budgets'],
  viewer: VIEW,
}

export const can = (role: Role, permission: Permission): boolean => ROLE_PERMISSIONS[role].includes(permission)

/** Never grantable to another role, to stop self-escalation. */
export const OWNER_ONLY: readonly Permission[] = ['staff.manage']

/** Actions that require a session with a verified second factor. */
export const MFA_PERMISSIONS: readonly Permission[] = ['pii.reveal', 'users.block', 'privacy.manage', 'partners.suspend', 'finance.budgets', 'staff.manage', 'requests.cancel']
