import { useEffect, useState, type ReactNode } from 'react'
import type { Query, Resource, Resources } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { href, useRoute } from '../lib/router.js'
import { prefs, useApp, useLoad } from '../lib/store.js'
import { Gate, Off } from './base.js'

export interface Column<T> { key: string; title: string; render: (row: T) => ReactNode; sortable?: boolean }
export interface Filter { key: string; label: string; options: [string, string][] }
/** A ready-made view. `needs` are the fields it filters on. */
export interface Preset { label: string; params: Record<string, string>; needs: string[] }

interface Props<R extends Resource> {
  resource: R
  path: string
  columns: Column<Resources[R]>[]
  filters?: Filter[]
  presets?: Preset[]
  defaultSort?: string
  /** Fixed constraints that the user cannot clear (e.g. a single customer's requests). */
  base?: Record<string, string>
  rowLink?: (row: Resources[R]) => string
  pageSize?: number
  pollMs?: number
}

const RESERVED = new Set(['q', 'sort', 'dir', 'page', 'from', 'to', 'timeField', 'tab'])

/** Server-paged table whose whole state lives in the URL, so every view is shareable and drill-downs just link. */
export function ListView<R extends Resource>({ resource, path, columns, filters = [], presets = [], defaultSort, base = {}, rowLink, pageSize = 25, pollMs }: Props<R>) {
  const { api, session } = useApp()
  // Saved views hold search text, so they are kept per employee on a shared computer.
  const viewsKey = `views:${session.staffId}:${resource}`
  const { L, num, when } = useI18n()
  const { params } = useRoute()
  const [search, setSearch] = useState(params.q ?? '')
  const [saved, setSaved] = useState(() => prefs.get<{ name: string; params: Record<string, string> }[]>(viewsKey, []))
  const go = (patch: Record<string, string | undefined>) => {
    location.hash = href(path, { ...params, page: undefined, ...patch })
  }
  useEffect(() => setSearch(params.q ?? ''), [params.q])
  useEffect(() => {
    if (search === (params.q ?? '')) return
    const id = setTimeout(() => go({ q: search }), 250)
    return () => clearTimeout(id)
  })

  const query: Query = {
    q: params.q, sort: params.sort ?? defaultSort, dir: (params.dir as Query['dir']) ?? 'desc', page: Number(params.page ?? 1), pageSize,
    from: params.from ? Number(params.from) : undefined, to: params.to ? Number(params.to) : undefined, timeField: params.timeField,
    filters: { ...Object.fromEntries(Object.entries(params).filter(([k]) => !RESERVED.has(k))), ...base },
  }
  const state = useLoad(() => api.list(resource, query), [api, resource, JSON.stringify(query)], pollMs)
  const active = Object.keys(params).some((k) => k !== 'page' && k !== 'tab')
  // A server names the fields its records have; nothing else is offered for filtering or sorting.
  const fields = state.data?.fields
  const has = (key: string) => !fields || fields.includes(key)
  const since = state.data?.since

  const save = () => {
    const name = search || Object.entries(params).filter(([k]) => k !== 'page').map(([, v]) => v).join('، ') || L('عرض', 'View')
    const next = [...saved.filter((v) => v.name !== name), { name, params }].slice(-6)
    setSaved(next)
    prefs.set(viewsKey, next)
  }

  return (
    <div>
      {presets.length > 0 && (
        <div className="row wrap">
          {presets.map((p) => p.needs.every(has)
            ? <a key={p.label} className="chip" href={href(path, p.params)}>{p.label}</a>
            : <Off key={p.label} reason={L('المصدر لا يوفره', 'Not provided')}>{p.label}</Off>)}
        </div>
      )}
      <div className="toolbar">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={L('بحث…', 'Search…')} aria-label={L('بحث في القائمة', 'Search list')} />
        {filters.map((f) => (
          <select key={f.key} aria-label={f.label} value={params[f.key] ?? ''} disabled={!has(f.key)} title={has(f.key) ? undefined : L('المصدر لا يوفر هذا الحقل', 'The source does not provide this field')} onChange={(e) => go({ [f.key]: e.target.value })}>
            <option value="">{f.label}: {L('الكل', 'All')}</option>
            {params[f.key]?.includes(',') && <option value={params[f.key]}>{f.label}: {num(params[f.key]!.split(',').length)} {L('محددة', 'selected')}</option>}
            {f.options.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ))}
        {active && (
          <>
            <button onClick={() => { setSearch(''); location.hash = href(path, { tab: params.tab }) }}>{L('مسح', 'Clear')}</button>
            <button onClick={save}>{L('حفظ العرض', 'Save view')}</button>
          </>
        )}
        {saved.map((v) => (
          <a key={v.name} className="chip" href={href(path, v.params)}>
            {v.name}
          </a>
        ))}
      </div>
      {params.from && (
        <p className="muted small">
          {L('الفترة', 'Period')}: {when(Number(params.from))} — {when(Number(params.to))}
        </p>
      )}
      {state.data?.partial && (
        <p className="callout" data-testid="partial">
          {L('قراءة جزئية: المعروض ما أمكن المصدر قراءته فقط، وليس كل السجلات.', 'Partial reading: these are only the records the source could read, not all of them.')}
        </p>
      )}
      {!!since && !state.data?.partial && (query.from === undefined || query.from < since) && (
        <p className="muted small" data-testid="covered-since">
          {L('سجل المصدر يبدأ من', 'The source\'s records begin')} {when(since)}؛ {L('ما قبله غير متاح هنا.', 'nothing earlier is here.')}
        </p>
      )}
      <Gate state={state}>
        {(page) => (
          <>
            <div className="scroll">
              <table aria-busy={state.loading}>
                <thead>
                  <tr>
                    {columns.map((c) => (
                      <th key={c.key}>
                        {c.sortable && has(c.key) ? (
                          <button className="link" onClick={() => go({ sort: c.key, dir: query.sort === c.key && query.dir === 'desc' ? 'asc' : 'desc' })}>
                            {c.title} {query.sort === c.key ? (query.dir === 'desc' ? '↓' : '↑') : ''}
                          </button>
                        ) : (
                          c.title
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {page.rows.map((row) => (
                    <tr key={'id' in row ? row.id : row.category} className={rowLink ? 'clickable' : ''} onClick={(e) => rowLink && !(e.target as HTMLElement).closest('button,a,dialog') && (location.hash = rowLink(row))}>
                      {columns.map((c, i) => (
                        <td key={c.key} data-label={c.title}>
                          {i === 0 && rowLink ? <a href={rowLink(row)}>{c.render(row)}</a> : c.render(row)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {page.total === 0 && <div className="empty">{L('لا توجد سجلات مطابقة', 'No matching records')}</div>}
            <div className="row between pager">
              <span className="muted" data-testid="total">
                {num(page.total)} {page.partial ? L('معروضة من قراءة جزئية', 'shown from a partial reading') : L('سجل', 'records')}
              </span>
              <div className="row">
                <button disabled={page.page <= 1} onClick={() => go({ page: String(page.page - 1) })}>{L('السابق', 'Previous')}</button>
                <span>
                  {num(page.page)} / {num(Math.max(1, Math.ceil(page.total / page.pageSize)))}
                </span>
                <button disabled={page.page * page.pageSize >= page.total} onClick={() => go({ page: String(page.page + 1) })}>{L('التالي', 'Next')}</button>
              </div>
            </div>
          </>
        )}
      </Gate>
    </div>
  )
}
