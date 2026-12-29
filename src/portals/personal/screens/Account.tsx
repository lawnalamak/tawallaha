import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, Pencil, Star, Trash2 } from 'lucide-react'
import {
  memoryCategorySchema,
  notificationTypeSchema,
  type MemoryCategory,
} from '../../../../shared/contracts/personal'
import { GatewayError } from '../data/gateway'
import { useStore } from '../data/store'
import { download, permissionState, shareText, type PermissionKind } from '../lib/device'
import { looksSensitive } from '../lib/format'
import { useInstall } from '../lib/install'
import { isNative } from '../lib/native'
import { go, goToSignIn } from '../lib/router'
import { useAct } from '../ui/actions'
import { Confirm, Empty, Page, Segmented, Sheet } from '../ui/common'
import { usePrefs, type Theme } from '../ui/prefs'
import { useChannels } from './Availability'
import { AccountLabel, LanguageSelect } from './Welcome'

const SUPPORT = 'tawallaha.sa@gmail.com'

export const ACCOUNT_PAGES = [
  'memory',
  'alerts',
  'privacy',
  'devices',
  'support',
  'share',
  'install',
  'legal',
] as const
export type AccountPage = (typeof ACCOUNT_PAGES)[number]

const titles = {
  memory: 'memoryTitle',
  alerts: 'notifications',
  privacy: 'privacy',
  devices: 'devices',
  support: 'support',
  share: 'spread',
  install: 'install',
  legal: 'legal',
} as const

/**
 * خروج أو حذف للحساب الذي عُرض حين فُتح التأكيد، لا لمن صار صاحب الجلسة بعده.
 * تبدل المعروض يلغي التأكيد.
 */
function useLeave() {
  const { toast } = usePrefs()
  const { data, gateway, wipe, reload } = useStore()
  const shown = data?.account?.id ?? null
  const [confirm, setConfirm] = useState<{ remove: boolean; owner: string | null } | null>(null)
  if (confirm && confirm.owner !== shown) setConfirm(null)

  async function leave({ remove, owner }: { remove: boolean; owner: string | null }) {
    try {
      const state = await (remove ? gateway.deleteAccount(owner) : gateway.unlink(owner))
      await wipe(owner)
      await reload()
      if (remove) toast('deleteDone')
      else if (state === 'pending') toast('signedOutOffline')
      go('/welcome', true)
    } catch (error) {
      const kind = error instanceof GatewayError ? error.kind : null
      if (kind !== 'identity' && kind !== 'auth') return toast('errNetwork')
      // رفضه الخادم قبل أي تغيير: لا نمسح شيئًا، ونعرض صاحب الجلسة الآن.
      toast(kind === 'identity' ? 'accountChanged' : 'sessionEnded')
      await reload()
    }
  }

  return {
    confirm,
    ask: (remove: boolean) => setConfirm({ remove, owner: shown }),
    close: () => setConfirm(null),
    leave,
  }
}

