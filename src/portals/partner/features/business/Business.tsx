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
import type { Permission } from '../../../../../shared/contracts/partner'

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
const SECTIONS: [Key, LucideIcon, () => ReactNode, Permission | null][] = [
  ['profile', Store, () => <Profile />, 'business.write'],
  ['coverage', MapPin, () => <Coverage />, 'business.write'],
  ['hours', Clock, () => <Hours />, 'business.write'],
  ['verification', BadgeCheck, () => <Verification />, 'business.write'],
  ['services', Tags, () => <Services />, 'catalog.write'],
  ['branches', Warehouse, () => <Branches />, 'business.write'],
  ['team', Users, () => <Team />, 'team.manage'],
  ['calendar', CalendarDays, () => <Calendar />, null],
  ['reports', BarChart3, () => <Reports />, null],
  ['settings', Settings, () => <SettingsPage />, null],
  ['support', LifeBuoy, () => <Support />, null],
]

export function Business({ section }: { section?: string }) {
  const { t } = useApp()
  const { ws, can } = useWorkspace()
  const found = SECTIONS.find(([key]) => key === section)
  if (found) {
    const [key, , render, needs] = found
    if (key === 'reports' && !can('reports.view')) return <Forbidden title={t.business[key]} />
    return (
      <div className="page">
        <PageHead title={t.business[key]} back={href('business')} />
        {needs && !can(needs) && <Notice>{t.common.readOnly}</Notice>}
        {/* A disabled fieldset makes every control in a section read-only for this role. */}
        <fieldset disabled={Boolean(needs) && !can(needs!)} className="stack">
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
        {SECTIONS.map(([key, Icon]) => (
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
