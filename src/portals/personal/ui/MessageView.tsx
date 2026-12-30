import { useState } from 'react'
import { Clock, Copy, Flag, MoreHorizontal, Reply, RotateCw, Share2, Trash2 } from 'lucide-react'
import { reportReasonSchema, type Message } from '../../../../shared/contracts/personal'
import { useStore } from '../data/store'
import { copyText, shareText } from '../lib/device'
import { linkPattern, safeUrl } from '../lib/format'
import { useAct } from './actions'
import { AttachmentView } from './Attachments'
import { AppointmentCard, ApprovalCard, OffersSummary, ResultCard } from './cards'
import { Friend, Sheet } from './common'
import { setThreadDraft } from '../data/draft'
import { usePrefs } from './prefs'

const LONG = 500

/** نص مع روابط قابلة للضغط. لا يُفسَّر أي HTML. */
function RichText({ text }: { text: string }) {
  const links = text.match(linkPattern) ?? []
  const parts = text.split(linkPattern)
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {links[i] && (
            <a href={safeUrl(links[i]) ?? undefined} target="_blank" rel="noreferrer noopener" dir="ltr">
              {links[i]}
            </a>
          )}
        </span>
      ))}
    </>
  )
}

export function MessageView({ message, thread }: { message: Message; thread?: string }) {
  const { t, fmt, toast } = usePrefs()
  const act = useAct()
  const [reporting, setReporting] = useState(false)
  const { data, messages, unsaved, retry, discard } = useStore()
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const long = message.text.length > LONG
  const text = long && !open ? message.text.slice(0, LONG) + '…' : message.text
  const replied = message.replyTo ? messages.find((m) => m.id === message.replyTo) : undefined
  const mine = message.from === 'me'
  // في العامة وحدها: أي طلب تخصه الرسالة، كما ربطها الخادم أو صاحبها.
  const tag = thread ? undefined : data?.requests.find((r) => r.id === message.requestId)
  const volatile = mine && unsaved.has(message.id)
  const copy = () => void copyText(message.text).then((ok) => toast(ok ? 'copied' : 'errGeneric'))

  return (
    <li className={'message ' + (mine ? 'mine' : 'theirs')} id={'m-' + message.id}>
      <div className="said">
        {message.from === 'assistant' && <Friend size={48} alt={t('appName')} className="avatar" />}
        <div className="bubble">
          {replied && <blockquote dir="auto">{replied.text.slice(0, 90)}</blockquote>}
          {message.text && (
            <p dir="auto">
              <RichText text={text} />
            </p>
          )}
          {long && (
            <button className="link" onClick={() => setOpen(!open)}>
              {t(open ? 'showLess' : 'showMore')}
            </button>
          )}
          {message.attachments.map((item) => (
            <AttachmentView key={item.id} item={item} />
          ))}
        </div>
      </div>
      {message.cards.map((card) => {
        if (card.type === 'approval') {
          const approval = data?.approvals.find((a) => a.id === card.ref)
          return approval && <ApprovalCard key={card.ref} approval={approval} />
        }
        if (card.type === 'offers') return <OffersSummary key={card.ref} requestId={card.ref} />
        if (card.type === 'appointment') {
          const appointment = data?.appointments.find((a) => a.id === card.ref)
          return appointment && <AppointmentCard key={card.ref} appointment={appointment} />
        }
        return data?.results
          .filter((r) => r.requestId === card.ref)
          .map((r) => <ResultCard key={r.id} result={r} />)
      })}
      <div className="meta">
        <time dateTime={message.at}>{fmt.short(message.at)}</time>
        {message.channel === 'whatsapp' && <span>{t('viaWhatsApp')}</span>}
        {tag && (
          <a className="tag" href={'#/chat/' + encodeURIComponent(tag.id)}>
            {t('requestTag', { ref: tag.ref })}
          </a>
        )}
        {volatile && <span className="error">{t('notSaved')}</span>}
        {message.delivery === 'queued' && !volatile && (
          <span className="queued">
            <Clock size={13} /> {t('queued')}
          </span>
        )}
        {message.delivery === 'failed' || volatile ? (
          <>
            {message.delivery === 'failed' && <span className="error">{t('failed')}</span>}
            {message.text && (
              <button className="link" onClick={copy}>
                <Copy size={14} /> {t('copy')}
              </button>
            )}
            <button className="link" onClick={() => void retry(message.id)}>
              <RotateCw size={14} /> {t('retry')}
            </button>
            <button className="link" onClick={() => void discard(message.id)}>
              <Trash2 size={14} /> {t('remove')}
            </button>
          </>
        ) : (
          <button
            className="icon more"
            aria-expanded={menu}
            aria-label={t('reply') + ' / ' + t('copy')}
            onClick={() => setMenu(!menu)}
          >
            <MoreHorizontal size={16} />
          </button>
        )}
        {menu && (
          <span className="menu">
            <button
              className="link"
              onClick={() => {
                setThreadDraft(thread, (d) => ({
                  ...d,
                  replyTo: message.id,
                  requestId: message.requestId,
                }))
                setMenu(false)
                document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()
              }}
            >
              <Reply size={14} /> {t('reply')}
            </button>
            <button className="link" onClick={copy}>
              <Copy size={14} /> {t('copy')}
            </button>
            <button
              className="link"
              onClick={() => void shareText(message.text).then((r) => r === 'copied' && toast('copied'))}
            >
              <Share2 size={14} /> {t('share')}
            </button>
            {message.from === 'assistant' && (
              <button
                className="link"
                onClick={() => {
                  setReporting(true)
                  setMenu(false)
                }}
              >
                <Flag size={14} /> {t('report')}
              </button>
            )}
          </span>
        )}
      </div>
      {reporting && (
        <Sheet title={t('report')} onClose={() => setReporting(false)}>
          <p>{t('reportWhy')}</p>
          <div className="stack">
            {reportReasonSchema.options.map((reason) => (
              <button
                key={reason}
                className="button quiet"
                onClick={() =>
                  void act({ type: 'message.report', messageId: message.id, reason }).then((ok) => {
                    if (!ok) return
                    setReporting(false)
                    toast('reportSent')
                  })
                }
              >
                {t(`report_${reason}`)}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </li>
  )
}
