import {
  BadgeCheck,
  BarChart3,
  CalendarDays,
  Clock,
  LifeBuoy,
  MapPin,
  Settings,
  Store,
  Tags,
  Users,
  Warehouse,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useApp, useWorkspace } from '../../app/context'
import { href } from '../../app/router'
import type { Dictionary } from '../../i18n'
import { Badge, Notice, PageHead } from '../../ui/core'
import { Settings as SettingsPage, Support } from './account'
import { Services } from './catalog'
import { Calendar, Reports } from './insights'
import { Branches, Team } from './org'
import { Coverage, Hours, Profile, Verification } from './profile'
import type { Permission, WorkspaceAction } from '../../../../../shared/contracts/partner'

type Key =
  | 'profile'
  | 'coverage'
  | 'hours'
  | 'verification'
  | 'services'
  | 'branches'
  | 'team'
  | 'calendar'
  | 'reports'
  | 'settings'
  | 'support'
type Edit = { needs: Permission; saves: WorkspaceAction['type'] }
const edits = (needs: Permission, saves: WorkspaceAction['type']): Edit => ({ needs, saves })
const SECTIONS: [Key, LucideIcon, () => ReactNode, Edit | null][] = [
  ['profile', Store, () => <Profile />, edits('business.write', 'update_business')],
  ['coverage', MapPin, () => <Coverage />, edits('business.write', 'update_business')],
  ['hours', Clock, () => <Hours />, edits('business.write', 'update_business')],
  ['verification', BadgeCheck, () => <Verification />, edits('business.write', 'submit_verification')],
  ['services', Tags, () => <Services />, edits('catalog.write', 'save_service')],
  ['branches', Warehouse, () => <Branches />, edits('business.write', 'save_branch')],
  ['team', Users, () => <Team />, edits('team.manage', 'save_employee')],
  ['calendar', CalendarDays, () => <Calendar />, null],
  ['reports', BarChart3, () => <Reports />, null],
  ['settings', Settings, () => <SettingsPage />, null],
  ['support', LifeBuoy, () => <Support />, null],
]

export function Business({ section }: { section?: string }) {
  const { t } = useApp()
  const { ws, can, performs } = useWorkspace()
  const found = SECTIONS.find(([key]) => key === section)
  if (found) {
    const [key, , render, edit] = found
    if (key === 'reports' && !can('reports.view')) return <Forbidden title={t.business[key]} />
    const readOnly = edit !== null && !performs(edit.saves)
    return (
      <div className="page">
        <PageHead title={t.business[key]} back={href('business')} />
        {edit && readOnly && <Notice>{can(edit.needs) ? t.common.notYet : t.common.readOnly}</Notice>}
        {/* A disabled fieldset makes every control read-only, and its buttons are not shown. */}
        <fieldset disabled={readOnly} className={readOnly ? 'stack readonly' : 'stack'}>
          {render()}
        </fieldset>
      </div>
    )
  }
  const state = ws.business.verification.state
  return (
    <div className="page">
      <PageHead title={ws.business.name}>
        <Badge tone={state === 'verified' ? 'good' : 'quiet'}>{t.business[`v_${state}`]}</Badge>
      </PageHead>
      <ul className="menu">
        {SECTIONS.filter(([key]) => key !== 'reports' || can('reports.view')).map(([key, Icon]) => (
          <li key={key}>
            <a href={href(`business/${key}`)}>
              <Icon size={22} aria-hidden />
              <span>
                <strong>{t.business[key]}</strong>
                <span className="muted small">
                  {t.business[`${key}Hint` as keyof Dictionary['business']]}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Forbidden({ title }: { title: string }) {
  const { t } = useApp()
  return (
    <div className="page">
      <PageHead title={title} back={href('business')} />
      <Notice tone="attention">{t.error.forbidden}</Notice>
    </div>
  )
}
