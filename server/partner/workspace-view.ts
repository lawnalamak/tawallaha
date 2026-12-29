import { workspace, type Employee, type Workspace } from '../../shared/contracts/partner'
import { allows } from '../../src/portals/partner/domain/permissions'
import { redact } from '../../src/portals/partner/domain/views'

/**
 * Project both reads and write responses. The contact WhatsApp number doubles as the owner's
 * sign-in number. Masking employee rows alone would still disclose it in the business profile.
 */
export function workspaceView(value: Workspace, me: Employee): Workspace {
  if (allows(me.role, 'team.manage')) return workspace.parse(value)
  const visible = redact(value, me)
  const { business, assistant } = visible
  const inScope = (id: string) => !me.branchIds.length || me.branchIds.includes(id)
  const controlsAssistant = allows(me.role, 'assistant.manage')

  return workspace.parse({
    ...visible,
    business: {
      ...business,
      contacts: { whatsapp: '', phone: '', email: '', website: '', social: '' },
      verification: { state: business.verification.state, documents: [], note: '' },
      pausedReason: '',
    },
    // The dispatch roster already carries the operational names and assignment ids.
    employees: [me],
    branches: visible.branches
      .filter((branch) => inScope(branch.id))
      .map((branch) => ({
        ...branch,
        phone: '',
      })),
    timeOff: visible.timeOff
      .filter((entry) => !entry.branchId || inScope(entry.branchId))
      .map((entry) => ({ ...entry, note: '' })),
    assistant: {
      enabled: assistant.enabled,
      requireApproval: true,
      maxDiscountPercent: controlsAssistant ? assistant.maxDiscountPercent : 0,
      minOrderValue: controlsAssistant ? assistant.minOrderValue : 0,
      dailyCapacity: controlsAssistant ? assistant.dailyCapacity : 0,
      negotiationTerms: '',
      availabilityNote: '',
      escalations: controlsAssistant ? assistant.escalations : [],
    },
    // No per-member audience is recorded for these messages or their attached request ids.
    tickets: [],
    notifications: [],
    suggestions: [],
    decisions: [],
    notificationPrefs: { whatsapp: false, email: false, muted: [] },
  })
}
