import type {
  Permission,
  RequestCommand,
  Role,
  WorkspaceAction,
} from '../../../../shared/contracts/partner'

const all: Permission[] = [
  'requests.view',
  'offers.write',
  'execution.write',
  'business.write',
  'team.manage',
  'catalog.write',
  'assistant.manage',
  'reports.view',
  'support.write',
]
export const GRANTS: Record<Role, Permission[]> = {
  owner: all,
  manager: all.filter((p) => p !== 'team.manage'),
  agent: ['requests.view', 'offers.write', 'execution.write', 'support.write'],
  technician: ['requests.view', 'execution.write', 'support.write'],
  viewer: ['requests.view', 'reports.view'],
}
export const allows = (role: Role, permission: Permission) => GRANTS[role].includes(permission)

export function commandPermission(type: RequestCommand['type']): Permission {
  if (type === 'view') return 'requests.view'
  return [
    'send_offer',
    'revise_offer',
    'withdraw_offer',
    'decline',
    'ask_clarification',
    'decline_discount',
  ].includes(type)
    ? 'offers.write'
    : 'execution.write'
}

export function actionPermission(type: WorkspaceAction['type']): Permission {
  switch (type) {
    case 'update_business':
    case 'set_receiving':
    case 'accept_opportunities':
    case 'submit_verification':
    case 'save_branch':
    case 'remove_branch':
    case 'save_time_off':
    case 'remove_time_off':
    case 'save_notification_prefs':
      return 'business.write'
    case 'save_employee':
    case 'remove_employee':
    case 'request_data_deletion':
      return 'team.manage'
    case 'save_service':
    case 'import_services':
    case 'remove_service':
      return 'catalog.write'
    case 'save_assistant':
    case 'decide_suggestion':
      return 'assistant.manage'
    case 'request_suggestion':
      return 'offers.write'
    case 'open_ticket':
      return 'support.write'
    case 'read_notifications':
      return 'requests.view'
  }
}