export function Account() {
  const { t, theme, setTheme } = usePrefs()
  const { data, messages, unsaved, gateway } = useStore()
  const channels = useChannels(gateway.mode === 'server')
  const whatsapp = gateway.mode === 'demo' || channels?.whatsapp
  const act = useAct()
  const loses = messages.some((m) => unsaved.has(m.id))
  const { confirm, ask, close, leave } = useLeave()
  const account = data?.account

  return (
    <Page title={t('accountTitle')}>
      <div className="profile">
        <p>{account ? <AccountLabel account={account} /> : t('notSignedIn')}</p>
        {account?.emailMasked && account.phoneMasked && <p dir="ltr">{account.emailMasked}</p>}
        {whatsapp &&
          account?.externalActions !== false &&
          account?.emailMasked &&
          !account.phoneMasked && (
            <button className="button small quiet" onClick={() => go('/link')}>
              {t('linkTitle')}
            </button>
          )}
        {!account && (
          <>
            <button className="button small" onClick={() => go('/signin')}>
              {t('emailSignIn')}
            </button>{' '}
            {whatsapp && (
              <button className="button small quiet" onClick={() => go('/link')}>
                {t('linkTitle')}
              </button>
            )}
          </>
        )}
        {account && (
          <form
            key={(account.name ?? '') + (account.city ?? '')}
            onSubmit={(e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              void act({
                type: 'account.profile',
                name: String(form.get('name')).trim(),
                city: String(form.get('city')).trim(),
              })
            }}
          >
            <label className="field">
              {t('name')}
              <input name="name" dir="auto" maxLength={60} defaultValue={account.name} />
            </label>
            <label className="field">
              {t('city')}
              <input name="city" dir="auto" maxLength={60} defaultValue={account.city} />
            </label>
            <button className="button small">{t('save')}</button>
          </form>
        )}
      </div>

      <LanguageSelect />
      <Segmented<Theme>
        label={t('theme')}
        value={theme}
        onChange={setTheme}
        options={(['auto', 'light', 'dark'] as const).map((v) => ({ value: v, label: t(`theme_${v}`) }))}
      />

      <nav className="menu-list">
        <a href="#/calendar">
          {t('navCalendar')}
          <ChevronLeft className="flip" size={18} />
        </a>
        {ACCOUNT_PAGES.filter((page) => !(page === 'install' && isNative())).map((page) => (
          <a key={page} href={'#/account/' + page}>
            {t(titles[page])}
            <ChevronLeft className="flip" size={18} />
          </a>
        ))}
      </nav>

      <div className="manage">
        <button
          className="link"
          onClick={() =>
            download('tawallaha-data.json', JSON.stringify(data, null, 2), 'application/json')
          }
        >
          {t('exportData')}
        </button>
        {data && (
          <>
            <button className="link" onClick={() => ask(false)}>
              {t('unlinkPhone')}
            </button>
            <button className="link danger" onClick={() => ask(true)}>
              {t('deleteAccount')}
            </button>
          </>
        )}
      </div>
      {confirm && (
        <Confirm
          title={t(confirm.remove ? 'deleteAccount' : 'unlinkPhone')}
          text={
            t(confirm.remove ? 'deleteConfirm' : 'unlinkConfirm') + (loses ? ' ' + t('unsavedLost') : '')
          }
          yes={t(confirm.remove ? 'deleteAccount' : 'unlinkPhone')}
          no={t('cancel')}
          onYes={() => void leave(confirm)}
          onClose={close}
        />
      )}
    </Page>
  )
}

export function AccountSub({ page }: { page: AccountPage }) {
  const { t } = usePrefs()
  const { data } = useStore()
  const views: Record<AccountPage, () => ReactNode> = {
    memory: () => <Memory />,
    alerts: () => <Alerts />,
    privacy: () => <Privacy />,
    devices: () => <Devices />,
    support: () => <Support />,
    share: () => <Spread />,
    install: () => <Install />,
    legal: () => <Legal />,
  }
  return (
    <Page title={t(titles[page])} back="/account">
      {/* نافذة أو مسودة تعديل فُتحت على حساب لا تبقى لغيره. */}
      <Fragment key={data?.account?.id ?? ''}>{views[page]()}</Fragment>
    </Page>
  )
}

