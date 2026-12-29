/**
 * Telling the employee that something arrived while the app is open. Nothing here reaches a closed
 * app: that needs push from the server.
 */
import { useEffect, useRef } from 'react'
import { NATIVE, SIMULATOR } from './mode'
import { useApp, useWorkspace } from './context'

const SOUND = 'tawallaha.partner.sound'

export function soundOn() {
  try {
    return localStorage.getItem(SOUND) !== 'off'
  } catch {
    return true
  }
}
export function setSound(on: boolean) {
  try {
    localStorage.setItem(SOUND, on ? 'on' : 'off')
  } catch {
    /* preference only */
  }
}

let audio: AudioContext | undefined
function speaker() {
  audio ??= new AudioContext()
  if (audio.state === 'suspended') void audio.resume()
  return audio
}
// Browsers keep sound locked until the person has touched the page once.
if (typeof window !== 'undefined')
  addEventListener(
    'pointerdown',
    () => {
      try {
        speaker()
      } catch {
        /* no sound on this device */
      }
    },
    { once: true },
  )

/** Two short rising tones. */
function chime() {
  try {
    const out = speaker()
    const tone = out.createOscillator()
    const volume = out.createGain()
    const now = out.currentTime
    tone.frequency.setValueAtTime(880, now)
    tone.frequency.setValueAtTime(1175, now + 0.16)
    volume.gain.setValueAtTime(0.18, now)
    volume.gain.exponentialRampToValueAtTime(0.001, now + 0.4)
    tone.connect(volume).connect(out.destination)
    tone.start(now)
    tone.stop(now + 0.4)
  } catch {
    /* no sound on this device */
  }
}

/** System notifications go through the service worker, which only the real build registers. */
export const systemAlerts = () =>
  !SIMULATOR && !NATIVE && 'Notification' in window && 'serviceWorker' in navigator

async function registration() {
  return systemAlerts() ? navigator.serviceWorker.getRegistration() : undefined
}

async function showSystem(title: string, body: string) {
  try {
    if (!systemAlerts() || Notification.permission !== 'granted') return
    // The text is generic on purpose: it can be read on a locked screen.
    await (await registration())?.showNotification(title, {
      body,
      tag: 'partner-alert',
      icon: 'assets/icon-192.png',
    })
  } catch {
    /* the message in the app is still shown */
  }
}

/** Removes what this app put on the device, when the account leaves it. */
export async function clearSystemAlerts() {
  try {
    for (const shown of (await (await registration())?.getNotifications()) ?? []) shown.close()
  } catch {
    /* nothing to remove */
  }
}

/**
 * Announces unread notifications that appear after the first load. Mounted per signed-in identity,
 * so another account starts with nothing to announce.
 */
export function useArrivals() {
  const { t, toast } = useApp()
  const { ws } = useWorkspace()
  const seen = useRef<Set<string> | undefined>(undefined)
  useEffect(() => {
    const before = seen.current
    seen.current = new Set([...(before ?? []), ...ws.notifications.map((n) => n.id)])
    if (!before || !ws.notifications.some((n) => !n.read && !before.has(n.id))) return
    toast(t.notifications.arrived)
    if (soundOn()) chime()
    if (document.hidden) void showSystem(t.app.name, t.notifications.arrived)
  }, [ws.notifications])
}
