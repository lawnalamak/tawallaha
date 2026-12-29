import { useEffect, useState, type ReactNode } from 'react'
import type { Query, Resource, Resources } from '../../../../../shared/contracts/admin/index.js'
import { useI18n } from '../lib/i18n.js'
import { href, useRoute } from '../lib/router.js'
import { prefs, useApp, useLoad } from '../lib/store.js'
import { Gate, ImportStopped, NothingRead, Off, Partial } from './base.js'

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

const RESERVED = new Set(['q', 'sort', 'dir', 'page', 'cursor', 'from', 'to', 'timeField', 'tab'])
/** What a view asks for. Where its page starts is not part of that: it is neither saved nor kept when the question changes. */
const viewOf = (params: Record<string, string>) => Object.fromEntries(Object.entries(params).filter(([k]) => k !== 'page' && k !== 'cursor'))

/** Server-paged table (by page number, or by the cursors of a source read a page at a time) whose whole state lives in the URL, so every view is shareable and drill-downs just link. */
export function ListView<R extends Resource>({ resource, path, columns, filters = [], presets = [], defaultSort, base = {}, rowLink, pageSize = 25, pollMs }: Props<R>) {
  const { api, session } = useApp()
  // Saved views hold search text, so they are kept per employee on a shared computer.
  const viewsKey = `views:${session.staffId}:${resource}`
  const { L, num, when } = useI18n()
  const { params } = useRoute()
  const [search, setSearch] = useState(params.q ?? '')
  const [saved, setSaved] = useState(() => prefs.get<{ name: string; params: Record<string, string> }[]>(viewsKey, []))
  const go = (patch: Record<string, string | undefined>) => {
    location.hash = href(path, { ...params, page: undefined, cursor: undefined, ...patch })
  }
  useEffect(() => setSearch(params.q ?? ''), [params.q])
  useEffect(() => {
    if (search === (params.q ?? '')) return
    const id = setTimeout(() => go({ q: search }), 250)
    return () => clearTimeout(id)
  })

  const query: Query = {
    q: params.q, sort: params.sort ?? defaultSort, dir: (params.dir as Query['dir']) ?? 'desc', page: Number(params.page ?? 1), pageSize, cursor: params.cursor,
    from: params.from ? Number(params.from) : undefined, to: params.to ? Number(params.to) : undefined, timeField: params.timeField,
    filters: { ...Object.fromEntries(Object.entries(params).filter(([k]) => !RESERVED.has(k))), ...base },
  }
  // `asked` tells which page is on screen: until it is the one in the address, its cursors are not followed.
  const state = useLoad(async () => ({ ...(await api.list(resource, query)), asked: query.cursor }), [api, resource, JSON.stringify(query)], pollMs ?? (api.live && ['users','partners','requests'].includes(resource) ? 30_000 : undefined))
  const active = Object.keys(viewOf(params)).some((k) => k !== 'tab')
  // A server names the fields its records have; nothing else is offered for filtering or sorting.
  const fields = state.data?.fields
  const has = (key: string) => !fields || fields.includes(key)
  const connected = !!api.live && session.basis === 'actual' && !session.unavailable?.system && ['requests','users','partners'].includes(resource)
  if (connected) {
    filters = filters.filter(f => !!fields && has(f.key)).map(f => {
      const values = state.data?.choices?.[f.key]
      return values ? { ...f, options: values.map((v): [string,string] => [v,v]) } : f
    })
    presets = presets.filter(p => !!fields && p.needs.every(has))
    columns = columns.filter(c => ['id','name','phone','requestCity','channel','status','offersCount','createdAt','city','services','available','lastActiveAt','requests','language'].includes(c.key)
      && (!fields?.length || has(c.key) || ['name','channel','phone','city'].includes(c.key)))
  }
  const since = state.data?.since

  const save = () => {
    const view = viewOf(params)
    const name = search || Object.values(view).join('، ') || L('عرض', 'View')
    const next = [...saved.filter((v) => v.name !== name), { name, params: view }].slice(-6)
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
      {state.data?.stopped && <ImportStopped stopped={state.data.stopped} />}
      {state.data?.partial && (connected && resource === 'users' ?
        <p className="muted small">{L('يشمل السجل حسابات التطبيق المفهرسة وآخر محادثات واتساب. يظهر الحساب القديم عند عودته أو استعادة مرجعه.', 'Includes indexed app accounts and recent WhatsApp chats. Older accounts appear when restored or used again.')}</p>
        : connected && resource !== 'partners' ?
        <p className="muted small">{L('نشاط آخر ٢٤ ساعة منذ الربط · حتى ٣٢ محادثة و٤٠ حسابًا في التطبيق و٢٥ طلبًا لكل حساب.','Activity since connection over 24h · up to 32 chats and 40 app accounts, 25 requests per account.')}</p> : <Partial />)}
      {!!since && !state.data?.partial && (query.from === undefined || query.from < since) && (
        <p className="muted small" data-testid="covered-since">
          {L('سجل المصدر يبدأ من', 'The source\'s records begin')} {when(since)}؛ {L('ما قبله غير متاح هنا.', 'nothing earlier is here.')}
        </p>
      )}
      <Gate state={state}>
        {(page) => (
          <>
            {page.sortable && params.sort && !page.sortable.includes(params.sort) && (
              <p className="muted small" data-testid="unsorted">{L('المصدر لا يرتب بهذا العمود؛ القائمة بترتيبه المعتاد.', 'The source does not sort by that column; the list is in its usual order.')}</p>
            )}
            <div className="scroll">
              <table aria-busy={state.loading}>
                <thead>
                  <tr>
                    {columns.map((c) => (
                      <th key={c.key}>
                        {c.sortable && has(c.key) && (!page.sortable || page.sortable.includes(c.key)) ? (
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
            {page.rows.length === 0 && (
              <div className="empty">
                {page.cursors?.next
                  ? L('لا مطابق فيما فُحص حتى الآن؛ تابع بالتالي.', 'Nothing matches in what was searched so far; go on with Next.')
                  : connected ? L('لا توجد سجلات مطابقة ضمن النشاط المقروء','No matches in the visible activity') : page.partial ? <NothingRead /> : L('لا توجد سجلات مطابقة', 'No matching records')}
              </div>
            )}
            <div className="row between pager">
              {page.total === undefined ? (
                <span className="muted" data-testid="total">
                  {num(page.rows.length)} {page.partial ? L('معروضة من قراءة جزئية', 'shown from a partial reading') : L('معروضة', 'shown')}{page.cursors?.next ? L('، وهناك غيرها', ', and there are more') : ''}
                </span>
              ) : (
                <span className="muted" data-testid="total">
                  {num(page.total)} {page.partial ? L('معروضة من قراءة جزئية', 'shown from a partial reading') : L('سجل', 'records')}
                </span>
              )}
              {page.cursors ? (
                <div className="row">
                  <button disabled={!page.cursors.prev || page.asked !== params.cursor} onClick={() => go({ cursor: page.cursors!.prev })}>{L('السابق', 'Previous')}</button>
                  <button disabled={!page.cursors.next || page.asked !== params.cursor} onClick={() => go({ cursor: page.cursors!.next })}>{L('التالي', 'Next')}</button>
                </div>
              ) : (
                <div className="row">
                  <button disabled={page.page <= 1} onClick={() => go({ page: String(page.page - 1) })}>{L('السابق', 'Previous')}</button>
                  <span>
                    {num(page.page)} / {num(Math.max(1, Math.ceil((page.total ?? 0) / page.pageSize)))}
                  </span>
                  <button disabled={page.page * page.pageSize >= (page.total ?? 0)} onClick={() => go({ page: String(page.page + 1) })}>{L('التالي', 'Next')}</button>
                </div>
              )}
            </div>
          </>
        )}
      </Gate>
    </div>
  )
}
