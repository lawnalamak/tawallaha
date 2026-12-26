import { useSyncExternalStore } from 'react'

type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
let pending: InstallEvent | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((fn) => fn())

// يطلق المتصفح الحدث مبكرًا، فنلتقطه عند تحميل الملف.
if (typeof window !== 'undefined') {
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    pending = event as InstallEvent
    emit()
  })
  addEventListener('appinstalled', () => {
    pending = null
    emit()
  })
}

export function useInstall() {
  const event = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    () => pending,
    () => null,
  )
  return {
    canPrompt: !!event,
    installed: typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches,
    ios: /iphone|ipad|ipod/i.test(navigator.userAgent),
    async prompt() {
      if (!event) return
      await event.prompt()
      await event.userChoice
      pending = null
      emit()
    },
  }
}
