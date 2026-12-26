import { useState } from 'react'
import { CalendarPlus, Plus } from 'lucide-react'
import type { Appointment, Reminder } from '../../../../shared/contracts/personal'
import { useStore } from '../data/store'
import { download } from '../lib/device'
import { calendarFile } from '../lib/ics'
import { useAct } from '../ui/actions'
import { AppointmentCard } from '../ui/cards'
import { Confirm, Empty, Page, Segmented, Sheet } from '../ui/common'
import { usePrefs } from '../ui/prefs'

/** قيمة datetime-local بالتوقيت المحلي. */
const localValue = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

const reminderFile = (r: Reminder) =>
  download(
    'tawallaha-reminder.ics',
    // معرّف من الوقت والنص، فإعادة التنزيل تحدّث نفس التذكير في التقويم ولا تكرره.
    calendarFile({
      id:
        r.due.replace(/\D/g, '') +
        '-' +
        [...r.note].reduce((h, c) => (h * 31 + c.codePointAt(0)!) >>> 0, 7),
      title: r.note,
      start: r.due,
      repeat: r.repeat,
      durationMin: 0,
    }),
    'text/calendar;charset=utf-8',
  )

export function Calendar() {
  const { t, fmt, toast } = usePrefs()
  const { data, gateway } = useStore()
  const act = useAct()
  const [adding, setAdding] = useState(false)
  const [moving, setMoving] = useState<{ item: Appointment; value: string } | null>(null)
  const [cancelling, setCancelling] = useState<Appointment | null>(null)
  const byStart = [...(data?.appointments ?? [])].sort((a, b) => a.start.localeCompare(b.start))
  const upcoming = byStart.filter((a) => !['cancelled', 'done'].includes(a.state))
  const past = byStart.filter((a) => ['cancelled', 'done'].includes(a.state))
  const reminders = [...(data?.reminders ?? [])]
    .filter((r) => r.state !== 'cancelled')
    .sort((a, b) => a.due.localeCompare(b.due))

  return (
    <Page title={t('calendarTitle')}>
      <h2 className="section">{t('appointments')}</h2>
      {upcoming.length ? (
        upcoming.map((a) => (
          <div key={a.id} className="appointment-block">
            <AppointmentCard appointment={a} />
            <div className="manage">
              <button
                className="link"
                onClick={() => setMoving({ item: a, value: localValue(new Date(a.start)) })}
              >
                {t('reschedule')}
              </button>
              <button className="link danger" onClick={() => setCancelling(a)}>
                {t('cancelAppointment')}
              </button>
            </div>
          </div>
        ))
      ) : (
        <Empty>{t('noAppointments')}</Empty>
      )}
      {past.map((a) => (
        <AppointmentCard key={a.id} appointment={a} />
      ))}

      <div className="section-head">
        <h2 className="section">{t('reminders')}</h2>
        <button className="button small" onClick={() => setAdding(true)}>
          <Plus size={16} /> {t('newReminder')}
        </button>
      </div>
      {reminders.length ? (
        <ul className="rows">
          {reminders.map((r) => (
            <li key={r.id}>
              <div>
                <b dir="auto">{r.note}</b>
                <span>
                  {fmt.dateTime(r.due)}، {t(`r_${r.repeat}`)}
                </span>
                <small>
                  {t(r.delivery === 'server' ? 'byServer' : 'byCalendar')}: {t(`rem_${r.state}`)}
                </small>
              </div>
              {r.delivery === 'calendar' && (
                <button className="icon" aria-label={t('addToCalendar')} onClick={() => reminderFile(r)}>
                  <CalendarPlus size={19} />
                </button>
              )}
              <button
                className="link danger"
                onClick={() => void act({ type: 'reminder.cancel', reminderId: r.id })}
              >
                {t('cancel')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>{t('noReminders')}</Empty>
      )}

      {adding && <ReminderSheet live={gateway.mode === 'server'} onClose={() => setAdding(false)} />}
      {moving && (
        <Sheet title={t('reschedule')} onClose={() => setMoving(null)}>
          <label className="field">
            {t('newTime')}
            <input
              type="datetime-local"
              value={moving.value}
              onChange={(e) => setMoving({ ...moving, value: e.target.value })}
            />
          </label>
          <button
            className="button"
            onClick={() => {
              const start = new Date(moving.value)
              if (!(start.getTime() > Date.now())) return toast('pastTime')
              void act({
                type: 'appointment.reschedule',
                appointmentId: moving.item.id,
                start: start.toISOString(),
              }).then((ok) => ok && setMoving(null))
            }}
          >
            {t('requestReschedule')}
          </button>
        </Sheet>
      )}
      {cancelling && (
        <Confirm
          title={t('cancelAppointment')}
          text={cancelling.title + ' — ' + fmt.dateTime(cancelling.start)}
          yes={t('cancelAppointment')}
          no={t('back')}
          onYes={() => void act({ type: 'appointment.cancel', appointmentId: cancelling.id })}
          onClose={() => setCancelling(null)}
        />
      )}
    </Page>
  )
}

function ReminderSheet({ live, onClose }: { live: boolean; onClose(): void }) {
  const { t, toast } = usePrefs()
  const act = useAct()
  const [note, setNote] = useState('')
  const [when, setWhen] = useState(() => localValue(new Date(Date.now() + 3600_000)))
  const [repeat, setRepeat] = useState<'none' | 'daily' | 'weekly'>('none')
  const [delivery, setDelivery] = useState<'server' | 'calendar'>('calendar')

  return (
    <Sheet title={t('newReminder')} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const due = new Date(when)
          if (!(due.getTime() > Date.now())) return toast('pastTime')
          const reminder = { note: note.trim(), due: due.toISOString(), repeat, delivery }
          void act({ type: 'reminder.create', ...reminder }).then((ok) => {
            if (!ok) return
            if (delivery === 'calendar')
              reminderFile({ ...reminder, id: crypto.randomUUID(), state: 'scheduled' })
            onClose()
          })
        }}
      >
        <label className="field">
          {t('reminderNote')}
          <input
            dir="auto"
            required
            maxLength={160}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <label className="field">
          {t('when')}
          <input type="datetime-local" required value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>
        <Segmented<'none' | 'daily' | 'weekly'>
          label={t('repeat')}
          value={repeat}
          onChange={setRepeat}
          options={(['none', 'daily', 'weekly'] as const).map((v) => ({ value: v, label: t(`r_${v}`) }))}
        />
        <Segmented<'server' | 'calendar'>
          label={t('delivery')}
          value={delivery}
          onChange={setDelivery}
          options={[
            { value: 'calendar', label: t('byCalendar') },
            { value: 'server', label: t('byServer') },
          ]}
        />
        <p className="hint">
          {t(delivery === 'calendar' ? 'calendarNote' : live ? 'serverNoteLive' : 'serverNote')}
        </p>
        <button className="button" disabled={!note.trim()}>
          {t('save')}
        </button>
      </form>
    </Sheet>
  )
}
