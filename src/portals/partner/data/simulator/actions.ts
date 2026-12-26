import {
  PartnerError,
  normalizePhone,
  type WorkspaceAction,
} from '../../../../../shared/contracts/partner'
import { previewSuggestion } from './preview-assistant'
import { iso, nextId } from './seed'
import type { SimBusiness, SimRequest, SimState } from './types'

/** Changes to the business itself. `find` enforces that a referenced request is visible. */
export function applyAction(
  {
    state,
    biz,
    actor,
    now,
    find,
  }: {
    state: SimState
    biz: SimBusiness
    actor: string
    now: number
    find: (requestId: string) => SimRequest
  },
  action: WorkspaceAction,
) {
  const log = (
    kind: SimBusiness['decisions'][number]['action'],
    requestId: string | null,
    detail = '',
  ) => biz.decisions.unshift({ id: nextId('dc'), at: iso(now), requestId, action: kind, actor, detail })
  const upsert = <T extends { id: string }>(list: T[], item: T) => {
    const i = list.findIndex((x) => x.id === item.id)
    if (i < 0) list.push(item)
    else list[i] = item
  }
  const drop = <T extends { id: string }>(list: T[], id: string) => {
    const i = list.findIndex((x) => x.id === id)
    if (i < 0) throw new PartnerError('not_found')
    list.splice(i, 1)
  }
  switch (action.type) {
    case 'update_business':
      // The WhatsApp number is an identity: only a verification step may change it.
      Object.assign(biz.business, action.patch, {
        contacts: {
          ...(action.patch.contacts ?? biz.business.contacts),
          whatsapp: biz.business.contacts.whatsapp,
        },
      })
      return
    case 'accept_opportunities':
      biz.business.consentAt = iso(now)
      biz.business.receiving = true
      biz.business.pausedReason = ''
      return
    case 'set_receiving':
      if (action.receiving && !biz.business.consentAt)
        throw new PartnerError('conflict', 'consent_required')
      biz.business.receiving = action.receiving
      biz.business.pausedReason = action.receiving ? '' : action.reason
      return
    case 'submit_verification':
      biz.business.verification = { state: 'pending', documents: action.documents, note: '' }
      return
    case 'save_branch':
      upsert(biz.branches, action.branch)
      return
    case 'remove_branch':
      drop(biz.branches, action.id)
      for (const e of biz.employees) e.branchIds = e.branchIds.filter((b) => b !== action.id)
      for (const r of state.requests) if (r.view.branchId === action.id) r.view.branchId = null
      return
    case 'save_employee': {
      const existing = biz.employees.find((e) => e.id === action.employee.id)
      const owners = biz.employees.filter((e) => e.role === 'owner' && e.state === 'active')
      if (
        existing?.role === 'owner' &&
        owners.length === 1 &&
        (action.employee.role !== 'owner' || action.employee.state === 'disabled')
      )
        throw new PartnerError('conflict', 'last_owner')
      // An owner who registered by email has no number, and editing them must not require one.
      const keepsNone = action.employee.phone === '' && existing?.phone === ''
      const phone = keepsNone ? '' : normalizePhone(action.employee.phone)
      if (phone === null) throw new PartnerError('invalid', 'phone')
      upsert(biz.employees, {
        ...action.employee,
        phone,
        state: existing ? action.employee.state : 'invited',
      })
      return
    }
    case 'remove_employee': {
      const target = biz.employees.find((e) => e.id === action.id)
      if (target?.role === 'owner' && biz.employees.filter((e) => e.role === 'owner').length === 1)
        throw new PartnerError('conflict', 'last_owner')
      drop(biz.employees, action.id)
      for (const [email, m] of Object.entries(state.emails))
        if (m.businessId === biz.business.id && m.employeeId === action.id) delete state.emails[email]
      return
    }
    case 'save_service':
      if (action.service.minPrice > action.service.price) throw new PartnerError('invalid', 'min_price')
      upsert(biz.services, action.service)
      return
    case 'import_services':
      for (const s of action.services) {
        if (s.minPrice > s.price) throw new PartnerError('invalid', 'min_price')
        upsert(biz.services, s)
      }
      return
    case 'remove_service':
      drop(biz.services, action.id)
      return
    case 'save_time_off':
      if (action.timeOff.to < action.timeOff.from) throw new PartnerError('invalid', 'dates')
      upsert(biz.timeOff, action.timeOff)
      return
    case 'remove_time_off':
      drop(biz.timeOff, action.id)
      return
    case 'save_assistant':
      biz.assistant = action.settings
      log('settings_changed', null)
      return
    case 'request_suggestion': {
      const view = find(action.requestId).view
      const made = previewSuggestion(biz, view, now)
      biz.suggestions = [
        made,
        ...biz.suggestions.filter((s) => s.requestId !== view.id || s.state !== 'pending'),
      ].slice(0, 50)
      log(made.escalations.length ? 'escalated' : 'suggested', view.id, made.escalations.join(', '))
      return
    }
    case 'decide_suggestion': {
      const found = biz.suggestions.find((s) => s.id === action.id)
      if (!found) throw new PartnerError('not_found')
      if (found.state !== 'pending') throw new PartnerError('conflict', 'decided')
      found.state = action.approve ? 'approved' : 'rejected'
      if (action.editedReply) found.reply = action.editedReply
      log(action.approve ? 'approved' : 'rejected', found.requestId)
      return
    }
    case 'read_notifications':
      for (const n of biz.notifications) if (action.ids.includes(n.id)) n.read = true
      return
    case 'save_notification_prefs':
      biz.notificationPrefs = action.prefs
      return
    case 'open_ticket':
      biz.tickets.unshift({
        id: nextId('tk'),
        subject: action.subject,
        body: action.body,
        requestId: action.requestId,
        state: 'open',
        at: iso(now),
      })
      return
    case 'request_data_deletion':
      biz.dataDeletionRequestedAt = iso(now)
      biz.business.receiving = false
      return
  }
}
