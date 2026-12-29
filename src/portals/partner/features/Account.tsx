import {
  BarChart3,
  Bot,
  Briefcase,
  LifeBuoy,
  LogOut,
  Settings,
  Users,
  Warehouse,
  type LucideIcon,
} from 'lucide-react'
import { useApp, useWorkspace } from '../app/context'
import { href } from '../app/router'
import { useSignOut } from '../app/Shell'
import { Button, PageHead } from '../ui/core'
import { LanguageButton } from './Brand'
import { useBranchLabel } from './DutyBar'

export function Account() {
  const { t } = useApp()
  const { ws, role, employeeId, can, has, server } = useWorkspace()
  const branch = useBranchLabel()
  const signOut = useSignOut()
  const me = ws.employees.find((person) => person.id === employeeId)
  // Only what this role can use, and what the server actually has.
  const links: [string, string, LucideIcon, boolean][] = [
    ['business', t.account.business, Briefcase, true],
    ['business/branches', t.account.branches, Warehouse, can('business.write')],
    ['business/team', t.account.team, Users, can('team.manage')],
    ['business/reports', t.account.reports, BarChart3, can('reports.view')],
    ['assistant', t.account.assistant, Bot, server.preview || has('assistant')],
    ['business/settings', t.account.settings, Settings, true],
    ['business/support', t.account.support, LifeBuoy, true],
  ]
  return (
    <div className="page">
      <PageHead title={t.account.title} />
      <section className="panel stack tight">
        <h2>{me?.name ?? ws.business.name}</h2>
        <dl className="definitions">
          <dt>{t.account.role}</dt>
          <dd>{t.role[role]}</dd>
          <dt>{t.account.branch}</dt>
          <dd>{branch}</dd>
        </dl>
      </section>
      <ul className="menu">
        {links
          .filter(([, , , shown]) => shown)
          .map(([to, label, Icon]) => (
            <li key={to}>
              <a href={href(to)}>
                <Icon size={20} aria-hidden />
                <span>{label}</span>
              </a>
            </li>
          ))}
      </ul>
      <div className="row">
        <LanguageButton />
        <Button variant="ghost" onClick={signOut}>
          <LogOut size={16} aria-hidden />
          {t.common.signOut}
        </Button>
      </div>
    </div>
  )
}