function Memory() {
  const { t } = usePrefs()
  const { data, gateway } = useStore()
  const act = useAct()
  const [editing, setEditing] = useState<{
    id?: string
    category: MemoryCategory
    value: string
  } | null>(null)
  const [clearing, setClearing] = useState(false)
  const enabled = !!data?.preferences.memoryEnabled
  const items = data?.memory ?? []
  const sensitive = !!editing && looksSensitive(editing.value)

  return (
    <>
      <p>{t('memoryExplain')}</p>
      <label className="toggle">
        <input
          type="checkbox"
          role="switch"
          checked={enabled}
          onChange={(e) =>
            void act({ type: 'preferences.set', preferences: { memoryEnabled: e.target.checked } })
          }
        />
        {t('memoryEnable')}
      </label>
      {__SIMULATOR__ && gateway.mode === 'demo' && <p className="hint">{t('memoryDemo')}</p>}
      {enabled && (
        <button
          className="button small"
          onClick={() => setEditing({ category: 'preference', value: '' })}
        >
          {t('addMemory')}
        </button>
      )}
      {items.length ? (
        <ul className="rows">
          {items.map((m) => (
            <li key={m.id}>
              <div>
                <small>{t(`cat_${m.category}`)}</small>
                <b dir="auto">{m.value}</b>
              </div>
              {enabled && (
                <button
                  className="icon"
                  aria-label={t('edit') + ' ' + m.value}
                  onClick={() => setEditing({ ...m })}
                >
                  <Pencil size={18} />
                </button>
              )}
              <button
                className="icon"
                aria-label={t('remove') + ' ' + m.value}
                onClick={() => void act({ type: 'memory.delete', itemId: m.id })}
              >
                <Trash2 size={18} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>{t('noMemory')}</Empty>
      )}
      {items.length > 0 && (
        <button className="link danger" onClick={() => setClearing(true)}>
          {t('deleteAll')}
        </button>
      )}
      {editing && (
        <Sheet title={t('addMemory')} onClose={() => setEditing(null)}>
          <label className="field">
            {t('category')}
            <select
              value={editing.category}
              onChange={(e) => setEditing({ ...editing, category: e.target.value as MemoryCategory })}
            >
              {memoryCategorySchema.options.map((c) => (
                <option key={c} value={c}>
                  {t(`cat_${c}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t('value')}
            <input
              dir="auto"
              maxLength={300}
              value={editing.value}
              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            />
            <small>{t('memorySensitive')}</small>
          </label>
          {sensitive && (
            <p className="error" role="alert">
              {t('memoryBlocked')}
            </p>
          )}
          <button
            className="button"
            disabled={!editing.value.trim() || sensitive}
            onClick={() =>
              void act({
                type: 'memory.upsert',
                itemId: editing.id,
                category: editing.category,
                value: editing.value.trim(),
              }).then((ok) => ok && setEditing(null))
            }
          >
            {t('save')}
          </button>
        </Sheet>
      )}
      {clearing && (
        <Confirm
          title={t('deleteAll')}
          text={t('deleteAllConfirm')}
          yes={t('deleteAll')}
          no={t('cancel')}
          onYes={() => void act({ type: 'memory.delete' })}
          onClose={() => setClearing(false)}
        />
      )}
    </>
  )
}

function Alerts() {
  const { t } = usePrefs()
  const { data } = useStore()
  const act = useAct()
  const supported = 'Notification' in window
  const [permission, setPermission] = useState(supported ? Notification.permission : 'denied')
  if (!data) return null
  const { notifyChannel, mutedTypes } = data.preferences
  return (
    <>
      <Segmented
        label={t('notifyChannel')}
        value={notifyChannel}
        onChange={(value) =>
          void act({ type: 'preferences.set', preferences: { notifyChannel: value } })
        }
        options={(['app', 'whatsapp', 'none'] as const).map((v) => ({ value: v, label: t(`ch_${v}`) }))}
      />
      <p className="hint">{t('channelNote')}</p>
      <fieldset className="checks">
        <legend>{t('muteTypes')}</legend>
        {notificationTypeSchema.options.map((type) => (
          <label key={type} className="toggle">
            <input
              type="checkbox"
              checked={!mutedTypes.includes(type)}
              onChange={(e) =>
                void act({
                  type: 'preferences.set',
                  preferences: {
                    mutedTypes: e.target.checked
                      ? mutedTypes.filter((x) => x !== type)
                      : [...mutedTypes, type],
                  },
                })
              }
            />
            {t(`nt_${type}`)}
          </label>
        ))}
      </fieldset>
      {supported && permission === 'default' && (
        <button
          className="button small"
          onClick={() => void Notification.requestPermission().then(setPermission)}
        >
          {t('enableBrowser')}
        </button>
      )}
      {permission === 'granted' && <p>{t('browserOn')}</p>}
      {permission === 'denied' && !isNative() && <p>{t('browserDenied')}</p>}
      <p className="hint">{t('pushNote')}</p>
    </>
  )
}

function Privacy() {
  const { t } = usePrefs()
  // لا تنبيهات جهاز داخل تطبيق آيفون بعد، فلا يُعرض لها إذن.
  const kinds: PermissionKind[] = ['microphone', 'camera', 'geolocation']
  if (!isNative()) kinds.push('notifications')
  const [states, setStates] = useState<Record<string, 'granted' | 'denied' | 'prompt'>>({})
  useEffect(() => {
    let alive = true
    void Promise.all(kinds.map(async (k) => [k, await permissionState(k)] as const)).then(
      (all) => alive && setStates(Object.fromEntries(all)),
    )
    return () => {
      alive = false
    }
  }, [])
  return (
    <>
      <p>{t('privacy1')}</p>
      <p>{t('privacy2')}</p>
      <p>{t('privacy3')}</p>
      <h2 className="section">{t('permissions')}</h2>
      <ul className="rows">
        {kinds.map((k) => (
          <li key={k}>
            <b>{t(`perm_${k}`)}</b>
            <span>{t(`perm_${states[k] ?? 'prompt'}`)}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

function Devices() {
  const { t, fmt } = usePrefs()
  const { data } = useStore()
  const act = useAct()
  if (!data?.sessions.length) return <Empty>{t('noDevices')}</Empty>
  return (
    <ul className="rows">
      {data.sessions.map((s) => (
        <li key={s.id}>
          <div>
            <b dir="auto">{s.label}</b>
            <span>{fmt.dateTime(s.lastSeen)}</span>
          </div>
          {s.current ? (
            <small>{t('thisDevice')}</small>
          ) : (
            <button
              className="link danger"
              onClick={() => void act({ type: 'session.revoke', sessionId: s.id })}
            >
              {t('revoke')}
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

function Support() {
  const { t } = usePrefs()
  const { gateway } = useStore()
  const act = useAct()
  const [stars, setStars] = useState(0)
  const [comment, setComment] = useState('')
  const [sent, setSent] = useState(false)
  return (
    <>
      <p>{t('supportText')}</p>
      <a className="button quiet" href={'mailto:' + SUPPORT} dir="ltr">
        {SUPPORT}
      </a>
      <h2 className="section">{t('rate')}</h2>
      {sent ? (
        <p role="status">{t('rateThanks')}</p>
      ) : (
        <>
          <div className="stars" dir="ltr">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                className="icon"
                aria-label={t('stars', { n })}
                aria-pressed={stars >= n}
                onClick={() => setStars(n)}
              >
                <Star size={30} fill={stars >= n ? 'currentColor' : 'none'} />
              </button>
            ))}
          </div>
          <label className="field">
            {t('comment')}
            <textarea
              dir="auto"
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </label>
          <button
            className="button small"
            disabled={!stars}
            onClick={() => void act({ type: 'rating.submit', stars, comment }).then(setSent)}
          >
            {t('sendRating')}
          </button>
        </>
      )}
      {__SIMULATOR__ && gateway.mode === 'demo' && <p className="hint">{t('rateDemo')}</p>}
    </>
  )
}

function Spread() {
  const { t, toast } = usePrefs()
  const share = (key: 'inviteText' | 'storyText') =>
    void shareText(t(key)).then((r) => r === 'copied' && toast('copied'))
  return (
    <>
      <button className="button" onClick={() => share('inviteText')}>
        {t('invite')}
      </button>
      <button className="button quiet" onClick={() => share('storyText')}>
        {t('shareStory')}
      </button>
      <p className="hint">{t('storyNote')}</p>
      <p>{t('free')}</p>
      <p className="hint">{t('extras')}</p>
    </>
  )
}

function Install() {
  const { t } = usePrefs()
  const install = useInstall()
  if (install.installed) return <p>{t('installed')}</p>
  return install.canPrompt ? (
    <button className="button" onClick={() => void install.prompt()}>
      {t('install')}
    </button>
  ) : (
    <p>{t(install.ios ? 'installIos' : 'installOther')}</p>
  )
}

function Legal() {
  const { t } = usePrefs()
  return (
    <>
      <a className="button quiet" href="./privacy.html" target="_blank" rel="noreferrer noopener">
        {t('privacyPolicy')}
      </a>
      <h2 className="section">{t('termsOfUse')}</h2>
      <p>{t('termsPending')}</p>
    </>
  )
}

/** صفحة حذف الحساب برابط مستقل: يطلبها المتجر، وتعمل من المتصفح دون تثبيت التطبيق. */
export function DeleteAccount() {
  const { t } = usePrefs()
  const { data, gateway } = useStore()
  const channels = useChannels(gateway.mode === 'server')
  const { confirm, ask, close, leave } = useLeave()

  return (
    <Page title={t('deleteAccount')} back="/account">
      <p>{t('deleteWhat')}</p>
      {data?.account ? (
        <>
          <p>
            <AccountLabel account={data.account} />
          </p>
          <button className="button" onClick={() => ask(true)}>
            {t('deleteAccount')}
          </button>
        </>
      ) : (
        <>
          <p>{t('deleteSignIn')}</p>
          <div className="stack">
            <button className="button" onClick={() => goToSignIn('/signin', '/delete-account')}>
              {t('emailSignIn')}
            </button>
            {(channels?.whatsapp || gateway.mode === 'demo') && (
              <button className="button quiet" onClick={() => goToSignIn('/link', '/delete-account')}>
                {t('linkTitle')}
              </button>
            )}
          </div>
        </>
      )}
      <p className="hint">{t('deleteByMail')}</p>
      <a className="button quiet" href={'mailto:' + SUPPORT} dir="ltr">
        {SUPPORT}
      </a>
      {confirm && (
        <Confirm
          title={t('deleteAccount')}
          text={t('deleteConfirm')}
          yes={t('deleteAccount')}
          no={t('cancel')}
          onYes={() => void leave(confirm)}
          onClose={close}
        />
      )}
    </Page>
  )
}
